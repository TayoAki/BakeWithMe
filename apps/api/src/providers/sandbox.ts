// A simulated Instagram professional account. It keeps the two-step container/publish shape of the real API
// and can inject the failures that matter for the delivery ledger.
import { createHash, randomBytes } from 'node:crypto';
import { ownerPool } from '../db.js';
import { config } from '../config.js';
import { emptyStats, ProviderError, type ContainerInput, type ContainerStatus, type ProviderConnection, type ProviderMedia, type PublishingAdapter } from './types.js';

export type SandboxFault = 'timeout_after_publish' | 'timeout_before_publish' | 'rate_limit' | 'revoked' | 'crash_after_publish';

export async function injectFault(accountId: string, fault: SandboxFault, times = 1) {
  await ownerPool.query('insert into sandbox_faults(account_id, fault, remaining) values ($1,$2,$3)', [accountId, fault, times]);
}
async function takeFault(accountId: string, faults: SandboxFault[]): Promise<SandboxFault | null> {
  const r = await ownerPool.query(
    `update sandbox_faults set remaining = remaining - 1 where id = (
       select id from sandbox_faults where account_id = $1 and fault = any($2) and remaining > 0 order by id limit 1 for update skip locked
     ) returning fault`, [accountId, faults]);
  return r.rows[0]?.fault ?? null;
}
const id = (p: string) => `${p}_${randomBytes(8).toString('hex')}`;
const permalink = (mediaId: string) => `${config.publicBaseUrl}/sandbox/p/${mediaId}`;

export const sandboxAdapter: PublishingAdapter = {
  async verify(conn) {
    if (await takeFault(conn.accountId, ['revoked'])) throw new ProviderError('The account revoked access.', 'definite', { reconnect: true });
    return { handle: conn.handle, canRead: true, canPublish: true, scopes: ['instagram_business_basic', 'instagram_business_content_publish'] };
  },
  async createContainer(conn, input: ContainerInput) {
    if (await takeFault(conn.accountId, ['revoked'])) throw new ProviderError('The account revoked access.', 'definite', { reconnect: true });
    const cid = id('container');
    await ownerPool.query('insert into sandbox_media(id, account_id, kind, caption, image_urls, children) values ($1,$2,$3,$4,$5,$6)', [
      cid, conn.accountId, input.kind, input.caption ?? null, input.imageUrl ? [input.imageUrl] : input.videoUrl ? [input.videoUrl] : [], input.children ?? [],
    ]);
    return cid;
  },
  async containerStatus(_conn, containerId): Promise<ContainerStatus> {
    const r = await ownerPool.query('select status from sandbox_media where id = $1', [containerId]);
    return (r.rows[0]?.status as ContainerStatus) ?? 'EXPIRED';
  },
  async publish(conn, containerId) {
    const fault = await takeFault(conn.accountId, ['rate_limit', 'timeout_before_publish', 'timeout_after_publish', 'crash_after_publish']);
    if (fault === 'rate_limit') throw new ProviderError('Rate limit reached.', 'definite', { retryAfterSeconds: 1 });
    if (fault === 'timeout_before_publish') throw new ProviderError('Request timed out.', 'unknown');
    const r = await ownerPool.query(
      `update sandbox_media set status = 'PUBLISHED', published_at = now() where id = $1 and account_id = $2 and status = 'FINISHED' returning id`,
      [containerId, conn.accountId]);
    if (!r.rowCount) throw new ProviderError('Container is not ready or was already published.', 'definite', { permanent: true });
    if (fault === 'timeout_after_publish') throw new ProviderError('Request timed out.', 'unknown');
    if (fault === 'crash_after_publish') throw new Error('simulated worker crash');
    return containerId.replace('container_', 'media_');
  },
  async media(_conn, mediaId) {
    const r = await ownerPool.query(`select * from sandbox_media where id = $1 and status = 'PUBLISHED'`, [mediaId.replace('media_', 'container_')]);
    if (!r.rowCount) throw new ProviderError('Media not found.', 'definite', { permanent: true });
    return toMedia(r.rows[0]);
  },
  async recentMedia(conn, limit = 24) {
    const r = await ownerPool.query(
      `select * from sandbox_media where account_id = $1 and status = 'PUBLISHED' and kind not in ('carousel_item', 'story') order by published_at desc limit $2`,
      [conn.accountId, limit]);
    return r.rows.map(toMedia);
  },
  // Made-up but steady numbers: each post has its own ceiling and climbs toward it over its first day.
  async insights(_conn, mediaId, kind) {
    const r = await ownerPool.query(`select published_at from sandbox_media where id = $1 and status = 'PUBLISHED'`, [mediaId.replace('media_', 'container_')]);
    if (!r.rowCount) throw new ProviderError('Media not found.', 'definite', { permanent: true });
    const seed = createHash('sha256').update(mediaId).digest();
    const grown = Math.min(1, 0.2 + (Date.now() - new Date(r.rows[0].published_at).getTime()) / 86400_000);
    const reach = Math.round((300 + seed.readUInt16BE(0) % 2200) * grown * (kind === 'reel' ? 2.4 : kind === 'story' ? 0.4 : 1));
    const part = (i: number, pct: number) => Math.round(reach * (pct + (seed[i] % 10) / 1000));
    const views = Math.round(reach * (1.25 + (seed[2] % 40) / 100));
    if (kind === 'story') { const replies = part(3, 0.004), shares = part(4, 0.003); return { ...emptyStats(), views, reach, replies, shares, interactions: replies + shares }; }
    const likes = part(5, 0.055), comments = part(6, 0.006), saves = part(7, 0.012), shares = part(8, 0.008);
    return { ...emptyStats(), views, reach, likes, comments, saves, shares, interactions: likes + comments + saves + shares };
  },
};

function toMedia(row: any): ProviderMedia {
  const mediaId = String(row.id).replace('container_', 'media_');
  return { id: mediaId, caption: row.caption, permalink: permalink(mediaId), timestamp: new Date(row.published_at).toISOString(), imageUrl: row.image_urls?.[0] ?? null };
}

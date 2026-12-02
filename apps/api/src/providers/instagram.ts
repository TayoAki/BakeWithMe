// Instagram API with Instagram Login (professional accounts): content publishing.
// Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing
// Not yet exercised against a live Meta app: app review and a test account are required first.
import { config } from '../config.js';
import { ProviderError, type ContainerInput, type ContainerStatus, type ProviderConnection, type ProviderMedia, type PublishingAdapter, emptyStats, INSIGHT_METRICS, statsFromInsights } from './types.js';

const GRAPH = 'https://graph.instagram.com/v21.0';
export const IG_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];

async function call(conn: ProviderConnection, method: 'GET' | 'POST', path: string, params: Record<string, string> = {}): Promise<any> {
  if (!conn.token) throw new ProviderError('The connection has no token.', 'definite', { reconnect: true });
  const qs = new URLSearchParams({ ...params, access_token: conn.token });
  let res: Response;
  try {
    res = await fetch(method === 'GET' ? `${GRAPH}${path}?${qs}` : `${GRAPH}${path}`, {
      method, body: method === 'POST' ? qs : undefined, signal: AbortSignal.timeout(30000),
    });
  } catch (e: any) {
    // The request may or may not have reached Meta.
    throw new ProviderError(`Network error: ${e?.message ?? e}`, method === 'GET' ? 'definite' : 'unknown');
  }
  const json: any = await res.json().catch(() => ({}));
  if (res.ok) return json;
  const err = json?.error ?? {};
  const msg = err.message ?? `HTTP ${res.status}`;
  if (res.status >= 500) throw new ProviderError(msg, method === 'GET' ? 'definite' : 'unknown');
  if (err.code === 190 || res.status === 401) throw new ProviderError(msg, 'definite', { reconnect: true });
  if (err.code === 4 || err.code === 17 || err.code === 32 || err.code === 613 || res.status === 429) {
    throw new ProviderError(msg, 'definite', { retryAfterSeconds: Number(res.headers.get('retry-after')) || 300 });
  }
  throw new ProviderError(msg, 'definite', { permanent: true });
}

export const instagramAdapter: PublishingAdapter = {
  async verify(conn) {
    const me = await call(conn, 'GET', '/me', { fields: 'user_id,username,account_type' });
    // Publishing capability is checked on its own: the publishing limit endpoint needs the publish scope.
    let canPublish = false;
    try { await call(conn, 'GET', `/${conn.accountId}/content_publishing_limit`, { fields: 'quota_usage' }); canPublish = true; } catch { /* read-only connection */ }
    return { handle: me.username, canRead: true, canPublish, scopes: canPublish ? IG_SCOPES : [IG_SCOPES[0]] };
  },
  async createContainer(conn, input: ContainerInput) {
    const p: Record<string, string> = {};
    if (input.kind === 'carousel') { p.media_type = 'CAROUSEL'; p.children = (input.children ?? []).join(','); }
    else if (input.kind === 'story') { p.media_type = 'STORIES'; p.image_url = input.imageUrl!; return (await call(conn, 'POST', `/${conn.accountId}/media`, p)).id; }
    else if (input.kind === 'reel') { p.media_type = 'REELS'; p.video_url = input.videoUrl!; p.share_to_feed = 'true'; }
    else { p.image_url = input.imageUrl!; if (input.altText) p.alt_text = input.altText; if (input.kind === 'carousel_item') p.is_carousel_item = 'true'; }
    if (input.caption) p.caption = input.caption;
    return (await call(conn, 'POST', `/${conn.accountId}/media`, p)).id;
  },
  async containerStatus(conn, containerId): Promise<ContainerStatus> {
    return (await call(conn, 'GET', `/${containerId}`, { fields: 'status_code' })).status_code;
  },
  async publish(conn, containerId) {
    return (await call(conn, 'POST', `/${conn.accountId}/media_publish`, { creation_id: containerId })).id;
  },
  async media(conn, mediaId): Promise<ProviderMedia> {
    const m = await call(conn, 'GET', `/${mediaId}`, { fields: 'id,caption,permalink,timestamp,media_url' });
    return { id: m.id, caption: m.caption ?? null, permalink: m.permalink, timestamp: m.timestamp, imageUrl: m.media_url ?? null };
  },
  async recentMedia(conn, limit = 24) {
    const r = await call(conn, 'GET', `/${conn.accountId}/media`, { fields: 'id,caption,permalink,timestamp,media_url', limit: String(limit) });
    return (r.data ?? []).map((m: any) => ({ id: m.id, caption: m.caption ?? null, permalink: m.permalink, timestamp: m.timestamp, imageUrl: m.media_url ?? null }));
  },
  async insights(conn, mediaId, kind) {
    try {
      const r = await call(conn, 'GET', `/${mediaId}/insights`, { metric: INSIGHT_METRICS[kind].join(',') });
      if (r.data?.length) return statsFromInsights(r.data);
    } catch (e) { if (e instanceof ProviderError && e.opts.retryAfterSeconds) throw e; }
    const m = await call(conn, 'GET', `/${mediaId}`, { fields: 'like_count,comments_count' });
    return { ...emptyStats(), likes: m.like_count ?? null, comments: m.comments_count ?? null, interactions: typeof m.like_count === 'number' ? m.like_count + (m.comments_count ?? 0) : null, partial: true };
  },
};

export function authorizeUrl(state: string) {
  const q = new URLSearchParams({ client_id: config.instagramAppId, redirect_uri: `${config.publicBaseUrl}/api/connections/instagram/callback`, response_type: 'code', scope: IG_SCOPES.join(','), state });
  return `https://www.instagram.com/oauth/authorize?${q}`;
}
export async function exchangeCode(code: string): Promise<{ accountId: string; token: string; expiresAt: Date }> {
  const short = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: config.instagramAppId, client_secret: config.instagramAppSecret, grant_type: 'authorization_code', redirect_uri: `${config.publicBaseUrl}/api/connections/instagram/callback`, code }),
  }).then((r) => r.json() as any);
  if (!short.access_token) throw new Error(short.error_message ?? 'Instagram did not return a token.');
  const long = await fetch(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: config.instagramAppSecret, access_token: short.access_token })}`).then((r) => r.json() as any);
  if (!long.access_token) throw new Error('Instagram did not return a long-lived token.');
  return { accountId: String(short.user_id), token: long.access_token, expiresAt: new Date(Date.now() + (long.expires_in ?? 5184000) * 1000) };
}

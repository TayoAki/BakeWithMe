// Instagram through Composio: Composio holds the OAuth grant and runs the Instagram calls for us.
// API reference: https://docs.composio.dev/reference (v3.1). Tool names and arguments follow the Instagram toolkit.
// The connection's "token" here is not an Instagram token: it is {ca, user}, the Composio connected account and user ids.
import { config } from '../config.js';
import { emptyStats, INSIGHT_METRICS, ProviderError, statsFromInsights, type ContainerInput, type ContainerStatus, type ProviderConnection, type ProviderMedia, type PublishingAdapter } from './types.js';

const BASE = 'https://backend.composio.dev/api/v3.1';
export const composioEnabled = () => Boolean(config.composioKey);

async function http(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, timeoutMs = 30000): Promise<{ status: number; json: any }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'x-api-key': config.composioKey, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
export const composioHttp = http;
const errText = (j: any) => String(j?.error?.message ?? j?.error ?? j?.message ?? 'Composio request failed');

// ---------- account linking ----------
let cachedAuthConfig: string | null = null;
const FULL_NAME = 'RealtorOS publishing, inbox and insights';
const FULL_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish', 'instagram_business_manage_messages', 'instagram_business_manage_comments', 'instagram_business_manage_insights'];
/** The Instagram auth config for this Composio project: the configured one, an existing one, or a new Composio-managed one. */
let cachedFull: string | null = null;
/**
 * This app's own config that covers publishing plus messages and comments. It is created once and only ever
 * matched by its exact name, so configs made for other purposes in the same Composio project are left alone.
 */
export async function inboxAuthConfigId(): Promise<string> {
  if (cachedFull) return cachedFull;
  const all = await http('GET', '/auth_configs?toolkit_slug=instagram');
  const mine = (all.json?.items ?? []).find((a: any) => a.status !== 'DISABLED' && a.name === FULL_NAME);
  if (mine?.id) return (cachedFull = mine.id);
  const full = await http('POST', '/auth_configs', { toolkit: { slug: 'instagram' }, auth_config: { type: 'use_composio_managed_auth', name: FULL_NAME, credentials: { scopes: FULL_SCOPES } } });
  if (!full.json?.auth_config?.id) throw new Error(`Could not set up inbox access in Composio: ${errText(full.json)}`);
  return (cachedFull = full.json.auth_config.id);
}
export async function instagramAuthConfigId(): Promise<string> {
  if (cachedAuthConfig) return cachedAuthConfig;
  if (config.composioAuthConfigId) return (cachedAuthConfig = config.composioAuthConfigId);
  const list = await http('GET', '/auth_configs?toolkit_slug=instagram');
  if (list.status === 401) throw new Error('Composio rejected the API key.');
  // Only a config that can publish is usable here; a read-only or inbox config is left alone.
  const found = (list.json?.items ?? []).find((a: any) => a.status !== 'DISABLED' && (a.credentials?.scopes ?? []).includes('instagram_business_content_publish'));
  if (found?.id) return (cachedAuthConfig = found.id);
  const made = await http('POST', '/auth_configs', { toolkit: { slug: 'instagram' }, auth_config: { type: 'use_composio_managed_auth', name: 'RealtorOS publishing', credentials: { scopes: ['instagram_business_basic', 'instagram_business_content_publish'] } } });
  const id = made.json?.auth_config?.id;
  if (!id) throw new Error(`Could not set up Instagram in Composio: ${errText(made.json)}`);
  return (cachedAuthConfig = id);
}

export async function startLink(userId: string, callbackUrl: string, withInbox = false): Promise<{ redirectUrl: string; connectedAccountId: string }> {
  const r = await http('POST', '/connected_accounts/link', { auth_config_id: withInbox ? await inboxAuthConfigId() : await instagramAuthConfigId(), user_id: userId, callback_url: callbackUrl });
  if (!r.json?.redirect_url || !r.json?.connected_account_id) throw new Error(`Composio did not start the connection: ${errText(r.json)}`);
  return { redirectUrl: r.json.redirect_url, connectedAccountId: r.json.connected_account_id };
}
export async function accountStatus(connectedAccountId: string): Promise<string> {
  const r = await http('GET', `/connected_accounts/${encodeURIComponent(connectedAccountId)}`);
  return String(r.json?.status ?? 'UNKNOWN');
}
export async function removeAccount(connectedAccountId: string) {
  await http('DELETE', `/connected_accounts/${encodeURIComponent(connectedAccountId)}?revoke_on_delete=true`).catch(() => {});
}

export const packToken = (connectedAccountId: string, userId: string) => JSON.stringify({ ca: connectedAccountId, user: userId });
function unpack(conn: ProviderConnection): { ca: string; user: string } {
  try { const t = JSON.parse(conn.token ?? ''); if (t.ca && t.user) return t; } catch { /* fall through */ }
  throw new ProviderError('The Instagram connection is incomplete.', 'definite', { reconnect: true });
}

// ---------- tool execution ----------
/**
 * Runs one Instagram tool. `write` marks calls that change something at Instagram: if such a call times out or
 * the gateway fails, the outcome is unknown and the delivery ledger reconciles before any retry.
 */
async function exec(conn: ProviderConnection, slug: string, args: Record<string, unknown>, opts: { write?: boolean; timeoutMs?: number } = {}): Promise<any> {
  const { ca, user } = unpack(conn);
  let r: { status: number; json: any };
  try {
    r = await http('POST', `/tools/execute/${slug}`, { connected_account_id: ca, user_id: user, arguments: args }, opts.timeoutMs ?? 45000);
  } catch (e: any) {
    throw new ProviderError(`Network error: ${e?.message ?? e}`, opts.write ? 'unknown' : 'definite');
  }
  if (r.status >= 500) throw new ProviderError(errText(r.json), opts.write ? 'unknown' : 'definite');
  const msg = r.json?.successful === false || r.status >= 400 ? errText(r.json) : null;
  if (msg) {
    if (r.status === 429 || /rate limit|\b613\b|code["': ]+4\b|too many/i.test(msg)) throw new ProviderError(msg, 'definite', { retryAfterSeconds: 300 });
    if (r.status === 401 || r.status === 403 || /\b190\b|access token|expired|revoked|not connected|connected account/i.test(msg)) throw new ProviderError(msg, 'definite', { reconnect: true });
    if (/\b9007\b|not ready|still processing/i.test(msg)) throw new ProviderError(msg, 'definite', { retryAfterSeconds: 60 });
    throw new ProviderError(msg, 'definite', { permanent: true });
  }
  // The docs describe `data` as an object in one place and a JSON string in another; accept both, and one level of nesting.
  let data = r.json?.data;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { /* leave as text */ } }
  return data?.response_data ?? data?.data ?? data ?? {};
}
export const composioExec = exec;
const idOf = (d: any) => { const id = d?.id ?? d?.creation_id ?? d?.media_id; if (!id) throw new ProviderError('Instagram did not return an id.', 'definite'); return String(id); };
const toMedia = (m: any): ProviderMedia => ({ id: String(m.id), caption: m.caption ?? null, permalink: m.permalink, timestamp: m.timestamp, imageUrl: m.thumbnail_url ?? m.media_url ?? null, likes: m.like_count ?? null, comments: m.comments_count ?? null });

export const composioAdapter: PublishingAdapter = {
  async verify(conn) {
    const me = await exec(conn, 'INSTAGRAM_GET_USER_INFO', { ig_user_id: 'me', fields: 'id,user_id,username,account_type' });
    if (!me?.username) throw new ProviderError('Instagram did not return the account.', 'definite', { reconnect: true });
    // Publishing is checked on its own: the publishing-limit call needs the publish permission.
    let canPublish = false;
    try { await exec(conn, 'INSTAGRAM_GET_IG_USER_CONTENT_PUBLISHING_LIMIT', { ig_user_id: String(me.user_id ?? me.id) }); canPublish = true; } catch { /* read-only connection */ }
    return { handle: me.username, canRead: true, canPublish, scopes: canPublish ? ['read', 'publish'] : ['read'], accountId: String(me.user_id ?? me.id) } as any;
  },
  async createContainer(conn, input: ContainerInput) {
    if (input.kind === 'carousel') {
      return idOf(await exec(conn, 'INSTAGRAM_CREATE_CAROUSEL_CONTAINER', { ig_user_id: conn.accountId, children: input.children ?? [], caption: input.caption ?? '' }, { write: false }));
    }
    const args: Record<string, unknown> = { ig_user_id: conn.accountId, image_url: input.imageUrl };
    if (input.altText) args.alt_text = input.altText;
    if (input.kind === 'story') return idOf(await exec(conn, 'INSTAGRAM_POST_IG_USER_MEDIA', { ig_user_id: conn.accountId, image_url: input.imageUrl, media_type: 'STORIES' }));
    if (input.kind === 'reel') return idOf(await exec(conn, 'INSTAGRAM_POST_IG_USER_MEDIA', { ig_user_id: conn.accountId, video_url: input.videoUrl, media_type: 'REELS', caption: input.caption ?? '', share_to_feed: true }));
    if (input.kind === 'carousel_item') args.is_carousel_item = true; else if (input.caption) args.caption = input.caption;
    return idOf(await exec(conn, 'INSTAGRAM_POST_IG_USER_MEDIA', args));
  },
  async containerStatus(conn, containerId): Promise<ContainerStatus> {
    const d = await exec(conn, 'INSTAGRAM_GET_POST_STATUS', { creation_id: containerId });
    return (d?.status_code ?? d?.status ?? 'IN_PROGRESS') as ContainerStatus;
  },
  async publish(conn, containerId) {
    return idOf(await exec(conn, 'INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH', { ig_user_id: conn.accountId, creation_id: containerId, max_wait_seconds: 60 }, { write: true, timeoutMs: 90000 }));
  },
  async media(conn, mediaId) {
    return toMedia(await exec(conn, 'INSTAGRAM_GET_IG_MEDIA', { ig_media_id: mediaId, fields: 'id,caption,permalink,timestamp,media_url' }));
  },
  async recentMedia(conn, limit = 24) {
    const d = await exec(conn, 'INSTAGRAM_GET_IG_USER_MEDIA', { ig_user_id: conn.accountId, limit, fields: 'id,caption,permalink,timestamp,media_url,thumbnail_url,like_count,comments_count' });
    return (Array.isArray(d) ? d : d?.data ?? d?.items ?? []).map(toMedia);
  },
  async insights(conn, mediaId, kind) {
    try {
      const d = await exec(conn, 'INSTAGRAM_GET_IG_MEDIA_INSIGHTS', { ig_media_id: mediaId, metric: [...INSIGHT_METRICS[kind]] });
      const rows = Array.isArray(d) ? d : d?.data ?? [];
      if (rows.length) return statsFromInsights(rows);
    } catch (e) {
      if (e instanceof ProviderError && e.opts.retryAfterSeconds) throw e;
      // Most often the connection lacks the insights permission. Likes and comments need only basic access.
    }
    const m = await exec(conn, 'INSTAGRAM_GET_IG_MEDIA', { ig_media_id: mediaId, fields: 'id,like_count,comments_count' });
    return { ...emptyStats(), likes: m?.like_count ?? null, comments: m?.comments_count ?? null, interactions: typeof m?.like_count === 'number' ? m.like_count + (m.comments_count ?? 0) : null, partial: true };
  },
};

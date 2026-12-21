// Instagram through Outstand (https://www.outstand.so/docs). Outstand holds the Instagram grant on its managed Meta
// app, publishes posts, reads analytics, and carries direct messages and comments in both directions.
//
// How it maps onto this app:
//  - A connection's account id is Outstand's social account id. Accounts are tagged with a tenant id derived from the
//    workspace, so one Outstand organization can serve many workspaces and never mixes them up.
//  - Outstand publishes a whole post in one request and reports the result afterwards. The delivery ledger's
//    "container" is therefore the prepared request, kept until the publish step sends it with an idempotency key, so
//    a retry after a timeout returns the first attempt's post instead of making a second one.
//  - A published post is identified here by Outstand's post id; analytics and comment replies need that id.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import type { InboundItem, InboxAdapter } from './inbox.js';
import { emptyStats, ProviderError, type ContainerInput, type ContainerStatus, type MediaStats, type ProviderConnection, type ProviderMedia, type PublishingAdapter } from './types.js';

const BASE = 'https://api.outstand.so';
export const outstandEnabled = () => Boolean(config.outstandKey);
/** Every workspace is one Outstand tenant. Only letters, digits, underscores and hyphens are allowed in a tenant id. */
export const tenantOf = (workspaceId: string) => `ros_${workspaceId}`;
/** Publishing, comments, insights and direct messages. Outstand does not ask for messages unless told to. */
export const OUTSTAND_SCOPES = 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights,instagram_business_manage_messages';

async function http(method: 'GET' | 'POST' | 'DELETE' | 'PATCH', path: string, body?: unknown, opts: { write?: boolean; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<any> {
  if (!outstandEnabled()) throw new ProviderError('Instagram is not configured on this server yet.', 'definite', { permanent: true });
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method, headers: { authorization: `Bearer ${config.outstandKey}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers },
      body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(opts.timeoutMs ?? 30000),
    });
  } catch (e: any) {
    // The request may have arrived even though no answer came back.
    throw new ProviderError(`Network error: ${e?.message ?? e}`, opts.write ? 'unknown' : 'definite');
  }
  const text = await res.text();
  let json: any = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (res.ok) return json ?? {};
  const msg = String(json?.error?.message ?? json?.error ?? json?.message ?? text ?? `Outstand request failed (${res.status})`).slice(0, 300);
  if (res.status >= 500) throw new ProviderError(msg, opts.write ? 'unknown' : 'definite');
  if (res.status === 429) throw new ProviderError(msg, 'definite', { retryAfterSeconds: Number(res.headers.get('retry-after')) || 120 });
  if (res.status === 401 || res.status === 403) throw new ProviderError(msg, 'definite', { permanent: true });
  throw new ProviderError(msg, 'definite', { permanent: true });
}
export const outstandHttp = http;

// ---------- connecting ----------
/** The link the agent opens to sign in to Instagram. They come back to `redirectUri` when it is done. */
export async function startOutstandLink(workspaceId: string, redirectUri: string): Promise<string> {
  const ask = (scopes: string) => http('POST', '/v1/social-networks/instagram/auth-url', { redirect_uri: redirectUri, tenant_id: tenantOf(workspaceId), scopes, force_account_selection: true });
  let r;
  try { r = await ask(OUTSTAND_SCOPES); }
  catch (e: any) {
    // Direct messages are a setting on the Outstand organization. While it is off, connect without them:
    // posting, comments and insights work, and DMs start once the setting is on and the account is connected again.
    if (!/messaging/i.test(String(e?.message))) throw e;
    r = await ask(OUTSTAND_SCOPES.split(',').filter((x) => x !== 'instagram_business_manage_messages').join(','));
  }
  const url = r?.data?.auth_url;
  if (!url) throw new ProviderError('Outstand did not start the connection.', 'definite');
  return String(url);
}
export interface OutstandAccount { id: string; username: string; network: string; tenant_id: string | null; isActive?: number | boolean; createdAt?: string }
/** The Instagram accounts connected for one workspace. Other tenants' accounts in the same Outstand organization are never returned. */
export async function workspaceAccounts(workspaceId: string): Promise<OutstandAccount[]> {
  const tenant = tenantOf(workspaceId);
  const r = await http('GET', `/v1/social-accounts?tenantId=${encodeURIComponent(tenant)}&network=instagram&limit=50`);
  // The filter is applied by Outstand; it is checked again here because a wrong match would cross workspaces.
  return (r?.data ?? []).filter((a: OutstandAccount) => a.tenant_id === tenant && a.network === 'instagram');
}
export async function removeOutstandAccount(accountId: string) { await http('DELETE', `/v1/social-accounts/${encodeURIComponent(accountId)}`).catch(() => {}); }

// ---------- publishing ----------
interface Staged { n: string; kind: ContainerInput['kind']; caption: string; media: { url: string; filename: string; altText?: string }[] }
const PREFIX = 'ost1.';
const stage = (s: Staged) => PREFIX + Buffer.from(JSON.stringify(s)).toString('base64url');
function staged(id: string): Staged {
  if (!id.startsWith(PREFIX)) throw new ProviderError('This post was prepared for a different connection. Approve it again.', 'definite', { permanent: true });
  return JSON.parse(Buffer.from(id.slice(PREFIX.length), 'base64url').toString());
}
const filenameOf = (url: string, video: boolean) => { const base = new URL(url).pathname.split('/').pop() || ''; return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base || 'media'}.${video ? 'mp4' : 'jpg'}`; };
const mine = (post: any, accountId: string) => (post?.socialAccounts ?? []).find((a: any) => String(a.id) === accountId) ?? post?.socialAccounts?.[0] ?? null;
const postOf = (r: any) => r?.post ?? r?.data ?? r;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const outstandAdapter: PublishingAdapter = {
  async verify(conn) {
    const list = await http('GET', `/v1/social-accounts?id=${encodeURIComponent(conn.accountId)}&limit=1`);
    const acct = (list?.data ?? []).find((a: any) => String(a.id) === conn.accountId);
    if (!acct) throw new ProviderError('This Instagram account is no longer connected.', 'definite', { reconnect: true });
    const health = await http('GET', `/v1/social-accounts/${encodeURIComponent(conn.accountId)}/health`).catch(() => null);
    const ok = health?.data?.healthy !== false;
    if (!ok) throw new ProviderError('Instagram access has expired for this account.', 'definite', { reconnect: true });
    return { handle: String(acct.username ?? conn.handle).replace(/^@/, ''), canRead: true, canPublish: true, scopes: OUTSTAND_SCOPES.split(',') };
  },
  // Nothing is sent yet. A carousel item is just its image; the post is assembled when the carousel is staged.
  async createContainer(_conn, input) {
    if (input.kind === 'carousel_item') return stage({ n: '', kind: 'carousel_item', caption: '', media: [{ url: input.imageUrl!, filename: filenameOf(input.imageUrl!, false), ...(input.altText ? { altText: input.altText.slice(0, 1000) } : {}) }] });
    const n = randomBytes(12).toString('hex');
    if (input.kind === 'carousel') return stage({ n, kind: 'carousel', caption: input.caption ?? '', media: (input.children ?? []).flatMap((c) => staged(c).media) });
    const video = input.kind === 'reel';
    const url = (video ? input.videoUrl : input.imageUrl)!;
    return stage({ n, kind: input.kind, caption: input.caption ?? '', media: [{ url, filename: filenameOf(url, video), ...(input.altText && !video && input.kind !== 'story' ? { altText: input.altText.slice(0, 1000) } : {}) }] });
  },
  async containerStatus(_conn, containerId): Promise<ContainerStatus> {
    // The media links are signed for a limited time. A post prepared too long ago is prepared again.
    const soon = Date.now() / 1000 + 120;
    const stale = staged(containerId).media.some((m) => { const exp = Number(new URL(m.url).searchParams.get('exp')); return exp > 0 && exp < soon; });
    return stale ? 'EXPIRED' : 'FINISHED';
  },
  async publish(conn, containerId) {
    const s = staged(containerId);
    // The same prepared post always carries the same key, so asking twice can never publish twice.
    const key = createHash('sha256').update(`${conn.accountId}:${containerId}`).digest('hex');
    const body: Record<string, unknown> = { accounts: [conn.accountId], containers: [{ content: s.caption, media: s.media }] };
    if (s.kind === 'story') body.instagram = { publishAsStory: true };
    const made = postOf(await http('POST', '/v1/posts', body, { write: true, headers: { 'idempotency-key': key }, timeoutMs: 60000 }));
    const postId = String(made?.id ?? '');
    if (!postId) throw new ProviderError('Outstand did not return a post id.', 'unknown');
    // Outstand publishes in the background. Video takes longer for Instagram to process than an image does.
    const deadline = Date.now() + (s.kind === 'reel' ? 240_000 : 90_000);
    for (let wait = 2000; ; wait = Math.min(wait + 1000, 6000)) {
      const a = mine(postOf(await http('GET', `/v1/posts/${encodeURIComponent(postId)}`)), conn.accountId);
      if (a?.status === 'published') return postId;
      if (a?.status === 'failed') {
        const why = String(a.error ?? 'Instagram refused the post.').slice(0, 300);
        if (/token|expired|revoked|permission|reconnect|not authorized/i.test(why)) throw new ProviderError(why, 'definite', { reconnect: true });
        if (/rate limit|too many|try again later/i.test(why)) throw new ProviderError(why, 'definite', { retryAfterSeconds: 300 });
        throw new ProviderError(why, 'definite', { permanent: true });
      }
      if (Date.now() > deadline) throw new ProviderError('Instagram is still processing the post.', 'unknown');
      await sleep(wait);
    }
  },
  async media(conn, mediaId): Promise<ProviderMedia> {
    const p = postOf(await http('GET', `/v1/posts/${encodeURIComponent(mediaId)}`));
    const a = mine(p, conn.accountId);
    if (!p?.id || a?.status !== 'published') throw new ProviderError('Post not found.', 'definite', { permanent: true });
    return { id: String(p.id), caption: p.containers?.[0]?.content ?? null, permalink: a.platformPostUrl ?? '', timestamp: a.publishedAt ?? p.publishedAt, imageUrl: p.containers?.[0]?.media?.[0]?.url ?? null };
  },
  async recentMedia(conn, limit = 24) {
    const r = await http('GET', `/v1/posts?social_account_id=${encodeURIComponent(conn.accountId)}&limit=${Math.min(limit, 100)}`);
    const out: ProviderMedia[] = [];
    for (const p of r?.posts ?? r?.data ?? []) {
      const a = mine(p, conn.accountId);
      if (a?.status !== 'published' || String(a.id) !== conn.accountId) continue;
      out.push({ id: String(p.id), caption: p.containers?.[0]?.content ?? null, permalink: a.platformPostUrl ?? '', timestamp: a.publishedAt ?? p.publishedAt, imageUrl: p.containers?.[0]?.media?.[0]?.url ?? null });
    }
    return out;
  },
  async insights(conn, mediaId): Promise<MediaStats> {
    const r = await http('GET', `/v1/posts/${encodeURIComponent(mediaId)}/analytics`);
    const d = r?.data ?? r;
    const per = d?.metrics_by_account;
    const row = Array.isArray(per) ? per.find((x: any) => String(x.social_account?.id ?? x.social_account_id ?? '') === conn.accountId) ?? per[0] : null;
    const m = row?.metrics;
    if (!m) throw new ProviderError(String(row?.metrics_error?.message ?? 'No numbers are available for this post yet.').slice(0, 200), 'definite');
    const n = (v: unknown) => (typeof v === 'number' ? v : null);
    const ps = m.platform_specific ?? {};
    const stats: MediaStats = { ...emptyStats(), views: n(m.views) ?? n(m.impressions), reach: n(m.reach), likes: n(m.likes), comments: n(m.comments), shares: n(m.shares), saves: n(m.saves) ?? n(ps.saves) ?? n(ps.saved), replies: n(m.replies) ?? n(ps.replies) };
    const total = n(ps.total_interactions) ?? n(m.total_interactions);
    stats.interactions = total ?? ([stats.likes, stats.comments, stats.saves, stats.shares, stats.replies].some((x) => x !== null) ? (stats.likes ?? 0) + (stats.comments ?? 0) + (stats.saves ?? 0) + (stats.shares ?? 0) + (stats.replies ?? 0) : null);
    stats.partial = stats.reach === null && stats.views === null;
    return stats;
  },
};

// ---------- inbox ----------
// A message's reference is its conversation; a comment's reference is the Outstand post it was left on.
/**
 * Comments people left on the account's posts since a moment, skipping the account's own and ones it already answered.
 * Covers posts made through Outstand and posts brought in from Instagram by an import.
 */
export async function commentsSince(conn: ProviderConnection, sinceMs: number, postLimit: number): Promise<{ items: InboundItem[]; posts: number; read: number; captions: number; statuses: Record<string, number>; shape: string[] }> {
  const items: InboundItem[] = [], statuses: Record<string, number> = {};
  let captions = 0;
  const posts = (await http('GET', `/v1/posts?social_account_id=${encodeURIComponent(conn.accountId)}&limit=${postLimit}`))?.posts ?? [];
  let read = 0;
  for (const p of posts) {
    const a = mine(p, conn.accountId);
    const status = String(a?.status ?? p?.status ?? 'unknown');
    statuses[status] = (statuses[status] ?? 0) + 1;
    if (!a || String(a.id) !== conn.accountId || /^(draft|scheduled|failed|pending|queued|processing)$/.test(status)) continue;
    const comments = (await http('GET', `/v1/posts/${encodeURIComponent(p.id)}/replies?network=instagram&include_replies=true`).catch(() => null))?.data ?? [];
    read++;
    // What the post says, so a reply can be about the right thing. A post brought in from Instagram may only carry it on its detail record.
    let caption = captionOf(p, a);
    if (!caption && comments.length) caption = captionOf(postOf(await http('GET', `/v1/posts/${encodeURIComponent(p.id)}`).catch(() => null)), a);
    if (caption) captions++;
    for (const c of comments) {
      const who = String(c.author_username ?? c.author?.username ?? c.author ?? '').replace(/^@/, '');
      const at = c.created_at ?? c.createdAt;
      if (!c?.id || !c.text || who === conn.handle || !at || new Date(at).getTime() <= sinceMs) continue;
      if ((c.replies ?? []).some((r: any) => String(r.author_username ?? r.author?.username ?? r.author ?? '').replace(/^@/, '') === conn.handle)) continue;
      items.push({ kind: 'comment', externalId: String(c.id), externalRef: String(p.id), authorRef: c.author_id ?? c.author?.id ?? null, fromHandle: who, body: String(c.text), context: caption, receivedAt: new Date(at).toISOString() });
    }
  }
  // The field names of one post, never its values: enough to see where a provider keeps things.
  const shape = posts[0] ? [...Object.keys(posts[0]), ...Object.keys(posts[0].containers?.[0] ?? {}).map((k) => `containers.${k}`), ...Object.keys(mine(posts[0], conn.accountId) ?? {}).map((k) => `account.${k}`)] : [];
  return { items, posts: posts.length, read, captions, statuses, shape };
}

const captionOf = (p: any, a: any): string | null => {
  const t = [p?.containers?.[0]?.content, p?.content, p?.caption, p?.text, p?.description, a?.caption, a?.content].find((x) => typeof x === 'string' && x.trim());
  return t ? String(t).trim().slice(0, 300) : null;
};

/** What a post says. A comment that arrives as a live notification names its post but not the post's words. */
export async function postCaption(accountId: string, postId: string): Promise<string | null> {
  const post = postOf(await http('GET', `/v1/posts/${encodeURIComponent(postId)}`).catch(() => null));
  return post ? captionOf(post, mine(post, accountId)) : null;
}

/** The post itself, for showing beside a comment: its words, its picture or video, when it went up and where it lives on Instagram. */
export async function postPreview(accountId: string, postId: string): Promise<{ caption: string | null; mediaUrl: string | null; video: boolean; permalink: string | null; publishedAt: string | null } | null> {
  const post = postOf(await http('GET', `/v1/posts/${encodeURIComponent(postId)}`).catch(() => null));
  if (!post) return null;
  const a = mine(post, accountId), media = post.containers?.[0]?.media?.[0];
  const url = typeof media?.url === 'string' && /^https:\/\//.test(media.url) ? media.url : null;
  const link = typeof a?.platformPostUrl === 'string' && /^https:\/\/(www\.)?instagram\.com\//.test(a.platformPostUrl) ? a.platformPostUrl : null;
  return { caption: captionOf(post, a), mediaUrl: url, video: Boolean(url && (/\.(mp4|mov)(\?|$)/i.test(url) || /video/i.test(String(media?.type ?? media?.mimeType ?? '')))), permalink: link, publishedAt: (a?.publishedAt ?? post.publishedAt ?? null) as string | null };
}

/** A picture of the post, when Outstand holds one: the first image address found on the post. Videos give their cover when there is one. */
export async function postMedia(accountId: string, postId: string): Promise<string | null> {
  const post = postOf(await http('GET', `/v1/posts/${encodeURIComponent(postId)}`).catch(() => null));
  if (!post) return null;
  const found: string[] = [];
  (function walk(v: unknown, key: string, depth: number) {
    if (depth > 6 || found.length > 8) return;
    if (typeof v === 'string') { if (/^https:\/\/[^\s]+$/.test(v) && (/\.(jpe?g|png|webp)(\?|$)/i.test(v) || /thumb|cover|image|picture|preview/i.test(key)) && !/\.(mp4|mov)(\?|$)/i.test(v)) found.push(v); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key, depth + 1));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1);
  })(post, '', 0);
  return found[0] ?? null;
}

/**
 * Whether a published post can no longer be found on Instagram. Outstand reports this on the post's numbers
 * ("post_not_found") or on the post itself; neither proves a deletion, so callers ask twice before acting.
 */
export async function postMissing(conn: { accountId: string }, postId: string): Promise<boolean> {
  let post: any;
  try { post = postOf(await http('GET', `/v1/posts/${encodeURIComponent(postId)}`)); }
  catch (e: any) { if (/not found|404/i.test(String(e?.message))) return true; throw e; }
  if (String(mine(post, conn.accountId)?.status) === 'deleted') return true;
  const stats = await http('GET', `/v1/posts/${encodeURIComponent(postId)}/analytics`).catch(() => null);
  return JSON.stringify(stats ?? {}).includes('post_not_found');
}

/** Brings the account's own recent Instagram posts into Outstand, so comments on them can be read and answered. Each post is billed by Outstand. */
export async function importAccountPosts(accountId: string, days: number, limit: number): Promise<{ status: string; imported: number; skipped: number; failed: number; error: string | null }> {
  const body = { since: new Date(Date.now() - days * 86400_000).toISOString(), until: new Date().toISOString(), limit };
  const started = (await http('POST', `/v1/social-accounts/${encodeURIComponent(accountId)}/imports`, body, { write: true }))?.data ?? {};
  let cur = started;
  for (let i = 0; i < 20 && cur?.id && /^(queued|running)$/.test(String(cur.status)); i++) {
    await sleep(3000);
    cur = (await http('GET', `/v1/social-accounts/${encodeURIComponent(accountId)}/imports/${encodeURIComponent(cur.id)}`))?.data ?? cur;
  }
  return { status: String(cur?.status ?? 'unknown'), imported: Number(cur?.imported) || 0, skipped: Number(cur?.skipped) || 0, failed: Number(cur?.failed) || 0, error: cur?.error ? String(cur.error).slice(0, 200) : null };
}

// ---------- whole conversations ----------
export type MirrorAttachment =
  | { type: 'image'; url: string; width: number; height: number; alt: string }
  | { type: 'video'; url: string }
  | { type: 'audio'; url: string; duration_s: number }
  | { type: 'share'; url: string | null; caption: string; author: string }
  | { type: 'story'; url: string | null; mention: boolean }
  | { type: 'file'; url: string | null; label: string };
export interface MirrorMessage { id: string; direction: 'in' | 'out'; body: string; attachments: MirrorAttachment[]; kind: 'text' | 'story_reply' | 'story_mention' | 'media'; at: string }
export interface MirrorConversation { id: string; handle: string; lastAt: string | null; name: string | null; avatar: string | null }
const httpsUrl = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v) ? v : null);
const firstUrl = (o: any) => httpsUrl(o?.url) ?? httpsUrl(o?.payload?.url) ?? httpsUrl(o?.mediaUrl) ?? httpsUrl(o?.media_url) ?? httpsUrl(o?.src) ?? httpsUrl(o?.link) ?? httpsUrl(o?.permalink);
/** One attachment, whatever shape the provider gives it, as a kind the screens can draw. Unknown kinds become a file with a label. */
export function normalizeAttachment(a: any): MirrorAttachment | null {
  if (!a || typeof a !== 'object') return null;
  const t = String(a.type ?? a.mediaType ?? a.media_type ?? a.mimeType ?? a.mime_type ?? a.kind ?? '').toLowerCase(), url = firstUrl(a);
  const dims = { width: Number(a.width ?? a.payload?.width) || 4, height: Number(a.height ?? a.payload?.height) || 5 };
  if (/story/.test(t)) return { type: 'story', url, mention: /mention/.test(t) };
  if (/share|post|reel|template|ig_|link/.test(t) && !/^image|^video/.test(t)) return { type: 'share', url, caption: String(a.title ?? a.caption ?? a.payload?.title ?? '').slice(0, 300), author: String(a.author ?? a.username ?? a.payload?.username ?? '').slice(0, 60) };
  if (/audio|voice/.test(t) || (url && /\.(m4a|mp3|aac|ogg|wav)(\?|$)/i.test(url))) return url ? { type: 'audio', url, duration_s: Number(a.duration ?? a.duration_s) || 0 } : { type: 'file', url, label: 'Voice message' };
  if (/video|animated|gif/.test(t) || (url && /\.(mp4|mov|webm)(\?|$)/i.test(url))) return url ? { type: 'video', url } : { type: 'file', url, label: 'Video' };
  if (/image|photo|sticker|like_heart/.test(t) || (url && /\.(jpe?g|png|webp|gif|heic)(\?|$)/i.test(url))) return url ? { type: 'image', url, ...dims, alt: 'Photo' } : { type: 'file', url, label: 'Photo' };
  return { type: 'file', url, label: t ? t.replace(/[_-]+/g, ' ') : 'Attachment' };
}
export function normalizeMessage(m: any): MirrorMessage | null {
  const at = m?.platformSentAt ?? m?.sentAt ?? m?.sent_at ?? m?.createdAt ?? m?.created_at ?? m?.timestamp;
  if (!m?.id || !at || Number.isNaN(new Date(at).getTime())) return null;
  const direction = /^(out|sent)/i.test(String(m.direction ?? (m.isFromMe || m.fromMe ? 'outbound' : 'inbound'))) ? 'out' : 'in';
  const attachments = (Array.isArray(m.attachments) ? m.attachments : []).map((x: any) => normalizeAttachment(x?.platformType && !x?.type ? { ...x, type: x.platformType } : x)).filter(Boolean) as MirrorAttachment[];
  // Some messages list their media as plain addresses instead.
  if (!attachments.length && Array.isArray(m.mediaUrls)) for (const u of m.mediaUrls) { const n = normalizeAttachment({ url: u }); if (n && n.url) attachments.push(n); }
  const story = m.story ?? m.storyReply ?? m.story_reply ?? m.replyToStory;
  if (story && !attachments.some((a) => a.type === 'story')) attachments.unshift({ type: 'story', url: firstUrl(story), mention: Boolean(story?.mention ?? /mention/i.test(String(story?.type ?? ''))) });
  const mention = attachments.some((a) => a.type === 'story' && a.mention);
  return { id: String(m.id), direction, body: String(m.content ?? m.text ?? m.body ?? '').trim().slice(0, 4000), attachments: attachments.slice(0, 10), kind: mention ? 'story_mention' : story ? 'story_reply' : attachments.length ? 'media' : 'text', at: new Date(at).toISOString() };
}
/** The field names of a record, never its values: enough to see where a provider keeps things. */
const shapeOf = (o: any, prefix = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => (Array.isArray(v) ? [`${prefix}${k}[]`, ...(v[0] && typeof v[0] === 'object' ? shapeOf(v[0], `${prefix}${k}[].`) : [])] : v && typeof v === 'object' ? shapeOf(v, `${prefix}${k}.`) : [`${prefix}${k}:${v === null ? 'null' : typeof v}`])).slice(0, 80) : []);
export async function listConversations(accountId: string, limit = 50): Promise<MirrorConversation[]> {
  const convs = (await http('GET', `/v1/conversations?social_account_id=${encodeURIComponent(accountId)}&limit=${Math.min(limit, 100)}`))?.data ?? [];
  // A profile picture, wherever the provider keeps it: any field named for a picture or avatar that holds an address.
  const picture = (c: any) => { for (const [k, v] of Object.entries(c ?? {})) if (/pic|avatar|photo|image/i.test(k) && httpsUrl(v)) return v as string; return null; };
  return convs.map((c: any) => ({ id: String(c.id), handle: String(c.participantUsername ?? c.participantDisplayName ?? c.participantId ?? '').replace(/^@/, '').toLowerCase(), lastAt: (c.lastMessageAt ?? c.lastInboundAt ?? null) as string | null,
    name: typeof c.participantDisplayName === 'string' && c.participantDisplayName.trim() ? String(c.participantDisplayName).trim().slice(0, 80) : null, avatar: picture(c) ?? picture(c?.participant) })).filter((c: MirrorConversation) => c.id && c.handle);
}
/** The field names of a conversation record, never its values. */
export async function conversationShape(accountId: string): Promise<string[]> {
  const convs = (await http('GET', `/v1/conversations?social_account_id=${encodeURIComponent(accountId)}&limit=1`))?.data ?? [];
  return shapeOf(convs[0]);
}
export async function conversationMessages(conversationId: string, limit = 30): Promise<{ messages: MirrorMessage[]; shape: string[] }> {
  const raw = (await http('GET', `/v1/conversations/${encodeURIComponent(conversationId)}/messages?limit=${Math.min(limit, 100)}`))?.data ?? [];
  const rich = raw.find((m: any) => (Array.isArray(m?.attachments) && m.attachments.length) || m?.story) ?? raw[0];
  return { messages: raw.map(normalizeMessage).filter(Boolean) as MirrorMessage[], shape: shapeOf(rich) };
}

export const outstandInbox: InboxAdapter = {
  async fetch(conn, since) {
    const out: InboundItem[] = [], sinceMs = since.getTime();
    let failures = 0, lastError: unknown;
    try {
      const convs = (await http('GET', `/v1/conversations?social_account_id=${encodeURIComponent(conn.accountId)}&limit=25`))?.data ?? [];
      for (const c of convs.filter((x: any) => { const at = x.lastInboundAt ?? x.lastMessageAt; return !at || new Date(at).getTime() > sinceMs; }).slice(0, 12)) {
        const msgs = (await http('GET', `/v1/conversations/${encodeURIComponent(c.id)}/messages?limit=5`))?.data ?? [];
        // newest first: answer the latest thing the person said, unless we have already replied after it
        const last = msgs[0];
        if (!last || last.direction !== 'inbound') continue;
        const at = last.sentAt ?? last.createdAt;
        if (!at || new Date(at).getTime() <= sinceMs) continue;
        const body = String(last.content ?? '').trim() || (last.story ? 'Replied to your story' : last.attachments?.length ? 'Sent an attachment' : '');
        if (!body) continue;
        out.push({ kind: 'dm', externalId: String(last.id), externalRef: String(c.id), fromHandle: String(c.participantUsername ?? c.participantDisplayName ?? c.participantId ?? '').replace(/^@/, ''), body, context: null, receivedAt: new Date(at).toISOString() });
      }
    } catch (e) { failures++; lastError = e; }
    try { out.push(...(await commentsSince(conn, sinceMs, 12)).items); }
    catch (e) { failures++; lastError = e; }
    if (failures === 2) throw lastError;
    return out;
  },
  async reply(conn, item, text) {
    if (!item.externalRef) throw new ProviderError('Instagram did not say where this came from, so it cannot be answered from here.', 'definite', { permanent: true });
    if (item.kind === 'comment') { await http('POST', `/v1/posts/${encodeURIComponent(item.externalRef)}/replies`, { content: text.slice(0, 300), parent_comment_id: item.externalId, account_username: conn.handle }, { write: true }); return; }
    await sendMessage(item.externalRef, text);
  },
  async message(_conn, recipientId, text) { await sendMessage(recipientId, text); },
  async hide(conn, item, hidden) {
    if (!item.externalRef) throw new ProviderError('Instagram did not say which post this comment is on, so it cannot be hidden from here.', 'definite', { permanent: true });
    await http('PATCH', `/v1/instagram/posts/${encodeURIComponent(item.externalRef)}/comments/${encodeURIComponent(item.externalId)}`, { hidden, account_username: conn.handle }, { write: true });
  },
  // Instagram lets a business open a conversation only this way: one private reply to a comment, within seven days.
  async privateReply(conn, item, text) {
    if (!item.authorRef) throw new ProviderError('Instagram did not say who wrote this comment, so it can only be answered in public.', 'definite', { permanent: true });
    try { await http('POST', '/v1/conversations', { social_account_id: conn.accountId, content: text.slice(0, 1000), instagram: { comment_id: item.externalId, author_id: item.authorRef } }, { write: true }); }
    catch (e) {
      if (e instanceof ProviderError && e.outcome === 'definite' && /already|private repl|7 days|seven days|window|expired/i.test(e.message)) throw new ProviderError('Instagram allows one private message per comment, within seven days of it. Reply in public instead.', 'definite', { permanent: true });
      throw e;
    }
  },
};
/** A comment event from Outstand, as an inbox item. Live-broadcast comments and the account's own comments are left out. */
export function commentFromEvent(data: any, ownHandle: string): InboundItem | null {
  if (!data?.commentId || !data.text || data.isLive || data.network !== 'instagram') return null;
  const who = String(data.authorUsername ?? '').replace(/^@/, '');
  if (who && who.toLowerCase() === ownHandle.toLowerCase()) return null;
  return { kind: 'comment', externalId: String(data.commentId), externalRef: data.postId ? String(data.postId) : null, authorRef: data.authorId ? String(data.authorId) : null, fromHandle: who, body: String(data.text), context: null, receivedAt: new Date().toISOString() };
}
/** Sends a direct message into a conversation. Outstand checks Instagram's 24-hour window before it accepts the message. */
async function sendMessage(conversationId: string, text: string) {
  try { await http('POST', `/v1/conversations/${encodeURIComponent(conversationId)}/messages`, { content: text.slice(0, 1000) }, { write: true }); }
  catch (e) {
    if (e instanceof ProviderError && /window|24|expired/i.test(e.message)) throw new ProviderError('Instagram only delivers a message within 24 hours of the person\'s last one. Send this one from the Instagram app.', 'definite', { permanent: true });
    throw e;
  }
}

// ---------- webhooks ----------
/** Outstand signs the exact bytes it sent. The check is on the raw body, before it is parsed. */
export function verifyOutstandSignature(rawBody: string, header: unknown): boolean {
  if (!config.outstandWebhookSecret || typeof header !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', config.outstandWebhookSecret).update(rawBody, 'utf8').digest('hex')}`, 'utf8');
  const got = Buffer.from(header, 'utf8');
  return got.length === expected.length && timingSafeEqual(got, expected);
}
/** Which connected account an event is about. Message events name the conversation, so that is looked up. */
export async function accountOfEvent(event: string, data: any): Promise<string | null> {
  if (data?.accountId && typeof data.accountId === 'string') return data.accountId;
  if (Array.isArray(data?.socialAccounts) && data.socialAccounts[0]?.accountId) return String(data.socialAccounts[0].accountId);
  if (data?.conversationId && /^(message|conversation)\./.test(event)) {
    const c = (await http('GET', `/v1/conversations/${encodeURIComponent(data.conversationId)}`).catch(() => null))?.data;
    return c ? String(c.socialAccountId ?? c.social_account_id ?? '') || null : null;
  }
  return null;
}

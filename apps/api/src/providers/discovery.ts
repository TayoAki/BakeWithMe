// Public Instagram posts, read through ScrapeCreators: the top posts for a hashtag, reels for a search phrase and an account's latest posts.
// Read-only. Nothing is ever posted, liked or followed from here.
import { config } from '../config.js';

export interface FoundPost { shortcode: string; url: string; handle: string; caption: string; postedAt: string | null; likes: number | null; comments: number | null; plays: number | null; ad: boolean; video: boolean }
export interface Discovery { hashtag(tag: string): Promise<FoundPost[]>; account(handle: string): Promise<FoundPost[]>; reels?(query: string): Promise<FoundPost[]> }

const when = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const d = typeof v === 'number' ? new Date(v * 1000) : new Date(String(v)); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const num = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : null);
function shape(p: any, fallbackHandle = ''): FoundPost | null {
  const shortcode = String(p?.shortcode ?? p?.code ?? '');
  const handle = String(p?.owner?.username ?? p?.user?.username ?? fallbackHandle).replace(/^@/, '');
  if (!/^[A-Za-z0-9_-]{5,40}$/.test(shortcode) || !/^[A-Za-z0-9._]{1,30}$/.test(handle)) return null;
  const cap = typeof p.caption === 'string' ? p.caption : p.caption?.text ?? p.edge_media_to_caption?.edges?.[0]?.node?.text ?? '';
  const video = Boolean(p.is_video) || p.product_type === 'clips' || p.media_type === 2;
  return { shortcode, url: `https://www.instagram.com/${video ? 'reel' : 'p'}/${shortcode}/`, handle, caption: String(cap).slice(0, 1200), postedAt: when(p.taken_at ?? p.taken_at_timestamp), likes: num(p.like_count), comments: num(p.comment_count), plays: num(p.video_view_count ?? p.play_count ?? p.ig_play_count), ad: Boolean(p.is_ad || p.is_paid_partnership), video };
}
async function get(path: string): Promise<any> {
  const res = await fetch(`${config.scrapeCreatorsBase}${path}`, { headers: { 'x-api-key': config.scrapeCreatorsKey }, signal: AbortSignal.timeout(40000) });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || json?.success === false) throw new Error(String(json?.message ?? json?.error ?? `Lookup failed (${res.status}).`).slice(0, 200));
  return json;
}
const live: Discovery = {
  async hashtag(tag) { return ((await get(`/v1/instagram/search/hashtag?hashtag=${encodeURIComponent(tag)}`)).posts ?? []).map((p: any) => shape(p)).filter(Boolean) as FoundPost[]; },
  async reels(query) { return ((await get(`/v2/instagram/reels/search?query=${encodeURIComponent(query)}`)).reels ?? []).map((p: any) => shape(p)).filter(Boolean) as FoundPost[]; },
  async account(handle) { return ((await get(`/v2/instagram/user/posts?handle=${encodeURIComponent(handle)}`)).items ?? []).map((p: any) => shape(p, handle)).filter(Boolean) as FoundPost[]; },
};
let override: Discovery | null = null;
/** Tests and the simulated mode supply their own posts. */
export const setDiscovery = (d: Discovery | null) => { override = d; };
export const discoveryEnabled = () => Boolean(override || config.scrapeCreatorsKey);
export const discovery = (): Discovery => override ?? live;

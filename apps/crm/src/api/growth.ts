// First 1000 followers: borrow a complementary brand's engaged audience.
// Ported from the ig-first-1000-kit (MIT, adapted from Matt Berman's first-1000-kit):
//   find similar brands -> collect engagers -> score + tier -> daily follow list -> you follow by hand
//   -> check follow-backs -> report by source brand.
// The scoring, tracker and estimate logic below mirrors lib/score.mjs, lib/tracker.mjs and
// lib/mine.mjs. Collection is simulated here; the backend would call the data provider the kit uses
// (treg.to) behind an opt-in and a per-run spend cap. Nothing here ever follows anyone.
type ISO = string;

// ---------- Types
export type Tier = 'A' | 'B' | 'C' | 'D';
export type Signal = 'tag' | 'comment' | 'like';
export type TrackStatus = 'queued' | 'followed' | 'followed_back' | 'followed_us_first' | 'dropped' | 'unfollowed';
export const TRACK_STATUSES: TrackStatus[] = ['queued', 'followed', 'followed_back', 'followed_us_first', 'dropped', 'unfollowed'];

export interface Weights { tag: number; extra_tag: number; comment_first: number; comment_extra_post: number; quality: number; keyword: number; like: number; multi_brand: number; recent: number }
export interface GrowthConfig {
  account_id: string;
  mining: { posts_per_brand: number; comment_pages_per_post: number; include_tagged: boolean; tagged_pages: number; include_likers: boolean; skip_giveaway_posts: boolean };
  scoring: { keywords: string[]; spam_patterns: string[]; exclude_name_patterns: string[]; exclude_verified: boolean; exclude_business: boolean; exclude_private: boolean; recent_days: number; weights: Weights; tiers: { A: number; B: number; C: number } };
  follow: { daily_cap: number; tiers: string; stale_after_days: number; max_list_pages: number };
  max_spend_usd: number;
  retention_days: number;
  opted_in_at: ISO | null;
}
export interface SourceBrand { handle: string; why: string; followers: number; category: string; added_at: ISO; last_mined_at: ISO | null }
export interface RawEvent { type: Signal; brand: string; post: string; at: ISO; text?: string }
export interface RawEngager { handle: string; full_name: string; is_private: boolean; is_verified: boolean; account_type: 1 | 2 | 3; events: RawEvent[] }
export interface Scored { handle: string; full_name: string; score: number; tier: Tier; top_signal: Signal; sources: string[]; is_private: boolean; signals: { tags: number; comment_posts: number; likes: number; brands: number }; last_engaged_at: ISO | null; reasons: string[]; snippet: string | null }
export interface Excluded { handle: string; excluded_reason: string; sources: string[] }
export interface MiningRun {
  id: string; at: ISO; brands: string[]; skipped_brands: string[]; calls: number; spend_usd: number; posts: number; giveaways_skipped: number;
  raw: RawEngager[] | null; // comment text lives only here and is purged after retention_days
  scored: Scored[]; excluded: Excluded[];
}
export interface TrackRec {
  status: TrackStatus; sources: string[]; tier: Tier | null; score: number | null; top_signal: Signal | null; run_id: string | null; batch_id: string | null;
  queued_at: ISO; followed_at: ISO | null; followed_back_at: ISO | null; followed_source?: 'marked' | 'check';
  unfollowed_at?: ISO; we_unfollowed_at?: ISO; followed_us_at?: ISO; dropped_at?: ISO; contact_id?: string | null;
}
export interface FollowBatch { id: string; created_at: ISO; day: string; items: Scored[]; tiers: string; eligible_left: number }
export interface FollowCheck { at: ISO; calls: number; spend_usd: number; followers_total: number; following_total: number; changes: Record<string, number>; organic_followers: number }
export interface Suppressed { handle: string; at: ISO; reason: string }
export interface SpendLine { at: ISO; what: string; calls: number; usd: number }
export interface SimilarBrand { handle: string; full_name: string; category: string; followers: number; mid_sized: boolean; already_source: boolean }
export interface GrowthState {
  config: GrowthConfig; sources: SourceBrand[]; runs: MiningRun[]; tracker: Record<string, TrackRec>;
  batches: FollowBatch[]; checks: FollowCheck[]; suppressed: Suppressed[]; spend: SpendLine[];
  similar: { seed: string; at: ISO; results: SimilarBrand[] } | null;
}
export interface Bucket { followed: number; followed_back: number; rate: number | null }
export interface GrowthReport {
  tracked: number; counts: Record<TrackStatus, number>; followed: number; followed_back: number; follow_back_rate: number | null;
  median_days_to_follow_back: number | null; by_source: Record<string, Bucket>; by_tier: Record<string, Bucket>; by_signal: Record<string, Bucket>;
  stale: string[]; stale_after_days: number; last_check: FollowCheck | null;
}
export interface Estimate { calls: number; usd: number; over_cap: boolean; fits: string[]; skipped: string[]; per_brand_usd: number }

// ---------- Prices (treg catalog list prices in micro-USD, as in providers/treg.mjs)
export const PRICES = { posts: 900, comments: 2000, likers: 2400, tagged: 2000, followers: 2000, following: 2000, similar: 2000, profile: 940 };
export const PAGE_SIZE = { comments: 15, followers: 35, following: 200, tagged: 21 };
const usd = (micro: number) => Number((micro / 1e6).toFixed(4));

export function defaultConfig(account_id: string): GrowthConfig {
  return {
    account_id,
    mining: { posts_per_brand: 8, comment_pages_per_post: 4, include_tagged: true, tagged_pages: 2, include_likers: false, skip_giveaway_posts: true },
    scoring: {
      keywords: ['cake', 'cakes', 'wedding', 'birthday', 'bread', 'sourdough', 'croissant', 'pastry', 'order', 'need', 'want', 'where', 'price', 'deliver', 'tasting'],
      spam_patterns: [],
      exclude_name_patterns: ['shop', 'store', 'boutique', 'official', 'agency', 'marketing', 'media', 'promo', 'wholesale'],
      exclude_verified: true, exclude_business: true, exclude_private: false, recent_days: 7,
      weights: { tag: 35, extra_tag: 10, comment_first: 20, comment_extra_post: 12, quality: 10, keyword: 5, like: 4, multi_brand: 10, recent: 5 },
      tiers: { A: 50, B: 30, C: 15 },
    },
    follow: { daily_cap: 25, tiers: 'AB', stale_after_days: 7, max_list_pages: 40 },
    max_spend_usd: 2,
    retention_days: 30,
    opted_in_at: null,
  };
}

export function estimateMining(cfg: GrowthConfig, brands: string[]): Estimate {
  const m = cfg.mining;
  const calls = 1 + m.posts_per_brand * m.comment_pages_per_post + (m.include_likers ? m.posts_per_brand : 0) + (m.include_tagged ? m.tagged_pages : 0);
  const micro = PRICES.posts + m.posts_per_brand * m.comment_pages_per_post * PRICES.comments + (m.include_likers ? m.posts_per_brand * PRICES.likers : 0) + (m.include_tagged ? m.tagged_pages * PRICES.tagged : 0);
  const capMicro = cfg.max_spend_usd * 1e6;
  const fits = brands.slice(0, Math.max(0, Math.floor(capMicro / Math.max(1, micro))));
  return { calls: calls * brands.length, usd: usd(micro * brands.length), over_cap: micro * brands.length > capMicro, fits, skipped: brands.slice(fits.length), per_brand_usd: usd(micro) };
}

export function estimateCheck(cfg: GrowthConfig, followers: number, following: number) {
  const pagesFor = (total: number, size: number) => Math.min(cfg.follow.max_list_pages, Math.ceil((total * 1.2 + 1) / size));
  const calls = pagesFor(followers, PAGE_SIZE.followers) + pagesFor(following, PAGE_SIZE.following);
  return { calls, usd: usd(calls * PRICES.followers), capped: pagesFor(followers, PAGE_SIZE.followers) >= cfg.follow.max_list_pages };
}

// ---------- Scoring (lib/score.mjs)
export const DEFAULT_SPAM = [
  /\b(check|visit) (out )?(my|our) (page|profile|bio|account|feed|store|shop)\b/i,
  /\b(dm|message|inbox) (me|us)\b/i, /\bdm (for|to)\b/i, /\bpromot(e|ion|ing)\b/i, /\bcollab(oration)?s?\b/i, /\bambassador/i,
  /\blink in (my |our )?bio\b/i, /\bfollow (me|back|for follow|4 follow)\b/i, /\b(f4f|l4l|s4s)\b/i,
  /\b(crypto|bitcoin|forex|nft|trading signals?)\b/i, /\bearn \$?\d/i, /\bsend (a |your |the )?pic/i, /\bonlyfans\b/i, /\bwhats ?app\b/i, /\bget (more )?followers\b/i,
];
const lc = (s: unknown) => String(s ?? '').toLowerCase();
export const normalizeHandle = (h: string) => lc(h).trim().replace(/^@+/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/[/?#].*$/, '').replace(/[^a-z0-9._]/g, '');
export const daysSince = (iso: string, now: number) => (now - Date.parse(iso)) / 86400000;

export function realWords(text: string) {
  const t = String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/[@#][\p{L}\p{N}._]+/gu, ' ');
  return (t.match(/\p{L}{2,}/gu) || []).length;
}
export function isSpam(text: string, extra: string[] = []) {
  return DEFAULT_SPAM.some(r => r.test(text)) || extra.some(p => { try { return new RegExp(p, 'i').test(text); } catch { return false; } });
}
export function keywordHit(text: string, keywords: string[]) {
  const t = lc(text);
  return keywords.find(k => k && new RegExp(`(^|[^\\p{L}])${lc(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(t)) || null;
}
export function nameMatch(e: { handle: string; full_name: string }, patterns: string[]) {
  const tokens = [...e.handle.split(/[._\d]+/), ...lc(e.full_name).split(/[^\p{L}]+/u)].filter(Boolean);
  for (const p of patterns.map(lc).filter(Boolean)) if (tokens.some(t => t === p || (p.length >= 5 && t.endsWith(p)))) return p;
  return null;
}
export function tierFor(score: number, t: GrowthConfig['scoring']['tiers']): Tier { return score >= t.A ? 'A' : score >= t.B ? 'B' : score >= t.C ? 'C' : 'D'; }

function signalsOf(e: RawEngager, cfg: GrowthConfig, now: number) {
  const ev = e.events;
  const distinct = (type: Signal) => new Set(ev.filter(x => x.type === type).map(x => `${x.brand}/${x.post}`)).size;
  const comments = ev.filter(x => x.type === 'comment');
  const last = ev.map(x => x.at).sort().pop() ?? null;
  return {
    tags: distinct('tag'), comment_posts: distinct('comment'), likes: distinct('like'),
    brands: [...new Set(ev.map(x => x.brand))].sort(),
    quality: comments.some(c => realWords(c.text ?? '') >= 3),
    keyword: comments.map(c => keywordHit(c.text ?? '', cfg.scoring.keywords)).find(Boolean) ?? null,
    spam: comments.some(c => isSpam(c.text ?? '', cfg.scoring.spam_patterns)),
    last_engaged_at: last,
    recent: last ? daysSince(last, now) <= cfg.scoring.recent_days : false,
    best: comments.map(c => c.text ?? '').filter(t => realWords(t) >= 3).sort((a, b) => b.length - a.length)[0] ?? comments[0]?.text ?? null,
  };
}

export function points(sig: ReturnType<typeof signalsOf>, w: Weights) {
  const parts: [number, string][] = [];
  if (sig.tags) parts.push([w.tag + Math.min(sig.tags - 1, 2) * w.extra_tag, `tagged the brand${sig.tags > 1 ? ` ${sig.tags}x` : ''}`]);
  if (sig.comment_posts) parts.push([w.comment_first + Math.min(sig.comment_posts - 1, 3) * w.comment_extra_post, `commented on ${sig.comment_posts} post${sig.comment_posts > 1 ? 's' : ''}`]);
  if (sig.quality) parts.push([w.quality, 'wrote a real comment']);
  if (sig.keyword) parts.push([w.keyword, `mentioned "${sig.keyword}"`]);
  if (sig.likes) parts.push([Math.min(sig.likes, 4) * w.like, `liked ${sig.likes} post${sig.likes > 1 ? 's' : ''}`]);
  if (sig.brands.length >= 2) parts.push([w.multi_brand, `engaged with ${sig.brands.length} source brands`]);
  if (sig.recent) parts.push([w.recent, 'engaged recently']);
  const total = Math.max(0, Math.min(100, Math.round(parts.reduce((a, [p]) => a + p, 0))));
  return { total, reasons: parts.map(([p, r]) => `${r} (+${p})`) };
}

export interface ScoreCtx { own: string; sources: Set<string>; suppressed: Set<string>; tracked: Set<string> }
export function scoreEngagers(engagers: RawEngager[], cfg: GrowthConfig, ctx: ScoreCtx, now: number) {
  const scored: Scored[] = []; const excluded: Excluded[] = [];
  const s = cfg.scoring;
  for (const e of engagers) {
    const handle = normalizeHandle(e.handle);
    if (!handle) continue;
    const sig = signalsOf(e, cfg, now);
    let why: string | null = null;
    if (handle === ctx.own) why = 'own account';
    else if (ctx.sources.has(handle)) why = 'source brand';
    else if (ctx.suppressed.has(handle)) why = 'suppressed';
    else if (ctx.tracked.has(handle)) why = 'already tracked';
    else if (s.exclude_verified && e.is_verified) why = 'verified';
    else if (s.exclude_private && e.is_private) why = 'private';
    else if (s.exclude_business && e.account_type === 2) why = 'business account';
    else { const n = nameMatch({ handle, full_name: e.full_name }, s.exclude_name_patterns); if (n) why = `name: ${n}`; else if (sig.spam) why = 'spam or promo comment'; }
    if (why) { excluded.push({ handle, excluded_reason: why, sources: sig.brands }); continue; }
    const { total, reasons } = points(sig, s.weights);
    scored.push({
      handle, full_name: e.full_name, score: total, tier: tierFor(total, s.tiers), top_signal: sig.tags ? 'tag' : sig.comment_posts ? 'comment' : 'like',
      sources: sig.brands, is_private: e.is_private, signals: { tags: sig.tags, comment_posts: sig.comment_posts, likes: sig.likes, brands: sig.brands.length },
      last_engaged_at: sig.last_engaged_at, reasons, snippet: sig.best ? sig.best.slice(0, 140) : null,
    });
  }
  scored.sort((a, b) => b.score - a.score || String(b.last_engaged_at).localeCompare(String(a.last_engaged_at)) || a.handle.localeCompare(b.handle));
  return { scored, excluded };
}

// ---------- Tracker (lib/tracker.mjs)
export function applyCheck(tr: Record<string, TrackRec>, following: Set<string>, followers: Set<string>, at: ISO) {
  const changes: Record<string, number> = { followed: 0, followed_back: 0, followed_us_first: 0, unfollowed: 0, dropped: 0 };
  for (const [h, r] of Object.entries(tr)) {
    if (following.has(h)) {
      if (r.status === 'queued' || r.status === 'unfollowed') { r.status = 'followed'; r.followed_at = r.followed_at ?? at; r.followed_source = r.followed_source ?? 'check'; changes.followed++; }
    } else if (r.status === 'followed') { r.status = 'unfollowed'; r.unfollowed_at = at; changes.unfollowed++; }
    if (followers.has(h)) {
      if (r.status === 'followed' || r.status === 'unfollowed' || r.status === 'dropped') { r.status = 'followed_back'; r.followed_back_at = r.followed_back_at ?? at; changes.followed_back++; }
      else if (r.status === 'queued') { r.status = 'followed_us_first'; r.followed_us_at = at; changes.followed_us_first++; }
    } else if (r.status === 'followed_back' || r.status === 'followed_us_first') { r.status = 'dropped'; r.dropped_at = at; changes.dropped++; }
  }
  return changes;
}

export function report(st: GrowthState, now: number): GrowthReport {
  const counts = Object.fromEntries(TRACK_STATUSES.map(s => [s, 0])) as Record<TrackStatus, number>;
  const bySource: Record<string, Bucket> = {}, byTier: Record<string, Bucket> = {}, bySignal: Record<string, Bucket> = {};
  const lag: number[] = []; const stale: string[] = [];
  let followed = 0, back = 0;
  const bucket = (m: Record<string, Bucket>, k: string | null, r: TrackRec) => { const b = (m[k ?? 'unknown'] ??= { followed: 0, followed_back: 0, rate: null }); b.followed++; if (r.followed_back_at) b.followed_back++; };
  for (const [h, r] of Object.entries(st.tracker)) {
    counts[r.status]++;
    if (!r.followed_at) continue;
    followed++;
    if (r.followed_back_at) { back++; lag.push(Math.max(0, (Date.parse(r.followed_back_at) - Date.parse(r.followed_at)) / 86400000)); }
    for (const s of r.sources.length ? r.sources : ['unknown']) bucket(bySource, s, r);
    bucket(byTier, r.tier, r); bucket(bySignal, r.top_signal, r);
    if (r.status === 'followed' && daysSince(r.followed_at, now) >= st.config.follow.stale_after_days) stale.push(h);
  }
  const rate = (a: number, b: number) => (b ? Number((a / b).toFixed(3)) : null);
  const withRates = (m: Record<string, Bucket>) => Object.fromEntries(Object.entries(m).sort((a, b) => b[1].followed - a[1].followed).map(([k, v]) => [k, { ...v, rate: rate(v.followed_back, v.followed) }]));
  const sorted = [...lag].sort((a, b) => a - b); const mid = sorted.length >> 1;
  const med = sorted.length ? (sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : null;
  return {
    tracked: Object.keys(st.tracker).length, counts, followed, followed_back: back, follow_back_rate: rate(back, followed),
    median_days_to_follow_back: med === null ? null : Number(med.toFixed(1)),
    by_source: withRates(bySource), by_tier: withRates(byTier), by_signal: withRates(bySignal),
    stale: stale.sort(), stale_after_days: st.config.follow.stale_after_days, last_check: st.checks[st.checks.length - 1] ?? null,
  };
}

// ---------- Simulated data provider (stands in for treg.to in the prototype)
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: string) { let a = hash(seed) || 1; return () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return ((a >>> 0) % 1_000_000) / 1_000_000; }; }
export const unit = (s: string) => (hash(s) % 10_000) / 10_000;

const FIRST = ['maya', 'jules', 'sam', 'nora', 'leo', 'ava', 'kai', 'isla', 'theo', 'zara', 'eli', 'mila', 'owen', 'ruby', 'finn', 'lena', 'jonah', 'iris', 'milo', 'cleo', 'ezra', 'hana', 'luca', 'tess', 'remy', 'priya', 'dev', 'amara', 'joon', 'sofia', 'malik', 'ines', 'yuki', 'omar', 'gwen', 'rosa', 'ben', 'lucy', 'arlo', 'nia'];
const LAST = ['park', 'reyes', 'cole', 'nguyen', 'okafor', 'brooks', 'diaz', 'khan', 'silva', 'moss', 'grant', 'lee', 'hart', 'shah', 'vance', 'cruz', 'fox', 'ito', 'wolfe', 'bell'];
const SUFFIX = ['', '.nyc', '_eats', '.bakes', '.jpg', '_', '.daily', '.bk', '.co', '22', '.studio', '.loves.food'];
const REAL = [
  'Need this for my sister\'s birthday next month', 'Where do you get your cakes for events?', 'This is the cutest wedding setup I have ever seen',
  'Okay I want that whole table in my house', 'Is there a tasting before you book?', 'We did our wedding here last June and it was perfect',
  'The croissant pairing with this is unreal', 'Saving this for our anniversary', 'Do you deliver to Brooklyn for orders like this?',
  'My Sunday morning ritual right here', 'Still dreaming about the sourdough from your pop up', 'What size is the two tier one?',
  'Booked you for our engagement party, cannot wait', 'Need the price list for the dessert table', 'Every single post makes me hungry',
];
const EMOJI = ['🔥🔥', '😍', '😍😍😍', '👏', '❤️', 'wow', '🙌', '💯'];
const SPAM = ['Check out my page for daily dessert pics!', 'DM us to promote your brand 💸', 'Earn $500 a day from home, link in bio', 'Collab? Send pic to our page', 'Follow back for follow back f4f', 'Crypto signals free trial, message me'];
const SHOPS = [['sweetcrumb.shop', 'Sweet Crumb Shop'], ['bkweddingmedia', 'BK Wedding Media'], ['partyprops.store', 'Party Props Store'], ['cakepromo.daily', 'Cake Promo'], ['nyc.eventagency', 'Event Agency NYC']] as const;

export interface BrandProfile { handle: string; full_name: string; category: string; followers: number }
export const BRAND_DIRECTORY: BrandProfile[] = [
  { handle: 'brooklynroasters', full_name: 'Brooklyn Roasters', category: 'Coffee', followers: 42800 },
  { handle: 'petalandstem.florals', full_name: 'Petal & Stem', category: 'Florist', followers: 28300 },
  { handle: 'vows.and.venues', full_name: 'Vows & Venues', category: 'Wedding planner', followers: 61200 },
  { handle: 'gather.tablescapes', full_name: 'Gather Tablescapes', category: 'Event rentals', followers: 19400 },
  { handle: 'clay.and.crumb', full_name: 'Clay & Crumb', category: 'Ceramics', followers: 12700 },
  { handle: 'nycbrides', full_name: 'NYC Brides', category: 'Wedding media', followers: 412000 },
  { handle: 'sundaymarket.bk', full_name: 'Sunday Market BK', category: 'Farmers market', followers: 33900 },
  { handle: 'pinkfrost.cafe', full_name: 'Pink Frost Cafe', category: 'Cafe', followers: 8600 },
  { handle: 'thepartyedit', full_name: 'The Party Edit', category: 'Party styling', followers: 74100 },
  { handle: 'goldenhour.photo', full_name: 'Golden Hour Photo', category: 'Wedding photographer', followers: 15800 },
  { handle: 'brunchclub.nyc', full_name: 'Brunch Club NYC', category: 'Food community', followers: 158000 },
];
export const brandProfile = (h: string): BrandProfile => BRAND_DIRECTORY.find(b => b.handle === h) ?? { handle: h, full_name: h, category: 'Brand', followers: 5000 + (hash(h) % 90000) };

// A shared pool of people, so the same fan shows up under several brands (that is what multi_brand rewards).
const POOL: { handle: string; full_name: string; is_private: boolean }[] = (() => {
  const r = rng('pool'); const out: { handle: string; full_name: string; is_private: boolean }[] = []; const seen = new Set<string>();
  for (let i = 0; out.length < 520; i++) {
    const f = FIRST[Math.floor(r() * FIRST.length)], l = LAST[Math.floor(r() * LAST.length)], s = SUFFIX[Math.floor(r() * SUFFIX.length)];
    const sep = r() < 0.5 ? '.' : '_';
    const handle = `${f}${sep}${l}${s}`.slice(0, 30);
    if (seen.has(handle)) continue;
    seen.add(handle);
    out.push({ handle, full_name: `${f[0].toUpperCase()}${f.slice(1)} ${l[0].toUpperCase()}${l.slice(1)}`, is_private: r() < 0.18 });
  }
  return out;
})();

/** Simulated collection for one brand: the people who tagged, commented on (and optionally liked) its recent posts. */
export function simulateBrand(brand: string, cfg: GrowthConfig, at: number, runKey: string, into: Map<string, RawEngager>) {
  const r = rng(`${brand}:${runKey}`);
  const off = hash(brand) % POOL.length;
  const m = cfg.mining;
  let giveaways = 0;
  const posts = Array.from({ length: Math.min(12, m.posts_per_brand) }, (_, i) => {
    const giveaway = m.skip_giveaway_posts && r() < 0.12;
    if (giveaway) giveaways++;
    return { id: `${brand.slice(0, 6)}_${runKey}_${i}`, at: new Date(at - (i * 3 + r() * 3) * 86400000).toISOString(), giveaway };
  }).filter(p => !p.giveaway);
  const add = (p: { handle: string; full_name: string; is_private: boolean; is_verified?: boolean; account_type?: 1 | 2 | 3 }, ev: RawEvent) => {
    let e = into.get(p.handle);
    if (!e) { e = { handle: p.handle, full_name: p.full_name, is_private: p.is_private, is_verified: !!p.is_verified, account_type: p.account_type ?? 1, events: [] }; into.set(p.handle, e); }
    e.events.push(ev);
  };
  // Each brand mostly draws from its own slice of the pool, with some overlap into the neighbours'.
  const pick = () => POOL[(off + Math.floor(Math.abs(r() + r() - 1) * 160) * (r() < 0.5 ? 1 : -1) + POOL.length) % POOL.length];
  const perPage = 15;
  for (const p of posts) {
    const n = m.comment_pages_per_post * perPage * (0.55 + r() * 0.4);
    for (let i = 0; i < n; i++) {
      const roll = r();
      if (roll < 0.035) { const s = SHOPS[Math.floor(r() * SHOPS.length)]; add({ handle: s[0], full_name: s[1], is_private: false, account_type: r() < 0.6 ? 2 : 1 }, { type: 'comment', brand, post: p.id, at: p.at, text: 'Love this! DM us for collabs' }); continue; }
      const person = pick();
      const text = roll < 0.09 ? SPAM[Math.floor(r() * SPAM.length)] : roll < 0.42 ? EMOJI[Math.floor(r() * EMOJI.length)] : REAL[Math.floor(r() * REAL.length)];
      add({ ...person, is_verified: roll > 0.995, account_type: roll > 0.985 ? 2 : 1 }, { type: 'comment', brand, post: p.id, at: new Date(Date.parse(p.at) + r() * 2 * 86400000).toISOString(), text });
    }
    if (m.include_likers) for (let i = 0; i < 60; i++) add(pick(), { type: 'like', brand, post: p.id, at: p.at });
  }
  if (m.include_tagged) {
    for (let i = 0; i < m.tagged_pages * 9 * (0.5 + r() * 0.5); i++) {
      const person = pick();
      add(person, { type: 'tag', brand, post: `tag_${brand.slice(0, 5)}_${runKey}_${i}`, at: new Date(at - r() * 20 * 86400000).toISOString() });
    }
  }
  return { posts: posts.length, giveaways };
}

/** Accounts similar to a seed brand (brand-finder). Mid-sized (10k to 250k) ones are the best sources. */
export function simulateSimilar(seed: string, sources: Set<string>): SimilarBrand[] {
  const r = rng(`similar:${seed}`);
  return BRAND_DIRECTORY.filter(b => b.handle !== seed)
    .map(b => ({ b, k: r() }))
    .sort((a, b) => a.k - b.k)
    .slice(0, 8)
    .map(({ b }) => ({ handle: b.handle, full_name: b.full_name, category: b.category, followers: b.followers, mid_sized: b.followers >= 10000 && b.followers <= 250000, already_source: sources.has(b.handle) }))
    .sort((a, b) => Number(b.mid_sized) - Number(a.mid_sized) || b.followers - a.followers);
}

/** Who follows back. Tier, signal and source brand all move the odds, so the report has something to say. */
export function followsBack(handle: string, rec: TrackRec) {
  const base = rec.tier === 'A' ? 0.42 : rec.tier === 'B' ? 0.27 : 0.12;
  const sig = rec.top_signal === 'tag' ? 0.1 : 0;
  const src = rec.sources.includes('petalandstem.florals') ? 0.08 : rec.sources.includes('brooklynroasters') ? -0.06 : 0;
  return unit(`fb:${handle}`) < base + sig + src;
}

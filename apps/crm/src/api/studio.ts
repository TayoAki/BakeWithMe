// Content studio: the "digital home" features from the Steph walkthrough, shaped for an Instagram CRM.
//   media library that tags itself -> composer and scheduler (first comment, keyword check, best time)
//   -> batch trial reels -> DM research and content ideas -> carousel maker
//   -> customer journey (platform -> entry -> email -> booked -> paid) and a daily home screen.
// Everything here is pure logic over plain rows, so the backend can run the same code.
type ISO = string;

// ---------- Channels and posts
export type Platform = 'instagram' | 'facebook' | 'tiktok' | 'youtube' | 'pinterest';
export type Format = 'post' | 'carousel' | 'reel' | 'story';
export type Mode = 'feed' | 'reel' | 'trial_reel' | 'reel_and_trial' | 'story' | 'feed_and_reel' | 'inbox_draft' | 'short' | 'pin';
export interface Channel { id: string; platform: Platform; handle: string; label: string; connected: boolean; note: string }
export interface Target { channel_id: string; mode: Mode }
export interface ExtraComment { text: string; delay_min: number }
export interface PostStats { views: number; likes: number; comments: number; shares: number; saves: number; follows: number; leads: number }
export type PostStatus = 'draft' | 'scheduled' | 'published' | 'sent_to_inbox' | 'failed';
export interface StudioPost {
  id: string; created_at: ISO; status: PostStatus; format: Format; media_ids: string[];
  caption: string; hashtags: string[]; hashtags_in_comment: boolean;
  first_comment: string; extra_comments: ExtraComment[]; collaborators: string[]; user_tags: string[];
  yt_title: string; targets: Target[]; scheduled_at: ISO | null; best_time: boolean; published_at: ISO | null;
  batch_id: string | null; overlay: [string, string] | null; // batch reels: text on screen, second line at 3s
  slides: Slide[] | null;                                     // carousels made in the carousel maker
  idea_id: string | null; error: string | null; stats: PostStats | null;
}
export interface Slide { headline: string; body: string; media_id: string | null }

// ---------- Media library
export type Shot = 'B-roll' | 'Selfie' | 'Candid' | 'Scenery' | 'Product' | 'Talking head';
export type Kind = 'Behind the scenes' | 'Product' | 'Customer story' | 'Lifestyle' | 'How-to';
export const SHOTS: Shot[] = ['B-roll', 'Selfie', 'Candid', 'Scenery', 'Product', 'Talking head'];
export const KINDS: Kind[] = ['Behind the scenes', 'Product', 'Customer story', 'Lifestyle', 'How-to'];
export interface MediaTags { activity: string; shot: Shot; kind: Kind; people: string[]; location: string; description: string; by: 'ai' | 'you' }
export interface MediaItem {
  id: string; name: string; type: 'photo' | 'video'; orientation: 'vertical' | 'horizontal' | 'square'; duration_s: number | null;
  colors: [string, string]; folder: string; taken_at: ISO; added_at: ISO;
  tags: MediaTags | null; // null while the AI is still looking at it
  used_in: string[];      // studio post ids
}
export interface MediaFilter { q: string; type: '' | 'photo' | 'video'; orientation: '' | MediaItem['orientation']; shot: '' | Shot; kind: '' | Kind; used: '' | 'used' | 'unused'; person: string; location: string }
export const EMPTY_FILTER: MediaFilter = { q: '', type: '', orientation: '', shot: '', kind: '', used: '', person: '', location: '' };

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1);
const SYN: Record<string, string[]> = {
  selfie: ['selfie', 'me', 'face'], broll: ['b-roll', 'broll', 'b roll'], cake: ['cake', 'cakes', 'tier', 'frosting'],
  bread: ['bread', 'sourdough', 'loaf', 'loaves'], coffee: ['coffee', 'latte', 'espresso'], wedding: ['wedding', 'bride', 'venue'],
};
export function mediaHaystack(m: MediaItem) {
  const t = m.tags;
  return [m.name, m.type, m.orientation, m.folder, t?.activity, t?.shot, t?.kind, t?.location, t?.description, ...(t?.people ?? []), m.used_in.length ? 'used' : 'unused'].join(' ').toLowerCase();
}
/** Free-text search: every word has to match somewhere (synonyms count), then the dropdown filters. */
export function searchMedia(items: MediaItem[], f: MediaFilter) {
  const qs = words(f.q);
  return items.filter(m => {
    const hay = mediaHaystack(m);
    if (qs.some(w => { const alts = Object.values(SYN).find(a => a.includes(w)) ?? [w]; return !alts.some(a => hay.includes(a)); })) return false;
    if (f.type && m.type !== f.type) return false;
    if (f.orientation && m.orientation !== f.orientation) return false;
    if (f.used && (f.used === 'used') !== m.used_in.length > 0) return false;
    if ((f.shot || f.kind || f.person || f.location) && !m.tags) return false;
    if (f.shot && m.tags!.shot !== f.shot) return false;
    if (f.kind && m.tags!.kind !== f.kind) return false;
    if (f.person && !m.tags!.people.includes(f.person)) return false;
    if (f.location && m.tags!.location !== f.location) return false;
    return true;
  });
}

// ---------- Hashtags and keywords
const TAG_MAP: [RegExp, string[]][] = [
  [/wedding|bride|venue/i, ['weddingcake', 'brooklynwedding', 'weddinginspo']],
  [/cake|frosting|tier/i, ['cakesofinstagram', 'customcakes', 'cakedecorating']],
  [/sourdough|bread|loaf/i, ['sourdough', 'breadmaking', 'realbread']],
  [/croissant|lamination|pastry|butter/i, ['croissant', 'pastrylove', 'laminateddough']],
  [/holiday|christmas|festive|menu/i, ['holidaybaking', 'christmastreats', 'holidaymenu']],
  [/coffee|latte/i, ['coffeeandpastry', 'brooklyncoffee']],
  [/gluten/i, ['glutenfree', 'glutenfreebakery']],
  [/behind|4am|morning|kitchen/i, ['bakerylife', 'behindthescenes', 'bakersofinstagram']],
];
/** Suggests hashtags from the caption. The real backend asks Claude (about a cent a call); this is the offline fallback. */
export function suggestHashtags(caption: string, have: string[] = []) {
  const out = new Set<string>();
  for (const [re, tags] of TAG_MAP) if (re.test(caption)) tags.forEach(t => out.add(t));
  ['brooklynbakery', 'nycfood', 'smallbatch'].forEach(t => out.add(t));
  return [...out].filter(t => !have.includes(t)).slice(0, 12);
}
/** Finds "comment WORD" style keywords in a caption or first comment. */
export function findKeywords(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:comment|type|reply|dm me|dm us|send)\s+["“']?([A-Za-z][A-Za-z0-9]{1,19})["”']?/gi)) out.add(m[1].toUpperCase());
  for (const m of text.matchAll(/\b([A-Z]{3,15})\b/g)) if (!['DM', 'THE', 'AND', 'NYC', 'USA'].includes(m[1])) out.add(m[1]);
  return [...out];
}
export const CAPTION_LIMIT: Record<Platform, number> = { instagram: 2200, facebook: 63206, tiktok: 2200, youtube: 5000, pinterest: 500 };
export const HASHTAG_LIMIT = 30; // Instagram's limit per post, counting the caption and your own comments
export const MODES: Record<Platform, { mode: Mode; label: string }[]> = {
  instagram: [{ mode: 'feed', label: 'Post' }, { mode: 'reel', label: 'Reel' }, { mode: 'trial_reel', label: 'Trial reel' }, { mode: 'reel_and_trial', label: 'Reel and trial reel' }, { mode: 'story', label: 'Story' }],
  facebook: [{ mode: 'feed', label: 'Post' }, { mode: 'reel', label: 'Reel' }, { mode: 'feed_and_reel', label: 'Post and reel' }, { mode: 'story', label: 'Story' }],
  tiktok: [{ mode: 'inbox_draft', label: 'Send to TikTok inbox' }],
  youtube: [{ mode: 'short', label: 'Short' }],
  pinterest: [{ mode: 'pin', label: 'Pin' }],
};
export function defaultMode(p: Platform, f: Format): Mode {
  if (p === 'tiktok') return 'inbox_draft';
  if (p === 'youtube') return 'short';
  if (p === 'pinterest') return 'pin';
  if (f === 'story') return 'story';
  return f === 'reel' ? 'reel' : 'feed';
}
/** Problems that block scheduling, and warnings that don't. */
export function checkPost(p: StudioPost, channels: Channel[], media: MediaItem[], automationKeywords: string[]) {
  const errors: string[] = []; const warnings: string[] = [];
  const ms = p.media_ids.map(id => media.find(m => m.id === id)).filter(Boolean) as MediaItem[];
  if (!p.targets.length) errors.push('Pick at least one account to post to.');
  if (!ms.length) errors.push('Add a photo or video.');
  if (p.format === 'carousel' && (ms.length < 2 || ms.length > 20)) errors.push('A carousel needs 2 to 20 photos or videos.');
  if (p.format === 'reel' && ms[0] && ms[0].type !== 'video') errors.push('A reel needs a video.');
  if (p.format === 'reel' && ms[0]?.orientation === 'horizontal') warnings.push('This clip is horizontal. Reels are cropped to 9:16.');
  const tags = p.hashtags.length + (p.caption.match(/#\w+/g)?.length ?? 0);
  if (tags > HASHTAG_LIMIT) errors.push(`Instagram allows ${HASHTAG_LIMIT} hashtags. You have ${tags}.`);
  for (const t of p.targets) {
    const c = channels.find(x => x.id === t.channel_id);
    if (!c) continue;
    if (!c.connected) errors.push(`${c.label} isn't connected.`);
    const len = p.caption.length + (p.hashtags_in_comment ? 0 : p.hashtags.reduce((a, h) => a + h.length + 2, 0));
    if (len > CAPTION_LIMIT[c.platform]) errors.push(`The caption is too long for ${c.label} (${len} of ${CAPTION_LIMIT[c.platform]}).`);
    if (c.platform === 'youtube' && !p.yt_title.trim()) errors.push('Add a YouTube title.');
    if (c.platform === 'youtube' && p.format !== 'reel') errors.push('YouTube takes Shorts only here: switch the format to reel.');
    if (['tiktok', 'youtube'].includes(c.platform) && ms[0]?.type === 'photo' && p.format !== 'carousel') warnings.push(`${c.label} gets a video only, so it is skipped for a single photo.`);
  }
  if (!p.scheduled_at && !p.best_time && p.status !== 'draft') errors.push('Pick a time or use the best time.');
  const kws = findKeywords(`${p.caption}\n${p.first_comment}`);
  const missing = kws.filter(k => !automationKeywords.includes(k.toLowerCase()));
  return { errors, warnings, keywords: kws, missing };
}

// ---------- Best time to post (from your own published posts)
export function bestSlots(posts: StudioPost[], platform: Platform, channels: Channel[]) {
  const ids = new Set(channels.filter(c => c.platform === platform).map(c => c.id));
  const byHour = new Map<number, { n: number; views: number }>();
  for (const p of posts) {
    if (p.status !== 'published' || !p.published_at || !p.stats || !p.targets.some(t => ids.has(t.channel_id))) continue;
    const h = new Date(p.published_at).getUTCHours();
    const b = byHour.get(h) ?? { n: 0, views: 0 }; b.n++; b.views += Math.log10(1 + p.stats.views); byHour.set(h, b);
  }
  return [...byHour.entries()].filter(([, b]) => b.n >= 2).map(([h, b]) => ({ hour: h, score: b.views / b.n, posts: b.n })).sort((a, b) => b.score - a.score);
}
/** The next free best hour after `from` for this platform, skipping hours already taken. */
export function nextBestTime(posts: StudioPost[], platform: Platform, channels: Channel[], from: number, taken: Set<string> = new Set()) {
  const slots = bestSlots(posts, platform, channels).slice(0, 3).map(s => s.hour);
  const hours = slots.length ? slots : [15, 19, 23];
  for (let d = 0; d < 60; d++) {
    for (const h of [...hours].sort((a, b) => a - b)) {
      const t = new Date(from); t.setUTCDate(t.getUTCDate() + d); t.setUTCHours(h, 0, 0, 0);
      const iso = t.toISOString();
      if (t.getTime() > from + 10 * 60_000 && !taken.has(iso)) return iso;
    }
  }
  return new Date(from + 3600_000).toISOString();
}

// ---------- Batch trial reels
export interface BatchSpec { clip_ids: string[]; hooks: [string, string][]; pairing: 'every' | 'rotate'; caption: string; first_comment: string; per_day: number; start_day: string; channel_ids: string[]; also_tiktok: boolean }
export interface BatchItem { clip_id: string; hook: [string, string] }
export function parseHooks(text: string): [string, string][] {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [a, b] = l.split('|').map(s => s.trim()); return [a, b ?? ''] as [string, string]; }).slice(0, 30);
}
export function batchItems(s: BatchSpec): BatchItem[] {
  if (!s.clip_ids.length || !s.hooks.length) return [];
  if (s.pairing === 'every') return s.hooks.flatMap(h => s.clip_ids.map(c => ({ clip_id: c, hook: h })));
  const n = Math.max(s.hooks.length, s.clip_ids.length);
  return Array.from({ length: n }, (_, i) => ({ clip_id: s.clip_ids[i % s.clip_ids.length], hook: s.hooks[i % s.hooks.length] }));
}
/** Spreads posts over days at the given rate, between 9am and 9pm UTC, with the same hook never twice in a day. */
export function spread(items: BatchItem[], perDay: number, startDay: string) {
  const out: (BatchItem & { at: string })[] = [];
  const queue = [...items]; let day = 0;
  while (queue.length && day < 120) {
    const used = new Set<string>(); const today: BatchItem[] = [];
    for (let i = 0; i < queue.length && today.length < perDay;) {
      const k = queue[i].hook.join('|');
      if (used.has(k) && queue.some((q, j) => j > i && !used.has(q.hook.join('|')))) { i++; continue; }
      used.add(k); today.push(queue.splice(i, 1)[0]);
    }
    const gap = 12 / Math.max(1, today.length);
    today.forEach((it, i) => {
      const t = new Date(`${startDay}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + day);
      t.setUTCHours(9, 0, 0, 0); t.setTime(t.getTime() + Math.round(i * gap * 60) * 60_000);
      out.push({ ...it, at: t.toISOString() });
    });
    day++;
  }
  return out;
}

// ---------- DM research and ideas
export type Origin = 'instagram_dm' | 'instagram_comment' | 'facebook_dm' | 'facebook_comment' | 'tiktok_comment';
export interface Utterance { text: string; at: ISO; origin: Origin; contact: string }
export interface Theme { key: string; label: string; match: RegExp; ideas: IdeaSeed[] }
export interface IdeaSeed { format: Format; title: string; hook: string; slides?: string[] }
export const THEMES: Theme[] = [
  { key: 'price', label: 'Prices and sizes', match: /\b(price|prices|cost|how much|\$|budget|per slice|quote)\b/i, ideas: [
    { format: 'carousel', title: 'What a custom cake really costs', hook: 'Why a 3-tier cake is $480 (and where every dollar goes)', slides: ['What a 3-tier cake really costs', 'Ingredients: $96', 'Time: 9 hours of hands', 'Delivery and setup', 'How to get the most for your budget', 'Comment PRICE for our price list'] },
    { format: 'reel', title: 'Price list in 7 seconds', hook: 'Our prices, no DM needed | Comment PRICE for the full list' }] },
  { key: 'delivery', label: 'Delivery and pickup', match: /\b(deliver|delivery|ship|pickup|pick up|brooklyn|manhattan|queens|open on|hours|sunday)\b/i, ideas: [
    { format: 'carousel', title: 'Where we deliver, on one map', hook: 'Yes, we deliver to you (probably)', slides: ['Do we deliver to you?', 'Brooklyn: free over $60', 'Manhattan and Queens: $15', 'Pickup hours', 'Order by Thursday for the weekend'] },
    { format: 'story', title: 'Pickup hours sticker', hook: 'Open Sunday 8 to 2' }] },
  { key: 'diet', label: 'Gluten free, vegan, allergies', match: /\b(gluten|vegan|dairy|nut|allerg|celiac|egg free|sugar free)\b/i, ideas: [
    { format: 'reel', title: 'Gluten free that doesn\'t taste gluten free', hook: 'You keep asking | Yes, it\'s gluten free' },
    { format: 'carousel', title: 'Our allergy guide', hook: 'Every allergy question you DM us, answered', slides: ['Your allergy questions, answered', 'Gluten free: Fridays', 'Vegan: always 3 options', 'Nuts: separate tools', 'Ask us anything'] }] },
  { key: 'wedding', label: 'Weddings and events', match: /\b(wedding|engagement|bride|venue|event|party|tasting|tiers?)\b/i, ideas: [
    { format: 'reel', title: 'Wedding cake delivery, start to finish', hook: 'Delivering a 4-tier cake across Brooklyn | We made it (barely)' },
    { format: 'carousel', title: 'How to book your wedding cake', hook: '5 steps from tasting to the big day', slides: ['Booking your wedding cake', '1. Book a tasting', '2. Pick 3 flavors', '3. Design call', '4. Deposit', '5. We deliver and set up'] }] },
  { key: 'custom', label: 'Custom orders and changes', match: /\b(custom|design|name on|could you do|instead of|dozen|change|order)\b/i, ideas: [
    { format: 'reel', title: 'From your sketch to the cake', hook: 'You sent a napkin drawing | We made it real' }] },
  { key: 'holiday', label: 'Holiday menu and gifts', match: /\b(holiday|christmas|menu|gift|box|new year|stocking)\b/i, ideas: [
    { format: 'carousel', title: 'The holiday menu, slide by slide', hook: 'Everything on the holiday menu', slides: ['Holiday menu 2026', 'Panettone', 'Gingerbread box', 'Stollen', 'Order by Dec 20', 'Comment MENU'] }] },
];
export interface ThemeRow { key: string; label: string; count: number; prev: number; quotes: Utterance[]; by_origin: Partial<Record<Origin, number>>; ideas: (IdeaSeed & { id: string })[] }
export function research(us: Utterance[], now: number, days: number): ThemeRow[] {
  const ms = days * 86400_000;
  return THEMES.map(t => {
    const hit = us.filter(u => t.match.test(u.text));
    const cur = hit.filter(u => now - Date.parse(u.at) <= ms);
    const prev = hit.filter(u => now - Date.parse(u.at) > ms && now - Date.parse(u.at) <= 2 * ms).length;
    const by_origin: ThemeRow['by_origin'] = {};
    for (const u of cur) by_origin[u.origin] = (by_origin[u.origin] ?? 0) + 1;
    return { key: t.key, label: t.label, count: cur.length, prev, quotes: [...cur].sort((a, b) => b.at.localeCompare(a.at)).filter((u, i, a) => a.findIndex(x => x.text === u.text) === i).slice(0, 4), by_origin, ideas: t.ideas.map((i, n) => ({ ...i, id: `${t.key}_${n}` })) };
  }).filter(r => r.count > 0).sort((a, b) => b.count - a.count);
}

// ---------- Customer journey
export type EntryKind = 'comment' | 'link_in_bio' | 'story' | 'ad' | 'dm';
export const STEPS = ['engaged', 'dm', 'email', 'booked', 'paid'] as const;
export type Step = typeof STEPS[number];
export const STEP_LABEL: Record<Step, string> = { engaged: 'Engaged', dm: 'In the DMs', email: 'Gave their email', booked: 'Booked a tasting or call', paid: 'Paid' };
export interface JourneyLead { id: string; at: ISO; platform: 'instagram' | 'facebook' | 'tiktok'; entry: EntryKind; keyword: string | null; variant: 'A' | 'B' | null; reached: Step; value_cents: number; post_id: string | null }
export const PLATFORM_LABEL: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube', pinterest: 'Pinterest' };
export const entryLabel = (l: Pick<JourneyLead, 'entry' | 'keyword'>) => l.entry === 'comment' ? `Comment "${l.keyword}"` : ({ link_in_bio: 'Link in bio', story: 'Story reply', ad: 'Ad', dm: 'DM' } as Record<string, string>)[l.entry];
export interface FunnelRow { key: string; label: string; counts: Record<Step, number>; revenue_cents: number }
export interface JourneyReport {
  days: number; total: FunnelRow; byPlatform: FunnelRow[]; byEntry: FunnelRow[];
  flows: { from: string; to: string; n: number; col: 0 | 1 }[];   // platform -> entry -> outcome, for the flow chart
  ab: { keyword: string; a: { n: number; email: number }; b: { n: number; email: number }; z: number | null; a_text: string; b_text: string } | null;
  daily: { day: string; engaged: number; paid: number }[];
  best: { platform: string; rate: number; vs: string; vsRate: number; ratio: number } | null;
}
const at = (s: Step) => STEPS.indexOf(s);
function funnel(key: string, label: string, ls: JourneyLead[]): FunnelRow {
  const counts = Object.fromEntries(STEPS.map(s => [s, ls.filter(l => at(l.reached) >= at(s)).length])) as Record<Step, number>;
  return { key, label, counts, revenue_cents: ls.reduce((a, l) => a + (l.reached === 'paid' ? l.value_cents : 0), 0) };
}
export const outcome = (l: JourneyLead) => l.reached === 'paid' ? 'Paid' : l.reached === 'booked' ? 'Booked' : l.reached === 'email' ? 'Gave email' : 'Not yet';
export function journey(all: JourneyLead[], now: number, days: number, abText: [string, string]): JourneyReport {
  const ls = all.filter(l => now - Date.parse(l.at) <= days * 86400_000);
  const group = <K extends string>(f: (l: JourneyLead) => K, lab: (k: K, l: JourneyLead) => string) => {
    const m = new Map<K, JourneyLead[]>(); for (const l of ls) { const k = f(l); m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m.entries()].map(([k, v]) => funnel(k, lab(k, v[0]), v)).sort((a, b) => b.counts.engaged - a.counts.engaged);
  };
  const byPlatform = group(l => l.platform, k => PLATFORM_LABEL[k]);
  const byEntry = group(l => l.entry === 'comment' ? `comment:${l.keyword}` : l.entry, (_, l) => entryLabel(l));
  const flows: JourneyReport['flows'] = [];
  const add = (from: string, to: string, col: 0 | 1) => { const f = flows.find(x => x.from === from && x.to === to && x.col === col); if (f) f.n++; else flows.push({ from, to, n: 1, col }); };
  for (const l of ls) { add(PLATFORM_LABEL[l.platform], entryLabel(l), 0); add(entryLabel(l), outcome(l), 1); }
  const abLs = ls.filter(l => l.variant);
  let ab: JourneyReport['ab'] = null;
  if (abLs.length) {
    const side = (v: 'A' | 'B') => { const x = abLs.filter(l => l.variant === v); return { n: x.length, email: x.filter(l => at(l.reached) >= at('email')).length }; };
    const a = side('A'); const b = side('B');
    const p = (a.email + b.email) / Math.max(1, a.n + b.n);
    const se = Math.sqrt(p * (1 - p) * (1 / Math.max(1, a.n) + 1 / Math.max(1, b.n)));
    ab = { keyword: abLs[0].keyword ?? '', a, b, z: se ? (b.email / Math.max(1, b.n) - a.email / Math.max(1, a.n)) / se : null, a_text: abText[0], b_text: abText[1] };
  }
  const daily: JourneyReport['daily'] = [];
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(now - d * 86400_000).toISOString().slice(0, 10);
    const x = ls.filter(l => l.at.slice(0, 10) === day);
    daily.push({ day, engaged: x.length, paid: x.filter(l => l.reached === 'paid').length });
  }
  const rated = byPlatform.filter(r => r.counts.engaged >= 20).map(r => ({ label: r.label, rate: r.counts.paid / r.counts.engaged }));
  const top = [...rated].sort((a, b) => b.rate - a.rate)[0];
  const most = [...byPlatform].sort((a, b) => b.counts.engaged - a.counts.engaged)[0];
  const best = top && most && top.label !== most.label && top.rate > 0 ? { platform: top.label, rate: top.rate, vs: most.label, vsRate: most.counts.paid / Math.max(1, most.counts.engaged), ratio: top.rate / Math.max(0.0001, most.counts.paid / Math.max(1, most.counts.engaged)) } : null;
  return { days, total: funnel('all', 'All', ls), byPlatform, byEntry, flows, ab, daily, best };
}

// ---------- Seeded random, shared by the mock
export function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

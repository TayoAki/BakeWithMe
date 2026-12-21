// In-memory content studio for the prototype. The real backend implements the same StudioApi:
// media comes from a watched cloud folder and is tagged by a vision model, posts publish through each
// platform's API at the scheduled time, and the journey is built from contacts, threads and attribution.
import type { Automation, FlowEdge, FlowNode, IgAccount, Role } from './types';
import {
  batchItems, checkPost, journey, nextBestTime, research, rng, spread, suggestHashtags,
  type BatchSpec, type Channel, type JourneyLead, type JourneyReport, type MediaItem, type MediaTags, type Platform, type PostStats, type Slide, type StudioPost, type ThemeRow, type Utterance, type EntryKind,
} from './studio';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const wait = <T,>(v: T, ms = 100) => new Promise<T>(r => setTimeout(() => r(v), ms));
const H = 3600_000; const DAY = 24 * H;

export interface StudioHost { now(): number; emit(): void; role(): Role; accounts(): IgAccount[]; automations(): Automation[]; utterances(): Utterance[] }
export interface AbTest { keyword: string; a_text: string; b_text: string; enabled: boolean }
export interface KeywordRule { keyword: string; automation_id: string; name: string }
export interface StudioOverview {
  channels: Channel[]; media: MediaItem[]; posts: StudioPost[]; keywords: KeywordRule[]; ab: AbTest;
  trial_per_day: number; people: string[]; locations: string[]; tagging: number;
}
export interface ScriptFrame { kind: 'post' | 'dm' | 'booking' | 'bio' | 'missing'; title: string; lines: { who: 'us' | 'them' | 'sys'; text: string }[] }
export interface StudioApi {
  overview(): Promise<StudioOverview>;
  journey(days: number): Promise<JourneyReport>;
  journeyScript(entry: string): Promise<ScriptFrame[]>;
  research(days: number): Promise<ThemeRow[]>;
  importFolder(): Promise<number>;
  retag(id: string, patch: Partial<MediaTags>): Promise<void>;
  removeMedia(id: string): Promise<void>;
  hashtags(caption: string, have: string[]): Promise<string[]>;
  bestTime(channelIds: string[]): Promise<string>;
  savePost(p: StudioPost, action: 'draft' | 'schedule' | 'now'): Promise<string>;
  deletePost(id: string): Promise<void>;
  scheduleBatch(spec: BatchSpec): Promise<{ count: number; first: string; last: string }>;
  setAb(ab: AbTest): Promise<void>;
  setTrialPerDay(n: number): Promise<void>;
  tick(): void;
}

const ACTIVITIES: [string, MediaTags['shot'], MediaTags['kind'], string, string[], MediaItem['type'], MediaItem['orientation'], [string, string]][] = [
  ['Laminating croissant dough', 'B-roll', 'Behind the scenes', 'Bakery kitchen', [], 'video', 'vertical', ['#E9C46A', '#B5651D']],
  ['Piping buttercream roses', 'B-roll', 'How-to', 'Bakery kitchen', [], 'video', 'vertical', ['#F7C6D0', '#E56B8A']],
  ['Morning selfie with flour on face', 'Selfie', 'Lifestyle', 'Bakery kitchen', ['Sam'], 'photo', 'vertical', ['#F2D7B6', '#C98F5A']],
  ['Pulling sourdough out of the oven', 'B-roll', 'Behind the scenes', 'Bakery kitchen', [], 'video', 'vertical', ['#8C5A2B', '#3E2410']],
  ['4-tier wedding cake on display', 'Product', 'Product', 'The Glasshouse venue', [], 'photo', 'vertical', ['#FFFFFF', '#E7D8C9']],
  ['Delivering a wedding cake', 'Candid', 'Customer story', 'The Glasshouse venue', ['Sam', 'Rio'], 'video', 'vertical', ['#CFE3D6', '#5E8C6A']],
  ['Storefront at sunrise', 'Scenery', 'Lifestyle', 'Front of shop', [], 'photo', 'horizontal', ['#FFB347', '#6A4C93']],
  ['Latte art pour', 'B-roll', 'Product', 'Front counter', [], 'video', 'vertical', ['#D9B38C', '#6F4E37']],
  ['Lena picking up her birthday cake', 'Candid', 'Customer story', 'Front counter', ['Lena'], 'photo', 'vertical', ['#C3B1E1', '#7D5BA6']],
  ['Talking about our gluten free menu', 'Talking head', 'How-to', 'Bakery kitchen', ['Sam'], 'video', 'vertical', ['#F4E1C1', '#9C6644']],
  ['Croissant cross-section close-up', 'Product', 'Product', 'Bakery kitchen', [], 'photo', 'square', ['#F6C453', '#A0522D']],
  ['Flour dust in slow motion', 'B-roll', 'Behind the scenes', 'Bakery kitchen', [], 'video', 'vertical', ['#F5F5F0', '#BDB6A8']],
  ['Saturday market stall', 'Scenery', 'Lifestyle', 'Brooklyn market', ['Rio'], 'photo', 'horizontal', ['#9AD1D4', '#007EA7']],
  ['Holiday gift boxes stacked', 'Product', 'Product', 'Front counter', [], 'photo', 'vertical', ['#C1121F', '#2D6A4F']],
  ['Team laughing at 5am', 'Candid', 'Behind the scenes', 'Bakery kitchen', ['Sam', 'Rio', 'Jo'], 'photo', 'horizontal', ['#FFD6A5', '#FF8C42']],
  ['Scoring sourdough loaves', 'B-roll', 'How-to', 'Bakery kitchen', [], 'video', 'vertical', ['#E8D5B5', '#8B6B4A']],
  ['Tasting plate for a couple', 'Product', 'Customer story', 'Front counter', [], 'photo', 'vertical', ['#FBE7C6', '#B4A7D6']],
  ['Selfie with the panettone batch', 'Selfie', 'Product', 'Bakery kitchen', ['Sam'], 'photo', 'vertical', ['#F9DC5C', '#C3423F']],
  ['Walking to the shop in the snow', 'B-roll', 'Lifestyle', 'Brooklyn street', ['Sam'], 'video', 'vertical', ['#DDE7F0', '#7895B2']],
  ['Glazing gingerbread', 'B-roll', 'How-to', 'Bakery kitchen', [], 'video', 'vertical', ['#C68B59', '#5C3D2E']],
  ['Wide shot of the café at lunch', 'Scenery', 'Lifestyle', 'Front of shop', [], 'video', 'horizontal', ['#EAD7C3', '#8E7DBE']],
  ['Packing online orders', 'B-roll', 'Behind the scenes', 'Back room', ['Jo'], 'video', 'vertical', ['#D0E1D4', '#71816D']],
  ['Engagement cake topper close-up', 'Product', 'Product', 'Bakery kitchen', [], 'photo', 'vertical', ['#FADADD', '#D4A5A5']],
  ['Explaining how to store sourdough', 'Talking head', 'How-to', 'Front counter', ['Sam'], 'video', 'vertical', ['#EFE6DD', '#A47551']],
];
const NEW_SHOTS = ['IMG_4102.MOV', 'IMG_4105.HEIC', 'IMG_4111.MOV', 'IMG_4113.HEIC'];
const NEW_TAGS: [string, MediaTags['shot'], MediaTags['kind'], string, string[], MediaItem['type'], MediaItem['orientation'], [string, string]][] = [
  ['Cutting a slice of yule log', 'B-roll', 'Product', 'Bakery kitchen', [], 'video', 'vertical', ['#6B3E26', '#F2E8CF']],
  ['Selfie in the holiday window', 'Selfie', 'Lifestyle', 'Front of shop', ['Sam'], 'photo', 'vertical', ['#BC4749', '#F2E8CF']],
  ['Kids decorating cookies', 'Candid', 'Customer story', 'Front counter', [], 'video', 'horizontal', ['#A7C957', '#F28482']],
  ['Box of macarons from above', 'Product', 'Product', 'Front counter', [], 'photo', 'square', ['#FFC8DD', '#BDE0FE']],
];
const EXTRA_UTTERANCES: [string, Utterance['origin']][] = [
  ['How much is a 2 tier cake for 40 people?', 'instagram_dm'], ['price for a dozen croissants?', 'instagram_comment'], ['Do you have a price list?', 'facebook_dm'],
  ['What does a wedding cake cost roughly', 'instagram_dm'], ['how much for the gingerbread box', 'instagram_comment'], ['is the panettone gluten free??', 'instagram_comment'],
  ['Do you have anything vegan for a party of 12?', 'instagram_dm'], ['My son has a nut allergy, is that ok?', 'facebook_dm'], ['gluten free options on Sunday?', 'tiktok_comment'],
  ['Celiac here, do you use separate tools?', 'instagram_dm'], ['vegan croissants when', 'tiktok_comment'], ['Any dairy free cakes?', 'facebook_comment'],
  ['Do you deliver to Queens?', 'instagram_dm'], ['Are you open on Sunday?', 'facebook_dm'], ['Can I pick up at 7am', 'instagram_dm'], ['do you ship to NJ', 'tiktok_comment'],
  ['We are getting married in June, do you do tastings?', 'instagram_dm'], ['Need a cake for our engagement party', 'facebook_dm'], ['Is The Glasshouse a venue you deliver to?', 'instagram_dm'],
  ['wedding cake goals 😍 do you travel', 'instagram_comment'], ['Can you put a name on it?', 'instagram_dm'], ['Could you do 2 dozen instead of 1?', 'instagram_dm'],
  ['Custom design from a photo?', 'facebook_dm'], ['When does the holiday menu end?', 'instagram_comment'], ['Gift boxes for my office?', 'facebook_dm'], ['MENU', 'instagram_comment'],
];

export class StudioMock implements StudioApi {
  private host: StudioHost;
  private seq = 0;
  private channels: Channel[] = [];
  private media: MediaItem[] = [];
  private posts: StudioPost[] = [];
  private leads: JourneyLead[] = [];
  private corpus: Utterance[] = [];
  private ab: AbTest = { keyword: 'MENU', a_text: "Hi! Here's our holiday menu with prices: yourbrand.example/menu", b_text: 'Hi! Is this for 6 people or 12? Reply with a number and I\'ll send the right menu.', enabled: true };
  private trialPerDay = 8;
  private imported = 0;
  constructor(host: StudioHost) { this.host = host; this.seed(); }

  reset() { this.seq = 0; this.imported = 0; this.trialPerDay = 8; this.seed(); }
  private id(p: string) { return `${p}_${++this.seq}`; }
  private iso(add = 0) { return new Date(this.host.now() + add).toISOString(); }
  private admin() { if (!['owner', 'admin'].includes(this.host.role())) throw new Error('Only owners and admins can post or change content settings.'); }
  private keywords() {
    const out: { keyword: string; automation_id: string; name: string }[] = [];
    for (const a of this.host.automations()) if (a.enabled && a.trigger.type === 'comment.received') for (const k of a.trigger.keywords) out.push({ keyword: k.toLowerCase(), automation_id: a.id, name: a.name });
    return out;
  }

  // ---------- Seed
  private seed() {
    const now = this.host.now();
    const r = rng(7);
    const ig = this.host.accounts();
    this.channels = [
      ...ig.map(a => ({ id: `ch_${a.id}`, platform: 'instagram' as Platform, handle: a.username, label: `@${a.username}`, connected: a.status === 'connected', note: '' })),
      { id: 'ch_fb', platform: 'facebook', handle: 'yourbrandbakery', label: 'Your Brand Bakery (Facebook Page)', connected: true, note: '' },
      { id: 'ch_tt', platform: 'tiktok', handle: 'yourbrandbakery', label: '@yourbrandbakery (TikTok)', connected: true, note: 'TikTok only lets approved apps post directly, so we send the video to your TikTok inbox. Open TikTok, pick a topic and post from there.' },
      { id: 'ch_yt', platform: 'youtube', handle: 'yourbrandbakery', label: 'Your Brand Bakery (YouTube)', connected: true, note: '' },
      { id: 'ch_pin', platform: 'pinterest', handle: 'yourbrandbakery', label: 'Holiday baking (Pinterest board)', connected: false, note: 'Connect Pinterest in Integrations to post pins.' },
    ];
    this.media = ACTIVITIES.map((a, i) => this.mediaFrom(a, i, now - (60 - i * 2.3) * DAY, `iCloud Drive/Content/${i < 12 ? '2026-11' : '2026-12'}`));
    // Published history: 46 posts over 60 days across channels; a few go big.
    this.posts = [];
    const caps = ['Holiday menu is live. Comment MENU and we\'ll DM you prices.', '4am lamination, every single day', 'Lena\'s birthday cake, 3 layers of joy', 'Gluten free Fridays are back', 'Delivering a 4-tier cake across Brooklyn', 'How to store sourdough so it lasts a week', 'Panettone batch #3', 'Comment CAKE for our custom cake guide'];
    const hours = [15, 19, 23, 13, 17];
    for (let i = 0; i < 46; i++) {
      const day = i < 30 ? 60 - Math.floor(i * 1.5) : 45 - i; // daily for the last two weeks
      const h = hours[Math.floor(r() * hours.length)];
      const t = new Date(now - day * DAY); t.setUTCHours(h, 0, 0, 0);
      const m = this.media[Math.floor(r() * this.media.length)];
      const plat = r(); const ch = plat < 0.55 ? 'ch_acc_1' : plat < 0.7 ? 'ch_acc_2' : plat < 0.85 ? 'ch_fb' : plat < 0.95 ? 'ch_tt' : 'ch_yt';
      const reel = m.type === 'video';
      const boost = h === 19 ? 3.2 : h === 23 ? 2.2 : h === 15 ? 1.4 : 0.8;
      let views = Math.round((800 + r() * 4000) * boost * (reel ? 2.4 : 1));
      if (i === 31) views = 512_400;
      if (i === 40) views = 86_200;
      const p = this.blankPost();
      Object.assign(p, {
        id: this.id('sp'), created_at: new Date(t.getTime() - DAY).toISOString(), status: ch === 'ch_tt' ? 'sent_to_inbox' : 'published', format: reel ? 'reel' : 'post',
        media_ids: [m.id], caption: i === 31 ? 'Delivering a 4-tier cake across Brooklyn | We made it (barely)' : caps[i % caps.length], hashtags: suggestHashtags(caps[i % caps.length]).slice(0, 5),
        first_comment: i % 3 === 0 ? 'Comment MENU and we\'ll DM you the full list' : '',
        targets: [{ channel_id: ch, mode: reel ? (r() < 0.4 && ch.startsWith('ch_acc') ? 'trial_reel' : ch === 'ch_yt' ? 'short' : ch === 'ch_tt' ? 'inbox_draft' : 'reel') : 'feed' }],
        scheduled_at: t.toISOString(), published_at: t.toISOString(), best_time: r() < 0.5,
        stats: this.statsFor(views, r, i === 31),
      } satisfies Partial<StudioPost>);
      m.used_in.push(p.id);
      this.posts.push(p);
    }
    // Upcoming: a few hand-made posts plus 12 trial reels from a batch.
    const up = (inH: number, cap: string, mi: number, targets: StudioPost['targets'], extra: Partial<StudioPost> = {}) => {
      const p = this.blankPost();
      Object.assign(p, { id: this.id('sp'), created_at: this.iso(), status: 'scheduled', format: this.media[mi].type === 'video' ? 'reel' : 'post', media_ids: [this.media[mi].id], caption: cap, hashtags: suggestHashtags(cap).slice(0, 6), targets, scheduled_at: new Date(Math.ceil((now + inH * H) / H) * H).toISOString(), ...extra });
      this.posts.push(p);
    };
    up(3, 'Last call for holiday boxes! Comment MENU for prices', 13, [{ channel_id: 'ch_acc_1', mode: 'feed' }, { channel_id: 'ch_fb', mode: 'feed' }], { first_comment: 'Comment MENU and we\'ll DM you the menu', extra_comments: [{ text: '📸 Thanks @brooklynlens for the photo', delay_min: 10 }] });
    up(27, 'Gluten free panettone? You asked, we made it', 17, [{ channel_id: 'ch_acc_1', mode: 'reel_and_trial' }, { channel_id: 'ch_tt', mode: 'inbox_draft' }]);
    up(50, 'Wedding season is coming: book your tasting', 4, [{ channel_id: 'ch_acc_2', mode: 'feed' }, { channel_id: 'ch_fb', mode: 'feed_and_reel' }], { first_comment: 'Comment TASTING to get our calendar' });
    const clips = this.media.filter(m => m.type === 'video' && m.orientation === 'vertical').slice(0, 4).map(m => m.id);
    const hooks: [string, string][] = [['POV: it\'s 4am at a bakery', 'and the croissants are ready'], ['You asked if we deliver', 'yes, all of Brooklyn'], ['The cake that broke the internet', 'comment CAKE for the guide']];
    const batch = spread(batchItems({ clip_ids: clips, hooks, pairing: 'every', caption: '', first_comment: '', per_day: 6, start_day: new Date(now + DAY).toISOString().slice(0, 10), channel_ids: [], also_tiktok: false }), 6, new Date(now + DAY).toISOString().slice(0, 10));
    for (const b of batch) {
      const p = this.blankPost();
      Object.assign(p, { id: this.id('sp'), created_at: this.iso(), status: 'scheduled', format: 'reel', media_ids: [b.clip_id], caption: `${b.hook[0]} ${b.hook[1]}. Full menu and prices in the comments`, overlay: b.hook, batch_id: 'bt_seed', targets: [{ channel_id: 'ch_acc_1', mode: 'trial_reel' }], scheduled_at: b.at, first_comment: 'Comment MENU and we\'ll DM you prices' });
      this.posts.push(p);
    }
    // Journey: 120 days of leads. Comment keywords started 40 days ago.
    this.leads = [];
    const plats: [JourneyLead['platform'], number][] = [['instagram', 0.58], ['tiktok', 0.3], ['facebook', 0.12]];
    // Conversion by platform: Facebook brings fewer people but more of them buy.
    const conv: Record<string, number[]> = { instagram: [0.82, 0.34, 0.42, 0.36], tiktok: [0.55, 0.22, 0.3, 0.28], facebook: [0.9, 0.52, 0.58, 0.55] };
    for (let i = 0; i < 1500; i++) {
      const age = Math.pow(r(), 1.3) * 120 * DAY; // growing: more people recently
      const at = now - age;
      let x = r(); let platform: JourneyLead['platform'] = 'instagram';
      for (const [p, w] of plats) { if (x < w) { platform = p; break; } x -= w; }
      const recent = age < 40 * DAY;
      const pick = r();
      let entry: EntryKind; let keyword: string | null = null;
      if (platform === 'tiktok') entry = 'link_in_bio';
      else if (recent && pick < 0.7) { entry = 'comment'; keyword = r() < 0.7 ? 'MENU' : 'CAKE'; }
      else entry = platform === 'facebook' ? (pick < 0.6 ? 'link_in_bio' : pick < 0.8 ? 'ad' : 'dm') : (pick < 0.55 ? 'link_in_bio' : pick < 0.7 ? 'story' : pick < 0.85 ? 'ad' : 'dm');
      const variant = keyword === 'MENU' ? (r() < 0.5 ? 'A' : 'B') : null;
      const rates = [...conv[platform]];
      if (variant === 'B') rates[1] += 0.3;
      if (entry === 'ad') rates[2] += 0.1;
      let reached: JourneyLead['reached'] = 'engaged';
      const steps: JourneyLead['reached'][] = ['dm', 'email', 'booked', 'paid'];
      for (let s = 0; s < 4; s++) { if (r() < rates[s]) reached = steps[s]; else break; }
      this.leads.push({ id: `jl_${i}`, at: new Date(at).toISOString(), platform, entry, keyword, variant, reached, value_cents: Math.round((40 + r() * (entry === 'ad' ? 520 : 160)) * 100), post_id: null });
    }
    this.corpus = [];
    for (let k = 0; k < 3; k++) for (const [text, origin] of EXTRA_UTTERANCES) this.corpus.push({ text, origin, at: new Date(now - r() * (k === 0 ? 7 : 28) * DAY).toISOString(), contact: ['mia.k', 'nori.eats', 'hana.lee', 'oliver.b', 'jules', 'priya.bakes', 'sam.w', 'dee.cakes'][Math.floor(r() * 8)] });
  }
  private mediaFrom(a: typeof ACTIVITIES[number], i: number, at: number, folder: string, tagged = true): MediaItem {
    const [activity, shot, kind, location, people, type, orientation, colors] = a;
    return {
      id: this.id('md'), name: type === 'video' ? `IMG_${3800 + i * 7}.MOV` : `IMG_${3800 + i * 7}.HEIC`, type, orientation, duration_s: type === 'video' ? 6 + (i * 5) % 40 : null,
      colors, folder, taken_at: new Date(at).toISOString(), added_at: new Date(at + H).toISOString(),
      tags: tagged ? { activity, shot, kind, people, location, description: `${activity}${people.length ? ` with ${people.join(', ')}` : ''}. ${orientation === 'vertical' ? 'Vertical, good for reels and stories.' : orientation === 'square' ? 'Square, good for the feed.' : 'Horizontal, crop for reels.'}`, by: 'ai' } : null,
      used_in: [],
    };
  }
  private statsFor(views: number, r: () => number, viral = false): PostStats {
    return { views, likes: Math.round(views * (0.04 + r() * 0.03)), comments: Math.round(views * 0.004), shares: Math.round(views * (viral ? 0.03 : 0.006)), saves: Math.round(views * 0.008), follows: Math.round(views * (viral ? 0.012 : 0.003)), leads: Math.round(views * (viral ? 0.0011 : 0.0016) + r() * 2) };
  }
  blankPost(): StudioPost {
    return { id: '', created_at: this.iso(), status: 'draft', format: 'post', media_ids: [], caption: '', hashtags: [], hashtags_in_comment: false, first_comment: '', extra_comments: [], collaborators: [], user_tags: [], yt_title: '', targets: [], scheduled_at: null, best_time: true, published_at: null, batch_id: null, overlay: null, slides: null, idea_id: null, error: null, stats: null };
  }

  // ---------- Reads
  async overview(): Promise<StudioOverview> {
    const ppl = new Set<string>(); const locs = new Set<string>();
    for (const m of this.media) if (m.tags) { m.tags.people.forEach(p => ppl.add(p)); locs.add(m.tags.location); }
    return wait(clone({
      channels: this.channels, media: [...this.media].sort((a, b) => b.added_at.localeCompare(a.added_at)), posts: this.posts, keywords: this.keywords(), ab: this.ab,
      trial_per_day: this.trialPerDay, people: [...ppl].sort(), locations: [...locs].sort(), tagging: this.media.filter(m => !m.tags).length,
    }));
  }
  async journey(days: number) { return wait(clone(journey(this.leads, this.host.now(), days, [this.ab.a_text, this.ab.b_text]))); }
  async research(days: number) { return wait(clone(research([...this.host.utterances(), ...this.corpus], this.host.now(), days))); }
  async journeyScript(entry: string): Promise<ScriptFrame[]> {
    const autos = this.host.automations().filter(a => a.enabled);
    const [kind, kw] = entry.split(':');
    const frames: ScriptFrame[] = [];
    let a: Automation | undefined;
    if (kind === 'comment') {
      frames.push({ kind: 'post', title: 'They see your post and comment', lines: [{ who: 'us', text: this.posts.find(p => p.caption.toUpperCase().includes(kw))?.caption ?? `Comment ${kw} and we'll DM you` }, { who: 'them', text: kw }] });
      a = autos.find(x => x.trigger.type === 'comment.received' && x.trigger.keywords.includes(kw.toLowerCase()));
    } else if (kind === 'link_in_bio') {
      frames.push({ kind: 'bio', title: 'They tap your link in bio', lines: [{ who: 'us', text: 'DM us to order' }, { who: 'us', text: 'Get a cake quote' }, { who: 'us', text: 'Book a tasting' }] });
      a = autos.find(x => x.trigger.type === 'bio.dm');
    } else if (kind === 'story') {
      frames.push({ kind: 'post', title: 'They reply to your story', lines: [{ who: 'us', text: 'Story: today\'s bake' }, { who: 'them', text: 'omg I need these' }] });
      a = autos.find(x => x.trigger.type === 'message.received' && x.trigger.kind === 'story_reply');
    } else if (kind === 'ad') {
      frames.push({ kind: 'post', title: 'They tap "Send message" on your ad', lines: [{ who: 'us', text: 'Wedding cakes, made in Brooklyn. Tap to ask about June dates.' }, { who: 'them', text: 'Hi! Is June 14 free?' }] });
      a = autos.find(x => x.trigger.type === 'ad.click');
    } else {
      frames.push({ kind: 'post', title: 'They DM you first', lines: [{ who: 'them', text: 'Hi, do you do custom cakes?' }] });
      a = autos.find(x => x.trigger.type === 'message.received' && !x.trigger.kind && !x.trigger.keywords.length);
    }
    if (!a) { frames.push({ kind: 'missing', title: 'Nothing answers them automatically', lines: [{ who: 'us', text: kind === 'comment' ? `No automation replies to "${kw}". They wait until someone on the team sees it.` : 'Someone on the team replies by hand.' }] }); return wait(frames); }
    const dm: ScriptFrame = { kind: 'dm', title: `Your DM flow: ${a.name}`, lines: [] };
    let booking = false;
    const g = a.graph; let cur: FlowNode | undefined = g.nodes.find(n => n.type === 'trigger'); const seen = new Set<string>();
    for (let i = 0; i < 30 && cur && !seen.has(cur.id); i++) {
      seen.add(cur.id);
      const n: FlowNode = cur;
      if (n.type === 'private_reply' || n.type === 'message') dm.lines.push({ who: 'us', text: n.text });
      if (n.type === 'ask') { dm.lines.push({ who: 'us', text: n.question }); dm.lines.push({ who: 'them', text: n.validate === 'email' ? 'sam.jones@example.com' : n.validate === 'phone' ? '+1 718 555 0142' : 'yes' }); }
      if (n.type === 'booking_link') { dm.lines.push({ who: 'us', text: `${n.text}: calendly.com/yourbrand/tasting` }); booking = true; }
      if (n.type === 'handoff') dm.lines.push({ who: 'sys', text: 'The team takes over here' });
      if (n.type === 'tag') dm.lines.push({ who: 'sys', text: `Tagged ${n.tag}` });
      if (n.type === 'deal') dm.lines.push({ who: 'sys', text: `Deal opened: ${n.title}` });
      if (n.type === 'wait') break;
      const port: string = n.type === 'ask' ? 'answered' : n.type === 'condition' ? 'yes' : 'next';
      const e: FlowEdge | undefined = g.edges.find(x => x.from === n.id && x.port === port);
      cur = e ? g.nodes.find(x => x.id === e.to) : undefined;
    }
    if (kind === 'comment' && kw === this.ab.keyword && this.ab.enabled) dm.title += ' (half get version B of the first message)';
    frames.push(dm);
    if (booking || kind === 'link_in_bio') frames.push({ kind: 'booking', title: 'They pick a time', lines: [{ who: 'us', text: 'Tasting, 30 min' }, { who: 'them', text: 'Sat 11:00' }] });
    return wait(frames);
  }

  // ---------- Media
  async importFolder() {
    this.admin();
    const fresh = NEW_TAGS.map((a, i) => { const m = this.mediaFrom(a, 90 + i + this.imported * 4, this.host.now() - H, 'iCloud Drive/Content/Inbox', false); m.name = NEW_SHOTS[i]; m.added_at = this.iso(); return { m, a }; });
    this.imported++;
    this.media.push(...fresh.map(f => f.m));
    this.host.emit();
    // The vision model tags each file a moment later.
    fresh.forEach(({ m, a }, i) => setTimeout(() => {
      const t = this.mediaFrom(a, 0, Date.parse(m.taken_at), m.folder).tags;
      const live = this.media.find(x => x.id === m.id); if (live) { live.tags = t; this.host.emit(); }
    }, 900 + i * 350));
    return wait(fresh.length);
  }
  async retag(id: string, patch: Partial<MediaTags>) {
    const m = this.media.find(x => x.id === id); if (!m?.tags) throw new Error('Still tagging this one.');
    m.tags = { ...m.tags, ...patch, by: 'you' }; this.host.emit(); return wait(undefined);
  }
  async removeMedia(id: string) {
    this.admin();
    const m = this.media.find(x => x.id === id);
    if (m && this.posts.some(p => p.status === 'scheduled' && p.media_ids.includes(id))) throw new Error('A scheduled post uses this file. Remove it from the post first.');
    this.media = this.media.filter(x => x.id !== id); this.host.emit(); return wait(undefined);
  }

  // ---------- Posting
  async hashtags(caption: string, have: string[]) { return wait(suggestHashtags(caption, have), 350); }
  private taken() { return new Set(this.posts.filter(p => p.status === 'scheduled' && p.scheduled_at).map(p => p.scheduled_at!)); }
  async bestTime(channelIds: string[]) {
    const plat = this.channels.find(c => c.id === channelIds[0])?.platform ?? 'instagram';
    return wait(nextBestTime(this.posts, plat, this.channels, this.host.now(), this.taken()));
  }
  async savePost(input: StudioPost, action: 'draft' | 'schedule' | 'now') {
    this.admin();
    const p = clone(input);
    if (!p.id) { p.id = this.id('sp'); p.created_at = this.iso(); }
    if (action !== 'draft') {
      const chk = checkPost({ ...p, status: 'scheduled' }, this.channels, this.media, this.keywords().map(k => k.keyword));
      if (action === 'now') chk.errors = chk.errors.filter(e => !e.startsWith('Pick a time'));
      if (chk.errors.length) throw new Error(chk.errors[0]);
    }
    if (action === 'draft') p.status = 'draft';
    else if (action === 'now') { p.status = 'scheduled'; p.scheduled_at = this.iso(); }
    else { p.status = 'scheduled'; if (p.best_time || !p.scheduled_at) p.scheduled_at = await this.bestTime(p.targets.map(t => t.channel_id)); }
    const i = this.posts.findIndex(x => x.id === p.id);
    if (i >= 0) this.posts[i] = p; else this.posts.push(p);
    for (const m of this.media) { m.used_in = m.used_in.filter(x => x !== p.id); if (p.media_ids.includes(m.id) && p.status !== 'draft') m.used_in.push(p.id); }
    if (action === 'now') this.tick();
    this.host.emit();
    return wait(p.id);
  }
  async deletePost(id: string) {
    this.admin();
    const p = this.posts.find(x => x.id === id);
    if (p && p.status === 'published') throw new Error('This post is already live. Delete it in the app.');
    this.posts = this.posts.filter(x => x.id !== id);
    for (const m of this.media) m.used_in = m.used_in.filter(x => x !== id);
    this.host.emit(); return wait(undefined);
  }
  async scheduleBatch(spec: BatchSpec) {
    this.admin();
    if (!spec.channel_ids.length) throw new Error('Pick an Instagram account for the trial reels.');
    const items = batchItems(spec);
    if (!items.length) throw new Error('Add at least one clip and one hook.');
    if (items.length > 300) throw new Error(`That's ${items.length} reels. Keep a batch to 300 or fewer.`);
    const bid = this.id('bt');
    const timed = spread(items, spec.per_day, spec.start_day);
    for (const it of timed) {
      const p = this.blankPost();
      Object.assign(p, {
        id: this.id('sp'), status: 'scheduled', format: 'reel', media_ids: [it.clip_id], overlay: it.hook, batch_id: bid,
        caption: spec.caption.replace('{hook}', `${it.hook[0]} ${it.hook[1]}`.trim()), first_comment: spec.first_comment, best_time: false, scheduled_at: it.at,
        targets: [...spec.channel_ids.map(c => ({ channel_id: c, mode: 'trial_reel' as const })), ...(spec.also_tiktok ? [{ channel_id: 'ch_tt', mode: 'inbox_draft' as const }] : [])],
      } satisfies Partial<StudioPost>);
      this.posts.push(p);
      this.media.find(m => m.id === it.clip_id)?.used_in.push(p.id);
    }
    this.host.emit();
    return wait({ count: timed.length, first: timed[0].at, last: timed[timed.length - 1].at });
  }
  async setAb(ab: AbTest) { this.admin(); this.ab = clone(ab); this.host.emit(); return wait(undefined); }
  async setTrialPerDay(n: number) { this.admin(); this.trialPerDay = Math.max(1, Math.min(50, Math.round(n))); this.host.emit(); return wait(undefined); }

  /** Publishes posts whose time has come and lets fresh posts collect views. */
  tick() {
    const now = this.host.now(); let changed = false;
    const r = rng(Math.floor(now / 60000));
    for (const p of this.posts) {
      if (p.status === 'scheduled' && p.scheduled_at && Date.parse(p.scheduled_at) <= now) {
        const onlyTiktok = p.targets.every(t => t.channel_id === 'ch_tt');
        p.status = onlyTiktok ? 'sent_to_inbox' : 'published'; p.published_at = new Date(now).toISOString();
        p.stats = this.statsFor(0, r); changed = true;
      } else if (p.status === 'published' && p.stats && p.published_at && now - Date.parse(p.published_at) < 3 * DAY && p.stats.views < 20000) {
        const hrs = (now - Date.parse(p.published_at)) / H;
        const target = Math.round(2400 * (1 - Math.exp(-hrs / 10)) * (p.format === 'reel' ? 2.2 : 1));
        if (target > p.stats.views) { p.stats = { ...this.statsFor(target, () => 0.5), leads: Math.round(target * 0.0016) }; changed = true; }
      }
    }
    if (changed) this.host.emit();
  }
}
export type { Slide };

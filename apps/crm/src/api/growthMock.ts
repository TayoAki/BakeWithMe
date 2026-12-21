// In-memory First 1000 engine for the prototype. The real backend implements the same GrowthApi:
// collection and follower checks call the data provider (spend-gated, opt-in), scoring and the
// tracker run as in growth.ts. Following is always done by the person, in the Instagram app.
import type { GrowthApi, GrowthOverview, TodayRow } from './crm';
import type { IgAccount, Role } from './types';
import {
  applyCheck, brandProfile, defaultConfig, estimateCheck, estimateMining, followsBack, normalizeHandle, report, scoreEngagers, simulateBrand, simulateSimilar, unit,
  type FollowBatch, type GrowthConfig, type GrowthState, type MiningRun, type RawEngager, type SimilarBrand,
} from './growth';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const wait = <T,>(v: T, ms = 120) => new Promise<T>(r => setTimeout(() => r(v), ms));
const DAY = 86400000;

export interface GrowthHost {
  now(): number;
  emit(): void;
  role(): Role;
  account(id: string): IgAccount | undefined;
  accounts(): IgAccount[];
  onFollowBack(handles: string[]): void;
}

export class GrowthMock implements GrowthApi {
  private st: GrowthState;
  private clock: number | null = null; // used while seeding history
  private seq = 0;
  private host: GrowthHost;
  constructor(host: GrowthHost) { this.host = host; this.st = this.seed(); }

  reset() { this.seq = 0; this.st = this.seed(); }
  private t() { return this.clock ?? this.host.now(); }
  private iso(add = 0) { return new Date(this.t() + add).toISOString(); }
  private id(p: string) { return `${p}_${++this.seq}`; }
  private day(ms = this.t()) { return new Date(ms).toISOString().slice(0, 10); }
  private admin() { if (!['owner', 'admin'].includes(this.host.role())) throw new Error('Only owners and admins can spend on data or change these settings.'); }
  private optedIn() { if (!this.st.config.opted_in_at) throw new Error('Read and accept the data notice first.'); }
  private account() { return this.host.account(this.st.config.account_id) ?? this.host.accounts()[0]; }
  private latest() { return this.st.runs[this.st.runs.length - 1] ?? null; }
  private following() { return 640 + Object.values(this.st.tracker).filter(r => ['followed', 'followed_back', 'dropped'].includes(r.status)).length; }
  private spend(what: string, calls: number, usd: number) { this.st.spend.push({ at: this.iso(), what, calls, usd }); }

  // ---------- Reads
  async overview(): Promise<GrowthOverview> {
    const now = this.t();
    const run = this.latest();
    const today = [...this.st.batches].reverse().find(b => b.day === this.day()) ?? null;
    const tiers = this.st.config.follow.tiers;
    const skip = new Set([...Object.keys(this.st.tracker), ...this.st.suppressed.map(s => s.handle)]);
    const eligible = run ? run.scored.filter(s => tiers.includes(s.tier) && !skip.has(s.handle)).length : 0;
    const todayRows: TodayRow[] = today ? today.items.map(i => ({ item: i, rec: this.st.tracker[i.handle] ?? null })) : [];
    const acc = this.account();
    const month = this.st.spend.filter(s => now - Date.parse(s.at) < 30 * DAY);
    return wait(clone({
      config: this.st.config, sources: this.st.sources, suppressed: this.st.suppressed, similar: this.st.similar,
      run: run ? { ...run, raw: null, has_raw: !!run.raw } : null,
      runs: this.st.runs.map(r => ({ id: r.id, at: r.at, brands: r.brands, spend_usd: r.spend_usd, scored: r.scored.length, excluded: r.excluded.length, has_raw: !!r.raw })),
      report: report(this.st, now), today, todayRows, eligible, account: acc,
      tracker: Object.entries(this.st.tracker).map(([handle, rec]) => ({ handle, rec })).sort((a, b) => b.rec.queued_at.localeCompare(a.rec.queued_at)),
      estimate: estimateMining(this.st.config, this.st.sources.map(s => s.handle)),
      checkEstimate: estimateCheck(this.st.config, acc?.followers ?? 0, this.following()),
      spend30: { usd: Number(month.reduce((a, s) => a + s.usd, 0).toFixed(4)), calls: month.reduce((a, s) => a + s.calls, 0) },
      spendLog: [...this.st.spend].reverse().slice(0, 12),
      checks: [...this.st.checks].reverse(),
      batches: [...this.st.batches].reverse().map(b => ({ id: b.id, day: b.day, created_at: b.created_at, count: b.items.length })),
    }));
  }

  // ---------- Settings and sources
  async optIn(accept: boolean) { this.admin(); this.st.config.opted_in_at = accept ? this.iso() : null; this.host.emit(); return wait(undefined); }
  async updateConfig(cfg: GrowthConfig) {
    this.admin();
    const prev = this.st.config;
    this.st.config = { ...clone(cfg), opted_in_at: prev.opted_in_at };
    const run = this.latest();
    if (run?.raw) this.score(run);
    this.host.emit(); return wait(undefined);
  }
  async addSource(handle: string, why: string) {
    this.admin();
    const h = normalizeHandle(handle);
    if (!h) throw new Error('Enter an Instagram handle.');
    const acc = this.account();
    if (acc && h === acc.username) throw new Error("That's your own account. Pick a brand your customers already love.");
    if (this.st.sources.some(s => s.handle === h)) throw new Error(`@${h} is already a source.`);
    const p = brandProfile(h);
    this.st.sources.push({ handle: h, why: why.trim() || 'Same customer, different product', followers: p.followers, category: p.category, added_at: this.iso(), last_mined_at: null });
    this.host.emit(); return wait(undefined);
  }
  async removeSource(handle: string) { this.admin(); this.st.sources = this.st.sources.filter(s => s.handle !== handle); this.host.emit(); return wait(undefined); }
  async findSimilar(seed: string): Promise<SimilarBrand[]> {
    this.admin(); this.optedIn();
    const h = normalizeHandle(seed);
    if (!h) throw new Error('Enter a brand you like.');
    const results = simulateSimilar(h, new Set(this.st.sources.map(s => s.handle)));
    this.spend(`Similar accounts to @${h}`, 1, 0.002);
    this.st.similar = { seed: h, at: this.iso(), results };
    this.host.emit(); return wait(clone(results), 500);
  }

  // ---------- Collect and score
  private score(run: MiningRun) {
    const acc = this.account();
    // People already put on a list from an earlier collection are skipped; this collection's own picks keep their row.
    const tracked = new Set(Object.entries(this.st.tracker).filter(([, r]) => r.run_id !== run.id).map(([h]) => h));
    const { scored, excluded } = scoreEngagers(run.raw ?? [], this.st.config, {
      own: acc?.username ?? '', sources: new Set(this.st.sources.map(s => s.handle).concat(run.brands)),
      suppressed: new Set(this.st.suppressed.map(s => s.handle)), tracked,
    }, Date.parse(run.at));
    run.scored = scored; run.excluded = excluded;
  }
  async collect(): Promise<MiningRun> {
    this.admin(); this.optedIn();
    if (!this.st.sources.length) throw new Error('Add at least one source brand first.');
    const est = estimateMining(this.st.config, this.st.sources.map(s => s.handle));
    if (!est.fits.length) throw new Error(`One brand costs about $${est.per_brand_usd.toFixed(2)}, more than your $${this.st.config.max_spend_usd} cap.`);
    const at = this.t();
    const key = this.id('run');
    const map = new Map<string, RawEngager>();
    let posts = 0, giveaways = 0;
    for (const b of est.fits) {
      const r = simulateBrand(b, this.st.config, at, key, map);
      posts += r.posts; giveaways += r.giveaways;
      const src = this.st.sources.find(s => s.handle === b); if (src) src.last_mined_at = this.iso();
    }
    const one = estimateMining(this.st.config, ['x']);
    // Real charges come back lower than list price on pages that run out early.
    const spent = Number((one.usd * est.fits.length * (0.78 + unit(key) * 0.15)).toFixed(4));
    const run: MiningRun = { id: key, at: this.iso(), brands: est.fits, skipped_brands: est.skipped, calls: Math.round(one.calls * est.fits.length * 0.9), spend_usd: spent, posts, giveaways_skipped: giveaways, raw: [...map.values()], scored: [], excluded: [] };
    this.score(run);
    this.st.runs.push(run);
    this.spend(`Collected engagers from ${est.fits.map(b => '@' + b).join(', ')}`, run.calls, spent);
    this.purgeOld();
    this.host.emit();
    return wait(clone({ ...run, raw: null }), this.clock ? 0 : 900);
  }
  async rescore() { const run = this.latest(); if (!run?.raw) throw new Error('No comment data left to re-score (purged after the retention period). Collect again.'); this.score(run); this.host.emit(); return wait(undefined); }
  private purgeOld() {
    let n = 0;
    for (const r of this.st.runs) if (r.raw && this.t() - Date.parse(r.at) > this.st.config.retention_days * DAY) { r.raw = null; n++; for (const s of r.scored) s.snippet = null; }
    return n;
  }
  async purge() { this.admin(); const n = this.purgeOld(); this.host.emit(); return wait(n); }

  // ---------- Follow list and tracker
  async buildList(): Promise<FollowBatch> {
    const run = this.latest();
    if (!run) throw new Error('Collect engagers first.');
    const { daily_cap, tiers } = this.st.config.follow;
    const skip = new Set([...Object.keys(this.st.tracker), ...this.st.suppressed.map(s => s.handle)]);
    const items = run.scored.filter(s => tiers.includes(s.tier) && !skip.has(s.handle)).slice(0, daily_cap);
    if (!items.length) throw new Error(`Nobody left in tiers ${tiers.split('').join(' and ')}. Collect from more brands or include tier C.`);
    const at = this.iso();
    const b: FollowBatch = { id: this.id('batch'), created_at: at, day: this.day(), items: clone(items), tiers, eligible_left: run.scored.filter(s => tiers.includes(s.tier) && !skip.has(s.handle)).length - items.length };
    for (const i of items) this.st.tracker[i.handle] = { status: 'queued', sources: i.sources, tier: i.tier, score: i.score, top_signal: i.top_signal, run_id: run.id, batch_id: b.id, queued_at: at, followed_at: null, followed_back_at: null };
    this.st.batches.push(b);
    this.host.emit(); return wait(clone(b));
  }
  async markFollowed(handles: string[], on = true) {
    const at = this.iso();
    for (const h of handles) {
      const r = this.st.tracker[h]; if (!r) continue;
      if (on && r.status === 'queued') { r.status = 'followed'; r.followed_at = at; r.followed_source = 'marked'; }
      else if (!on && r.status === 'followed' && r.followed_source === 'marked') { r.status = 'queued'; r.followed_at = null; r.followed_source = undefined; }
    }
    this.host.emit(); return wait(undefined);
  }
  async markUnfollowed(handles: string[]) {
    const at = this.iso();
    for (const h of handles) {
      const r = this.st.tracker[h]; if (!r) continue;
      if (r.status === 'followed') { r.status = 'unfollowed'; r.unfollowed_at = at; }
      else if (r.status === 'followed_back' || r.status === 'dropped') r.we_unfollowed_at = at;
    }
    this.host.emit(); return wait(undefined);
  }
  async checkFollowBacks() {
    this.admin(); this.optedIn();
    const T = this.t(); const at = this.iso();
    const acc = this.account();
    const est = estimateCheck(this.st.config, acc?.followers ?? 0, this.following());
    const following = new Set<string>(); const followers = new Set<string>();
    for (const [h, r] of Object.entries(this.st.tracker)) {
      const weFollow = (['followed', 'followed_back', 'dropped'].includes(r.status) && !r.we_unfollowed_at)
        || (r.status === 'queued' && T - Date.parse(r.queued_at) > DAY && unit(`inapp:${h}`) < 0.35); // followed in the app, never ticked
      if (weFollow) following.add(h);
      const since = r.followed_at ? Date.parse(r.followed_at) : null;
      const lag = (0.3 + unit(`lag:${h}`) * 3) * DAY;
      const back = since !== null && weFollow && followsBack(h, r) && T - since >= lag;
      const drops = (r.status === 'followed_back' && r.followed_back_at && T - Date.parse(r.followed_back_at) > 2 * DAY && unit(`drop:${h}`) < 0.05);
      const first = r.status === 'queued' && unit(`first:${h}`) < 0.03;
      if (r.status === 'followed_us_first' && unit(`drop:${h}`) >= 0.05) followers.add(h);
      if ((back || r.status === 'followed_back' || first) && !drops) followers.add(h);
    }
    const before = new Set(Object.entries(this.st.tracker).filter(([, r]) => r.status === 'followed_back').map(([h]) => h));
    const changes = applyCheck(this.st.tracker, following, followers, at);
    const organic = 3 + Math.floor(unit(`org:${at}`) * 14);
    const newBacks = [...followers].filter(h => !before.has(h) && this.st.tracker[h]?.status === 'followed_back');
    if (acc) acc.followers += newBacks.length + organic;
    const spent = Number((est.usd * 0.92).toFixed(4));
    this.st.checks.push({ at, calls: est.calls, spend_usd: spent, followers_total: acc?.followers ?? 0, following_total: this.following(), changes, organic_followers: organic });
    this.spend(`Follow-back check for @${acc?.username}`, est.calls, spent);
    if (newBacks.length) this.host.onFollowBack(newBacks);
    this.host.emit();
    return wait(clone(changes), this.clock ? 0 : 800);
  }
  async suppress(handle: string, reason: string) {
    const h = normalizeHandle(handle); if (!h) throw new Error('Enter a handle.');
    if (!this.st.suppressed.some(s => s.handle === h)) this.st.suppressed.push({ handle: h, at: this.iso(), reason: reason || 'Asked to be left alone' });
    const run = this.latest(); if (run?.raw) this.score(run); else if (run) { run.excluded.push(...run.scored.filter(s => s.handle === h).map(s => ({ handle: h, excluded_reason: 'suppressed', sources: s.sources }))); run.scored = run.scored.filter(s => s.handle !== h); }
    this.host.emit(); return wait(undefined);
  }
  async unsuppress(handle: string) { this.st.suppressed = this.st.suppressed.filter(s => s.handle !== handle); const run = this.latest(); if (run?.raw) this.score(run); this.host.emit(); return wait(undefined); }

  // ---------- Used by the simulator: a follow-back sends you a DM
  pickFollowBackForDM(): { handle: string; source: string } | null {
    const e = Object.entries(this.st.tracker).filter(([, r]) => r.status === 'followed_back' && !r.contact_id).sort((a, b) => String(b[1].followed_back_at).localeCompare(String(a[1].followed_back_at)))[0];
    return e ? { handle: e[0], source: e[1].sources[0] ?? '' } : null;
  }
  linkContact(handle: string, contactId: string) { const r = this.st.tracker[handle]; if (r) r.contact_id = contactId; }
  trackedHandle(username: string) { const r = this.st.tracker[username]; return r ? clone(r) : null; }
  fullName(handle: string) {
    for (const run of [...this.st.runs].reverse()) { const s = run.scored.find(x => x.handle === handle); if (s) return s.full_name; }
    for (const b of this.st.batches) { const s = b.items.find(x => x.handle === handle); if (s) return s.full_name; }
    return handle;
  }

  // ---------- History so the screen has something to show on first load
  private seed(): GrowthState {
    const now = this.host.now();
    const acc = this.host.accounts()[0];
    this.st = {
      config: { ...defaultConfig(acc?.id ?? 'acc_1'), opted_in_at: new Date(now - 12 * DAY).toISOString() },
      sources: [], runs: [], tracker: {}, batches: [], checks: [], suppressed: [], spend: [], similar: null,
    };
    const at = (d: number, h = 0) => { this.clock = now - d * DAY + h * 3600000; };
    const role = this.host.role; this.host.role = () => 'owner';
    try {
      at(12);
      this.st.sources.push(
        { handle: 'brooklynroasters', why: 'Same morning crowd: coffee people buy pastries', followers: 42800, category: 'Coffee', added_at: this.iso(), last_mined_at: null },
        { handle: 'petalandstem.florals', why: 'Weddings and events: flowers and cakes get booked the same week', followers: 28300, category: 'Florist', added_at: this.iso(), last_mined_at: null },
      );
      at(11); void this.collect();
      for (const d of [11, 9, 7, 5]) {
        at(d, 1); void this.buildList();
        at(d, 5); const b = this.st.batches[this.st.batches.length - 1];
        void this.markFollowed(b.items.map(i => i.handle).filter(h => unit(`tick:${h}`) < 0.82));
        if (d === 7 || d === 5) { at(d - 1, 3); void this.checkFollowBacks(); }
      }
      at(3, 2);
      this.st.sources.push({ handle: 'vows.and.venues', why: 'Couples planning a wedding right now', followers: 61200, category: 'Wedding planner', added_at: this.iso(), last_mined_at: null });
      at(3, 3); void this.collect();
      at(3, 5); void this.buildList(); { const b = this.st.batches[this.st.batches.length - 1]; void this.markFollowed(b.items.map(i => i.handle).filter(h => unit(`tick:${h}`) < 0.8)); }
      at(1, 4); void this.buildList(); { const b = this.st.batches[this.st.batches.length - 1]; void this.markFollowed(b.items.slice(0, 14).map(i => i.handle)); }
      at(0.6); void this.checkFollowBacks();
      const stale = Object.entries(this.st.tracker).filter(([, r]) => r.status === 'followed').slice(0, 2).map(([h]) => h);
      void this.markUnfollowed(stale.slice(0, 1));
      this.st.suppressed.push({ handle: 'jules.moss.nyc', at: new Date(now - 6 * DAY).toISOString(), reason: 'Asked us to stop following' });
    } finally { this.clock = null; this.host.role = role; }
    return this.st;
  }
}

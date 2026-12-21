import { useState, type ReactNode } from 'react';
import { crm } from '../api/http';
import type { GrowthOverview } from '../api/crm';
import { estimateMining, type Bucket, type GrowthConfig, type SimilarBrand, type Tier } from '../api/growth';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, compact } from '../lib/format';
import { Btn, Card, Chip, Empty } from '../ui/kit';

type Tab = 'today' | 'audience' | 'sources' | 'followbacks' | 'settings';
const TABS: [Tab, string][] = [['today', "Today's list"], ['audience', 'Audience'], ['sources', 'Source brands'], ['followbacks', 'Follow-backs'], ['settings', 'Settings']];
const SIGNAL: Record<string, string> = { tag: 'Tagged the brand', comment: 'Commented', like: 'Liked', unknown: 'Unknown' };
const STATUS: Record<string, string> = { queued: 'To follow', followed: 'Followed', followed_back: 'Followed back', followed_us_first: 'Followed you first', dropped: 'Unfollowed you', unfollowed: 'You unfollowed' };
const pct = (r: number | null | undefined) => (r === null || r === undefined ? '-' : `${Math.round(r * 100)}%`);
const money = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const since = (iso: string, now: number) => { const a = ago(iso, now); return a === 'now' ? 'just now' : `${a} ago`; };
const ig = (h: string) => `https://www.instagram.com/${h}/`;
const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); } catch (e) { toast((e as Error).message, 'err'); } };

export function Grow({ tab: initial }: { tab?: string }) {
  const g = useQuery(() => crm.growth.overview());
  const tab = (TABS.some(t => t[0] === initial) ? initial : 'today') as Tab;
  if (!g) return <div className="page"><div className="boot">Loading…</div></div>;
  const r = g.report;
  const left = g.todayRows.filter(x => x.rec?.status === 'queued').length;
  return (
    <div className="page grow">
      <header className="page-head">
        <h1>Grow your first 1000 followers</h1>
        <span className="muted">Follow the people who already love brands like yours, then see who follows back</span>
      </header>
      <div className="kpis">
        <Kpi label="Follow-back rate" value={pct(r.follow_back_rate)} note={`${r.followed_back} of ${r.followed} you followed${r.median_days_to_follow_back !== null ? `, median ${r.median_days_to_follow_back}d` : ''}`} />
        <Kpi label="Left to follow today" value={g.today ? String(left) : '-'} note={g.today ? `of ${g.today.items.length} on today's list` : "Build today's list"} />
        <Kpi label="Ready for future lists" value={String(g.eligible)} note={`Tier ${g.config.follow.tiers.split('').join(' and ')}, not followed yet`} />
        <Kpi label="Data spend, 30 days" value={money(g.spend30.usd)} note={`${g.spend30.calls} calls · cap ${money(g.config.max_spend_usd)} a run`} />
      </div>
      {!g.today && <GetStarted g={g} tab={tab} />}
      <div className="tabs" role="tablist" aria-label="First 1000 sections">
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(`/grow/${k}`)}>{label}{k === 'followbacks' && r.stale.length > 0 ? <span className="cnt">{r.stale.length}</span> : null}</button>)}
      </div>
      {tab === 'today' && <Today g={g} />}
      {tab === 'audience' && <Audience g={g} />}
      {tab === 'sources' && <Sources g={g} />}
      {tab === 'followbacks' && <FollowBacks g={g} />}
      {tab === 'settings' && <Settings g={g} />}
    </div>
  );
}

/** Until the first list exists, a four-step guide that says what to do next and where. */
function GetStarted({ g, tab }: { g: GrowthOverview; tab: Tab }) {
  const steps: { label: string; why: string; done: boolean; tab: Tab; cta: string }[] = [
    { label: 'Read the data notice', why: 'Where the data comes from, and the rules we keep.', done: !!g.config.opted_in_at, tab: 'sources', cta: 'Read it' },
    { label: 'Add 2 or 3 brands your customers already follow', why: 'Same customer, different product. "Find similar" suggests some.', done: g.sources.length > 0, tab: 'sources', cta: 'Add brands' },
    { label: 'Collect their fans', why: 'You see the cost first and confirm it. Runs stop at your spend cap.', done: !!g.run, tab: 'sources', cta: 'Collect' },
    { label: "Build today's list and follow them in Instagram", why: 'Up to 25 a day, by hand. Tick each one off here.', done: !!g.today, tab: 'today', cta: "Build today's list" },
  ];
  const next = steps.find(s => !s.done);
  return (
    <section className="card setup" aria-label="How to get your first list">
      <header className="row gap-sm"><h2 className="grow">Get your first list <span className="muted small">{steps.filter(s => s.done).length} of {steps.length} done</span></h2></header>
      <ol className="setup-list">
        {steps.map((s, i) => (
          <li key={i} className={s.done ? 'done' : s === next ? 'next' : ''}>
            <span className="setup-dot" aria-hidden>{s.done ? '✓' : ''}</span>
            <span className="grow"><strong>{s.label}</strong>{!s.done && <span className="small muted"> {s.why}</span>}</span>
            {s === next && (tab === s.tab ? <span className="small muted">Below ↓</span> : <Btn size="sm" kind="primary" onClick={() => go(`/grow/${s.tab}`)}>{s.cta}</Btn>)}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="kpi"><span className="small muted">{label}</span><strong>{value}</strong><span className="small muted">{note}</span></div>;
}
function TierBadge({ t }: { t: Tier | null }) { return <span className={`badge tier tier-${t ?? 'D'}`} title={`Tier ${t}`}>{t ?? '-'}</span>; }
function Handle({ h, sub }: { h: string; sub?: ReactNode }) {
  return <span className="gh"><a href={ig(h)} target="_blank" rel="noreferrer noopener" className="link">@{h}</a>{sub && <span className="small muted block">{sub}</span>}</span>;
}
const canSpend = (role: string) => role === 'owner' || role === 'admin';

// A paid step: shows the estimate, then asks once more before spending.
function SpendButton({ label, calls, usd, onGo, disabled, why }: { label: string; calls: number; usd: number; onGo: () => Promise<unknown>; disabled?: boolean; why?: string }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (disabled) return <span className="small muted">{why}</span>;
  if (!ask) return <div className="row"><Btn kind="primary" onClick={() => setAsk(true)}>{label}</Btn></div>;
  return (
    <span className="row gap-sm spend-ask" role="group" aria-label="Confirm spend">
      <span className="small">Up to {calls} data call{calls === 1 ? '' : 's'}, about <strong>{money(usd)}</strong>. Go ahead?</span>
      <Btn kind="primary" disabled={busy} onClick={async () => { setBusy(true); try { await onGo(); } catch (e) { toast((e as Error).message, 'err'); } setBusy(false); setAsk(false); }}>{busy ? 'Working…' : 'Spend and run'}</Btn>
      <Btn kind="ghost" disabled={busy} onClick={() => setAsk(false)}>Cancel</Btn>
    </span>
  );
}

// ---------------- Today
function Today({ g }: { g: GrowthOverview }) {
  const { me } = useBoot();
  const rows = g.todayRows;
  const done = rows.filter(x => x.rec && x.rec.status !== 'queued').length;
  const copy = async () => {
    const text = rows.filter(x => x.rec?.status === 'queued').map(x => x.item.handle).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Handles copied, one per line'); } catch { toast('Copy failed: select the list and copy it by hand', 'err'); }
  };
  if (!g.run) return <Empty title="No audience yet">Add a source brand and collect its engagers to get your first list.<br /><Btn onClick={() => go('/grow/sources')}>Add source brands</Btn></Empty>;
  if (!g.today) {
    return (
      <Card title="Today's list">
        <p>{g.eligible > 0 ? <>{Math.min(g.eligible, g.config.follow.daily_cap)} people are ready for today, best first, from tier {g.config.follow.tiers.split('').join(' and ')}.</> : <>Everyone in tier {g.config.follow.tiers.split('').join(' and ')} is already on a list. Collect again or add a source brand.</>}</p>
        <p className="small muted">The list is capped at {g.config.follow.daily_cap} a day. Instagram does not publish its follow limits and new accounts get blocked fastest, so spread the follows over the day.</p>
        <div className="row gap-sm">
          <Btn kind="primary" disabled={!g.eligible} onClick={() => run(() => crm.growth.buildList(), "Today's list is ready")}>Build today's list</Btn>
          {!g.eligible && <Btn onClick={() => go('/grow/sources')}>Collect more</Btn>}
        </div>
      </Card>
    );
  }
  return (
    <>
      <div className="note">Follow each person by hand in the Instagram app, then tick them off here. igcrm never follows, likes or messages anyone for you, and it never asks for your Instagram password.</div>
      <Card title={`Today's list · ${done} of ${rows.length} done`} action={<div className="row gap-sm"><Btn size="sm" onClick={copy}>Copy handles</Btn></div>}>
        <div className="progress" role="progressbar" aria-label="Followed today" aria-valuemin={0} aria-valuemax={rows.length} aria-valuenow={done}><span style={{ width: `${(100 * done) / rows.length}%` }} /></div>
        <ul className="list follow-list">
          {rows.map(({ item, rec }) => {
            const followed = !!rec && rec.status !== 'queued';
            return (
              <li key={item.handle} className={`row gap-sm ${followed ? 'is-done' : ''}`}>
                <label className="check-follow">
                  <input type="checkbox" checked={followed} disabled={!!rec && !['queued', 'followed'].includes(rec.status)} aria-label={`Followed @${item.handle}`}
                    onChange={e => run(() => crm.growth.markFollowed([item.handle], e.target.checked))} />
                </label>
                <TierBadge t={item.tier} />
                <span className="grow">
                  <Handle h={item.handle} sub={<>{item.full_name} · {item.score} pts · {SIGNAL[item.top_signal]} · via {item.sources.map(s => '@' + s).join(', ')}{item.is_private ? ' · private: following sends a request' : ''}</>} />
                  {item.snippet && <q className="small gq">{item.snippet}</q>}
                </span>
                {rec && rec.status !== 'queued' && rec.status !== 'followed' && <span className="badge okay">{STATUS[rec.status]}</span>}
                <a className="btn secondary sm" href={ig(item.handle)} target="_blank" rel="noreferrer noopener">Open</a>
                {rec?.status === 'queued' && <Btn size="sm" kind="ghost" aria-label={`Never list @${item.handle}`} onClick={() => run(() => crm.growth.suppress(item.handle, 'Skipped from the follow list'), `@${item.handle} won't be listed again`)}>Skip</Btn>}
              </li>
            );
          })}
        </ul>
        {g.today.eligible_left > 0 && <p className="small muted">{g.today.eligible_left} more are queued up for the next days. {me.role !== 'agent' && 'Come back tomorrow for the next batch.'}</p>}
      </Card>
      <p className="small muted">A follow is not consent to marketing. Don't mass-DM these people: post good content and let them come to you. When they message you, they land in the inbox tagged first-1000.</p>
    </>
  );
}

// ---------------- Audience
function Audience({ g }: { g: GrowthOverview }) {
  const now = useNow();
  const [f, setF] = useState<Tier | 'X'>('A');
  const [limit, setLimit] = useState(40);
  const r = g.run;
  if (!r) return <Empty title="Nothing collected yet">Collect engagers from a source brand first.</Empty>;
  const count = (t: Tier) => r.scored.filter(s => s.tier === t).length;
  const tracked = new Map(g.tracker.map(t => [t.handle, t.rec]));
  const rows = r.scored.filter(s => s.tier === f);
  const reasons = Object.entries(r.excluded.reduce<Record<string, number>>((m, x) => { const k = x.excluded_reason.split(':')[0]; m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <Card title="Latest collection">
        <p className="small">{since(r.at, now)} from {r.brands.map(b => '@' + b).join(', ')}: {r.posts} recent posts{r.giveaways_skipped ? `, ${r.giveaways_skipped} giveaway post${r.giveaways_skipped > 1 ? 's' : ''} skipped` : ''}. {r.scored.length + r.excluded.length} people found, {r.excluded.length} excluded. Spent {money(r.spend_usd)} on {r.calls} calls.</p>
        {r.skipped_brands.length > 0 && <p className="note">Stopped at your {money(g.config.max_spend_usd)} cap: {r.skipped_brands.map(b => '@' + b).join(', ')} not collected.</p>}
        <p className="small muted">Score: tagging the brand 35, commenting 20 (+12 per extra post), a real comment 10, a keyword 5, two or more brands 10, recent 5. Tier A at {g.config.scoring.tiers.A}+, B at {g.config.scoring.tiers.B}+, C at {g.config.scoring.tiers.C}+.</p>
      </Card>
      <div className="chips">
        {(['A', 'B', 'C', 'D'] as Tier[]).map(t => <Chip key={t} on={f === t} count={count(t)} onClick={() => { setF(t); setLimit(40); }}>Tier {t}</Chip>)}
        <Chip on={f === 'X'} count={r.excluded.length} onClick={() => setF('X')}>Excluded</Chip>
      </div>
      {f === 'X' ? (
        <Card title="Excluded, with the reason">
          <p className="small muted">{reasons.map(([k, n]) => `${k} ${n}`).join(' · ')}</p>
          <div className="table-wrap"><table className="tbl gtbl">
            <thead><tr><th>Handle</th><th>Reason</th><th>Source</th></tr></thead>
            <tbody>{r.excluded.slice(0, limit).map(x => <tr key={x.handle}><td><Handle h={x.handle} /></td><td>{x.excluded_reason}</td><td className="small">{x.sources.map(s => '@' + s).join(', ')}</td></tr>)}</tbody>
          </table></div>
          {r.excluded.length > limit && <Btn size="sm" onClick={() => setLimit(l => l + 60)}>Show more</Btn>}
        </Card>
      ) : (
        <Card title={`Tier ${f}`}>
          {rows.length === 0 ? <p className="muted small">Nobody in this tier.</p> : <div className="table-wrap"><table className="tbl gtbl">
            <thead><tr><th>Handle</th><th>Why they scored</th><th>Score</th><th>Status</th></tr></thead>
            <tbody>{rows.slice(0, limit).map(s => {
              const rec = tracked.get(s.handle);
              return (
                <tr key={s.handle}>
                  <td><Handle h={s.handle} sub={<>via {s.sources.map(x => '@' + x).join(', ')}</>} /></td>
                  <td className="small">{s.reasons.join(', ')}{s.snippet && <q className="gq block">{s.snippet}</q>}</td>
                  <td className="num">{s.score}</td>
                  <td className="small">{rec ? STATUS[rec.status] : 'Not listed'}</td>
                </tr>
              );
            })}</tbody>
          </table></div>}
          {rows.length > limit && <Btn size="sm" onClick={() => setLimit(l => l + 60)}>Show more ({rows.length - limit})</Btn>}
        </Card>
      )}
    </>
  );
}

// ---------------- Sources
function Sources({ g }: { g: GrowthOverview }) {
  const now = useNow();
  const { me } = useBoot();
  const admin = canSpend(me.role);
  const [handle, setHandle] = useState('');
  const [why, setWhy] = useState('');
  const [seed, setSeed] = useState(g.similar?.seed ?? g.sources[0]?.handle ?? '');
  const est = g.estimate;
  const rate = (h: string) => g.report.by_source[h] as Bucket | undefined;
  return (
    <>
      {!g.config.opted_in_at && <DataNotice />}
      <Card title="Source brands">
        <p className="small muted">Pick brands with the same customer and a different product, ideally 10k to 250k followers. Their engaged fans are your best first followers.</p>
        {g.sources.length === 0 && <p className="muted">No sources yet.</p>}
        <ul className="list">
          {g.sources.map(s => {
            const b = rate(s.handle);
            return (
              <li key={s.handle} className="row gap-sm">
                <span className="grow"><Handle h={s.handle} sub={<>{s.category} · {compact(s.followers)} followers · {s.why}</>} /></span>
                <span className="small muted nowrap">{s.last_mined_at ? `collected ${since(s.last_mined_at, now)}` : 'not collected yet'}</span>
                <span className="badge muted nowrap" title="Follow-back rate of the people you followed from this brand">{b ? `${pct(b.rate)} follow back` : 'no follows yet'}</span>
                {admin && <Btn size="sm" kind="ghost" aria-label={`Remove @${s.handle}`} onClick={() => run(() => crm.growth.removeSource(s.handle), `Removed @${s.handle}`)}>Remove</Btn>}
              </li>
            );
          })}
        </ul>
        {admin && (
          <form className="row gap-sm wrap" onSubmit={e => { e.preventDefault(); void run(async () => { await crm.growth.addSource(handle, why); setHandle(''); setWhy(''); }, 'Source brand added'); }}>
            <input aria-label="Brand handle" placeholder="@brand" value={handle} onChange={e => setHandle(e.target.value)} />
            <input aria-label="Why this brand" className="grow" placeholder="Why: same customer, different product" value={why} onChange={e => setWhy(e.target.value)} />
            <Btn type="submit" disabled={!handle.trim()}>Add</Btn>
          </form>
        )}
      </Card>
      <Card title="Find similar brands">
        <p className="small muted">Start from a brand you like and get accounts Instagram considers similar, with follower counts. One data call, about $0.002.</p>
        {admin && g.config.opted_in_at ? (
          <form className="row gap-sm" onSubmit={e => { e.preventDefault(); void run(() => crm.growth.findSimilar(seed)); }}>
            <input aria-label="Seed brand" placeholder="@a brand you like" value={seed} onChange={e => setSeed(e.target.value)} />
            <Btn type="submit" disabled={!seed.trim()}>Find similar (about $0.002)</Btn>
          </form>
        ) : <p className="small muted">{admin ? 'Accept the data notice first.' : 'Only owners and admins can spend on data.'}</p>}
        {g.similar && <SimilarList list={g.similar.results} seed={g.similar.seed} admin={admin} />}
      </Card>
      <Card title="Collect their fans">
        <p className="small">From each source brand's last {g.config.mining.posts_per_brand} posts: people who {g.config.mining.include_tagged ? 'tagged the brand in their own posts, ' : ''}commented{g.config.mining.include_likers ? ', and liked' : ''}. About {money(est.per_brand_usd)} per brand.</p>
        {est.over_cap && <p className="note">All {g.sources.length} brands would cost about {money(est.usd)}, over your {money(g.config.max_spend_usd)} cap a run. This run collects {est.fits.map(b => '@' + b).join(', ')} and stops.</p>}
        <SpendButton label={`Collect from ${est.fits.length} brand${est.fits.length === 1 ? '' : 's'}`} calls={Math.round(est.calls * est.fits.length / Math.max(1, g.sources.length))} usd={est.per_brand_usd * est.fits.length}
          disabled={!admin || !g.config.opted_in_at || !g.sources.length} why={!admin ? 'Only owners and admins can spend on data.' : !g.sources.length ? 'Add a source brand first.' : 'Accept the data notice above first.'}
          onGo={async () => { const res = await crm.growth.collect(); toast(`Found ${res.scored.length} people, ${res.scored.filter(s => s.tier === 'A' || s.tier === 'B').length} in tier A or B`); go('/grow/audience'); }} />
      </Card>
    </>
  );
}

function SimilarList({ list, seed, admin }: { list: SimilarBrand[]; seed: string; admin: boolean }) {
  return (
    <>
      <p className="small">Similar to @{seed}:</p>
      <ul className="list">
        {list.map(b => (
          <li key={b.handle} className="row gap-sm">
            <span className="grow"><Handle h={b.handle} sub={<>{b.full_name} · {b.category} · {compact(b.followers)} followers</>} /></span>
            {b.mid_sized ? <span className="badge okay">Good size</span> : <span className="badge muted" title="Very large or very small accounts have less engaged audiences">{b.followers > 250000 ? 'Very large' : 'Small'}</span>}
            {admin && (b.already_source ? <span className="small muted">Source</span> : <Btn size="sm" onClick={() => run(() => crm.growth.addSource(b.handle, `Similar to @${seed} (${b.category.toLowerCase()})`), `Added @${b.handle}`)}>Add as source</Btn>)}
          </li>
        ))}
      </ul>
    </>
  );
}

function DataNotice() {
  const { me } = useBoot();
  const [ok, setOk] = useState(false);
  return (
    <section className="consent" aria-label="Data notice">
      <strong>Before you collect: where this data comes from</strong>
      <ul className="small">
        <li>Engagers and follower lists come from a third-party Instagram data provider, not Instagram's official API. Automated collection of Instagram data conflicts with Instagram's Terms of Use, and providers can change or disappear. Whether to use it is your call.</li>
        <li>Never give any tool your Instagram login. igcrm only reads public data and never follows, likes or messages anyone.</li>
        <li>Handles are personal data in many places (GDPR in the EU and UK). igcrm keeps handles, source brand, score and dates; comment snippets are deleted after the retention period. Don't sell or share the lists.</li>
        <li>Every paid step shows an estimate and asks first, and every run stops at your spend cap.</li>
      </ul>
      {canSpend(me.role) ? (
        <div className="row gap-sm">
          <label className="row gap-xs small"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> I've read this and want to use third-party Instagram data</label>
          <Btn kind="primary" disabled={!ok} onClick={() => run(() => crm.growth.optIn(true), 'Data notice accepted')}>Accept</Btn>
        </div>
      ) : <p className="small muted">An owner or admin has to accept this first.</p>}
    </section>
  );
}

// ---------------- Follow-backs
function Bars({ title, m, label }: { title: string; m: Record<string, Bucket>; label?: (k: string) => string }) {
  const rows = Object.entries(m);
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="small muted">No follows yet.</p> : (
        <ul className="hbars rate-bars">
          {rows.map(([k, v]) => (
            <li key={k} title={`${v.followed_back} of ${v.followed} followed back`}>
              <span className="hb-label ellip">{label ? label(k) : k}</span>
              <span className="hb-track"><span className="hb-bar" style={{ width: `${(v.rate ?? 0) * 100}%` }} /></span>
              <span className="hb-val">{pct(v.rate)} <span className="muted small">{v.followed_back}/{v.followed}</span></span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function FollowBacks({ g }: { g: GrowthOverview }) {
  const now = useNow();
  const { me } = useBoot();
  const r = g.report;
  const [sel, setSel] = useState<string[]>([]);
  const backs = g.tracker.filter(t => t.rec.status === 'followed_back' || t.rec.status === 'followed_us_first').sort((a, b) => String(b.rec.followed_back_at ?? b.rec.followed_us_at).localeCompare(String(a.rec.followed_back_at ?? a.rec.followed_us_at)));
  const best = Object.entries(r.by_source).filter(([, v]) => v.followed >= 5).sort((a, b) => (b[1].rate ?? 0) - (a[1].rate ?? 0))[0];
  return (
    <>
      <Card title="Check who followed back">
        <p className="small">Pulls @{g.account?.username}'s newest followers and who you follow, and matches them against everyone on your lists. {g.checkEstimate.capped ? `Capped at ${g.config.follow.max_list_pages} pages per list, the newest ones, which is where follow-backs show up.` : ''}</p>
        {r.last_check && <p className="small muted">Last check {since(r.last_check.at, now)}: {r.last_check.changes.followed_back} new follow-backs, {r.last_check.changes.followed} follows picked up from the app, {r.last_check.organic_followers} new followers not from your lists.</p>}
        <SpendButton label="Check follow-backs" calls={g.checkEstimate.calls} usd={g.checkEstimate.usd}
          disabled={!canSpend(me.role) || !g.config.opted_in_at} why={!canSpend(me.role) ? 'Only owners and admins can spend on data.' : 'Accept the data notice on Source brands first.'}
          onGo={async () => { const c = await crm.growth.checkFollowBacks(); toast(`${c.followed_back} new follow-back${c.followed_back === 1 ? '' : 's'}${c.followed ? `, ${c.followed} follows picked up from the app` : ''}`); }} />
      </Card>
      {best && <p className="note">Best source so far: @{best[0]}, {pct(best[1].rate)} follow back. Find brands like it on Source brands.</p>}
      <div className="rgrid">
        <Bars title="By source brand" m={r.by_source} label={k => '@' + k} />
        <Bars title="By tier" m={r.by_tier} label={k => `Tier ${k}`} />
        <Bars title="By strongest signal" m={r.by_signal} label={k => SIGNAL[k] ?? k} />
        <Card title="Where everyone is">
          <dl className="kv small">
            {Object.entries(r.counts).map(([k, n]) => <div key={k} className="contents"><dt>{STATUS[k]}</dt><dd>{n}</dd></div>)}
          </dl>
        </Card>
      </div>
      <Card title={`No follow-back after ${r.stale_after_days}+ days (${r.stale.length})`} action={sel.length > 0 && <Btn size="sm" onClick={() => run(async () => { await crm.growth.markUnfollowed(sel); setSel([]); }, `Marked ${sel.length} as unfollowed`)}>Mark {sel.length} unfollowed</Btn>}>
        <p className="small muted">Unfollow candidates, your call. Unfollow gently, a few a day: mass unfollowing is what Instagram flags most. Unfollow in the app, then mark them here.</p>
        {r.stale.length === 0 ? <p className="small muted">Nobody yet.</p> : (
          <ul className="list">
            {r.stale.map(h => {
              const rec = g.tracker.find(t => t.handle === h)?.rec;
              return (
                <li key={h} className="row gap-sm">
                  <input type="checkbox" aria-label={`Select @${h}`} checked={sel.includes(h)} onChange={() => setSel(s => s.includes(h) ? s.filter(x => x !== h) : [...s, h])} />
                  <TierBadge t={rec?.tier ?? null} />
                  <span className="grow"><Handle h={h} sub={rec?.followed_at ? `followed ${since(rec.followed_at, now)} via ${rec.sources.map(s => '@' + s).join(', ')}` : ''} /></span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card title={`Followed you (${backs.length})`}>
        {backs.length === 0 ? <p className="small muted">No follow-backs yet. Run a check a day or two after following.</p> : (
          <ul className="list">
            {backs.slice(0, 30).map(({ handle, rec }) => (
              <li key={handle} className="row gap-sm">
                <TierBadge t={rec.tier} />
                <span className="grow"><Handle h={handle} sub={<>{STATUS[rec.status]}{rec.followed_back_at ? ` ${since(rec.followed_back_at, now)}` : ''} · via {rec.sources.map(s => '@' + s).join(', ')}</>} /></span>
                {rec.contact_id ? <Btn size="sm" onClick={() => go(`/contacts/${rec.contact_id}`)}>Messaged you</Btn> : <span className="small muted">Hasn't messaged yet</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---------------- Settings
function Settings({ g }: { g: GrowthOverview }) {
  const { me, accounts } = useBoot();
  const admin = canSpend(me.role);
  const [c, setC] = useState<GrowthConfig>(g.config);
  const [sup, setSup] = useState('');
  const now = useNow();
  const dirty = JSON.stringify(c) !== JSON.stringify(g.config);
  const set = (fn: (x: GrowthConfig) => void) => setC(prev => { const n = structuredClone(prev); fn(n); return n; });
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  const list = (v: string) => v.split(',').map(x => x.trim()).filter(Boolean);
  return (
    <>
      <Card title="Account and spend">
        <div className="gform">
          <label>Account to grow<select value={c.account_id} disabled={!admin} onChange={e => set(x => { x.account_id = e.target.value; })}>{accounts.map(a => <option key={a.id} value={a.id}>@{a.username} ({compact(a.followers)} followers)</option>)}</select></label>
          <label>Spend cap per run ($)<input type="number" min={0.1} step={0.5} value={c.max_spend_usd} disabled={!admin} onChange={e => set(x => { x.max_spend_usd = Math.max(0.1, Number(e.target.value) || 0.1); })} /></label>
          <label>Delete comment snippets after (days)<input type="number" min={1} max={365} value={c.retention_days} disabled={!admin} onChange={e => set(x => { x.retention_days = num(e.target.value, 1, 365); })} /></label>
        </div>
      </Card>
      <Card title="Collecting">
        <div className="gform">
          <label>Recent posts per brand<input type="number" min={1} max={12} value={c.mining.posts_per_brand} disabled={!admin} onChange={e => set(x => { x.mining.posts_per_brand = num(e.target.value, 1, 12); })} /></label>
          <label>Comment pages per post (~15 each)<input type="number" min={0} max={20} value={c.mining.comment_pages_per_post} disabled={!admin} onChange={e => set(x => { x.mining.comment_pages_per_post = num(e.target.value, 0, 20); })} /></label>
          <label className="row gap-xs"><input type="checkbox" checked={c.mining.include_tagged} disabled={!admin} onChange={e => set(x => { x.mining.include_tagged = e.target.checked; })} /> People who tagged the brand (strongest signal)</label>
          <label>Tagged pages (~21 each)<input type="number" min={0} max={10} value={c.mining.tagged_pages} disabled={!admin || !c.mining.include_tagged} onChange={e => set(x => { x.mining.tagged_pages = num(e.target.value, 0, 10); })} /></label>
          <label className="row gap-xs"><input type="checkbox" checked={c.mining.include_likers} disabled={!admin} onChange={e => set(x => { x.mining.include_likers = e.target.checked; })} /> Likers too (weak signal, costs more)</label>
          <label className="row gap-xs"><input type="checkbox" checked={c.mining.skip_giveaway_posts} disabled={!admin} onChange={e => set(x => { x.mining.skip_giveaway_posts = e.target.checked; })} /> Skip giveaway posts</label>
        </div>
        <p className="small muted">With these settings: about {money(estimateMining(c, ['x']).per_brand_usd)} per brand.</p>
      </Card>
      <Card title="Scoring">
        <div className="gform">
          <label className="span2">Keywords that show intent (comma separated)<input value={c.scoring.keywords.join(', ')} disabled={!admin} onChange={e => set(x => { x.scoring.keywords = list(e.target.value); })} /></label>
          <label className="span2">Skip names containing<input value={c.scoring.exclude_name_patterns.join(', ')} disabled={!admin} onChange={e => set(x => { x.scoring.exclude_name_patterns = list(e.target.value); })} /></label>
          <label>Tier A from<input type="number" value={c.scoring.tiers.A} disabled={!admin} onChange={e => set(x => { x.scoring.tiers.A = num(e.target.value, 1, 100); })} /></label>
          <label>Tier B from<input type="number" value={c.scoring.tiers.B} disabled={!admin} onChange={e => set(x => { x.scoring.tiers.B = num(e.target.value, 1, 100); })} /></label>
          <label>Tier C from<input type="number" value={c.scoring.tiers.C} disabled={!admin} onChange={e => set(x => { x.scoring.tiers.C = num(e.target.value, 1, 100); })} /></label>
          <label className="row gap-xs"><input type="checkbox" checked={c.scoring.exclude_verified} disabled={!admin} onChange={e => set(x => { x.scoring.exclude_verified = e.target.checked; })} /> Skip verified accounts</label>
          <label className="row gap-xs"><input type="checkbox" checked={c.scoring.exclude_business} disabled={!admin} onChange={e => set(x => { x.scoring.exclude_business = e.target.checked; })} /> Skip business accounts</label>
          <label className="row gap-xs"><input type="checkbox" checked={c.scoring.exclude_private} disabled={!admin} onChange={e => set(x => { x.scoring.exclude_private = e.target.checked; })} /> Skip private accounts</label>
        </div>
      </Card>
      <Card title="Daily list">
        <div className="gform">
          <label>Follows a day<input type="number" min={1} max={100} value={c.follow.daily_cap} disabled={!admin} onChange={e => set(x => { x.follow.daily_cap = num(e.target.value, 1, 100); })} /></label>
          <label>Unfollow candidates after (days)<input type="number" min={1} max={60} value={c.follow.stale_after_days} disabled={!admin} onChange={e => set(x => { x.follow.stale_after_days = num(e.target.value, 1, 60); })} /></label>
          <div><span className="small muted block">Tiers on the list</span><div className="chips">{(['A', 'B', 'C', 'D'] as Tier[]).map(t => <Chip key={t} on={c.follow.tiers.includes(t)} onClick={() => admin && set(x => { const s = new Set(x.follow.tiers.split('')); if (s.has(t)) s.delete(t); else s.add(t); x.follow.tiers = ['A', 'B', 'C', 'D'].filter(k => s.has(k)).join('') || 'A'; })}>{t}</Chip>)}</div></div>
        </div>
        {c.follow.daily_cap > 40 && <p className="note">Raise the cap slowly. New accounts get blocked fastest.</p>}
      </Card>
      {admin && (
        <div className="row gap-sm">
          <Btn kind="primary" disabled={!dirty} onClick={() => run(() => crm.growth.updateConfig(c), g.run?.has_raw ? 'Saved and re-scored the latest collection' : 'Saved')}>Save settings</Btn>
          <Btn kind="ghost" disabled={!dirty} onClick={() => setC(g.config)}>Discard changes</Btn>
        </div>
      )}
      <Card title="People who said no">
        <p className="small muted">Anyone here is never listed again. Add people who ask to be left alone or block you.</p>
        <form className="row gap-sm" onSubmit={e => { e.preventDefault(); void run(async () => { await crm.growth.suppress(sup, 'Asked to be left alone'); setSup(''); }, 'They will never be listed again'); }}>
          <input aria-label="Handle to suppress" placeholder="@handle" value={sup} onChange={e => setSup(e.target.value)} />
          <Btn type="submit" disabled={!sup.trim()}>Never list</Btn>
        </form>
        <ul className="list">
          {g.suppressed.map(s => (
            <li key={s.handle} className="row gap-sm"><span className="grow">@{s.handle}<span className="small muted block">{s.reason} · {since(s.at, now)}</span></span>
              {admin && <Btn size="sm" kind="ghost" onClick={() => run(() => crm.growth.unsuppress(s.handle), `@${s.handle} can be listed again`)}>Remove</Btn>}</li>
          ))}
        </ul>
      </Card>
      <Card title="Data and privacy">
        <p className="small">{g.config.opted_in_at ? <>Data notice accepted {since(g.config.opted_in_at, now)}.</> : 'Data notice not accepted. Collecting and checks are off.'} Comment snippets are deleted {g.config.retention_days} days after collection; handles, source, score and dates stay in the tracker.</p>
        {admin && (
          <div className="row gap-sm">
            <Btn size="sm" onClick={() => run(async () => { const n = await crm.growth.purge(); toast(n ? `Deleted comment snippets from ${n} old collection${n > 1 ? 's' : ''}` : 'Nothing older than the retention period'); })}>Delete old snippets now</Btn>
            {g.config.opted_in_at && <Btn size="sm" kind="ghost" onClick={() => run(() => crm.growth.optIn(false), 'Data collection turned off')}>Stop using third-party data</Btn>}
          </div>
        )}
        <details className="small"><summary>Spend log</summary>
          <ul className="list">{g.spendLog.map((s, i) => <li key={i} className="row gap-sm"><span className="grow">{s.what}</span><span className="muted nowrap">{s.calls} calls · {money(s.usd)} · {since(s.at, now)}</span></li>)}</ul>
        </details>
      </Card>
    </>
  );
}


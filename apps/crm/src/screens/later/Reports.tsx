import { useEffect, useRef, useState } from 'react';
import { crm } from '../api/http';
import type { Report } from '../api/crm';
import { toast, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import type { Goal } from '../api/types';
import { money } from '../lib/format';
import { Btn, Card, Chip } from '../ui/kit';

const SRC: Record<string, string> = { dm: 'DMs', comment: 'Comments', story_reply: 'Story replies', story_mention: 'Story mentions', ad: 'Ads', link_in_bio: 'Link in bio', website: 'Website', quiz: 'Quizzes' };
const mins = (m: number | null) => m === null ? '-' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${(m / 60).toFixed(1)}h` : `${(m / 1440).toFixed(1)}d`;

export function Reports() {
  const [days, setDays] = useState(30);
  const r = useQuery(() => crm.report(days), [days]);
  return (
    <div className="page reports">
      <header className="page-head"><h1>Reports</h1><span className="muted">Simulated history plus everything you do in this session</span><div className="grow" />
        <div className="chips">{[7, 30].map(d => <Chip key={d} on={days === d} onClick={() => setDays(d)}>Last {d} days</Chip>)}</div>
      </header>
      {!r ? <div className="boot">Loading…</div> : <>
        <div className="kpis">
          <Kpi label="Median first reply" value={mins(r.firstResponse.medianMin)} note={`${r.firstResponse.total} replies by your team`} />
          <Kpi label="Answered within 1 hour" value={r.firstResponse.total ? `${Math.round(100 * r.firstResponse.within1h / r.firstResponse.total)}%` : '-'} note={`${r.firstResponse.within1h} of ${r.firstResponse.total}`} />
          <Kpi label="Instant replies by AI and automations" value={String(r.automatedReplies)} note="Not counted in reply times" />
          <Kpi label="Win rate" value={r.winRate === null ? '-' : `${Math.round(r.winRate * 100)}%`} note="Won out of closed deals" />
          <Kpi label="Missed reply windows" value={String(r.missedWindows)} note="Their last message went unanswered for 24h+" warn={r.missedWindows > 0} />
        </div>
        <Goals />
        <div className="rgrid">
          <Card title="Open pipeline value"><PipelineChart data={r.pipeline} /></Card>
          <Card title="Leads by where they came from"><SourceBars rows={r.leadsBySource} /></Card>
          <Card title="Reply time by teammate"><TeamBars rows={r.byTeammate} /></Card>
          <Card title="Link in bio taps"><BioBars days={days} /></Card>
          <Card title="Stage drop-off"><DropOff days={days} /></Card>
          <div className="span2"><Card title="Return per post and ad"><Roi /></Card></div>
        </div>
      </>}
    </div>
  );
}

function Kpi({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return <div className={`kpi ${warn ? 'warn' : ''}`}><span className="small muted">{label}</span><strong>{value}</strong><span className="small muted">{note}</span></div>;
}

function SourceBars({ rows }: { rows: Report['leadsBySource'] }) {
  const max = Math.max(1, ...rows.map(r => r.leads));
  return (
    <>
      <ul className="hbars">
        {rows.map(r => (
          <li key={r.source} title={`${SRC[r.source]}: ${r.leads} leads, ${money(r.open_cents)} open, ${money(r.won_cents)} won`}>
            <span className="hb-label">{SRC[r.source]}</span>
            <span className="hb-track"><span className="hb-bar" style={{ width: `${(r.leads / max) * 100}%` }} /></span>
            <span className="hb-val">{r.leads}</span>
          </li>
        ))}
      </ul>
      <details className="small"><summary>Show as table</summary>
        <table className="t mini"><thead><tr><th>Source</th><th>Leads</th><th>Open</th><th>Won</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.source}><td>{SRC[r.source]}</td><td>{r.leads}</td><td>{money(r.open_cents)}</td><td>{money(r.won_cents)}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

function TeamBars({ rows }: { rows: Report['byTeammate'] }) {
  const max = Math.max(1, ...rows.map(r => r.medianMin ?? 0));
  return (
    <ul className="hbars">
      {rows.map(r => (
        <li key={r.user.id} title={`${r.user.name}: ${r.replies} replies, median ${mins(r.medianMin)}`}>
          <span className="hb-label">{r.user.name}</span>
          <span className="hb-track">{r.medianMin !== null && <span className="hb-bar" style={{ width: `${((r.medianMin) / max) * 100}%` }} />}</span>
          <span className="hb-val">{r.medianMin === null ? 'No replies' : `${mins(r.medianMin)} · ${r.replies}`}</span>
        </li>
      ))}
    </ul>
  );
}

function PipelineChart({ data }: { data: Report['pipeline'] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(480);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 200, L = 52, R = 12, T = 12, B = 24;
  const vals = data.map(d => d.open_value_cents / 100);
  const max = Math.ceil(Math.max(...vals, 1) / 1000) * 1000;
  const x = (i: number) => L + (i / Math.max(1, data.length - 1)) * (w - L - R);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = [0, max / 2, max];
  const last = vals.length - 1;
  const fmtDate = (s: string) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - rect.left - L) / (w - L - R)) * last);
    setHover(Math.min(last, Math.max(0, i)));
  };
  return (
    <div ref={ref} className="chart">
      <p className="chart-head"><strong>{money(vals[last] * 100)}</strong> <span className="small muted">open now, {vals[0] ? `${vals[last] >= vals[0] ? 'up' : 'down'} ${Math.abs(Math.round((vals[last] / vals[0] - 1) * 100))}% since ${fmtDate(data[0].date)}` : ''}</span></p>
      <svg width={w} height={H} role="img" aria-label={`Open pipeline value from ${fmtDate(data[0].date)} to today`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {ticks.map(t => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{t >= 1000 ? `$${t / 1000}k` : `$${t}`}</text></g>)}
        <text x={L} y={H - 6} className="axis">{fmtDate(data[0].date)}</text>
        <text x={w - R} y={H - 6} textAnchor="end" className="axis">Today</text>
        <path d={path} className="line" />
        <circle cx={x(last)} cy={y(vals[last])} r={4} className="dot-end" />
        {hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cross" />
          <circle cx={x(hover)} cy={y(vals[hover])} r={4} className="dot-end" />
        </>}
      </svg>
      {hover !== null && <div className="tip" style={{ left: Math.min(w - 140, Math.max(0, x(hover) - 60)) }}><strong>{money(vals[hover] * 100)}</strong><span className="small muted block">{hover === last ? 'Today' : fmtDate(data[hover].date)}</span></div>}
    </div>
  );
}

function BioBars({ days }: { days: number }) {
  const s = useQuery(() => crm.bioStats(days), [days]);
  const page = useQuery(() => crm.getBioPage());
  if (!s || !page) return <div className="boot">Loading…</div>;
  const rows = page.blocks.map(b => ({ label: b.label, n: s.clicks[b.id] ?? 0 }));
  const max = Math.max(1, ...rows.map(r => r.n));
  return (
    <>
      <p className="small muted">{s.views.toLocaleString()} views, {s.taps.toLocaleString()} taps ({s.views ? Math.round(100 * s.taps / s.views) : 0}%), {s.submits} form leads, {s.dms} DMs started</p>
      <ul className="hbars">
        {rows.map(r => (
          <li key={r.label} title={`${r.label}: ${r.n} taps`}>
            <span className="hb-label">{r.label}</span>
            <span className="hb-track"><span className="hb-bar" style={{ width: `${(r.n / max) * 100}%` }} /></span>
            <span className="hb-val">{r.n}</span>
          </li>
        ))}
      </ul>
      <details className="small"><summary>Show as table</summary>
        <table className="t mini"><thead><tr><th>Button</th><th>Taps</th></tr></thead><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}</td><td>{r.n}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

const dur = (h: number | null) => h === null ? '-' : h < 48 ? `${Math.round(h)}h` : `${(h / 24).toFixed(1)}d`;
function DropOff({ days }: { days: number }) {
  const rows = useQuery(() => crm.dropOff(days), [days]);
  const leads = useQuery(() => crm.listNewLeads());
  if (!rows) return <div className="boot">Loading…</div>;
  const max = Math.max(1, ...rows.map(r => r.entered));
  const worst = rows.filter(r => r.stage.kind === 'open' && r.entered).sort((a, b) => b.lost / b.entered - a.lost / a.entered)[0];
  return (
    <>
      <p className="small muted">Deals that entered each stage in the period, and what happened next.{worst && worst.lost ? ` Most are lost from ${worst.stage.name} (${Math.round(100 * worst.lost / worst.entered)}%).` : ''}{leads?.length ? ` ${leads.length} new lead${leads.length > 1 ? 's' : ''} still waiting in New leads.` : ''}</p>
      <ul className="funnel">
        {rows.map(r => (
          <li key={r.stage.id} title={`${r.stage.name}: ${r.entered} entered, ${r.moved_on} moved on, ${r.lost} lost, ${r.still} still here, average ${dur(r.avg_hours)} in stage`}>
            <span className="hb-label">{r.stage.name}</span>
            <span className="hb-track"><span className="hb-bar" style={{ width: `${(r.entered / max) * 100}%` }} /></span>
            <span className="hb-val">{r.entered}</span>
            <span className="small muted f-meta">{r.stage.kind === 'won' ? 'closed won' : `${r.entered ? Math.round(100 * r.moved_on / r.entered) : 0}% moved on · ${r.lost} lost · ${dur(r.avg_hours)} avg`}</span>
          </li>
        ))}
      </ul>
      <details className="small"><summary>Show as table</summary>
        <table className="t mini"><thead><tr><th>Stage</th><th>Entered</th><th>Moved on</th><th>Lost</th><th>Still here</th><th>Avg time</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.stage.id}><td>{r.stage.name}</td><td>{r.entered}</td><td>{r.moved_on}</td><td>{r.lost}</td><td>{r.still}</td><td>{dur(r.avg_hours)}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

const METRIC: Record<Goal['metric'], string> = { won_value: 'Won revenue', deals_won: 'Deals won', replies: 'Replies sent', leads_accepted: 'Leads accepted' };
const fmtGoal = (m: Goal['metric'], v: number) => m === 'won_value' ? money(v) : String(Math.round(v));
const errT = (e: unknown) => toast((e as Error).message, 'err');
function Goals() {
  const rows = useQuery(() => crm.listGoals());
  const { users, me } = useBoot();
  const admin = me.role !== 'agent';
  const [adding, setAdding] = useState(false);
  const [metric, setMetric] = useState<Goal['metric']>('deals_won');
  const [who, setWho] = useState('');
  const [target, setTarget] = useState('');
  const save = () => {
    const t = Number(target); const v = metric === 'won_value' ? t * 100 : t;
    crm.saveGoal({ metric, user_id: who || null, target: v }).then(() => { toast('Goal added'); setAdding(false); setTarget(''); }, errT);
  };
  if (!rows) return null;
  const month = new Date().toLocaleDateString('en-US', { month: 'long' });
  return (
    <Card title={`Goals for ${month}`} action={admin && <Btn size="sm" onClick={() => setAdding(a => !a)}>{adding ? 'Cancel' : 'Add goal'}</Btn>}>
      {adding && (
        <form className="row gap-sm wrap goal-form" onSubmit={e => { e.preventDefault(); save(); }}>
          <select aria-label="Goal metric" value={metric} onChange={e => setMetric(e.target.value as Goal['metric'])}>{(Object.keys(METRIC) as Goal['metric'][]).map(k => <option key={k} value={k}>{METRIC[k]}</option>)}</select>
          <select aria-label="Goal for" value={who} onChange={e => setWho(e.target.value)}><option value="">Whole team</option>{users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <input aria-label="Goal target" inputMode="numeric" placeholder={metric === 'won_value' ? 'Target in $' : 'Target'} value={target} onChange={e => setTarget(e.target.value.replace(/[^0-9]/g, ''))} />
          <Btn size="sm" kind="primary" type="submit" disabled={!target}>Save goal</Btn>
        </form>
      )}
      {rows.length === 0 && <p className="muted small">No goals yet.</p>}
      <ul className="goals">
        {rows.map(r => {
          const pct = Math.min(100, (100 * r.value) / r.goal.target);
          const pace = Math.min(100, (100 * r.expected) / r.goal.target);
          const ahead = r.value >= r.expected;
          return (
            <li key={r.goal.id} title={`${fmtGoal(r.goal.metric, r.value)} of ${fmtGoal(r.goal.metric, r.goal.target)}. On pace would be ${fmtGoal(r.goal.metric, r.expected)} by today.`}>
              <div className="row gap-sm"><strong className="grow">{METRIC[r.goal.metric]} · {r.user?.name ?? 'Team'}</strong>
                <span className={`badge ${ahead ? 'okay' : 'warn'}`}>{ahead ? '✓ On pace' : '! Behind pace'}</span>
                {admin && <button className="icon-btn" aria-label={`Remove goal ${METRIC[r.goal.metric]} ${r.user?.name ?? 'Team'}`} onClick={() => crm.deleteGoal(r.goal.id).then(() => toast('Goal removed'), errT)}>×</button>}
              </div>
              <div className="goal-track"><span className="goal-bar" style={{ width: `${pct}%` }} /><span className="goal-pace" style={{ left: `${pace}%` }} aria-hidden /></div>
              <span className="small muted">{fmtGoal(r.goal.metric, r.value)} of {fmtGoal(r.goal.metric, r.goal.target)} · {Math.round(pct)}% · the line marks where you'd be on pace today</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Roi() {
  const r = useQuery(() => crm.roi());
  const { me } = useBoot();
  const [edit, setEdit] = useState<Record<string, string>>({});
  if (!r) return <div className="boot">Loading…</div>;
  const posts = r.posts.filter(p => p.leads);
  const roas = (won: number, spend: number) => spend ? `${(won / spend).toFixed(1)}x` : '-';
  return (
    <>
      <p className="small muted">Each lead is credited to the first post or ad that brought them in, even if they bought later. Won includes Shopify orders. <strong>Return</strong> is money won for every $1 spent: 3.0x means $3 back per $1. Type your ad spend into the Spend column to see it.</p>
      <div className="table-wrap"><table className="t mini roi">
        <thead><tr><th>Post or ad</th><th className="num">Leads</th><th className="num">Open</th><th className="num">Won</th><th className="num">Spend</th><th className="num">Return</th></tr></thead>
        <tbody>
          {r.ads.map(a => (
            <tr key={a.ad_id}>
              <td><span className="src-pill">Ad</span> {a.name}</td><td className="num">{a.leads}</td><td className="num">{money(a.open_cents)}</td><td className="num">{money(a.won_cents)}</td>
              <td className="num">{me.role === 'agent' ? money(a.spend_cents) :
                <input className="spend" aria-label={`Spend for ${a.name}`} inputMode="numeric" value={edit[a.ad_id] ?? String(a.spend_cents / 100)}
                  onChange={e => setEdit({ ...edit, [a.ad_id]: e.target.value.replace(/[^0-9]/g, '') })}
                  onBlur={() => { const v = edit[a.ad_id]; if (v !== undefined && Number(v) * 100 !== a.spend_cents) crm.setAdSpend(a.ad_id, Number(v) * 100).then(() => toast('Ad spend saved'), errT); }} />}</td>
              <td className="num"><strong>{roas(a.won_cents, a.spend_cents)}</strong></td>
            </tr>
          ))}
          {posts.map(p => (
            <tr key={p.post.id}>
              <td><span className="src-pill">Post</span> {p.post.caption.slice(0, 34)}…</td><td className="num">{p.leads}</td><td className="num">{money(p.open_cents)}</td><td className="num">{money(p.won_cents)}</td><td className="num muted">organic</td><td className="num muted">-</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}

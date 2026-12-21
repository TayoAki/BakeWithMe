import { useState } from 'react';
import { crm } from '../api/http';
import { STEPS, STEP_LABEL, type FunnelRow, type JourneyReport } from '../api/studio';
import { go, toast, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { money } from '../lib/format';
import { Btn, Card, Chip } from '../ui/kit';
import { Phone, pct } from '../ui/studio';

const NODE_COLOR: Record<string, string> = {
  Instagram: '#E1306C', Facebook: '#1877F2', TikTok: '#25F4EE', Paid: '#0B6B47', Booked: '#5B1F99', 'Gave email': '#0064E0', 'Not yet': '#BDBDBD',
};
const ENTRY_COLORS = ['#F5317F', '#FEC53D', '#9B36E5', '#E07B00', '#3B5BFD', '#0E7C86', '#C3423F'];

export function Journey() {
  const [days, setDays] = useState(30);
  const r = useQuery(() => crm.studio.journey(days), [days]);
  const [entry, setEntry] = useState('comment:MENU');
  if (!r) return <div className="page"><div className="boot">Loading…</div></div>;
  const t = r.total.counts;
  return (
    <div className="page journey">
      <header className="page-head">
        <h1>Customer journey</h1>
        <span className="muted">Where people find you, how they get into your DMs, and who ends up paying</span>
        <span className="grow" />
        <div className="chips" role="radiogroup" aria-label="Date range">{[30, 90].map(d => <Chip key={d} on={days === d} onClick={() => setDays(d)}>Last {d} days</Chip>)}</div>
      </header>
      <ol className="jfunnel" aria-label="Funnel">
        {STEPS.map((s, i) => (
          <li key={s} className={`fstep f-${s}`}>
            <span className="small">{STEP_LABEL[s]}</span>
            <strong>{t[s].toLocaleString()}</strong>
            <span className="small">{i === 0 ? `${money(r.total.revenue_cents)} paid` : `${pct(t[s], t[STEPS[i - 1]])} of the step before`}</span>
          </li>
        ))}
      </ol>
      {r.best && (
        <div className="insight" role="note">
          <strong>{r.best.platform} brings fewer people but they buy.</strong> {pct(Math.round(r.best.rate * 1000), 1000)} of people from {r.best.platform} paid, against {pct(Math.round(r.best.vsRate * 1000), 1000)} from {r.best.vs}, where most of your traffic comes from. That's {r.best.ratio.toFixed(1)}x. Worth posting there more and following up faster.
        </div>
      )}
      <Card title="How people flow through" action={<span className="small muted">Platform, then how they came in, then how far they got</span>}>
        <Sankey r={r} />
      </Card>
      <div className="jgrid">
        <Card title="By platform"><FunnelTable rows={r.byPlatform} /></Card>
        <Card title="By way in"><FunnelTable rows={r.byEntry} /></Card>
      </div>
      {r.ab && <AbCard r={r} />}
      <Card title="See what they see" action={<span className="small muted">Built from your live automations</span>}>
        <div className="chips" role="radiogroup" aria-label="Way in">
          {r.byEntry.map(e => <Chip key={e.key} on={entry === e.key} onClick={() => setEntry(e.key)}>{e.label}</Chip>)}
        </div>
        <Script entry={entry} />
      </Card>
    </div>
  );
}

function FunnelTable({ rows }: { rows: FunnelRow[] }) {
  const max = Math.max(1, ...rows.map(r => r.counts.engaged));
  return (
    <div className="table-wrap">
      <table className="t mini ftable">
        <thead><tr><th>Source</th><th className="num">Engaged</th><th className="num">Email</th><th className="num">Booked</th><th className="num">Paid</th><th className="num">Paid rate</th><th className="num">Revenue</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.key}>
              <td><span className="block">{r.label}</span><span className="fbar" aria-hidden><i style={{ width: `${(100 * r.counts.engaged) / max}%` }} /><b style={{ width: `${(100 * r.counts.paid) / max}%` }} /></span></td>
              <td className="num">{r.counts.engaged}</td><td className="num">{r.counts.email}</td><td className="num">{r.counts.booked}</td><td className="num">{r.counts.paid}</td>
              <td className="num">{pct(r.counts.paid, r.counts.engaged)}</td><td className="num">{money(r.revenue_cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Three columns of stacked nodes joined by bands as wide as the number of people. */
function Sankey({ r }: { r: JourneyReport }) {
  const W = 900, H = 340, NW = 14, PAD = 10;
  const total = r.total.counts.engaged || 1;
  const col0 = r.byPlatform.map(p => p.label);
  const col1 = r.byEntry.map(e => e.label);
  const col2 = ['Paid', 'Booked', 'Gave email', 'Not yet'];
  const cols = [col0, col1, col2];
  const size = (name: string, c: number) => c === 0 ? r.flows.filter(f => f.col === 0 && f.from === name).reduce((a, f) => a + f.n, 0) : r.flows.filter(f => f.col === c - 1 && f.to === name).reduce((a, f) => a + f.n, 0);
  const scale = (H - PAD * 6) / total;
  const xs = [0, (W - NW) / 2, W - NW];
  const pos = new Map<string, { x: number; y: number; h: number; c: number; outY: number; inY: number }>();
  cols.forEach((names, c) => {
    const live = names.filter(n => size(n, c) > 0);
    const used = live.reduce((a, n) => a + size(n, c) * scale, 0);
    const gap = live.length > 1 ? (H - used) / (live.length - 1) : 0;
    let y = 0;
    for (const n of live) { const h = Math.max(2, size(n, c) * scale); pos.set(`${c}:${n}`, { x: xs[c], y, h, c, outY: y, inY: y }); y += h + Math.min(gap, 28); }
  });
  const entryColor = (name: string) => ENTRY_COLORS[col1.indexOf(name) % ENTRY_COLORS.length];
  const color = (name: string, c: number) => c === 1 ? entryColor(name) : NODE_COLOR[name] ?? '#999';
  const bands = [...r.flows].sort((a, b) => a.col - b.col).map((f, i) => {
    const a = pos.get(`${f.col}:${f.from}`); const b = pos.get(`${f.col + 1}:${f.to}`);
    if (!a || !b) return null;
    const h = f.n * scale;
    const y0 = a.outY + h / 2; a.outY += h;
    const y1 = b.inY + h / 2; b.inY += h;
    const x0 = a.x + NW, x1 = b.x, mx = (x0 + x1) / 2;
    return <path key={i} d={`M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`} stroke={color(f.col === 0 ? f.from : f.from, f.col)} strokeOpacity={0.28} strokeWidth={Math.max(1, h)} fill="none"><title>{`${f.from} → ${f.to}: ${f.n}`}</title></path>;
  });
  return (
    <div className="sankey">
      <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} role="img" aria-label="Flow from platform to way in to outcome">
        <g>{bands}</g>
        {[...pos.entries()].map(([k, p]) => {
          const name = k.slice(k.indexOf(':') + 1);
          const n = size(name, p.c);
          const right = p.c === 2;
          return (
            <g key={k}>
              <rect x={p.x} y={p.y} width={NW} height={p.h} rx={3} fill={color(name, p.c)} />
              <text x={right ? p.x - 6 : p.x + NW + 6} y={p.y + p.h / 2} dy="0.35em" textAnchor={right ? 'end' : 'start'} className="sk-label">{name} <tspan className="sk-n">{n}</tspan></text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function AbCard({ r }: { r: JourneyReport }) {
  const ab = r.ab!;
  const { me } = useBoot();
  const ra = ab.a.email / Math.max(1, ab.a.n), rb = ab.b.email / Math.max(1, ab.b.n);
  const sure = ab.z !== null && Math.abs(ab.z) >= 1.96;
  const winner = rb > ra ? 'B' : 'A';
  // Sample size per side for 80% power at the gap seen so far.
  const pbar = (ra + rb) / 2; const gap = Math.max(0.02, Math.abs(rb - ra));
  const need = Math.ceil((7.85 * 2 * pbar * (1 - pbar)) / (gap * gap));
  return (
    <Card title={<>Test: the first DM after someone comments "{ab.keyword}"</>} action={<span className={`badge ${sure ? 'okay' : 'warn'}`}>{sure ? `${winner} wins` : 'Too early to call'}</span>}>
      <div className="ab">
        {(['a', 'b'] as const).map(k => {
          const side = ab[k]; const rate = side.email / Math.max(1, side.n);
          return (
            <div key={k} className={`ab-side ${sure && winner.toLowerCase() === k ? 'win' : ''}`}>
              <span className="badge muted">{k.toUpperCase()}</span>
              <p className="bubble sent">{k === 'a' ? ab.a_text : ab.b_text}</p>
              <strong className="big">{pct(Math.round(rate * 1000), 1000)}</strong>
              <span className="small muted">gave their email · {side.email} of {side.n}</span>
            </div>
          );
        })}
      </div>
      <p className="ab-verdict">{sure
        ? <><strong>In plain words:</strong> version {winner} gets {Math.round(100 * (winner === 'B' ? rb : ra))} of every 100 people to give their email, against {Math.round(100 * (winner === 'B' ? ra : rb))} for version {winner === 'B' ? 'A' : 'B'}. That gap is big enough to trust, so switch everyone to {winner}.</>
        : <><strong>In plain words:</strong> it's too early to pick a winner. The gap could still be luck. Keep it running until about {need} people have seen each version.</>}</p>
      <p className="small muted">Half of the people who comment get each version.{sure ? ` (z = ${ab.z!.toFixed(1)})` : ''}</p>
      {sure && me.role !== 'agent' && <div><Btn size="sm" onClick={async () => { await crm.studio.setAb({ keyword: ab.keyword, a_text: winner === 'B' ? ab.b_text : ab.a_text, b_text: winner === 'B' ? ab.b_text : ab.a_text, enabled: false }); toast(`Everyone gets version ${winner} now`); }}>Send everyone version {winner}</Btn></div>}
    </Card>
  );
}

function Script({ entry }: { entry: string }) {
  const frames = useQuery(() => crm.studio.journeyScript(entry), [entry]);
  if (!frames) return <div className="boot">Loading…</div>;
  return (
    <ol className="phones">
      {frames.map((f, i) => (
        <li key={i}>
          <Phone title={<><span className="stepnum">{i + 1}</span> {f.title}</>}>
            {f.kind === 'post' && (
              <div className="ph-post">
                <div className="ph-media" />
                {f.lines.map((l, j) => <p key={j} className="small">{l.who === 'us' ? <strong>yourbrand </strong> : <strong>sam.jones </strong>}{l.text}</p>)}
              </div>
            )}
            {f.kind === 'bio' && <div className="ph-bio"><span className="av ring" style={{ ['--c' as string]: '#E07B00', width: 48, height: 48 }}><span>YB</span></span><strong className="small">Your Brand Bakery</strong>{f.lines.map((l, j) => <span key={j} className="ph-btn">{l.text}</span>)}</div>}
            {f.kind === 'dm' && <div className="ph-dm">{f.lines.map((l, j) => l.who === 'sys' ? <p key={j} className="sysnote">{l.text}</p> : <p key={j} className={`bubble ${l.who === 'us' ? 'sent' : 'recv'}`}>{l.text}</p>)}</div>}
            {f.kind === 'booking' && <div className="ph-book"><strong>Tasting, 30 min</strong>{['Fri 4:00 PM', 'Sat 11:00 AM', 'Sat 2:30 PM'].map((s, j) => <span key={s} className={`ph-slot ${j === 1 ? 'on' : ''}`}>{s}</span>)}<span className="ph-btn on">Confirm</span></div>}
            {f.kind === 'missing' && <div className="ph-missing"><p className="small">{f.lines[0].text}</p><Btn size="sm" kind="primary" onClick={() => go('/automations/new/comment')}>Make a flow for it</Btn></div>}
          </Phone>
        </li>
      ))}
    </ol>
  );
}

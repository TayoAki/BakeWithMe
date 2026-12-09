// Community insights: what came in, how much of it was answered, when people write and what about.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '../hooks';
import { Empty, PageHeader, PageState } from '../ui';
import { TAG_LABEL } from './Inbox';

interface Data {
  days: number; zone: string;
  totals: { received: number; comments: number; messages: number; replied: number; automatic: number; waiting: number; buying: number; buyingWaiting: number; people: number; medianSeconds: number | null; spam: number; spamHidden: number };
  hours: { hour: number; n: number }[]; byDay: { day: string; received: number; replied: number }[]; byTag: { tag: string; n: number }[];
  sentiment: { positive: number; neutral: number; negative: number }; posts: { ref: string; caption: string | null; product: string | null; comments: number; buying: number }[];
}
const span = (s: number | null) => (s === null ? 'No replies yet' : s < 90 ? `${Math.max(1, Math.round(s))} sec` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1).replace(/\.0$/, '')} hr` : `${Math.round(s / 86400)} days`);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="ins-tile"><p className="ins-tile-label">{label}</p><p className="ins-tile-value">{value}</p>{note && <p className="muted small">{note}</p>}</div>;
}

/** One measure across the 24 hours: a single hue, bars from the baseline, the value on hover and in a table for readers. */
function Hours({ hours }: { hours: Data['hours'] }) {
  const max = Math.max(1, ...hours.map((h) => h.n));
  const peak = hours.reduce((a, b) => (b.n > a.n ? b : a), hours[0]);
  const [tip, setTip] = useState<number | null>(null);
  return (
    <figure className="ins-fig">
      <figcaption>When people write{peak.n > 0 && <span className="muted small"> · busiest around {hourLabel(peak.hour)}</span>}</figcaption>
      <div className="ins-hours" role="img" aria-label={`Messages and comments by hour of day. Busiest hour: ${hourLabel(peak.hour)} with ${peak.n}.`}>
        {hours.map((h) => (
          <div key={h.hour} className="ins-hour" onMouseEnter={() => setTip(h.hour)} onMouseLeave={() => setTip(null)}>
            {tip === h.hour && <span className="ins-tip">{hourLabel(h.hour)}: {h.n}</span>}
            <span className={`ins-bar${h.hour === peak.hour && peak.n > 0 ? ' is-peak' : ''}`} style={{ height: `${h.n ? Math.max(4, (h.n / max) * 100) : 0}%` }} />
          </div>))}
      </div>
      <div className="ins-axis" aria-hidden="true"><span>12 am</span><span>6 am</span><span>12 pm</span><span>6 pm</span><span>11 pm</span></div>
      <table className="sr-only"><caption>Messages and comments by hour</caption><tbody>{hours.map((h) => <tr key={h.hour}><th scope="row">{hourLabel(h.hour)}</th><td>{h.n}</td></tr>)}</tbody></table>
    </figure>
  );
}

function Bars({ title, rows }: { title: string; rows: { label: string; n: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <figure className="ins-fig">
      <figcaption>{title}</figcaption>
      {rows.length === 0 ? <p className="muted small">Nothing to show yet.</p> : (
        <ul className="ins-rows">{rows.map((r) => <li key={r.label}><span className="ins-row-label">{r.label}</span><span className="ins-row-track"><span className="ins-row-bar" style={{ width: r.n ? `${Math.max(2, (r.n / max) * 100)}%` : 0 }} /></span><span className="ins-row-n">{r.n}</span></li>)}</ul>)}
    </figure>
  );
}

export function InsightsPage() {
  const [days, setDays] = useState(30);
  const q = useQuery<Data>(`/api/community/insights?days=${days}`, ['inbox.updated']);
  return (
    <div className="page page-wide">
      <PageHeader title="Community insights" actions={<div className="segmented" role="group" aria-label="Period">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}</div>}>
        <p className="muted lead-line">What people wrote, how much was answered, and when they write. Spam is left out of every number except its own.</p>
      </PageHeader>
      <PageState q={q}>{(d) => d.totals.received === 0 && d.totals.spam === 0 ? (
        <Empty title="Nothing has come in yet"><p className="muted">Once comments and messages arrive, this page shows how many, what they were about and how quickly they were answered.</p><Link className="btn" to="/inbox">Open the inbox</Link></Empty>
      ) : (
        <div className="stack">
          <div className="ins-tiles">
            <Tile label="Received" value={String(d.totals.received)} note={`${d.totals.comments} comments · ${d.totals.messages} messages`} />
            <Tile label="Answered" value={pct(d.totals.replied, d.totals.received)} note={`${d.totals.replied} replies · ${d.totals.automatic} automatic`} />
            <Tile label="Typical time to reply" value={span(d.totals.medianSeconds)} note="Half of replies were faster" />
            <Tile label="Want to buy" value={String(d.totals.buying)} note={d.totals.buyingWaiting ? `${d.totals.buyingWaiting} still waiting for you` : 'All answered'} />
            <Tile label="People" value={String(d.totals.people)} note="Different accounts that wrote in" />
            <Tile label="Spam" value={String(d.totals.spam)} note={`${d.totals.spamHidden} hidden on Instagram`} />
          </div>
          {d.totals.buyingWaiting > 0 && <p className="note note-amber"><span>{d.totals.buyingWaiting} {d.totals.buyingWaiting === 1 ? 'person who wants to buy is' : 'people who want to buy are'} waiting for a reply.</span><Link className="btn btn-small" to="/inbox">Answer them</Link></p>}
          <section className="card"><Hours hours={d.hours} /><p className="muted small">Times are in {d.zone.replace(/_/g, ' ')}.</p></section>
          <div className="ins-two">
            <section className="card"><Bars title="What they wrote about" rows={d.byTag.map((t) => ({ label: TAG_LABEL[t.tag] ?? t.tag, n: t.n }))} /></section>
            <section className="card"><Bars title="How they felt" rows={[{ label: 'Positive', n: d.sentiment.positive }, { label: 'Neutral', n: d.sentiment.neutral }, { label: 'Negative', n: d.sentiment.negative }]} /></section>
          </div>
          <section className="card"><h2 className="ins-h">Posts people commented on most</h2>
            {d.posts.length === 0 ? <p className="muted small">No comments on posts in this period.</p> : (
              <table className="rows"><thead><tr><th scope="col">Post</th><th scope="col">Comments</th><th scope="col">Want to buy</th></tr></thead>
                <tbody>{d.posts.map((p) => <tr key={p.ref}><th scope="row"><span className="ins-post">{p.product ?? (p.caption ? p.caption.slice(0, 80) : 'A post')}</span></th><td>{p.comments}</td><td>{p.buying}</td></tr>)}</tbody></table>)}
          </section>
        </div>
      )}</PageState>
    </div>
  );
}

import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Empty, ErrorNote, PageHeader, PageState, usd } from '../ui';

interface ReportData {
  weekStart: string;
  posts: { published: number; scheduledAhead: number; list: { title: string; permalink: string | null; publishedAt: string }[] };
  inbox: { received: number; replied: number; medianReplyMinutes: number | null };
  leads: { total: number; won: number; open: number; bySource: { source: string; n: number }[] };
  pages: { title: string; kind: string; views: number; leads: number }[];
  listingChanges: number; costUsd: number;
}
interface Report { id: string; weekStart: string; data: ReportData; summary: string; createdAt: string }
const SOURCE: Record<string, string> = { page: 'Buyer pages', quiz: 'Buyer quiz', guide: 'Guide', dm: 'Instagram messages', comment: 'Instagram comments', manual: 'Added by you' };
const day = (iso: string, plus = 0) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + plus); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const wait = (m: number | null) => (m === null ? 'n/a' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} hr` : `${Math.round(m / 1440)} d`);

function Bars({ rows }: { rows: { label: string; n: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return <ul className="bars">{rows.map((r) => <li key={r.label}><span>{r.label}</span><span className="bar-track"><span className="bar-fill" style={{ width: `${(r.n / max) * 100}%` }} /></span><strong>{r.n}</strong></li>)}</ul>;
}

function ReportView({ r }: { r: Report }) {
  const d = r.data;
  const kpi = (n: string | number, label: string) => <div className="kpi"><span className="kpi-n">{n}</span><span className="muted small">{label}</span></div>;
  return (
    <>
      <section className="card stack" aria-label="Summary">
        <p className="eyebrow">Week of {day(r.weekStart)} to {day(r.weekStart, 6)}</p>
        <p className="report-summary">{r.summary}</p>
        <div className="kpis">
          {kpi(d.posts.published, d.posts.published === 1 ? 'post published' : 'posts published')}
          {kpi(d.inbox.received, 'messages received')}
          {kpi(d.inbox.received ? `${Math.round((d.inbox.replied / d.inbox.received) * 100)}%` : 'n/a', 'answered')}
          {kpi(wait(d.inbox.medianReplyMinutes), 'typical reply time')}
          {kpi(d.leads.total, d.leads.total === 1 ? 'new lead' : 'new leads')}
          {kpi(d.posts.scheduledAhead, 'scheduled ahead')}
        </div>
      </section>
      <div className="report-grid">
        <section className="card stack" aria-labelledby="rep-leads">
          <h2 id="rep-leads">Where leads came from</h2>
          {d.leads.bySource.length ? <Bars rows={d.leads.bySource.map((s) => ({ label: SOURCE[s.source] ?? s.source, n: s.n }))} /> : <p className="muted">No new leads this week.</p>}
          <p className="muted small">{d.leads.open} still open · {d.leads.won} won</p>
        </section>
        <section className="card stack" aria-labelledby="rep-pages">
          <h2 id="rep-pages">Buyer pages</h2>
          {d.pages.length ? (
            <table className="report-table"><thead><tr><th scope="col">Page</th><th scope="col">Views (all time)</th><th scope="col">Leads this week</th></tr></thead>
              <tbody>{d.pages.map((p) => <tr key={p.title}><th scope="row">{p.title}</th><td>{p.views}</td><td>{p.leads}</td></tr>)}</tbody></table>
          ) : <p className="muted">No pages are live yet.</p>}
        </section>
        <section className="card stack" aria-labelledby="rep-posts">
          <h2 id="rep-posts">Published this week</h2>
          {d.posts.list.length ? <ul className="report-posts">{d.posts.list.map((p, i) => <li key={i}><span>{p.title}</span>{p.permalink ? <a href={p.permalink} target="_blank" rel="noreferrer">View post</a> : <span className="muted small">Published</span>}</li>)}</ul> : <p className="muted">Nothing was published this week.</p>}
        </section>
        <section className="card stack" aria-labelledby="rep-other">
          <h2 id="rep-other">Also this week</h2>
          <dl className="stats"><div><dt>Listing changes noticed</dt><dd>{d.listingChanges}</dd></div><div><dt>Usage</dt><dd>{usd(d.costUsd)}</dd></div></dl>
        </section>
      </div>
    </>
  );
}

export function ReportsPage() {
  const q = useQuery<Report[]>('/api/reports', ['report.updated']);
  const [params, setParams] = useSearchParams();
  const act = useAction();
  const announce = useAnnounce();
  const generate = () => void act.run('gen', async () => { const r = await api<Report>('/api/reports', { body: {} }); announce('Report updated.'); await q.reload(); setParams({ week: r.weekStart }); });
  return (
    <div className="page page-wide">
      <PageHeader title="Reports" back={{ to: '/today', label: 'Today' }} actions={<button type="button" className="btn" disabled={!!act.busy} onClick={generate}>{act.busy ? 'Working…' : 'Update this week'}</button>}>
        <p className="muted">A weekly summary of posts, messages and leads. A new one is written every Monday morning.</p>
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(reports) => {
        if (!reports.length) return <Empty title="No reports yet"><p className="muted">Your first report arrives Monday morning. You can also write one for this week so far.</p><div className="row center"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={generate}>{act.busy ? 'Working…' : 'Write this week\'s report'}</button></div></Empty>;
        const current = reports.find((r) => r.weekStart === params.get('week')) ?? reports[0];
        return (
          <>
            {reports.length > 1 && (
              <div className="segmented segmented-scroll" role="group" aria-label="Week">
                {reports.slice(0, 8).map((r) => <button key={r.id} type="button" aria-pressed={r.id === current.id} onClick={() => setParams({ week: r.weekStart })}>{day(r.weekStart)}</button>)}
              </div>
            )}
            <ReportView r={current} />
          </>
        );
      }}</PageState>
    </div>
  );
}

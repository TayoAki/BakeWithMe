import { useId } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Empty, ErrorNote, Handle, Icon, PageHeader, PageState, usd } from '../ui';
import { fmtN, KIND_LABEL, StatsRow, type PostStats, type StatTotals } from '../Stats';
import { w } from '../product';

interface ReportData {
  weekStart: string; showings?: number;
  posts: { published: number; scheduledAhead: number };
  inbox: { received: number; replied: number; medianReplyMinutes: number | null };
  leads: { total: number; won: number; open: number; bySource: { source: string; n: number }[] };
  content?: { title: string; kind: string; slot: number; permalink: string | null; publishedAt: string; image: string | null; conversations: number; stats?: PostStats | null }[];
  engagement?: StatTotals;
  conversationsByListing?: { title: string; n: number }[];
  nextSeries?: { name: string; at: string } | null;
  prior?: { published: number; received: number; leads: number; showings: number };
  pages: { title: string; kind: string; views: number; leads: number }[];
  listingChanges: number; costUsd: number;
}
interface Report { id: string; weekStart: string; data: ReportData; summary: string; createdAt: string }
const SOURCE: Record<string, [string, string]> = { page: ['Buyer page form', 'doc'], quiz: [w('Buyer quiz'), 'doc'], guide: ['Buyer guide form', 'doc'], dm: ['Instagram DMs', 'instagram'], comment: ['Instagram comments', 'instagram'], manual: ['Added by you', 'capture'] };
const date = (iso: string, plus = 0, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) => { const d = new Date(`${iso.slice(0, 10)}T12:00:00`); d.setDate(d.getDate() + plus); return d.toLocaleDateString('en-US', opts); };
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const range = (start: string) => `${date(start)}–${date(start, 6, new Date(`${start}T12:00:00`).getMonth() === new Date(new Date(`${start}T12:00:00`).getTime() + 6 * 864e5).getMonth() ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}, ${start.slice(0, 4)}`;

function Kpi({ icon, label, value, prior }: { icon: string; label: string; value: number; prior?: number }) {
  const diff = prior === undefined ? null : value - prior;
  return (
    <div className="card kpi2">
      <span className="kpi2-icon" aria-hidden="true"><Icon name={icon} size={24} /></span>
      <div><p className="kpi2-label">{label}</p><p className="kpi2-row"><strong>{value}</strong>{diff !== null && <span className={`pill ${diff > 0 ? 'pill-green' : diff < 0 ? 'pill-warm' : ''}`}>{diff > 0 ? `+${diff}` : diff === 0 ? 'Same' : diff} vs prior week</span>}</p></div>
    </div>
  );
}

function ReportView({ r }: { r: Report }) {
  const d = r.data, p = d.prior;
  const content = d.content ?? [];
  const top = d.conversationsByListing?.[0];
  return (
    <>
      <div className="kpi2-grid">
        <Kpi icon="review" label="Posts published" value={d.posts.published} prior={p?.published} />
        <Kpi icon="comment" label="Conversations" value={d.inbox.received} prior={p?.received} />
        <Kpi icon="capture" label={w('New leads')} value={d.leads.total} prior={p?.leads} />
        <Kpi icon="plan" label="Showing requests" value={d.showings ?? 0} prior={p?.showings} />
      </div>
      {d.engagement && d.engagement.measured > 0 && (
        <section className="card eng" aria-labelledby="eng-title">
          <h2 id="eng-title">Engagement on this week's posts</h2>
          <dl className="eng-grid">
            {!(d.engagement.partial && !d.engagement.reach) && <><div><dt>Accounts reached</dt><dd>{fmtN(d.engagement.reach)}</dd></div><div><dt>Views</dt><dd>{fmtN(d.engagement.views)}</dd></div></>}
            <div><dt>Likes</dt><dd>{fmtN(d.engagement.likes)}</dd></div>
            <div><dt>Comments</dt><dd>{fmtN(d.engagement.comments)}</dd></div>
            {!(d.engagement.partial && !d.engagement.reach) && <><div><dt>Saves</dt><dd>{fmtN(d.engagement.saves)}</dd></div><div><dt>Shares</dt><dd>{fmtN(d.engagement.shares)}</dd></div></>}
          </dl>
          <p className="muted small">From Instagram, for the {d.engagement.measured} {d.engagement.measured === 1 ? 'post' : 'posts'} published this week, as of when this report was written.{d.engagement.partial ? ' Some numbers are missing because the connection lacks the insights permission.' : ''}</p>
        </section>
      )}
      <div className="split split-report">
        <section className="card" aria-labelledby="rc-title">
          <h2 id="rc-title">{d.engagement?.measured ? 'Top content this week' : 'Content that started conversations'}</h2>
          {content.length === 0 ? <p className="muted">Nothing was published this week. Posts appear here with the comments they started.</p> : (
            <ul className="rc-list">{content.map((c, n) => (
              <li key={n}>
                {c.image ? <img src={c.image} alt="" /> : <span className="rc-ph" aria-hidden="true"><Icon name="review" size={24} /></span>}
                <span className="rc-main"><strong>{c.title} · {c.kind === 'story' || c.kind === 'reel' ? KIND_LABEL[c.kind] : `post ${c.slot}`}</strong><span className="muted">{date(c.publishedAt)} · {KIND_LABEL[c.kind] ?? 'Photo'}</span><StatsRow stats={c.stats} compact />{c.permalink && <a href={c.permalink} target="_blank" rel="noreferrer" className="small">View on Instagram</a>}</span>
                <span className="rc-stat"><strong>{c.conversations} {c.conversations === 1 ? 'conversation' : 'conversations'}</strong></span>
              </li>
            ))}</ul>
          )}
          <p className="insight"><Icon name="bulb" size={22} /><span>{top ? `${top.title} started the most conversations this week (${top.n}).` : r.summary}</span>{top && <Link to="/content?tab=recurring">Plan a series</Link>}</p>
        </section>
        <div className="stack-l">
          <section className="card" aria-labelledby="ls-title">
            <h2 id="ls-title">{w('Lead sources')}</h2>
            {d.leads.bySource.length === 0 ? <p className="muted">{w('No new leads this week.')}</p> : (
              <ul className="src-list">{d.leads.bySource.map((s) => <li key={s.source}><Icon name={SOURCE[s.source]?.[1] ?? 'doc'} size={24} /><span>{SOURCE[s.source]?.[0] ?? s.source}</span><strong>{s.n} {w(s.n === 1 ? 'lead' : 'leads')}</strong></li>)}</ul>
            )}
            <p className="card-foot row-between">{d.leads.total > 0 ? <span className="pill pill-green pill-l"><Icon name="check" size={16} />{d.leads.total} new {w(d.leads.total === 1 ? 'lead' : 'leads')} added</span> : <span />}<Link to="/leads?tab=leads">{w('View leads')}</Link></p>
          </section>
          <section className="card" aria-labelledby="nw-title">
            <h2 id="nw-title">Next week</h2>
            <ul className="next-list">
              {d.leads.open > 0 && <li><Icon name="leads" size={24} /><span>Follow up with {d.leads.open} open {w(d.leads.open === 1 ? 'lead' : 'leads')}</span><Link className="btn btn-small" to="/leads?tab=leads">{w('Open leads')}</Link></li>}
              {d.nextSeries ? <li><Icon name="plan" size={24} /><span>Prepare the {date(d.nextSeries.at)} {d.nextSeries.name}</span><Link className="btn btn-small" to="/content?tab=recurring">Open series</Link></li>
                : <li><Icon name="plan" size={24} /><span>Set up a recurring series</span><Link className="btn btn-small" to="/content?tab=recurring">New series</Link></li>}
              {d.inbox.received > d.inbox.replied && <li><Icon name="inbox" size={24} /><span>{d.inbox.received - d.inbox.replied} {d.inbox.received - d.inbox.replied === 1 ? 'message is' : 'messages are'} still unanswered</span><Link className="btn btn-small" to="/drafts">Review</Link></li>}
            </ul>
          </section>
        </div>
      </div>
      <section className="card" aria-label="Summary"><p className="report-summary">{r.summary}</p>
        <p className="muted small">Typical reply time {d.inbox.medianReplyMinutes === null ? 'n/a' : d.inbox.medianReplyMinutes < 60 ? `${d.inbox.medianReplyMinutes} min` : `${Math.round(d.inbox.medianReplyMinutes / 60)} hr`} · {d.posts.scheduledAhead} scheduled ahead · {d.listingChanges} {w('listing ')}{d.listingChanges === 1 ? 'change' : 'changes'} noticed · usage {usd(d.costUsd)}</p></section>
      <section className="card delivery-row" aria-label="Report delivery"><Icon name="inbox" size={26} /><strong>Weekly report</strong><span className="muted">Mondays · 7:00 AM · in your notifications</span><Link className="btn" to="/settings#notifications">Edit delivery</Link></section>
    </>
  );
}

export function ReportsPage() {
  const q = useQuery<{ handle: string | null; reports: Report[] }>('/api/reports', ['report.updated']);
  const [params, setParams] = useSearchParams();
  const act = useAction();
  const announce = useAnnounce();
  const weekId = useId();
  const generate = () => void act.run('gen', async () => { const r = await api<Report>('/api/reports', { body: {} }); announce('Report updated.'); await q.reload(); setParams({ week: r.weekStart }); });
  const reports = q.data?.reports ?? [];
  const current = reports.find((r) => r.weekStart === params.get('week')) ?? reports[0];
  return (
    <div className="page page-xl report-page">
      <PageHeader title="Weekly report" actions={<>
        {reports.length > 0 && <><label htmlFor={weekId} className="sr-only">Week</label><select id={weekId} value={current?.weekStart} onChange={(e) => setParams({ week: e.target.value })}>{reports.map((r) => <option key={r.id} value={r.weekStart}>Week of {date(r.weekStart)}</option>)}</select></>}
        <button type="button" className="btn" disabled={!!act.busy} onClick={generate}><Icon name="refresh" size={18} />{act.busy ? 'Working…' : 'Update this week'}</button>
        {current && <button type="button" className="btn btn-primary" onClick={() => window.print()}><Icon name="download" size={18} />Export PDF</button>}
      </>}>
        {current && <p className="muted lead-line">{range(current.weekStart)}{q.data?.handle ? ` · @${q.data.handle}` : ''}</p>}
        {current ? <p className="muted small">{current.data.prior ? `Compared with ${range(shift(current.weekStart, -7)).replace(/, \d{4}$/, '')}` : 'Update the report to compare with the prior week'}</p> : <Handle handle={q.data?.handle} />}
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{() => !current
        ? <Empty title="No reports yet"><p className="muted">Your first report is written Monday morning. You can also write one for this week so far.</p><div className="row center"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={generate}>{act.busy ? 'Working…' : 'Write this week\'s report'}</button></div></Empty>
        : <ReportView r={current} />}</PageState>
    </div>
  );
}

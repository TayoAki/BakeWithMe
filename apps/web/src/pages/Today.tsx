import { Link } from 'react-router-dom';
import type { RunSummary, Today } from '../api';
import { useQuery, useSession } from '../hooks';
import { Chip, Empty, IconTile, PageHeader, PageState, fmtInstant } from '../ui';
import { runNext } from './Run';

function RunRow({ run, zone }: { run: RunSummary; zone: string }) {
  const next = runNext(run, zone);
  return (
    <li className="run-row">
      <div className="run-row-main">
        <Link to={`/runs/${run.id}`} className="run-row-title">{run.listing_title ?? 'Listing'}</Link>
        <p className="muted">{next.text}</p>
      </div>
      <div className="run-row-side">
        <Chip status={run.paused && !['completed', 'cancelled'].includes(run.status) ? 'paused' : run.status} />
        <span className="muted small">Updated {fmtInstant(run.updated_at, zone)}</span>
      </div>
    </li>
  );
}

function Group({ title, runs, zone, empty }: { title: string; runs: RunSummary[]; zone: string; empty: string }) {
  return (
    <section className="group" aria-label={title}>
      <h2 className="section-title">{title} <span className="count">{runs.length}</span></h2>
      {runs.length === 0 ? <p className="muted">{empty}</p> : <ul className="card list">{runs.map((r) => <RunRow key={r.id} run={r} zone={zone} />)}</ul>}
    </section>
  );
}

export function TodayPage() {
  const { workspace } = useSession();
  const zone = workspace.timezone;
  const q = useQuery<Today>('/api/today', ['run.updated', 'delivery.updated', 'step.updated']);
  const date = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
  return (
    <div className="page">
      <PageHeader title="Today"><p className="muted">{date}</p></PageHeader>
      <PageState q={q}>{(d) => {
        const total = d.needsYou.length + d.running.length + d.done.length;
        if (total === 0) {
          return (
            <Empty title="Nothing is in motion yet">
              <p className="muted">Add a listing, then ask Shebly to launch it. Runs that need you, runs in progress and this week's finished work all show up here.</p>
              <div className="row wrap center"><Link className="btn btn-primary" to="/listings">Add a listing</Link><Link className="btn" to="/chat">Ask Shebly</Link></div>
            </Empty>
          );
        }
        const top = d.needsYou[0];
        const next = top ? runNext(top, zone) : null;
        return (
          <>
            {top && next ? (
              <section className="hero" aria-labelledby="hero-title">
                <IconTile name={top.status === 'needs_attention' ? 'alert' : top.status === 'needs_review' ? 'review' : 'listings'} tone={top.status === 'needs_attention' ? 'red' : 'warm'} />
                <div className="hero-main">
                  <p className="eyebrow">Current priority</p>
                  <h2 id="hero-title">{top.listing_title ?? 'Listing'}</h2>
                  <p>{next.text}</p>
                </div>
                <div className="hero-side">
                  <Chip status={top.status} />
                  {next.action && <Link className="btn btn-primary" to={next.action.to}>{next.action.label}</Link>}
                </div>
              </section>
            ) : (
              <section className="hero" aria-labelledby="hero-title">
                <IconTile name="check" tone="green" />
                <div className="hero-main">
                  <p className="eyebrow">Current priority</p>
                  <h2 id="hero-title">Nothing needs you right now</h2>
                  <p>Shebly is on schedule. You will get a notification when something needs a decision.</p>
                </div>
              </section>
            )}
            <Group title="Needs you" runs={d.needsYou.slice(1)} zone={zone} empty={top ? 'Nothing else is waiting on you.' : 'Nothing is waiting on you.'} />
            <Group title="Running" runs={d.running} zone={zone} empty="No runs are drafting or scheduled." />
            <Group title="Done this week" runs={d.done} zone={zone} empty="Nothing has finished in the last 7 days." />
          </>
        );
      }}</PageState>
    </div>
  );
}

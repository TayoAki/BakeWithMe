import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ListingRow, RunSummary } from '../api';
import { useQuery, useSession } from '../hooks';
import { Chip, Empty, Icon, PageHeader, PageState, Thumb, fmtInstant, zoneLabel } from '../ui';
import { runNext } from './Run';
import { w } from '../product';

type Filter = 'all' | 'needs' | 'running' | 'done' | 'cancelled';
const FILTERS: { id: Filter; label: string; match: (r: RunSummary) => boolean }[] = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'needs', label: 'Needs you', match: (r) => ['needs_input', 'needs_review', 'needs_attention'].includes(r.status) },
  { id: 'running', label: 'Running', match: (r) => ['running', 'scheduled'].includes(r.status) },
  { id: 'done', label: 'Done', match: (r) => r.status === 'completed' },
  { id: 'cancelled', label: 'Cancelled', match: (r) => r.status === 'cancelled' },
];

export function RunsPage() {
  const { workspace } = useSession();
  const zone = workspace.timezone;
  const q = useQuery<RunSummary[]>('/api/runs', ['run.updated', 'delivery.updated', 'step.updated']);
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const [filter, setFilter] = useState<Filter>('all');
  const [text, setText] = useState('');
  const searchId = useId();
  const covers = useMemo(() => new Map((listings.data ?? []).map((l) => [l.id, l.cover ?? null])), [listings.data]);
  return (
    <div className="page">
      <PageHeader title="Runs" back={{ to: '/today', label: 'Today' }}>
        <p className="muted">{w('Every Instagram launch in this workspace, newest activity first. Times in ')}{zoneLabel(zone)}.</p>
      </PageHeader>
      <PageState q={q}>{(runs) => {
        if (runs.length === 0) {
          return (
            <Empty title="No runs yet">
              <p className="muted">{w('A run starts when you launch a listing. It drafts three posts and a story, waits for your review, then publishes them at the times you approve.')}</p>
              <div className="row wrap center"><Link className="btn btn-primary" to="/listings">{w('Choose a listing')}</Link><Link className="btn" to="/chat">Ask Shebly</Link></div>
            </Empty>
          );
        }
        const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const searched = runs.filter((r) => words.every((w) => (r.listing_title ?? 'listing').toLowerCase().includes(w)));
        const current = FILTERS.find((f) => f.id === filter)!;
        const shown = searched.filter(current.match);
        return (
          <>
            <div className="filter-bar">
              <div className="segmented segmented-scroll" role="group" aria-label="Filter runs by status">
                {FILTERS.map((f) => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label} <span className="count">{searched.filter(f.match).length}</span></button>)}
              </div>
              <div className="search-field">
                <label htmlFor={searchId} className="sr-only">{w('Search runs by listing')}</label>
                <Icon name="search" size={18} />
                <input id={searchId} type="text" inputMode="search" autoComplete="off" spellCheck={false} placeholder={w('Search by listing')} value={text} onChange={(e) => setText(e.target.value)} />
              </div>
            </div>
            <p className="sr-only" role="status">{shown.length} {shown.length === 1 ? 'run' : 'runs'} shown</p>
            {shown.length === 0 ? (
              <Empty title="No runs match">
                <p className="muted">{words.length ? `Nothing matches "${text.trim()}"${filter === 'all' ? '' : ` in ${current.label.toLowerCase()}`}.` : `No runs are in ${current.label.toLowerCase()} right now.`}</p>
                <div className="row center"><button type="button" className="btn" onClick={() => { setFilter('all'); setText(''); }}>Show all runs</button></div>
              </Empty>
            ) : (
              <ul className="card list">
                {shown.map((r) => {
                  const next = runNext(r, zone);
                  return (
                    <li key={r.id} className="run-row runs-row">
                      <Thumb src={r.cover ?? (r.listing_id ? covers.get(r.listing_id) : null)} size="m" />
                      <div className="run-row-main">
                        <Link to={`/runs/${r.id}`} className="run-row-title">{r.listing_title ?? w('Listing')}</Link>
                        <p className="muted">{next.text}</p>
                        <p className="muted small runs-meta">{r.published} of {r.total || 4} published · Updated {fmtInstant(r.updated_at, zone)}</p>
                      </div>
                      <div className="run-row-side">
                        <Chip status={r.paused && !['completed', 'cancelled'].includes(r.status) ? 'paused' : r.status} />
                        {next.action && next.action.to !== `/runs/${r.id}` && <Link className="btn btn-small" to={next.action.to}>{next.action.label}</Link>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ListingRow, type RunSummary } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, Empty, ErrorNote, Handle, Icon, PageHeader, PageState, Tabs, Thumb, fmtInstant, hourLabel } from '../ui';
import { runNext } from './Run';

interface Series { id: string; name: string; cadence: 'weekly' | 'biweekly' | 'monthly'; weekday: number; hour: number; active: boolean; leadDays: number; nextRunAt: string; lastRunId: string | null; listingId: string; listingTitle: string; cover: string | null }
interface SeriesList { zone: string; handle: string | null; series: Series[]; upcoming: { seriesId: string; name: string; postAt: string; draftAt: string }[] }
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EVERY: Record<string, string> = { weekly: 'Every', biweekly: 'Every other', monthly: 'Every fourth' };
const zoneShort = (zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '';
const day = (iso: string, zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(new Date(iso));

type Draft = { id: string | null; listingId: string; name: string; cadence: string; weekday: number; hour: number; leadDays: number; active: boolean };

function SeriesEditor({ value, data, listings, onDone }: { value: Draft; data: SeriesList; listings: ListingRow[]; onDone: (keepId?: string | null) => Promise<void> }) {
  const [v, setV] = useState(value);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { name: useId(), listing: useId(), ch: useId(), rep: useId(), day: useId(), time: useId(), prep: useId(), pub: useId() };
  useEffect(() => { setV(value); }, [value.id, value.listingId]); // eslint-disable-line react-hooks/exhaustive-deps
  const taken = new Set(data.series.map((s) => s.listingId));
  const free = listings.filter((l) => !taken.has(l.id) && l.status !== 'archived');
  const cover = data.series.find((s) => s.id === v.id)?.cover ?? listings.find((l) => l.id === v.listingId)?.cover ?? null;
  const zs = zoneShort(data.zone);
  const save = (patch: Partial<Draft> = {}, said = 'Series saved.') => void act.run('save', async () => {
    const next = { ...v, ...patch };
    await api(`/api/listings/${next.listingId}/recurring`, { method: 'PUT', body: { name: next.name, cadence: next.cadence, weekday: next.weekday, hour: next.hour, leadDays: next.leadDays, active: next.active } });
    announce(said); await onDone();
  });
  const remove = () => { if (v.id && window.confirm(`Delete the series "${v.name}"? Posts it already drafted are kept.`)) void act.run('del', async () => { await api(`/api/recurring/${v.id}`, { method: 'DELETE' }); await onDone(null); }); };
  return (
    <section className="card stack" aria-label={v.id ? `Series: ${v.name}` : 'New series'}>
      <h2>{v.name || 'New series'}</h2>
      <div className="series-banner">{cover ? <img src={cover} alt="" /> : null}<span>{v.name || 'New series'}</span></div>
      <div className="field"><label htmlFor={ids.name}>Series name</label><input id={ids.name} type="text" maxLength={80} value={v.name} placeholder="e.g. Open house reminder" onChange={(e) => setV({ ...v, name: e.target.value })} /></div>
      {!v.id && <div className="field"><label htmlFor={ids.listing}>Listing</label><select id={ids.listing} value={v.listingId} onChange={(e) => setV({ ...v, listingId: e.target.value })}><option value="">Choose a listing</option>{free.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select><p className="hint">Each series redrafts posts for one listing. A listing can have one series.</p></div>}
      <div className="field"><label htmlFor={ids.ch}>Channel</label><select id={ids.ch} disabled value="ig"><option value="ig">Instagram{data.handle ? ` · @${data.handle}` : ''}</option></select></div>
      <div className="grid-3">
        <div className="field"><label htmlFor={ids.rep}>Repeat</label><select id={ids.rep} value={v.cadence} onChange={(e) => setV({ ...v, cadence: e.target.value })}><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Every 4 weeks</option></select></div>
        <div className="field"><label htmlFor={ids.day}>Day</label><select id={ids.day} value={v.weekday} onChange={(e) => setV({ ...v, weekday: Number(e.target.value) })}>{DAYS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select></div>
        <div className="field"><label htmlFor={ids.time}>Time</label><select id={ids.time} value={v.hour} onChange={(e) => setV({ ...v, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)} {zs}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor={ids.prep}>Draft preparation</label><select id={ids.prep} value={v.leadDays} onChange={(e) => setV({ ...v, leadDays: Number(e.target.value) })}><option value={0}>On the day</option><option value={1}>1 day before</option><option value={2}>2 days before</option><option value={3}>3 days before</option><option value={5}>5 days before</option></select><p className="hint">When to create a draft for you to review and edit.</p></div>
      <div className="field"><label htmlFor={ids.pub}>Publishing</label><select id={ids.pub} disabled value="review"><option value="review">Review each post</option></select><p className="hint">You approve the drafts before anything is published.</p></div>
      <ErrorNote error={act.error} />
      <div className="row wrap series-actions">
        <button type="button" className="btn btn-primary btn-large" disabled={!!act.busy || !v.listingId || !v.name.trim()} onClick={() => save()}>{act.busy === 'save' ? 'Saving…' : 'Save series'}</button>
        {v.id && <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={() => save({ active: !v.active }, v.active ? 'Series paused.' : 'Series resumed.')}>{v.active ? 'Pause series' : 'Resume series'}</button>}
        {v.id && <button type="button" className="btn btn-danger-quiet" disabled={!!act.busy} onClick={remove}>Delete</button>}
      </div>
    </section>
  );
}

function Recurring({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const q = useQuery<SeriesList>('/api/recurring', ['listing.updated', 'run.updated']);
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const [sel, setSel] = useState<string | null>(null);
  return (
    <PageState q={q}>{(d) => {
      const current = adding ? null : d.series.find((s) => s.id === sel) ?? d.series[0] ?? null;
      const zs = zoneShort(d.zone);
      const draft: Draft | null = adding || !current ? (adding || d.series.length === 0 ? { id: null, listingId: '', name: '', cadence: 'weekly', weekday: 1, hour: 9, leadDays: 2, active: true } : null)
        : { id: current.id, listingId: current.listingId, name: current.name, cadence: current.cadence, weekday: current.weekday, hour: current.hour, leadDays: current.leadDays, active: current.active };
      return (
        <div className="split split-series">
          <div className="stack-l">
            <section className="card" aria-labelledby="series-title">
              <h2 id="series-title">Content series</h2>
              {d.series.length === 0 ? <p className="muted">No series yet. A series drafts a fresh set of posts for a listing on a schedule, and they wait for your review.</p> : (
                <ul className="series-list">
                  {d.series.map((s) => (
                    <li key={s.id}>
                      <button type="button" className={`series-row ${current?.id === s.id ? 'is-on' : ''}`} onClick={() => { setAdding(false); setSel(s.id); }}>
                        <Thumb src={s.cover} size="l" />
                        <span className="series-main"><strong>{s.name}</strong><span className="muted">{EVERY[s.cadence]} {DAYS[s.weekday - 1]} · {hourLabel(s.hour)} {zs}</span><span className="muted">{s.active ? `Next ${day(s.nextRunAt, d.zone)}` : s.listingTitle}</span></span>
                        <span className={`pill ${s.active ? 'pill-green' : ''}`}>{s.active ? 'Active' : 'Paused'}</span><Icon name="right" size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card" aria-labelledby="up-title">
              <h2 id="up-title">Upcoming drafts</h2>
              {d.upcoming.length === 0 ? <p className="muted">Nothing is planned. Save an active series to see its next drafts here.</p> : (
                <ul className="up-list">{d.upcoming.map((u, n) => <li key={n}><Icon name="doc" size={26} /><span><strong>{day(u.postAt, d.zone)} · {u.name}</strong><span className="muted">Draft on {day(u.draftAt, d.zone)}</span></span></li>)}</ul>
              )}
            </section>
          </div>
          {draft ? <SeriesEditor value={draft} data={d} listings={listings.data ?? []} onDone={async (keep) => { setAdding(false); if (keep === null) setSel(null); await q.reload(); }} /> : null}
        </div>
      );
    }}</PageState>
  );
}

function Posts() {
  const { workspace } = useSession();
  const zone = workspace.timezone;
  const q = useQuery<RunSummary[]>('/api/runs', ['run.updated', 'delivery.updated']);
  return (
    <PageState q={q}>{(runs) => runs.length === 0 ? (
      <Empty title="No posts yet"><p className="muted">Launch a listing and Shebly drafts three posts for you to review.</p><div className="row center"><Link className="btn btn-primary" to="/listings">Choose a listing</Link></div></Empty>
    ) : (
      <ul className="card list">
        {runs.filter((r) => r.status !== 'cancelled').map((r) => {
          const next = runNext(r, zone);
          return (
            <li key={r.id} className="run-row runs-row">
              <Thumb src={r.cover} size="m" />
              <div className="run-row-main"><Link to={`/runs/${r.id}`} className="run-row-title">{r.listing_title ?? 'Listing'}</Link><p className="muted">{next.text}</p><p className="muted small">{r.published} of 3 published · Updated {fmtInstant(r.updated_at, zone)}</p></div>
              <div className="run-row-side"><Chip status={r.paused && !['completed', 'cancelled'].includes(r.status) ? 'paused' : r.status} />{r.status === 'needs_review' && <Link className="btn btn-small" to={`/runs/${r.id}/review`}>Review</Link>}</div>
            </li>
          );
        })}
      </ul>
    )}</PageState>
  );
}

export function ContentPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') === 'recurring' ? 'recurring' : 'posts';
  const [adding, setAdding] = useState(false);
  const handle = useQuery<SeriesList>('/api/recurring').data?.handle;
  return (
    <div className="page page-xl">
      <PageHeader title={tab === 'recurring' ? 'Recurring content' : 'Content'} actions={tab === 'recurring' ? <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />New series</button> : <Link className="btn" to="/runs">All runs</Link>}>
        <p className="muted lead-line">{tab === 'recurring' ? 'Plan the series your audience sees regularly.' : 'Every post Shebly has drafted, scheduled or published.'}</p>
        <Handle handle={handle} />
      </PageHeader>
      <Tabs label="Content sections" value={tab} onChange={(t) => { if ((t as string) === 'calendar') navigate('/profile?view=calendar'); else setParams(t === 'recurring' ? { tab: 'recurring' } : {}); }}
        tabs={[{ id: 'posts', label: 'Posts' }, { id: 'calendar' as 'posts', label: 'Calendar' }, { id: 'recurring', label: 'Recurring' }]} />
      {tab === 'recurring' ? <Recurring adding={adding} setAdding={setAdding} /> : <Posts />}
    </div>
  );
}

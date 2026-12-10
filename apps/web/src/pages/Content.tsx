import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ListingRow, type Profile, type RunSummary } from '../api';
import { Calendar } from './Profile';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, Empty, ErrorNote, Handle, Icon, PageHeader, PageState, Tabs, Thumb, fmtInstant, fmtLocal, hourLabel } from '../ui';
import { fmtN, KIND_LABEL, StatsRow, type PostStats, type StatTotals } from '../Stats';
import { runNext } from './Run';
import { Templates } from './Templates';
import { w } from '../product';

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
      {!v.id && <div className="field"><label htmlFor={ids.listing}>{w('Listing')}</label><select id={ids.listing} value={v.listingId} onChange={(e) => setV({ ...v, listingId: e.target.value })}><option value="">{w('Choose a listing')}</option>{free.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select><p className="hint">{w('Each series redrafts posts for one listing. A listing can have one series.')}</p></div>}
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
              {d.series.length === 0 ? <p className="muted">{w('No series yet. A series drafts a fresh set of posts for a listing on a schedule, and they wait for your review.')}</p> : (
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
      <Empty title="No posts yet"><p className="muted">{w('Launch a listing and Shebly drafts three posts and a story for you to review.')}</p><div className="row center"><Link className="btn btn-primary" to="/listings">{w('Choose a listing')}</Link></div></Empty>
    ) : (
      <ul className="card list">
        {runs.filter((r) => r.status !== 'cancelled').map((r) => {
          const next = runNext(r, zone);
          return (
            <li key={r.id} className="run-row runs-row">
              <Thumb src={r.cover} size="m" />
              <div className="run-row-main"><Link to={`/runs/${r.id}`} className="run-row-title">{r.listing_title ?? w('Listing')}</Link><p className="muted">{next.text}</p><p className="muted small">{r.published} of {r.total || 4} published · Updated {fmtInstant(r.updated_at, zone)}</p></div>
              <div className="run-row-side"><Chip status={r.paused && !['completed', 'cancelled'].includes(r.status) ? 'paused' : r.status} />{r.status === 'needs_review' && <Link className="btn btn-small" to={`/runs/${r.id}/review`}>Review</Link>}</div>
            </li>
          );
        })}
      </ul>
    )}</PageState>
  );
}

interface Published {
  posts: { id: string; runId: string; permalink: string | null; publishedAt: string; publishedLocal: string; stats: PostStats | null; statsAt: string | null; kind: string; caption: string; listingTitle: string; media: string | null }[];
  last7: StatTotals; last30: StatTotals; connection: { handle: string; canInsights: boolean } | null;
}
function Performance() {
  const q = useQuery<Published>('/api/content/published', ['stats.updated', 'delivery.updated']);
  const act = useAction();
  const announce = useAnnounce();
  const [span, setSpan] = useState<'last7' | 'last30'>('last30');
  const refresh = () => void act.run('refresh', async () => { const r = await api<{ updated: number }>('/api/stats/refresh', { body: {} }); announce(r.updated ? `Updated ${r.updated} ${r.updated === 1 ? 'post' : 'posts'}.` : 'Numbers are already up to date.'); await q.reload(); });
  return (
    <PageState q={q}>{(d) => d.posts.length === 0 ? (
      <Empty title="Nothing is published yet"><p className="muted">Once a post goes live, its views, reach, likes, comments, saves and shares appear here within the hour.</p><div className="row center"><Link className="btn btn-primary" to="/listings">{w('Choose a listing')}</Link></div></Empty>
    ) : (() => {
      const t = d[span], full = !(t.partial && !t.reach);
      return (
        <div className="stack-l">
          <div className="row-between wrap">
            <div className="segmented" role="group" aria-label="Period">
              <button type="button" aria-pressed={span === 'last7'} onClick={() => setSpan('last7')}>Last 7 days</button>
              <button type="button" aria-pressed={span === 'last30'} onClick={() => setSpan('last30')}>Last 30 days</button>
            </div>
            <button type="button" className="btn" disabled={!!act.busy} onClick={refresh}><Icon name="refresh" size={18} />{act.busy ? 'Reading Instagram…' : 'Refresh numbers'}</button>
          </div>
          <ErrorNote error={act.error} />
          {d.connection && !d.connection.canInsights && <p className="note note-amber"><span>This connection can read likes and comments only. Reach, views, saves and shares need the insights permission.</span><Link className="btn btn-small" to="/settings#instagram">Reconnect Instagram</Link></p>}
          <dl className="card eng-grid eng-grid-card" aria-label={`Totals for the ${span === 'last7' ? 'last 7' : 'last 30'} days`}>
            <div><dt>Posts measured</dt><dd>{t.measured}</dd></div>
            {full && <div><dt>Accounts reached</dt><dd>{fmtN(t.reach)}</dd></div>}
            {full && <div><dt>Views</dt><dd>{fmtN(t.views)}</dd></div>}
            <div><dt>Likes</dt><dd>{fmtN(t.likes)}</dd></div>
            <div><dt>Comments</dt><dd>{fmtN(t.comments)}</dd></div>
            {full && <div><dt>Saves</dt><dd>{fmtN(t.saves)}</dd></div>}
            {full && <div><dt>Shares</dt><dd>{fmtN(t.shares)}</dd></div>}
          </dl>
          <ul className="card list perf-list">
            {d.posts.map((p) => (
              <li key={p.id} className="perf-row">
                <span className={`perf-thumb ${p.kind === 'story' || p.kind === 'reel' ? 'is-tall' : ''}`}>{p.media ? (p.kind === 'reel' ? <video src={p.media} muted playsInline preload="metadata" /> : <img src={p.media} alt="" loading="lazy" />) : <Icon name="review" size={22} />}</span>
                <div className="perf-main">
                  <p><Link to={`/runs/${p.runId}`} className="run-row-title">{p.listingTitle}</Link> <span className="pill">{KIND_LABEL[p.kind] ?? 'Post'}</span></p>
                  <p className="muted small">Published {fmtLocal(p.publishedLocal)}{p.permalink && <> · <a href={p.permalink} target="_blank" rel="noreferrer">View on Instagram<span className="sr-only"> (opens in a new tab)</span></a></>}</p>
                  {p.stats ? <StatsRow stats={p.stats} /> : <p className="muted small">{p.kind === 'story' && Date.now() - new Date(p.publishedAt).getTime() > 86400_000 ? 'Instagram keeps story numbers for 24 hours; none were captured for this one.' : 'Numbers appear within the hour.'}</p>}
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small">{w('Numbers come from Instagram and can lag by an hour or more. New posts are read hourly for two days, then daily for 30 days. Posts made outside RealtorOS are not included.')}</p>
        </div>
      );
    })()}</PageState>
  );
}

/** Upload your own photos or a video for a listing. Photos open on the design canvas; a video becomes a Reel. */
function MyMedia() {
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const navigate = useNavigate();
  const act = useAction();
  const announce = useAnnounce();
  const [listingId, setListingId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [rights, setRights] = useState(false);
  const ids = { listing: useId(), files: useId() };
  const ready = (listings.data ?? []).filter((l) => l.status === 'verified');
  const chosen = listingId || ready[0]?.id || '';
  const video = files.find((f) => f.type.startsWith('video/') || /\.(mp4|mov)$/i.test(f.name));
  const problem = video && files.length > 1 ? 'Upload a video on its own. Photos can go together as a carousel.' : files.length > 10 ? 'A carousel can have at most 10 photos.' : files.some((f) => f.size > 80 * 1024 * 1024) ? 'A file is larger than 80 MB.' : null;
  const upload = () => void act.run('up', async () => {
    const fd = new FormData();
    fd.append('rightsConfirmed', String(rights));
    files.forEach((f) => fd.append('media', f, f.name));
    const r = await api<{ runId: string; postId: string; kind: string }>(`/api/listings/${chosen}/media`, { method: 'POST', form: fd });
    announce(r.kind === 'reel' ? 'Your video was added as a Reel.' : 'Your post is ready to design and schedule.');
    navigate(`/runs/${r.runId}/review?post=${r.postId}`);
  });
  return (
    <PageState q={listings}>{() => ready.length === 0 ? (
      <Empty title={w('Confirm a listing first')}><p className="muted">{w('Your own photos and videos are posted for a listing whose facts you have confirmed, so captions can be checked against them.')}</p><div className="row center"><Link className="btn btn-primary" to="/listings">{w('Open listings')}</Link></div></Empty>
    ) : (
      <div className="split split-media">
        <section className="card stack" aria-labelledby="mm-title">
          <h2 id="mm-title">Post your own photos or video</h2>
          <p className="muted">{w('Shot something yourself? Upload it for a listing. Photos become a post you can design on the canvas, with a caption drafted from the listing. A video becomes a Reel.')}</p>
          <div className="field"><label htmlFor={ids.listing}>{w('Listing')}</label><select id={ids.listing} value={chosen} onChange={(e) => setListingId(e.target.value)}>{ready.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select></div>
          <div className="field"><label htmlFor={ids.files}>Photos or a video</label>
            <input id={ids.files} type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.mov" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); act.setError(null); }} />
            <p className="hint">Up to 10 photos (JPEG, PNG or WebP), or one MP4 or MOV video up to 80 MB.</p></div>
          {files.length > 0 && !problem && <p className="note"><span>{video ? 'This will be added as a Reel.' : files.length > 1 ? `These ${files.length} photos will be one carousel, in this order.` : 'This will be one photo post.'}</span></p>}
          {problem && <p className="note note-red" role="alert">{problem}</p>}
          {files.length > 0 && <label className="check"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /><span>I have the right to post {files.length > 1 ? 'these' : 'this'}, including any people or music in {files.length > 1 ? 'them' : 'it'}.</span></label>}
          <ErrorNote error={act.error} />
          <div className="row"><button type="button" className="btn btn-primary btn-large" disabled={!files.length || !rights || !!problem || !chosen || !!act.busy} onClick={upload}>{act.busy ? 'Uploading…' : 'Upload and review'}</button></div>
        </section>
        <section className="card stack" aria-labelledby="mm-how">
          <h2 id="mm-how">What happens next</h2>
          <ol className="plain-steps">
            <li><strong>It opens in Review.</strong> {w('Your upload sits beside any posts already drafted for that listing.')}</li>
            <li><strong>Edit the design.</strong> Add a headline, your name or a tag on the canvas, or leave the photo as it is.</li>
            <li><strong>Check the caption and pick a time.</strong> Nothing publishes until you approve it.</li>
          </ol>
          <p className="muted small">{w('Photos you upload are also added to the listing\'s photo library.')}</p>
        </section>
      </div>
    )}</PageState>
  );
}

/** The month view of what has gone out and what is planned, in place under Content. */
function CalendarTab() {
  const q = useQuery<Profile>('/api/profile', ['delivery.updated', 'run.updated']);
  return <PageState q={q}>{(p) => (
    <div className="stack-l">
      {p.account && !p.synced && <p className="muted small">{w('The account could not be read just now, so this shows only posts published from RealtorOS.')}</p>}
      <Calendar tiles={p.tiles} zone={p.timezone} showings={p.showings} />
    </div>
  )}</PageState>;
}

export function ContentPage() {
  const [params, setParams] = useSearchParams();
  const tab = (['recurring', 'performance', 'calendar', 'media', 'templates'] as const).find((t) => t === params.get('tab')) ?? 'posts';
  const [adding, setAdding] = useState(false);
  const handle = useQuery<SeriesList>('/api/recurring').data?.handle;
  return (
    <div className="page page-xl">
      <PageHeader title={tab === 'recurring' ? 'Recurring content' : tab === 'performance' ? 'Performance' : tab === 'calendar' ? 'Calendar' : tab === 'media' ? 'My media' : tab === 'templates' ? 'Templates' : 'Content'} actions={tab === 'recurring' ? <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />New series</button> : <><Link className="btn btn-primary" to="/create"><Icon name="sparkle" size={18} />Create</Link><Link className="btn" to="/runs">All runs</Link></>}>
        <p className="muted lead-line">{tab === 'recurring' ? 'Plan the series your audience sees regularly.' : tab === 'performance' ? 'How your published posts, stories and Reels are doing on Instagram.' : tab === 'calendar' ? 'What has gone out and what is planned, by day.' : tab === 'media' ? 'Your own photos and videos, designed and scheduled like any other post.' : 'Every post Shebly has drafted, scheduled or published.'}</p>
        <Handle handle={handle} />
      </PageHeader>
      <Tabs label="Content sections" value={tab} onChange={(t) => setParams(t === 'posts' ? {} : { tab: t })}
        tabs={[{ id: 'posts', label: 'Posts' }, { id: 'templates', label: 'Templates' }, { id: 'media', label: 'My media' }, { id: 'performance', label: 'Performance' }, { id: 'calendar', label: 'Calendar' }, { id: 'recurring', label: 'Recurring' }]} />
      {tab === 'recurring' ? <Recurring adding={adding} setAdding={setAdding} /> : tab === 'performance' ? <Performance /> : tab === 'calendar' ? <CalendarTab /> : tab === 'media' ? <MyMedia /> : tab === 'templates' ? <Templates /> : <Posts />}
    </div>
  );
}

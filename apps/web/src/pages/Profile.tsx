import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { CalShowing, Profile, ProfileTile } from '../api';
import { useAnnounce, useQuery } from '../hooks';
import { Empty, Icon, PageHeader, PageState, fmtLocal, nowLocalIn, zoneLabel } from '../ui';
import { KIND_LABEL, StatsRow } from '../Stats';
import { w } from '../product';

function Tile({ tile }: { tile: ProfileTile }) {
  const planned = tile.state === 'planned';
  const when = fmtLocal(tile.atLocal, { weekday: false });
  const inner = (
    <>
      {tile.image ? <img src={tile.image} alt="" loading="lazy" /> : tile.video ? <video src={tile.video} muted playsInline preload="metadata" /> : <span className="tile-text">{tile.caption.slice(0, 90)}</span>}
      {tile.kind !== 'photo' && KIND_LABEL[tile.kind] && <span className="tile-kind">{KIND_LABEL[tile.kind]}</span>}
      {!planned && tile.stats && <span className="tile-stats"><StatsRow stats={tile.stats} compact only={tile.kind === 'story' ? ['views', 'replies'] : tile.kind === 'reel' ? ['views', 'likes'] : ['likes', 'comments']} /></span>}
      {planned && <span className="tile-planned"><span className="tile-planned-label">Planned</span>{when}</span>}
    </>
  );
  const label = `${planned ? 'Planned for' : 'Published'} ${when}. ${tile.caption.slice(0, 80)}`;
  if (!planned && tile.permalink) return <a className="tile" href={tile.permalink} target="_blank" rel="noreferrer" aria-label={`${label} Opens the live post in a new tab.`}>{inner}</a>;
  if (tile.runId) return <Link className={`tile ${planned ? 'is-planned' : ''}`} to={`/runs/${tile.runId}`} aria-label={`${label} Opens the run.`}>{inner}</Link>;
  return <div className="tile" aria-label={label}>{inner}</div>;
}

// ---------- calendar ----------
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const p2 = (n: number) => String(n).padStart(2, '0');
const monthName = (y: number, m: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m, 1)));
const dayName = (key: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${key}T00:00:00Z`));
/** "9:00 AM" from a wall-clock string, without passing through the browser's zone. */
const timeOf = (local: string) => { const m = local.match(/T(\d{2}):(\d{2})/); if (!m) return ''; const h = +m[1]; return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };

function CalPost({ tile }: { tile: ProfileTile }) {
  const planned = tile.state === 'planned';
  const time = timeOf(tile.atLocal);
  const label = `${planned ? 'Planned for' : 'Published at'} ${time}. ${tile.caption.slice(0, 80)}`;
  const inner = (
    <>
      {tile.image ? <img src={tile.image} alt="" loading="lazy" /> : <span className="cal-noimg" aria-hidden="true"><Icon name="review" size={16} /></span>}
      {planned && <span className="cal-time" aria-hidden="true">{time}</span>}
    </>
  );
  const cls = `cal-post ${planned ? 'is-planned' : ''}`;
  if (tile.runId) return <Link className={cls} to={`/runs/${tile.runId}`} aria-label={`${label} Opens the run.`} title={`${planned ? 'Planned' : 'Published'} ${time}`}>{inner}</Link>;
  if (tile.permalink) return <a className={cls} href={tile.permalink} target="_blank" rel="noreferrer" aria-label={`${label} Opens the live post in a new tab.`} title={`Published ${time}`}>{inner}</a>;
  return <span className={cls} title={`${planned ? 'Planned' : 'Published'} ${time}`}>{inner}</span>;
}

export function Calendar({ tiles, zone, showings = [] }: { tiles: ProfileTile[]; zone: string; showings?: CalShowing[] }) {
  const announce = useAnnounce();
  const today = nowLocalIn(zone).slice(0, 10);
  const [ym, setYm] = useState(() => ({ y: +today.slice(0, 4), m: +today.slice(5, 7) - 1 }));
  const go = (y: number, m: number) => { const d = new Date(Date.UTC(y, m, 1)); const next = { y: d.getUTCFullYear(), m: d.getUTCMonth() }; setYm(next); announce(`Showing ${monthName(next.y, next.m)}.`); };
  const name = monthName(ym.y, ym.m);
  const days = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(ym.y, ym.m, 1)).getUTCDay() + 6) % 7; // Monday first
  const prefix = `${ym.y}-${p2(ym.m + 1)}`;
  const byDay = new Map<string, ProfileTile[]>();
  for (const t of tiles) {
    const key = t.atLocal.slice(0, 10);
    if (!key.startsWith(prefix)) continue;
    byDay.set(key, [...(byDay.get(key) ?? []), t]);
  }
  byDay.forEach((list) => list.sort((a, b) => a.atLocal.localeCompare(b.atLocal)));
  const showsByDay = new Map<string, CalShowing[]>();
  for (const s of showings) { const key = s.atLocal.slice(0, 10); if (key.startsWith(prefix)) showsByDay.set(key, [...(showsByDay.get(key) ?? []), s]); }
  const showCount = [...showsByDay.values()].reduce((n, l) => n + l.length, 0);
  const showText = (s: CalShowing) => `Showing at ${s.address} with ${s.contact}, ${timeOf(s.atLocal)} for ${s.minutes} minutes${s.status === 'requested' ? ' (held, not yet confirmed)' : ''}. ${s.travel} minutes of travel kept clear before and after.`;
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const agenda = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
  const count = agenda.reduce((n, [, l]) => n + l.length, 0);
  const isThisMonth = today.startsWith(prefix);
  return (
    <section className="card cal" aria-labelledby="cal-title">
      <div className="cal-head">
        <div>
          <h2 id="cal-title" className="cal-title">{name}</h2>
          <p className="muted small">{count === 0 ? 'No posts this month' : `${count} ${count === 1 ? 'post' : 'posts'} this month`}{showCount > 0 ? ` · ${showCount} ${showCount === 1 ? 'showing' : 'showings'}` : ''} · Times in {zoneLabel(zone)}</p>
        </div>
        <div className="row">
          <button type="button" className="btn btn-small" disabled={isThisMonth} onClick={() => go(+today.slice(0, 4), +today.slice(5, 7) - 1)}>Today</button>
          <button type="button" className="icon-btn cal-nav" aria-label="Previous month" title="Previous month" onClick={() => go(ym.y, ym.m - 1)}><Icon name="left" size={18} /></button>
          <button type="button" className="icon-btn cal-nav" aria-label="Next month" title="Next month" onClick={() => go(ym.y, ym.m + 1)}><Icon name="right" size={18} /></button>
        </div>
      </div>
      <div className="cal-grid" key={prefix}>
        {WEEKDAYS.map((d) => <div key={d} className="cal-dow" aria-hidden="true">{d.slice(0, 3)}</div>)}
        {cells.map((d, i) => {
          if (d === null) return <div key={`b${i}`} className="cal-cell is-blank" aria-hidden="true" />;
          const key = `${prefix}-${p2(d)}`;
          const list = byDay.get(key) ?? [];
          const isToday = key === today;
          return (
            <div key={key} className={`cal-cell ${isToday ? 'is-today' : ''} ${key < today ? 'is-past' : ''}`}>
              <span className="cal-num" aria-hidden="true">{d}</span>
              {list.length > 0 && (
                <div className="cal-posts" role="group" aria-label={`${dayName(key)}${isToday ? ', today' : ''}, ${list.length} ${list.length === 1 ? 'post' : 'posts'}`}>
                  {list.slice(0, 4).map((t) => <CalPost key={t.id} tile={t} />)}
                  {list.length > 4 && <span className="cal-extra">+{list.length - 4}</span>}
                </div>
              )}
              {(showsByDay.get(key) ?? []).slice(0, 3).map((s) => <Link key={s.id} to="/clients/showings" className={`cal-show${s.status === 'requested' ? ' is-held' : ''}`} title={showText(s)} aria-label={showText(s)}><Icon name="home" size={12} />{timeOf(s.atLocal)}</Link>)}
            </div>
          );
        })}
      </div>
      <ul className="cal-legend" aria-hidden="true">
        <li><span className="cal-key" />Published</li>
        <li><span className="cal-key is-planned" />Planned, with its time</li>
        <li><span className="cal-key is-today" />Today</li>
        {showCount > 0 && <li><span className="cal-key is-show" />Showing</li>}
      </ul>
      {showCount > 0 && (
        <div className="cal-shows">
          <h3>Showings in {name}</h3>
          <ul>{[...showsByDay.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([key, list]) => list.map((s) => (
            <li key={s.id}><span className="cal-shows-when">{dayName(key)}, {timeOf(s.atLocal)}</span><Link to="/clients/showings">{s.address}</Link><span className="muted small">with {s.contact} · {s.minutes} min, plus {s.travel} min travel each side{s.status === 'requested' ? ' · held, not yet confirmed' : ''}{s.source === 'instagram' ? ' · booked from Instagram' : ''}</span></li>)))}</ul>
        </div>
      )}
      <div className="cal-agenda">
        <h3>Posts in {name}, by day</h3>
        {agenda.length === 0 ? <p className="muted">No posts are published or planned in {name}.</p> : (
          <ul>
            {agenda.map(([key, list]) => (
              <li key={key}>
                <span className="cal-agenda-day">{dayName(key)}{key === today ? ' (today)' : ''}</span>
                <ul>
                  {list.map((t) => {
                    const text = `${t.state === 'planned' ? 'Planned for' : 'Published at'} ${timeOf(t.atLocal)}${t.kind === 'carousel' ? ', carousel' : ''}: ${t.caption.slice(0, 70) || 'No caption'}`;
                    return (
                      <li key={t.id}>
                        {t.runId ? <Link to={`/runs/${t.runId}`}>{text}</Link> : t.permalink ? <a href={t.permalink} target="_blank" rel="noreferrer">{text}<span className="sr-only"> (opens in a new tab)</span></a> : text}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function ProfilePage() {
  const q = useQuery<Profile>('/api/profile', ['delivery.updated']);
  const [view, setView] = useState<'published' | 'upcoming'>('upcoming');
  const [params, setParams] = useSearchParams();
  const layout: 'grid' | 'calendar' = params.get('view') === 'calendar' ? 'calendar' : 'grid';
  const setLayout = (l: 'grid' | 'calendar') => setParams((p) => { const n = new URLSearchParams(p); if (l === 'calendar') n.set('view', 'calendar'); else n.delete('view'); return n; }, { replace: true });
  return (
    <div className="page">
      <PageHeader title="Profile" />
      <PageState q={q}>{(p) => {
        // A story leaves the profile after a day, so it is counted and shown on the calendar but not in the grid.
        const published = p.tiles.filter((t) => t.state === 'published');
        const planned = p.tiles.filter((t) => t.state === 'planned');
        const tiles = view === 'published' ? published : p.tiles;
        return (
          <>
            <section className="profile-head">
              <span className="ig-avatar ig-avatar-lg" aria-hidden="true">{(p.account?.handle ?? '?').slice(0, 1).toUpperCase()}</span>
              <div>
                {p.account
                  ? <p className="profile-handle">@{p.account.handle}{p.account.provider === 'sandbox' && <span className="chip chip-neutral"><span className="chip-dot" aria-hidden="true" />Simulated account</span>}</p>
                  : <p className="profile-handle">No account connected</p>}
                <p className="muted">{published.length} published · {planned.length} upcoming · Times in {zoneLabel(p.timezone)}</p>
                {!p.account && <p><Link to="/settings#instagram">Connect Instagram in Settings</Link></p>}
                {p.account && !p.synced && <p className="muted">{w('The account could not be read just now, so this shows only posts published from RealtorOS.')}</p>}
              </div>
            </section>
            <div className="profile-bar">
              <div className="row wrap">
                <div className="segmented" role="group" aria-label="View as">
                  <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>Grid</button>
                  <button type="button" aria-pressed={layout === 'calendar'} onClick={() => setLayout('calendar')}>Calendar</button>
                </div>
                <div className="segmented" role="group" aria-label="Which posts to show">
                  <button type="button" aria-pressed={view === 'published'} onClick={() => setView('published')}>Published</button>
                  <button type="button" aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')}>With upcoming</button>
                </div>
              </div>
              <p className="muted small">View only. To change a post, open its run and edit it in Review.</p>
            </div>
            {layout === 'calendar' ? <Calendar tiles={tiles} zone={p.timezone} showings={p.showings} /> : tiles.length === 0 ? (
              <Empty title={view === 'published' ? 'Nothing is published yet' : 'No posts yet'}>
                <p className="muted">{view === 'published' && planned.length ? 'Switch to "With upcoming" to see what is scheduled.' : 'Approved posts appear here at their place in the grid, then turn into live posts when they publish.'}</p>
                <div className="row center"><Link className="btn" to="/chat"><Icon name="chat" size={16} />{w('Ask Shebly to launch a listing')}</Link></div>
              </Empty>
            ) : (
              <ul className="tiles">{tiles.filter((t) => t.kind !== 'story' || t.state === 'planned').map((t) => <li key={t.id}><Tile tile={t} /></li>)}</ul>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

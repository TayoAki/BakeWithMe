import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Profile, ProfileTile } from '../api';
import { useQuery } from '../hooks';
import { Empty, Icon, PageHeader, PageState, fmtLocal, zoneLabel } from '../ui';

function Tile({ tile }: { tile: ProfileTile }) {
  const planned = tile.state === 'planned';
  const when = fmtLocal(tile.atLocal, { weekday: false });
  const inner = (
    <>
      {tile.image ? <img src={tile.image} alt="" loading="lazy" /> : <span className="tile-text">{tile.caption.slice(0, 90)}</span>}
      {tile.kind === 'carousel' && <span className="tile-kind">Carousel</span>}
      {planned && <span className="tile-planned"><span className="tile-planned-label">Planned</span>{when}</span>}
    </>
  );
  const label = `${planned ? 'Planned for' : 'Published'} ${when}. ${tile.caption.slice(0, 80)}`;
  if (!planned && tile.permalink) return <a className="tile" href={tile.permalink} target="_blank" rel="noreferrer" aria-label={`${label} Opens the live post in a new tab.`}>{inner}</a>;
  if (tile.runId) return <Link className={`tile ${planned ? 'is-planned' : ''}`} to={`/runs/${tile.runId}`} aria-label={`${label} Opens the run.`}>{inner}</Link>;
  return <div className="tile" aria-label={label}>{inner}</div>;
}

export function ProfilePage() {
  const q = useQuery<Profile>('/api/profile', ['delivery.updated']);
  const [view, setView] = useState<'published' | 'upcoming'>('upcoming');
  return (
    <div className="page">
      <PageHeader title="Profile" />
      <PageState q={q}>{(p) => {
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
                {p.account && !p.synced && <p className="muted">The account could not be read just now, so this shows only posts published from RealtorOS.</p>}
              </div>
            </section>
            <div className="profile-bar">
              <div className="segmented" role="group" aria-label="Which posts to show">
                <button type="button" aria-pressed={view === 'published'} onClick={() => setView('published')}>Published</button>
                <button type="button" aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')}>With upcoming</button>
              </div>
              <p className="muted small">View only. To change a post, open its run and edit it in Review.</p>
            </div>
            {tiles.length === 0 ? (
              <Empty title={view === 'published' ? 'Nothing is published yet' : 'No posts yet'}>
                <p className="muted">{view === 'published' && planned.length ? 'Switch to "With upcoming" to see what is scheduled.' : 'Approved posts appear here at their place in the grid, then turn into live posts when they publish.'}</p>
                <div className="row center"><Link className="btn" to="/chat"><Icon name="chat" size={16} />Ask Shebly to launch a listing</Link></div>
              </Empty>
            ) : (
              <ul className="tiles">{tiles.map((t) => <li key={t.id}><Tile tile={t} /></li>)}</ul>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

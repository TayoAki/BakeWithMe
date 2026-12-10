import { w } from '../product';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type Listing, type ListingRow, type Post, type RunDetail } from '../api';
import { useAction, useQuery } from '../hooks';
import { PostPreview } from '../PostPreview';
import { Chip, ErrorNote, Thumb, fmtLocal, money } from '../ui';

type Tab = 'content' | 'schedule' | 'media' | 'details';
const svg = (children: ReactNode) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'content', label: 'Content', icon: svg(<><path d="M12 3.5 3.5 8l8.5 4.5L20.5 8z" /><path d="m3.5 12 8.5 4.5 8.5-4.5" /><path d="m3.5 16 8.5 4.5 8.5-4.5" /></>) },
  { id: 'schedule', label: 'Schedule', icon: svg(<><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>) },
  { id: 'media', label: 'Media', icon: svg(<><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m5 17.5 4.5-4 3 2.5 3-3 4 4" /></>) },
  { id: 'details', label: 'Details', icon: svg(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>) },
];
const sparkle = svg(<><path d="M10 4.5 11.6 9 16 10.5 11.6 12 10 16.5 8.4 12 4 10.5 8.4 9z" /><path d="M18 4v4M16 6h4M18.5 15.5v3M17 17h3" /></>);

function postState(p: Post): { label: string; tone?: 'amber' | 'red' | 'green' | 'neutral' } {
  const d = p.delivery;
  if (!d || d.status === 'cancelled') return { label: 'Draft' };
  if (d.status === 'confirmed') return { label: 'Published', tone: 'green' };
  if (d.status === 'needs_attention') return { label: 'Needs attention', tone: 'red' };
  if (d.status === 'scheduled') return { label: d.hold ? 'On hold' : `Scheduled · ${fmtLocal(d.dueLocal)}`, tone: d.hold ? 'amber' : undefined };
  return { label: 'Publishing now', tone: 'amber' };
}

function PostCard({ post, runId, onView }: { post: Post; runId: string; onView: () => void }) {
  const s = postState(post);
  const d = post.delivery;
  const kind = post.kind === 'carousel' ? 'Instagram carousel' : 'Instagram photo';
  return (
    <li className="social-post">
      <button type="button" className="social-post-media" onClick={onView} aria-label={`View ${kind}, post ${post.slot}`}>
        {post.images[0] ? <img src={post.images[0]} alt="" loading="lazy" /> : <span className="sk sk-block" />}
        {post.kind === 'carousel' && post.images.length > 1 && <span className="social-post-badge">{post.images.length} slides</span>}
      </button>
      <div className="social-post-foot">
        <div className="social-post-text">
          <p className="social-post-title">{kind}</p>
          <p className={`small ${s.tone === 'red' ? 'text-red' : s.tone === 'green' ? 'text-green' : 'muted'}`}>{s.label}</p>
        </div>
        {d?.status === 'confirmed' && d.permalink
          ? <a className="btn btn-small" href={d.permalink} target="_blank" rel="noreferrer">View post<span className="sr-only"> (opens in a new tab)</span></a>
          : d?.status === 'needs_attention'
            ? <Link className="btn btn-small" to={`/runs/${runId}`}>Fix it</Link>
            : (!d || d.status === 'cancelled')
              ? <Link className="btn btn-small" to={`/runs/${runId}/review`}>{TABS[1].icon}Schedule post</Link>
              : <Link className="btn btn-small" to={`/runs/${runId}/review`}>Change</Link>}
      </div>
    </li>
  );
}

export function ListingCard({ l, defaultOpen }: { l: ListingRow; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const [tab, setTab] = useState<Tab>('content');
  const panelId = useId();
  const detail = useQuery<Listing>(open ? `/api/listings/${l.id}` : null, ['listing.updated', 'run.updated']);
  const active = detail.data?.runs?.find((r) => r.status !== 'cancelled');
  const run = useQuery<RunDetail>(open && active ? `/api/runs/${active.id}` : null, ['run.updated', 'post.updated', 'delivery.updated', 'step.updated', 'campaign.drafted']);
  const act = useAction();
  const [viewing, setViewing] = useState<number | null>(null);
  const posts = run.data?.posts ?? [];
  const viewed = viewing !== null ? posts.find((p) => p.slot === viewing) : undefined;
  const facts = [[l.facts.city, l.facts.state].filter(Boolean).join(', '), money(l.facts.price), l.facts.beds && `${l.facts.beds} bed`, l.facts.baths && `${l.facts.baths} bath`, `${l.photos} ${l.photos === 1 ? 'photo' : 'photos'}`].filter(Boolean).join(' · ');
  const pick = (t: Tab) => { setTab(t); setOpen(true); };
  const generate = () => void act.run('generate', async () => { await api('/api/runs', { body: { listingId: l.id } }); await detail.reload(); });
  const drafting = !!active && posts.length === 0 && ['running', 'needs_input'].includes(active.status);
  const scheduled = posts.filter((p) => p.delivery && p.delivery.status !== 'cancelled');
  const photos = detail.data?.photos ?? [];
  const missingAlt = photos.filter((p) => !p.altText).length;
  const f = detail.data?.facts ?? l.facts;

  return (
    <li className={`card listing-card ${open ? 'is-open' : ''}`}>
      <div className="listing-card-head">
        <Link to={`/listings/${l.id}`} tabIndex={-1} aria-hidden="true"><Thumb src={l.cover} size="l" /></Link>
        <div className="listing-card-main">
          <Link to={`/listings/${l.id}`} className="listing-card-title">{l.title}</Link>
          <p className="muted">{facts}</p>
        </div>
        <Chip status={l.status} />
      </div>

      <div className="listing-tabs">
        <div role="tablist" aria-label={`${l.title} sections`} className="listing-tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={open && tab === t.id} aria-controls={panelId} className={`listing-tab ${open && tab === t.id ? 'is-active' : ''}`} onClick={() => pick(t.id)}>
              {t.icon}<span>{t.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn" aria-expanded={open} aria-controls={panelId} aria-label={open ? `Collapse ${l.title}` : `Expand ${l.title}`} onClick={() => setOpen((o) => !o)}>
          <span className={`chev ${open ? 'is-open' : ''}`}>{svg(<path d="m6.5 9.5 5.5 5.5 5.5-5.5" />)}</span>
        </button>
      </div>

      {viewed && run.data && <PostPreview post={viewed} detail={run.data} onClose={() => setViewing(null)} />}
      {open && (
        <div id={panelId} role="tabpanel" className="listing-panel">
          {tab === 'content' && (
            <>
              <div className="listing-panel-head">
                <h3>Social posts</h3>
                {active
                  ? <Link className="btn btn-small" to={`/runs/${active.id}`}>{w('Open launch')}</Link>
                  : l.status === 'verified'
                    ? <button type="button" className="btn btn-primary btn-small" disabled={!!act.busy} onClick={generate}>{sparkle}{act.busy ? 'Starting…' : 'Generate content'}</button>
                    : <Link className="btn btn-small" to={`/listings/${l.id}`}>{w('Confirm the listing first')}</Link>}
              </div>
              <ErrorNote error={act.error} />
              {detail.data === undefined || (active && run.data === undefined) || drafting ? (
                <ul className="social-grid" aria-label={drafting ? 'Shebly is drafting the posts' : 'Loading posts'}>
                  {[0, 1].map((i) => <li key={i} className="social-post"><span className="sk social-post-sk" /><div className="social-post-foot"><span className="sk sk-line" /></div></li>)}
                </ul>
              ) : posts.length === 0 ? (
                <p className="muted listing-empty">{w(l.status === 'verified' ? 'No posts yet. Generate content and Shebly drafts two photo posts and a carousel from this listing\'s photos.' : 'Confirm the facts and photo rights, then Shebly can draft the posts.')}</p>
              ) : (
                <ul className="social-grid">{posts.map((p) => <PostCard key={p.id} post={p} runId={active!.id} onView={() => setViewing(p.slot)} />)}</ul>
              )}
              {drafting && <p className="muted small" role="status">{active!.status === 'needs_input' ? w('Waiting for you to confirm the listing.') : 'Shebly is drafting the posts. They appear here by themselves.'}</p>}
            </>
          )}

          {tab === 'schedule' && (
            <>
              <div className="listing-panel-head">
                <h3>Schedule</h3>
                {active && posts.length > 0 && <Link className="btn btn-small" to={`/runs/${active.id}/review`}>Review and schedule</Link>}
              </div>
              {scheduled.length === 0 ? (
                <p className="muted listing-empty">{posts.length ? 'Nothing is scheduled yet. Approve the posts in Review to give them times.' : 'There are no posts to schedule yet.'}</p>
              ) : (
                <ul className="upnext">
                  {scheduled.map((p) => {
                    const s = postState(p);
                    return (
                      <li key={p.id}>
                        <Link to={`/runs/${active!.id}`} className="upnext-row">
                          <Thumb src={p.images[0]} size="s" />
                          <span className="upnext-main"><span className="upnext-title">Post {p.slot} · {p.kind === 'carousel' ? 'carousel' : 'photo'}</span><span className="muted small">{p.delivery!.handle ? `@${p.delivery!.handle}` : 'Instagram'}</span></span>
                          <span className="upnext-time">{p.delivery!.status === 'scheduled' && !p.delivery!.hold ? fmtLocal(p.delivery!.dueLocal) : s.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {tab === 'media' && (
            <>
              <div className="listing-panel-head">
                <h3>Media <span className="count">{l.photos}</span></h3>
                <Link className="btn btn-small" to={`/listings/${l.id}`}>Manage photos</Link>
              </div>
              {detail.data === undefined ? <span className="sk sk-block" /> : photos.length === 0 ? (
                <p className="muted listing-empty">{w('No photos yet. Add some on the listing page.')}</p>
              ) : (
                <>
                  <ul className="media-grid">{photos.slice(0, 12).map((p, i) => <li key={p.id}><img src={p.url} alt={p.altText ?? `Photo ${i + 1}`} loading="lazy" /></li>)}</ul>
                  <p className="muted small">{photos.length > 12 ? `Showing 12 of ${photos.length}. ` : ''}{missingAlt ? `${missingAlt} of ${photos.length} still need alt text.` : 'Every photo has alt text.'}</p>
                </>
              )}
            </>
          )}

          {tab === 'details' && (
            <>
              <div className="listing-panel-head">
                <h3>Details</h3>
                <Link className="btn btn-small" to={`/listings/${l.id}`}>{w('Open full listing')}</Link>
              </div>
              <dl className="detail-grid">
                {([['Price', money(f.price)], ['Beds', f.beds], ['Baths', f.baths], ['Sq ft', f.sqft?.toLocaleString('en-US')], ['Type', f.propertyType], ['Status', f.listingStatus], ['MLS #', f.mlsNumber], ['Listed by', f.listedBy]] as [string, ReactNode][])
                  .filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
              {f.description && <p className="listing-desc">{f.description}</p>}
              {detail.data?.source_url && <p className="small"><a href={detail.data.source_url} target="_blank" rel="noreferrer">{w('Original listing page')}<span className="sr-only"> (opens in a new tab)</span></a></p>}
            </>
          )}
        </div>
      )}
    </li>
  );
}

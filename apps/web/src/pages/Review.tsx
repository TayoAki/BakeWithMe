import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Connection, type Post, type RunDetail } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, ErrorNote, Field, Icon, PageHeader, PageState, fmtLocal, zoneLabel } from '../ui';
import { RUN_EVENTS } from './Run';
import { FormeEditor } from '../FormeEditor';
import { StatsNote, StatsRow } from '../Stats';
import { isStore, w } from '../product';

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const ico = (d: ReactNode, size = 22) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  pencil: (s = 18) => ico(<><path d="m4.5 19.5 1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.500z" /><path d="m14.5 6.500 3 3" /></>, s),
  calendar: (s = 22) => ico(<><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3.500v4M15.500 3.500v4" /></>, s),
  image: (s = 22) => ico(<><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m5 17.500 4.500-4 3 2.500 3-3 4 4" /></>, s),
  chevron: (s = 20) => ico(<path d="m6.500 9.500 5.500 5.500 5.500-5.500" />, s),
  right: (s = 20) => ico(<path d="m9.500 6.500 5.500 5.500-5.500 5.500" />, s),
  pin: (s = 20) => <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.500a7 7 0 0 0-7 7c0 5 7 12 7 12s7-7 7-12a7 7 0 0 0-7-7zm0 9.500a2.500 2.500 0 1 1 0-5 2.500 2.500 0 0 1 0 5z" /></svg>,
  instagram: (s = 26) => ico(<><rect x="3.500" y="3.500" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.200" cy="6.800" r="0.600" fill="currentColor" /></>, s),
  stack: (s = 16) => ico(<><rect x="8" y="8" width="12" height="12" rx="2.500" /><path d="M16 8V6.500A2.500 2.500 0 0 0 13.500 4h-7A2.500 2.500 0 0 0 4 6.500v7A2.500 2.500 0 0 0 6.500 16H8" /></>, s),
};
const POST_NAMES = isStore() ? ['New drop', 'The details', 'Photo set', 'Story', 'Reel', 'Your post', 'Your post 2', 'Your post 3', 'Your post 4']
  : ['Just listed', w('Inside the home'), 'Home tour', 'Story', 'Reel', 'Your post', 'Your post 2', 'Your post 3', 'Your post 4'];
const titleOf = (post: Post, total: number) => (post.kind === 'story' ? 'Story' : post.kind === 'reel' ? 'Reel' : post.slot >= 6 ? POST_NAMES[post.slot - 1] : `Post ${post.slot} of ${total}`);
const KIND_SHORT: Record<string, string> = { photo: 'Single photo', carousel: 'Carousel', story: 'Story', reel: 'Reel' };
const kindLabel = (p: Post) => (p.kind === 'carousel' ? `Carousel${p.images.length ? `, ${p.images.length} images` : ''}` : p.kind === 'story' ? 'Story · 24 hours' : p.kind === 'reel' ? 'Reel · video' : 'Single photo');
const ready = (p: Post) => (p.kind === 'reel' ? !!p.video : p.images.length > 0);
const videoIcon = (s = 22) => ico(<><rect x="3.500" y="5.500" width="12.500" height="13" rx="2.500" /><path d="m16 10.500 4.500-2.500v8L16 13.500" /></>, s);

/** Adds a video to the launch as a Reel, or swaps the one already there. */
function ReelUpload({ campaignId, has, onDone }: { campaignId: string; has: boolean; onDone: () => Promise<void> }) {
  const announce = useAnnounce();
  const act = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [rights, setRights] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tooBig = !!file && file.size > 80 * 1024 * 1024;
  const upload = () => void act.run('reel', async () => {
    const fd = new FormData();
    fd.append('rightsConfirmed', String(rights));
    fd.append('video', file!, file!.name);
    await api(`/api/campaigns/${campaignId}/reel`, { method: 'POST', form: fd });
    announce(has ? 'Reel video replaced.' : 'Reel added. Give it a time and approve.');
    setFile(null); setRights(false); if (input.current) input.current.value = '';
    await onDone();
  });
  return (
    <div className="reel-add">
      <h3>{videoIcon(20)}{has ? 'Replace the Reel video' : 'Add a Reel'}</h3>
      <p className="muted small">{w('Upload a vertical video (MP4 or MOV, 3 seconds to 15 minutes, up to 80 MB). Shebly drafts the caption from the listing.')}</p>
      <Field label="Video file">{(id) => <input id={id} ref={input} type="file" accept="video/mp4,video/quicktime,.mp4,.mov" onChange={(e) => { setFile(e.target.files?.[0] ?? null); act.setError(null); }} />}</Field>
      {file && <label className="check"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /><span>I have the right to post this video, including any music in it.</span></label>}
      {tooBig && <p className="note note-red" role="alert">This video is larger than 80 MB. Export a smaller version and choose it again.</p>}
      <ErrorNote error={act.error} />
      {file && <button type="button" className="btn btn-block" disabled={!rights || tooBig || !!act.busy} onClick={upload}>{act.busy ? 'Uploading…' : has ? 'Replace video' : w('Add Reel to this launch')}</button>}
    </div>
  );
}
const zoneShort = (local: string, zone: string) => {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(local ? new Date(local) : new Date()).find((p) => p.type === 'timeZoneName')?.value ?? ''; } catch { return ''; }
};
const timeText = (local: string) => fmtLocal(local).replace(/, (\d)/, ' · $1');

interface EditorProps {
  post: Post; total: number; handle: string; place: string; zone: string; time: string; setTime: (t: string) => void; error?: string;
  onDirty: (slot: number, dirty: boolean) => void; onSaved: () => Promise<void>; hidden: boolean;
}

function PostEditor({ post, total, handle, place, zone, time, setTime, error, onDirty, onSaved, hidden }: EditorProps) {
  const announce = useAnnounce();
  const [caption, setCaption] = useState(post.caption);
  const [altText, setAltText] = useState(post.altText);
  const [headline, setHeadline] = useState(post.headline ?? '');
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState(false);
  const [timing, setTiming] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [i, setI] = useState(0);
  const act = useAction();
  const dirty = caption !== post.caption || altText !== post.altText || headline !== (post.headline ?? '');
  useEffect(() => { onDirty(post.slot, dirty); }, [dirty, post.slot, onDirty]);
  useEffect(() => { if (error) setTiming(true); }, [error]);
  const live = post.delivery?.status === 'confirmed';
  const approved = post.delivery?.status === 'scheduled';
  const n = post.images.length, idx = Math.min(i, Math.max(n - 1, 0));
  const save = () => void act.run('save', async () => {
    const body: Record<string, unknown> = { expectedVersion: post.version };
    if (caption !== post.caption) body.caption = caption;
    if (altText !== post.altText) body.altText = altText;
    if (headline !== (post.headline ?? '')) body.headline = headline;
    await api(`/api/posts/${post.id}`, { method: 'PATCH', body });
    announce(`${post.kind === 'story' ? 'Story' : post.kind === 'reel' ? 'Reel' : `Post ${post.slot}`} saved.`);
    setEditing(false);
    await onSaved();
  });
  const discard = () => { setCaption(post.caption); setAltText(post.altText); setHeadline(post.headline ?? ''); setEditing(false); };

  return (
    <article className="card rv-post" aria-labelledby={`rp-${post.slot}`} hidden={hidden}>
      <header className="rv-post-head">
        <h2 id={`rp-${post.slot}`}>{titleOf(post, total)}</h2>
        <span className="rv-kind">{kindLabel(post)}</span>
        {post.delivery && post.delivery.status !== 'cancelled' && <Chip status={post.delivery.status} />}
      </header>

      <div className="rv-body">
        <div className={`rv-media ${post.kind === 'story' || post.kind === 'reel' ? 'is-tall' : ''}`}>
          {post.kind === 'reel' ? (post.video ? <video src={post.video} controls playsInline preload="metadata" aria-label={post.altText} /> : <div className="thumb-placeholder">Video unavailable</div>)
            : n ? <img src={post.images[idx]} alt={post.altText} /> : <div className="thumb-placeholder">Rendering image</div>}
          {n > 1 && (
            <>
              <button type="button" className="pp-arrow pp-prev" aria-label="Previous image" disabled={idx === 0} onClick={() => setI(idx - 1)}><Icon name="left" size={18} /></button>
              <button type="button" className="pp-arrow pp-next" aria-label="Next image" disabled={idx === n - 1} onClick={() => setI(idx + 1)}><Icon name="right" size={18} /></button>
              <div className="pp-dots" role="status" aria-label={`Image ${idx + 1} of ${n}`}>{post.images.map((_, k) => <span key={k} className={k === idx ? 'is-on' : ''} />)}</div>
            </>
          )}
          {!live && n > 0 && post.kind !== 'reel' && <button type="button" className="btn btn-small rv-design" disabled={dirty} title={dirty ? 'Save or discard your text edits first' : undefined} onClick={() => setDesigning(true)}>{I.pencil(16)}Edit design</button>}
          {designing && <FormeEditor postId={post.id} title={titleOf(post, total)} onClose={() => setDesigning(false)} onSaved={onSaved} />}
        </div>

        <div className="rv-side">
          <div className="rv-account">
            <span className="pp-avatar" aria-hidden="true">{handle.slice(0, 1).toUpperCase()}</span>
            <div><p className="rv-handle">{handle}</p>{place && <p className="muted">{place}</p>}</div>
          </div>
          {post.kind === 'story' ? <p className="note"><span>A Story publishes without a caption and stays up for 24 hours. The words are on the image: change them with Edit design or the image headline below.</span></p> : <>
          <div className="rv-caption-head">
            <h3>Caption</h3>
            {!live && <button type="button" className="btn btn-quiet btn-small" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>{I.pencil()}{editing ? 'Done' : 'Edit'}</button>}
          </div>
          {live ? (
            <>
              <p className="rv-caption">{post.caption}</p>
              <p className="note"><span>This post is already live{post.delivery?.permalink ? <> at <a href={post.delivery.permalink} target="_blank" rel="noreferrer">its live link<span className="sr-only"> (opens in a new tab)</span></a></> : ''}. To change it, edit it in Instagram.</span></p>
            </>
          ) : editing ? (
            <Field label="Caption text" hint={`${caption.length} of 2,200 characters`}>
              {(id, hint) => <textarea id={id} rows={8} maxLength={2200} aria-describedby={hint} value={caption} autoFocus onChange={(e) => setCaption(e.target.value)} />}
            </Field>
          ) : (
            <p className="rv-caption">{caption}</p>
          )}
          </>}
          {post.kind !== 'story' && post.warnings?.map((w) => <p key={w} className="note note-amber">{w}</p>)}
          {live && <div className="rv-stats"><StatsRow stats={post.delivery?.stats} /><StatsNote stats={post.delivery?.stats} kind={post.kind} /></div>}
          {post.kind === 'story' && live && post.delivery?.permalink && <p className="note"><span>This story is live. <a href={post.delivery.permalink} target="_blank" rel="noreferrer">Open it on Instagram<span className="sr-only"> (opens in a new tab)</span></a></span></p>}
          <div className="pp-actions rv-actions" aria-hidden="true">
            {ico(<path d="M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z" />, 26)}
            {ico(<path d="M12 4a8 8 0 1 1-3.600 15.100L4.500 20l.900-3.700A8 8 0 0 1 12 4z" />, 26)}
            {ico(<path d="M20.500 4 3.500 10.500l6.500 2.500m10.500-9-8 16-2.500-7m10.500-9-10.500 9" />, 26)}
            <span className="pp-save">{ico(<path d="M6.500 4h11v16l-5.500-4-5.500 4z" />, 26)}</span>
          </div>
        </div>
      </div>

      {!live && (
        <>
          <div className={`rv-row ${more ? 'is-open' : ''}`} hidden={post.kind === 'reel'}>
            <button type="button" className="rv-row-head" aria-expanded={more} onClick={() => setMore((m) => !m)}>
              {I.image()}<span className="rv-row-title">{post.kind === 'story' ? 'Image headline' : <>Image headline &amp; alt text</>}</span><span className={`chev ${more ? 'is-open' : ''}`}>{I.chevron()}</span>
            </button>
            {more && (
              <div className="rv-row-body">
                <Field label="Image headline" hint={post.kind === 'carousel' ? 'Text on the first image. Saving re-renders it.' : 'Text on the image. Saving re-renders it.'}>
                  {(id, hint) => <input id={id} type="text" maxLength={80} aria-describedby={hint} value={headline} onChange={(e) => setHeadline(e.target.value)} />}
                </Field>
                <Field label="Alt text" hint={post.kind === 'story' ? w('Kept with the story in RealtorOS. Instagram does not accept alt text on stories.') : 'Read aloud by screen readers on Instagram.'}>
                  {(id, hint) => <textarea id={id} rows={2} maxLength={400} aria-describedby={hint} value={altText} onChange={(e) => setAltText(e.target.value)} />}
                </Field>
              </div>
            )}
          </div>

          <div className={`rv-row ${timing ? 'is-open' : ''}`}>
            <button type="button" className="rv-row-head" aria-expanded={timing} onClick={() => setTiming((t) => !t)}>
              {I.calendar()}<span className="rv-row-title">Publish time</span>
              <span className="rv-row-value">{time ? `${timeText(time)} ${zoneShort(time, zone)}` : 'Pick a time'}</span>{I.pencil(20)}
            </button>
            {timing && (
              <div className="rv-row-body">
                <Field label="Publish at" hint={`${fmtLocal(time) || 'Pick a date and time'} · ${zoneLabel(zone)}`}>
                  {(id, hint) => <input id={id} type="datetime-local" className="time-input" required aria-describedby={hint} aria-invalid={!!error} value={time} onChange={(e) => setTime(e.target.value)} />}
                </Field>
              </div>
            )}
          </div>

          {dirty && approved && <p className="note note-amber">This post is approved and scheduled. Saving withdraws its approval and cancels its scheduled time until you approve the batch again.</p>}
          <ErrorNote error={act.error} onReload={() => void onSaved().then(() => act.setError(null))} />
          {dirty && (
            <div className="row wrap">
              <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={save}>{act.busy ? 'Saving…' : post.kind === 'story' ? 'Save story' : post.kind === 'reel' ? 'Save Reel' : `Save post ${post.slot}`}</button>
              <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={discard}>Discard changes</button>
            </div>
          )}
        </>
      )}
      {!live && (post.kind === 'reel' || post.slot >= 6) && !dirty && (
        <div className="row wrap">
          <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => { if (window.confirm(post.kind === 'reel' ? w('Remove the Reel from this launch? The other posts are not affected.') : w('Remove this post? The photos stay on the listing.'))) void act.run('remove', async () => { await api(`/api/posts/${post.id}`, { method: 'DELETE' }); announce(post.kind === 'reel' ? 'Reel removed.' : 'Post removed.'); await onSaved(); }); }}>{act.busy === 'remove' ? 'Removing…' : post.kind === 'reel' ? 'Remove Reel' : 'Remove this post'}</button>
        </div>
      )}
      {error && <p className="note note-red" role="alert">{error}</p>}
    </article>
  );
}

function Review({ d, connections, reload }: { d: RunDetail; connections: Connection[]; reload: () => Promise<void> }) {
  const { run, posts } = d;
  const navigate = useNavigate();
  const announce = useAnnounce();
  const zone = run.timezone;
  const usable = connections.filter((c) => c.state === 'active' && c.canPublish);
  const [connectionId, setConnectionId] = useState<string>(usable[0]?.id ?? '');
  useEffect(() => { if (!usable.some((c) => c.id === connectionId)) setConnectionId(usable[0]?.id ?? ''); }, [usable, connectionId]);
  const conn = usable.find((c) => c.id === connectionId);
  const handle = conn?.handle ?? posts.find((p) => p.delivery?.handle)?.delivery?.handle ?? 'your_account';
  const place = [d.listing?.city, d.listing?.state].filter(Boolean).join(', ');

  const [times, setTimes] = useState<Record<number, string>>(() => Object.fromEntries(posts.map((p) => [p.slot, p.delivery && ['scheduled', 'needs_attention'].includes(p.delivery.status) && p.delivery.zone === zone && new Date(p.delivery.dueAt) > new Date() ? p.delivery.dueLocal : d.proposedSlots[p.slot - 1] ?? ''])));
  // A Reel added while this page is open gets its suggested time.
  useEffect(() => { setTimes((t) => { const add = posts.filter((p) => !(p.slot in t)); return add.length ? { ...t, ...Object.fromEntries(add.map((p) => [p.slot, d.proposedSlots[p.slot - 1] ?? ''])) } : t; }); }, [posts, d.proposedSlots]);
  useEffect(() => { if (!posts.some((p) => p.slot === selected) && posts[0]) setSelected(posts[0].slot); });
  const [dirty, setDirty] = useState<Record<number, boolean>>({});
  const onDirty = useMemo(() => (slot: number, v: boolean) => setDirty((s) => (s[slot] === v ? s : { ...s, [slot]: v })), []);
  const [postErrors, setPostErrors] = useState<Record<string, string>>({});
  const [query] = useSearchParams();
  const [selected, setSelected] = useState<number>(posts.find((p) => p.id === query.get('post'))?.slot ?? posts[0]?.slot ?? 1);
  const [how, setHow] = useState(false);
  const idem = useRef(newKey());
  const act = useAction();

  const finished = ['completed', 'cancelled'].includes(run.status);
  const livePosts = posts.filter((p) => p.delivery?.status === 'confirmed');
  const busyPosts = posts.filter((p) => p.delivery && ['publishing', 'unknown'].includes(p.delivery.status));
  // Live or in-flight posts are settled; only the rest can be approved.
  const pending = posts.filter((p) => !livePosts.includes(p) && !busyPosts.includes(p));
  const anyDirty = Object.values(dirty).some(Boolean);
  const rendering = pending.some((p) => !ready(p));
  const missingTime = pending.some((p) => !times[p.slot]);
  const allScheduled = pending.length > 0 && pending.every((p) => p.delivery?.status === 'scheduled');
  const unchanged = allScheduled && pending.every((p) => p.delivery!.dueLocal === times[p.slot] && p.delivery!.handle === conn?.handle);
  const blocker = finished ? 'This run is finished.'
    : posts.length === 0 ? 'The drafts are not ready yet.'
    : pending.length === 0 ? 'Every post in this run is already live.'
    : busyPosts.length ? 'A post is being published right now. Wait for it to finish.'
    : run.staleFacts ? w('The listing facts changed after these posts were drafted. Cancel this run, confirm the listing, then launch it again.')
    : !conn ? 'Connect an Instagram account that can publish.'
    : anyDirty ? 'Save or discard your edits first, so the previews show exactly what will be published.'
    : rendering ? 'An image is still rendering. This page updates by itself.'
    : missingTime ? 'Pick a time for every post.'
    : unchanged ? 'These posts are already approved for these exact times. Change a time or a post to approve again.'
    : null;

  const approve = () => void act.run('approve', async () => {
    setPostErrors({});
    try {
      await api(`/api/campaigns/${run.campaignId}/approve`, {
        headers: { 'Idempotency-Key': idem.current },
        body: { connectionId, zone, items: pending.map((p) => ({ postVersionId: p.id, version: p.version, scheduledLocal: times[p.slot] })) },
      });
    } catch (e) {
      if (e instanceof ApiError && e.extra.errors && typeof e.extra.errors === 'object') {
        const errs = e.extra.errors as Record<string, string>;
        setPostErrors(errs);
        const first = posts.find((p) => errs[p.id]);
        if (first) setSelected(first.slot);
      }
      throw e;
    }
    idem.current = newKey();
    announce(`Approved. ${pending.length} ${pending.length === 1 ? 'post is' : 'posts are'} scheduled.`);
    navigate(`/runs/${run.id}`);
  });

  return (
    <>
      <PageHeader title="Review posts" back={{ to: `/runs/${run.id}`, label: 'Back to run' }} actions={<Chip status={run.status} />}>
        <p className="rv-where"><span className="rv-pin">{I.pin()}</span>{[run.listing_title, place].filter(Boolean).join(' · ')}</p>
      </PageHeader>
      <div className="rv">
        <div className="rv-posts">
          {posts.length === 0 && <p className="muted">Drafts appear here once Shebly has written them.</p>}
          {posts.map((p) => (
            <PostEditor key={p.id} post={p} total={posts.filter((x) => x.kind !== 'story' && x.kind !== 'reel' && x.slot < 6).length} handle={handle} place={place} zone={zone} hidden={p.slot !== selected} time={times[p.slot] ?? ''}
              setTime={(t) => { setTimes((s) => ({ ...s, [p.slot]: t })); setPostErrors((s) => { const { [p.id]: _gone, ...rest } = s; return rest; }); }}
              error={postErrors[p.id]} onDirty={onDirty} onSaved={reload} />
          ))}
        </div>

        <aside className="card rv-schedule" aria-labelledby="summary-title">
          <h2 id="summary-title">Publishing schedule</h2>
          {usable.length === 0 ? (
            <div className="note note-red">
              <span>{connections.length ? 'No connected Instagram account can publish.' : 'No Instagram account is connected.'} Posts cannot be scheduled until one can.</span>
              <Link className="btn btn-small" to="/settings#instagram">Open Settings</Link>
            </div>
          ) : usable.length > 1 ? (
            <Field label="Publish to">{(id) => <select id={id} value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>{usable.map((c) => <option key={c.id} value={c.id}>@{c.handle}{c.provider === 'sandbox' ? ' (simulated)' : ''}</option>)}</select>}</Field>
          ) : (
            <p className="rv-publish-to">{I.instagram()}<strong>@{conn?.handle}</strong>{conn?.provider === 'sandbox' && <span className="muted small">simulated account</span>}</p>
          )}
          <p className="muted rv-zone">{zoneLabel(zone)}</p>

          <ul className="rv-list" aria-label="Posts in this batch">
            {posts.map((p) => {
              const settled = !pending.includes(p);
              return (
                <li key={p.slot}>
                  <button type="button" className={`rv-item ${p.slot === selected ? 'is-selected' : ''} ${postErrors[p.id] ? 'has-error' : ''}`} aria-pressed={p.slot === selected} onClick={() => setSelected(p.slot)}>
                    <span className="rv-item-thumb">{p.images[0] ? <img src={p.images[0]} alt="" /> : p.kind === 'reel' ? <span className="rv-item-video">{videoIcon(26)}</span> : <span className="sk" />}{p.kind === 'carousel' && <span className="rv-item-badge">{I.stack()}</span>}</span>
                    <span className="rv-item-text">
                      <span className="rv-item-title">{POST_NAMES[p.slot - 1] ?? `Post ${p.slot}`}{dirty[p.slot] && <span className="rv-unsaved"> · unsaved</span>}</span>
                      <span className="muted">{p.kind === 'story' ? 'Up for 24 hours' : p.kind === 'reel' ? 'Video' : KIND_SHORT[p.kind] ?? 'Post'}</span>
                      <span className="rv-item-time">{settled ? (p.delivery?.status === 'confirmed' ? 'Published' : 'Publishing now') : times[p.slot] ? timeText(times[p.slot]) : 'No time set'}</span>
                    </span>
                    {I.right()}
                  </button>
                </li>
              );
            })}
          </ul>

          {!finished && run.campaignId && posts.length > 0 && !posts.some((p) => p.kind === 'reel' && p.delivery && ['confirmed', 'publishing', 'unknown'].includes(p.delivery.status)) && (
            <ReelUpload campaignId={run.campaignId} has={posts.some((p) => p.kind === 'reel')} onDone={reload} />
          )}

          <div className="rv-how">
            <button type="button" className="rv-how-head" aria-expanded={how} onClick={() => setHow((h) => !h)}><span>How approval works</span><span className={`chev ${how ? 'is-open' : ''}`}>{I.chevron()}</span></button>
            {how && (
              <ul className="plain-list">
                <li>One approval covers the exact account, captions, images and times shown here.</li>
                <li>Editing a post after approval withdraws that post's approval.</li>
                <li>You can pause or cancel from the run until a post is published.</li>
              </ul>
            )}
          </div>
          <p className="muted">Each post will publish at its listed time.</p>

          {livePosts.length > 0 && pending.length > 0 && <p className="note">{livePosts.map((p) => POST_NAMES[p.slot - 1] ?? `Post ${p.slot}`).join(', ')} {livePosts.length === 1 ? 'is' : 'are'} already live and will not be published again.</p>}
          {blocker && <p className={`note ${!conn ? 'note-red' : 'note-amber'}`} role="status">{blocker}</p>}
          <ErrorNote error={act.error} onReload={() => void reload().then(() => { act.setError(null); setPostErrors({}); })}>
            {act.error instanceof ApiError && act.error.extra.repair === 'reconnect' && <Link className="btn btn-small" to="/settings#instagram">Open Settings</Link>}
          </ErrorNote>
          <button type="button" className="btn btn-primary btn-block btn-large" disabled={!!blocker || !!act.busy} onClick={approve}>
            {act.busy ? 'Scheduling…' : `Approve and schedule ${pending.length || posts.length} ${pending.length === 1 ? 'post' : 'posts'}`}
          </button>
        </aside>
      </div>
    </>
  );
}

export function ReviewPage() {
  const { id } = useParams();
  useSession();
  const q = useQuery<RunDetail>(`/api/runs/${id}`, RUN_EVENTS, (e) => !e.data.runId || e.data.runId === id);
  const conns = useQuery<Connection[]>('/api/connections');
  const both = { data: q.data && conns.data ? { d: q.data, c: conns.data } : undefined, error: q.error ?? conns.error, loading: q.loading || conns.loading, reload: async () => { await Promise.all([q.reload(), conns.reload()]); } };
  return <div className="page page-wide"><PageState q={both}>{({ d, c }) => <Review key={d.run.id} d={d} connections={c} reload={q.reload} />}</PageState></div>;
}

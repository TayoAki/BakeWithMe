import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, type Connection, type Post, type RunDetail } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, ErrorNote, Field, Icon, PageHeader, PageState, fmtLocal, zoneLabel } from '../ui';
import { RUN_EVENTS } from './Run';

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function Preview({ post, caption, handle }: { post: Post; caption: string; handle: string }) {
  const [i, setI] = useState(0);
  const n = post.images.length;
  const idx = Math.min(i, Math.max(n - 1, 0));
  return (
    <figure className="ig" aria-label={`Preview of post ${post.slot}`}>
      <div className="ig-head"><span className="ig-avatar" aria-hidden="true">{handle.slice(0, 1).toUpperCase()}</span><span className="ig-handle">{handle}</span></div>
      <div className="ig-media">
        {n ? <img src={post.images[idx]} alt={post.altText} /> : <div className="thumb-placeholder">Rendering image</div>}
        {n > 1 && (
          <>
            <button type="button" className="ig-arrow ig-prev" aria-label="Previous image" disabled={idx === 0} onClick={() => setI(idx - 1)}><Icon name="left" size={18} /></button>
            <button type="button" className="ig-arrow ig-next" aria-label="Next image" disabled={idx === n - 1} onClick={() => setI(idx + 1)}><Icon name="right" size={18} /></button>
          </>
        )}
      </div>
      {n > 1 && <div className="ig-dots" role="status" aria-label={`Image ${idx + 1} of ${n}`}>{post.images.map((_, k) => <span key={k} className={k === idx ? 'is-on' : ''} />)}</div>}
      <figcaption className="ig-caption"><strong>{handle}</strong> {caption}</figcaption>
    </figure>
  );
}

interface EditorProps {
  post: Post; handle: string; zone: string; time: string; setTime: (t: string) => void; error?: string;
  onDirty: (slot: number, dirty: boolean) => void; onSaved: () => Promise<void>;
}

function PostEditor({ post, handle, zone, time, setTime, error, onDirty, onSaved }: EditorProps) {
  const announce = useAnnounce();
  const [caption, setCaption] = useState(post.caption);
  const [altText, setAltText] = useState(post.altText);
  const [headline, setHeadline] = useState(post.headline ?? '');
  const act = useAction();
  const dirty = caption !== post.caption || altText !== post.altText || headline !== (post.headline ?? '');
  useEffect(() => { onDirty(post.slot, dirty); }, [dirty, post.slot, onDirty]);
  const live = post.delivery?.status === 'confirmed';
  const approved = post.delivery?.status === 'scheduled';
  const save = () => void act.run('save', async () => {
    const body: Record<string, unknown> = { expectedVersion: post.version };
    if (caption !== post.caption) body.caption = caption;
    if (altText !== post.altText) body.altText = altText;
    if (headline !== (post.headline ?? '')) body.headline = headline;
    await api(`/api/posts/${post.id}`, { method: 'PATCH', body });
    announce(`Post ${post.slot} saved.`);
    await onSaved();
  });
  return (
    <article className="card review-post" aria-labelledby={`rp-${post.slot}`}>
      <div className="review-preview"><Preview post={post} caption={caption} handle={handle} /></div>
      <div className="review-fields stack">
        <div className="post-head">
          <h2 id={`rp-${post.slot}`}>Post {post.slot} <span className="muted h-sub">{post.kind === 'carousel' ? `Carousel, ${post.images.length || 'several'} images` : 'Single photo'}</span></h2>
          {post.delivery && <Chip status={post.delivery.status} />}
        </div>
        {post.warnings?.map((w) => <p key={w} className="note note-amber">{w}</p>)}
        {live ? (
          <p className="note"><span>This post is already live{post.delivery?.permalink ? <> at <a href={post.delivery.permalink} target="_blank" rel="noreferrer">its live link<span className="sr-only"> (opens in a new tab)</span></a></> : ''}. To change it, edit it in Instagram.</span></p>
        ) : (
          <>
            <Field label="Caption" hint={`${caption.length} of 2,200 characters`}>
              {(id, hint) => <textarea id={id} rows={6} maxLength={2200} aria-describedby={hint} value={caption} onChange={(e) => setCaption(e.target.value)} />}
            </Field>
            <Field label="Alt text" hint="Read aloud by screen readers on Instagram.">
              {(id, hint) => <textarea id={id} rows={2} maxLength={400} aria-describedby={hint} value={altText} onChange={(e) => setAltText(e.target.value)} />}
            </Field>
            <Field label="Image headline" hint={post.kind === 'carousel' ? 'Text on the first image. Saving re-renders it.' : 'Text on the image. Saving re-renders it.'}>
              {(id, hint) => <input id={id} type="text" maxLength={80} aria-describedby={hint} value={headline} onChange={(e) => setHeadline(e.target.value)} />}
            </Field>
            {dirty && approved && <p className="note note-amber">This post is approved and scheduled. Saving withdraws its approval and cancels its scheduled time until you approve the batch again.</p>}
            <ErrorNote error={act.error} onReload={() => void onSaved().then(() => act.setError(null))} />
            {dirty && (
              <div className="row wrap">
                <button type="button" className="btn" disabled={!!act.busy} onClick={save}>{act.busy ? 'Saving…' : `Save post ${post.slot}`}</button>
                <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={() => { setCaption(post.caption); setAltText(post.altText); setHeadline(post.headline ?? ''); }}>Discard changes</button>
              </div>
            )}
            <Field label="Publish at" hint={`${fmtLocal(time) || 'Pick a date and time'} · ${zoneLabel(zone)}`}>
              {(id, hint) => <input id={id} type="datetime-local" className="time-input" required aria-describedby={hint} aria-invalid={!!error} value={time} onChange={(e) => setTime(e.target.value)} />}
            </Field>
          </>
        )}
        {error && <p className="note note-red" role="alert">{error}</p>}
      </div>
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

  const [times, setTimes] = useState<Record<number, string>>(() => Object.fromEntries(posts.map((p, i) => [p.slot, p.delivery && ['scheduled', 'needs_attention'].includes(p.delivery.status) && p.delivery.zone === zone && new Date(p.delivery.dueAt) > new Date() ? p.delivery.dueLocal : d.proposedSlots[i] ?? ''])));
  const [dirty, setDirty] = useState<Record<number, boolean>>({});
  const onDirty = useMemo(() => (slot: number, v: boolean) => setDirty((s) => (s[slot] === v ? s : { ...s, [slot]: v })), []);
  const [postErrors, setPostErrors] = useState<Record<string, string>>({});
  const idem = useRef(newKey());
  const act = useAction();

  const finished = ['completed', 'cancelled'].includes(run.status);
  const livePosts = posts.filter((p) => p.delivery?.status === 'confirmed');
  const busyPosts = posts.filter((p) => p.delivery && ['publishing', 'unknown'].includes(p.delivery.status));
  // Live or in-flight posts are settled; only the rest can be approved.
  const pending = posts.filter((p) => !livePosts.includes(p) && !busyPosts.includes(p));
  const anyDirty = Object.values(dirty).some(Boolean);
  const rendering = pending.some((p) => p.images.length === 0);
  const missingTime = pending.some((p) => !times[p.slot]);
  const allScheduled = pending.length > 0 && pending.every((p) => p.delivery?.status === 'scheduled');
  const unchanged = allScheduled && pending.every((p) => p.delivery!.dueLocal === times[p.slot] && p.delivery!.handle === conn?.handle);
  const blocker = finished ? 'This run is finished.'
    : posts.length === 0 ? 'The drafts are not ready yet.'
    : pending.length === 0 ? 'Every post in this run is already live.'
    : busyPosts.length ? 'A post is being published right now. Wait for it to finish.'
    : run.staleFacts ? 'The listing facts changed after these posts were drafted. Cancel this run, confirm the listing, then launch it again.'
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
      if (e instanceof ApiError && e.extra.errors && typeof e.extra.errors === 'object') setPostErrors(e.extra.errors as Record<string, string>);
      throw e;
    }
    idem.current = newKey();
    announce(`Approved. ${pending.length} ${pending.length === 1 ? 'post is' : 'posts are'} scheduled.`);
    navigate(`/runs/${run.id}`);
  });
  const ordered = [...pending].sort((a, b) => (times[a.slot] ?? '').localeCompare(times[b.slot] ?? ''));

  return (
    <>
      <PageHeader title="Review posts" back={{ to: `/runs/${run.id}`, label: 'Run' }} actions={<Chip status={run.status} />}>
        <p className="muted meta-line">{run.listing_title} · Edits are made here. One approval covers the exact account, captions, images and times below.</p>
      </PageHeader>
      <div className="review">
        <div className="review-posts">
          {posts.length === 0 && <p className="muted">Drafts appear here once Shebly has written them.</p>}
          {posts.map((p) => (
            <PostEditor key={p.id} post={p} handle={handle} zone={zone} time={times[p.slot] ?? ''} setTime={(t) => { setTimes((s) => ({ ...s, [p.slot]: t })); setPostErrors((s) => { const { [p.id]: _gone, ...rest } = s; return rest; }); }}
              error={postErrors[p.id]} onDirty={onDirty} onSaved={reload} />
          ))}
        </div>

        <aside className="card summary" aria-labelledby="summary-title">
          <h2 id="summary-title">Exactly what approving does</h2>
          {usable.length === 0 ? (
            <div className="note note-red">
              <span>{connections.length ? 'No connected Instagram account can publish.' : 'No Instagram account is connected.'} Posts cannot be scheduled until one can.</span>
              <Link className="btn btn-small" to="/settings#instagram">Open Settings</Link>
            </div>
          ) : usable.length > 1 ? (
            <Field label="Publish to">{(id) => <select id={id} value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>{usable.map((c) => <option key={c.id} value={c.id}>@{c.handle}{c.provider === 'sandbox' ? ' (simulated)' : ''}</option>)}</select>}</Field>
          ) : (
            <dl className="kv"><dt>Publish to</dt><dd><strong>@{conn?.handle}</strong>{conn?.provider === 'sandbox' && <span className="muted"> · simulated account</span>}</dd></dl>
          )}
          <dl className="kv">
            <dt>Time zone</dt><dd>{zoneLabel(zone)}</dd>
          </dl>
          <ol className="summary-times">
            {ordered.map((p) => (
              <li key={p.slot}><span>Post {p.slot} <span className="muted">· {p.kind === 'carousel' ? 'carousel' : 'photo'}</span></span><strong>{fmtLocal(times[p.slot]) || 'No time set'}</strong></li>
            ))}
          </ol>
          <ul className="plain-list">
            <li>Each post publishes by itself at its time, with the caption and image shown here.</li>
            <li>Editing a post after approval withdraws that post's approval.</li>
            <li>You can pause or cancel from the run until a post is published.</li>
          </ul>
          {livePosts.length > 0 && pending.length > 0 && <p className="note">Post {livePosts.map((p) => p.slot).join(' and ')} {livePosts.length === 1 ? 'is' : 'are'} already live and will not be published again.</p>}
          {blocker && <p className={`note ${!conn ? 'note-red' : 'note-amber'}`} role="status">{blocker}</p>}
          <ErrorNote error={act.error} onReload={() => void reload().then(() => { act.setError(null); setPostErrors({}); })}>
            {act.error instanceof ApiError && act.error.extra.repair === 'reconnect' && <Link className="btn btn-small" to="/settings#instagram">Open Settings</Link>}
          </ErrorNote>
          <button type="button" className="btn btn-primary btn-block btn-large" disabled={!!blocker || !!act.busy} onClick={approve}>
            {act.busy ? 'Scheduling…' : `Approve and schedule ${pending.length || 3} ${pending.length === 1 ? 'post' : 'posts'}`}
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

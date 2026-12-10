import { w } from '../product';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, type Post, type RunDetail, type RunSummary } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, ErrorNote, Field, Icon, IconTile, PageState, fmtInstant, fmtLocal, statusLabel, zoneLabel } from '../ui';
import { StatsNote, StatsRow } from '../Stats';
import { Lightbox } from '../Lightbox';
import { PostPreview } from '../PostPreview';

export const RUN_EVENTS = ['run.updated', 'step.updated', 'delivery.updated', 'post.updated', 'campaign.drafted', 'listing.updated'] as const;

/** The one thing a run needs next, in plain words, with the button that does it. */
export function runNext(run: RunSummary, zone: string): { text: string; action: { label: string; to: string } | null } {
  const open = { label: 'Open run', to: `/runs/${run.id}` };
  if (run.paused && !['completed', 'cancelled'].includes(run.status)) return { text: 'Paused. Nothing new publishes until you resume this run.', action: open };
  switch (run.status) {
    case 'needs_input': return { text: run.next_action ?? w('Confirm the listing facts and photo rights.'), action: run.listing_id ? { label: w('Verify listing'), to: `/listings/${run.listing_id}` } : open };
    case 'needs_review': return { text: run.next_action ?? 'Review and schedule the posts.', action: { label: 'Review posts', to: `/runs/${run.id}/review` } };
    case 'needs_attention': return { text: run.next_action ?? 'Something needs your attention.', action: open };
    case 'running': return { text: run.stage === 'rendering' ? 'Shebly is rendering the post images.' : 'Shebly is drafting the posts.', action: open };
    case 'scheduled': return { text: [run.next_action, run.next_due ? `Next post publishes ${fmtInstant(run.next_due, zone)}.` : 'Posts are approved and waiting for their times.'].filter(Boolean).join('. ').replace('..', '.'), action: open };
    case 'completed': return { text: 'Every post is live. Links are saved on the run.', action: open };
    default: return { text: 'This run was cancelled.', action: open };
  }
}

const HOLD: Record<string, string> = {
  kill_switch: 'On hold: publishing is stopped for this workspace.',
  run_paused: 'On hold: this run is paused. Resume it to publish.',
  workflow_paused: 'On hold: publishing is paused in Settings.',
};
const STEP_LABEL: Record<string, string> = { draft_posts: 'Draft the posts', render_posts: 'Render the images', ready_for_review: 'Ready for review' };
const stepLabel = (s: string) => STEP_LABEL[s] ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Instagram does not let apps delete posts. Once a post is deleted in the Instagram app, this records it here. */
function RemovedButton({ id }: { id: string }) {
  const act = useAction();
  const go = () => { if (window.confirm('Mark this post as deleted on Instagram? Use this after you have deleted it in the Instagram app. It leaves your published numbers and any comments waiting on it are closed.')) void act.run('rm', async () => { await api(`/api/deliveries/${id}/mark-removed`, { method: 'POST' }); }); };
  const [said, setSaid] = useState<string | null>(null);
  const check = () => void act.run('check', async () => { const r = await api<{ onInstagram: boolean }>(`/api/deliveries/${id}/check`, { method: 'POST' }); setSaid(r.onInstagram ? 'Still on Instagram.' : 'Not on Instagram any more. Marked as removed.'); });
  return <p className="row"><button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={check}>{act.busy === 'check' ? 'Checking…' : 'Check it is still on Instagram'}</button><button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={go}>{act.busy === 'rm' ? 'Saving…' : 'I deleted this on Instagram'}</button>{said && <span className="muted small" role="status">{said}</span>}<ErrorNote error={act.error} /></p>;
}

function PostCard({ post, runId, zone, onChanged, focusRepair, detail }: { post: Post; runId: string; zone: string; onChanged: () => void; focusRepair: boolean; detail: RunDetail }) {
  const [preview, setPreview] = useState(false);
  const d = post.delivery;
  const act = useAction();
  const announce = useAnnounce();
  const [link, setLink] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => { if (focusRepair) cardRef.current?.scrollIntoView({ block: 'nearest' }); }, [focusRepair]);
  const call = (key: string, path: string, body: unknown, done: string) => act.run(key, async () => {
    await api(`/api/deliveries/${d!.id}/${path}`, { method: 'POST', body });
    announce(done); setConfirmCancel(false); onChanged();
  });
  const markPublished = (e: FormEvent) => { e.preventDefault(); void call('mark', 'mark-published', { permalink: link.trim() }, `Post ${post.slot} marked as published.`); };
  const status = d?.status ?? 'not_drafted';
  return (
    <article className={`post-card ${d?.status === 'needs_attention' ? 'is-attention' : ''}`} ref={cardRef} aria-label={`Post ${post.slot}`}>
      <div className="post-media">
        {post.images[0] ? (
          <button type="button" className="post-thumb" onClick={() => setViewer(0)} aria-label={post.images.length > 1 ? `Open post ${post.slot}, image 1 of ${post.images.length}` : `Open the image for post ${post.slot}`}>
            <img src={post.images[0]} alt={post.altText} loading="lazy" />
            {post.kind === 'carousel' && post.images.length > 1 && <span className="thumb-count">{post.images.length} images</span>}
          </button>
        ) : post.kind === 'reel' && post.video ? <div className="post-thumb"><video src={post.video} controls playsInline preload="metadata" aria-label={post.altText} /></div>
          : <div className="post-thumb"><div className="thumb-placeholder">Rendering image</div></div>}
        {post.images.length > 1 && (
          <ul className="post-slides" aria-label={`Slides in post ${post.slot}`}>
            {post.images.map((src, i) => (
              <li key={src}><button type="button" onClick={() => setViewer(i)} aria-label={`Open image ${i + 1} of ${post.images.length}`}><img src={src} alt="" loading="lazy" /></button></li>
            ))}
          </ul>
        )}
        {viewer !== null && post.images.length > 0 && (
          <Lightbox label={`Post ${post.slot} images`} items={post.images.map((src) => ({ src, alt: post.altText }))} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />
        )}
      </div>
      <div className="post-body">
        <div className="post-head">
          <span className="eyebrow">{post.kind === 'story' ? 'Story' : post.kind === 'reel' ? 'Reel' : `Post ${post.slot} · ${post.kind === 'carousel' ? 'Carousel' : 'Photo'}`}</span>
          <Chip status={status} />
        </div>
        {post.kind === 'story' ? <p className="post-caption muted">Published as a story, without a caption. Visible for 24 hours.</p> : <p className="post-caption">{post.caption}</p>}
        {post.kind !== 'reel' && post.kind !== 'story' && <div className="row"><button type="button" className="btn btn-small" onClick={() => setPreview(true)}>View post</button></div>}
        {preview && <PostPreview post={post} detail={detail} onClose={() => setPreview(false)} />}
        {d && d.status !== 'cancelled' && (
          <p className="post-when">
            {d.status === 'confirmed' ? 'Published ' : 'Scheduled for '}
            <strong>{d.status === 'confirmed' && d.confirmedAt ? fmtInstant(d.confirmedAt, d.zone) : fmtLocal(d.dueLocal)}</strong>
            <span className="muted"> {zoneLabel(d.zone, new Date(d.dueAt))}{d.handle ? ` · @${d.handle}` : ''}</span>
          </p>
        )}
        {!d && <p className="muted post-when">Not scheduled yet. Times are set in Review.</p>}
        {d?.status === 'cancelled' && <p className="muted post-when">{d.error ?? 'This scheduled post was cancelled.'}</p>}
        {d?.status === 'scheduled' && d.hold && HOLD[d.hold] && <p className="note note-amber">{HOLD[d.hold]}</p>}
        {d?.status === 'unknown' && <p className="note note-amber">Instagram did not confirm the result. Shebly is checking before trying anything again, so the post is never doubled.</p>}
        {d?.status === 'confirmed' && d.removedAt && <p className="note note-amber"><span>This post is no longer on Instagram. It was marked as removed on {fmtInstant(d.removedAt, d.zone)}, and comments waiting on it were closed.</span></p>}
        {d?.status === 'confirmed' && !d.removedAt && d.permalink && (
          <p><a className="live-link" href={d.permalink} target="_blank" rel="noreferrer">View live post<Icon name="external" size={15} /><span className="sr-only"> (opens in a new tab)</span></a></p>
        )}
        {d?.status === 'confirmed' && !d.removedAt && <><StatsRow stats={d.stats} /><StatsNote stats={d.stats} kind={post.kind} /></>}
        {d?.status === 'confirmed' && !d.removedAt && <RemovedButton id={d.id} />}
        {d?.status === 'needs_attention' && (
          <div className="repair">
            <p className="error-text">{d.error ?? 'This post could not be published.'}</p>
            <div className="row wrap">
              {d.hold === 'reconnect' && <Link className="btn btn-primary btn-small" to="/settings#instagram">Reconnect in Settings</Link>}
              {(d.hold === 'approval' || d.hold === 'missed_window') && <Link className="btn btn-primary btn-small" to={`/runs/${runId}/review`}>Review and reschedule</Link>}
              {d.hold !== 'approval' && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => void call('retry', 'retry', undefined, `Post ${post.slot} is scheduled to retry.`)}>{act.busy === 'retry' ? 'Retrying…' : 'Retry'}</button>}
              <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => void call('cancel', 'cancel', undefined, `Post ${post.slot} cancelled.`)}>{act.busy === 'cancel' ? 'Cancelling…' : 'Cancel post'}</button>
            </div>
            {d.hold === 'unknown_outcome' && (
              <form onSubmit={markPublished} className="mark-form">
                <Field label="Mark as published" hint="If the post is live on Instagram, paste its link so it is not published twice.">
                  {(id, hint) => <input id={id} type="url" required placeholder="https://www.instagram.com/p/…" aria-describedby={hint} value={link} onChange={(e) => setLink(e.target.value)} />}
                </Field>
                <button type="submit" className="btn btn-small" disabled={!!act.busy || !link.trim()}>{act.busy === 'mark' ? 'Saving…' : 'Mark as published'}</button>
              </form>
            )}
          </div>
        )}
        {d?.status === 'scheduled' && (
          confirmCancel
            ? <div className="row wrap confirm-row"><span>Cancel this scheduled post? You can schedule it again in Review.</span>
                <button type="button" className="btn btn-small btn-danger" disabled={!!act.busy} onClick={() => void call('cancel', 'cancel', undefined, `Post ${post.slot} cancelled.`)}>{act.busy === 'cancel' ? 'Cancelling…' : 'Yes, cancel post'}</button>
                <button type="button" className="btn btn-small" onClick={() => setConfirmCancel(false)}>Keep it</button></div>
            : <div className="row wrap"><Link className="btn btn-small" to={`/runs/${runId}/review`}>Edit in Review</Link><button type="button" className="btn btn-small" onClick={() => setConfirmCancel(true)}>Cancel post</button></div>
        )}
        <ErrorNote error={act.error} onReload={onChanged} />
      </div>
    </article>
  );
}

interface TimelineItem { key: string; at: string; title: string; detail?: string; tone?: 'red' | 'green' | 'amber'; link?: string }

function buildTimeline(d: RunDetail): TimelineItem[] {
  const slotOf = new Map(d.posts.filter((p) => p.delivery).map((p) => [p.delivery!.id, p.slot]));
  const items: TimelineItem[] = [];
  for (const s of d.steps) {
    if (s.status === 'running') items.push({ key: `s-${s.step}`, at: s.started_at, title: `${stepLabel(s.step)}: in progress`, detail: s.attempt > 1 ? `Attempt ${s.attempt}` : undefined });
    else items.push({ key: `s-${s.step}`, at: s.finished_at ?? s.started_at, title: `${stepLabel(s.step)}: ${s.status === 'done' ? 'done' : 'failed'}`, detail: s.error ?? (s.attempt > 1 ? `Attempt ${s.attempt}` : undefined), tone: s.status === 'failed' ? 'red' : undefined });
  }
  for (const e of d.events) {
    const p = e.payload ?? {};
    const base = { key: `e-${e.id}`, at: e.created_at };
    if (e.kind === 'run.updated') {
      if (typeof p.paused === 'boolean') items.push({ ...base, title: p.paused ? 'Run paused' : 'Run resumed' });
      else if (p.status) items.push({ ...base, title: `Run: ${statusLabel(p.status).toLowerCase()}`, detail: p.nextAction ?? undefined, tone: p.status === 'needs_attention' ? 'red' : p.status === 'completed' ? 'green' : ['needs_review', 'needs_input'].includes(p.status) ? 'amber' : undefined });
    } else if (e.kind === 'delivery.updated') {
      const slot = slotOf.get(p.deliveryId);
      const who = slot ? `Post ${slot}` : 'A post';
      const label: Record<string, string> = { scheduled: 'scheduled', publishing: 'publishing started', confirmed: 'published', unknown: 'result not confirmed yet', needs_attention: 'needs attention', cancelled: 'cancelled' };
      items.push({ ...base, title: `${who}: ${label[p.status] ?? 'updated'}`, link: p.permalink, tone: p.status === 'needs_attention' ? 'red' : p.status === 'confirmed' ? 'green' : undefined });
    } else if (e.kind === 'campaign.drafted') items.push({ ...base, title: 'Three drafts saved' });
    else if (e.kind === 'listing.updated') items.push({ ...base, title: w('Listing updated') });
  }
  return items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

export function RunView({ runId }: { runId: string }) {
  const { workspace } = useSession();
  const announce = useAnnounce();
  const q = useQuery<RunDetail>(`/api/runs/${runId}`, RUN_EVENTS, (e) => !e.data.runId || e.data.runId === runId);
  const act = useAction();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [focusRepair, setFocusRepair] = useState(false);
  const lastStatus = useRef<string | null>(null);
  const status = q.data?.run.status;
  useEffect(() => {
    if (!status) return;
    if (lastStatus.current && lastStatus.current !== status) announce(`Run status: ${statusLabel(status)}`);
    lastStatus.current = status;
  }, [status, announce]);
  useEffect(() => { lastStatus.current = null; setConfirmCancel(false); }, [runId]);

  return (
    <PageState q={q}>{(d) => {
      const { run, posts } = d;
      const zone = run.timezone ?? workspace.timezone;
      const finished = ['completed', 'cancelled'].includes(run.status);
      const failedStep = d.steps.find((s) => s.status === 'failed');
      const attention = posts.find((p) => p.delivery?.status === 'needs_attention');
      const control = (key: string, done: string) => act.run(key, async () => { await api(`/api/runs/${runId}/${key}`, { method: 'POST' }); announce(done); setConfirmCancel(false); await q.reload(); });

      let next: { tone: 'amber' | 'red' | 'calm'; title: string; text: string; primary: React.ReactNode };
      if (run.paused && !finished) {
        next = { tone: 'amber', title: 'This run is paused', text: 'Nothing new publishes until you resume. Posts already published stay up.', primary: <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => void control('resume', 'Run resumed.')}>{act.busy === 'resume' ? 'Resuming…' : 'Resume run'}</button> };
      } else if (run.status === 'needs_attention' && failedStep) {
        next = { tone: 'red', title: `The "${stepLabel(failedStep.step).toLowerCase()}" step failed`, text: failedStep.error ?? 'Retry the step to continue from where it stopped.', primary: <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => void control('retry', 'Retrying the failed step.')}>{act.busy === 'retry' ? 'Retrying…' : 'Retry failed step'}</button> };
      } else if (run.status === 'needs_attention') {
        const h = attention?.delivery?.hold;
        next = { tone: 'red', title: attention ? `Post ${attention.slot} needs your attention` : 'A post needs your attention', text: attention?.delivery?.error ?? run.next_action ?? '',
          primary: h === 'reconnect' ? <Link className="btn btn-primary" to="/settings#instagram">Reconnect in Settings</Link>
            : h === 'approval' || h === 'missed_window' ? <Link className="btn btn-primary" to={`/runs/${runId}/review`}>Review and reschedule</Link>
            : <button type="button" className="btn btn-primary" onClick={() => setFocusRepair(true)}>Show repair options</button> };
      } else if (run.status === 'needs_input') {
        next = { tone: 'amber', title: w('Confirm the listing'), text: 'Shebly starts drafting as soon as the facts and photo rights are confirmed.', primary: run.listing_id ? <Link className="btn btn-primary" to={`/listings/${run.listing_id}`}>{w('Verify listing')}</Link> : null };
      } else if (run.status === 'needs_review') {
        next = { tone: 'amber', title: run.next_action ?? 'Review and schedule the posts', text: 'Check each caption and image, pick the times, then approve the batch once.', primary: <Link className="btn btn-primary" to={`/runs/${runId}/review`}>Review posts</Link> };
      } else if (run.status === 'running') {
        next = { tone: 'calm', title: run.stage === 'rendering' ? 'Shebly is rendering the images' : 'Shebly is drafting the posts', text: 'Nothing is needed from you right now. This page updates by itself.', primary: null };
      } else if (run.status === 'scheduled') {
        next = { tone: 'calm', title: run.next_due ? `Next post publishes ${fmtInstant(run.next_due, zone)}` : 'Posts are approved and scheduled', text: `${run.published} of ${posts.length} published. Nothing is needed from you. Times are in ${zoneLabel(zone)}.`, primary: <Link className="btn" to="/profile">See the plan on Profile</Link> };
      } else if (run.status === 'completed') {
        next = { tone: 'calm', title: 'Every post is live', text: 'The live links are saved on each post below.', primary: <Link className="btn" to="/profile">Open Profile</Link> };
      } else {
        next = { tone: 'calm', title: 'This run was cancelled', text: w('Posts that were already published stay up. Start a new launch from the listing when you are ready.'), primary: run.listing_id ? <Link className="btn" to={`/listings/${run.listing_id}`}>{w('Open listing')}</Link> : null };
      }
      const timeline = buildTimeline(d);

      return (
        <div className="run">
          <header className="page-header">
            <Link to="/today" className="back-link"><Icon name="back" size={16} />Today</Link>
            <div className="page-header-row">
              <div>
                <p className="eyebrow">{w('Instagram launch')}</p>
                <h1>{run.listing_title ?? w('Listing')}</h1>
              </div>
              <div className="row">
                {run.paused && !finished && <Chip status="paused" />}
                <Chip status={run.status} />
              </div>
            </div>
            {run.listing_id && <p className="muted meta-line"><Link to={`/listings/${run.listing_id}`}>{w('Listing details')}</Link> · Started {fmtInstant(run.created_at, zone)}</p>}
          </header>

          {run.staleFacts && !finished && (
            <div className="note note-amber" role="status">
              <span>{w('The listing facts changed after these posts were drafted. Confirm the listing again; posts drafted from the old facts cannot be approved.')}</span>
              {run.listing_id && <Link className="btn btn-small" to={`/listings/${run.listing_id}`}>{w('Open listing')}</Link>}
            </div>
          )}

          <section className="next" aria-labelledby={`next-${runId}`}>
            <IconTile name={next.tone === 'red' ? 'alert' : next.tone === 'amber' ? 'review' : run.status === 'completed' ? 'check' : 'today'} tone={next.tone === 'red' ? 'red' : next.tone === 'amber' ? 'warm' : run.status === 'completed' ? 'green' : undefined} />
            <div className="hero-main">
              <p className="eyebrow">Next action</p>
              <h2 id={`next-${runId}`}>{next.title}</h2>
              {next.text && <p>{next.text}</p>}
            </div>
            {next.primary && <div className="next-action">{next.primary}</div>}
          </section>
          <ErrorNote error={act.error} onReload={() => void q.reload()} />

          <section aria-labelledby={`posts-${runId}`}>
            <h2 id={`posts-${runId}`} className="section-title">Posts</h2>
            {posts.length === 0
              ? <p className="muted">{run.status === 'needs_input' ? w('Drafts appear here once the listing is confirmed.') : finished ? 'No posts were drafted for this run.' : 'Drafts appear here in a moment.'}</p>
              : <div className="post-list">{posts.map((p) => <PostCard key={p.slot} post={p} detail={d} runId={runId} zone={zone} onChanged={() => void q.reload()} focusRepair={focusRepair && p.slot === attention?.slot} />)}</div>}
          </section>

          {!finished && (
            <section aria-labelledby={`controls-${runId}`} className="controls">
              <h2 id={`controls-${runId}`} className="section-title">Run controls</h2>
              <div className="row wrap">
                {run.paused
                  ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => void control('resume', 'Run resumed.')}>Resume run</button>
                  : <button type="button" className="btn" disabled={!!act.busy} onClick={() => void control('pause', 'Run paused.')}>{act.busy === 'pause' ? 'Pausing…' : 'Pause run'}</button>}
                {failedStep && <button type="button" className="btn" disabled={!!act.busy} onClick={() => void control('retry', 'Retrying the failed step.')}>Retry failed step</button>}
                {!confirmCancel && <button type="button" className="btn btn-danger-quiet" onClick={() => setConfirmCancel(true)}>Cancel run</button>}
              </div>
              {confirmCancel && (
                <div className="confirm-box" role="group" aria-label="Confirm cancelling this run">
                  <p><strong>Cancel this run?</strong> Posts that are still scheduled will not publish and their approval is withdrawn. Posts that are already published stay up on Instagram.</p>
                  <div className="row wrap">
                    <button type="button" className="btn btn-danger" disabled={!!act.busy} onClick={() => void control('cancel', 'Run cancelled.')}>{act.busy === 'cancel' ? 'Cancelling…' : 'Yes, cancel run'}</button>
                    <button type="button" className="btn" onClick={() => setConfirmCancel(false)}>Keep run</button>
                  </div>
                </div>
              )}
              {!run.paused && <p className="hint">Pausing holds anything not yet published. Posts already published stay up.</p>}
            </section>
          )}

          <section aria-labelledby={`timeline-${runId}`}>
            <h2 id={`timeline-${runId}`} className="section-title">Timeline</h2>
            <p className="hint">Newest first. Times are in {zoneLabel(zone)}.</p>
            {timeline.length === 0 ? <p className="muted">Nothing has happened yet.</p> : (
              <div className="card timeline-card"><ol className="timeline">
                {timeline.map((t) => (
                  <li key={t.key} className={t.tone ? `tl-${t.tone}` : ''}>
                    <time dateTime={t.at}>{fmtInstant(t.at, zone, { seconds: true })}</time>
                    <div>
                      <span className="tl-title">{t.title}</span>
                      {t.detail && <span className="tl-detail">{t.detail}</span>}
                      {t.link && <a href={t.link} target="_blank" rel="noreferrer" className="tl-detail">Live link<span className="sr-only"> (opens in a new tab)</span></a>}
                    </div>
                  </li>
                ))}
              </ol></div>
            )}
          </section>
        </div>
      );
    }}</PageState>
  );
}


import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { Post, RunDetail } from './api';
import { Chip, Icon, fmtLocal } from './ui';
import { w } from './product';

const ico = (d: React.ReactNode, size = 26) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;

/**
 * "View post": how one post will look in the Instagram feed, with its status and planned time.
 * Esc closes, Tab stays inside, the arrow keys move through carousel slides, and focus returns to the opener.
 */
export function PostPreview({ post, detail, onClose }: { post: Post; detail: RunDetail; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const [slide, setSlide] = useState(0);
  const count = post.images.length;
  const live = useRef({ slide, count, onClose });
  live.current = { slide, count, onClose };

  useEffect(() => {
    closeRef.current?.focus();
    const el = restore.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      const s = live.current;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); s.onClose(); }
      else if (e.key === 'ArrowRight' && s.slide < s.count - 1) { e.preventDefault(); setSlide(s.slide + 1); }
      else if (e.key === 'ArrowLeft' && s.slide > 0) { e.preventDefault(); setSlide(s.slide - 1); }
      else if (e.key === 'Tab') {
        const nodes = [...(ref.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])];
        if (!nodes.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; el?.focus?.(); };
  }, []);

  const d = post.delivery && post.delivery.status !== 'cancelled' ? post.delivery : null;
  const handle = d?.handle ?? detail.account ?? 'your_account';
  const place = [detail.listing?.city, detail.listing?.state].filter(Boolean).join(', ');
  const zoneShort = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: detail.run.timezone, timeZoneName: 'short' }).formatToParts(new Date(iso)).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const suggested = detail.proposedSlots[post.slot - 1];
  const status = !d ? 'needs_review' : d.status === 'confirmed' ? 'completed' : d.status === 'needs_attention' ? 'needs_attention' : d.status === 'scheduled' ? 'scheduled' : 'running';
  const label = !d ? 'Needs review' : d.status === 'confirmed' && d.removedAt ? 'Removed on Instagram' : d.status === 'confirmed' ? 'Published' : d.status === 'needs_attention' ? 'Needs attention' : d.status === 'scheduled' ? (d.hold ? 'On hold' : 'Scheduled') : 'Publishing now';
  const when = d?.status === 'confirmed' ? { title: 'Published', text: d.confirmedAt ? new Intl.DateTimeFormat('en-US', { timeZone: detail.run.timezone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(d.confirmedAt)) : 'Live on Instagram' }
    : d ? { title: 'Planned publish time', text: `${fmtLocal(d.dueLocal)} ${zoneShort(d.dueAt)}`.trim() }
    : suggested ? { title: 'Suggested publish time', text: fmtLocal(suggested) } : null;

  return createPortal(
    <div className="pp-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pp" role="dialog" aria-modal="true" aria-labelledby="pp-title" ref={ref}>
        <header className="pp-head">
          <div><h2 id="pp-title">View post</h2><p className="muted">Instagram feed preview · Post {post.slot}{post.kind === 'carousel' ? `, carousel of ${count}` : ''}</p></div>
          <button type="button" className="icon-btn" ref={closeRef} aria-label="Close preview" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="pp-body">
          <div className="pp-media">
            {post.images[slide] ? <img src={post.images[slide]} alt={post.altText} /> : <div className="thumb-placeholder">Rendering image</div>}
            {count > 1 && (
              <>
                <button type="button" className="pp-arrow pp-prev" aria-label="Previous slide" disabled={slide === 0} onClick={() => setSlide(slide - 1)}><Icon name="left" size={18} /></button>
                <button type="button" className="pp-arrow pp-next" aria-label="Next slide" disabled={slide === count - 1} onClick={() => setSlide(slide + 1)}><Icon name="right" size={18} /></button>
                <div className="pp-dots" aria-hidden="true">{post.images.map((_, i) => <span key={i} className={i === slide ? 'is-on' : ''} />)}</div>
                <p className="sr-only" role="status">Slide {slide + 1} of {count}</p>
              </>
            )}
          </div>
          <div className="pp-side">
            <div className="pp-account">
              <span className="pp-avatar" aria-hidden="true">{handle[0]?.toUpperCase()}</span>
              <div className="pp-account-text"><p className="pp-handle">{handle}</p>{place && <p className="muted">{place}</p>}</div>
              <span className="pp-more" aria-hidden="true">{ico(<><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></>, 22)}</span>
            </div>
            <p className="pp-caption">{post.caption}</p>
            <div className="pp-actions" aria-hidden="true">
              {ico(<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" />)}
              {ico(<path d="M12 4a8 8 0 1 1-3.6 15.1L4.5 20l.9-3.7A8 8 0 0 1 12 4z" />)}
              {ico(<path d="M20.5 4 3.5 10.5l6.5 2.5m10.500-9-8 16-2.500-7m10.500-9-10.500 9" />)}
              <span className="pp-save">{ico(<path d="M6.5 4h11v16l-5.5-4-5.500 4z" />)}</span>
            </div>
            {post.warnings.length > 0 && <p className="note note-amber">{post.warnings[0]}</p>}
            <div className={`pp-status ${status === 'needs_attention' ? 'is-red' : ''}`}>
              <Chip status={status} label={label} />
              {d?.status === 'needs_attention' && d.error && <p className="small">{d.error}</p>}
              {when && <div><p className="muted small">{when.title}</p><p className="pp-when">{ico(<><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>, 22)}{when.text}</p></div>}
              {d?.status === 'confirmed' && d.permalink
                ? <a className="btn btn-primary btn-block btn-large" href={d.permalink} target="_blank" rel="noreferrer">View on Instagram<span className="sr-only"> (opens in a new tab)</span></a>
                : d?.status === 'needs_attention'
                  ? <Link className="btn btn-primary btn-block btn-large" to={`/runs/${detail.run.id}`} onClick={onClose}>{w('Open the launch to fix it')}</Link>
                  : <Link className="btn btn-primary btn-block btn-large" to={`/runs/${detail.run.id}/review`} onClick={onClose}>{ico(<><path d="m4.5 19.500 1-4L16 5a2.100 2.100 0 0 1 3 3L8.500 18.500z" /><path d="m14.500 6.500 3 3" /></>, 20)}Edit post</Link>}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

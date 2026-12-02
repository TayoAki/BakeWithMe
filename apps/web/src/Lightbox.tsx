import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui';

export interface LightboxItem { src: string; alt?: string | null }

/**
 * Full-window photo viewer. Esc closes, the arrow keys move, Tab stays inside, and focus returns to
 * whatever opened it. Rendered on the body because the main pane is a size container.
 */
export function Lightbox({ items, index, onIndex, onClose, label = 'Photos' }: { items: LightboxItem[]; index: number; onIndex: (i: number) => void; onClose: () => void; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const count = items.length;
  const i = Math.min(Math.max(index, 0), count - 1);
  const state = useRef({ i, count, onIndex, onClose });
  state.current = { i, count, onIndex, onClose };

  useEffect(() => {
    closeRef.current?.focus();
    const el = restore.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      const s = state.current;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); s.onClose(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (s.i < s.count - 1) s.onIndex(s.i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); if (s.i > 0) s.onIndex(s.i - 1); }
      else if (e.key === 'Home') { e.preventDefault(); s.onIndex(0); }
      else if (e.key === 'End') { e.preventDefault(); s.onIndex(s.count - 1); }
      else if (e.key === 'Tab') {
        const f = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
        if (!f.length) return;
        const at = f.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; el?.focus?.(); };
  }, []);

  const item = items[i];
  if (!item) return null;
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={label} ref={ref} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="lightbox-bar">
        <p className="lightbox-count" aria-live="polite" aria-atomic="true">{i + 1} of {count}</p>
        <button type="button" ref={closeRef} className="lightbox-btn" aria-label="Close photo viewer" onClick={onClose}><Icon name="close" size={20} /></button>
      </div>
      <div className="lightbox-stage" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <button type="button" className="lightbox-btn lightbox-prev" aria-label="Previous photo" disabled={i === 0} onClick={() => onIndex(i - 1)}><Icon name="left" size={22} /></button>
        <img key={item.src} className="lightbox-img" src={item.src} alt={item.alt || `Photo ${i + 1} of ${count}`} />
        <button type="button" className="lightbox-btn lightbox-next" aria-label="Next photo" disabled={i === count - 1} onClick={() => onIndex(i + 1)}><Icon name="right" size={22} /></button>
      </div>
      <p className={`lightbox-alt ${item.alt ? '' : 'is-missing'}`}>{item.alt || 'No alt text yet.'}</p>
    </div>,
    document.body,
  );
}

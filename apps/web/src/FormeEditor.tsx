import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errorText } from './api';
import { Icon } from './ui';

type Design = Record<string, any>;
const FORME = '/forme/embed.html';

/**
 * The design editor (Forme), framed from this same site. It opens a post's design, and on save asks the editor
 * for one image per slide and stores both as a new version of the post.
 */
export function FormeEditor({ postId, designId, title, onClose, onSaved }: { postId?: string; designId?: string; title: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const base = designId ? `/api/designs/${designId}` : `/api/posts/${postId}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const [loaded, setLoaded] = useState<{ design: Design; version: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = useRef({ version: 0, changed: false });
  state.current = { version: loaded?.version ?? 0, changed };

  useEffect(() => {
    let alive = true;
    api<{ design: Design; version: number }>(`${base}/design`).then((d) => { if (alive) setLoaded(d); }, (e) => { if (alive) setError(errorText(e)); });
    closeRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const el = restore.current;
    return () => { alive = false; document.body.style.overflow = overflow; el?.focus?.(); };
  }, [base]);

  const send = (message: unknown) => frame.current?.contentWindow?.postMessage(message, location.origin);
  useEffect(() => { if (ready && loaded) send({ type: 'forme:load', design: loaded.design }); }, [ready, loaded]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || typeof event.data?.type !== 'string') return;
      const m = event.data;
      if (m.type === 'forme:ready') setReady(true);
      else if (m.type === 'forme:change') setChanged(true);
      else if (m.type === 'forme:close') requestClose();
      else if (m.type === 'forme:error') { setBusy(false); setError(m.message); }
      else if (m.type === 'forme:exported') {
        try {
          const fd = new FormData();
          fd.append('payload', JSON.stringify({ expectedVersion: state.current.version, design: m.design }));
          (m.pages as { id: string; blob: Blob }[]).forEach((p, i) => fd.append('pages', p.blob, `slide-${i + 1}.jpg`));
          await api(`${base}/design`, { method: 'POST', form: fd });
          await onSaved();
          onClose();
        } catch (e) { setError(errorText(e)); setBusy(false); }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const requestClose = () => {
    if (state.current.changed && !window.confirm('Close without saving your design changes?')) return;
    onClose();
  };
  const save = () => { setError(null); setBusy(true); send({ type: 'forme:export', format: 'jpg', quality: 0.92 }); };

  return createPortal(
    <div className="fe" role="dialog" aria-modal="true" aria-label={`Design editor: ${title}`}>
      <header className="fe-bar">
        <button type="button" className="icon-btn" ref={closeRef} aria-label="Close the design editor" onClick={requestClose}><Icon name="close" /></button>
        <div className="fe-title"><strong>Edit design</strong><span className="muted">{title}</span></div>
        {error && <p className="fe-error" role="alert">{error}</p>}
        <p className="muted small fe-note">{designId ? 'Saving keeps your changes for the next download.' : 'Saving replaces this post\'s image. An approved post will need approving again.'}</p>
        <button type="button" className="btn" onClick={requestClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !ready || !loaded}>{busy ? 'Saving…' : designId ? 'Save design' : 'Save and use this design'}</button>
      </header>
      {!loaded && !error && <p className="fe-wait muted" role="status">Opening the design…</p>}
      <iframe ref={frame} className="fe-frame" title="Design editor" src={FORME} />
    </div>,
    document.body,
  );
}

/** Renders a design to an image with Forme's own drawing code, through one hidden frame shared by every preview. */
let renderer: Promise<HTMLIFrameElement> | null = null;
function getRenderer(): Promise<HTMLIFrameElement> {
  renderer ??= new Promise((resolve, reject) => {
    const f = document.createElement('iframe');
    f.src = `${FORME}?render=1`;
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;width:10px;height:10px;left:-100px;top:-100px;border:0;visibility:hidden';
    const started = Date.now();
    f.onload = () => {
      const tick = () => {
        if ((f.contentWindow as any)?.formeRender) resolve(f);
        else if (Date.now() - started > 20000) reject(new Error('The preview could not start.'));
        else setTimeout(tick, 120);
      };
      tick();
    };
    f.onerror = () => reject(new Error('The preview could not start.'));
    document.body.appendChild(f);
  });
  return renderer;
}
let queue: Promise<unknown> = Promise.resolve();
export function renderDesignPreview(design: Design): Promise<string> {
  const job = queue.then(async () => {
    const f = await getRenderer();
    const pages = await (f.contentWindow as any).formeRender(structuredClone(design), 'jpg', 0.8);
    return `data:image/jpeg;base64,${pages[0].base64}`;
  });
  queue = job.catch(() => {});
  return job;
}

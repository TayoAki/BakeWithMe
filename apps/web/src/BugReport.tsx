// "Report a problem": a short form that sends what happened plus where the person was, so nobody has to describe their screen.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, setApiErrorListener } from './api';
import { useAction } from './hooks';
import { ErrorNote, Field } from './ui';
import { product, w } from './product';

// The last thing the server refused, kept so a report can include it without the person copying it.
let lastError = '';
setApiErrorListener((e, path) => { if (e.status !== 401 && !path.startsWith('/api/bug-reports')) lastError = `${path.split('?')[0]} → ${e.status} ${e.message}`.slice(0, 500); });

export function BugReport({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const act = useAction();
  const [message, setMessage] = useState('');
  const [shot, setShot] = useState<File | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const page = `${location.pathname}${location.search}`;
  const tooBig = !!shot && shot.size > 6 * 1024 * 1024;
  const send = () => void act.run('send', async () => {
    const fd = new FormData();
    fd.append('payload', JSON.stringify({ message, page, context: {
      viewport: `${window.innerWidth}x${window.innerHeight}`, userAgent: navigator.userAgent, lastError, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      build: document.querySelector<HTMLScriptElement>('script[src*="/assets/index-"]')?.src.split('/').pop() ?? '',
    } }));
    if (shot) fd.append('screenshot', shot, shot.name);
    const r = await api<{ reference: string }>('/api/bug-reports', { method: 'POST', form: fd });
    setSent(r.reference);
  });
  return (
    <dialog ref={ref} className="bug-dialog" aria-labelledby="bug-title" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="bug-body">
        <h2 id="bug-title">{sent ? 'Thanks, we have it' : 'Report a problem'}</h2>
        {sent ? (
          <>
            <p>Your report was sent to the {product().name} team. Reference <strong>{sent}</strong>.</p>
            <p className="muted">If something is stuck right now (for example a post that will not publish), pause the run from its page while we look.</p>
            <div className="row"><button type="button" className="btn btn-primary" autoFocus onClick={() => ref.current?.close()}>Done</button></div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); send(); }}>
            <Field label="What happened?" hint="What you were doing, what you expected, and what you saw instead.">
              {(id, hint) => <textarea id={id} rows={6} maxLength={4000} required minLength={5} autoFocus aria-describedby={hint} value={message} onChange={(e) => setMessage(e.target.value)} />}
            </Field>
            <Field label="Screenshot (optional)" hint="PNG or JPEG, up to 6 MB.">
              {(id, hint) => <input id={id} type="file" accept="image/png,image/jpeg,image/webp" aria-describedby={hint} onChange={(e) => setShot(e.target.files?.[0] ?? null)} />}
            </Field>
            {tooBig && <p className="note note-red" role="alert">That image is larger than 6 MB. Choose a smaller one.</p>}
            <p className="muted small">Sent with your report: this page ({page}), your browser and screen size{lastError ? ', and the last error the app showed you' : ''}{w('. Nothing from your listings or messages is attached.')}</p>
            <ErrorNote error={act.error} />
            <div className="row wrap">
              <button type="submit" className="btn btn-primary" disabled={message.trim().length < 5 || tooBig || !!act.busy}>{act.busy ? 'Sending…' : 'Send report'}</button>
              <button type="button" className="btn btn-quiet" onClick={() => ref.current?.close()}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

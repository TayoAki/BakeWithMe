import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api } from '../../api';
import { useAction, useAnnounce } from '../../hooks';
import { ErrorNote, Icon } from '../../ui';

const SECTIONS = [
  { to: '/clients', label: 'Overview', icon: 'home', end: true }, { to: '/clients/nurture', label: 'CRM nurture', icon: 'leads' }, { to: '/clients/packs', label: 'Seller packs', icon: 'doc' },
  { to: '/clients/showings', label: 'Buyer showings', icon: 'plan' }, { to: '/clients/transactions', label: 'Transactions', icon: 'content' }, { to: '/clients/post-close', label: 'Post-close', icon: 'review' }, { to: '/clients/team', label: 'Team', icon: 'capture' },
];
/** The seven client-work sections, as a strip above every one of their screens. */
export function ClientNav() {
  return (
    <nav className="section-nav" aria-label="Client work">
      {SECTIONS.map((s) => <NavLink key={s.to} to={s.to} end={s.end} className={({ isActive }) => `section-link ${isActive ? 'is-on' : ''}`}><Icon name={s.icon} size={20} />{s.label}</NavLink>)}
    </nav>
  );
}

export interface Touch { id: string; context: string; label: string; careKey: string | null; channel: string; dueAt: string; status: 'planned' | 'draft' | 'sending' | 'sent' | 'logged' | 'skipped'; subject: string | null; body: string | null; note: string | null; doneAt: string | null; step: number | null; sequenceId: string | null }
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** "Today", "Tomorrow", "Overdue" or a short date. */
export function dueLabel(iso: string): { text: string; hot: boolean } {
  const diff = Math.round((dayStart(new Date(iso)) - dayStart(new Date())) / 86400_000);
  if (diff < 0) return { text: 'Overdue', hot: true };
  if (diff === 0) return { text: 'Today', hot: true };
  if (diff === 1) return { text: 'Tomorrow', hot: false };
  return { text: new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(diff > 300 ? { year: 'numeric' } : {}) }), hot: false };
}
export const shortDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const longDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * One follow-up: the drafted email, editing, and approve and send. Without an email service the approved message
 * opens in the agent's own mail app, and the button says so.
 */
export function TouchPanel({ touch, contact, emailConfigured, onChanged, extra }: { touch: Touch; contact: { name: string; email: string | null }; emailConfigured: boolean; onChanged: () => Promise<void>; extra: 'snooze' | 'log' }) {
  const [subject, setSubject] = useState(touch.subject ?? '');
  const [body, setBody] = useState(touch.body ?? '');
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { s: useId(), b: useId(), n: useId() };
  const asked = useRef<string | null>(null);
  useEffect(() => { setSubject(touch.subject ?? ''); setBody(touch.body ?? ''); setEditing(false); setNote(null); }, [touch.id, touch.subject, touch.body]);
  // A planned follow-up gets its first draft when it is opened.
  useEffect(() => {
    if (touch.status !== 'planned' || asked.current === touch.id) return;
    asked.current = touch.id;
    void act.run('draft', async () => { await api(`/api/touches/${touch.id}/draft`, { body: {} }); await onChanged(); });
  }, [touch.id, touch.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = touch.status === 'planned' || touch.status === 'draft';
  const dirty = subject !== (touch.subject ?? '') || body !== (touch.body ?? '');
  const save = async () => { if (dirty) await api(`/api/touches/${touch.id}`, { method: 'PATCH', body: { subject, body } }); };
  const send = () => void act.run('send', async () => {
    await save();
    const r = await api<{ emailed: boolean; mailto: string | null }>(`/api/touches/${touch.id}/send`, { body: {} });
    announce(r.emailed ? `Sent to ${contact.name}.` : `Opening your mail app with the message for ${contact.name}.`);
    if (r.mailto) window.location.href = r.mailto;
    await onChanged();
  });
  const again = () => void act.run('draft', async () => { await api(`/api/touches/${touch.id}/draft`, { body: { again: true } }); await onChanged(); });
  const resolve = (action: 'log' | 'snooze' | 'skip', n?: string) => void act.run(action, async () => { await api(`/api/touches/${touch.id}/${action}`, { body: { note: n } }); announce(action === 'log' ? 'Call logged.' : action === 'snooze' ? 'Moved three days out.' : 'Skipped.'); await onChanged(); });
  if (!open) return <p className="muted">{touch.status === 'sent' ? 'This follow-up was sent.' : touch.status === 'logged' ? 'A call was logged for this follow-up.' : 'This follow-up was skipped.'}{touch.note ? ` ${touch.note}.` : ''}</p>;
  return (
    <div className="touch">
      <div className="touch-draft">
        <span className="pill">Draft</span>
        {act.busy === 'draft' ? <p className="muted" role="status">Writing the draft…</p> : editing ? (
          <>
            <div className="field"><label htmlFor={ids.s}>Subject</label><input id={ids.s} type="text" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
            <div className="field"><label htmlFor={ids.b}>Message</label><textarea id={ids.b} rows={8} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} /></div>
          </>
        ) : (
          <>
            <p className="touch-subject"><strong>Subject:</strong> {subject || 'No subject yet'}</p>
            <p className="touch-body">{body || 'No draft yet.'}</p>
          </>
        )}
      </div>
      <p className="muted icon-line small"><Icon name="inbox" size={18} />Email{contact.email ? ` to ${contact.email}` : ''}{!emailConfigured && contact.email ? ' · opens in your mail app' : ''}</p>
      {!emailConfigured && contact.email && <p className="muted small"><Link to="/settings#email">Connect your Gmail or Outlook</Link> to send this from your own address without leaving the app.</p>}
      {!contact.email && <p className="note note-amber">{contact.name} has no email address. Add one, or log a call instead.</p>}
      <ErrorNote error={act.error} />
      <div className="touch-actions">
        {editing ? <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={() => void act.run('save', async () => { await save(); setEditing(false); await onChanged(); })}>{act.busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          : <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={() => setEditing(true)}>Edit draft</button>}
        <button type="button" className="btn btn-primary btn-large" disabled={!!act.busy || !body.trim() || !contact.email} onClick={send}>{act.busy === 'send' ? 'Sending…' : emailConfigured ? 'Approve & send' : 'Approve & open email'}</button>
      </div>
      {note !== null ? (
        <div className="field"><label htmlFor={ids.n}>What did you talk about?</label>
          <div className="row"><input id={ids.n} type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /><button type="button" className="btn" disabled={!!act.busy} onClick={() => resolve('log', note)}>Log call</button></div></div>
      ) : (
        <p className="touch-more">
          {extra === 'log' ? <button type="button" className="link-btn muted" onClick={() => setNote('')}>Log a call instead</button> : <button type="button" className="link-btn muted" disabled={!!act.busy} onClick={() => resolve('snooze')}>Snooze follow-up</button>}
          <span aria-hidden="true"> · </span>
          {extra === 'log' ? <button type="button" className="link-btn muted" disabled={!!act.busy} onClick={() => resolve('skip')}>Skip</button> : <button type="button" className="link-btn muted" onClick={() => setNote('')}>Log a call</button>}
          <span aria-hidden="true"> · </span><button type="button" className="link-btn muted" disabled={!!act.busy} onClick={again}>Rewrite</button>
        </p>
      )}
    </div>
  );
}

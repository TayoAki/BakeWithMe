import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api } from '../../api';
import { useAction, useAnnounce } from '../../hooks';
import { ErrorNote, Icon } from '../../ui';
import { isStore, w } from '../../product';

const SECTIONS = [
  { to: '/clients', label: 'Overview', icon: 'home', end: true }, { to: '/clients/nurture', label: w('CRM nurture'), icon: 'leads' }, { to: '/clients/packs', label: 'Seller packs', icon: 'doc' },
  { to: '/clients/showings', label: 'Buyer showings', icon: 'plan' }, { to: '/clients/transactions', label: 'Transactions', icon: 'content' }, { to: '/clients/post-close', label: 'Post-close', icon: 'review' }, { to: '/clients/team', label: 'Team', icon: 'capture' },
];
/** Sections that only make sense for a real-estate practice. */
const STORE_HIDES = ['/clients/packs', '/clients/showings', '/clients/transactions', '/clients/post-close'];
/** The seven client-work sections, as a strip above every one of their screens. */
export function ClientNav() {
  return (
    <nav className="section-nav" aria-label={w('Client work')}>
      {SECTIONS.filter((s) => !isStore() || !STORE_HIDES.includes(s.to)).map((s) => (isStore() && s.to === '/clients/nurture' ? { ...s, label: 'Customers' } : s)).map((s) => <NavLink key={s.to} to={s.to} end={s.end} className={({ isActive }) => `section-link ${isActive ? 'is-on' : ''}`}><Icon name={s.icon} size={20} />{s.label}</NavLink>)}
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

export interface Reach { name: string; email: string | null; igHandle?: string | null; igKnown?: boolean; dmOpen?: boolean; dmOpenUntil?: string | null }
interface Manual { reason: string; text: string; handle: string | null; url: string | null }

/**
 * One follow-up. By default it is an Instagram direct message: sent from here while the person's 24-hour window is
 * open, otherwise handed to the agent to send from Instagram. Email is the fallback for contacts without a handle.
 */
export function TouchPanel({ touch, contact, emailConfigured, canMessage, onChanged, extra }: { touch: Touch; contact: Reach; emailConfigured: boolean; canMessage: boolean; onChanged: () => Promise<void>; extra: 'snooze' | 'log' }) {
  const [subject, setSubject] = useState(touch.subject ?? '');
  const [body, setBody] = useState(touch.body ?? '');
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [manual, setManual] = useState<Manual | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { s: useId(), b: useId(), n: useId() };
  const asked = useRef<string | null>(null);
  const dm = touch.channel === 'dm';
  useEffect(() => { setSubject(touch.subject ?? ''); setBody(touch.body ?? ''); setEditing(false); setNote(null); }, [touch.id, touch.subject, touch.body]);
  useEffect(() => { setManual(null); }, [touch.id, touch.channel]);
  // A planned follow-up gets its first draft when it is opened.
  useEffect(() => {
    const key = `${touch.id}:${touch.channel}`;
    if (touch.status !== 'planned' || asked.current === key) return;
    asked.current = key;
    void act.run('draft', async () => { await api(`/api/touches/${touch.id}/draft`, { body: {} }); await onChanged(); });
  }, [touch.id, touch.status, touch.channel]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = touch.status === 'planned' || touch.status === 'draft';
  const dirty = subject !== (touch.subject ?? '') || body !== (touch.body ?? '');
  const save = async () => { if (dirty) await api(`/api/touches/${touch.id}`, { method: 'PATCH', body: dm ? { body } : { subject, body } }); };
  const send = () => void act.run('send', async () => {
    await save();
    const r = await api<{ sent: boolean; emailed: boolean; mailto: string | null; manual: Manual | null; unconfirmed?: boolean }>(`/api/touches/${touch.id}/send`, { body: {} });
    if (r.manual) { setManual(r.manual); void navigator.clipboard?.writeText(r.manual.text).catch(() => {}); announce('Message copied. Send it from Instagram.'); await onChanged(); return; }
    announce(dm ? (r.unconfirmed ? 'Instagram did not confirm delivery. Check the conversation.' : `Message sent to ${contact.name}.`) : r.emailed ? `Sent to ${contact.name}.` : `Opening your mail app with the message for ${contact.name}.`);
    if (r.mailto) window.location.href = r.mailto;
    await onChanged();
  });
  const again = () => void act.run('draft', async () => { await api(`/api/touches/${touch.id}/draft`, { body: { again: true } }); await onChanged(); });
  const resolve = (action: 'log' | 'snooze' | 'skip' | 'done', n?: string) => void act.run(action, async () => { await api(`/api/touches/${touch.id}/${action}`, { body: { note: n } }); announce(action === 'log' ? 'Call logged.' : action === 'snooze' ? 'Moved three days out.' : action === 'done' ? 'Marked as sent.' : 'Skipped.'); setManual(null); await onChanged(); });
  const swap = (channel: 'dm' | 'email') => void act.run('swap', async () => { await api(`/api/touches/${touch.id}`, { method: 'PATCH', body: { channel } }); await onChanged(); });
  if (!open) return <p className="muted">{touch.status === 'sent' ? 'This follow-up was sent.' : touch.status === 'logged' ? 'A call was logged for this follow-up.' : 'This follow-up was skipped.'}{touch.note ? ` ${touch.note}.` : ''}</p>;
  const direct = dm && canMessage && contact.dmOpen;
  const reachable = dm ? Boolean(contact.igHandle) : Boolean(contact.email);
  const until = contact.dmOpenUntil ? new Date(contact.dmOpenUntil).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null;
  return (
    <div className="touch">
      <div className={`touch-draft ${dm ? 'is-dm' : ''}`}>
        <span className="pill">{dm ? 'Message draft' : 'Draft'}</span>
        {act.busy === 'draft' || act.busy === 'swap' ? <p className="muted" role="status">Writing the draft…</p> : editing ? (
          <>
            {!dm && <div className="field"><label htmlFor={ids.s}>Subject</label><input id={ids.s} type="text" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></div>}
            <div className="field"><label htmlFor={ids.b}>Message</label><textarea id={ids.b} rows={dm ? 5 : 8} maxLength={dm ? 1000 : 4000} value={body} onChange={(e) => setBody(e.target.value)} /></div>
          </>
        ) : (
          <>
            {!dm && <p className="touch-subject"><strong>Subject:</strong> {subject || 'No subject yet'}</p>}
            <p className={dm ? 'bubble bubble-out bubble-wide' : 'touch-body'}>{body || 'No draft yet.'}</p>
          </>
        )}
      </div>
      {dm ? (
        <p className="muted icon-line small touch-channel"><Icon name="instagram" size={18} />Instagram DM{contact.igHandle ? ` to @${contact.igHandle}` : ''}
          <span className={`pill ${direct ? 'pill-green' : 'pill-warm'}`}>{direct ? `Can send now${until ? ` · until ${until}` : ''}` : !canMessage ? 'Sent by you in Instagram' : contact.igKnown ? 'Reply window closed' : 'Has not messaged you yet'}</span></p>
      ) : <p className="muted icon-line small"><Icon name="inbox" size={18} />Email{contact.email ? ` to ${contact.email}` : ''}{!emailConfigured && contact.email ? ' · opens in your mail app' : ''}</p>}
      {dm && !direct && !manual && contact.igHandle && <p className="muted small">Instagram only delivers a business's message within 24 hours of the person's last message. Outside that, you send it from Instagram and it is recorded here.</p>}
      {!dm && !emailConfigured && contact.email && <p className="muted small"><Link to="/settings#email">Connect your Gmail or Outlook</Link> to send this from your own address without leaving the app.</p>}
      {!reachable && <p className="note note-amber">{dm ? `${contact.name} has no Instagram handle. Add one, or switch to email.` : `${contact.name} has no email address. Add one, or log a call instead.`}</p>}
      {manual && (
        <div className="note note-amber manual-box" role="status">
          <p><strong>Send this one from Instagram.</strong> {manual.reason}</p>
          <div className="row wrap">
            <button type="button" className="btn btn-small" onClick={() => void navigator.clipboard?.writeText(manual.text).then(() => announce('Message copied.'))}>Copy message</button>
            {manual.url && <a className="btn btn-small btn-primary" href={manual.url} target="_blank" rel="noreferrer"><Icon name="instagram" size={16} />Open @{manual.handle} in Instagram</a>}
            <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => resolve('done')}>Mark as sent</button>
          </div>
        </div>
      )}
      <ErrorNote error={act.error} />
      <div className="touch-actions">
        {editing ? <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={() => void act.run('save', async () => { await save(); setEditing(false); await onChanged(); })}>{act.busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          : <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={() => setEditing(true)}>Edit draft</button>}
        <button type="button" className="btn btn-primary btn-large" disabled={!!act.busy || !body.trim() || !reachable} onClick={send}>{act.busy === 'send' ? 'Sending…' : dm ? (direct ? 'Approve & send DM' : 'Copy & open Instagram') : emailConfigured ? 'Approve & send' : 'Approve & open email'}</button>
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
          {dm && contact.email && <><span aria-hidden="true"> · </span><button type="button" className="link-btn muted" disabled={!!act.busy} onClick={() => swap('email')}>Send by email instead</button></>}
          {!dm && contact.igHandle && <><span aria-hidden="true"> · </span><button type="button" className="link-btn muted" disabled={!!act.busy} onClick={() => swap('dm')}>Send as Instagram DM instead</button></>}
        </p>
      )}
    </div>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, Icon, PageHeader, PageState, relTime } from '../ui';

interface Item {
  id: string; kind: 'dm' | 'comment'; from: string; body: string; context: string | null; receivedAt: string; intent: string; priority: number; simple: boolean;
  status: 'new' | 'drafted' | 'sending' | 'replied' | 'dismissed' | 'failed'; draftReply: string | null; replyText: string | null; repliedAt: string | null; autoReplied: boolean;
  lastError: string | null; listingId: string | null; listingTitle: string | null; leadId: string | null;
}
interface Inbox { items: Item[]; counts: { open: number; replied: number }; replyMode: 'off' | 'draft' | 'auto_simple'; connection: { handle: string; simulated: boolean; canInbox: boolean } | null }
const INTENT: Record<string, { label: string; tone: 'red' | 'amber' | 'accent' | 'neutral' | 'green' }> = {
  showing: { label: 'Wants a showing', tone: 'red' }, price: { label: 'Price question', tone: 'amber' }, details: { label: 'Question', tone: 'amber' },
  availability: { label: 'Availability', tone: 'amber' }, praise: { label: 'Kind words', tone: 'green' }, spam: { label: 'Spam', tone: 'neutral' }, other: { label: 'General', tone: 'neutral' },
};
const EVENTS = ['inbox.updated'] as const;

function ItemCard({ item, focus, onChanged }: { item: Item; focus: boolean; onChanged: () => Promise<void> }) {
  const [text, setText] = useState(item.draftReply ?? '');
  const [touched, setTouched] = useState(false);
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (!touched) setText(item.draftReply ?? ''); }, [item.draftReply, touched]);
  useEffect(() => { if (focus) ref.current?.scrollIntoView({ block: 'center' }); }, [focus]);
  const limit = item.kind === 'comment' ? 300 : 1000;
  const open = ['new', 'drafted', 'failed'].includes(item.status);
  const send = () => void act.run('send', async () => { await api(`/api/inbox/${item.id}/reply`, { body: { text } }); announce(`Reply sent to ${item.from}.`); await onChanged(); });
  const redraft = () => void act.run('draft', async () => { setTouched(false); await api(`/api/inbox/${item.id}/draft`, { body: {} }); await onChanged(); });
  const dismiss = () => void act.run('dismiss', async () => { await api(`/api/inbox/${item.id}/dismiss`, { body: {} }); await onChanged(); });
  const intent = INTENT[item.intent] ?? INTENT.other;
  return (
    <li ref={ref} className={`card inbox-item ${focus ? 'is-focus' : ''}`}>
      <header className="inbox-head">
        <span className="inbox-avatar" aria-hidden="true">{(item.from || '?').slice(0, 1).toUpperCase()}</span>
        <div className="inbox-who">
          <p><strong>@{item.from || 'unknown'}</strong> <span className="muted small">· {item.kind === 'dm' ? 'Message' : 'Comment'} · {relTime(item.receivedAt)}</span></p>
          {item.listingTitle && item.listingId && <p className="muted small">About <Link to={`/listings/${item.listingId}`}>{item.listingTitle}</Link></p>}
        </div>
        <div className="row wrap inbox-chips">
          {item.status === 'replied' ? <Chip tone="green" label={item.autoReplied ? 'Answered automatically' : 'Answered'} /> : item.status === 'dismissed' ? <Chip tone="neutral" label="Dismissed" /> : <Chip tone={intent.tone} label={intent.label} />}
          {item.leadId && <Link className="chip chip-accent" to={`/leads?lead=${item.leadId}`}><span className="chip-dot" aria-hidden="true" />Lead</Link>}
        </div>
      </header>
      {item.context && <p className="inbox-context muted small">On your post: {item.context}</p>}
      <p className="inbox-body">{item.body}</p>
      {item.status === 'replied' && <p className="inbox-reply"><span className="muted small">Your reply</span>{item.replyText}</p>}
      {item.status === 'sending' && <p className="muted" role="status">Sending your reply…</p>}
      {open && (
        <div className="inbox-compose">
          <label htmlFor={id} className="muted small">{item.draftReply && !touched ? 'Suggested reply. Edit it before sending if you like.' : 'Your reply'}</label>
          <textarea id={id} rows={3} maxLength={limit} value={text} onChange={(e) => { setText(e.target.value); setTouched(true); }} placeholder="Write a reply" />
          {item.lastError && <p className="note note-red" role="alert">{item.lastError}</p>}
          <ErrorNote error={act.error} />
          <div className="row wrap">
            <button type="button" className="btn btn-primary btn-small" disabled={!!act.busy || !text.trim()} onClick={send}>{act.busy === 'send' ? 'Sending…' : item.kind === 'dm' ? 'Send message' : 'Post reply'}</button>
            <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={redraft}>{act.busy === 'draft' ? 'Writing…' : 'Suggest again'}</button>
            <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={dismiss}>No reply needed</button>
            <span className="muted small inbox-count">{text.length} / {limit}</span>
          </div>
        </div>
      )}
    </li>
  );
}

export function InboxPage() {
  const [params] = useSearchParams();
  const focus = params.get('item');
  const [filter, setFilter] = useState<'open' | 'done'>('open');
  const q = useQuery<Inbox>(`/api/inbox?filter=${focus ? 'all' : filter}`, EVENTS);
  const act = useAction();
  const announce = useAnnounce();
  const [notice, setNotice] = useState<string | null>(null);
  const modeId = useId();
  const sync = (path: string) => void act.run(path, async () => {
    const r = await api<{ added: number; available: boolean; reason?: string }>(path, { body: {} });
    setNotice(r.available ? null : r.reason ?? null);
    announce(r.added ? `${r.added} new ${r.added === 1 ? 'message' : 'messages'}.` : 'Nothing new.');
    await q.reload();
  });
  const setMode = (mode: string) => void act.run('mode', async () => { await api('/api/inbox/mode', { method: 'PUT', body: { mode } }); await q.reload(); });
  return (
    <div className="page">
      <PageHeader title="Inbox" back={{ to: '/today', label: 'Today' }} actions={<button type="button" className="btn" disabled={!!act.busy} onClick={() => sync('/api/inbox/sync')}>{act.busy === '/api/inbox/sync' ? 'Checking…' : 'Check for new'}</button>}>
        <p className="muted">Instagram messages and comments, sorted by urgency, each with a reply ready for you to send.</p>
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(d) => {
        const shown = focus ? d.items : d.items.filter((i) => (filter === 'open' ? !['replied', 'dismissed'].includes(i.status) : ['replied', 'dismissed'].includes(i.status)));
        return (
          <>
            {!d.connection ? <p className="note note-amber">Connect Instagram to bring messages and comments in here. <Link to="/settings#instagram">Open settings</Link></p>
              : (notice || !d.connection.canInbox) && <p className="note note-amber">{notice ?? 'Instagram has not granted access to messages and comments for this connection yet.'} Publishing is not affected. To turn the inbox on, the connection needs the messages and comments permissions, then reconnect in <Link to="/settings#instagram">settings</Link>.</p>}
            <div className="filter-bar">
              <div className="segmented" role="group" aria-label="Filter messages">
                <button type="button" aria-pressed={!focus && filter === 'open'} onClick={() => setFilter('open')}>To answer <span className="count">{d.counts.open}</span></button>
                <button type="button" aria-pressed={!focus && filter === 'done'} onClick={() => setFilter('done')}>Handled</button>
              </div>
              <div className="inbox-mode">
                <label htmlFor={modeId} className="muted small">Replies</label>
                <select id={modeId} value={d.replyMode} disabled={!!act.busy} onChange={(e) => setMode(e.target.value)}>
                  <option value="draft">Draft for me to send</option>
                  <option value="auto_simple">Send simple answers for me</option>
                  <option value="off">Off</option>
                </select>
              </div>
            </div>
            {d.replyMode === 'auto_simple' && <p className="note note-amber">Thank-yous and answers taken straight from a confirmed listing are sent without asking. Showing requests and anything uncertain always wait for you.</p>}
            {d.replyMode === 'off' && <p className="note">The inbox is off. New messages are not brought in.</p>}
            {shown.length === 0 ? (
              <Empty title={filter === 'open' ? 'Nothing to answer' : 'Nothing handled yet'}>
                <p className="muted">{filter === 'open' ? 'New messages and comments are checked every few minutes.' : 'Messages you answer or dismiss are kept here.'}</p>
                {d.connection?.simulated && filter === 'open' && <div className="row center"><button type="button" className="btn" disabled={!!act.busy} onClick={() => sync('/api/inbox/simulate')}><Icon name="plus" size={16} />Add sample messages</button></div>}
              </Empty>
            ) : (
              <ul className="inbox-list">{shown.map((i) => <ItemCard key={i.id} item={i} focus={i.id === focus} onChanged={q.reload} />)}</ul>
            )}
            {d.connection?.simulated && shown.length > 0 && filter === 'open' && <div className="row"><button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => sync('/api/inbox/simulate')}>Add sample messages</button></div>}
          </>
        );
      }}</PageState>
    </div>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, errorText, type Card, type ListingRow, type Message, type RunSummary, type Thread } from './api';
import { useLiveEvent, useQuery, useSession, type Query } from './hooks';
import { Chip, Icon, IconTile, Kbd, relTime } from './ui';
import { runNext } from './pages/Run';
import { isStore, w } from './product';

interface CardCtx { runs: RunSummary[] | undefined; listings: ListingRow[] | undefined; send: (text: string) => void; busy: boolean }
const Ctx = createContext<CardCtx>({ runs: undefined, listings: undefined, send: () => {}, busy: false });

// ---------- cards: every button navigates the main pane; the chat stays where it is ----------
function RunCard({ runId }: { runId: string }) {
  const { runs } = useContext(Ctx);
  const { workspace } = useSession();
  const run = runs?.find((r) => r.id === runId);
  if (!run) return <div className="chat-card">{runs ? <p className="muted">This run is no longer available.</p> : <><span className="sk sk-title" /><span className="sk sk-line" /></>}</div>;
  const next = runNext(run, workspace.timezone);
  const special = next.action && next.action.label !== 'Open run';
  return (
    <div className="chat-card">
      <div className="chat-card-head">
        <IconTile name={run.status === 'needs_attention' ? 'alert' : run.status === 'completed' ? 'check' : 'listings'} tone={['needs_input', 'needs_review'].includes(run.status) ? 'warm' : undefined} />
        <div className="chat-card-title">
          <p className="chat-card-name">{run.listing_title ?? w('Listing')}</p>
          <p className="muted small">{w('Instagram launch')}</p>
        </div>
        <Chip status={run.paused && !['completed', 'cancelled'].includes(run.status) ? 'paused' : run.status} />
      </div>
      <p className="chat-card-next">{next.text}</p>
      <div className="row wrap">
        {special && <Link className="btn btn-primary btn-small" to={next.action!.to}>{next.action!.label}</Link>}
        <Link className={`btn btn-small ${special ? '' : 'btn-primary'}`} to={`/runs/${run.id}`}>Open run</Link>
      </div>
    </div>
  );
}

function MessageCard({ card }: { card: Card }) {
  const { listings, runs, send, busy } = useContext(Ctx);
  switch (card.type) {
    case 'run': return <RunCard runId={card.runId} />;
    case 'runs': return <div className="stack-s">{card.runIds.map((id) => <RunCard key={id} runId={id} />)}</div>;
    case 'listing': {
      const l = listings?.find((x) => x.id === card.listingId);
      const run = runs?.find((r) => r.listing_id === card.listingId && !['completed', 'cancelled'].includes(r.status));
      const f = l?.facts ?? {};
      const line = [f.price && `$${Math.round(f.price).toLocaleString('en-US')}`, f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${f.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
      const place = [f.city, f.state].filter(Boolean).join(', ');
      const extra = (card.suggest ?? []).filter((o) => !/^launch\b/i.test(o.message) || !run);
      return (
        <div className="chat-card chat-listing">
          {l?.cover && <Link to={`/listings/${card.listingId}`} className="chat-listing-cover" aria-label={`Open ${l.title}`}><img src={l.cover} alt="" loading="lazy" /><span className="chat-listing-count">{l.photos} {l.photos === 1 ? 'photo' : 'photos'}</span></Link>}
          <div className="chat-listing-body">
            <div className="chat-card-head">
              <div className="chat-card-title"><p className="chat-card-name">{l?.title ?? w('Listing')}</p><p className="muted small">{place || w('Listing')}</p></div>
              {l && <Chip status={l.status} />}
            </div>
            {line && <p className="chat-listing-facts">{line}</p>}
            <div className="row wrap">
              {l?.status !== 'verified'
                ? <Link className="btn btn-primary btn-small" to={`/listings/${card.listingId}`}>Check and confirm</Link>
                : run
                  ? <Link className="btn btn-primary btn-small" to={`/runs/${run.id}`}>{w('Open its launch')}</Link>
                  : <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => send(`${w('Launch')} ${l.title}`)}>Draft the posts</button>}
              {l?.status === 'verified' && <Link className="btn btn-small" to={`/listings/${card.listingId}`}>{w('Open listing')}</Link>}
              {extra.slice(0, 2).map((o) => <button key={o.message} type="button" className="btn btn-small" disabled={busy} onClick={() => send(o.message)}>{o.label}</button>)}
            </div>
          </div>
        </div>
      );
    }
    case 'choices': return <div className="row wrap">{card.options.map((o) => <button key={o.message} type="button" className="btn btn-small" disabled={busy} onClick={() => send(o.message)}>{o.label}</button>)}</div>;
    case 'link': return <div className="row wrap"><Link className="btn btn-small" to={card.to}>{card.label}</Link>{((card as any).options as { label: string; message: string }[] | undefined)?.map((o) => <button key={o.message} type="button" className="btn btn-small" disabled={busy} onClick={() => send(o.message)}>{o.label}</button>)}</div>;
    case 'manual': return <div className="chat-card chat-card-dashed"><p className="eyebrow">Left for you to handle</p><p>{card.text}</p></div>;
    default: return null;
  }
}

// ---------- previous chats ----------
export function ThreadList({ threads, threadId, onSelect, onNew, onClose, onSearch }: { threads: Query<Thread[]>; threadId: string | null; onSelect: (id: string) => void; onNew: () => void; onClose?: () => void; onSearch: () => void }) {
  const rows = threads.data;
  return (
    <aside className="threads" aria-label="Previous chats">
      <div className="threads-top">
        <button type="button" className="search-pill" aria-haspopup="dialog" onClick={onSearch}>
          <Icon name="search" size={17} /><span className="search-pill-text">Search everything</span><Kbd>Ctrl K</Kbd>
        </button>
        {onClose && <button type="button" className="icon-btn" aria-label="Close previous chats" onClick={onClose}><Icon name="close" size={18} /></button>}
      </div>
      <button type="button" className="btn btn-block new-chat" onClick={onNew}><Icon name="plus" size={16} />New chat</button>
      {threads.data === undefined && !threads.error && <div className="thread-skeleton" role="status" aria-label="Loading chats"><span className="sk sk-line" /><span className="sk sk-line" /><span className="sk sk-line" /></div>}
      {threads.data?.length === 0 && <p className="muted threads-empty">Your chats with Shebly show up here.</p>}
      <ul>
        {rows?.map((t) => (
          <li key={t.id}>
            <button type="button" className={`thread-row ${t.id === threadId ? 'is-active' : ''}`} aria-current={t.id === threadId ? 'true' : undefined} onClick={() => onSelect(t.id)}>
              <IconTile name="chat" />
              <span className="thread-title">{t.title}</span>
              <span className="thread-date">{relTime(t.updated_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

// ---------- chat pane ----------
interface ChatProps {
  threads: Query<Thread[]>; threadId: string | null; setThreadId: (id: string | null) => void; onNew: () => void;
  inputRef: RefObject<HTMLTextAreaElement>; chatsOpen: boolean; toggleChats: () => void; onCollapse?: () => void; onHide?: () => void;
}

export function ChatPane({ threads, threadId, setThreadId, onNew, inputRef, chatsOpen, toggleChats, onCollapse, onHide }: ChatProps) {
  const { me } = useSession();
  const runs = useQuery<RunSummary[]>('/api/runs', ['run.updated', 'delivery.updated', 'step.updated']);
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const thread = useQuery<{ thread: Thread; messages: Message[] }>(threadId ? `/api/threads/${threadId}` : null, ['message.created'], (e) => e.data.threadId === threadId);

  // What you were typing survives a reload or coming back later.
  const [text, setTextState] = useState(() => { try { return localStorage.getItem('composer-draft') ?? ''; } catch { return ''; } });
  const setText = useCallback((v: string | ((cur: string) => string)) => setTextState((cur) => {
    const next = typeof v === 'function' ? v(cur) : v;
    try { if (next) localStorage.setItem('composer-draft', next); else localStorage.removeItem('composer-draft'); } catch { /* storage unavailable */ }
    return next;
  }), []);
  const [sending, setSending] = useState<{ threadId: string | null; text: string; base: number } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [placeholder, setPlaceholder] = useState(w('Ask Shebly to launch a listing'));
  const endRef = useRef<HTMLDivElement>(null);
  const reloadThread = useRef(thread.reload); reloadThread.current = thread.reload;
  const reloadThreads = threads.reload;

  useLiveEvent((e) => { if (e.name === 'assistant.progress' && sending && e.data.threadId === sending.threadId && typeof e.data.text === 'string') setProgress(e.data.text); });
  // A thread that no longer exists (deleted workspace data, stale id) falls back to a new chat.
  useEffect(() => { if (thread.error && !thread.data && (thread.error as any).status === 404) setThreadId(null); }, [thread.error, thread.data, setThreadId]);

  const messages = thread.data?.messages ?? [];
  const count = messages.length;
  const location = useLocation();
  const navigate = useNavigate();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;
  const send = useCallback(async (raw: string) => {
    const t = raw.trim();
    if (!t || sending) return;
    setSendError(null); setProgress(null);
    let id = threadId;
    try {
      if (!id) {
        setSending({ threadId: null, text: t, base: 0 });
        id = (await api<Thread>('/api/threads', { method: 'POST' })).id;
        setThreadId(id);
      }
      setSending({ threadId: id, text: t, base: threadId ? count : 0 });
      // Shebly is told which page is open, so "pause this" or "make post 2 shorter" means the thing on screen.
      const reply = await api<Message>(`/api/threads/${id}/messages`, { body: { text: t, context: { path: pathRef.current } } });
      const c = reply.card as { type?: string; to?: string; auto?: boolean } | null;
      if (c?.type === 'link' && c.auto && c.to) navigate(c.to);
    } catch (e) {
      setSendError(errorText(e)); setText((cur) => cur || t);
    } finally {
      await Promise.all([reloadThread.current(), reloadThreads()]);
      setSending(null); setProgress(null);
    }
  }, [sending, threadId, count, setThreadId, reloadThreads]);

  const showPending = !!sending && (sending.threadId === threadId || sending.threadId === null) && count <= sending.base;
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [count, showPending, progress, threadId]);
  useEffect(() => { const el = inputRef.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; } }, [text, inputRef]);

  const submit = (e?: FormEvent) => { e?.preventDefault(); if (!text.trim() || sending) return; const t = text; setText(''); void send(t); };
  // Suggestions follow the page that is open beside the chat.
  const say = (label: string, icon: string, message = label) => ({ label, icon, run: () => void send(message) });
  const path = location.pathname;
  const chips = /^\/runs\/[^/]+/.test(path) ? [
    say('Where is this run?', 'today', "What's the status?"),
    { label: 'Change a caption', icon: 'review', run: () => { setText('Make post 1 '); inputRef.current?.focus(); } },
    say('Pause this run', 'alert', 'pause'),
  ] : /^\/listings\/[^/]+/.test(path) ? [
    say(w('Launch this listing'), 'listings', 'launch'),
    say('What needs me?', 'today'),
    { label: w('Paste a listing link'), icon: 'external', run: () => { setPlaceholder(w('Paste the listing link here')); inputRef.current?.focus(); } },
  ] : [
    { label: w('Launch a listing'), icon: 'listings', run: () => { setText(isStore() ? 'Drop ' : w('Launch ')); inputRef.current?.focus(); } },
    say('What needs me?', 'today'),
    { label: w('Paste a listing link'), icon: 'external', run: () => { setPlaceholder(w('Paste the listing link here')); inputRef.current?.focus(); } },
  ];
  const empty = !threadId || (thread.data !== undefined && count === 0 && !sending);
  const title = threadId ? thread.data?.thread.title ?? threads.data?.find((t) => t.id === threadId)?.title ?? 'Chat' : 'New chat';

  return (
    <Ctx.Provider value={{ runs: runs.data, listings: listings.data, send: (t) => void send(t), busy: !!sending }}>
      <section className={`chat ${empty && !showPending ? 'is-empty' : ''}`} aria-label="Chat with Shebly">
        <header className="chat-head">
          <button type="button" className="icon-btn" aria-label={chatsOpen ? 'Hide previous chats' : 'Show previous chats'} aria-expanded={chatsOpen} onClick={toggleChats}><Icon name="sidebar" /></button>
          <h2 className="chat-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="New chat" title="New chat" onClick={onNew}><Icon name="plus" /></button>
          {onHide && <button type="button" className="icon-btn" aria-label="Minimize the chat and work in the app" title="Minimize chat (Ctrl or Cmd + J)" onClick={onHide}><Icon name="left" /></button>}
          {onCollapse && <button type="button" className="icon-btn" aria-label="Close the app panel and show only the chat" title="Close the app panel, show only the chat" onClick={onCollapse}><Icon name="close" /></button>}
        </header>

        <div className="chat-scroll">
          {empty && !showPending ? (
            <div className="chat-empty">
              <IconTile name="chat" tone="warm" />
              <p className="chat-empty-title">What should Shebly handle, {me.user.name.split(' ')[0]}?</p>
              <p className="muted">{w('Name a listing to launch or paste a listing link. Shebly drafts three Instagram posts, you approve them once, and they publish on schedule.')}</p>
            </div>
          ) : (
            <div className="chat-msgs">
              {thread.data === undefined && !thread.error && threadId && !sending && <div role="status" aria-label="Loading chat" className="stack-s"><span className="sk sk-line" /><span className="sk sk-block" /></div>}
              {thread.error && !thread.data ? <p className="note note-red" role="alert">{errorText(thread.error)}</p> : null}
              {messages.map((m) => (
                <div key={m.id} className={`msg msg-${m.role}`}>
                  <span className="sr-only">{m.role === 'user' ? 'You: ' : 'Shebly: '}</span>
                  {m.role === 'assistant' && <p className="msg-who" aria-hidden="true">Shebly</p>}
                  <div className="msg-text">{m.content}</div>
                  {m.card && <div className="msg-card"><MessageCard card={m.card} /></div>}
                </div>
              ))}
              {showPending && <div className="msg msg-user is-pending"><div className="msg-text">{sending!.text}</div></div>}
              {sending && <p className="working" role="status"><span className="working-dot" aria-hidden="true" />{progress ?? 'Working'}…</p>}
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="chat-foot">
          {sendError && <p className="note note-red" role="alert">{sendError}</p>}
          <form className="composer" onSubmit={submit}>
            <label htmlFor="composer" className="sr-only">Message Shebly</label>
            <textarea id="composer" ref={inputRef} rows={2} placeholder={placeholder} value={text} maxLength={4000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
            <div className="composer-row">
              <div className="composer-chips" role="group" aria-label="Suggestions">
                {chips.map((c) => <button key={c.label} type="button" className="chip-btn" disabled={!!sending} onClick={c.run}><Icon name={c.icon} size={15} />{w(c.label)}</button>)}
              </div>
              <button type="submit" className="send-btn" aria-label="Send message" disabled={!!sending || !text.trim()}><Icon name="send" size={18} /></button>
            </div>
          </form>
          <p className="composer-hint"><Kbd>Enter</Kbd> to send / <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> for a new line</p>
        </div>
      </section>
    </Ctx.Provider>
  );
}

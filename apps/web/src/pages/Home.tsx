import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText, type Card, type ListingRow, type Message, type RunSummary, type Thread } from '../api';
import { useLiveEvent, useMedia, useQuery, useSession } from '../hooks';
import { Chip, Icon, fmtDay } from '../ui';
import { RunView, runNext } from './Run';

interface ChatCtx { runs: RunSummary[] | undefined; listings: ListingRow[] | undefined; openRun: (id: string) => void; send: (text: string) => void; busy: boolean }
const Ctx = createContext<ChatCtx>({ runs: undefined, listings: undefined, openRun: () => {}, send: () => {}, busy: false });

// A message typed into a brand-new chat is handed over to the thread route once the thread exists.
let handoff: { threadId: string; text: string } | null = null;

function RunCard({ runId }: { runId: string }) {
  const { runs, openRun } = useContext(Ctx);
  const { workspace } = useSession();
  const run = runs?.find((r) => r.id === runId);
  if (!run) return <div className="card chat-card"><p className="muted">{runs ? 'This run is no longer available.' : 'Loading run…'}</p></div>;
  const next = runNext(run, workspace.timezone);
  const inline = next.action && next.action.label !== 'Open run';
  return (
    <div className="card chat-card run-card">
      <div className="run-card-head">
        <div>
          <p className="eyebrow">Instagram launch</p>
          <p className="run-card-title">{run.listing_title ?? 'Listing'}</p>
        </div>
        <Chip status={run.paused && !['completed', 'cancelled'].includes(run.status) ? 'paused' : run.status} />
      </div>
      <p className="run-card-next">{next.text}</p>
      <div className="row wrap">
        {inline
          ? <><Link className="btn btn-primary btn-small" to={next.action!.to}>{next.action!.label}</Link><button type="button" className="btn btn-small" onClick={() => openRun(run.id)}>Open run</button></>
          : <button type="button" className="btn btn-primary btn-small" onClick={() => openRun(run.id)}>Open run</button>}
      </div>
    </div>
  );
}

function MessageCard({ card }: { card: Card }) {
  const { listings, send, busy } = useContext(Ctx);
  switch (card.type) {
    case 'run': return <RunCard runId={card.runId} />;
    case 'runs': return <div className="stack-s">{card.runIds.map((id) => <RunCard key={id} runId={id} />)}</div>;
    case 'listing': {
      const l = listings?.find((x) => x.id === card.listingId);
      return (
        <div className="card chat-card run-card">
          <div className="run-card-head">
            <div><p className="eyebrow">Listing</p><p className="run-card-title">{l?.title ?? 'Listing'}</p></div>
            {l && <Chip status={l.status} />}
          </div>
          <div className="row"><Link className="btn btn-primary btn-small" to={`/listings/${card.listingId}`}>{l?.status === 'verified' ? 'Open listing' : 'Verify listing'}</Link></div>
        </div>
      );
    }
    case 'choices': return <div className="row wrap choices">{card.options.map((o) => <button key={o.message} type="button" className="btn btn-small" disabled={busy} onClick={() => send(o.message)}>{o.label}</button>)}</div>;
    case 'link': return <div className="row"><Link className="btn btn-small" to={card.to}>{card.label}</Link></div>;
    case 'manual': return <div className="card chat-card manual-card"><p className="eyebrow">Left for you to handle</p><p>{card.text}</p></div>;
    default: return null;
  }
}

function Composer({ onSend, busy, autoFocus, value, setValue, inputRef }: { onSend: (t: string) => void; busy: boolean; autoFocus?: boolean; value: string; setValue: (v: string) => void; inputRef: React.RefObject<HTMLTextAreaElement> }) {
  const submit = (e?: FormEvent) => { e?.preventDefault(); const t = value.trim(); if (!t || busy) return; onSend(t); setValue(''); };
  useEffect(() => { const el = inputRef.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; } }, [value, inputRef]);
  return (
    <form className="composer" onSubmit={submit}>
      <label htmlFor="composer" className="sr-only">Message Shebly</label>
      <textarea id="composer" ref={inputRef} rows={1} autoFocus={autoFocus} placeholder="Ask Shebly to launch a listing" value={value} maxLength={4000}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
      <button type="submit" className="btn btn-primary composer-send" aria-label="Send message" disabled={busy || !value.trim()}><Icon name="send" size={18} /></button>
    </form>
  );
}

export function Home({ history }: { history?: boolean }) {
  const { threadId } = useParams();
  const navigate = useNavigate();
  const { me } = useSession();
  const wide = useMedia('(min-width: 1100px)');
  const mobile = useMedia('(max-width: 799px)');

  const threads = useQuery<Thread[]>('/api/threads', ['message.created']);
  const runs = useQuery<RunSummary[]>('/api/runs', ['run.updated', 'delivery.updated', 'step.updated']);
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const thread = useQuery<{ thread: Thread; messages: Message[] }>(threadId ? `/api/threads/${threadId}` : null, ['message.created'], (e) => e.data.threadId === threadId);

  const [text, setText] = useState('');
  const [sending, setSending] = useState<{ threadId: string | null; text: string; base: number } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [paneRun, setPaneRun] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const reloadThread = thread.reload, reloadThreads = threads.reload;

  useLiveEvent((e) => { if (e.name === 'assistant.progress' && sending && e.data.threadId === sending.threadId && typeof e.data.text === 'string') setProgress(e.data.text); });

  const post = useCallback(async (id: string, t: string, base: number) => {
    setSending({ threadId: id, text: t, base }); setProgress(null); setSendError(null);
    try { await api(`/api/threads/${id}/messages`, { body: { text: t } }); }
    catch (e) { setSendError(errorText(e)); setText((cur) => cur || t); }
    finally { await Promise.all([reloadThread(), reloadThreads()]); setSending(null); setProgress(null); }
  }, [reloadThread, reloadThreads]);

  const send = useCallback((t: string) => {
    if (sending) return;
    if (threadId) { void post(threadId, t, thread.data?.messages.length ?? 0); return; }
    setSending({ threadId: null, text: t, base: 0 }); setSendError(null);
    api<Thread>('/api/threads', { method: 'POST' })
      .then((th) => { handoff = { threadId: th.id, text: t }; setSending(null); navigate(`/c/${th.id}`); })
      .catch((e) => { setSendError(errorText(e)); setText(t); setSending(null); });
  }, [sending, threadId, post, thread.data, navigate]);

  useEffect(() => {
    if (threadId && handoff?.threadId === threadId) { const t = handoff.text; handoff = null; void post(threadId, t, 0); }
    setPaneRun(null);
  }, [threadId, post]);

  const messages = thread.data?.messages ?? [];
  const showPending = !!sending && sending.threadId === (threadId ?? null) && messages.length <= sending.base;
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length, showPending, progress]);

  const openRun = useCallback((id: string) => { if (wide) setPaneRun(id); else navigate(`/runs/${id}`); }, [wide, navigate]);
  useEffect(() => { if (!wide) setPaneRun(null); }, [wide]);

  const firstListing = listings.data?.[0]?.title;
  const suggestions = [
    { label: firstListing ? `Launch ${firstListing}` : 'Launch 12 Oak Street', run: () => (firstListing ? send(`Launch ${firstListing}`) : (setText('Launch 12 Oak Street'), inputRef.current?.focus())) },
    { label: 'What needs me?', run: () => send('What needs me?') },
    { label: 'Paste a listing link', run: () => { setText(''); inputRef.current?.focus(); if (inputRef.current) inputRef.current.placeholder = 'Paste the listing link here'; } },
  ];

  const showList = !mobile || !!history;
  const showChat = !mobile || !history;
  const empty = !threadId;
  const ctx: ChatCtx = { runs: runs.data, listings: listings.data, openRun, send, busy: !!sending };

  return (
    <Ctx.Provider value={ctx}>
      <div className={`home ${paneRun ? 'has-pane' : ''}`}>
        {showList && (
          <aside className="threads" aria-label="Chat history">
            <div className="threads-head">
              <h2>Chats</h2>
              <Link to="/" className="btn btn-small" onClick={() => inputRef.current?.focus()}><Icon name="plus" size={16} />New chat</Link>
            </div>
            {threads.data && threads.data.length === 0 && <p className="muted threads-empty">Your chats with Shebly show up here.</p>}
            <ul>
              {threads.data?.map((t) => (
                <li key={t.id}>
                  <Link to={`/c/${t.id}`} className={`thread-link ${t.id === threadId ? 'is-active' : ''}`} aria-current={t.id === threadId ? 'page' : undefined}>
                    <span className="thread-title">{t.title}</span>
                    <span className="thread-date">{fmtDay(t.updated_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {showChat && (
          <section className="chat" aria-label="Chat with Shebly">
            {mobile && empty && (
              <div className="chat-mobile-head"><Link to="/chats" className="btn btn-small"><Icon name="history" size={16} />Chats</Link></div>
            )}
            {empty ? (
              <div className="chat-empty">
                <h1>What should Shebly handle, {me.user.name.split(' ')[0]}?</h1>
                <Composer onSend={send} busy={!!sending} autoFocus={!mobile} value={text} setValue={setText} inputRef={inputRef} />
                {sendError && <p className="note note-red" role="alert">{sendError}</p>}
                <div className="suggestions" role="group" aria-label="Suggestions">
                  {suggestions.map((s) => <button key={s.label} type="button" className="suggestion" disabled={!!sending} onClick={s.run}>{s.label}</button>)}
                </div>
              </div>
            ) : (
              <>
                <div className="chat-scroll">
                  <div className="chat-col">
                    <h1 className="sr-only">{thread.data?.thread.title ?? 'Chat'}</h1>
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
                </div>
                <div className="chat-foot">
                  <div className="chat-col">
                    {sendError && <p className="note note-red" role="alert">{sendError}</p>}
                    <Composer onSend={send} busy={!!sending} value={text} setValue={setText} inputRef={inputRef} />
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {paneRun && wide && (
          <aside className="side-pane" aria-label="Run details">
            <RunView runId={paneRun} inPane onClose={() => setPaneRun(null)} />
          </aside>
        )}
      </div>
    </Ctx.Provider>
  );
}

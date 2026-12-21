import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, type ListingRow, type Notification, type RunSummary, type Thread } from './api';
import { useAnnounce, useLiveEvent, useMedia, useQuery, useSession } from './hooks';
import { ChatPane, ThreadList } from './Chat';
import { Palette, type Command } from './Palette';
import { Icon, Kbd, fmtInstant } from './ui';
import { BugReport } from './BugReport';
import { Breadcrumbs } from './Breadcrumbs';
import { isStore, hidden, product, w } from './product';

const isToday = (p: string) => p.startsWith('/today') || p.startsWith('/runs');
const NAV: { to: string; label: string; mobileLabel?: string; icon: string; mobileIcon?: string; match: (p: string) => boolean }[] = [
  { to: '/chat', label: 'Home', mobileLabel: 'Chat', icon: 'home', mobileIcon: 'chat', match: (p: string) => p === '/chat' || p === '/' },
  { to: '/today', label: 'Daily plan', mobileLabel: 'Plan', icon: 'plan', match: isToday },
  { to: '/listings', label: w('Listings'), icon: 'listings', match: (p: string) => p.startsWith('/listings') },
  { to: '/inbox', label: 'Inbox', icon: 'inbox', match: (p: string) => p.startsWith('/inbox') || p.startsWith('/engage') || p.startsWith('/insights') },
  { to: '/drafts', label: 'Reply drafts', mobileLabel: 'Drafts', icon: 'drafts', match: (p: string) => p.startsWith('/drafts') },
  { to: '/leads', label: w('Lead capture'), mobileLabel: w('Leads'), icon: 'capture', match: (p: string) => p.startsWith('/leads') },
  { to: '/content', label: 'Content', icon: 'content', match: (p: string) => p.startsWith('/content') || p.startsWith('/profile') || p.startsWith('/runs') || p.startsWith('/create') },
  { to: '/reports', label: 'Reports', icon: 'reports', match: (p: string) => p.startsWith('/reports') },
  { to: '/automations', label: 'Automations', icon: 'bolt', match: (p: string) => p.startsWith('/automations') },
  { to: '/clients', label: w('Clients'), icon: 'leads', match: (p: string) => p.startsWith('/clients') },
  { to: '/settings', label: 'Settings', icon: 'settings', match: (p: string) => p.startsWith('/settings') },
];

function backFor(path: string): { to: string; label: string } | null {
  if (/^\/runs\/[^/]+\/review/.test(path)) return { to: path.replace(/\/review.*$/, ''), label: 'Run' };
  if (path.startsWith('/runs/')) return { to: '/today', label: 'Today' };
  if (path === '/runs') return { to: '/today', label: 'Today' };
  if (path.startsWith('/listings/')) return { to: '/listings', label: 'Listings' };
  return null;
}
const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

export function Shell() {
  const { me, workspace } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const announce = useAnnounce();
  const mobile = useMedia('(max-width: 899px)');
  const wide = useMedia('(min-width: 1200px)');

  // ---------- chat: one selected thread, kept across every route ----------
  const threadKey = `thread:${workspace.id}`;
  const threads = useQuery<Thread[]>('/api/threads', ['message.created']);
  const [threadId, setThreadIdState] = useState<string | null>(() => stored(threadKey));
  const setThreadId = useCallback((id: string | null) => { setThreadIdState(id); store(threadKey, id); }, [threadKey]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [chatsPinned, setChatsPinned] = useState(() => stored('chats') !== 'closed');
  const [chatsDrawer, setChatsDrawer] = useState(false);
  const chatsOpen = wide ? chatsPinned : chatsDrawer;
  const toggleChats = () => { if (wide) { setChatsPinned((v) => { store('chats', v ? 'closed' : 'open'); return !v; }); } else setChatsDrawer((v) => !v); };
  const focusComposer = useCallback(() => window.setTimeout(() => inputRef.current?.focus(), 0), []);
  const newChat = useCallback(() => { setThreadId(null); setChatsDrawer(false); if (mobile) navigate('/chat'); focusComposer(); }, [setThreadId, mobile, navigate, focusComposer]);
  const selectThread = (id: string) => { setThreadId(id); setChatsDrawer(false); };
  useEffect(() => { if (wide) setChatsDrawer(false); }, [wide]);
  useEffect(() => { if (pathname === '/chat' && !mobile) focusComposer(); }, [pathname, mobile, focusComposer]);

  // ---------- notifications ----------
  const [open, setOpen] = useState(false);
  const [bug, setBug] = useState(false);
  const bellRef = useRef<HTMLButtonElement>(null);
  const mobileBellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const notes = useQuery<Notification[]>('/api/notifications', ['notification.created', 'run.updated', 'delivery.updated']);
  const unread = notes.data?.filter((n) => n.state === 'unread').length ?? 0;
  useLiveEvent((e) => { if (e.name === 'notification.created' && e.data.title) announce(`New notification: ${e.data.title}`); });
  useEffect(() => { setOpen(false); }, [pathname]);
  // The notifications page marks things read; keep the bell count in step with it.
  const reloadNotes = notes.reload;
  useEffect(() => {
    const on = () => void reloadNotes();
    window.addEventListener('notifications-changed', on);
    return () => window.removeEventListener('notifications-changed', on);
  }, [reloadNotes]);
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); (bellRef.current?.offsetParent ? bellRef.current : mobileBellRef.current)?.focus(); } };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !bellRef.current?.contains(t) && !mobileBellRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);
  const openNote = async (n: Notification) => {
    setOpen(false);
    if (n.state === 'unread') { try { await api(`/api/notifications/${n.id}/read`, { method: 'POST' }); } catch { /* still navigate */ } void notes.reload(); }
    if (n.link) navigate(n.link);
  };

  // ---------- command palette ----------
  const [palette, setPalette] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); window.dispatchEvent(new Event('toggle-chat')); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The app pane is closed on the landing page: a new session starts with just the chat.
  // A store's home is the new app shell, served under /crm/. The chat stays reachable at /chat.
  const toNew = isStore() && pathname === '/';
  useEffect(() => { if (toNew) window.location.replace('/crm/'); }, [toNew]);
  const onChat = pathname === '/chat' || pathname === '/';
  const showChat = !mobile || onChat;
  const showMain = !onChat;
  // The chat can be tucked away to work in the app alone. Going Home always brings it back.
  const [chatHidden, setChatHiddenState] = useState(() => stored('chatHidden') === '1');
  const setChatHidden = useCallback((v: boolean) => { setChatHiddenState(v); store('chatHidden', v ? '1' : null); }, []);
  useEffect(() => { if (onChat && chatHidden) setChatHidden(false); }, [onChat, chatHidden, setChatHidden]);
  const appOnly = !mobile && !onChat && chatHidden;
  const showChatAgain = () => { setChatHidden(false); focusComposer(); };
  useEffect(() => {
    const onToggle = () => { if (mobile || onChat) return; if (chatHidden) { setChatHidden(false); focusComposer(); } else setChatHidden(true); };
    window.addEventListener('toggle-chat', onToggle);
    return () => window.removeEventListener('toggle-chat', onToggle);
  }, [mobile, onChat, chatHidden, setChatHidden, focusComposer]);
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const runs = useQuery<RunSummary[]>('/api/runs', ['run.updated', 'delivery.updated']);
  const commands = useMemo<Command[]>(() => {
    const ls = listings.data ?? [], rs = runs.data ?? [], ts = threads.data ?? [];
    const needs = rs.filter((r) => ['needs_input', 'needs_review', 'needs_attention'].includes(r.status)).length;
    const live = rs.filter((r) => ['running', 'scheduled'].includes(r.status)).length;
    const words = (s: string) => s.replace(/_/g, ' ');
    const all: Command[] = [
      { id: 'home', group: 'Go to', label: 'Home', sub: 'Just the chat with Shebly', icon: 'home', detail: 'Closes the app panel and gives the chat the whole stage.', run: () => navigate('/chat') },
      { id: 'today', group: 'Go to', label: 'Today', sub: needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you` : 'What needs you, what is running', icon: 'today', detail: 'Your current priority, runs in progress and what finished this week.', stats: [['Need you', String(needs)], ['Running', String(live)], ['All runs', String(rs.length)]], run: () => navigate('/today') },
      { id: 'listings', group: 'Go to', label: 'Listings', sub: `${ls.length} ${w(ls.length === 1 ? 'listing' : 'listings')}`, icon: 'listings', detail: w('Every listing with its facts, photos and confirmation status.'), stats: [['Confirmed', String(ls.filter((l) => l.status === 'verified').length)], ['Waiting to confirm', String(ls.filter((l) => l.status !== 'verified').length)]], run: () => navigate('/listings') },
      { id: 'inbox', group: 'Go to', label: 'Inbox', sub: 'Instagram messages and comments', icon: 'inbox', detail: 'Messages and comments sorted by urgency, each with a reply ready to send.', run: () => navigate('/inbox') },
      { id: 'leads', group: 'Go to', label: 'Leads', sub: w('People who asked about a home'), icon: 'leads', detail: w('Every lead with contact details, status and a follow-up ready to send.'), run: () => navigate('/leads') },
      { id: 'pages', group: 'Go to', label: w('Buyer pages'), sub: w('Link in bio, listing pages, quiz, guide'), icon: 'external', detail: w('Public pages that collect leads from your Instagram audience.'), run: () => navigate('/leads?tab=pages') },
      { id: 'drafts', group: 'Go to', label: 'Reply drafts', sub: 'Review replies before they go out', icon: 'drafts', detail: 'Each suggested reply with the reason behind it. Shorten it, warm it up, then approve and send.', run: () => navigate('/drafts') },
      { id: 'content', group: 'Go to', label: 'Content', sub: 'Posts, calendar and recurring series', icon: 'content', detail: 'Every post, the publishing calendar and the series that repeat.', run: () => navigate('/content') },
      { id: 'automations', group: 'Go to', label: 'Automations', sub: 'Auto-send templates', icon: 'bolt', detail: 'Pick the replies that may go out without review when a message matches a keyword.', run: () => navigate('/automations') },
      { id: 'changes', group: 'Go to', label: w('Listing changes'), sub: 'Price and status changes at the source', icon: 'listings', detail: w('Changes noticed on the original listing pages, and the posts they affect.'), run: () => navigate('/listings/changes') },
      { id: 'clients', group: 'Go to', label: w('Clients overview'), sub: 'Follow-ups, showings and deadlines this week', icon: 'leads', detail: w('Your client work at a glance.'), run: () => navigate('/clients') },
      { id: 'crm', group: 'Go to', label: w('CRM nurture'), sub: 'Contacts and the next touch for each', icon: 'leads', detail: 'Follow-ups drafted for you and sent when you approve them.', run: () => navigate('/clients/nurture') },
      { id: 'packs', group: 'Go to', label: 'Seller packs', sub: w('Listing presentations with your comparables'), icon: 'doc', detail: 'The home, a range from your comparables, the marketing plan and a checklist.', run: () => navigate('/clients/packs') },
      { id: 'showings', group: 'Go to', label: 'Buyer showings', sub: 'Tours, confirmations and itineraries', icon: 'plan', detail: 'Plan a tour, confirm each stop and share the itinerary.', run: () => navigate('/clients/showings') },
      { id: 'transactions', group: 'Go to', label: 'Transactions', sub: 'Contract to close', icon: 'content', detail: 'Deadlines, documents and people for every deal.', run: () => navigate('/clients/transactions') },
      { id: 'postclose', group: 'Go to', label: 'Post-close follow-up', sub: w('Care plans for past clients'), icon: 'review', detail: w('Welcome home, check-ins, a review request and the home anniversary.'), run: () => navigate('/clients/post-close') },
      { id: 'team', group: 'Go to', label: 'Team & roles', sub: 'Members, roles and permissions', icon: 'capture', detail: 'Invite people and decide what each can see and do.', run: () => navigate('/clients/team') },
      { id: 'reports', group: 'Go to', label: 'Reports', sub: 'Weekly summary', icon: 'reports', detail: w('Posts, messages and leads for each week, with a short written summary.'), run: () => navigate('/reports') },
      { id: 'runs', group: 'Go to', label: 'Runs', sub: `${rs.length} ${rs.length === 1 ? 'run' : 'runs'} in the history`, icon: 'history', detail: w('Every Instagram launch, with its status, what it needs next and how many posts are published.'), stats: [['Need you', String(needs)], ['Running', String(live)], ['All runs', String(rs.length)]], run: () => navigate('/runs') },
      { id: 'notifications-page', group: 'Go to', label: 'Notifications', sub: unread ? `${unread} unread` : 'Everything Shebly has flagged', icon: 'bell', detail: 'The full inbox of notifications, including the ones already handled.', run: () => navigate('/notifications') },
      { id: 'profile', group: 'Go to', label: 'Profile', sub: 'Published and upcoming posts', icon: 'profile', detail: 'Your Instagram grid, with upcoming posts marked at their scheduled time.', run: () => navigate('/profile') },
      { id: 'settings', group: 'Go to', label: 'Settings', sub: 'Workspace, Instagram, publishing', icon: 'settings', detail: 'Brand, the Instagram connection, pausing, notifications, usage and privacy.', run: () => navigate('/settings') },
      { id: 'new-chat', group: 'Actions', label: 'New chat', sub: 'Start fresh with Shebly', icon: 'chat', detail: 'Opens an empty chat and puts the cursor in the composer.', run: newChat },
      ...(!mobile && !onChat ? [{ id: 'toggle-chat', group: 'Actions', label: chatHidden ? 'Expand the chat' : 'Minimize the chat', sub: chatHidden ? 'Bring Shebly back beside the app' : 'Work in the app on its own', icon: 'sidebar', detail: 'Tucks the chat away or brings it back. Home always shows the chat.', run: () => setChatHidden(!chatHidden) } as Command] : []),
      { id: 'add-listing', group: 'Actions', label: w('Add listing'), sub: 'Paste a link or enter facts', icon: 'plus', detail: w('Opens the add listing form on the Listings page.'), run: () => navigate('/listings?add=1') },
      { id: 'connect', group: 'Actions', label: 'Connect Instagram', sub: 'Account and publishing access', icon: 'external', detail: 'Opens the Instagram section of Settings, where the account is connected and checked.', run: () => navigate('/settings#instagram') },
      { id: 'pause', group: 'Actions', label: 'Pause or resume publishing', sub: 'Hold every scheduled post', icon: 'alert', detail: 'Opens the Publishing section of Settings. Pausing holds scheduled posts until you resume.', run: () => navigate('/settings#publishing') },
      { id: 'bug', group: 'Actions', label: 'Report a problem', sub: `Tell the ${product().name} team what went wrong`, icon: 'alert', detail: 'Sends a short report with the page you are on.', run: () => setBug(true) },
      ...(me.admin ? [{ id: 'admin', group: 'Actions', label: 'Open admin', sub: 'People, workspaces, cost and sign-up', icon: 'settings', detail: 'Only you and the other operators can see this.', run: () => { window.location.assign('/admin'); } }] : []),
      { id: 'notifications', group: 'Actions', label: 'Open notifications', sub: unread ? `${unread} unread` : 'Nothing unread', icon: 'bell', detail: 'Shows what Shebly has flagged for you.', run: () => setOpen(true) },
      ...ls.map((l): Command => ({ id: `l-${l.id}`, group: 'Listings', label: l.title, sub: l.status === 'verified' ? 'Confirmed' : 'Waiting to confirm', icon: 'listings', detail: w('Open this listing to see its facts and photos, or to launch it.'), stats: [['Photos', String(l.photos)], ['Status', l.status === 'verified' ? 'Confirmed' : 'Not confirmed']], run: () => navigate(`/listings/${l.id}`) })),
      ...rs.map((r): Command => ({ id: `r-${r.id}`, group: 'Runs', label: r.listing_title ?? 'Run', sub: r.next_action ?? words(r.status), icon: 'review', detail: 'Open this run to see its posts, schedule, live links and timeline.', stats: [['Status', words(r.status)], ['Published', `${r.published} of 3`]], run: () => navigate(`/runs/${r.id}`) })),
      ...ts.map((t): Command => ({ id: `t-${t.id}`, group: 'Chats', label: t.title, sub: 'Chat with Shebly', icon: 'chat', detail: 'Reopen this conversation.', run: () => { setThreadId(t.id); setChatsDrawer(false); if (mobile) navigate('/chat'); } })),
    ];
    const gone: Record<string, string> = { showings: 'showings', transactions: 'transactions', packs: 'packs', postclose: 'post-close' };
    return all.filter((c) => !(c.id in gone && hidden(gone[c.id]))).map((c) => ({ ...c, label: w(c.label), sub: w(c.sub), detail: w(c.detail) }));
  }, [navigate, newChat, listings.data, runs.data, threads.data, unread, mobile, setThreadId, onChat, chatHidden, setChatHidden]);

  const back = backFor(pathname);
  const bellLabel = unread ? `Notifications, ${unread} unread` : 'Notifications';
  const initials = me.user.name.split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase() || '?';
  const list = <ThreadList threads={threads} threadId={threadId} onSelect={selectThread} onNew={newChat} onClose={wide ? undefined : () => setChatsDrawer(false)} onSearch={() => { setChatsDrawer(false); setPalette(true); }} />;

  return (
    <div className={`shell ${wide && chatsPinned ? 'with-chats' : ''} ${!mobile && onChat ? 'chat-only' : ''} ${appOnly ? 'app-only' : ''}`}>
      <a href="#main" className="skip-link">Skip to content</a>
      <nav className="rail" aria-label="Main">
        <div className="rail-mark" aria-hidden="true">{product().name[0]}</div>
        <ul>
          {NAV.filter((n) => !mobile || !['/reports', '/automations', '/drafts'].includes(n.to)).map((n) => ({ ...n, label: w(n.label), ...(n.mobileLabel ? { mobileLabel: w(n.mobileLabel) } : {}) })).map((n) => {
            const on = n.match(pathname);
            return (
              <li key={n.to}>
                <NavLink to={n.to} className={() => `rail-link ${on ? 'is-active' : ''}`} aria-current={on ? 'page' : undefined}>
                  <Icon name={mobile ? n.mobileIcon ?? n.icon : n.icon} size={22} /><span className="rail-label">{mobile ? n.mobileLabel ?? n.label : n.label}</span>
                </NavLink>
              </li>
            );
          })}
        </ul>
        <button type="button" className="rail-link rail-extra rail-optional" aria-label="Open command palette" title="Command palette (Ctrl or Cmd + K)" onClick={() => setPalette(true)}><Icon name="search" size={22} /></button>
        <button type="button" className="rail-link rail-extra rail-optional" aria-label="Report a problem" title="Report a problem" onClick={() => setBug(true)}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 20.500V4.500M5 5.500c4-2.500 7 2.500 12.500 0v8.500c-5.500 2.500-8.500-2.500-12.500 0" /></svg></button>
        <button type="button" ref={bellRef} className={`rail-link rail-extra ${open ? 'is-active' : ''}`} aria-label={bellLabel} aria-expanded={open} title="Notifications" onClick={() => setOpen((o) => !o)}>
          <Icon name="bell" size={22} />{unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
        </button>
        <NavLink to="/settings#account" className="avatar rail-extra" aria-label={`Account: ${me.user.name}`} title={me.user.name}>{initials}</NavLink>
      </nav>

      {bug && <BugReport onClose={() => setBug(false)} />}

      <header className="topbar">
        {back && !onChat
          ? <NavLink to={back.to} className="topbar-back"><Icon name="back" size={18} />{back.label}</NavLink>
          : <span className="topbar-name">{workspace.name}</span>}
        <div className="row">
          <button type="button" className="icon-btn" aria-label="Open command palette" onClick={() => setPalette(true)}><Icon name="search" /></button>
          <button type="button" className="icon-btn" aria-label="Report a problem" onClick={() => setBug(true)}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 20.500V4.500M5 5.500c4-2.500 7 2.500 12.500 0v8.500c-5.500 2.500-8.500-2.500-12.500 0" /></svg></button>
          <button type="button" ref={mobileBellRef} className="icon-btn" aria-label={bellLabel} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icon name="bell" />{unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
          </button>
        </div>
      </header>

      {/* With no chats yet, the list is only shown on the chat screen: beside a page it is an empty column. */}
      {wide && chatsPinned && !appOnly && (onChat || (threads.data?.length ?? 0) > 0) && <div className="col-chats">{list}</div>}
      {!wide && chatsDrawer && (
        <div className="drawer-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setChatsDrawer(false); }} onKeyDown={(e) => { if (e.key === 'Escape') setChatsDrawer(false); }}>
          <div className="drawer">{list}</div>
        </div>
      )}

      {showChat && (
        <div className="col-chat" aria-hidden={appOnly || undefined} {...(appOnly ? { inert: '' } : {})}>
          <ChatPane threads={threads} threadId={threadId} setThreadId={setThreadId} onNew={newChat} inputRef={inputRef} chatsOpen={chatsOpen} toggleChats={toggleChats} onCollapse={!mobile && !onChat ? () => navigate('/chat') : undefined} onHide={!mobile && !onChat ? () => setChatHidden(true) : undefined} />
        </div>
      )}

      {appOnly && (
        <button type="button" className="chat-min" aria-label="Expand the chat with Shebly" title="Expand chat (Ctrl or Cmd + J)" onClick={showChatAgain}>
          <span className="chat-min-tile" aria-hidden="true"><Icon name="chat" size={18} /></span>
          <span className="chat-min-label" aria-hidden="true">Chat with Shebly</span>
          <span className="chat-min-arrow" aria-hidden="true"><Icon name="right" size={18} /></span>
        </button>
      )}

      {showMain && (
        <main id="main" className="main" tabIndex={-1}>
          <Breadcrumbs />
          <Outlet />

        </main>
      )}

      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifications" tabIndex={-1} ref={panelRef}>
          <div className="notif-head">
            <h2>Notifications</h2>
            <button type="button" className="icon-btn" aria-label="Close notifications" onClick={() => setOpen(false)}><Icon name="close" size={18} /></button>
          </div>
          {notes.data && notes.data.length === 0 && <p className="muted notif-empty">Nothing yet. Shebly tells you here when posts are ready to review or need a hand.</p>}
          <ul>
            {notes.data?.map((n) => (
              <li key={n.id}>
                <button type="button" className={`notif ${n.state === 'unread' ? 'is-unread' : ''}`} onClick={() => void openNote(n)}>
                  <span className="notif-title">{n.state === 'unread' && <span className="sr-only">Unread: </span>}{n.title}</span>
                  {n.body && <span className="notif-body">{n.body}</span>}
                  <span className="notif-time">{fmtInstant(n.created_at, workspace.timezone)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="notif-foot"><Link to="/notifications" className="notif-all">See all notifications</Link><span><Kbd>Esc</Kbd> to close</span></p>
        </div>
      )}
      {palette && <Palette commands={commands} onClose={() => setPalette(false)} />}
    </div>
  );
}

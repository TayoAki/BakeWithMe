import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, type Notification } from './api';
import { useAnnounce, useLiveEvent, useQuery, useSession } from './hooks';
import { Icon, fmtInstant } from './ui';

const NAV = [
  { to: '/', label: 'Home', icon: 'chat', match: (p: string) => p === '/' || p === '/chats' || p.startsWith('/c/') },
  { to: '/today', label: 'Today', icon: 'today', match: (p: string) => p.startsWith('/today') || p.startsWith('/runs') },
  { to: '/listings', label: 'Listings', icon: 'listings', match: (p: string) => p.startsWith('/listings') },
  { to: '/profile', label: 'Profile', icon: 'profile', match: (p: string) => p.startsWith('/profile') },
  { to: '/settings', label: 'Settings', icon: 'settings', match: (p: string) => p.startsWith('/settings') },
];

function backFor(path: string): { to: string; label: string } | null {
  if (/^\/runs\/[^/]+\/review/.test(path)) return { to: path.replace(/\/review.*$/, ''), label: 'Run' };
  if (path.startsWith('/runs/')) return { to: '/today', label: 'Today' };
  if (path.startsWith('/listings/')) return { to: '/listings', label: 'Listings' };
  if (path.startsWith('/c/')) return { to: '/chats', label: 'Chats' };
  if (path === '/chats') return { to: '/', label: 'New chat' };
  return null;
}

export function Shell() {
  const { workspace } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [open, setOpen] = useState(false);
  const bellRef = useRef<HTMLButtonElement>(null);
  const mobileBellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const notes = useQuery<Notification[]>('/api/notifications', ['notification.created', 'run.updated', 'delivery.updated']);
  const unread = notes.data?.filter((n) => n.state === 'unread').length ?? 0;
  useLiveEvent((e) => { if (e.name === 'notification.created' && e.data.title) announce(`New notification: ${e.data.title}`); });

  useEffect(() => { setOpen(false); }, [pathname]);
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
  const back = backFor(pathname);
  const bellLabel = unread ? `Notifications, ${unread} unread` : 'Notifications';

  return (
    <div className="shell">
      <a href="#main" className="skip-link">Skip to content</a>
      <nav className="rail" aria-label="Main">
        <div className="rail-mark" aria-hidden="true">R</div>
        <ul>
          {NAV.map((n) => (
            <li key={n.to}>
              <NavLink to={n.to} className={() => `rail-link ${n.match(pathname) ? 'is-active' : ''}`} aria-current={n.match(pathname) ? 'page' : undefined} title={n.label}>
                <Icon name={n.icon} /><span className="rail-label">{n.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <button type="button" ref={bellRef} className={`rail-link rail-bell ${open ? 'is-active' : ''}`} aria-label={bellLabel} aria-expanded={open} title="Notifications" onClick={() => setOpen((o) => !o)}>
          <Icon name="bell" />{unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
        </button>
      </nav>

      <header className="topbar">
        {back
          ? <NavLink to={back.to} className="topbar-back"><Icon name="back" size={18} />{back.label}</NavLink>
          : <span className="topbar-name">{workspace.name}</span>}
        <button type="button" ref={mobileBellRef} className="icon-btn" aria-label={bellLabel} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name="bell" />{unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
        </button>
      </header>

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
        </div>
      )}

      <main id="main" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}

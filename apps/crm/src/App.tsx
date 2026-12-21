import { useState } from 'react';
import { crm } from './api/http';
import { replyWindow } from './api/rules';
import { BootProvider, useBoot } from './lib/boot';
import { go, useMedia, useNow, useQuery, useRoute, useToasts } from './lib/hooks';
import { Inbox } from './screens/Inbox';
import { Contacts } from './screens/Contacts';
import { Profile } from './screens/Profile';
import { Pipeline } from './screens/Pipeline';
import { Comments } from './screens/Comments';
import { Tasks } from './screens/Tasks';
import { Home } from './screens/Home';
import { ComingSoon, SettingsLinks } from './screens/Soon';

const ALL_NAV = [
  ['home', 'Today', 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'],
  ['inbox', 'Inbox', 'M4 5h16v11H8l-4 4z'],
  ['contacts', 'Contacts', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 8c0-4 4-6 8-6s8 2 8 6'],
  ['pipeline', 'Pipeline', 'M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v6h-4z'],
  ['comments', 'Comments', 'M21 12a8 8 0 1 1-3-6.2L21 4v8z'],
  ['tasks', 'Follow-ups', 'M5 12l4 4 10-10'],
  ['automations', 'Automations', 'M13 2 4 14h7l-1 8 9-12h-7z'],
  ['content', 'Content', 'M4 4h16v16H4zM4 15l5-5 4 4 3-3 4 4M15 8.5a.5.5 0 1 0 0-1'],
  ['journey', 'Journey', 'M5 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7 19h6a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h6'],
  ['quizzes', 'Quiz funnels', 'M9.1 9a3 3 0 1 1 4.2 2.7c-.8.4-1.3 1.1-1.3 2v.3M12 17.5h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z'],
  ['grow', 'Grow followers', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6'],
  ['broadcasts', 'Broadcasts', 'M3 10v4h3l5 4V6L6 10zM15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12'],
  ['bio', 'Link in bio', 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1'],
  ['integrations', 'Integrations', 'M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0zM12 18v3'],
  ['reports', 'Reports', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
  ['settings', 'Settings', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-2-4-2 1-2-1V5h-4v2l-2 1-2-1-2 4 2 1v2l-2 1 2 4 2-1 2 1v2h4v-2l2-1 2 1 2-4-2-1z'],
] as const;
// Screens behind a feature flag stay out of every menu while the flag is off.
const NAV = ALL_NAV.filter(n => n[0] !== 'grow');
/** Screens that are designed but not connected to the backend yet. */
const SOON = new Set(['automations', 'content', 'journey', 'quizzes', 'broadcasts', 'bio', 'integrations', 'reports', 'grow']);

function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d={d} /></svg>;
}

function Shell() {
  const route = useRoute();
  const narrow = useMedia('(max-width: 760px)');
  const now = useNow();
  const threads = useQuery(() => crm.listThreads());
  const tasks = useQuery(() => crm.listTasks());
  const unread = (threads ?? []).filter(r => r.thread.unread_count > 0 && r.thread.status === 'open').length;
  const overdue = (tasks ?? []).filter(t => !t.done_at && Date.parse(t.due_at) < now).length;
  const closing = (threads ?? []).filter(r => { const w = replyWindow(r.thread, now); return r.thread.status === 'open' && r.last?.direction === 'in' && w.kind === 'open' && w.hoursLeft < 6; }).length;
  const [screen, arg] = route;
  const badge: Record<string, number> = { inbox: unread, tasks: overdue };
  const TAB = ['home', 'inbox', 'contacts', 'pipeline'];
  const items = narrow ? NAV.filter(n => TAB.includes(n[0])) : NAV;
  const { me, org, product } = useBoot();
  const [more, setMore] = useState(false);
  const inMore = narrow && !TAB.includes(screen) && NAV.some(n => n[0] === screen);
  const moreBadge = NAV.filter(n => !TAB.includes(n[0])).reduce((a, n) => a + (badge[n[0]] ?? 0), 0);

  let body;
  if (SOON.has(screen)) body = <ComingSoon screen={screen} key={screen} />;
  else switch (screen) {
    case 'contacts': body = arg ? <Profile id={arg} key={arg} /> : <Contacts />; break;
    case 'pipeline': body = <Pipeline />; break;
    case 'comments': body = <Comments />; break;
    case 'tasks': body = <Tasks />; break;
    case 'home': body = <Home />; break;
    case 'settings': body = <SettingsLinks />; break;
    default: body = <Inbox threadId={arg} />;
  }
  const hideTabBar = narrow && screen === 'inbox' && !!arg;
  return (
    <div className={`app ${narrow ? 'is-narrow' : ''}`}>
      <nav className={narrow ? 'tabbar' : 'sidenav'} aria-label="Main" hidden={hideTabBar}>
        {!narrow && <div className="wordmark">{product?.name ?? org.name}</div>}
        {!narrow && me.role === 'agent' && <div className="viewas">Viewing as {me.name} (agent)</div>}
        {items.map(([k, label, d]) => (
          <a key={k} href={`#/${k}`} onClick={() => setMore(false)} className={screen === k || (k === 'inbox' && !NAV.some(n => n[0] === screen)) ? 'on' : ''} aria-current={screen === k ? 'page' : undefined}>
            <span className="ico"><Icon d={d} />{badge[k] > 0 && <span className="nbadge">{badge[k]}</span>}</span>
            <span className="navlabel">{label}</span>{SOON.has(k) && !narrow && <span className="soon-tag">Soon</span>}
          </a>
        ))}
        {narrow && (
          <button type="button" className={`tab-more ${inMore || more ? 'on' : ''}`} aria-expanded={more} aria-controls="more-sheet" onClick={() => setMore(m => !m)}>
            <span className="ico"><Icon d="M4 6h16M4 12h16M4 18h16" />{moreBadge > 0 && <span className="nbadge">{moreBadge}</span>}</span>
            <span className="navlabel">More</span>
          </button>
        )}
        {!narrow && closing > 0 && <button className="closing-alert" onClick={() => go('/inbox')}>{closing} reply window{closing > 1 ? 's' : ''} closing soon</button>}
      </nav>
      {narrow && more && (
        <div className="more-sheet-wrap" onClick={() => setMore(false)}>
          <div id="more-sheet" className="more-sheet" role="dialog" aria-label="More screens" onClick={e => e.stopPropagation()}>
            <div className="more-grid">
              {NAV.filter(n => !TAB.includes(n[0])).map(([k, label, d]) => (
                <a key={k} href={`#/${k}`} className={screen === k ? 'on' : ''} aria-current={screen === k ? 'page' : undefined} onClick={() => setMore(false)}>
                  <span className="ico"><Icon d={d} />{badge[k] > 0 && <span className="nbadge">{badge[k]}</span>}</span>
                  <span>{label}</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
      <main className="main">{body}</main>
      <Toasts />
    </div>
  );
}

function Toasts() {
  const ts = useToasts();
  return <div className="toasts" role="status" aria-live="polite">{ts.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}</div>;
}

export default function App() {
  return <BootProvider><Shell /></BootProvider>;
}

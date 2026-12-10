import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Notification } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, Empty, ErrorNote, Icon, PageHeader, PageState, fmtInstant, relTime } from '../ui';
import { w } from '../product';

const SPLIT_AT = 700;
const changed = () => window.dispatchEvent(new Event('notifications-changed'));

function StateChip({ n }: { n: Notification }) {
  if (n.state === 'cleared') return <Chip tone="neutral" label="Handled" />;
  if (n.state === 'unread') return <Chip tone="amber" label="Unread" />;
  return <Chip tone="neutral" label="Read" />;
}

export function NotificationsPage() {
  const { workspace } = useSession();
  const zone = workspace.timezone;
  const navigate = useNavigate();
  const announce = useAnnounce();
  const q = useQuery<Notification[]>('/api/notifications?all=1', ['notification.created', 'run.updated', 'delivery.updated']);
  const [filter, setFilter] = useState<'unread' | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const act = useAction();

  // The split view depends on the width of the main pane, which changes when the chat is minimized.
  const pageRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(true);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setSplit(e.contentRect.width >= SPLIT_AT));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = useMemo(() => {
    const rank = (n: Notification) => (n.state === 'unread' ? 0 : 1);
    return [...(q.data ?? [])].sort((a, b) => rank(a) - rank(b) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [q.data]);
  const unread = all.filter((n) => n.state === 'unread');
  // Something read while "Unread" is showing stays in view until the filter changes.
  const [keep, setKeep] = useState<string[]>([]);
  const shown = filter === 'unread' ? all.filter((n) => n.state === 'unread' || keep.includes(n.id)) : all;
  const current = split ? shown.find((n) => n.id === picked) ?? shown[0] ?? null : null;

  const markRead = async (n: Notification) => {
    if (n.state !== 'unread') return;
    await api(`/api/notifications/${n.id}/read`, { method: 'POST' });
    setKeep((k) => [...k, n.id]);
    changed();
  };
  const open = (n: Notification) => void act.run(`open-${n.id}`, async () => {
    await markRead(n);
    if (n.link) navigate(n.link); else { announce('Marked as read.'); await q.reload(); }
  });
  const readOnly = (n: Notification) => void act.run(`read-${n.id}`, async () => { await markRead(n); announce('Marked as read.'); await q.reload(); });
  const readAll = () => void act.run('all', async () => {
    await api('/api/notifications/read-all', { method: 'POST' });
    setKeep((k) => [...k, ...unread.map((n) => n.id)]);
    announce(`${unread.length} ${unread.length === 1 ? 'notification' : 'notifications'} marked as read.`);
    changed();
    await q.reload();
  });
  const choose = (n: Notification) => { if (split) setPicked(n.id); else open(n); };

  return (
    <div className="page page-wide" ref={pageRef}>
      <PageHeader title="Notifications" actions={<button type="button" className="btn" disabled={!!act.busy || unread.length === 0} onClick={readAll}>{act.busy === 'all' ? 'Marking…' : 'Mark all as read'}</button>}>
        <p className="muted">{unread.length ? `${unread.length} unread` : 'Nothing unread'} · What Shebly has flagged for you, including what is already handled.</p>
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{() => all.length === 0 ? (
        <Empty title="No notifications yet">
          <p className="muted">Shebly tells you here when posts are ready to review, when something publishes and when a post needs a hand.</p>
        </Empty>
      ) : (
        <section className={`card inbox ${split ? 'is-split' : ''}`} aria-label="Inbox">
          <div className="inbox-list">
            <div className="inbox-bar">
              <div className="segmented segmented-fill" role="group" aria-label="Which notifications to show">
                <button type="button" aria-pressed={filter === 'unread'} onClick={() => { setFilter('unread'); setKeep([]); }}>Unread <span className="count">{unread.length}</span></button>
                <button type="button" aria-pressed={filter === 'all'} onClick={() => { setFilter('all'); setKeep([]); }}>All <span className="count">{all.length}</span></button>
              </div>
            </div>
            {shown.length === 0 ? <p className="muted inbox-none">Nothing unread. Switch to All to see earlier notifications.</p> : (
              <ul>
                {shown.map((n) => (
                  <li key={n.id}>
                    <button type="button" className={`notif ${n.state === 'unread' ? 'is-unread' : ''} ${n.state === 'cleared' ? 'is-cleared' : ''}`} aria-current={current?.id === n.id ? 'true' : undefined} disabled={!split && !!act.busy} onClick={() => choose(n)}>
                      <span className="notif-top">
                        <span className="notif-title">{n.state === 'unread' && <span className="sr-only">Unread: </span>}{n.title}</span>
                        <span className="notif-time"><span className="sr-only">{fmtInstant(n.created_at, zone)}</span><span aria-hidden="true">{relTime(n.created_at)}</span></span>
                      </span>
                      {n.body && <span className="notif-body">{n.body}</span>}
                      {n.state === 'cleared' && <span><Chip tone="neutral" label="Handled" /></span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {split && (
            <div className="inbox-detail" aria-live="polite">
              {current ? (
                <article key={current.id} className={`inbox-article ${current.state === 'cleared' ? 'is-cleared' : ''}`}>
                  <div className="row wrap"><StateChip n={current} /><span className="muted small">{fmtInstant(current.created_at, zone)}</span></div>
                  <h2>{current.title}</h2>
                  {current.body ? <p className="inbox-body">{current.body}</p> : <p className="muted">No further details.</p>}
                  {current.state === 'cleared' && <p className="muted small">This was handled, so nothing more is needed. You can still open it.</p>}
                  <div className="row wrap">
                    {current.link && <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => open(current)}>Open<Icon name="right" size={16} /></button>}
                    {current.state === 'unread' && <button type="button" className={`btn ${current.link ? '' : 'btn-primary'}`} disabled={!!act.busy} onClick={() => readOnly(current)}>Mark as read</button>}
                  </div>
                  {current.link && <p className="hint">Open marks this as read and takes you to {current.link.startsWith('/runs') ? (current.link.endsWith('/review') ? 'the review for this run' : 'the run') : current.link.startsWith('/listings') ? w('the listing') : current.link.startsWith('/settings') ? 'Settings' : 'the page it is about'}.</p>}
                </article>
              ) : <p className="muted">Choose a notification to read it.</p>}
            </div>
          )}
        </section>
      )}</PageState>
    </div>
  );
}

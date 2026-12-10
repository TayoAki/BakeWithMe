import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type Notification, type RunSummary, type Today, type TodayListing } from '../api';
import { useQuery, useSession } from '../hooks';
import { Chip, Empty, Icon, IconTile, PageHeader, PageState, Thumb, fmtInstant, fmtLocal } from '../ui';
import { runNext } from './Run';
import { w as word } from '../product';

/** How long something has been waiting, in plain words. A day or more counts as late. */
function waiting(iso: string, now = Date.now()): { text: string; late: boolean } {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (mins < 2) return { text: 'just now', late: false };
  if (mins < 60) return { text: `${mins} min`, late: false };
  const hours = Math.round(mins / 60);
  if (hours < 24) return { text: `${hours} h`, late: false };
  const days = Math.round(hours / 24);
  return { text: `${days} ${days === 1 ? 'day' : 'days'}`, late: true };
}

function RunRow({ run, zone, showWait }: { run: RunSummary; zone: string; showWait?: boolean }) {
  const next = runNext(run, zone);
  const w = waiting(run.updated_at);
  return (
    <li className="run-row">
      <Thumb src={run.cover} size="m" />
      <div className="run-row-main">
        <Link to={next.action?.to ?? `/runs/${run.id}`} className="run-row-title">{run.listing_title ?? word('Listing')}</Link>
        <p className="muted">{next.text}</p>
      </div>
      <div className="run-row-side">
        <Chip status={run.paused && !['completed', 'cancelled'].includes(run.status) ? 'paused' : run.status} />
        {showWait
          ? <span className={`small ${w.late ? 'wait-late' : 'muted'}`}>{w.late ? 'Late: waiting ' : 'Waiting '}{w.text}</span>
          : <span className="muted small">Updated {fmtInstant(run.updated_at, zone)}</span>}
      </div>
    </li>
  );
}

export function Group({ title, runs, zone, empty, showWait, all }: { title: string; runs: RunSummary[]; zone: string; empty?: string; showWait?: boolean; all?: boolean }) {
  if (!runs.length && !empty) return null;
  return (
    <section className="group" aria-label={title}>
      <div className="section-head">
        <h2 className="section-title">{title} <span className="count">{runs.length}</span></h2>
        {all && <Link to="/runs" className="section-link">See all runs</Link>}
      </div>
      {runs.length === 0 ? <p className="muted">{empty}</p> : <ul className="card list">{runs.map((r) => <RunRow key={r.id} run={r} zone={zone} showWait={showWait} />)}</ul>}
    </section>
  );
}

interface PlanItem { key: string; kind: string; title: string; detail: string; link: string; priority: number; done: boolean }
interface Plan { date: string; items: PlanItem[]; open: number; summary: string }
const PLAN_ICON: Record<string, string> = { fix: 'alert', review: 'review', confirm: 'check', reply: 'inbox', follow_up: 'leads', listing_change: 'listings', publishing: 'today', setup: 'settings' };
const PLAN_EVENTS = ['run.updated', 'delivery.updated', 'inbox.updated', 'lead.created', 'lead.updated', 'listing.updated'] as const;

/** Today's plan: everything that needs the agent, most urgent first, with a tick box for what is handled. */
function PlanWidget() {
  const q = useQuery<Plan>('/api/plan', PLAN_EVENTS);
  const [local, setLocal] = useState<Plan | null>(null);
  const plan = local ?? q.data;
  useEffect(() => { setLocal(null); }, [q.data]);
  if (!plan || plan.items.length === 0) return null;
  const tick = async (item: PlanItem) => {
    setLocal({ ...plan, items: plan.items.map((i) => (i.key === item.key ? { ...i, done: !i.done } : i)) });
    try { setLocal(await api<Plan>('/api/plan/done', { body: { key: item.key, done: !item.done } })); } catch { setLocal(null); }
  };
  return (
    <section className="card widget plan" aria-labelledby="plan-title">
      <header className="widget-head"><div><h2 className="widget-title" id="plan-title">Your plan for today</h2><p className="muted small">{plan.summary}</p></div></header>
      <ul className="plan-list">
        {plan.items.map((i) => (
          <li key={i.key} className={`plan-item ${i.done ? 'is-done' : ''} ${i.priority === 0 && !i.done ? 'is-urgent' : ''}`}>
            <input type="checkbox" checked={i.done} aria-label={`Done: ${i.title}`} onChange={() => void tick(i)} />
            <span className="plan-icon" aria-hidden="true"><Icon name={PLAN_ICON[i.kind] ?? 'check'} size={18} /></span>
            <Link to={i.link} className="plan-main"><strong>{i.title}</strong><span className="muted small">{i.detail}</span></Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Widget({ title, sub, actions, children, className = '' }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card widget ${className}`} aria-label={title}>
      <header className="widget-head">
        <div><h2 className="widget-title">{title}</h2>{sub && <p className="muted small">{sub}</p>}</div>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** Posts per weekday for the current week. One series, so no legend; today's bar is the dark one. */
export function WeekWidget({ week }: { week: Today['week'] }) {
  const [mode, setMode] = useState<'published' | 'scheduled'>('published');
  const values = week.days.map((d) => d[mode]);
  const max = Math.max(1, ...values);
  const total = mode === 'published' ? week.publishedThisWeek : week.scheduledThisWeek;
  const delta = week.publishedThisWeek - week.publishedLastWeek;
  const noun = (n: number) => `${n} ${n === 1 ? 'post' : 'posts'}`;
  return (
    <section className="card widget" aria-label="Posts this week">
      <div className="segmented segmented-fill" role="group" aria-label="Show">
        <button type="button" aria-pressed={mode === 'published'} onClick={() => setMode('published')}>Published</button>
        <button type="button" aria-pressed={mode === 'scheduled'} onClick={() => setMode('scheduled')}>Scheduled</button>
      </div>
      <div className="stat-row">
        <div>
          <p className="muted small">{mode === 'published' ? 'Published this week' : 'Still to publish this week'}</p>
          <p className="stat">{total}</p>
        </div>
        {mode === 'published' && (week.publishedLastWeek > 0 || delta !== 0) && (
          <span className={`delta ${delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : ''}`}>
            {delta > 0 ? `Up ${delta}` : delta < 0 ? `Down ${-delta}` : 'Same'} vs last week
          </span>
        )}
      </div>
      <div className="bars" aria-hidden="true">
        {week.days.map((d, i) => (
          <div key={d.date} className="bar-col">
            <div className="bar-track">
              <div className={`bar ${d.isToday ? 'is-today' : ''} ${values[i] === 0 ? 'is-zero' : ''}`} style={{ height: values[i] === 0 ? 6 : `${Math.max(14, (values[i] / max) * 100)}%` }}>
                <span className="bar-tip">{noun(values[i])}</span>
              </div>
            </div>
            <span className={`bar-label ${d.isToday ? 'is-today' : ''}`}>{d.label}</span>
          </div>
        ))}
      </div>
      <table className="sr-only">
        <caption>Posts {mode} each day this week</caption>
        <thead><tr><th>Day</th><th>Posts</th></tr></thead>
        <tbody>{week.days.map((d, i) => <tr key={d.date}><th scope="row">{d.label}{d.isToday ? ' (today)' : ''}</th><td>{values[i]}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

function UpNext({ items, zone }: { items: Today['upcoming']; zone: string }) {
  return (
    <Widget title="Up next" sub={items.length ? `Times in ${zone.replace(/_/g, ' ')}` : undefined}>
      {items.length === 0 ? (
        <p className="muted widget-empty">Nothing is scheduled. Approved posts show up here with their times.</p>
      ) : (
        <ul className="upnext">
          {items.slice(0, 4).map((u) => (
            <li key={u.id}>
              <Link to={`/runs/${u.runId}`} className="upnext-row">
                <Thumb src={u.image} size="s" icon={u.kind === 'carousel' ? 'profile' : 'review'} />
                <span className="upnext-main"><span className="upnext-title">{u.listingTitle ?? word('Listing')}</span><span className="muted small">Post {u.slot} · {u.kind === 'carousel' ? 'carousel' : 'photo'}</span></span>
                <span className="upnext-time">{u.hold ? <Chip tone="amber" label="On hold" /> : fmtLocal(u.dueLocal)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  );
}

const TILE: Record<string, { tone: string; label: string }> = {
  needs_attention: { tone: 'red', label: 'Needs attention' }, needs_review: { tone: 'amber', label: 'Ready to review' }, needs_input: { tone: 'amber', label: 'Confirm facts' },
  running: { tone: 'ink', label: 'Drafting' }, scheduled: { tone: 'ink', label: 'Scheduled' }, completed: { tone: 'green', label: 'Live' },
};
function tileState(l: TodayListing) {
  if (l.run?.paused && l.run.status !== 'completed') return { tone: 'amber', label: 'Paused' };
  if (l.run) return TILE[l.run.status] ?? { tone: 'none', label: 'Not launched' };
  return l.status === 'verified' ? { tone: 'none', label: word('Ready to launch') } : { tone: 'none', label: 'Not confirmed' };
}
export function ListingsWidget({ listings, total }: { listings: TodayListing[]; total: number }) {
  const [view, setViewState] = useState<'grid' | 'list'>(() => { try { return localStorage.getItem('today-listings-view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } });
  const setView = (v: 'grid' | 'list') => { setViewState(v); try { localStorage.setItem('today-listings-view', v); } catch { /* storage unavailable */ } };
  const toggle = (
    <div className="segmented segmented-icons" role="group" aria-label="View as">
      <button type="button" aria-pressed={view === 'list'} aria-label="List" title="List" onClick={() => setView('list')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.5" cy="6.5" r="0.6" /><circle cx="4.5" cy="12" r="0.6" /><circle cx="4.5" cy="17.5" r="0.6" /></svg>
      </button>
      <button type="button" aria-pressed={view === 'grid'} aria-label="Grid" title="Grid" onClick={() => setView('grid')}><Icon name="profile" size={18} /></button>
    </div>
  );
  return (
    <Widget title={word('Listings')} sub={<>{total} total · <Link to="/listings">see all</Link></>} actions={toggle} className="widget-wide">
      {listings.length === 0 ? (
        <p className="muted widget-empty">{word('No listings yet. ')}<Link to="/listings?add=1">{word('Add your first listing')}</Link>.</p>
      ) : (
        <ul className={`tiles tiles-${view}`}>
          {listings.slice(0, 8).map((l) => {
            const s = tileState(l);
            return (
              <li key={l.id}>
                <Link to={l.run ? `/runs/${l.run.id}` : `/listings/${l.id}`} className="ltile">
                  <Thumb src={l.cover} size={view === 'grid' ? 'cover' : 's'} />
                  <span className="ltile-body">
                    <span className={`ltile-tag ltile-${s.tone}`} aria-hidden="true" />
                    <span className="ltile-title">{l.title}</span>
                    <span className="ltile-state muted small">{s.label}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Widget>
  );
}

export function Alerts({ d }: { d: Today }) {
  const s = d.setup;
  const out: ReactNode[] = [];
  if (s.killSwitch) out.push(<div key="k" className="note note-red" role="status"><span><strong>{word('Publishing is stopped for this workspace by the RealtorOS team.')}</strong> {s.held ? `${s.held} scheduled ${s.held === 1 ? 'post is' : 'posts are'} on hold.` : 'Nothing will publish until it is lifted.'}</span></div>);
  else if (s.publishingPaused) out.push(<div key="p" className="note note-amber" role="status"><span><strong>Publishing is paused.</strong> {s.held ? `${s.held} scheduled ${s.held === 1 ? 'post is' : 'posts are'} on hold until you resume.` : 'Scheduled posts will wait until you resume.'}</span><Link className="btn btn-small" to="/settings#publishing">Open publishing settings</Link></div>);
  if (!s.connection) out.push(<div key="c" className="note note-amber" role="status"><span><strong>Instagram is not connected.</strong> Shebly can draft posts, but cannot schedule them until an account is connected.</span><Link className="btn btn-small" to="/settings#instagram">Connect Instagram</Link></div>);
  else if (s.connection.state !== 'active') out.push(<div key="c" className="note note-red" role="status"><span><strong>@{s.connection.handle} needs to be reconnected.</strong> Scheduled posts for it will stop and ask for you.</span><Link className="btn btn-small" to="/settings#instagram">Reconnect</Link></div>);
  else if (!s.connection.canPublish) out.push(<div key="c" className="note note-amber" role="status"><span><strong>@{s.connection.handle} is connected for reading only.</strong> Reconnect it with publishing access to schedule posts.</span><Link className="btn btn-small" to="/settings#instagram">Open Instagram settings</Link></div>);
  return out.length ? <div className="stack-s">{out}</div> : null;
}

function NotificationsWidget({ zone }: { zone: string }) {
  const q = useQuery<Notification[]>('/api/notifications', ['notification.created', 'run.updated', 'delivery.updated']);
  const unread = q.data?.filter((n) => n.state === 'unread') ?? [];
  return (
    <Widget title="For you" sub={unread.length ? `${unread.length} unread` : 'Nothing unread'}>
      {unread.length === 0 ? (
        <p className="muted widget-empty">Shebly tells you here when posts are ready to review or something needs a hand.</p>
      ) : (
        <ul className="upnext">
          {unread.slice(0, 4).map((n) => (
            <li key={n.id}>
              <Link to={n.link ?? '/today'} className="upnext-row">
                <span className="unread-dot" aria-hidden="true" />
                <span className="upnext-main"><span className="upnext-title">{n.title}</span>{n.body && <span className="muted small">{n.body}</span>}</span>
                <span className="upnext-time muted small">{fmtInstant(n.created_at, zone)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  );
}

export function TodayPage() {
  const { workspace, me } = useSession();
  const zone = workspace.timezone;
  const q = useQuery<Today>('/api/today', ['run.updated', 'delivery.updated', 'step.updated', 'listing.updated']);
  const date = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
  return (
    <div className="page page-wide">
      <PageHeader title="Today"><p className="muted">{date} · {me.user.name.split(' ')[0]}, here is where things stand.</p></PageHeader>
      <PageState q={q}>{(d) => {
        if (d.setup.listings === 0) {
          return (
            <>
              <Alerts d={d} />
              <Empty title="Nothing is in motion yet">
                <p className="muted">{word('Add a listing, then ask Shebly to launch it. Runs that need you, runs in progress and this week\'s finished work all show up here.')}</p>
                <div className="row wrap center"><Link className="btn btn-primary" to="/listings?add=1">{word('Add a listing')}</Link><Link className="btn" to="/chat">Ask Shebly</Link></div>
              </Empty>
            </>
          );
        }
        const top = d.needsYou[0];
        const next = top ? runNext(top, zone) : null;
        const w = top ? waiting(top.updated_at) : null;
        const rest = d.needsYou.slice(1);
        const by = (s: string) => rest.filter((r) => r.status === s);
        return (
          <>
            <Alerts d={d} />
            {top && next && w ? (
              <section className="hero" aria-labelledby="hero-title">
                {top.cover ? <Thumb src={top.cover} size="l" /> : <IconTile name={top.status === 'needs_attention' ? 'alert' : top.status === 'needs_review' ? 'review' : 'listings'} tone={top.status === 'needs_attention' ? 'red' : 'warm'} />}
                <div className="hero-main">
                  <p className="eyebrow">Current priority</p>
                  <h2 id="hero-title">{top.listing_title ?? word('Listing')}</h2>
                  <p>{next.text}</p>
                  <p className={`small ${w.late ? 'wait-late' : 'muted'}`}>{w.late ? 'Late: waiting on you for ' : 'Waiting on you for '}{w.text}</p>
                </div>
                <div className="hero-side">
                  <Chip status={top.status} />
                  {next.action && <Link className="btn btn-primary" to={next.action.to}>{next.action.label}</Link>}
                </div>
              </section>
            ) : (
              <section className="hero" aria-labelledby="hero-title">
                <IconTile name="check" tone="green" />
                <div className="hero-main">
                  <p className="eyebrow">Current priority</p>
                  <h2 id="hero-title">Nothing needs you right now</h2>
                  <p>{d.running.length ? 'Shebly is on schedule. You will get a notification when something needs a decision.' : word('Nothing is running. Launch a listing whenever you are ready.')}</p>
                </div>
                {!d.running.length && <div className="hero-side"><Link className="btn btn-primary" to="/listings">{word('Choose a listing')}</Link></div>}
              </section>
            )}

            <PlanWidget />

            <div className="widgets">
              <WeekWidget week={d.week} />
              <div className="widget-stack">
                <UpNext items={d.upcoming} zone={zone} />
                <NotificationsWidget zone={zone} />
              </div>
              <ListingsWidget listings={d.listings} total={d.setup.listings} />
            </div>

            <Group title="Needs attention" runs={by('needs_attention')} zone={zone} showWait />
            <Group title="Needs review" runs={by('needs_review')} zone={zone} showWait />
            <Group title="Waiting for you to confirm" runs={by('needs_input')} zone={zone} showWait />
            <Group title="Running" runs={d.running} zone={zone} empty="No runs are drafting or scheduled." all />
            <Group title="Done this week" runs={d.done} zone={zone} empty="Nothing has finished in the last 7 days." all />
          </>
        );
      }}</PageState>
    </div>
  );
}

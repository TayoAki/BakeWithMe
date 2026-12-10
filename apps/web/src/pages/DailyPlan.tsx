import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Today } from '../api';
import { useQuery, useSession } from '../hooks';
import { Chip, Empty, Handle, Icon, PageHeader, PageState, Thumb, fmtLocal } from '../ui';
import { Alerts, Group, ListingsWidget, WeekWidget } from './Today';
import { w } from '../product';

interface PlanItem { key: string; kind: string; title: string; detail: string; link: string; priority: number; done: boolean; minutes: number; action: string }
interface Plan { date: string; items: PlanItem[]; open: number; summary: string; zoneShort: string; agenda: { at: string; time: string; title: string; detail: string; link: string }[] }
const PLAN_EVENTS = ['run.updated', 'delivery.updated', 'inbox.updated', 'lead.created', 'lead.updated', 'listing.updated'] as const;

function StartHere({ plan, onTick }: { plan: Plan; onTick: (i: PlanItem) => void }) {
  const [showDone, setShowDone] = useState(false);
  const [all, setAll] = useState(false);
  const open = plan.items.filter((i) => !i.done && i.priority < 3), done = plan.items.filter((i) => i.done);
  return (
    <section className="card" aria-labelledby="start-title">
      <header className="card-title-row"><h2 id="start-title">Start here</h2>{open.length > 0 && <span className="pill pill-warm">{open.length} {open.length === 1 ? 'priority' : 'priorities'}</span>}</header>
      {open.length === 0 ? <p className="muted">You are clear for today. Nothing is waiting on you.</p> : (
        <ul className="start-list">
          {(all ? open : open.slice(0, 5)).map((i, n) => (
            <li key={i.key} className={`start-item ${n === 0 ? 'is-first' : ''}`}>
              <button type="button" className="tick" aria-label={`Mark done: ${i.title}`} onClick={() => onTick(i)} />
              <div className="start-main"><strong>{i.title}</strong><span className="muted">{i.detail}</span></div>
              {i.minutes > 0 && <span className="muted small start-min">{i.minutes} min</span>}
              <Link to={i.link} className={`btn btn-small ${n === 0 ? 'btn-primary' : ''}`}>{i.action}</Link>
            </li>
          ))}
        </ul>
      )}
      {open.length > 5 && <p className="start-more"><button type="button" className="link-btn" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show ${open.length - 5} more`}</button></p>}
      {done.length > 0 && (
        <div className="done-box">
          <button type="button" className="done-head" aria-expanded={showDone} onClick={() => setShowDone((s) => !s)}><span className="done-check"><Icon name="check" size={16} /></span>Completed today · {done.length}<span className={`chev ${showDone ? 'is-open' : ''}`}><Icon name="down" size={16} /></span></button>
          {showDone && <ul>{done.map((i) => <li key={i.key}><span>{i.title}</span><button type="button" className="btn btn-quiet btn-small" onClick={() => onTick(i)}>Undo</button></li>)}</ul>}
        </div>
      )}
    </section>
  );
}

export function DailyPlanPage() {
  const { workspace } = useSession();
  const zone = workspace.timezone;
  const q = useQuery<Today>('/api/today', ['run.updated', 'delivery.updated', 'step.updated', 'listing.updated']);
  const pq = useQuery<Plan>('/api/plan', PLAN_EVENTS);
  const [local, setLocal] = useState<Plan | null>(null);
  useEffect(() => { setLocal(null); }, [pq.data]);
  const plan = local ?? pq.data;
  const tick = async (item: PlanItem) => {
    if (!plan) return;
    setLocal({ ...plan, items: plan.items.map((i) => (i.key === item.key ? { ...i, done: !i.done } : i)) });
    try { setLocal(await api<Plan>('/api/plan/done', { body: { key: item.key, done: !item.done } })); } catch { setLocal(null); }
  };
  const date = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'short', day: 'numeric' }).format(new Date());
  const zoneName = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? zone;
  return (
    <div className="page page-xl">
      <PageHeader title="Your daily plan">
        <p className="muted lead-line">{date} · {zoneName}</p>
        <Handle handle={q.data?.setup.connection?.handle} />
      </PageHeader>
      <PageState q={q}>{(d) => {
        if (d.setup.listings === 0 && (!plan || plan.items.length === 0)) {
          return (
            <>
              <Alerts d={d} />
              <Empty title="Nothing is in motion yet">
                <p className="muted">{w('Add a listing, then ask Shebly to launch it. What needs you, what is going out and who to call all show up here.')}</p>
                <div className="row wrap center"><Link className="btn btn-primary" to="/listings?add=1">{w('Add a listing')}</Link><Link className="btn" to="/chat">Ask Shebly</Link></div>
              </Empty>
            </>
          );
        }
        const ready = d.needsYou.filter((r) => r.status === 'needs_review');
        const today = plan?.date;
        const out = d.upcoming.filter((u) => !today || u.dueLocal.startsWith(today));
        const next = out[0] ?? d.upcoming[0];
        return (
          <>
            <Alerts d={d} />
            <div className="split split-plan">
              <div className="stack-l">
                {plan && <StartHere plan={plan} onTick={(i) => void tick(i)} />}
                <section className="card" aria-labelledby="ready-title">
                  <h2 id="ready-title">Ready to schedule</h2>
                  {ready.length === 0 ? <p className="muted">No drafts are waiting for review. <Link to="/listings">{w('Launch a listing')}</Link> to start a set.</p> : (
                    <ul className="ready-list">
                      {ready.map((r) => (
                        <li key={r.id} className="ready-item">
                          <Thumb src={r.cover} size="cover" />
                          <div className="ready-main"><strong>{r.listing_title ?? w('Listing')}</strong><span className="muted">Posts and story · Draft</span><Link to={`/runs/${r.id}/review`} className="btn btn-small">Review posts</Link></div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <WeekWidget week={d.week} />
              </div>
              <div className="stack-l">
                <section className="card" aria-labelledby="agenda-title">
                  <header className="card-title-row"><h2 id="agenda-title">Today's agenda</h2><span className="muted small">{plan?.zoneShort}</span></header>
                  {!plan || plan.agenda.length === 0 ? <p className="muted">Nothing is on the clock today.</p> : (
                    <ul className="agenda">{plan.agenda.map((a, n) => <li key={n}><Link to={a.link} className="agenda-row"><span className="time-pill">{a.time}</span><span className="agenda-main"><strong>{a.title}</strong><span className="muted small">{a.detail}</span></span><Icon name="right" size={18} /></Link></li>)}</ul>
                  )}
                </section>
                <section className="card" aria-labelledby="pub-title">
                  <h2 id="pub-title">{out.length ? 'Publishing today' : 'Up next'}</h2>
                  {!next ? <p className="muted">Nothing is scheduled. Approved posts appear here on the day they go out.</p> : (
                    <Link to={`/runs/${next.runId}`} className="pub-card">
                      {next.image ? <img src={next.image} alt="" /> : <span className="pub-noimg" aria-hidden="true"><Icon name="review" size={28} /></span>}
                      <span className="pub-meta"><span><strong>{next.listingTitle ?? w('Listing')} · post {next.slot}</strong><span className="muted small">{d.setup.connection ? `@${d.setup.connection.handle}` : 'No account connected'}</span></span>
                        <span className="pub-when"><span className="muted">{fmtLocal(next.dueLocal)}</span>{next.hold ? <Chip tone="amber" label="On hold" /> : <Chip tone="green" label="Scheduled" />}</span></span>
                    </Link>
                  )}
                  <p className="card-foot"><Link to="/content?tab=calendar" className="icon-link"><Icon name="plan" size={18} />View calendar</Link></p>
                </section>
              </div>
            </div>
            <div className="widgets widgets-one">
              <ListingsWidget listings={d.listings} total={d.setup.listings} />
            </div>
            <Group title="Needs attention" runs={d.needsYou.filter((r) => r.status === 'needs_attention')} zone={zone} showWait />
            <Group title="Waiting for you to confirm" runs={d.needsYou.filter((r) => r.status === 'needs_input')} zone={zone} showWait />
            <Group title="Running" runs={d.running} zone={zone} empty="No runs are drafting or scheduled." all />
          </>
        );
      }}</PageState>
    </div>
  );
}

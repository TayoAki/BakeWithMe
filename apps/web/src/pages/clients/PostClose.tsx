import { useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAction, useQuery } from '../../hooks';
import { Avatar, Empty, ErrorNote, Field, Icon, PageHeader, PageState, Tabs, Thumb } from '../../ui';
import { ClientNav, TouchPanel, dueLabel, longDate, shortDate, type Touch } from './shared';
import { w } from '../../product';

interface Client { igHandle: string | null; igKnown: boolean; dmOpen: boolean; dmOpenUntil: string | null; id: string; name: string; email: string | null; phone: string | null; address: string; closedOn: string | null; ownerName: string | null; cover: string | null; plan: Touch[] }
interface Data { instagram: { handle: string | null; canMessage: boolean }; clients: Client[]; carePlan: { key: string; label: string; days: number }[]; contacts: { id: string; name: string }[]; emailConfigured: boolean; canManage: boolean }
const isOpen = (t: Touch) => t.status === 'planned' || t.status === 'draft';

function AddFollowUp({ d, onDone }: { d: Data; onDone: (id?: string) => Promise<void> }) {
  const [v, setV] = useState({ contactId: '', igHandle: '', name: '', email: '', phone: '', address: '', closedOn: new Date().toISOString().slice(0, 10) });
  const act = useAction();
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => { const r = await api<{ id: string }>('/api/post-close', { body: v.contactId ? { contactId: v.contactId, closedOn: v.closedOn } : { ...v, contactId: undefined } }); await onDone(r.id); }); };
  return (
    <form className="card stack" onSubmit={save}>
      <h2>{w('Add a client who closed')}</h2>
      <p className="muted">{w('Their care plan is scheduled from the closing date: welcome home, a 30-day check-in, a review request, six months, and the home anniversary.')}</p>
      <div className="lead-grid">
        {d.contacts.length > 0 && <Field label={w('Client')}>{(i) => <select id={i} value={v.contactId} onChange={(e) => setV({ ...v, contactId: e.target.value })}><option value="">Someone new</option>{d.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>}
        <Field label="Closing date">{(i) => <input id={i} type="date" required value={v.closedOn} onChange={(e) => setV({ ...v, closedOn: e.target.value })} />}</Field>
        {!v.contactId && <>
          <Field label="Name">{(i) => <input id={i} type="text" required maxLength={100} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="Instagram handle">{(i) => <input id={i} type="text" maxLength={80} placeholder="@handle" autoCapitalize="none" spellCheck={false} value={v.igHandle} onChange={(e) => setV({ ...v, igHandle: e.target.value })} />}</Field>
          <Field label="Email (optional)">{(i) => <input id={i} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
          <Field label="Phone">{(i) => <input id={i} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />}</Field>
          <Field label="Home address">{(i) => <input id={i} type="text" maxLength={200} value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} />}</Field>
        </>}
      </div>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Start care plan'}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

function PlanList({ c, currentId, onPick }: { c: Client; currentId?: string; onPick: (id: string) => void }) {
  return (
    <ul className="care-list">
      {c.plan.map((t) => {
        const done = t.status === 'sent' || t.status === 'logged', due = dueLabel(t.dueAt);
        return (
          <li key={t.id}>
            <button type="button" className={`care-row ${t.id === currentId ? 'is-on' : ''}`} onClick={() => onPick(t.id)}>
              <span className={`care-dot ${done ? 'is-done' : isOpen(t) && due.hot ? 'is-due' : ''}`}>{done && <Icon name="check" size={14} />}</span>
              <strong>{t.label}</strong>
              {done ? <span className="pill pill-green">{t.status === 'sent' ? 'Sent' : 'Call logged'} · {shortDate(t.doneAt!)}</span> : t.status === 'skipped' ? <span className="pill">Skipped</span> : due.hot ? <span className="pill pill-warm">{due.text === 'Today' ? 'Due today' : 'Overdue'}</span> : <span className="muted">{longDate(t.dueAt)}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function PostClosePage() {
  const q = useQuery<Data>('/api/post-close', ['contact.updated']);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'upcoming' | 'clients' | 'plans'>('upcoming');
  const [type, setType] = useState('');
  const [adding, setAdding] = useState(false);
  const typeId = useId();
  const d = q.data;
  const upcoming = useMemo(() => (d?.clients ?? []).flatMap((c) => c.plan.filter(isOpen).map((t) => ({ c, t }))).filter((x) => !type || x.t.careKey === type).sort((a, b) => a.t.dueAt.localeCompare(b.t.dueAt)), [d, type]);
  const soon = upcoming.filter((x) => new Date(x.t.dueAt).getTime() < Date.now() + 14 * 86400_000);
  const list = soon.length ? soon : upcoming.slice(0, 5);
  const pickedTouch = params.get('touch');
  const picked = upcoming.find((x) => x.t.id === pickedTouch) ?? (d?.clients ?? []).flatMap((c) => c.plan.map((t) => ({ c, t }))).find((x) => x.t.id === pickedTouch) ?? list[0] ?? null;
  const pick = (id: string) => setParams({ touch: id }, { replace: true });
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Post-close follow-up" actions={d?.canManage && <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add follow-up</button>}>
        <p className="muted lead-line">Stay connected after move-in.</p>
      </PageHeader>
      <PageState q={q}>{(data) => (
        <>
          {adding && <AddFollowUp d={data} onDone={async () => { setAdding(false); await q.reload(); }} />}
          <Tabs label="Post-close sections" value={tab} onChange={setTab} tabs={[{ id: 'upcoming', label: 'Upcoming', count: soon.length || undefined }, { id: 'clients', label: w('Past clients'), count: data.clients.length }, { id: 'plans', label: 'Care plans' }]} />
          {tab === 'plans' ? (
            <section className="card stack"><div><h2>Homeowner care plan</h2><p className="muted">{w('Every client who closes gets these touches. Each one is drafted for you and goes out only when you approve it. Closing a transaction starts the plan automatically.')}</p></div>
              <ol className="seq-steps">{data.carePlan.map((p, n) => <li key={p.key}><span className="seq-n">{n + 1}</span><span><strong>{p.label}</strong><span className="muted small">{p.days === 1 ? 'The day after closing' : p.days < 60 ? `${p.days} days after closing` : p.days < 300 ? 'Six months after closing' : 'One year after closing'}</span></span></li>)}</ol></section>
          ) : data.clients.length === 0 ? (
            <Empty title={w('No past clients yet')}><p className="muted">{w('Add a client who has closed, or mark a transaction closed, and their care plan is scheduled for you.')}</p></Empty>
          ) : tab === 'clients' ? (
            <div className="seq-grid">{data.clients.map((c) => (
              <section key={c.id} className="card stack"><header className="who-head"><Avatar name={c.name} /><div><h2>{c.name}</h2><p className="muted">{c.address}{c.closedOn ? ` · Closed ${longDate(c.closedOn)}` : ''}</p></div></header>
                <PlanList c={c} onPick={(id) => { setTab('upcoming'); pick(id); }} /></section>
            ))}</div>
          ) : (
            <div className="split split-drafts">
              <div className="stack-l">
                <section className="card" aria-labelledby="week-title">
                  <header className="card-title-row"><h2 id="week-title">{soon.length ? 'Coming up' : 'Next up'}</h2>
                    <span><label htmlFor={typeId} className="sr-only">Type</label><select id={typeId} value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{data.carePlan.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></span></header>
                  {list.length === 0 ? <p className="muted">Nothing is due. Every planned touch has been handled.</p> : (
                    <ul className="pc-list">{list.map(({ c, t }) => {
                      const due = dueLabel(t.dueAt);
                      return (
                        <li key={t.id}><button type="button" className={`pc-row ${picked?.t.id === t.id ? 'is-on' : ''}`} onClick={() => pick(t.id)}>
                          <Thumb src={c.cover} size="l" /><span className="pc-who"><strong>{c.name}</strong><span className="muted">{c.address}</span></span>
                          <span className="pc-type">{t.label}</span><span className={`pc-due ${due.hot ? 'due-hot' : ''}`}>{due.text}</span>
                          <span className="pill pill-l">{t.status === 'draft' ? 'Review draft' : 'Prepare note'}</span><Icon name="right" size={18} />
                        </button></li>
                      );
                    })}</ul>
                  )}
                </section>
                {picked && <section className="card" aria-labelledby="care-title"><h2 id="care-title">Homeowner care plan</h2><p className="muted">{picked.c.name} · {picked.c.address}</p><PlanList c={picked.c} currentId={picked.t.id} onPick={pick} /></section>}
              </div>
              {picked && (
                <section className="card stack" aria-label={picked.c.name}>
                  <header className="who-head"><Avatar name={picked.c.name} size="l" /><div><h2>{picked.c.name}</h2>{picked.c.igHandle && <p className="muted icon-line"><Icon name="instagram" size={18} />@{picked.c.igHandle}</p>}</div></header>
                  <div className="pc-home"><Thumb src={picked.c.cover} size="cover" /><div><p>{picked.c.address}</p>{picked.c.closedOn && <p className="muted">Closed {longDate(picked.c.closedOn)}</p>}{picked.c.ownerName && <p className="muted">{picked.c.ownerName} · Relationship owner</p>}</div></div>
                  <h3 className="touch-title">{picked.t.label}</h3>
                  {data.canManage ? <TouchPanel key={picked.t.id} touch={picked.t} contact={picked.c} emailConfigured={data.emailConfigured} canMessage={data.instagram.canMessage} onChanged={q.reload} extra="log" /> : <p className="muted">Your role cannot send follow-ups.</p>}
                </section>
              )}
            </div>
          )}
        </>
      )}</PageState>
    </div>
  );
}

import { useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, getWorkspaceId } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Avatar, Empty, ErrorNote, Field, Icon, PageHeader, PageState, Tabs, Thumb, relTime } from '../../ui';
import { ClientNav, dueLabel, longDate, shortDate } from './shared';
import { w } from '../../product';

interface Row { id: string; title: string; side: 'buyer' | 'seller'; clientName: string; status: 'under_contract' | 'closed' | 'cancelled'; closingAt: string | null; coordinator: string | null; total: number; done: number; cover: string | null; next: { title: string; dueOn: string; owner: string } | null }
interface List { transactions: Row[]; canManage: boolean; team: { id: string; name: string }[]; listings: { id: string; title: string }[]; contacts: { id: string; name: string }[] }
interface Task { id: string; title: string; owner: string; dueOn: string | null; status: 'pending' | 'scheduled' | 'waiting' | 'to_schedule' | 'done'; completedAt: string | null; completedBy: string | null; documents: number }
interface Doc { id: string; name: string; mime: string; size: number; createdAt: string; taskId: string | null; uploadedBy: string | null }
interface Detail {
  id: string; title: string; side: 'buyer' | 'seller'; clientName: string; status: Row['status']; cover: string | null; zone: string; closingAt: string | null; closingLocal: string | null; closingLocation: string; coordinator: string | null; assigneeId: string | null;
  people: { name: string; role: string }[]; tasks: Task[]; documents: Doc[]; activity: { id: string; action: string; details: Record<string, any>; createdAt: string; actor: string | null }[]; team: { id: string; name: string }[]; can: { manage: boolean; upload: boolean };
}
const TX: Record<Row['status'], { label: string; cls: string }> = { under_contract: { label: 'Under contract', cls: 'pill-green' }, closed: { label: 'Closed', cls: '' }, cancelled: { label: 'Cancelled', cls: '' } };
const TASK: Record<Task['status'], string> = { pending: 'Pending', scheduled: 'Scheduled', waiting: 'Awaiting receipt', to_schedule: 'To schedule', done: 'Done' };
const ACTION: Record<string, string> = { 'transaction.opened': 'opened the transaction', 'transaction.updated': 'updated the closing details', 'transaction.closed': 'marked it closed', 'transaction.cancelled': 'cancelled it', 'task.added': 'added a task', 'task.completed': 'completed', 'task.updated': 'updated', 'document.uploaded': 'uploaded', 'document.removed': 'removed' };
const EVENTS = ['transaction.updated'] as const;
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function NewTransaction({ d, onDone }: { d: List; onDone: (id?: string) => Promise<void> }) {
  const [v, setV] = useState({ listingId: '', title: '', side: 'buyer', clientName: '', contactId: '', contractOn: new Date().toISOString().slice(0, 10), closingDate: '', closingTime: '10:00', closingLocation: '', assigneeId: '', lender: '' });
  const act = useAction();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => {
    const r = await api<{ id: string }>('/api/transactions', { body: { listingId: v.listingId || null, title: v.title || undefined, side: v.side, clientName: v.clientName, contactId: v.contactId || null, contractOn: v.contractOn,
      closingLocal: v.closingDate ? `${v.closingDate}T${v.closingTime}` : null, closingLocation: v.closingLocation, assigneeId: v.assigneeId || null, people: v.lender.trim() ? [{ name: v.lender.trim(), role: 'Lender' }] : [] } });
    await onDone(r.id);
  }); };
  return (
    <form className="card stack" onSubmit={save}>
      <h2>Open a transaction</h2>
      <p className="muted">Eleven standard tasks are scheduled from the contract and closing dates. You can change any of them.</p>
      <div className="lead-grid">
        <Field label="Property">{(i) => <select id={i} value={v.listingId} onChange={set('listingId')}><option value="">Another address</option>{d.listings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>}</Field>
        {!v.listingId && <Field label="Address">{(i) => <input id={i} type="text" required maxLength={200} value={v.title} onChange={set('title')} />}</Field>}
        <Field label="You represent the">{(i) => <select id={i} value={v.side} onChange={set('side')}><option value="buyer">Buyer</option><option value="seller">Seller</option></select>}</Field>
        <Field label={w('Client')}>{(i) => <select id={i} value={v.contactId} onChange={set('contactId')}><option value="">Type a name</option>{d.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
        {!v.contactId && <Field label={w('Client name')}>{(i) => <input id={i} type="text" maxLength={100} value={v.clientName} onChange={set('clientName')} />}</Field>}
        <Field label="Contract date">{(i) => <input id={i} type="date" required value={v.contractOn} onChange={set('contractOn')} />}</Field>
        <Field label="Closing date">{(i) => <input id={i} type="date" min={v.contractOn} value={v.closingDate} onChange={set('closingDate')} />}</Field>
        <Field label="Closing time">{(i) => <input id={i} type="time" step={900} value={v.closingTime} onChange={set('closingTime')} />}</Field>
        <Field label="Closing location">{(i) => <input id={i} type="text" maxLength={120} placeholder="Title company" value={v.closingLocation} onChange={set('closingLocation')} />}</Field>
        <Field label="Lender (optional)">{(i) => <input id={i} type="text" maxLength={100} value={v.lender} onChange={set('lender')} />}</Field>
        {d.team.length > 1 && <Field label="Coordinator">{(i) => <select id={i} value={v.assigneeId} onChange={set('assigneeId')}><option value="">Not assigned</option>{d.team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Field>}
      </div>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Opening…' : 'Open transaction'}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

export function TransactionsPage() {
  const q = useQuery<List>('/api/transactions', EVENTS);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Transactions" actions={q.data?.canManage && <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Open transaction</button>}>
        <p className="muted lead-line">Every deal from contract to close, with what is due next.</p>
      </PageHeader>
      <PageState q={q}>{(d) => (
        <>
          {adding && <NewTransaction d={d} onDone={async (id) => { setAdding(false); if (id) navigate(`/clients/transactions/${id}`); else await q.reload(); }} />}
          {d.transactions.length === 0 ? <Empty title="No transactions yet"><p className="muted">Open one when a contract is signed. Deadlines, documents and the people involved stay in one place until closing.</p></Empty> : (
            <ul className="card list">{d.transactions.map((t) => (
              <li key={t.id} className="tx-row">
                <Thumb src={t.cover} size="l" />
                <div className="tx-main"><Link to={`/clients/transactions/${t.id}`} className="run-row-title">{t.title}</Link><p className="muted">{t.side === 'buyer' ? 'Buyer' : 'Seller'}{t.clientName ? ` · ${t.clientName}` : ''}{t.closingAt ? ` · Closing ${shortDate(t.closingAt)}` : ''}</p>
                  {t.next && t.status === 'under_contract' && <p className="small"><span className={dueLabel(`${t.next.dueOn}T12:00:00`).hot ? 'due-hot' : 'muted'}>{dueLabel(`${t.next.dueOn}T12:00:00`).text}</span> · {t.next.title} · {t.next.owner}</p>}
                  <div className="progress" role="img" aria-label={`${t.done} of ${t.total} tasks complete`}><span style={{ width: `${t.total ? (t.done / t.total) * 100 : 0}%` }} /></div></div>
                <div className="run-row-side"><span className={`pill pill-l ${TX[t.status].cls}`}>{TX[t.status].label}</span><span className="muted small">{t.done} of {t.total} tasks</span></div>
              </li>
            ))}</ul>
          )}
        </>
      )}</PageState>
    </div>
  );
}

function Tasks({ t, reload }: { t: Detail; reload: () => Promise<void> }) {
  const [owner, setOwner] = useState('');
  const [adding, setAdding] = useState(false);
  const [nt, setNt] = useState({ title: '', owner: '', dueOn: '' });
  const act = useAction();
  const announce = useAnnounce();
  const ownerId = useId();
  const open = t.tasks.filter((k) => k.status !== 'done' && (!owner || k.owner === owner));
  const done = t.tasks.filter((k) => k.status === 'done').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const owners = [...new Set(t.tasks.map((k) => k.owner).filter(Boolean))];
  const patch = (k: Task, body: Record<string, unknown>, said?: string) => void act.run(k.id, async () => { await api(`/api/transactions/${t.id}/tasks/${k.id}`, { method: 'PATCH', body }); if (said) announce(said); await reload(); });
  const add = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => { await api(`/api/transactions/${t.id}/tasks`, { body: { title: nt.title, owner: nt.owner, dueOn: nt.dueOn || null } }); setNt({ title: '', owner: '', dueOn: '' }); setAdding(false); await reload(); }); };
  const first = open[0]?.id;
  return (
    <section className="card" aria-labelledby="dl-title">
      <header className="card-title-row"><h2 id="dl-title">Upcoming deadlines</h2>
        <span className="row">{owners.length > 1 && <><label htmlFor={ownerId} className="sr-only">Owner</label><select id={ownerId} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">All owners</option>{owners.map((o) => <option key={o} value={o}>{o}</option>)}</select></>}
          {t.can.manage && <button type="button" className="btn btn-small" onClick={() => setAdding((a) => !a)}><Icon name="plus" size={16} />Add task</button>}</span></header>
      {adding && <form className="task-new" onSubmit={add}><input type="text" required maxLength={160} aria-label="Task" placeholder="Task" value={nt.title} onChange={(e) => setNt({ ...nt, title: e.target.value })} /><input type="text" maxLength={100} aria-label="Owner" placeholder="Owner" value={nt.owner} onChange={(e) => setNt({ ...nt, owner: e.target.value })} /><input type="date" aria-label="Due date" value={nt.dueOn} onChange={(e) => setNt({ ...nt, dueOn: e.target.value })} /><button type="submit" className="btn btn-primary btn-small" disabled={!!act.busy}>Add</button></form>}
      <ErrorNote error={act.error} />
      {open.length === 0 ? <p className="muted">Nothing is outstanding{owner ? ` for ${owner}` : ''}.</p> : (
        <table className="rows">
          <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
          <tbody>{open.map((k) => {
            const due = k.dueOn ? dueLabel(`${k.dueOn}T12:00:00`) : null;
            return (
              <tr key={k.id} className={k.id === first ? 'is-on' : ''}>
                <th scope="row"><span className="row-main"><button type="button" className="tick" disabled={!t.can.manage || !!act.busy} aria-label={`Mark done: ${k.title}`} onClick={() => patch(k, { status: 'done' }, `${k.title} done.`)} /><strong>{k.title}</strong></span></th>
                <td>{k.owner || 'Unassigned'}</td>
                <td className={due?.hot ? 'due-hot' : ''}>{k.dueOn ? (due!.hot ? due!.text : shortDate(k.dueOn)) : 'No date'}</td>
                <td>{t.can.manage ? <select aria-label={`Status of ${k.title}`} className="status-select" value={k.status} disabled={!!act.busy} onChange={(e) => patch(k, { status: e.target.value })}>{Object.entries(TASK).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : <span className="pill pill-l">{TASK[k.status]}</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
      {done.length > 0 && <><h3 className="sub-h">Recently completed</h3>
        <ul className="done-list">{done.slice(0, 6).map((k) => <li key={k.id}><span className="done-check"><Icon name="check" size={16} /></span><strong>{k.title}</strong><span className="muted">{k.completedAt ? shortDate(k.completedAt) : ''}{k.completedBy ? ` · ${k.completedBy}` : ''}</span>{t.can.manage && <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => patch(k, { status: 'pending' })}>Reopen</button>}</li>)}</ul></>}
    </section>
  );
}

export function TransactionPage() {
  const { id } = useParams();
  const q = useQuery<Detail>(`/api/transactions/${id}`, EVENTS, (e) => !e.data.transactionId || e.data.transactionId === id);
  const [tab, setTab] = useState<'tasks' | 'documents' | 'activity'>('tasks');
  const [editing, setEditing] = useState<{ date: string; time: string; location: string; assigneeId: string } | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  const upload = (files: FileList | null) => {
    const f = files?.[0]; if (!f) return;
    const fd = new FormData(); if (target.current) fd.append('taskId', target.current); fd.append('file', f, f.name);
    void act.run('upload', async () => { await api(`/api/transactions/${id}/documents`, { method: 'POST', form: fd }); announce(`${f.name} uploaded.`); await q.reload(); });
    if (fileRef.current) fileRef.current.value = '';
  };
  const choose = (taskId: string | null) => { target.current = taskId; fileRef.current?.click(); };
  return (
    <div className="page page-xl">
      <ClientNav />
      <input ref={fileRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.txt" onChange={(e) => upload(e.target.files)} />
      <PageState q={q}>{(t) => {
        const total = t.tasks.length, done = t.tasks.filter((k) => k.status === 'done').length;
        const next = t.tasks.find((k) => k.status !== 'done' && k.dueOn);
        const nextDue = next?.dueOn ? dueLabel(`${next.dueOn}T12:00:00`) : null;
        const patch = (key: string, body: Record<string, unknown>, said: string) => void act.run(key, async () => { const r = await api<{ carePlan: boolean }>(`/api/transactions/${t.id}`, { method: 'PATCH', body }); announce(r.carePlan ? `${said} Their post-close care plan has started.` : said); setEditing(null); await q.reload(); });
        const close = () => { if (window.confirm(`Mark ${t.title} closed? ${t.clientName ? `${t.clientName} moves to post-close follow-up.` : ''}`)) patch('close', { status: 'closed' }, 'Marked closed.'); };
        return (
          <>
            <PageHeader title="Contract to close" back={{ to: '/clients/transactions', label: 'Transactions' }} />
            <div className="tx-head">
              <Thumb src={t.cover} size="cover" />
              <div className="tx-head-main"><h2>{t.title}</h2><p className="muted">{t.side === 'buyer' ? 'Buyer' : 'Seller'}{t.clientName ? ` · ${t.clientName}` : ''}</p><p><span className={`pill pill-l ${TX[t.status].cls}`}>{TX[t.status].label}</span></p></div>
              {t.can.manage && t.status === 'under_contract' && <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={close}>Mark closed</button>}
            </div>
            <ErrorNote error={act.error} />
            <Tabs label="Transaction sections" value={tab} onChange={setTab} tabs={[{ id: 'tasks', label: 'Tasks' }, { id: 'documents', label: 'Documents', count: t.documents.length || undefined }, { id: 'activity', label: 'Activity' }]} />
            <div className="split split-drafts">
              {tab === 'tasks' ? <Tasks t={t} reload={q.reload} /> : tab === 'documents' ? (
                <section className="card" aria-labelledby="docs-title">
                  <header className="card-title-row"><h2 id="docs-title">Documents</h2>{t.can.upload && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => choose(null)}><Icon name="plus" size={16} />{act.busy === 'upload' ? 'Uploading…' : 'Upload'}</button>}</header>
                  {t.documents.length === 0 ? <p className="muted">No documents yet. PDFs, images, Word and text files up to 15 MB.</p> : (
                    <ul className="doc-list">{t.documents.map((d) => (
                      <li key={d.id}><Icon name="doc" size={26} /><span><a href={`/api/documents/${d.id}?ws=${getWorkspaceId()}`}><strong>{d.name}</strong></a><span className="muted small">{kb(d.size)} · {relTime(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}{d.taskId ? ` · ${t.tasks.find((k) => k.id === d.taskId)?.title ?? ''}` : ''}</span></span>
                        {t.can.upload && <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => { if (window.confirm(`Remove ${d.name}?`)) void act.run('rm', async () => { await api(`/api/documents/${d.id}`, { method: 'DELETE' }); await q.reload(); }); }}>Remove</button>}</li>
                    ))}</ul>
                  )}
                </section>
              ) : (
                <section className="card" aria-labelledby="act-title"><h2 id="act-title">Activity</h2>
                  <ul className="activity-list">{t.activity.map((a) => <li key={a.id}><span className="dot dot-on" /><span><strong>{a.actor ?? 'Someone'} {ACTION[a.action] ?? a.action}{a.details?.title ? ` “${a.details.title}”` : a.details?.name ? ` ${a.details.name}` : ''}</strong><span className="muted small">{relTime(a.createdAt)}</span></span></li>)}</ul></section>
              )}
              <div className="stack-l">
                <section className="card stack" aria-labelledby="closing-title">
                  <div><p className="form-label" id="closing-title">Closing</p>
                    {t.closingAt ? <><p className="closing-date">{new Date(t.closingAt).toLocaleDateString('en-US', { timeZone: t.zone, weekday: 'long', month: 'short', day: 'numeric' })}</p><p className="muted">{new Date(t.closingAt).toLocaleTimeString('en-US', { timeZone: t.zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</p></> : <p className="closing-date">Not scheduled</p>}</div>
                  {editing ? (
                    <div className="stack">
                      <div className="grid-3"><Field label="Date">{(i) => <input id={i} type="date" value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />}</Field><Field label="Time">{(i) => <input id={i} type="time" step={900} value={editing.time} onChange={(e) => setEditing({ ...editing, time: e.target.value })} />}</Field></div>
                      <Field label="Location">{(i) => <input id={i} type="text" maxLength={120} value={editing.location} onChange={(e) => setEditing({ ...editing, location: e.target.value })} />}</Field>
                      <Field label="Coordinator">{(i) => <select id={i} value={editing.assigneeId} onChange={(e) => setEditing({ ...editing, assigneeId: e.target.value })}><option value="">Not assigned</option>{t.team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Field>
                      <div className="row"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => patch('save', { closingLocal: editing.date ? `${editing.date}T${editing.time || '10:00'}` : null, closingLocation: editing.location, assigneeId: editing.assigneeId || null }, 'Closing details saved.')}>Save</button><button type="button" className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button></div>
                    </div>
                  ) : (
                    <>
                      <dl className="kv2"><div><dt>Location</dt><dd>{t.closingLocation || 'Not set'}</dd></div><div><dt>Coordinator</dt><dd>{t.coordinator ?? 'Not assigned'}</dd></div></dl>
                      {t.can.manage && <div className="row"><button type="button" className="btn btn-small" onClick={() => setEditing({ date: t.closingLocal?.slice(0, 10) ?? '', time: t.closingLocal?.slice(11, 16) ?? '10:00', location: t.closingLocation, assigneeId: t.assigneeId ?? '' })}>Edit closing</button></div>}
                    </>
                  )}
                  <div><p className="form-label">People</p><ul className="people">{t.people.map((p, n) => <li key={n}><Avatar name={p.name} size="s" /><span>{p.name} <span className="muted">· {p.role}</span></span></li>)}</ul></div>
                </section>
                {next && t.status === 'under_contract' && (
                  <section className="card next-card" aria-labelledby="next-title">
                    <p className="warm-text form-label" id="next-title">Next deadline</p>
                    <p className="next-name">{next.title}</p>
                    <p className="muted">{nextDue!.hot ? (nextDue!.text === 'Today' ? 'Due today' : 'Overdue') : `Due ${nextDue!.text === 'Tomorrow' ? 'tomorrow' : longDate(next.dueOn!)}`}{next.owner ? ` · ${next.owner}` : ''}</p>
                    {t.can.upload && <button type="button" className="btn btn-large btn-block" disabled={!!act.busy} onClick={() => choose(next.id)}>{act.busy === 'upload' ? 'Uploading…' : /receipt|disclosure|appraisal|agreement/i.test(next.title) ? `Upload ${next.title.replace(/^(Review|Earnest money) /i, '').toLowerCase().includes('receipt') ? 'receipt' : 'document'}` : 'Upload a document and complete'}</button>}
                  </section>
                )}
              </div>
            </div>
            <div className="tx-progress"><span>{done} of {total} tasks complete</span><div className="progress" role="img" aria-label={`${done} of ${total} tasks complete`}><span style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div></div>
          </>
        );
      }}</PageState>
    </div>
  );
}

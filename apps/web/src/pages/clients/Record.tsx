// A person's record beyond the list: their timeline, notes and tasks, the pipeline board, and duplicates.
import { useId, useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Avatar, ErrorNote, Icon } from '../../ui';
import { shortDate } from './shared';

interface Item { at: string; type: string; title: string; text: string | null; by: string | null; ref?: string }
interface Note { id: string; body: string; createdAt: string; by: string | null }
interface Task { id: string; contactId: string; contactName: string; title: string; dueOn: string | null; doneAt: string | null }
interface RecordData { items: Item[]; notes: Note[]; tasks: Task[] }
const EVENTS = ['contact.updated', 'inbox.updated'] as const;
const TONE: Record<string, string> = { message: 'in', comment: 'in', reply: 'out', followup: 'out', note: 'note', task: 'note', task_done: 'done', stage: 'mark', created: 'mark', merged: 'mark' };
const dueText = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null);
const overdue = (d: string | null) => !!d && d < new Date().toISOString().slice(0, 10);

/** Everything that happened with one person, newest first. */
export function RecordTimeline({ contactId }: { contactId: string }) {
  const q = useQuery<RecordData>(`/api/contacts/${contactId}/timeline`, EVENTS);
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <span className="sk sk-block" />;
  if (q.data.items.length === 0) return <p className="muted">Nothing yet.</p>;
  return (
    <ol className="tl">
      {q.data.items.map((i, n) => (
        <li key={`${i.at}-${n}`} className={`tl-item tl-${TONE[i.type] ?? 'mark'}`}>
          <span className="tl-dot" aria-hidden="true" />
          <div><p className="tl-title">{i.title}{(i.type === 'message' || i.type === 'comment') && i.ref && <> · <Link to={`/inbox?item=${i.ref}`}>Open</Link></>}</p>
            {i.text && <p className="tl-text">{i.text}</p>}
            <p className="muted small">{shortDate(i.at)}{i.by ? ` · ${i.by}` : ''}</p></div>
        </li>))}
    </ol>
  );
}

/** Notes about the person and things to do for them. */
export function NotesTasks({ contactId, canManage }: { contactId: string; canManage: boolean }) {
  const q = useQuery<RecordData>(`/api/contacts/${contactId}/timeline`, EVENTS);
  const act = useAction();
  const [note, setNote] = useState('');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const ids = { note: useId(), task: useId(), due: useId() };
  const run = (key: string, fn: () => Promise<unknown>) => void act.run(key, async () => { await fn(); await q.reload(); });
  const addNote = (e: FormEvent) => { e.preventDefault(); run('note', async () => { await api(`/api/contacts/${contactId}/notes`, { body: { body: note } }); setNote(''); }); };
  const addTask = (e: FormEvent) => { e.preventDefault(); run('task', async () => { await api(`/api/contacts/${contactId}/tasks`, { body: { title, dueOn: due || null } }); setTitle(''); setDue(''); }); };
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <span className="sk sk-block" />;
  const { notes, tasks } = q.data;
  return (
    <div className="stack">
      <section className="stack-s" aria-label="Tasks">
        <h3 className="rec-h">To do</h3>
        {tasks.length === 0 && <p className="muted small">Nothing to do for this person.</p>}
        <ul className="rec-tasks">{tasks.map((t) => (
          <li key={t.id} className={t.doneAt ? 'is-done' : ''}>
            <label><input type="checkbox" checked={!!t.doneAt} disabled={!canManage || !!act.busy} onChange={(e) => run(t.id, () => api(`/api/contact-tasks/${t.id}`, { method: 'PATCH', body: { done: e.target.checked } }))} /><span>{t.title}</span></label>
            {t.dueOn && !t.doneAt && <span className={`rec-due${overdue(t.dueOn) ? ' is-late' : ''}`}>{overdue(t.dueOn) ? 'Overdue · ' : 'Due '}{dueText(t.dueOn)}</span>}
            {canManage && <button type="button" className="icon-btn" aria-label={`Delete task: ${t.title}`} disabled={!!act.busy} onClick={() => run(t.id, () => api(`/api/contact-tasks/${t.id}`, { method: 'DELETE' }))}><Icon name="close" size={16} /></button>}
          </li>))}</ul>
        {canManage && <form className="rec-add" onSubmit={addTask}>
          <label htmlFor={ids.task} className="sr-only">New task</label><input id={ids.task} type="text" required maxLength={200} placeholder="Add a task, e.g. Send measurements" value={title} onChange={(e) => setTitle(e.target.value)} />
          <label htmlFor={ids.due} className="sr-only">Due date</label><input id={ids.due} type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          <button type="submit" className="btn btn-small" disabled={!!act.busy}>Add</button></form>}
      </section>
      <section className="stack-s" aria-label="Notes">
        <h3 className="rec-h">Notes</h3>
        {canManage && <form className="stack-s" onSubmit={addNote}>
          <label htmlFor={ids.note} className="sr-only">New note</label><textarea id={ids.note} rows={2} required maxLength={4000} placeholder="Add a note only your team sees" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row"><button type="submit" className="btn btn-small" disabled={!!act.busy || !note.trim()}>Save note</button></div></form>}
        {notes.length === 0 && <p className="muted small">No notes yet.</p>}
        <ul className="rec-notes">{notes.map((n) => (
          <li key={n.id}><p>{n.body}</p><p className="muted small">{shortDate(n.createdAt)}{n.by ? ` · ${n.by}` : ''}
            {canManage && <> · <button type="button" className="link-btn" disabled={!!act.busy} onClick={() => { if (window.confirm('Delete this note?')) run(n.id, () => api(`/api/contact-notes/${n.id}`, { method: 'DELETE' })); }}>Delete</button></>}</p></li>))}</ul>
      </section>
      <ErrorNote error={act.error} />
    </div>
  );
}

export interface BoardCard { id: string; name: string; stage: string; igHandle: string | null; next: { label: string } | null }
/** People by stage. Drag a card to another column, or use its menu; both do the same thing. */
export function Board({ contacts, stages, canManage, selected, onPick, onMove }: { contacts: BoardCard[]; stages: [string, string][]; canManage: boolean; selected: string | null; onPick: (id: string) => void; onMove: (id: string, stage: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const drop = (e: DragEvent, stage: string) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); const c = contacts.find((x) => x.id === id); if (c && c.stage !== stage) onMove(id, stage); };
  const known = new Set(stages.map(([k]) => k));
  // Someone in a stage this product does not offer still shows, in the last column.
  const col = (k: string, last: boolean) => contacts.filter((c) => c.stage === k || (last && !known.has(c.stage)));
  return (
    <div className="board" role="list" aria-label="People by stage">
      {stages.map(([k, label], n) => { const cards = col(k, n === stages.length - 1); return (
        <section key={k} role="listitem" className={`board-col${over === k ? ' is-over' : ''}`} aria-label={`${label}, ${cards.length}`}
          onDragOver={canManage ? (e) => { e.preventDefault(); setOver(k); } : undefined} onDragLeave={() => setOver((o) => (o === k ? null : o))} onDrop={canManage ? (e) => drop(e, k) : undefined}>
          <h3 className="board-head">{label}<span>{cards.length}</span></h3>
          <ul>{cards.map((c) => (
            <li key={c.id} className={`board-card${selected === c.id ? ' is-on' : ''}`} draggable={canManage} onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; }}>
              <button type="button" className="board-open" onClick={() => onPick(c.id)}><Avatar name={c.name} /><span><strong>{c.name}</strong><span className="muted small">{c.next ? c.next.label : c.igHandle && c.name !== `@${c.igHandle}` ? `@${c.igHandle}` : 'Nothing planned'}</span></span></button>
              {canManage && <select aria-label={`Move ${c.name} to`} value={known.has(c.stage) ? c.stage : ''} onChange={(e) => e.target.value && onMove(c.id, e.target.value)}>{!known.has(c.stage) && <option value="">Move to…</option>}{stages.map(([s, l]) => <option key={s} value={s}>{l}</option>)}</select>}
            </li>))}</ul>
          {cards.length === 0 && <p className="muted small board-empty">Nobody here yet.</p>}
        </section>); })}
    </div>
  );
}

interface Dup { reason: string; contacts: { id: string; name: string; igHandle: string | null; email: string | null; phone: string | null; createdAt: string }[] }
/** Records that look like the same person, with one step to fold them together. */
export function Duplicates({ canManage, onChanged }: { canManage: boolean; onChanged: () => Promise<unknown> }) {
  const q = useQuery<Dup[]>('/api/contact-duplicates', ['contact.updated']);
  const act = useAction();
  const announce = useAnnounce();
  if (!q.data?.length) return null;
  const merge = (keep: Dup['contacts'][number], other: Dup['contacts'][number]) => {
    if (!window.confirm(`Merge ${other.name} into ${keep.name}? Their messages, notes, tasks and follow-ups are kept together on one record. This cannot be undone.`)) return;
    void act.run(other.id, async () => { await api(`/api/contacts/${keep.id}/merge`, { body: { otherId: other.id } }); announce(`${other.name} merged into ${keep.name}.`); await q.reload(); await onChanged(); });
  };
  return (
    <section className="card stack-s dups" aria-labelledby="dups-title">
      <h2 id="dups-title">{q.data.length === 1 ? 'Two records look like the same person' : `${q.data.length} sets of records look like the same person`}</h2>
      <ul>{q.data.slice(0, 5).map((g) => { const [keep, ...rest] = g.contacts; return (
        <li key={g.contacts.map((c) => c.id).join()}>
          <span><strong>{g.contacts.map((c) => c.name).join(' and ')}</strong><span className="muted small">{g.reason}: {keep.igHandle ? `@${keep.igHandle}` : keep.email ?? keep.phone}</span></span>
          {canManage && rest.map((o) => <button key={o.id} type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => merge(keep, o)}>{act.busy === o.id ? 'Merging…' : rest.length > 1 ? `Merge ${o.name}` : 'Merge'}</button>)}
        </li>); })}</ul>
      <ErrorNote error={act.error} />
    </section>
  );
}

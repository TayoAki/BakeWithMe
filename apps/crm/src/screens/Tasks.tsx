import { useState } from 'react';
import { crm } from '../api/http';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { due } from '../lib/format';
import { Avatar, Btn, Empty } from '../ui/kit';

export function Tasks() {
  const tasks = useQuery(() => crm.listTasks());
  const contacts = useQuery(() => crm.listContacts());
  const now = useNow();
  const [title, setTitle] = useState('');
  const [cid, setCid] = useState('');
  const [when, setWhen] = useState('1');
  const endOfDay = new Date(now); endOfDay.setUTCHours(23, 59, 59, 999);
  const all = (tasks ?? []).slice().sort((a, b) => a.due_at.localeCompare(b.due_at));
  const groups: [string, typeof all][] = [
    ['Overdue', all.filter(t => !t.done_at && Date.parse(t.due_at) < now)],
    ['Today', all.filter(t => !t.done_at && Date.parse(t.due_at) >= now && Date.parse(t.due_at) <= +endOfDay)],
    ['Upcoming', all.filter(t => !t.done_at && Date.parse(t.due_at) > +endOfDay)],
    ['Done', all.filter(t => t.done_at)],
  ];
  const add = async () => {
    if (!title.trim()) return;
    const thread = contacts?.find(r => r.contact.id === cid)?.thread;
    await crm.createTask({ title: title.trim(), due_at: new Date(now + Number(when) * 86400_000).toISOString(), contact_id: cid || null, thread_id: thread?.id ?? null });
    setTitle(''); toast('Follow-up added');
  };
  return (
    <div className="page narrow-page">
      <header className="page-head"><h1>Follow-ups</h1><span className="muted">{groups[0][1].length} overdue · {groups[1][1].length} due today</span></header>
      <form className="inline-form" onSubmit={e => { e.preventDefault(); void add(); }}>
        <input aria-label="Follow-up" placeholder="Add a follow-up…" value={title} onChange={e => setTitle(e.target.value)} />
        <select aria-label="Contact" value={cid} onChange={e => setCid(e.target.value)}>
          <option value="">No contact</option>
          {contacts?.map(r => <option key={r.contact.id} value={r.contact.id}>{r.contact.display_name}</option>)}
        </select>
        <select aria-label="Due" value={when} onChange={e => setWhen(e.target.value)}>
          <option value="0.1">In 2 hours</option><option value="1">Tomorrow</option><option value="3">In 3 days</option><option value="7">Next week</option>
        </select>
        <Btn kind="primary" type="submit" disabled={!title.trim()}>Add</Btn>
      </form>
      {groups.map(([name, list]) => list.length > 0 && (
        <section key={name} className="tgroup">
          <h2 className={name === 'Overdue' ? 'danger' : ''}>{name} <span className="muted">{list.length}</span></h2>
          <ul>
            {list.map(t => (
              <li key={t.id} className={t.done_at ? 'done' : ''}>
                <input type="checkbox" checked={!!t.done_at} aria-label={t.title} onChange={() => { void crm.toggleTask(t.id); if (!t.done_at) toast('Nice. Follow-up done'); }} />
                <span className="grow">{t.title}{t.source === 'automation' && <span className="badge muted">Automation</span>}</span>
                {t.contact && <button className="who-mini" onClick={() => go(t.thread_id ? `/inbox/${t.thread_id}` : `/contacts/${t.contact!.id}`)}><Avatar c={t.contact} size={22} />{t.contact.display_name}</button>}
                <span className={`small ${!t.done_at && Date.parse(t.due_at) < now ? 'danger' : 'muted'}`}>{t.done_at ? 'Done' : due(t.due_at, now)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {tasks && tasks.length === 0 && <Empty title="No follow-ups" />}
    </div>
  );
}

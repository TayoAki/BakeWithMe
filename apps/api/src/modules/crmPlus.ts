// A customer's record beyond the list: one timeline of everything that happened, notes, things to do,
// and folding two records for the same person into one.
import { z } from 'zod';
import { audit, emit, many, one, type Db } from '../db.js';
import { HttpError } from '../lib/http.js';

export interface TimelineItem { at: string; type: 'created' | 'stage' | 'merged' | 'comment' | 'message' | 'reply' | 'note' | 'task' | 'task_done' | 'followup'; title: string; text: string | null; by: string | null; ref?: string }

const short = (s: unknown, n = 280) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Everything that happened with one person, newest first: what they wrote, what was sent, and what was done on the record. */
export async function timeline(db: Db, contactId: string, stageLabel: (k: string) => string = (k) => k): Promise<TimelineItem[]> {
  const c = await one(db, 'select id, ig_handle from contacts where id = $1', [contactId]);
  if (!c) throw new HttpError(404, 'Contact not found.');
  const out: TimelineItem[] = [];
  for (const e of await many(db, 'select kind, detail, at from contact_events where contact_id = $1 order by at desc limit 60', [contactId])) {
    if (e.kind === 'created') out.push({ at: e.at, type: 'created', title: 'Record created', text: null, by: null });
    else if (e.kind === 'stage') out.push({ at: e.at, type: 'stage', title: `Moved from ${stageLabel(e.detail.from)} to ${stageLabel(e.detail.to)}`, text: null, by: null });
    else if (e.kind === 'shared') out.push({ at: e.at, type: 'stage', title: `Shared their ${(e.detail.what ?? ['details']).join(' and ')}`, text: null, by: null });
    else out.push({ at: e.at, type: 'merged', title: `Merged with ${e.detail.name ?? 'another record'}`, text: null, by: e.detail.by ?? null });
  }
  if (c.ig_handle) {
    for (const m of await many(db, `select i.id, i.kind, i.body, i.received_at, i.reply_text, i.replied_at, i.auto_replied, i.reply_via, i.status, l.title
      from inbox_items i left join listings l on l.id = i.listing_id where lower(i.from_handle) = lower($1) order by i.received_at desc limit 60`, [c.ig_handle])) {
      out.push({ at: m.received_at, type: m.kind === 'dm' ? 'message' : 'comment', title: m.kind === 'dm' ? 'They messaged' : `They commented${m.title ? ` on ${m.title}` : ''}`, text: short(m.body), by: null, ref: m.id });
      if (m.status === 'replied' && m.reply_text) out.push({ at: m.replied_at ?? m.received_at, type: 'reply', title: `${m.auto_replied ? 'Replied automatically' : 'You replied'}${m.kind === 'comment' ? (m.reply_via === 'dm' ? ' by private message' : ' under the post') : ''}`, text: short(m.reply_text), by: null, ref: m.id });
    }
  }
  for (const t of await many(db, `select t.label, t.note, t.status, t.channel, t.done_at, t.body from touches t where t.contact_id = $1 and t.status in ('sent','logged') and t.done_at is not null order by t.done_at desc limit 40`, [contactId])) {
    out.push({ at: t.done_at, type: 'followup', title: `${t.status === 'sent' ? 'Follow-up sent' : 'Follow-up logged'}: ${t.label}`, text: short(t.note || t.body) || null, by: null });
  }
  for (const n of await many(db, `select n.id, n.body, n.created_at, u.name from contact_notes n left join users u on u.id = n.created_by where n.contact_id = $1 order by n.created_at desc limit 60`, [contactId])) {
    out.push({ at: n.created_at, type: 'note', title: 'Note', text: n.body, by: n.name ?? null, ref: n.id });
  }
  for (const t of await many(db, `select t.id, t.title, t.created_at, t.done_at, u.name, d.name as done_name from contact_tasks t left join users u on u.id = t.created_by left join users d on d.id = t.done_by where t.contact_id = $1 order by t.created_at desc limit 60`, [contactId])) {
    out.push({ at: t.created_at, type: 'task', title: `Task added: ${t.title}`, text: null, by: t.name ?? null, ref: t.id });
    if (t.done_at) out.push({ at: t.done_at, type: 'task_done', title: `Task done: ${t.title}`, text: null, by: t.done_name ?? null, ref: t.id });
  }
  return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 150);
}

// ---------- notes ----------
export async function listNotes(db: Db, contactId: string) {
  return many(db, `select n.id, n.body, n.created_at as "createdAt", u.name as by from contact_notes n left join users u on u.id = n.created_by where n.contact_id = $1 order by n.created_at desc limit 100`, [contactId]);
}
export async function addNote(db: Db, ws: string, userId: string, contactId: string, raw: unknown) {
  const b = z.object({ body: z.string().trim().min(1, 'Write the note first.').max(4000) }).parse(raw);
  if (!(await one(db, 'select 1 from contacts where id = $1', [contactId]))) throw new HttpError(404, 'Contact not found.');
  const n = await one(db, 'insert into contact_notes(workspace_id, contact_id, body, created_by) values ($1,$2,$3,$4) returning id', [ws, contactId, b.body, userId]);
  await emit(db, ws, 'contact.updated', { contactId });
  return { id: n.id as string };
}
export async function deleteNote(db: Db, ws: string, noteId: string) {
  const r = await one(db, 'delete from contact_notes where id = $1 returning contact_id', [noteId]);
  if (!r) throw new HttpError(404, 'Note not found.');
  await emit(db, ws, 'contact.updated', { contactId: r.contact_id });
}

// ---------- tasks ----------
const TASK = `t.id, t.contact_id as "contactId", c.name as "contactName", t.title, to_char(t.due_on, 'YYYY-MM-DD') as "dueOn", t.done_at as "doneAt", t.created_at as "createdAt"`;
export async function listTasks(db: Db, contactId: string | null) {
  return many(db, `select ${TASK} from contact_tasks t join contacts c on c.id = t.contact_id where ($1::uuid is null or t.contact_id = $1) and ($1::uuid is not null or t.done_at is null)
    order by (t.done_at is not null), t.due_on nulls last, t.created_at desc limit 200`, [contactId]);
}
export async function addTask(db: Db, ws: string, userId: string, contactId: string, raw: unknown) {
  const b = z.object({ title: z.string().trim().min(1, 'Say what needs doing.').max(200), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(raw);
  if (!(await one(db, 'select 1 from contacts where id = $1', [contactId]))) throw new HttpError(404, 'Contact not found.');
  const t = await one(db, 'insert into contact_tasks(workspace_id, contact_id, title, due_on, created_by) values ($1,$2,$3,$4,$5) returning id', [ws, contactId, b.title, b.dueOn ?? null, userId]);
  await emit(db, ws, 'contact.updated', { contactId });
  return { id: t.id as string };
}
export async function setTask(db: Db, ws: string, userId: string, taskId: string, raw: unknown) {
  const b = z.object({ done: z.boolean().optional(), title: z.string().trim().min(1).max(200).optional(), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(raw);
  const cur = await one(db, 'select * from contact_tasks where id = $1 for update', [taskId]);
  if (!cur) throw new HttpError(404, 'Task not found.');
  const done = b.done === undefined ? Boolean(cur.done_at) : b.done;
  await db.query('update contact_tasks set title = $2, due_on = $3, done_at = $4, done_by = $5 where id = $1',
    [taskId, b.title ?? cur.title, b.dueOn === undefined ? cur.due_on : b.dueOn, done ? cur.done_at ?? new Date() : null, done ? cur.done_by ?? userId : null]);
  await emit(db, ws, 'contact.updated', { contactId: cur.contact_id });
}
export async function deleteTask(db: Db, ws: string, taskId: string) {
  const r = await one(db, 'delete from contact_tasks where id = $1 returning contact_id', [taskId]);
  if (!r) throw new HttpError(404, 'Task not found.');
  await emit(db, ws, 'contact.updated', { contactId: r.contact_id });
}

// ---------- the same person twice ----------
const digits = (p: unknown) => String(p ?? '').replace(/\D/g, '');
/** Records that look like the same person: the same Instagram handle, email address or phone number. */
export async function duplicates(db: Db) {
  const rows = await many(db, `select id, name, ig_handle as "igHandle", email, phone, stage, created_at as "createdAt" from contacts order by created_at limit 2000`);
  const groups = new Map<string, { reason: string; ids: Set<string> }>();
  const add = (key: string, reason: string, id: string) => { const g = groups.get(key) ?? { reason, ids: new Set<string>() }; g.ids.add(id); groups.set(key, g); };
  for (const r of rows) {
    if (r.igHandle) add(`ig:${String(r.igHandle).toLowerCase()}`, 'Same Instagram handle', r.id);
    if (r.email) add(`em:${String(r.email).toLowerCase().trim()}`, 'Same email address', r.id);
    if (digits(r.phone).length >= 7) add(`ph:${digits(r.phone).slice(-10)}`, 'Same phone number', r.id);
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set<string>(), out: { reason: string; contacts: typeof rows }[] = [];
  for (const g of groups.values()) {
    if (g.ids.size < 2) continue;
    const key = [...g.ids].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ reason: g.reason, contacts: [...g.ids].map((id) => byId.get(id)!) });
  }
  return out;
}

const RANK = ['other', 'follower', 'buyer_lead', 'seller_lead', 'shopper', 'customer', 'past_client', 'vip'];
/**
 * Folds one record into another. The kept record's own details win; blanks are filled from the other, and everything
 * that hung off the other (follow-ups, notes, tasks, history) moves across before it is removed.
 */
export async function mergeContacts(db: Db, ws: string, userId: string, keepId: string, otherId: string) {
  if (keepId === otherId) throw new HttpError(422, 'Choose two different records.');
  const [first, second] = [keepId, otherId].sort(); // always locked in the same order
  await db.query('select 1 from contacts where id in ($1,$2) order by id for update', [first, second]);
  const k = await one(db, 'select * from contacts where id = $1', [keepId]), o = await one(db, 'select * from contacts where id = $1', [otherId]);
  if (!k || !o) throw new HttpError(404, 'Contact not found.');
  const handleName = (n: string) => String(n).startsWith('@');
  const name = handleName(k.name) && !handleName(o.name) ? o.name : k.name;
  const stage = RANK.indexOf(o.stage) > RANK.indexOf(k.stage) ? o.stage : k.stage;
  const notes = [k.notes, o.notes].filter((x: string) => x && x.trim()).join('\n\n');
  // The other record lets go of its handle first, so the kept one can take it.
  await db.query('update contacts set ig_handle = null, ig_user_id = null where id = $1', [otherId]);
  await db.query(`update contacts set name = $2, email = $3, phone = $4, ig_handle = $5, ig_user_id = $6, address = $7, listing_id = $8, lead_id = $9, owner_user_id = $10, closed_on = $11,
      sequence_id = $12, notes = $13, profile = $14, stage = $15, updated_at = now() where id = $1`,
    [keepId, name, k.email ?? o.email, k.phone ?? o.phone, k.ig_handle ?? o.ig_handle, k.ig_user_id ?? o.ig_user_id, k.address || o.address, k.listing_id ?? o.listing_id, k.lead_id ?? o.lead_id,
      k.owner_user_id ?? o.owner_user_id, k.closed_on ?? o.closed_on, k.sequence_id ?? o.sequence_id, notes, JSON.stringify({ ...(o.profile ?? {}), ...(k.profile ?? {}) }), stage]);
  // Everything that points at the other record now points at the kept one, whichever table it lives in.
  const tables = await many(db, `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'contact_id' and table_name <> 'contact_events'`);
  let moved = 0;
  for (const t of tables) moved += (await db.query(`update "${String(t.table_name).replace(/"/g, '')}" set contact_id = $1 where contact_id = $2`, [keepId, otherId])).rowCount ?? 0;
  await db.query(`update contact_events set contact_id = $1 where contact_id = $2 and kind <> 'created'`, [keepId, otherId]);
  const who = await one(db, 'select name from users where id = $1', [userId]);
  await db.query(`insert into contact_events(workspace_id, contact_id, kind, detail) values ($1,$2,'merged',$3)`, [ws, keepId, JSON.stringify({ name: o.name, by: who?.name ?? null })]);
  await db.query('delete from contacts where id = $1', [otherId]);
  await audit(db, ws, { type: 'user', id: userId }, 'contact.merged', keepId, { from: otherId, name: o.name, moved });
  await emit(db, ws, 'contact.updated', { contactId: keepId });
  return { id: keepId, moved };
}

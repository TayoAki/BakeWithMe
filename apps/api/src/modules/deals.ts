// Buyer showings, transactions from contract to close, their documents, and seller packs.
import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { sign, verifySig } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { normalizePhoto } from '../lib/render.js';
import { storage } from '../lib/storage.js';
import { recordUsage } from '../lib/usage.js';
import { createContact, startCarePlan } from './crm.js';
import { readListingPage } from './listings.js';
import { coverUrls } from './routines.js';
import { memberOf, requirePerm, teamNames } from './team.js';

const zoneOf = async (db: Db) => (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
const local = (iso: string, zone: string) => { const d = DateTime.fromISO(iso, { zone }); if (!d.isValid) throw new HttpError(422, 'That date or time is not valid.'); return d; };

// ---------- buyer showings ----------
const showingInput = z.object({
  contactId: z.string().uuid().optional(), buyer: z.object({ name: z.string().min(1).max(100), igHandle: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }).optional(),
  listingId: z.string().uuid().nullish(), address: z.string().trim().max(200).optional(), place: z.string().trim().max(120).optional(),
  price: z.number().positive().max(1e9).nullish(), beds: z.number().min(0).max(50).nullish(), baths: z.number().min(0).max(50).nullish(),
  startLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/), minutes: z.number().int().min(10).max(240).default(30),
  host: z.string().max(100).default(''), access: z.string().max(200).default(''), notes: z.string().max(2000).default(''),
});

export async function createShowing(db: Db, ws: string, userId: string, raw: unknown) {
  const b = showingInput.parse(raw);
  const zone = await zoneOf(db);
  let contactId = b.contactId;
  if (!contactId) { if (!b.buyer) throw new HttpError(422, 'Choose the buyer this showing is for.'); contactId = (await createContact(db, ws, userId, { ...b.buyer, stage: 'buyer_lead' })).id; }
  let address = b.address ?? '', place = b.place ?? '', price = b.price ?? null, beds = b.beds ?? null, baths = b.baths ?? null;
  if (b.listingId) {
    const l = await one(db, 'select l.title, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [b.listingId]);
    if (!l) throw new HttpError(404, 'Listing not found.');
    address = l.title; place = [l.facts.city, l.facts.state].filter(Boolean).join(', '); price = l.facts.price ?? null; beds = l.facts.beds ?? null; baths = l.facts.baths ?? null;
  }
  if (!address) throw new HttpError(422, 'Add the property address.');
  const start = local(b.startLocal, zone);
  const clash = await one(db, `select address from showings where contact_id = $1 and status <> 'cancelled' and start_at < $3 and start_at + make_interval(mins => minutes) > $2`, [contactId, start.toJSDate(), start.plus({ minutes: b.minutes }).toJSDate()]);
  if (clash) throw new HttpError(409, `That overlaps the showing at ${clash.address}. Pick another time.`);
  const s = await one(db, `insert into showings(workspace_id, contact_id, listing_id, address, place, price, beds, baths, start_at, minutes, host, access, notes, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [ws, contactId, b.listingId ?? null, address, place, price, beds, baths, start.toJSDate(), b.minutes, b.host, b.access, b.notes, userId]);
  await audit(db, ws, { type: 'user', id: userId }, 'showing.scheduled', s.id);
  await emit(db, ws, 'showing.updated', { showingId: s.id });
  return { id: s.id as string, contactId, date: start.toISODate() };
}

export async function updateShowing(db: Db, ws: string, userId: string, id: string, raw: unknown) {
  const b = z.object({ status: z.enum(['requested', 'confirmed', 'completed', 'cancelled']).optional(), notes: z.string().max(2000).optional(), feedback: z.string().max(2000).optional(), host: z.string().max(100).optional(), access: z.string().max(200).optional() }).parse(raw);
  const u = await one(db, `update showings set status = coalesce($2, case when $4::text is not null and $4 <> '' and status in ('requested','confirmed') then 'completed' else status end), notes = coalesce($3, notes), feedback = coalesce($4, feedback), host = coalesce($5, host), access = coalesce($6, access) where id = $1 returning id`,
    [id, b.status ?? null, b.notes ?? null, b.feedback ?? null, b.host ?? null, b.access ?? null]);
  if (!u) throw new HttpError(404, 'Showing not found.');
  if (b.status) await audit(db, ws, { type: 'user', id: userId }, `showing.${b.status}`, id);
  await emit(db, ws, 'showing.updated', { showingId: id });
}

const tourRows = async (db: Db, contactId: string, date: string, zone: string) => {
  const rows = await many(db, `select id, listing_id as "listingId", address, place, price, beds, baths, start_at as "startAt", minutes, status, host, access, notes, feedback from showings
    where contact_id = $1 and (start_at at time zone $3)::date = $2::date and status <> 'cancelled' order by start_at`, [contactId, date, zone]);
  const covers = await coverUrls(db, rows.map((r) => r.listingId));
  return rows.map((r, i) => {
    const start = DateTime.fromJSDate(new Date(r.startAt), { zone }), end = start.plus({ minutes: r.minutes });
    const prevEnd = i ? DateTime.fromJSDate(new Date(rows[i - 1].startAt), { zone }).plus({ minutes: rows[i - 1].minutes }) : null;
    return { ...r, cover: covers.get(r.listingId) ?? null, time: `${start.toFormat('h:mm')}–${end.toFormat('h:mm a')}`, gapMinutes: prevEnd ? Math.round(start.diff(prevEnd, 'minutes').minutes) : null };
  });
};

export async function listShowings(db: Db, ws: string, userId: string, contactId?: string, date?: string) {
  const me = await memberOf(db, userId);
  const zone = await zoneOf(db);
  const buyers = await many(db, `select c.id, c.name, c.profile, (select count(*)::int from showings s where s.contact_id = c.id and s.status <> 'cancelled' and s.start_at > now() - interval '1 day') as upcoming
    from contacts c where (c.stage = 'buyer_lead' or exists (select 1 from showings s where s.contact_id = c.id)) and ($1::uuid is null or c.owner_user_id = $1) order by upcoming desc, c.name limit 100`, [me.access === 'assigned' ? me.userId : null]);
  const buyer = buyers.find((b) => b.id === contactId) ?? buyers[0] ?? null;
  const dates = buyer ? (await many(db, `select distinct to_char((start_at at time zone $2)::date, 'YYYY-MM-DD') as d from showings where contact_id = $1 and status <> 'cancelled' order by d`, [buyer.id, zone])).map((r) => r.d as string) : [];
  const today = DateTime.now().setZone(zone).toISODate()!;
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dates.find((d) => d >= today) ?? dates[dates.length - 1] ?? today;
  const tour = buyer ? await tourRows(db, buyer.id, day, zone) : [];
  const token = buyer && tour.length ? shareToken(ws, buyer.id, day) : null;
  return { zone, zoneShort: DateTime.now().setZone(zone).toFormat('ZZZZ'), buyers, buyer, dates, date: day, tour, shareToken: token,
    listings: await many(db, `select id, title from listings where status <> 'archived' order by updated_at desc limit 50`), canManage: me.perms.manage_contacts };
}

const shareToken = (ws: string, contactId: string, date: string) => { const p = Buffer.from(`${ws}.${contactId}.${date}`).toString('base64url'); return `${p}.${sign(`tour:${p}`)}`; };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const usd = (n: unknown) => (n ? `$${Number(n).toLocaleString('en-US')}` : '');

/** The itinerary a buyer opens from a shared link. The link is signed; it shows the tour and nothing else. */
export async function publicItinerary(token: string): Promise<string | null> {
  const [p, sig] = token.split('.');
  if (!p || !sig || !verifySig(`tour:${p}`, sig)) return null;
  const [ws, contactId, date] = Buffer.from(p, 'base64url').toString().split('.');
  return withWorkspace(ws, async (db) => {
    const zone = await zoneOf(db);
    const c = await one(db, 'select name from contacts where id = $1', [contactId]);
    const tour = c ? await tourRows(db, contactId, date, zone) : [];
    if (!c || !tour.length) return null;
    const brand = (await one(db, 'select brand from workspaces limit 1'))?.brand ?? {};
    const title = DateTime.fromISO(date, { zone }).toFormat('cccc, LLLL d');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Tour itinerary · ${esc(title)}</title>
<style>body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1b1b1a;background:#faf8f3}main{max-width:560px;margin:0 auto;padding:28px 20px 48px;display:grid;gap:16px}h1{font:600 28px/1.2 Georgia,serif;margin:0}p{margin:0}.muted{color:#66645f}
.stop{background:#fff;border:1px solid #e7e3da;border-radius:14px;padding:16px;display:grid;gap:4px}.time{font-weight:700}.gap{text-align:center;color:#66645f;font-size:14px}.st{font-size:13px;font-weight:600;color:#8f4a12}</style></head>
<body><main><div><p class="muted">Tour for ${esc(c.name)}</p><h1>${esc(title)}</h1><p class="muted">${tour.length} ${tour.length === 1 ? 'home' : 'homes'}${brand.displayName ? ` · with ${esc(brand.displayName)}` : ''}</p></div>
${tour.map((s) => `${s.gapMinutes ? `<p class="gap">${s.gapMinutes} min to the next home</p>` : ''}<div class="stop"><p class="time">${esc(s.time)}</p><p><strong>${esc(s.address)}</strong></p><p class="muted">${esc([s.place, usd(s.price), s.beds && `${s.beds} beds`, s.baths && `${s.baths} baths`].filter(Boolean).join(' · '))}</p>${s.access ? `<p class="muted">${esc(s.access)}</p>` : ''}<p class="st">${s.status === 'confirmed' ? 'Confirmed' : s.status === 'completed' ? 'Visited' : 'Awaiting confirmation'}</p></div>`).join('')}
<p class="muted" style="text-align:center;font-size:13px">Times are in ${esc(DateTime.now().setZone(zone).toFormat('ZZZZ'))}. Equal Housing Opportunity.</p></main></body></html>`;
  });
}

// ---------- transactions ----------
const TEMPLATE: { title: string; from: 'contract' | 'closing'; days: number; status: string; owner: 'agent' | 'client' | 'lender' | 'coordinator' }[] = [
  { title: 'Purchase agreement signed', from: 'contract', days: 0, status: 'done', owner: 'agent' },
  { title: 'Title opened', from: 'contract', days: 1, status: 'pending', owner: 'coordinator' },
  { title: 'Earnest money receipt', from: 'contract', days: 3, status: 'waiting', owner: 'agent' },
  { title: 'Complete inspection', from: 'contract', days: 7, status: 'to_schedule', owner: 'client' },
  { title: 'Repair requests settled', from: 'contract', days: 10, status: 'pending', owner: 'agent' },
  { title: 'Appraisal ordered', from: 'contract', days: 10, status: 'pending', owner: 'lender' },
  { title: 'Review appraisal', from: 'closing', days: -10, status: 'pending', owner: 'lender' },
  { title: 'Confirm financing', from: 'closing', days: -7, status: 'pending', owner: 'lender' },
  { title: 'Review closing disclosure', from: 'closing', days: -3, status: 'pending', owner: 'client' },
  { title: 'Final walkthrough', from: 'closing', days: -1, status: 'to_schedule', owner: 'agent' },
  { title: 'Closing day', from: 'closing', days: 0, status: 'scheduled', owner: 'agent' },
];
const person = z.object({ name: z.string().trim().min(1).max(100), role: z.string().trim().min(1).max(40) });
const txInput = z.object({
  listingId: z.string().uuid().nullish(), title: z.string().trim().max(200).optional(), side: z.enum(['buyer', 'seller']).default('buyer'), clientName: z.string().trim().max(100).default(''), contactId: z.string().uuid().nullish(),
  contractOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), closingLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/).nullish(), closingLocation: z.string().max(120).default(''),
  assigneeId: z.string().uuid().nullish(), people: z.array(person).max(12).default([]),
});
/** A member limited to assigned records sees the transactions they coordinate or opened. */
const txScope = async (db: Db, userId: string) => { const me = await requirePerm(db, userId, 'view_transactions'); return { me, only: me.access === 'assigned' ? userId : null }; };

export async function createTransaction(db: Db, ws: string, userId: string, raw: unknown) {
  await requirePerm(db, userId, 'manage_tasks');
  const b = txInput.parse(raw);
  const zone = await zoneOf(db);
  const listing = b.listingId ? await one(db, 'select title from listings where id = $1', [b.listingId]) : null;
  const title = b.title || listing?.title;
  if (!title) throw new HttpError(422, 'Choose a listing or enter the property address.');
  const contact = b.contactId ? await one(db, 'select name from contacts where id = $1', [b.contactId]) : null;
  const contractOn = b.contractOn ?? DateTime.now().setZone(zone).toISODate()!;
  const closing = b.closingLocal ? local(b.closingLocal, zone) : null;
  if (closing && closing.toISODate()! < contractOn) throw new HttpError(422, 'Closing cannot be before the contract date.');
  const names = { agent: (await one(db, 'select u.name from users u where u.id = $1', [userId]))?.name ?? 'Agent', client: b.clientName || contact?.name || 'Client',
    lender: b.people.find((p) => /lender|loan/i.test(p.role))?.name ?? 'Lender', coordinator: b.assigneeId ? (await one(db, 'select name from users where id = $1', [b.assigneeId]))?.name ?? 'Coordinator' : 'Coordinator' };
  const t = await one(db, `insert into transactions(workspace_id, listing_id, contact_id, title, side, client_name, contract_on, closing_at, closing_location, assignee_user_id, people, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ws, b.listingId ?? null, b.contactId ?? null, title, b.side, b.clientName || contact?.name || '', contractOn, closing?.toJSDate() ?? null, b.closingLocation, b.assigneeId ?? null, JSON.stringify(b.people), userId]);
  let n = 0;
  for (const s of TEMPLATE) {
    const base = s.from === 'contract' ? DateTime.fromISO(contractOn) : closing ? DateTime.fromISO(closing.toISODate()!) : null;
    const due = base ? base.plus({ days: s.days }).toISODate() : null;
    await db.query(`insert into transaction_tasks(workspace_id, transaction_id, title, owner, due_on, status, position, completed_at, completed_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ws, t.id, s.title, names[s.owner], due, s.status, n++, s.status === 'done' ? new Date() : null, s.status === 'done' ? userId : null]);
  }
  await audit(db, ws, { type: 'user', id: userId }, 'transaction.opened', t.id);
  await emit(db, ws, 'transaction.updated', { transactionId: t.id });
  return { id: t.id as string };
}

export async function listTransactions(db: Db, userId: string) {
  const { me, only } = await txScope(db, userId);
  const rows = await many(db, `select t.id, t.title, t.side, t.client_name as "clientName", t.status, t.closing_at as "closingAt", t.listing_id as "listingId", u.name as coordinator,
      (select count(*)::int from transaction_tasks k where k.transaction_id = t.id) as total, (select count(*)::int from transaction_tasks k where k.transaction_id = t.id and k.status = 'done') as done,
      (select row_to_json(x) from (select k.title, to_char(k.due_on, 'YYYY-MM-DD') as "dueOn", k.owner from transaction_tasks k where k.transaction_id = t.id and k.status <> 'done' and k.due_on is not null order by k.due_on, k.position limit 1) x) as next
    from transactions t left join users u on u.id = t.assignee_user_id where ($1::uuid is null or t.assignee_user_id = $1 or t.created_by = $1) order by (t.status = 'under_contract') desc, t.closing_at nulls last limit 100`, [only]);
  const covers = await coverUrls(db, rows.map((r) => r.listingId));
  return { transactions: rows.map((r) => ({ ...r, cover: covers.get(r.listingId) ?? null })), canManage: me.perms.manage_tasks, team: await teamNames(db),
    listings: await many(db, `select id, title from listings where status <> 'archived' order by updated_at desc limit 50`), contacts: await many(db, `select id, name from contacts order by name limit 200`) };
}

async function loadTx(db: Db, userId: string, id: string) {
  const { me, only } = await txScope(db, userId);
  const t = await one(db, `select t.*, u.name as coordinator from transactions t left join users u on u.id = t.assignee_user_id where t.id = $1 and ($2::uuid is null or t.assignee_user_id = $2 or t.created_by = $2)`, [id, only]);
  if (!t) throw new HttpError(404, 'Transaction not found.');
  return { t, me };
}

export async function getTransaction(db: Db, userId: string, id: string) {
  const { t, me } = await loadTx(db, userId, id);
  const zone = await zoneOf(db);
  const tasks = await many(db, `select k.id, k.title, k.owner, to_char(k.due_on, 'YYYY-MM-DD') as "dueOn", k.status, k.completed_at as "completedAt", u.name as "completedBy",
      (select count(*)::int from documents d where d.task_id = k.id) as documents from transaction_tasks k left join users u on u.id = k.completed_by where k.transaction_id = $1 order by k.due_on nulls last, k.position`, [id]);
  const documents = await many(db, `select d.id, d.name, d.mime, d.size, d.created_at as "createdAt", d.task_id as "taskId", u.name as "uploadedBy" from documents d left join users u on u.id = d.uploaded_by where d.subject_type = 'transaction' and d.subject_id = $1 order by d.created_at desc`, [id]);
  const activity = await many(db, `select a.id, a.action, a.details, a.created_at as "createdAt", u.name as actor from audit_events a left join users u on u.id::text = a.actor_id where a.subject = $1 order by a.created_at desc limit 40`, [id]);
  const cover = (await coverUrls(db, [t.listing_id])).get(t.listing_id) ?? null;
  const agent = await one(db, 'select name from users where id = $1', [t.created_by]);
  const people = [...(agent ? [{ name: agent.name, role: 'Agent' }] : []), ...(t.client_name ? [{ name: t.client_name, role: t.side === 'buyer' ? 'Buyer' : 'Seller' }] : []), ...(t.people as any[])];
  return { id: t.id, title: t.title, side: t.side, clientName: t.client_name, status: t.status, contactId: t.contact_id, listingId: t.listing_id, cover, zone,
    closingAt: t.closing_at, closingLocal: t.closing_at ? DateTime.fromJSDate(new Date(t.closing_at), { zone }).toFormat("yyyy-MM-dd'T'HH:mm") : null, closingLocation: t.closing_location,
    coordinator: t.coordinator, assigneeId: t.assignee_user_id, people, extraPeople: t.people, tasks, documents, activity, team: await teamNames(db),
    can: { manage: me.perms.manage_tasks, upload: me.perms.upload_documents } };
}

export async function updateTransaction(db: Db, ws: string, userId: string, id: string, raw: unknown) {
  await requirePerm(db, userId, 'manage_tasks');
  const { t } = await loadTx(db, userId, id);
  const b = z.object({ closingLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/).nullish(), closingLocation: z.string().max(120).optional(), assigneeId: z.string().uuid().nullish(), people: z.array(person).max(12).optional(), status: z.enum(['under_contract', 'closed', 'cancelled']).optional() }).parse(raw);
  const zone = await zoneOf(db);
  const closing = b.closingLocal === undefined ? t.closing_at : b.closingLocal ? local(b.closingLocal, zone).toJSDate() : null;
  await db.query('update transactions set closing_at = $2, closing_location = coalesce($3, closing_location), assignee_user_id = $4, people = coalesce($5, people), status = coalesce($6, status) where id = $1',
    [id, closing, b.closingLocation ?? null, b.assigneeId === undefined ? t.assignee_user_id : b.assigneeId, b.people ? JSON.stringify(b.people) : null, b.status ?? null]);
  let carePlan = false;
  if (b.status === 'closed' && t.status !== 'closed') {
    // Closing hands the client to post-close care, so the relationship does not end at the table.
    let contactId = t.contact_id as string | null;
    if (!contactId && t.client_name) { const c = await one(db, `insert into contacts(workspace_id, name, stage, address, listing_id, owner_user_id) values ($1,$2,'past_client',$3,$4,$5) returning id`, [ws, t.client_name, t.title, t.listing_id, t.created_by]); contactId = c.id; await db.query('update transactions set contact_id = $2 where id = $1', [id, contactId]); }
    if (contactId) { await db.query(`update contacts set address = case when address = '' then $2 else address end where id = $1`, [contactId, t.title]); await startCarePlan(db, ws, contactId, DateTime.now().setZone(zone).toISODate()!); carePlan = true; }
  }
  await audit(db, ws, { type: 'user', id: userId }, b.status && b.status !== t.status ? `transaction.${b.status}` : 'transaction.updated', id);
  await emit(db, ws, 'transaction.updated', { transactionId: id });
  return { carePlan };
}

export async function saveTask(db: Db, ws: string, userId: string, transactionId: string, taskId: string | null, raw: unknown) {
  await requirePerm(db, userId, 'manage_tasks');
  await loadTx(db, userId, transactionId);
  const b = z.object({ title: z.string().trim().min(1).max(160).optional(), owner: z.string().trim().max(100).optional(), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), status: z.enum(['pending', 'scheduled', 'waiting', 'to_schedule', 'done']).optional() }).parse(raw);
  if (!taskId) {
    if (!b.title) throw new HttpError(422, 'Name the task.');
    const k = await one(db, `insert into transaction_tasks(workspace_id, transaction_id, title, owner, due_on, status, position) values ($1,$2,$3,$4,$5,$6,(select coalesce(max(position), 0) + 1 from transaction_tasks where transaction_id = $2)) returning id`,
      [ws, transactionId, b.title, b.owner ?? '', b.dueOn ?? null, b.status ?? 'pending']);
    await audit(db, ws, { type: 'user', id: userId }, 'task.added', transactionId, { title: b.title });
    await emit(db, ws, 'transaction.updated', { transactionId });
    return { id: k.id as string };
  }
  const cur = await one(db, 'select * from transaction_tasks where id = $1 and transaction_id = $2 for update', [taskId, transactionId]);
  if (!cur) throw new HttpError(404, 'Task not found.');
  const status = b.status ?? cur.status;
  await db.query(`update transaction_tasks set title = $2, owner = $3, due_on = $4, status = $5, completed_at = $6, completed_by = $7 where id = $1`,
    [taskId, b.title ?? cur.title, b.owner ?? cur.owner, b.dueOn === undefined ? cur.due_on : b.dueOn, status, status === 'done' ? cur.completed_at ?? new Date() : null, status === 'done' ? cur.completed_by ?? userId : null]);
  if (status !== cur.status) await audit(db, ws, { type: 'user', id: userId }, status === 'done' ? 'task.completed' : 'task.updated', transactionId, { title: cur.title, status });
  await emit(db, ws, 'transaction.updated', { transactionId });
  return { id: taskId };
}
export async function deleteTask(db: Db, ws: string, userId: string, transactionId: string, taskId: string) {
  await requirePerm(db, userId, 'manage_tasks');
  await loadTx(db, userId, transactionId);
  await db.query('delete from transaction_tasks where id = $1 and transaction_id = $2', [taskId, transactionId]);
  await emit(db, ws, 'transaction.updated', { transactionId });
}

// ---------- documents ----------
const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'];
export async function addDocument(ws: string, userId: string, subject: { type: 'transaction' | 'pack' | 'guide'; id: string }, file: { name: string; mime: string; body: Buffer }, taskId?: string | null) {
  if (!DOC_TYPES.includes(file.mime)) throw new HttpError(415, 'Upload a PDF, an image, a Word document or a text file.');
  if (file.body.length > 15 * 1024 * 1024) throw new HttpError(413, 'Files can be up to 15 MB.');
  if (file.mime === 'application/pdf' && file.body.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(415, 'That file is not a valid PDF.');
  await withWorkspace(ws, async (db) => { if (subject.type === 'transaction') { await requirePerm(db, userId, 'upload_documents'); await loadTx(db, userId, subject.id); } else if (subject.type === 'guide') { if (!(await one(db, `select 1 from pages where id = $1 and kind = 'guide'`, [subject.id]))) throw new HttpError(404, 'Guide not found.'); }
    else if (!(await one(db, 'select 1 from seller_packs where id = $1', [subject.id]))) throw new HttpError(404, 'Seller pack not found.'); });
  const id = randomUUID(), key = `docs/${ws}/${id}`;
  await storage.put(key, file.body, file.mime);
  return withWorkspace(ws, async (db) => {
    await db.query(`insert into documents(id, workspace_id, subject_type, subject_id, task_id, name, object_key, mime, size, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, ws, subject.type, subject.id, taskId ?? null, file.name.replace(/[\\/\r\n"]/g, '_').slice(0, 160) || 'document', key, file.mime, file.body.length, userId]);
    if (taskId) await db.query(`update transaction_tasks set status = 'done', completed_at = now(), completed_by = $2 where id = $1 and transaction_id = $3 and status <> 'done'`, [taskId, userId, subject.id]);
    await audit(db, ws, { type: 'user', id: userId }, 'document.uploaded', subject.id, { name: file.name.slice(0, 160) });
    await emit(db, ws, subject.type === 'transaction' ? 'transaction.updated' : subject.type === 'guide' ? 'page.updated' : 'pack.updated', { transactionId: subject.id, packId: subject.id, pageId: subject.id });
    return { id, name: file.name };
  });
}
export async function readDocument(db: Db, userId: string, id: string) {
  const d = await one(db, 'select * from documents where id = $1', [id]);
  if (!d) throw new HttpError(404, 'Document not found.');
  if (d.subject_type === 'transaction') await loadTx(db, userId, d.subject_id);
  return { name: d.name as string, mime: d.mime as string, key: d.object_key as string };
}
export async function deleteDocument(db: Db, ws: string, userId: string, id: string) {
  const d = await one(db, 'select * from documents where id = $1', [id]);
  if (!d) throw new HttpError(404, 'Document not found.');
  if (d.subject_type === 'transaction') { await requirePerm(db, userId, 'upload_documents'); await loadTx(db, userId, d.subject_id); }
  await db.query('delete from documents where id = $1', [id]);
  await storage.remove(d.object_key).catch(() => {});
  await audit(db, ws, { type: 'user', id: userId }, 'document.removed', d.subject_id, { name: d.name });
  await emit(db, ws, d.subject_type === 'transaction' ? 'transaction.updated' : 'pack.updated', { transactionId: d.subject_id, packId: d.subject_id });
}

// ---------- seller packs ----------
const CHECKLIST = ['Declutter and deep clean every room', 'Touch up paint and fix small repairs', 'Tidy the yard and front entry', 'Gather utility bills, warranties and manuals', 'Schedule professional photos', 'Make a spare key and plan showing access'];
const PLAN = [
  { title: 'Photos and first impressions', body: 'Professional photos once the home is prepared, with the strongest exterior or living-area shot as the lead image.' },
  { title: 'Instagram launch', body: 'Three designed posts in the first week: just listed, a feature highlight and a photo carousel. You see and approve every post before it goes out.' },
  { title: 'A page for the home', body: 'A dedicated page with photos, facts and a showing request form, linked from the Instagram profile.' },
  { title: 'Conversations and showings', body: 'Messages and comments are answered quickly, showing requests are scheduled, and every inquiry is tracked as a lead.' },
  { title: 'Weekly update', body: 'A short report each week: what was published, who reached out, and what we recommend next.' },
];
interface Comp { id: string; address: string; status: string; price: number | null; beds: number | null; baths: number | null; sqft: number | null; selected: boolean; photoKey?: string | null; source?: string | null }

/** An indicative range from the comparables the agent selected. With sizes on both sides it uses price per square foot. */
export function estimateRange(comps: Comp[], subjectSqft?: number | null): { low: number; high: number; basis: number } | null {
  const use = comps.filter((c) => c.selected && c.price);
  if (!use.length) return null;
  const round = (n: number) => Math.round(n / 5000) * 5000;
  const sized = use.filter((c) => c.sqft);
  if (subjectSqft && sized.length === use.length) { const pp = sized.map((c) => c.price! / c.sqft!); return { low: round(Math.min(...pp) * subjectSqft), high: round(Math.max(...pp) * subjectSqft), basis: use.length }; }
  const prices = use.map((c) => c.price!);
  return { low: round(Math.min(...prices)), high: round(Math.max(...prices)), basis: use.length };
}

export async function listPacks(db: Db) {
  const rows = await many(db, `select p.id, p.prepared_for as "preparedFor", p.updated_at as "updatedAt", p.listing_id as "listingId", l.title, jsonb_array_length(p.comps) as comps from seller_packs p join listings l on l.id = p.listing_id order by p.updated_at desc`);
  const covers = await coverUrls(db, rows.map((r) => r.listingId));
  return { packs: rows.map((r) => ({ ...r, cover: covers.get(r.listingId) ?? null })), listings: await many(db, `select l.id, l.title from listings l where l.status <> 'archived' and not exists (select 1 from seller_packs p where p.listing_id = l.id) order by l.updated_at desc`),
    contacts: await many(db, `select id, name from contacts where stage in ('seller_lead','other','past_client') order by name limit 200`) };
}
export async function createPack(db: Db, ws: string, userId: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), contactId: z.string().uuid().nullish(), preparedFor: z.string().max(100).default('') }).parse(raw);
  const existing = await one(db, 'select id from seller_packs where listing_id = $1', [b.listingId]);
  if (existing) return { id: existing.id as string };
  if (!(await one(db, 'select 1 from listings where id = $1', [b.listingId]))) throw new HttpError(404, 'Listing not found.');
  const contact = b.contactId ? await one(db, 'select name from contacts where id = $1', [b.contactId]) : null;
  const p = await one(db, `insert into seller_packs(workspace_id, listing_id, contact_id, prepared_for, plan, checklist, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [ws, b.listingId, b.contactId ?? null, b.preparedFor || contact?.name || '', JSON.stringify(PLAN), JSON.stringify(CHECKLIST.map((text) => ({ text, done: false }))), userId]);
  await audit(db, ws, { type: 'user', id: userId }, 'pack.created', p.id);
  return { id: p.id as string };
}

export async function getPack(db: Db, id: string) {
  const p = await one(db, `select p.*, l.title, l.status as listing_status, r.facts from seller_packs p join listings l on l.id = p.listing_id join listing_revisions r on r.id = l.current_revision_id where p.id = $1`, [id]);
  if (!p) throw new HttpError(404, 'Seller pack not found.');
  const f = p.facts ?? {};
  const comps = await Promise.all((p.comps as Comp[]).map(async ({ photoKey, ...c }) => ({ ...c, photo: photoKey ? await storage.signedUrl(photoKey, 3600).catch(() => null) : null })));
  const est = estimateRange(p.comps, f.sqft);
  const brand = (await one(db, 'select brand from workspaces limit 1'))?.brand ?? {};
  const agent = (await one(db, 'select name from users where id = $1', [p.created_by]))?.name ?? brand.displayName ?? '';
  const documents = await many(db, `select d.id, d.name, d.mime, d.size, d.created_at as "createdAt" from documents d where d.subject_type = 'pack' and d.subject_id = $1 order by d.created_at desc`, [id]);
  const range = p.range_manual && p.range_low && p.range_high ? { low: Number(p.range_low), high: Number(p.range_high), manual: true, basis: est?.basis ?? 0 } : est ? { ...est, manual: false } : null;
  return { id: p.id, listingId: p.listing_id, title: p.title, place: [f.city, f.state].filter(Boolean).join(', '), confirmed: p.listing_status === 'verified',
    facts: { price: f.price ?? null, beds: f.beds ?? null, baths: f.baths ?? null, sqft: f.sqft ?? null, propertyType: f.propertyType ?? null, description: f.description ?? '' },
    cover: (await coverUrls(db, [p.listing_id])).get(p.listing_id) ?? null, preparedFor: p.prepared_for, preparedBy: agent, headline: p.headline, range, comps, plan: p.plan, checklist: p.checklist, documents,
    contents: [{ label: 'Property overview', done: Boolean(f.beds || f.sqft) }, { label: 'Comparative market analysis', done: Boolean(range) }, { label: 'Marketing plan', done: (p.plan as any[]).length > 0 }, { label: 'Seller preparation checklist', done: (p.checklist as any[]).length > 0 }] };
}

export async function updatePack(db: Db, ws: string, id: string, raw: unknown) {
  const b = z.object({ preparedFor: z.string().max(100).optional(), headline: z.string().max(120).optional(), range: z.object({ low: z.number().positive(), high: z.number().positive() }).nullable().optional(),
    plan: z.array(z.object({ title: z.string().min(1).max(120), body: z.string().max(1500) })).max(10).optional(), checklist: z.array(z.object({ text: z.string().min(1).max(200), done: z.boolean() })).max(30).optional(),
    comps: z.array(z.object({ id: z.string(), selected: z.boolean() })).optional() }).parse(raw);
  const cur = await one(db, 'select * from seller_packs where id = $1 for update', [id]);
  if (!cur) throw new HttpError(404, 'Seller pack not found.');
  if (b.range && b.range.low > b.range.high) throw new HttpError(422, 'The low end of the range must be below the high end.');
  const comps = b.comps ? (cur.comps as Comp[]).map((c) => ({ ...c, selected: b.comps!.find((x) => x.id === c.id)?.selected ?? c.selected })) : cur.comps;
  await db.query(`update seller_packs set prepared_for = coalesce($2, prepared_for), headline = coalesce($3, headline), range_low = $4, range_high = $5, range_manual = $6, plan = coalesce($7, plan), checklist = coalesce($8, checklist), comps = $9, updated_at = now() where id = $1`,
    [id, b.preparedFor ?? null, b.headline ?? null, b.range === undefined ? cur.range_low : b.range?.low ?? null, b.range === undefined ? cur.range_high : b.range?.high ?? null, b.range === undefined ? cur.range_manual : b.range !== null,
      b.plan ? JSON.stringify(b.plan) : null, b.checklist ? JSON.stringify(b.checklist) : null, JSON.stringify(comps)]);
  await emit(db, ws, 'pack.updated', { packId: id });
}

/** Adds a comparable the agent chose: typed in, or read from a listing page they link to. Nothing is looked up on its own. */
export async function addComp(ws: string, userId: string, packId: string, raw: unknown) {
  const b = z.object({ url: z.string().url().optional(), address: z.string().trim().max(200).optional(), status: z.enum(['Sold', 'Active', 'Pending']).default('Sold'), price: z.number().positive().max(1e9).nullish(), beds: z.number().min(0).max(50).nullish(), baths: z.number().min(0).max(50).nullish(), sqft: z.number().positive().max(1e6).nullish() }).parse(raw);
  let comp: Comp = { id: randomUUID(), address: b.address ?? '', status: b.status, price: b.price ?? null, beds: b.beds ?? null, baths: b.baths ?? null, sqft: b.sqft ?? null, selected: true, photoKey: null, source: null };
  let cost: { units: number; usd: number } | null = null;
  if (b.url) {
    const page = await readListingPage(b.url, { maxPhotos: 1 });
    const f = page.facts;
    if (!f.address) throw new HttpError(422, 'No address could be read from that page. Enter the comparable by hand.');
    comp = { ...comp, address: f.address, price: f.price ?? b.price ?? null, beds: f.beds ?? null, baths: f.baths ?? null, sqft: f.sqft ?? null, status: /sold|closed/i.test(f.listingStatus ?? '') ? 'Sold' : /pending|contract/i.test(f.listingStatus ?? '') ? 'Pending' : b.status === 'Sold' && f.listingStatus ? 'Active' : b.status, source: page.url.hostname.replace(/^www\./, '') };
    if (page.photos[0]) { try { const n = await normalizePhoto(page.photos[0]); comp.photoKey = `comps/${ws}/${comp.id}.jpg`; await storage.put(comp.photoKey, n.body, 'image/jpeg'); } catch { comp.photoKey = null; } }
    cost = page.cost;
  }
  if (!comp.address) throw new HttpError(422, 'Add the address of the comparable.');
  if (!comp.price) throw new HttpError(422, 'Add the price of the comparable.');
  await withWorkspace(ws, async (db) => {
    const cur = await one(db, 'select comps from seller_packs where id = $1 for update', [packId]);
    if (!cur) throw new HttpError(404, 'Seller pack not found.');
    if ((cur.comps as Comp[]).length >= 8) throw new HttpError(422, 'A pack can hold up to 8 comparables.');
    await db.query('update seller_packs set comps = $2, updated_at = now() where id = $1', [packId, JSON.stringify([...(cur.comps as Comp[]), comp])]);
    if (cost) await recordUsage(db, ws, { stage: 'comp_import', kind: 'source_fetch', units: cost.units, costUsd: cost.usd });
    await audit(db, ws, { type: 'user', id: userId }, 'pack.comp_added', packId, { address: comp.address });
    await emit(db, ws, 'pack.updated', { packId });
  });
  return { id: comp.id };
}
export async function removeComp(db: Db, ws: string, packId: string, compId: string) {
  const cur = await one(db, 'select comps from seller_packs where id = $1 for update', [packId]);
  if (!cur) throw new HttpError(404, 'Seller pack not found.');
  const gone = (cur.comps as Comp[]).find((c) => c.id === compId);
  await db.query('update seller_packs set comps = $2, updated_at = now() where id = $1', [packId, JSON.stringify((cur.comps as Comp[]).filter((c) => c.id !== compId))]);
  if (gone?.photoKey) await storage.remove(gone.photoKey).catch(() => {});
  await emit(db, ws, 'pack.updated', { packId });
}

export async function writePlan(ws: string, packId: string) {
  const p = await withWorkspace(ws, (db) => getPack(db, packId));
  const r = await completeJson({
    tier: 'escalation',
    system: `You write the marketing plan section of a listing presentation a real estate agent gives a home seller. Five sections of 30 to 60 words each, concrete and specific to this home, plain language, no hype.
The agent's tools: professional photos, three designed Instagram posts in launch week that the seller's agent approves first, a dedicated page for the home with a showing request form, fast replies to messages and comments, recurring posts, and a weekly report.
Do not promise a sale price, a timeline, a number of buyers or any result. Do not describe who the home or area suits in terms of race, religion, national origin, family status, disability, sex or age.`,
    task: 'Reply with {"sections":[{"title":"...","body":"..."}]}.', data: { address: p.title, place: p.place, facts: { ...p.facts, description: String(p.facts.description).slice(0, 600) } },
    schema: z.object({ sections: z.array(z.object({ title: z.string().min(2).max(120), body: z.string().min(20).max(900) })).min(3).max(6) }), maxTokens: 1500,
  });
  const plan = r?.data.sections ?? PLAN;
  await withWorkspace(ws, async (db) => { if (r) await recordUsage(db, ws, { stage: 'pack_plan', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }); await updatePack(db, ws, packId, { plan }); });
  return { plan, written: Boolean(r) };
}

/** The pack as a printable document. Export to PDF is the browser's own print dialog. */
export function renderPack(p: Awaited<ReturnType<typeof getPack>>, photo: string | null): string {
  const facts = [p.facts.beds && `${p.facts.beds} beds`, p.facts.baths && `${p.facts.baths} baths`, p.facts.sqft && `${Number(p.facts.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
  const sel = p.comps.filter((c) => c.selected);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Seller pack · ${esc(p.title)}</title>
<style>body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1b1b1a;background:#f4f1ea}main{max-width:820px;margin:0 auto;padding:32px 24px 64px;display:grid;gap:22px}
section{background:#fff;border:1px solid #e7e3da;border-radius:16px;padding:28px;break-inside:avoid}h1{font:600 40px/1.1 Georgia,serif;margin:14px 0 8px}h2{font:600 24px/1.2 Georgia,serif;margin:0 0 12px}h3{margin:14px 0 4px;font-size:17px}p{margin:0}
.muted{color:#66645f}.cover img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px}.who{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px;padding-top:16px;border-top:1px solid #e7e3da}
.range{font:700 34px/1.1 system-ui;margin:4px 0}table{width:100%;border-collapse:collapse;font-size:15px}th,td{text-align:left;padding:9px 6px;border-top:1px solid #e7e3da}th{color:#66645f;font-weight:600;font-size:13px}
li{margin:6px 0}.note{font-size:13px;color:#66645f;margin-top:12px}.bar{position:sticky;top:0;background:#1b1b1a;color:#fff;padding:10px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.bar button{font:inherit;font-weight:600;padding:8px 16px;border-radius:10px;border:0;cursor:pointer}@media print{.bar{display:none}body{background:#fff}main{padding:0}section{border:0;padding:16px 0}}</style></head>
<body><div class="bar"><span>Seller pack preview</span><button onclick="window.print()">Print or save as PDF</button></div><main>
<section class="cover">${photo ? `<img src="${esc(photo)}" alt="">` : ''}<h1>${esc(p.headline)}</h1><p class="muted">${esc([p.title, p.place].filter(Boolean).join(' · '))}</p>
<div class="who"><div><p class="muted">Prepared for</p><p><strong>${esc(p.preparedFor || 'The homeowner')}</strong></p></div><div><p class="muted">Prepared by</p><p><strong>${esc(p.preparedBy)}</strong></p></div></div></section>
<section><h2>Property overview</h2><p><strong>${esc(p.title)}</strong></p><p class="muted">${esc(facts)}${p.facts.propertyType ? ` · ${esc(p.facts.propertyType)}` : ''}</p>${p.facts.description ? `<p style="margin-top:12px">${esc(p.facts.description)}</p>` : ''}</section>
<section><h2>Comparative market analysis</h2>${p.range ? `<p class="muted">Estimated range</p><p class="range">$${p.range.low.toLocaleString('en-US')}–$${p.range.high.toLocaleString('en-US')}</p><p class="muted">${p.range.manual ? 'Set by your agent' : `Based on ${p.range.basis} selected ${p.range.basis === 1 ? 'comparable' : 'comparables'}`}</p>` : '<p class="muted">No comparables selected yet.</p>'}
${sel.length ? `<table style="margin-top:16px"><thead><tr><th>Address</th><th>Status</th><th>Price</th><th>Beds</th><th>Baths</th><th>Sq ft</th></tr></thead><tbody>${sel.map((c) => `<tr><td>${esc(c.address)}</td><td>${esc(c.status)}</td><td>${esc(usd(c.price))}</td><td>${esc(c.beds ?? '')}</td><td>${esc(c.baths ?? '')}</td><td>${c.sqft ? Number(c.sqft).toLocaleString('en-US') : ''}</td></tr>`).join('')}</tbody></table>` : ''}
<p class="note">This range is an estimate drawn from the comparable properties chosen by your agent. It is not an appraisal.</p></section>
<section><h2>Marketing plan</h2>${(p.plan as any[]).map((s) => `<h3>${esc(s.title)}</h3><p>${esc(s.body)}</p>`).join('')}</section>
<section><h2>Seller preparation checklist</h2><ul>${(p.checklist as any[]).map((c) => `<li>${c.done ? '☑' : '☐'} ${esc(c.text)}</li>`).join('')}</ul></section>
<p class="note" style="text-align:center">Equal Housing Opportunity</p></main><script>if(location.hash==='#print')window.addEventListener('load',function(){setTimeout(function(){window.print()},400)})</script></body></html>`;
}

// ---------- overview ----------
export async function clientOverview(db: Db, userId: string) {
  const me = await memberOf(db, userId);
  const zone = await zoneOf(db);
  const only = me.access === 'assigned' ? userId : null;
  const due = await many(db, `select t.id, t.context, t.label, t.due_at as "dueAt", c.id as "contactId", c.name from touches t join contacts c on c.id = t.contact_id
    where t.status in ('planned','draft') and t.due_at < now() + interval '7 days' and ($1::uuid is null or c.owner_user_id = $1) order by t.due_at limit 8`, [only]);
  const showings = await many(db, `select s.id, s.address, s.start_at as "startAt", s.status, c.id as "contactId", c.name from showings s join contacts c on c.id = s.contact_id
    where s.status in ('requested','confirmed') and s.start_at > now() - interval '2 hours' and s.start_at < now() + interval '7 days' and ($1::uuid is null or c.owner_user_id = $1) order by s.start_at limit 6`, [only]);
  const deadlines = me.perms.view_transactions ? await many(db, `select k.id, k.title, to_char(k.due_on, 'YYYY-MM-DD') as "dueOn", k.owner, t.id as "transactionId", t.title as property from transaction_tasks k join transactions t on t.id = k.transaction_id
    where k.status <> 'done' and t.status = 'under_contract' and k.due_on <= current_date + 7 and ($1::uuid is null or t.assignee_user_id = $1 or t.created_by = $1) order by k.due_on limit 8`, [only]) : [];
  const counts = await one(db, `select (select count(*)::int from contacts c where ($1::uuid is null or c.owner_user_id = $1)) as contacts,
    (select count(*)::int from transactions t where t.status = 'under_contract' and ($1::uuid is null or t.assignee_user_id = $1 or t.created_by = $1)) as transactions,
    (select count(*)::int from seller_packs) as packs, (select count(*)::int from contacts c where c.stage = 'past_client' and ($1::uuid is null or c.owner_user_id = $1)) as "pastClients"`, [only]);
  return { zone, today: DateTime.now().setZone(zone).toISODate(), counts, due, showings, deadlines, canSeeTransactions: me.perms.view_transactions };
}

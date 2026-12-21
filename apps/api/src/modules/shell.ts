// The conversation view of a workspace, for the new app shell. It reads the same tables as everything else
// (inbox_items, leads, contacts, contact_tasks) and presents them as people, threads, deals, comments and
// follow-ups. A person is known by their Instagram handle; a contact record is made the first time something
// has to be saved about them.
import { z } from 'zod';
import { emit, many, one, withWorkspace, type Db } from '../db.js';
import { HttpError } from '../lib/http.js';
import { inboxFor } from '../providers/inbox.js';
import { ProviderError, toProviderConnection } from '../providers/index.js';
import { isFashion, pack } from '../vertical/index.js';
import { draftReply, sendReply } from './inbox.js';
import { valueFor } from './leadValue.js';
import { ensurePostMedia, thumbUrl } from './postMedia.js';

export const STAGES = [
  { id: 'new', name: 'New lead', position: 0, kind: 'open' }, { id: 'contacted', name: 'Contacted', position: 1, kind: 'open' }, { id: 'qualified', name: 'Qualified', position: 2, kind: 'open' },
  { id: 'won', name: 'Won', position: 3, kind: 'won' }, { id: 'lost', name: 'Lost', position: 4, kind: 'lost' },
] as const;
const stageId = z.enum(['new', 'contacted', 'qualified', 'won', 'lost']);
const OPEN = `('new','drafted','failed')`;
const COLORS = ['#7c3aed', '#db2777', '#d97706', '#059669', '#2563eb', '#dc2626', '#0891b2', '#4f46e5'];
const colorOf = (s: string) => COLORS[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const HANDLE = /^[a-z0-9._]{1,40}$/;
const cid = (handle: string) => `c_${handle.toLowerCase()}`;
const tid = (handle: string) => `t_${handle.toLowerCase()}`;
/** The handle behind a person or thread id. Anything else is refused, so an id can never reach a query as free text. */
export function handleOf(id: string): string {
  const h = id.replace(/^[ct]_/, '');
  if (!/^[ct]_/.test(id) || !HANDLE.test(h)) throw new HttpError(404, 'That person is not known here.');
  return h;
}

interface Person { profile?: { display_name: string | null; avatar_url: string | null } | null; handle: string; firstAt: string; lastAt: string; dms: number; comments: number; firstKind: string; connectionId: string | null; record: Record<string, any> | null; lead: Record<string, any> | null }
async function people(db: Db, only?: string): Promise<Map<string, Person>> {
  const rows = await many(db, `select lower(i.from_handle) as handle, min(i.received_at) as first_at, max(i.received_at) as last_at, count(*) filter (where i.kind = 'dm')::int as dms, count(*) filter (where i.kind = 'comment')::int as comments,
      (array_agg(i.kind order by i.received_at))[1] as first_kind, (array_agg(i.connection_id order by i.received_at desc))[1] as connection_id
    from inbox_items i where i.from_handle <> '' and i.intent is distinct from 'spam' and ($1::text is null or lower(i.from_handle) = $1) group by 1 order by 3 desc limit 3000`, [only ?? null]);
  const records = await many(db, `select c.id, c.name, c.email, c.phone, c.notes, c.profile, c.owner_user_id, c.created_at, lower(c.ig_handle) as handle from contacts c where c.ig_handle is not null and ($1::text is null or lower(c.ig_handle) = $1)`, [only ?? null]);
  const leads = await many(db, `select distinct on (lower(ld.handle)) ld.id, lower(ld.handle) as handle, ld.status from leads ld where ld.handle is not null and ($1::text is null or lower(ld.handle) = $1) order by lower(ld.handle), (ld.status in ('won','lost')), ld.created_at desc`, [only ?? null]);
  const out = new Map<string, Person>();
  for (const r of rows) out.set(r.handle, { handle: r.handle, firstAt: iso(r.first_at)!, lastAt: iso(r.last_at)!, dms: r.dms, comments: r.comments, firstKind: r.first_kind, connectionId: r.connection_id, record: null, lead: null });
  for (const c of records) { const p = out.get(c.handle) ?? { handle: c.handle, firstAt: iso(c.created_at)!, lastAt: iso(c.created_at)!, dms: 0, comments: 0, firstKind: 'dm', connectionId: null, record: null, lead: null }; p.record = c; out.set(c.handle, p); }
  for (const l of leads) { const p = out.get(l.handle); if (p) p.lead = l; }
  // The name and picture Instagram gives for someone who has messaged the account.
  for (const pr of await many(db, 'select handle, display_name, avatar_url from ig_profiles where ($1::text is null or handle = $1)', [only ?? null])) { const p = out.get(pr.handle as string); if (p) p.profile = { display_name: pr.display_name as string | null, avatar_url: pr.avatar_url as string | null }; }
  return out;
}
function contactView(ws: string, p: Person) {
  const c = p.record, named = c?.name && !String(c.name).startsWith('@') ? String(c.name) : p.profile?.display_name || p.handle;
  return { id: cid(p.handle), org_id: ws, ig_account_id: p.connectionId ?? '', ig_scoped_id: '', username: p.handle, display_name: named, avatar_url: p.profile?.avatar_url ?? null, avatar_color: colorOf(p.handle), followers: 0, bio: '',
    stage_id: (p.lead?.status as string | undefined) ?? null, tags: ((c?.profile?.tags ?? []) as string[]), owner_id: (c?.owner_user_id as string | null) ?? null, source: p.firstKind === 'comment' ? 'comment' : 'dm',
    custom_fields: { ...(c?.email ? { email: c.email } : {}), ...(c?.phone ? { phone: c.phone } : {}), ...(c?.notes ? { notes: c.notes } : {}) } as Record<string, string>, created_at: p.firstAt, last_activity_at: p.lastAt };
}
const blankPerson = (handle: string): Person => ({ handle, firstAt: new Date().toISOString(), lastAt: new Date().toISOString(), dms: 0, comments: 0, firstKind: 'dm', connectionId: null, record: null, lead: null });

const LEAD = `ld.id, ld.handle, ld.name, ld.status, ld.title, ld.message, ld.value::float as value, ld.created_at, ld.source, l.title as listing_title`;
function dealView(ws: string, l: Record<string, any>) {
  const text = String(l.message ?? '').replace(/\s+/g, ' ').trim();
  return { id: l.id as string, org_id: ws, contact_id: l.handle ? cid(String(l.handle)) : `l_${l.id}`, stage_id: l.status as string, title: (l.title as string) || (l.listing_title as string) || (text ? (text.length > 60 ? `${text.slice(0, 57)}…` : text) : 'New lead'),
    value_cents: Math.round(Number(l.value ?? 0) * 100), currency: 'USD', owner_id: null, created_at: iso(l.created_at)!, updated_at: iso(l.created_at)!, closed_at: null };
}
async function deals(db: Db, handle?: string) {
  return many(db, `select ${LEAD} from leads ld left join listings l on l.id = ld.listing_id where ($1::text is null or lower(ld.handle) = $1) order by ld.created_at desc limit 500`, [handle ?? null]);
}
/** A lead that came through a page, with no Instagram handle, still shows as a person on its deal. */
const leadPerson = (ws: string, l: Record<string, any>) => ({ id: `l_${l.id}`, org_id: ws, ig_account_id: '', ig_scoped_id: '', username: '', display_name: (l.name as string) || 'Someone', avatar_color: colorOf(String(l.id)), followers: 0, bio: '', stage_id: l.status as string, tags: [] as string[], owner_id: null, source: 'link_in_bio', custom_fields: {} as Record<string, string>, created_at: iso(l.created_at)!, last_activity_at: iso(l.created_at)! });

export async function bootstrap(db: Db, ws: string, userId: string) {
  const w = await one(db, 'select name, brand from workspaces where id = $1', [ws]);
  const users = await many(db, `select u.id, u.name, u.email, m.role, m.status from members m join users u on u.id = m.user_id order by (m.role = 'owner') desc, m.created_at`);
  const view = (u: Record<string, any>) => ({ id: u.id as string, org_id: ws, name: u.name as string, email: u.email as string, role: u.role === 'owner' ? 'owner' : 'agent', status: u.status === 'active' ? 'active' : 'invited' });
  const me = users.find((u) => u.id === userId);
  if (!me) throw new HttpError(403, 'You are not a member of this workspace.');
  const accounts = await many(db, `select id, provider, account_id, handle, created_at from connections where state = 'active' order by created_at`);
  const posts = await many(db, `select i.external_ref as ref, max(i.context) as caption, min(i.received_at) as at, (array_agg(i.connection_id))[1] as connection_id, count(*)::int as comments, count(*) filter (where i.status in ${OPEN})::int as waiting,
      (select pm.thumb_key from post_media pm where pm.external_ref = i.external_ref) as thumb_key, (select pm.permalink from post_media pm where pm.external_ref = i.external_ref) as permalink, (select pm.published_at from post_media pm where pm.external_ref = i.external_ref) as published_at, (select pm.video from post_media pm where pm.external_ref = i.external_ref) as video
    from inbox_items i where i.kind = 'comment' and i.external_ref is not null and i.intent is distinct from 'spam' group by 1 order by max(i.received_at) desc limit 300`);
  const thumbs = new Map<string, string | null>();
  for (const p of posts) thumbs.set(p.ref as string, await thumbUrl(p.thumb_key as string | null));
  return {
    org: { id: ws, name: ((w?.brand?.displayName as string) || (w?.name as string)) ?? '', plan: 'beta' }, product: { name: pack().name, store: isFashion() }, me: view(me), users: users.map(view), stages: STAGES.map((s) => ({ ...s, org_id: ws })),
    accounts: accounts.map((a) => ({ id: a.id as string, org_id: ws, provider: 'outstand', provider_account_id: String(a.account_id), username: a.handle as string, display_name: a.handle as string, followers: 0, status: 'connected', connected_at: iso(a.created_at) })),
    posts: posts.map((p) => ({ id: p.ref as string, ig_account_id: p.connection_id as string, caption: (p.caption as string) ?? '', media_color: colorOf(String(p.ref)), posted_at: iso(p.published_at ?? p.at)!, permalink: (p.permalink as string) ?? '', thumb_url: thumbs.get(p.ref as string) ?? null, video: Boolean(p.video), comments: p.comments as number, waiting: p.waiting as number })),
    fields: [{ id: 'f_email', org_id: ws, key: 'email', label: 'Email', type: 'email', options: [], position: 0 }, { id: 'f_phone', org_id: ws, key: 'phone', label: 'Phone', type: 'phone', options: [], position: 1 }, { id: 'f_notes', org_id: ws, key: 'notes', label: 'Notes', type: 'text', options: [], position: 2 }],
  };
}

// ---------- threads ----------
type Att = Record<string, unknown>;
type Msg = { id: string; thread_id: string; direction: 'in' | 'out'; source: string; kind: string; body: string; attachments: Att[]; sent_by: string | null; status: string; tag: null; provider_message_id: string | null; created_at: string };
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
/**
 * One person's conversation, oldest first. Where the whole conversation has been read from Instagram, that is
 * what is shown: every message in both directions, with its media, including replies sent from the Instagram
 * app. Anything known only here (a message not read yet, an answer still on its way) is added around it.
 */
async function messagesOf(db: Db, handle: string): Promise<Msg[]> {
  const t = tid(handle), out: Msg[] = [];
  const items = await many(db, `select id, external_id, body, received_at, status, reply_text, replied_at, replied_by, auto_replied from inbox_items where kind = 'dm' and lower(from_handle) = $1 order by received_at limit 500`, [handle]);
  const rows = await many(db, 'select id, external_id, direction, body, attachments, kind, sent_by, status, sent_at, created_at from thread_messages where lower(handle) = $1 order by coalesce(sent_at, created_at) limit 800', [handle]);
  const mirror = rows.filter((m) => m.external_id), own = rows.filter((m) => !m.external_id);
  const seen = new Set(mirror.map((m) => String(m.external_id)));
  const sentHere = [...items.filter((i) => i.status === 'replied' && i.reply_text).map((i) => ({ body: String(i.reply_text), by: (i.replied_by as string | null) ?? null, auto: Boolean(i.auto_replied) })), ...own.map((m) => ({ body: String(m.body), by: (m.sent_by as string | null) ?? null, auto: false }))];
  for (const m of mirror) {
    const mine = m.direction === 'out' ? sentHere.find((x) => same(x.body, String(m.body))) : undefined;
    out.push({ id: m.id, thread_id: t, direction: m.direction, source: m.direction === 'in' ? 'contact' : mine ? (mine.auto ? 'automation' : 'crm') : 'native_app', kind: m.kind, body: m.body, attachments: (m.attachments ?? []) as Att[], sent_by: mine?.by ?? null, status: m.direction === 'in' ? 'read' : 'sent', tag: null, provider_message_id: String(m.external_id), created_at: iso(m.sent_at ?? m.created_at)! });
  }
  const mirroredOut = (body: string) => mirror.some((m) => m.direction === 'out' && same(String(m.body), body));
  for (const i of items) {
    if (!seen.has(String(i.external_id))) out.push({ id: i.id, thread_id: t, direction: 'in', source: 'contact', kind: 'text', body: i.body, attachments: [], sent_by: null, status: 'read', tag: null, provider_message_id: null, created_at: iso(i.received_at)! });
    if (i.status === 'replied' && i.reply_text && !mirroredOut(String(i.reply_text))) out.push({ id: `${i.id}:r`, thread_id: t, direction: 'out', source: i.auto_replied ? 'automation' : 'crm', kind: 'text', body: i.reply_text, attachments: [], sent_by: i.replied_by ?? null, status: 'sent', tag: null, provider_message_id: null, created_at: iso(i.replied_at ?? i.received_at)! });
  }
  // A private answer to one of their comments opens the conversation too.
  for (const i of await many(db, `select id, reply_text, replied_at, replied_by, auto_replied from inbox_items where kind = 'comment' and reply_via = 'dm' and status = 'replied' and lower(from_handle) = $1 limit 100`, [handle]))
    if (!mirroredOut(String(i.reply_text))) out.push({ id: `${i.id}:p`, thread_id: t, direction: 'out', source: i.auto_replied ? 'automation' : 'crm', kind: 'text', body: i.reply_text, attachments: [], sent_by: i.replied_by ?? null, status: 'sent', tag: null, provider_message_id: null, created_at: iso(i.replied_at)! });
  for (const m of own) if (!mirroredOut(String(m.body))) out.push({ id: m.id, thread_id: t, direction: 'out', source: 'crm', kind: 'text', body: m.body, attachments: [], sent_by: m.sent_by ?? null, status: m.status, tag: null, provider_message_id: null, created_at: iso(m.created_at)! });
  return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
}
function threadView(ws: string, r: Record<string, any>) {
  return { id: tid(r.handle), org_id: ws, ig_account_id: r.connection_id as string, contact_id: cid(r.handle), provider: 'outstand', provider_thread_id: r.handle as string, last_inbound_at: iso(r.last_in)!, answered_elsewhere: false, unread_count: r.unread as number,
    status: r.open > 0 ? 'open' : 'done', assignee_id: null, opened_via: r.dms > 0 ? 'dm' : 'comment', ad_ref: null, ai_paused: true };
}
const THREADS = `select lower(i.from_handle) as handle, max(i.received_at) as last_in, count(*) filter (where i.kind = 'dm')::int as dms,
    count(*) filter (where i.kind = 'dm' and i.status in ${OPEN})::int as open, count(*) filter (where i.kind = 'dm' and i.status in ${OPEN} and i.seen_at is null)::int as unread, (array_agg(i.connection_id order by i.received_at desc))[1] as connection_id
  from inbox_items i where i.from_handle <> '' and i.intent is distinct from 'spam' and (i.kind = 'dm' or (i.kind = 'comment' and i.reply_via = 'dm' and i.status = 'replied'))`;
export async function listThreads(db: Db, ws: string) {
  const rows = await many(db, `${THREADS} group by 1 order by 2 desc limit 400`);
  const ppl = await people(db), allDeals = await deals(db);
  const accounts = (await bootstrapAccounts(db, ws));
  const out = [];
  for (const r of rows) {
    const p = ppl.get(r.handle) ?? blankPerson(r.handle), msgs = await lastMessage(db, r.handle);
    const d = allDeals.find((x) => String(x.handle ?? '').toLowerCase() === r.handle && !['won', 'lost'].includes(x.status)) ?? allDeals.find((x) => String(x.handle ?? '').toLowerCase() === r.handle);
    out.push({ thread: threadView(ws, r), contact: contactView(ws, p), last: msgs, deal: d ? dealView(ws, d) : undefined, account: accounts.find((a) => a.id === r.connection_id) });
  }
  return out;
}
async function bootstrapAccounts(db: Db, ws: string) {
  return (await many(db, `select id, account_id, handle, created_at from connections where state = 'active' order by created_at`)).map((a) => ({ id: a.id as string, org_id: ws, provider: 'outstand', provider_account_id: String(a.account_id), username: a.handle as string, display_name: a.handle as string, followers: 0, status: 'connected', connected_at: iso(a.created_at) }));
}
async function lastMessage(db: Db, handle: string): Promise<Msg | undefined> { const m = await messagesOf(db, handle); return m[m.length - 1]; }

export async function getThread(db: Db, ws: string, id: string) {
  const handle = handleOf(id);
  const r = await one(db, `${THREADS} and lower(i.from_handle) = $1 group by 1`, [handle]);
  if (!r) return null;
  const p = (await people(db, handle)).get(handle) ?? blankPerson(handle), ds = await deals(db, handle);
  const d = ds.find((x) => !['won', 'lost'].includes(x.status)) ?? ds[0];
  return { thread: threadView(ws, r), contact: contactView(ws, p), messages: await messagesOf(db, handle), deal: d ? dealView(ws, d) : undefined, tasks: await tasksOf(db, ws, handle), flow: undefined, account: (await bootstrapAccounts(db, ws)).find((a) => a.id === r.connection_id) };
}
export async function markRead(db: Db, ws: string, id: string) {
  const handle = handleOf(id);
  const r = await db.query(`update inbox_items set seen_at = now() where kind = 'dm' and lower(from_handle) = $1 and seen_at is null`, [handle]);
  if (r.rowCount) await emit(db, ws, 'inbox.updated', {});
  return { ok: true };
}
/** Done: nothing in the conversation is waiting any longer. Reopening has nothing to undo, since a new message opens it by itself. */
export async function setThreadStatus(db: Db, ws: string, id: string, status: 'open' | 'done') {
  const handle = handleOf(id);
  if (status === 'done') { await db.query(`update inbox_items set status = 'dismissed', seen_at = coalesce(seen_at, now()) where kind = 'dm' and lower(from_handle) = $1 and status in ${OPEN}`, [handle]); await emit(db, ws, 'inbox.updated', {}); }
  return { ok: true };
}
/** Answers a conversation. The newest waiting message is answered; older waiting ones are closed with it. With nothing waiting, a further message can go out while Instagram's 24 hours since their last message are still open. */
export async function sendMessage(ws: string, userId: string, id: string, raw: unknown) {
  const handle = handleOf(id), b = z.object({ body: z.string().trim().min(1, 'Write a message first.').max(1000) }).parse(raw);
  const ctx = await withWorkspace(ws, async (db) => ({
    open: await many(db, `select id from inbox_items where kind = 'dm' and lower(from_handle) = $1 and status in ${OPEN} order by received_at desc`, [handle]),
    last: await one(db, `select i.external_ref, i.received_at, i.connection_id, c.* from inbox_items i join connections c on c.id = i.connection_id where i.kind = 'dm' and lower(i.from_handle) = $1 and c.state = 'active' order by i.received_at desc limit 1`, [handle]),
  }));
  if (ctx.open.length) {
    await sendReply(ws, userId, ctx.open[0].id as string, b.body);
    if (ctx.open.length > 1) await withWorkspace(ws, (db) => db.query(`update inbox_items set status = 'dismissed', seen_at = coalesce(seen_at, now()) where id = any($1) and status in ${OPEN}`, [ctx.open.slice(1).map((o) => o.id)]));
  } else {
    if (!ctx.last) throw new HttpError(409, 'They have not messaged this account, so there is no conversation to answer. Instagram only lets you message someone who wrote first.');
    if (Date.now() - new Date(ctx.last.received_at).getTime() > 24 * 3600_000) throw new HttpError(409, 'More than 24 hours have passed since their last message, so Instagram will not deliver this. It opens again when they write.');
    const adapter = inboxFor(String(ctx.last.provider));
    if (!adapter || !ctx.last.external_ref) throw new HttpError(409, 'This connection cannot send a further message here. Reply when they write again.');
    try { await adapter.message(toProviderConnection(ctx.last), String(ctx.last.external_ref), b.body); }
    catch (e) { throw new HttpError(502, e instanceof ProviderError ? e.message : 'Instagram did not accept the message. Try again.'); }
    await withWorkspace(ws, (db) => db.query('insert into thread_messages(workspace_id, connection_id, handle, body, sent_by) values ($1,$2,$3,$4,$5)', [ws, ctx.last!.connection_id, handle, b.body, userId]));
  }
  return withWorkspace(ws, async (db) => { await emit(db, ws, 'inbox.updated', {}); const m = await messagesOf(db, handle); return [...m].reverse().find((x) => x.direction === 'out') ?? m[m.length - 1]; });
}
/** Replies to offer: the draft and other wordings already written for the newest waiting message, made now if there are none. */
export async function suggestReplies(ws: string, id: string) {
  const handle = handleOf(id);
  const find = () => withWorkspace(ws, (db) => one(db, `select id, draft_reply, alt_replies from inbox_items where kind = 'dm' and lower(from_handle) = $1 and status in ${OPEN} order by received_at desc limit 1`, [handle]));
  let it = await find();
  if (!it) return [];
  if (!it.draft_reply) { try { await draftReply(ws, it.id as string, true); } catch { /* nothing to offer */ } it = await find(); }
  return [it?.draft_reply, ...((it?.alt_replies ?? []) as string[])].filter((x): x is string => Boolean(x)).slice(0, 3);
}

// ---------- people ----------
export async function listContacts(db: Db, ws: string) {
  const ppl = await people(db), allDeals = await deals(db), threads = new Map((await many(db, `${THREADS} group by 1 limit 3000`)).map((r) => [r.handle as string, r]));
  return [...ppl.values()].slice(0, 2000).map((p) => { const d = allDeals.find((x) => String(x.handle ?? '').toLowerCase() === p.handle); const t = threads.get(p.handle); return { contact: contactView(ws, p), deal: d ? dealView(ws, d) : undefined, thread: t ? threadView(ws, t) : undefined }; });
}
async function commentsOf(db: Db, ws: string, where: string, args: unknown[], limit: number) {
  const rows = await many(db, `select i.id, i.external_ref, i.from_handle, i.body, i.context, i.received_at, i.status, i.reply_text, i.reply_via, i.replied_at, i.template_id, i.connection_id, i.tags
    from inbox_items i where i.kind = 'comment' and i.from_handle <> '' and i.intent is distinct from 'spam' and ${where}
    order by (i.status in ${OPEN}) desc, ('buying_interest' = any(i.tags)) desc, i.received_at desc limit ${limit}`, args);
  const ppl = await people(db), allDeals = await deals(db);
  return rows.map((i) => {
    const h = String(i.from_handle).toLowerCase(), p = ppl.get(h) ?? blankPerson(h), d = allDeals.find((x) => String(x.handle ?? '').toLowerCase() === h);
    return { comment: { id: i.id as string, post_id: (i.external_ref as string) ?? '', contact_id: cid(h), text: i.body as string, created_at: iso(i.received_at)!, handled_by_rule: (i.template_id as string | null) ?? null, private_reply_sent_at: i.status === 'replied' && i.reply_via === 'dm' ? iso(i.replied_at) : null, public_reply: i.status === 'replied' && i.reply_via !== 'dm' ? (i.reply_text as string) : null, tags: (i.tags ?? []) as string[], open: ['new', 'drafted', 'failed'].includes(i.status) },
      contact: contactView(ws, p), post: { id: (i.external_ref as string) ?? '', ig_account_id: i.connection_id as string, caption: (i.context as string) ?? '', media_color: colorOf(String(i.external_ref ?? '')), posted_at: iso(i.received_at)!, permalink: '' }, deal: d ? dealView(ws, d) : undefined, thread: undefined };
  });
}
export const listComments = (db: Db, ws: string, postId?: string) => commentsOf(db, ws, '($1::text is null or i.external_ref = $1)', [postId ?? null], 400);
async function tasksOf(db: Db, ws: string, handle?: string) {
  const rows = await many(db, `select t.id, t.title, t.due_on, t.done_at, t.created_by, t.created_at, lower(c.ig_handle) as handle, c.id as contact from contact_tasks t join contacts c on c.id = t.contact_id
    where ($1::text is null or lower(c.ig_handle) = $1) order by (t.done_at is not null), t.due_on nulls last, t.created_at desc limit 300`, [handle ?? null]);
  return rows.map((t) => ({ id: t.id as string, org_id: ws, contact_id: t.handle ? cid(t.handle) : (t.contact as string), thread_id: null, title: t.title as string, due_at: t.due_on ? new Date(`${String(t.due_on instanceof Date ? t.due_on.toISOString().slice(0, 10) : t.due_on).slice(0, 10)}T17:00:00Z`).toISOString() : iso(t.created_at)!, done_at: iso(t.done_at), owner_id: (t.created_by as string | null) ?? null, source: 'manual' }));
}
export async function listTasks(db: Db, ws: string) {
  const tasks = await tasksOf(db, ws), ppl = await people(db);
  return tasks.map((t) => { const h = t.contact_id.startsWith('c_') ? t.contact_id.slice(2) : ''; const p = h ? ppl.get(h) ?? blankPerson(h) : null; return { ...t, contact: p ? contactView(ws, p) : undefined }; });
}
export async function getContact(db: Db, ws: string, id: string) {
  if (id.startsWith('l_')) {
    const l = await one(db, `select ${LEAD} from leads ld left join listings l on l.id = ld.listing_id where ld.id = $1`, [z.string().uuid().parse(id.slice(2))]);
    if (!l) return null;
    const d = dealView(ws, l);
    return { contact: leadPerson(ws, l), deal: d, thread: undefined, deals: [d], tasks: [], comments: [], timeline: [{ kind: 'deal', at: d.created_at, deal: d, text: 'Lead created' }], stats: { dms: 0, comments: 0, storyReplies: 0 } };
  }
  const handle = handleOf(id), p = (await people(db, handle)).get(handle);
  if (!p) return null;
  const ds = (await deals(db, handle)).map((x) => dealView(ws, x)), tasks = await tasksOf(db, ws, handle), comments = await commentsOf(db, ws, 'lower(i.from_handle) = $1', [handle], 100), msgs = await messagesOf(db, handle);
  const t = await one(db, `${THREADS} and lower(i.from_handle) = $1 group by 1`, [handle]);
  const timeline = [...msgs.map((m) => ({ kind: 'message' as const, at: m.created_at, message: m })), ...comments.map((c) => ({ kind: 'comment' as const, at: c.comment.created_at, comment: c.comment, post: c.post })),
    ...ds.map((d) => ({ kind: 'deal' as const, at: d.created_at, deal: d, text: 'Lead created' })), ...tasks.map((x) => ({ kind: 'task' as const, at: x.due_at, task: x }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  return { contact: contactView(ws, p), deal: ds.find((d) => !['won', 'lost'].includes(d.stage_id)) ?? ds[0], thread: t ? threadView(ws, t) : undefined, deals: ds, tasks, comments, timeline, stats: { dms: p.dms, comments: p.comments, storyReplies: 0 } };
}
/** The contact record behind a handle, made the first time something is saved about the person. */
async function ensureRecord(db: Db, ws: string, handle: string): Promise<string> {
  const c = await one(db, 'select id from contacts where lower(ig_handle) = $1 order by created_at limit 1', [handle]);
  if (c) return c.id as string;
  return (await one(db, `insert into contacts(workspace_id, name, ig_handle, stage) values ($1,$2,$3,$4) returning id`, [ws, `@${handle}`, handle, isFashion() ? 'follower' : 'other'])).id as string;
}
export async function updateContact(db: Db, ws: string, id: string, raw: unknown) {
  const handle = handleOf(id), b = z.object({ tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(), owner_id: z.string().uuid().nullable().optional(), custom_fields: z.record(z.string().max(2000)).optional() }).parse(raw);
  const rec = await ensureRecord(db, ws, handle);
  if (b.tags) await db.query(`update contacts set profile = profile || jsonb_build_object('tags', $2::jsonb), updated_at = now() where id = $1`, [rec, JSON.stringify([...new Set(b.tags)])]);
  if (b.owner_id !== undefined) await db.query('update contacts set owner_user_id = $2, updated_at = now() where id = $1', [rec, b.owner_id]);
  if (b.custom_fields) {
    const f = b.custom_fields, email = f.email?.trim();
    if (email && !z.string().email().safeParse(email).success) throw new HttpError(422, 'That does not look like an email address.');
    await db.query(`update contacts set email = case when $2 then $3 else email end, phone = case when $4 then $5 else phone end, notes = case when $6 then $7 else notes end, updated_at = now() where id = $1`,
      [rec, 'email' in f, email || null, 'phone' in f, f.phone?.trim() || null, 'notes' in f, f.notes ?? '']);
  }
  await emit(db, ws, 'contact.updated', { contactId: rec });
  return { ok: true };
}

// ---------- deals ----------
export async function listDeals(db: Db, ws: string) {
  const ppl = await people(db);
  return (await deals(db)).map((l) => { const h = String(l.handle ?? '').toLowerCase(); return { ...dealView(ws, l), contact: h ? contactView(ws, ppl.get(h) ?? blankPerson(h)) : leadPerson(ws, l) }; });
}
export async function createDeal(db: Db, ws: string, raw: unknown) {
  const b = z.object({ contact_id: z.string(), title: z.string().trim().min(1).max(120), value_cents: z.number().int().min(0).max(100_000_000), stage_id: stageId }).parse(raw);
  const handle = handleOf(b.contact_id);
  const l = await one(db, `insert into leads(workspace_id, source, handle, name, title, value, value_basis, status, follow_up_at) values ($1,'manual',$2,$3,$4,$5,'Entered by you',$6, now()) returning id`, [ws, handle, `@${handle}`, b.title, b.value_cents / 100, b.stage_id]);
  await emit(db, ws, 'lead.created', { leadId: l.id });
  return dealView(ws, (await one(db, `select ${LEAD} from leads ld left join listings l on l.id = ld.listing_id where ld.id = $1`, [l.id]))!);
}
export async function updateDeal(db: Db, ws: string, id: string, raw: unknown) {
  const b = z.object({ stage_id: stageId.optional(), title: z.string().trim().min(1).max(120).optional(), value_cents: z.number().int().min(0).max(100_000_000).optional() }).parse(raw);
  const r = await one(db, `update leads set status = coalesce($2, status), title = coalesce($3, title), value = coalesce($4, value), value_basis = case when $4::numeric is null then value_basis else 'Entered by you' end where id = $1 returning id`,
    [z.string().uuid().parse(id), b.stage_id ?? null, b.title ?? null, b.value_cents === undefined ? null : b.value_cents / 100]);
  if (!r) throw new HttpError(404, 'That deal is no longer here.');
  await emit(db, ws, 'lead.updated', { leadId: id });
  return { ok: true };
}
/** Moves the person's open deal to a stage, or opens one there when they have none. */
export async function setStage(db: Db, ws: string, contactId: string, stage: unknown) {
  const handle = handleOf(contactId), s = stageId.parse(stage);
  const cur = await one(db, `select id from leads where lower(handle) = $1 order by (status in ('won','lost')), created_at desc limit 1`, [handle]);
  if (cur) await db.query('update leads set status = $2 where id = $1', [cur.id, s]);
  else await db.query(`insert into leads(workspace_id, source, handle, name, status, follow_up_at) values ($1,'manual',$2,$3,$4, now())`, [ws, handle, `@${handle}`, s]);
  await emit(db, ws, 'lead.updated', {});
  return { ok: true };
}

// ---------- comments ----------
export async function replyToComment(ws: string, userId: string, commentId: string, raw: unknown) {
  const b = z.object({ text: z.string().trim().min(1).max(1000), via: z.enum(['public', 'dm']) }).parse(raw);
  const it = await sendReply(ws, userId, z.string().uuid().parse(commentId), b.text, b.via);
  return { ok: true, thread_id: tid(String(it?.from_handle ?? '').toLowerCase() || 'unknown') };
}
export async function commentAsLead(db: Db, ws: string, commentId: string) {
  const i = await one(db, `select * from inbox_items where id = $1 and kind = 'comment'`, [z.string().uuid().parse(commentId)]);
  if (!i) throw new HttpError(404, 'That comment is no longer here.');
  if (!(await one(db, 'select 1 from leads where inbox_item_id = $1', [i.id]))) {
    const v = await valueFor(db, i as { body: string; listing_id: string | null; external_ref: string | null; kind: string });
    await db.query(`insert into leads(workspace_id, source, listing_id, inbox_item_id, handle, name, message, follow_up_at, value, value_basis) values ($1,'comment',$2,$3,$4,$5,$6, now(), $7, $8)`, [ws, v.listingId, i.id, i.from_handle, `@${i.from_handle}`, String(i.body).slice(0, 1000), v.value, v.basis]);
    await emit(db, ws, 'lead.created', {});
  }
  return { ok: true };
}

// ---------- follow-ups ----------
export async function createTask(db: Db, ws: string, userId: string, raw: unknown) {
  const b = z.object({ title: z.string().trim().min(1, 'Say what needs doing.').max(200), due_at: z.string(), contact_id: z.string().nullable(), thread_id: z.string().nullable() }).parse(raw);
  const who = b.contact_id ?? b.thread_id;
  if (!who) throw new HttpError(422, 'Choose who this follow-up is about.');
  const due = new Date(b.due_at);
  if (Number.isNaN(due.getTime())) throw new HttpError(422, 'Choose a day for the follow-up.');
  const rec = await ensureRecord(db, ws, handleOf(who));
  await db.query('insert into contact_tasks(workspace_id, contact_id, title, due_on, created_by) values ($1,$2,$3,$4,$5)', [ws, rec, b.title, due.toISOString().slice(0, 10), userId]);
  await emit(db, ws, 'contact.updated', { contactId: rec });
  return { ok: true };
}
export async function toggleTask(db: Db, ws: string, userId: string, id: string) {
  const r = await one(db, 'update contact_tasks set done_at = case when done_at is null then now() else null end, done_by = case when done_at is null then $2::uuid else null end where id = $1 returning contact_id', [z.string().uuid().parse(id), userId]);
  if (!r) throw new HttpError(404, 'That follow-up is no longer here.');
  await emit(db, ws, 'contact.updated', { contactId: r.contact_id });
  return { ok: true };
}

// ---------- today ----------
export async function today(db: Db, ws: string) {
  const n = await one(db, `select count(distinct lower(from_handle)) filter (where kind = 'dm' and status in ${OPEN})::int as conversations, count(*) filter (where kind = 'comment' and status in ${OPEN})::int as comments,
      count(*) filter (where status in ${OPEN} and 'buying_interest' = any(tags))::int as buyers, count(*) filter (where received_at > now() - interval '7 days')::int as week, count(distinct lower(from_handle)) filter (where received_at > now() - interval '7 days')::int as "weekPeople",
      count(*) filter (where status = 'replied' and replied_at > now() - interval '7 days')::int as answered from inbox_items where intent is distinct from 'spam'`);
  const l = await one(db, `select count(*) filter (where status in ('new','contacted','qualified'))::int as open, coalesce(sum(value) filter (where status in ('new','contacted','qualified')), 0)::float as value, count(*) filter (where status = 'new')::int as fresh,
      coalesce(sum(value) filter (where status = 'won' and created_at > now() - interval '30 days'), 0)::float as won from leads`);
  const t = await one(db, `select count(*) filter (where done_at is null and (due_on is null or due_on <= current_date))::int as due from contact_tasks`);
  const topics = await many(db, `select tag, count(*)::int as n from inbox_items i, unnest(i.tags) tag where i.received_at > now() - interval '30 days' and tag not in ('praise','emoji_only','spam') group by 1 order by 2 desc limit 5`);
  const buyers = await commentsOf(db, ws, `i.status in ${OPEN} and 'buying_interest' = any(i.tags)`, [], 6);
  const conn = await one(db, `select handle from connections where state = 'active' order by created_at limit 1`);
  return { connected: Boolean(conn), handle: (conn?.handle as string) ?? null, waiting: { conversations: n.conversations as number, comments: n.comments as number, buyers: n.buyers as number, followUps: t.due as number },
    leads: { open: l.open as number, value: l.value as number, fresh: l.fresh as number, won30: l.won as number }, week: { messages: n.week as number, people: n.weekPeople as number, answered: n.answered as number }, topics, buyers };
}

// ---------- a post, in full ----------
/** The post a set of comments is on: something to play or look at, its words, when it went up and where it lives. */
export async function getPost(ws: string, ref: string, fresh = false) {
  const media = await ensurePostMedia(ws, ref, fresh).catch(() => null);
  return withWorkspace(ws, async (db) => {
    const p = await one(db, `select max(i.context) as caption, min(i.received_at) as first_at, count(*)::int as comments, count(*) filter (where i.status in ${OPEN})::int as waiting, count(distinct lower(i.from_handle)) filter (where 'buying_interest' = any(i.tags))::int as buyers,
        (select l.title from post_links pl join listings l on l.id = pl.listing_id where pl.external_ref = $1) as product from inbox_items i where i.kind = 'comment' and i.external_ref = $1 and i.intent is distinct from 'spam'`, [ref]);
    if (!p || !p.comments) throw new HttpError(404, 'That post has no comments here.');
    return { id: ref, caption: (p.caption as string) ?? '', media_url: (media?.media_url as string | null) ?? null, video: Boolean(media?.video), thumb_url: await thumbUrl(media?.thumb_key as string | null), permalink: (media?.permalink as string | null) ?? null,
      posted_at: iso(media?.published_at ?? p.first_at), still_note: ((media as Record<string, unknown> | null)?.still_note as string | undefined) || undefined, comments: p.comments as number, waiting: p.waiting as number, buyers: p.buyers as number, product: (p.product as string | null) ?? null };
  });
}

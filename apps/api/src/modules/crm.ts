// Contacts and the touches owed to them: nurture follow-ups for leads and a care plan for clients after closing.
// A touch is one planned contact (an email, or a call the agent logs). Nothing is sent without the agent's approval.
import { z } from 'zod';
import { appPool, audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { emailEnabled, sendEmail } from '../lib/email.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { inboxFor } from '../providers/inbox.js';
import { ProviderError, toProviderConnection } from '../providers/index.js';
import { getMailbox, sendFromMailbox } from '../providers/mailbox.js';
import { coverUrls } from './routines.js';
import { memberOf, teamNames, type Me } from './team.js';
import { isFashion, pack } from '../vertical/index.js';

export const STAGES = ['buyer_lead', 'seller_lead', 'past_client', 'other', 'follower', 'shopper', 'customer', 'vip'] as const;
/** A stage must be one this product uses. A new person starts in the product's first stage. */
const stageFor = (stage: string | undefined) => { const ids = pack().stages.map((s) => s.id); if (stage === undefined) return ids[0]; if (!ids.includes(stage)) throw new HttpError(422, `Choose one of these stages: ${pack().stages.map((s) => s.label).join(', ')}.`); return stage; };
interface Step { days: number; label: string }
const SEQUENCES: { key: string; name: string; audience: string; steps: Step[] }[] = [
  { key: 'seller_nurture', name: 'Seller nurture', audience: 'seller_lead', steps: [{ days: 0, label: 'Introduce yourself' }, { days: 7, label: 'Send market update' }, { days: 21, label: 'Review timing' }, { days: 45, label: 'Offer a pricing conversation' }] },
  { key: 'buyer_follow_up', name: 'Buyer follow-up', audience: 'buyer_lead', steps: [{ days: 0, label: 'Check in after first contact' }, { days: 5, label: 'Share new listings' }, { days: 14, label: 'Check in after tour' }, { days: 30, label: 'Review search criteria' }] },
  { key: 'past_client', name: 'Past client keep-in-touch', audience: 'past_client', steps: [{ days: 90, label: 'Seasonal check-in' }, { days: 180, label: 'Home value update' }, { days: 365, label: 'Home anniversary' }] },
];
export const CARE_PLAN: { key: string; label: string; days: number; subject: string }[] = [
  { key: 'welcome', label: 'Welcome home', days: 1, subject: 'Welcome home!' },
  { key: 'd30', label: '30-day check-in', days: 30, subject: 'How is the new home feeling?' },
  { key: 'review', label: 'Review request', days: 45, subject: 'A small favor' },
  { key: 'm6', label: 'Six-month check-in', days: 182, subject: 'Six months in' },
  { key: 'anniv', label: 'Home anniversary', days: 365, subject: 'Happy home anniversary!' },
];

export async function ensureSequences(db: Db, ws: string) {
  for (const s of SEQUENCES) await db.query(`insert into sequences(workspace_id, key, name, audience, steps) values ($1,$2,$3,$4,$5) on conflict (workspace_id, key) do nothing`, [ws, s.key, s.name, s.audience, JSON.stringify(s.steps)]);
  return many(db, `select s.id, s.key, s.name, s.audience, s.steps, (select count(*)::int from contacts c where c.sequence_id = s.id) as contacts from sequences s order by s.created_at, s.key`);
}

const DM_WINDOW_MS = 24 * 3600_000;
/** Instagram delivers a business's message only within 24 hours of the person's last message. */
export const dmWindow = (lastDmAt: string | Date | null) => {
  const until = lastDmAt ? new Date(new Date(lastDmAt).getTime() + DM_WINDOW_MS) : null;
  return { dmOpen: Boolean(until && until.getTime() > Date.now()), dmOpenUntil: until && until.getTime() > Date.now() ? until.toISOString() : null };
};
async function igState(db: Db) {
  const c = await one(db, `select handle, provider, can_inbox from connections where state = 'active' order by created_at limit 1`);
  return { handle: (c?.handle as string) ?? null, canMessage: Boolean(c && (c.can_inbox || c.provider === 'sandbox')) };
}

/** With "assigned records" access a member sees only the contacts they own. */
const mine = (me: Me) => (me.access === 'assigned' ? me.userId : null);
const days = (n: number, from = new Date()) => new Date(from.getTime() + n * 86400_000);

const contactInput = z.object({
  name: z.string().trim().min(1).max(100),
  igHandle: z.string().trim().transform((h) => h.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?].*$/, '').toLowerCase()).pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, 'That does not look like an Instagram handle').or(z.literal(''))).optional(),
  email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().max(40).optional(), stage: z.enum(STAGES).optional(), address: z.string().trim().max(200).default(''),
  listingId: z.string().uuid().nullish(), leadId: z.string().uuid().nullish(), ownerId: z.string().uuid().nullish(), sequenceId: z.string().uuid().nullish(),
  igUserId: z.string().max(80).optional(),
  nextLabel: z.string().trim().max(80).optional(), nextDue: z.string().datetime().optional(), notes: z.string().max(4000).optional(),
  profile: z.object({ budget: z.string().max(60).optional(), area: z.string().max(80).optional(), mustHaves: z.string().max(160).optional(), timing: z.string().max(80).optional() }).optional(),
});

async function enroll(db: Db, ws: string, contactId: string, sequenceId: string, from = new Date()) {
  const s = await one(db, 'select steps from sequences where id = $1', [sequenceId]);
  if (!s) throw new HttpError(404, 'Sequence not found.');
  const first = (s.steps as Step[])[0];
  await db.query(`update touches set status = 'skipped' where contact_id = $1 and context = 'nurture' and status in ('planned','draft')`, [contactId]);
  await db.query('update contacts set sequence_id = $2, updated_at = now() where id = $1', [contactId, sequenceId]);
  await db.query(`insert into touches(workspace_id, contact_id, channel, context, label, sequence_id, step, due_at) values ($1,$2,(select case when ig_handle is not null then 'dm' else 'email' end from contacts where id = $2),'nurture',$3,$4,0,$5)`, [ws, contactId, first.label, sequenceId, days(first.days, from)]);
}

export async function createContact(db: Db, ws: string, userId: string, raw: unknown) {
  const me = await memberOf(db, userId);
  const b = contactInput.parse(raw);
  let lead: any = null;
  if (b.leadId) { lead = await one(db, `select ld.id, ld.listing_id, ld.handle, i.external_ref, i.kind from leads ld left join inbox_items i on i.id = ld.inbox_item_id where ld.id = $1`, [b.leadId]); if (await one(db, 'select 1 from contacts where lead_id = $1', [b.leadId])) throw new HttpError(409, 'That lead is already a contact.'); }
  const handle = b.igHandle || (lead?.handle ? String(lead.handle).toLowerCase() : '') || null;
  if (!handle && !b.email && !b.phone) throw new HttpError(422, 'Add their Instagram handle, an email address or a phone number.');
  if (handle && (await one(db, 'select 1 from contacts where lower(ig_handle) = $1', [handle]))) throw new HttpError(409, `@${handle} is already a contact.`);
  // Their Instagram id is known once they have sent a direct message; it is what a DM is addressed to.
  const igId = b.igUserId ?? (lead?.kind === 'dm' ? lead.external_ref : null) ?? (handle ? (await one(db, `select external_ref from inbox_items where kind = 'dm' and lower(from_handle) = $1 and external_ref is not null order by received_at desc limit 1`, [handle]))?.external_ref : null) ?? null;
  const c = await one(db, `insert into contacts(workspace_id, name, email, phone, stage, address, listing_id, lead_id, owner_user_id, notes, profile, ig_handle, ig_user_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [ws, b.name, b.email ?? null, b.phone ?? null, stageFor(b.stage), b.address, b.listingId ?? lead?.listing_id ?? null, lead?.id ?? null, b.ownerId ?? me.userId, b.notes ?? '', JSON.stringify(b.profile ?? {}), handle, igId]);
  if (b.sequenceId) await enroll(db, ws, c.id, b.sequenceId);
  else if (b.nextLabel) await db.query(`insert into touches(workspace_id, contact_id, channel, context, label, due_at) values ($1,$2,(select case when ig_handle is not null then 'dm' else 'email' end from contacts where id = $2),'nurture',$3,$4)`, [ws, c.id, b.nextLabel, b.nextDue ?? new Date()]);
  if (lead) await db.query(`update leads set status = case when status = 'new' then 'qualified' else status end, updated_at = now() where id = $1`, [lead.id]);
  await audit(db, ws, { type: 'user', id: userId }, 'contact.created', c.id);
  await emit(db, ws, 'contact.updated', { contactId: c.id });
  return { id: c.id as string };
}

export async function updateContact(db: Db, ws: string, userId: string, id: string, raw: unknown) {
  const b = contactInput.partial().parse(raw);
  const cur = await one(db, 'select * from contacts where id = $1 for update', [id]);
  if (!cur) throw new HttpError(404, 'Contact not found.');
  if (b.igHandle !== undefined && (b.igHandle || null) !== cur.ig_handle) {
    if (b.igHandle && (await one(db, 'select 1 from contacts where lower(ig_handle) = $1 and id <> $2', [b.igHandle, id]))) throw new HttpError(409, `@${b.igHandle} is already a contact.`);
    const known = b.igHandle ? (await one(db, `select external_ref from inbox_items where kind = 'dm' and lower(from_handle) = $1 and external_ref is not null order by received_at desc limit 1`, [b.igHandle]))?.external_ref ?? null : null;
    await db.query('update contacts set ig_handle = $2, ig_user_id = $3 where id = $1', [id, b.igHandle || null, known]);
    await db.query(`update touches set channel = $2 where contact_id = $1 and status = 'planned'`, [id, b.igHandle ? 'dm' : 'email']);
  }
  await db.query(`update contacts set name = $2, email = $3, phone = $4, stage = $5, address = $6, owner_user_id = $7, notes = $8, profile = $9, listing_id = $10, updated_at = now() where id = $1`,
    [id, b.name ?? cur.name, b.email === undefined ? cur.email : b.email, b.phone ?? cur.phone, b.stage ? stageFor(b.stage) : cur.stage, b.address ?? cur.address, b.ownerId === undefined ? cur.owner_user_id : b.ownerId, b.notes ?? cur.notes,
      JSON.stringify({ ...cur.profile, ...(b.profile ?? {}) }), b.listingId === undefined ? cur.listing_id : b.listingId]);
  if (b.sequenceId && b.sequenceId !== cur.sequence_id) await enroll(db, ws, id, b.sequenceId);
  if (b.nextLabel) await db.query(`insert into touches(workspace_id, contact_id, channel, context, label, due_at) values ($1,$2,(select case when ig_handle is not null then 'dm' else 'email' end from contacts where id = $2),'nurture',$3,$4)`, [ws, id, b.nextLabel, b.nextDue ?? new Date()]);
  await audit(db, ws, { type: 'user', id: userId }, 'contact.updated', id);
  await emit(db, ws, 'contact.updated', { contactId: id });
}
export async function deleteContact(db: Db, ws: string, userId: string, id: string) {
  const r = await db.query('delete from contacts where id = $1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Contact not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'contact.deleted', id);
}

const TOUCH = `t.id, t.context, t.label, t.care_key as "careKey", t.channel, t.due_at as "dueAt", t.status, t.subject, t.body, t.note, t.done_at as "doneAt", t.step, t.sequence_id as "sequenceId"`;

/** Contacts with the next thing owed to each, soonest first. */
export async function listContacts(db: Db, ws: string, userId: string) {
  const me = await memberOf(db, userId);
  const sequences = await ensureSequences(db, ws);
  const rows = await many(db, `select c.id, c.name, c.email, c.phone, c.ig_handle as "igHandle", (c.ig_user_id is not null) as "igKnown",
      (select max(i.received_at) from inbox_items i where i.kind = 'dm' and i.external_ref = c.ig_user_id) as "lastDmAt",
      (select row_to_json(x) from (select i.kind, i.body, i.received_at as "at", i.id from inbox_items i where c.ig_handle is not null and lower(i.from_handle) = lower(c.ig_handle) order by i.received_at desc limit 1) x) as "lastInbound",
      c.stage, c.address, c.notes, c.profile, c.closed_on as "closedOn", c.listing_id as "listingId", c.owner_user_id as "ownerId", u.name as "ownerName",
      c.sequence_id as "sequenceId", l.title as "listingTitle",
      (select row_to_json(x) from (select ${TOUCH} from touches t where t.contact_id = c.id and t.context = 'nurture' and t.status in ('planned','draft') order by t.due_at limit 1) x) as next,
      (select row_to_json(x) from (select t.label, t.note, t.status, t.done_at as "doneAt" from touches t where t.contact_id = c.id and t.status in ('sent','logged') order by t.done_at desc limit 1) x) as last
    from contacts c left join users u on u.id = c.owner_user_id left join listings l on l.id = c.listing_id
    where ($1::uuid is null or c.owner_user_id = $1) order by c.created_at desc limit 300`, [mine(me)]);
  const covers = await coverUrls(db, rows.map((r) => r.listingId));
  const leads = await many(db, `select ld.id, coalesce(nullif(ld.name, ''), ld.email, ld.handle) as name, ld.email, ld.phone, ld.listing_id as "listingId" from leads ld
    where ld.status in ('new','contacted','qualified') and not exists (select 1 from contacts c where c.lead_id = ld.id) order by ld.created_at desc limit 50`);
  return { contacts: rows.map((r) => ({ ...r, ...dmWindow(r.lastDmAt), cover: covers.get(r.listingId) ?? null })), instagram: await igState(db), sequences, owners: await teamNames(db), leads, emailConfigured: emailEnabled() || (await getMailbox(db, userId))?.state === 'active', canManage: me.perms.manage_contacts, meId: userId };
}

export async function contactActivity(db: Db, contactId: string) {
  const c = await one(db, 'select ig_handle from contacts where id = $1', [contactId]);
  const touches = await many(db, `select ${TOUCH} from touches t where t.contact_id = $1 order by coalesce(t.done_at, t.due_at) desc limit 40`, [contactId]);
  const messages = c?.ig_handle ? await many(db, `select i.id, i.kind, i.body, i.received_at as "at", i.reply_text as reply, i.replied_at as "repliedAt", i.status from inbox_items i where lower(i.from_handle) = lower($1) order by i.received_at desc limit 30`, [c.ig_handle]) : [];
  return { touches, messages };
}

// ---------- drafting ----------
function fallbackDraft(t: any, c: any, agent: string) {
  // A contact added straight from Instagram may only have a handle for a name; greet them without it.
  const first = String(c.name).startsWith('@') ? 'there' : String(c.name).split(/[\s&]+/)[0];
  const care = CARE_PLAN.find((p) => p.key === t.care_key);
  const home = c.address ? ` at ${c.address}` : '';
  const sign = agent ? `\n\n${agent}` : '';
  if (care?.key === 'welcome') return { subject: care.subject, body: `Hi ${first},\n\nCongratulations again, and welcome home! I hope move-in day went smoothly${home}. If anything comes up as you settle in, I am only a message away.${sign}` };
  if (care?.key === 'd30') return { subject: care.subject, body: `Hi ${first},\n\nI hope you are settling in well. How is everything going${home}? If you need a trusted local contractor or have any questions, I am happy to help.${sign}` };
  if (care?.key === 'review') return { subject: care.subject, body: `Hi ${first},\n\nIt was a pleasure helping you with your home. If you have two minutes, a short review would mean a lot and helps other families find me. No pressure at all, and thank you either way.${sign}` };
  if (care) return { subject: care.subject, body: `Hi ${first},\n\nI was thinking of you and wanted to check in. How is the home treating you${home ? ` on ${c.address}` : ''}? If I can help with anything, just let me know.${sign}` };
  return { subject: t.label, body: `Hi ${first},\n\nI wanted to follow up and see how things are going on your end. Is there anything I can send over or answer for you this week?${sign}` };
}

/** Writes the email for a touch. The agent edits and approves it; nothing goes out from here. */
export async function draftTouch(ws: string, userId: string, touchId: string, force = false) {
  const { t, c, agent, last } = await withWorkspace(ws, async (db) => {
    const t = await one(db, 'select * from touches where id = $1', [touchId]);
    if (!t) throw new HttpError(404, 'Follow-up not found.');
    return { t, c: await one(db, `select c.*, l.title as listing_title, r.facts from contacts c left join listings l on l.id = c.listing_id left join listing_revisions r on r.id = l.current_revision_id where c.id = $1`, [t.contact_id]),
      agent: ((await one(db, 'select brand from workspaces limit 1'))?.brand?.displayName as string) ?? '',
      last: await one(db, `select label, note, subject from touches where contact_id = $1 and status in ('sent','logged') order by done_at desc limit 1`, [t.contact_id]) };
  });
  if (!['planned', 'draft'].includes(t.status)) throw new HttpError(409, 'This follow-up was already handled.');
  if (t.status === 'draft' && t.body && !force) return { subject: t.subject, body: t.body };
  let d = fallbackDraft(t, c, agent);
  const dm = t.channel === 'dm';
  if (dm) d = { subject: '', body: d.body.replace(/\n\n[^\n]+$/, '').replace(/^Hi ([^,]+),\n\n/, 'Hi $1! ').replace(/\n+/g, ' ') };
  const r = await completeJson({
    tier: 'fast',
    system: `${dm ? 'You write a short Instagram direct message from a real estate agent to one of their contacts. It reads like a person typing on their phone: warm, specific, 2 to 4 short sentences, under 60 words, first person, no greeting line or sign-off on its own line, no subject, no hashtags, at most one emoji, one clear question at the end.'
      : `You write a short personal email from a real estate agent to one of their contacts. Warm, specific, under 110 words, first person, plain text, one clear question or next step, signed with the agent's name.`}
Use only facts given in the data. Never invent prices, market statistics, appointments, incentives or promises, and make no claims about how the market is doing; where a number or market view would help, offer to send it instead.
Never mention or imply anything about race, religion, national origin, family status, disability, sex or age, and do not steer toward or away from any area.`,
    task: 'Reply with {"subject":"...","body":"..."}.',
    data: { purpose: t.label, relationship: c.stage.replace('_', ' '), contactName: String(c.name).startsWith('@') ? null : c.name, greetingNote: String(c.name).startsWith('@') ? 'Their real name is not known. Open with a plain "Hi!" and never address them by their handle.' : undefined, theirInstagram: c.ig_handle, theirHome: c.address || null, closedOn: c.closed_on, notes: String(c.notes).slice(0, 400), buyerBrief: c.profile,
      listing: c.listing_title ? { address: c.listing_title, price: c.facts?.price, beds: c.facts?.beds, baths: c.facts?.baths } : null, lastTouch: last ?? null, agentName: agent },
    schema: z.object({ subject: z.string().max(120).catch(''), body: z.string().min(20).max(1500) }) as z.ZodType<{ subject: string; body: string }>, maxTokens: 500,
  });
  if (r) { d = { subject: dm ? '' : r.data.subject.trim() || t.label, body: r.data.body.trim().slice(0, dm ? 900 : 1500) }; await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'touch_draft', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd })); }
  await withWorkspace(ws, async (db) => { await db.query(`update touches set subject = $2, body = $3, status = 'draft' where id = $1 and status in ('planned','draft')`, [touchId, d.subject, d.body]); await emit(db, ws, 'contact.updated', { contactId: t.contact_id }); });
  void userId;
  return d;
}

export async function saveTouch(db: Db, ws: string, touchId: string, input: { subject?: string; body?: string; dueAt?: string; label?: string; channel?: 'dm' | 'email' }) {
  // Switching channel sends the touch back for a fresh draft in the right form.
  const u = await one(db, `update touches set subject = case when $6::text is not null and $6 <> channel then null else coalesce($2, subject) end, body = case when $6::text is not null and $6 <> channel then null else coalesce($3, body) end,
      due_at = coalesce($4, due_at), label = coalesce($5, label), status = case when $6::text is not null and $6 <> channel then 'planned' when $3::text is not null then 'draft' else status end, channel = coalesce($6, channel)
    where id = $1 and status in ('planned','draft') returning contact_id`, [touchId, input.subject ?? null, input.body ?? null, input.dueAt ?? null, input.label ?? null, input.channel ?? null]);
  if (!u) throw new HttpError(409, 'This follow-up was already handled.');
  await emit(db, ws, 'contact.updated', { contactId: u.contact_id });
}

/** After a sequence step is done, the next step is planned from the gap between the two steps. */
async function advance(db: Db, ws: string, t: any) {
  if (t.context !== 'nurture' || !t.sequence_id || t.step === null) return;
  const s = await one(db, 'select steps from sequences where id = $1', [t.sequence_id]);
  const steps = (s?.steps ?? []) as Step[];
  const next = steps[t.step + 1];
  if (!next) return;
  await db.query(`insert into touches(workspace_id, contact_id, channel, context, label, sequence_id, step, due_at) values ($1,$2,(select case when ig_handle is not null then 'dm' else 'email' end from contacts where id = $2),'nurture',$3,$4,$5,$6)`, [ws, t.contact_id, next.label, t.sequence_id, t.step + 1, days(Math.max(1, next.days - steps[t.step].days))]);
}

/**
 * Approve and send. The row is claimed first so a double click cannot send twice.
 * A direct message goes out through Instagram when the person's 24-hour window is open. When it is not (or their
 * Instagram id is not known yet), nothing is sent: the caller gets the text and a link to their Instagram thread, and
 * the touch stays a draft until the agent says they sent it.
 */
export async function sendTouch(ws: string, userId: string, touchId: string) {
  const { t, c, user, conn } = await withWorkspace(ws, async (db) => {
    const t = await one(db, `update touches set status = 'sending' where id = $1 and status = 'draft' returning *`, [touchId]);
    if (!t) throw new HttpError(409, 'Write or review the draft first. A follow-up can only be sent once.');
    if (!t.body?.trim() || (t.channel === 'email' && !t.subject?.trim())) { await db.query(`update touches set status = 'draft' where id = $1`, [touchId]); throw new HttpError(422, t.channel === 'email' ? 'Add a subject and a message before sending.' : 'Write the message before sending.'); }
    const c = await one(db, `select name, email, ig_handle, ig_user_id, (select max(i.received_at) from inbox_items i where i.kind = 'dm' and i.external_ref = contacts.ig_user_id) as last_dm from contacts where id = $1`, [t.contact_id]);
    return { t, c, user: await one(appPool, 'select name, email from users where id = $1', [userId]), conn: await one(db, `select * from connections where state = 'active' order by created_at limit 1`) };
  });
  const back = () => withWorkspace(ws, (db) => db.query(`update touches set status = 'draft' where id = $1`, [touchId]));
  const done = (note: string, extra: Record<string, unknown>) => withWorkspace(ws, async (db) => {
    await db.query(`update touches set status = 'sent', done_at = now(), done_by = $2, note = $3 where id = $1`, [touchId, userId, note]);
    await advance(db, ws, t);
    await audit(db, ws, { type: 'user', id: userId }, 'touch.sent', touchId, { channel: t.channel, ...extra });
    await emit(db, ws, 'contact.updated', { contactId: t.contact_id });
  });

  if (t.channel === 'dm') {
    const manual = async (reason: string) => { await back(); return { sent: false, emailed: false, mailto: null, manual: { reason, text: t.body as string, handle: c.ig_handle as string | null, url: c.ig_handle ? `https://ig.me/m/${c.ig_handle}` : null } }; };
    if (!c.ig_handle) { await back(); throw new HttpError(422, `${c.name} has no Instagram handle. Add one, or switch this follow-up to email.`); }
    const adapter = conn ? inboxFor(conn.provider) : null;
    if (!conn || !adapter) return manual('Instagram is not connected, so send this from the Instagram app.');
    if (!c.ig_user_id) return manual(`@${c.ig_handle} has not messaged this account yet, and Instagram only lets a business message people who wrote first. Send it from the Instagram app.`);
    if (!dmWindow(c.last_dm).dmOpen) return manual(`It has been more than 24 hours since @${c.ig_handle} last messaged you, so Instagram will not deliver a message from here. Send it from the Instagram app.`);
    try { await adapter.message(toProviderConnection(conn), c.ig_user_id, t.body); }
    catch (e: any) {
      // An unknown outcome may have been delivered, so it is never retried from here.
      if (e instanceof ProviderError && e.outcome === 'unknown') { await done('Instagram did not confirm delivery. Check the conversation.', { unconfirmed: true }); return { sent: true, emailed: false, mailto: null, manual: null, unconfirmed: true }; }
      return manual(`Instagram did not accept the message (${String(e?.message ?? e).slice(0, 120)}). Send it from the Instagram app.`);
    }
    await done('Sent as an Instagram message', {});
    return { sent: true, emailed: false, mailto: null, manual: null };
  }

  let emailed = false;
  try {
    if (!c.email) throw new HttpError(422, `${c.name} has no email address. Add one, or log a call instead.`);
    // The agent's own mailbox comes first; the shared sender is the fallback.
    emailed = (await sendFromMailbox(ws, userId, { to: c.email, subject: t.subject, text: t.body })).sent || (await sendEmail({ to: c.email, subject: t.subject, text: t.body, replyTo: user.email, fromName: user.name }));
  } catch (e) {
    await back();
    throw e instanceof HttpError ? e : new HttpError(502, String((e as Error)?.message ?? e));
  }
  await done(emailed ? 'Sent by email' : 'Opened in your mail app', { emailed });
  return { sent: true, emailed, manual: null, mailto: emailed ? null : `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(t.body)}` };
}

export async function resolveTouch(db: Db, ws: string, userId: string, touchId: string, action: 'log' | 'snooze' | 'skip' | 'done', note?: string) {
  const t = await one(db, `select * from touches where id = $1 and status in ('planned','draft') for update`, [touchId]);
  if (!t) throw new HttpError(409, 'This follow-up was already handled.');
  if (action === 'snooze') await db.query(`update touches set due_at = greatest(due_at, now()) + interval '3 days' where id = $1`, [touchId]);
  else {
    // 'done' records a message the agent sent themselves from the Instagram app.
    await db.query(`update touches set status = $2, done_at = now(), done_by = $3, note = $4, channel = case when $2 = 'logged' then 'call' else channel end where id = $1`, [touchId, action === 'log' ? 'logged' : action === 'done' ? 'sent' : 'skipped', userId, note?.slice(0, 500) || (action === 'log' ? 'Call logged' : action === 'done' ? 'Sent by you on Instagram' : null)]);
    await advance(db, ws, t);
  }
  await emit(db, ws, 'contact.updated', { contactId: t.contact_id });
}

// ---------- post-close ----------
/** Plans the care touches for a client who has closed. Steps already in the past are not created. */
export async function startCarePlan(db: Db, ws: string, contactId: string, closedOn: string) {
  const closed = new Date(`${closedOn}T15:00:00Z`);
  if (Number.isNaN(closed.getTime())) throw new HttpError(422, 'Choose the closing date.');
  await db.query(`update contacts set stage = 'past_client', closed_on = $2, updated_at = now() where id = $1`, [contactId, closedOn]);
  await db.query(`update touches set status = 'skipped' where contact_id = $1 and context = 'nurture' and status in ('planned','draft')`, [contactId]);
  for (const p of CARE_PLAN) {
    if (await one(db, `select 1 from touches where contact_id = $1 and care_key = $2`, [contactId, p.key])) continue;
    const due = days(p.days, closed);
    if (due.getTime() < Date.now() - 7 * 86400_000) continue;
    await db.query(`insert into touches(workspace_id, contact_id, channel, context, label, care_key, due_at) values ($1,$2,(select case when ig_handle is not null then 'dm' else 'email' end from contacts where id = $2),'post_close',$3,$4,$5)`, [ws, contactId, p.label, p.key, due]);
  }
}

export async function addPastClient(db: Db, ws: string, userId: string, raw: unknown) {
  const b = z.object({ contactId: z.string().uuid().optional(), closedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().max(100).optional(), igHandle: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), address: z.string().max(200).optional(), listingId: z.string().uuid().nullish() }).parse(raw);
  let id = b.contactId;
  if (!id) id = (await createContact(db, ws, userId, { name: b.name, igHandle: b.igHandle, email: b.email, phone: b.phone, address: b.address ?? '', listingId: b.listingId, stage: 'past_client' })).id;
  else if (!(await one(db, 'select 1 from contacts where id = $1', [id]))) throw new HttpError(404, 'Contact not found.');
  await startCarePlan(db, ws, id, b.closedOn);
  await audit(db, ws, { type: 'user', id: userId }, 'care_plan.started', id);
  await emit(db, ws, 'contact.updated', { contactId: id });
  return { id };
}

export async function listPostClose(db: Db, userId: string) {
  const me = await memberOf(db, userId);
  const clients = await many(db, `select c.id, c.name, c.email, c.phone, c.ig_handle as "igHandle", (c.ig_user_id is not null) as "igKnown",
      (select max(i.received_at) from inbox_items i where i.kind = 'dm' and i.external_ref = c.ig_user_id) as "lastDmAt",
      (select row_to_json(x) from (select i.kind, i.body, i.received_at as "at", i.id from inbox_items i where c.ig_handle is not null and lower(i.from_handle) = lower(c.ig_handle) order by i.received_at desc limit 1) x) as "lastInbound",
      c.address, c.closed_on as "closedOn", c.listing_id as "listingId", u.name as "ownerName",
      (select coalesce(json_agg(x order by x."dueAt"), '[]') from (select ${TOUCH} from touches t where t.contact_id = c.id and t.context = 'post_close') x) as plan
    from contacts c left join users u on u.id = c.owner_user_id where c.stage = 'past_client' and ($1::uuid is null or c.owner_user_id = $1) order by c.closed_on desc nulls last limit 200`, [mine(me)]);
  const covers = await coverUrls(db, clients.map((c) => c.listingId));
  const others = await many(db, `select id, name from contacts c where c.stage <> 'past_client' and ($1::uuid is null or c.owner_user_id = $1) order by name limit 100`, [mine(me)]);
  return { clients: clients.map((c) => ({ ...c, ...dmWindow(c.lastDmAt), cover: covers.get(c.listingId) ?? null })), instagram: await igState(db), carePlan: CARE_PLAN, contacts: others, emailConfigured: emailEnabled() || (await getMailbox(db, userId))?.state === 'active', canManage: me.perms.manage_contacts };
}

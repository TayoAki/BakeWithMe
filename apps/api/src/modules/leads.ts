// Leads: people who asked about a home through a buyer page, a message or a comment, and the follow-up owed to them.
import { isFashion } from '../vertical/index.js';
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { recordUsage } from '../lib/usage.js';

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const;

export async function listLeads(db: Db) {
  const leads = await many(db, `select ld.id, ld.source, ld.name, ld.email, ld.phone, ld.handle, ld.message, ld.answers, ld.status, ld.notes, ld.consent,
      ld.follow_up_at as "followUpAt", ld.follow_up_draft as "followUpDraft", ld.created_at as "createdAt", ld.listing_id as "listingId", l.title as "listingTitle",
      p.title as "pageTitle", ld.inbox_item_id as "inboxItemId", ld.value::float as value, ld.value_basis as "valueBasis", ld.auto
    from leads ld left join listings l on l.id = ld.listing_id left join pages p on p.id = ld.page_id
    order by (ld.status in ('won','lost')), ld.created_at desc limit 200`);
  const counts = await one(db, `select count(*) filter (where status = 'new')::int as new, count(*) filter (where status in ('contacted','qualified'))::int as active,
    count(*) filter (where status = 'won')::int as won, count(*) filter (where follow_up_at <= now() and status in ('new','contacted','qualified'))::int as due,
    coalesce(sum(value) filter (where status in ('new','contacted','qualified')), 0)::float as "openValue", coalesce(sum(value) filter (where status = 'won'), 0)::float as "wonValue",
    count(*) filter (where status in ('new','contacted','qualified') and value is not null)::int as valued from leads`);
  return { leads, counts };
}

const contact = z.object({
  name: z.string().trim().max(100).default(''), email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().max(40).regex(/^[0-9+().\-\s]*$/, 'Use digits only in the phone number').optional().or(z.literal('').transform(() => undefined)),
  message: z.string().trim().max(1500).default(''),
});

export async function createLead(db: Db, ws: string, input: unknown & {}, extra: { source: 'page' | 'quiz' | 'guide' | 'manual'; pageId?: string | null; listingId?: string | null; answers?: Record<string, string>; consent?: boolean; userId?: string; handle?: string }) {
  const c = contact.parse(input);
  if (!c.email && !c.phone && !extra.handle) throw new HttpError(422, 'Add an Instagram handle, an email address or a phone number so the agent can reach you.');
  // The same person asking again through the same page within a day updates their request instead of adding another.
  const again = extra.pageId && c.email ? await one(db, `select id from leads where page_id = $1 and lower(email) = lower($2) and created_at > now() - interval '1 day'`, [extra.pageId, c.email]) : null;
  if (again) {
    await db.query(`update leads set message = case when $2 <> '' then $2 else message end, answers = answers || $3::jsonb, phone = coalesce($4, phone), name = case when $5 <> '' then $5 else name end, updated_at = now() where id = $1`,
      [again.id, c.message, JSON.stringify(extra.answers ?? {}), c.phone ?? null, c.name]);
    return { id: again.id as string, created: false };
  }
  const lead = await one(db, `insert into leads(workspace_id, source, page_id, listing_id, name, email, phone, message, answers, consent, follow_up_at, handle)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11) returning id`,
    [ws, extra.source, extra.pageId ?? null, extra.listingId ?? null, c.name, c.email ?? null, c.phone ?? null, c.message, JSON.stringify(extra.answers ?? {}), Boolean(extra.consent), extra.handle ?? null]);
  if (extra.source !== 'manual') await notify(db, ws, { kind: 'lead_new', subjectType: 'lead', subjectId: lead.id, title: `${isFashion() ? 'New subscriber' : 'New lead'}: ${c.name || (extra.handle ? `@${extra.handle}` : c.email || c.phone)}`, body: c.message.slice(0, 140) || 'Asked to be contacted.', link: `/leads?lead=${lead.id}` });
  else await audit(db, ws, { type: 'user', id: extra.userId }, 'lead.created', lead.id);
  await emit(db, ws, 'lead.created', { leadId: lead.id });
  return { id: lead.id as string, created: true };
}

export async function updateLead(db: Db, ws: string, userId: string, leadId: string, input: { status?: string; notes?: string; followUpAt?: string | null; followUpDraft?: string }) {
  const cur = await one(db, 'select * from leads where id = $1 for update', [leadId]);
  if (!cur) throw new HttpError(404, 'Lead not found.');
  const status = input.status ?? cur.status;
  // Marking someone contacted moves the next follow-up three days out unless a date was chosen.
  const followUp = input.followUpAt !== undefined ? input.followUpAt : ['won', 'lost'].includes(status) ? null : input.status === 'contacted' && cur.status !== 'contacted' ? new Date(Date.now() + 3 * 86400_000).toISOString() : cur.follow_up_at;
  await db.query(`update leads set status = $2, notes = $3, follow_up_at = $4, follow_up_draft = $5, updated_at = now() where id = $1`,
    [leadId, status, input.notes ?? cur.notes, followUp, input.followUpDraft ?? (input.status && input.status !== cur.status ? null : cur.follow_up_draft)]);
  if (status !== 'new') await clearNotifications(db, leadId, ['lead_new']);
  if (input.status && input.status !== cur.status) await audit(db, ws, { type: 'user', id: userId }, 'lead.status_changed', leadId, { from: cur.status, to: status });
  await emit(db, ws, 'lead.updated', { leadId });
}

export async function deleteLead(db: Db, ws: string, userId: string, leadId: string) {
  const r = await db.query('delete from leads where id = $1', [leadId]);
  if (!r.rowCount) throw new HttpError(404, 'Lead not found.');
  await clearNotifications(db, leadId);
  await audit(db, ws, { type: 'user', id: userId }, 'lead.deleted', leadId);
}

/** Writes a follow-up for the agent to send themselves. Nothing is sent from here. */
export async function draftFollowUp(ws: string, leadId: string) {
  const { lead, agent } = await withWorkspace(ws, async (db) => ({
    lead: await one(db, `select ld.*, l.title as listing_title, r.facts from leads ld left join listings l on l.id = ld.listing_id left join listing_revisions r on r.id = l.current_revision_id where ld.id = $1`, [leadId]),
    agent: ((await one(db, 'select brand from workspaces limit 1'))?.brand?.displayName as string) ?? '',
  }));
  if (!lead) throw new HttpError(404, 'Lead not found.');
  const first = String(lead.name || lead.handle || '').split(/\s+/)[0];
  const about = lead.listing_title ? ` about ${lead.listing_title}` : '';
  let text = `Hi${first ? ` ${first}` : ''}, thanks for reaching out${about}! I'd love to help. Is there a good time for a quick call this week, or would you like me to send over the details first?${agent ? `\n\n${agent}` : ''}`;
  const r = await completeJson({
    tier: 'fast',
    system: `You write a short follow-up message from a real estate agent to someone who asked about a home. Warm, specific, under 90 words, first person, one clear question at the end, no subject line, no hashtags.
Use only facts in the data. Never invent a price, incentive, availability or appointment. Do not mention or imply anything about race, religion, national origin, family status, disability, sex or age.`,
    task: 'Reply with {"message":"..."}.',
    data: { leadName: lead.name || lead.handle, theirMessage: lead.message, quizAnswers: lead.answers, status: lead.status, listing: lead.listing_title ? { address: lead.listing_title, facts: { ...lead.facts, description: undefined } } : null, agentName: agent },
    schema: z.object({ message: z.string().min(20).max(900) }), maxTokens: 400,
  });
  if (r) { text = r.data.message.trim(); await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'lead_follow_up', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd })); }
  await withWorkspace(ws, (db) => db.query('update leads set follow_up_draft = $2, updated_at = now() where id = $1', [leadId, text]));
  return { draft: text };
}

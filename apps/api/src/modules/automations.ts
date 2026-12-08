// Auto-send: a short list of reply templates the agent picks. A template fires only when a message matches its
// keywords, so what goes out without review is always text the agent approved in advance.
import { config } from '../config.js';
import { audit, many, one, type Db } from '../db.js';
import { HttpError } from '../lib/http.js';

export interface Template { id: string; kind: 'guide' | 'quiz' | 'hours' | 'thanks'; name: string; keywords: string; reply: string; page_id: string | null; enabled: boolean; applies_to: 'both' | 'dm' | 'comment' }
const DEFAULTS: { kind: Template['kind']; name: string; keywords: string; reply: string }[] = [
  { kind: 'guide', name: 'Send requested buyer guide', keywords: 'GUIDE', reply: 'Here is the buyer guide you asked for. You can get it here: {link}' },
  { kind: 'quiz', name: 'Send the quiz link', keywords: 'QUIZ', reply: 'Here is the quick quiz to find homes that fit you: {link}' },
  { kind: 'hours', name: 'Share office hours', keywords: 'office hours, what are your hours, when are you open', reply: 'Thanks for asking! I am available Monday to Friday, 9 AM to 6 PM, and on weekends by appointment.' },
  { kind: 'thanks', name: 'Acknowledge a thank-you', keywords: 'thanks, thank you, thanks for the information', reply: 'You are very welcome! Let me know if there is anything else I can help with.' },
];
const DESCRIBE: Record<Template['kind'], string> = { guide: 'When a message says', quiz: 'When a message or comment says', hours: 'When someone asks', thanks: 'A short reply to' };

export async function ensureTemplates(db: Db, ws: string): Promise<Template[]> {
  for (const d of DEFAULTS) await db.query(`insert into auto_templates(workspace_id, kind, name, keywords, reply) values ($1,$2,$3,$4,$5) on conflict (workspace_id, kind) do nothing`, [ws, d.kind, d.name, d.keywords, d.reply]);
  return many<Template>(db, `select * from auto_templates order by array_position(array['guide','quiz','hours','thanks'], kind)`);
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
export const keywordList = (keywords: string) => keywords.split(',').map(norm).filter(Boolean);
/** Exact: the whole message is the keyword. Contains: the keyword appears as whole words anywhere in it. */
export function matches(message: string, keywords: string, matching: 'exact' | 'contains') {
  const m = norm(message);
  return keywordList(keywords).some((k) => (matching === 'exact' ? m === k : ` ${m} `.includes(` ${k} `)));
}

/** The link a guide template sends: the published guide page, if there is one. */
async function guideLink(db: Db, t: Template) {
  const p = await one(db, `select slug from pages where published and kind = $2 and ($1::uuid is null or id = $1) order by created_at limit 1`, [t.page_id, t.kind]);
  return p ? `${config.publicBaseUrl}/p/${p.slug}` : null;
}
export async function replyText(db: Db, t: Template): Promise<string | null> {
  if (!t.reply.includes('{link}')) return t.reply;
  const link = await guideLink(db, t);
  return link ? t.reply.replaceAll('{link}', link) : null;
}

export async function getAutomations(db: Db, ws: string) {
  const w = await one(db, 'select auto_send, auto_matching, auto_frequency, draft_others from workspaces where id = $1', [ws]);
  const templates = await ensureTemplates(db, ws);
  const conn = await one(db, `select handle, provider, can_inbox from connections where state = 'active' order by created_at limit 1`);
  const guides = await many(db, `select id, title, slug, published, kind from pages where kind in ('guide','quiz') order by created_at`);
  const log = await many(db, `select i.id, i.from_handle as "from", i.kind, i.body, i.reply_text as "reply", i.replied_at as "sentAt", t.name as template
    from inbox_items i left join auto_templates t on t.id = i.template_id where i.auto_replied order by i.replied_at desc limit 50`);
  return {
    enabled: w.auto_send as boolean, matching: w.auto_matching as 'exact' | 'contains', frequency: w.auto_frequency as 'once' | 'always', draftOthers: w.draft_others as boolean,
    connection: conn ? { handle: conn.handle, canInbox: conn.can_inbox || conn.provider === 'sandbox' } : null, guides, log,
    templates: await Promise.all(templates.map(async (t) => {
      const text = await replyText(db, t);
      return { id: t.id, kind: t.kind, name: t.name, keywords: t.keywords, reply: t.reply, pageId: t.page_id, enabled: t.enabled, appliesTo: t.applies_to, preview: text, ready: text !== null,
        when: `${DESCRIBE[t.kind]} ${keywordList(t.keywords).slice(0, 2).map((k) => (t.kind === 'guide' || t.kind === 'quiz' ? k.toUpperCase() : `"${k}"`)).join(' or ')}`, link: t.kind === 'guide' || t.kind === 'quiz' ? await guideLink(db, t) : null };
    })),
  };
}

export async function updateAutomations(db: Db, ws: string, userId: string, input: { enabled?: boolean; matching?: string; frequency?: string; draftOthers?: boolean }) {
  if (input.enabled) {
    const on = await many<Template>(db, 'select * from auto_templates where enabled');
    if (!on.length) throw new HttpError(422, 'Select at least one template before turning auto-send on.');
  }
  await db.query(`update workspaces set auto_send = coalesce($2, auto_send), auto_matching = coalesce($3, auto_matching), auto_frequency = coalesce($4, auto_frequency), draft_others = coalesce($5, draft_others) where id = $1`,
    [ws, input.enabled ?? null, input.matching ?? null, input.frequency ?? null, input.draftOthers ?? null]);
  if (input.enabled !== undefined) await audit(db, ws, { type: 'user', id: userId }, input.enabled ? 'auto_send.enabled' : 'auto_send.disabled');
}

export async function updateTemplate(db: Db, ws: string, userId: string, id: string, input: { enabled?: boolean; keywords?: string; reply?: string; pageId?: string | null; appliesTo?: 'both' | 'dm' | 'comment' }) {
  const t = await one<Template>(db, 'select * from auto_templates where id = $1 for update', [id]);
  if (!t) throw new HttpError(404, 'Template not found.');
  const next = { ...t, ...(input.keywords !== undefined ? { keywords: input.keywords } : {}), ...(input.reply !== undefined ? { reply: input.reply.trim() } : {}), ...(input.pageId !== undefined ? { page_id: input.pageId } : {}), ...(input.enabled !== undefined ? { enabled: input.enabled } : {}), ...(input.appliesTo !== undefined ? { applies_to: input.appliesTo } : {}) };
  if (!keywordList(next.keywords).length) throw new HttpError(422, 'Add at least one trigger word or phrase.');
  if (keywordList(next.keywords).some((k) => k.length < 3)) throw new HttpError(422, 'Trigger words need at least three letters, so short everyday words do not set off a reply.');
  if (next.reply.length < 5 || next.reply.length > 280) throw new HttpError(422, 'Keep the reply between 5 and 280 characters, so it also fits as a comment reply.');
  if (next.enabled && (await replyText(db, next)) === null) throw new HttpError(422, `Publish a ${next.kind === 'quiz' ? 'quiz' : 'guide page'} first, so this template has a link to send.`);
  await db.query('update auto_templates set keywords = $2, reply = $3, page_id = $4, enabled = $5, applies_to = $6 where id = $1', [id, next.keywords.slice(0, 300), next.reply, next.page_id, next.enabled, next.applies_to]);
  // Auto-send cannot stay on with nothing selected.
  if (!next.enabled && !(await one(db, 'select 1 from auto_templates where enabled'))) await db.query('update workspaces set auto_send = false where id = $1', [ws]);
  await audit(db, ws, { type: 'user', id: userId }, 'auto_template.updated', id, { enabled: next.enabled });
}

export async function testTemplate(db: Db, ws: string, id: string, message: string) {
  const t = await one<Template>(db, 'select * from auto_templates where id = $1', [id]);
  if (!t) throw new HttpError(404, 'Template not found.');
  const w = await one(db, 'select auto_matching from workspaces where id = $1', [ws]);
  const matched = matches(message, t.keywords, w.auto_matching);
  return { matched, reply: matched ? await replyText(db, t) : null };
}

/** The template to send for an incoming message, or null. Checked before any drafting happens. */
export async function autoReplyFor(db: Db, ws: string, item: { id: string; body: string; from_handle: string; kind: string }) {
  const w = await one(db, 'select auto_send, auto_matching, auto_frequency from workspaces where id = $1', [ws]);
  if (!w?.auto_send) return null;
  for (const t of await many<Template>(db, `select * from auto_templates where enabled order by array_position(array['guide','quiz','hours','thanks'], kind)`)) {
    // A template set to listen only in DMs, or only in comments, ignores the other.
    if (t.applies_to !== 'both' && t.applies_to !== item.kind) continue;
    if (!matches(item.body, t.keywords, w.auto_matching)) continue;
    if (w.auto_frequency === 'once' && item.from_handle && (await one(db, `select 1 from inbox_items where template_id = $1 and from_handle = $2 and auto_replied and id <> $3`, [t.id, item.from_handle, item.id]))) return null;
    const text = await replyText(db, t);
    return text ? { templateId: t.id, kind: t.kind, text } : null;
  }
  return null;
}

// Showing times. Each listing says when it can be shown, how long a showing takes and how much travel to leave
// around it. From that and the showings already on the calendar, this module finds open times, recognises which
// offered time a buyer picked, and books it. Nothing here guesses a time the agent did not make available.
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, type Db } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const rulesSchema = z.object({
  windows: z.array(z.object({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7), start: hhmm, end: hhmm })).max(8),
  minutes: z.number().int().min(15).max(180).default(30),
  travel: z.number().int().min(0).max(180).default(30),
  noticeHours: z.number().int().min(0).max(168).default(12),
  note: z.string().trim().max(300).default(''),
}).superRefine((r, ctx) => { r.windows.forEach((w, i) => { if (w.end <= w.start) ctx.addIssue({ code: 'custom', path: ['windows', i], message: 'Each window must end after it starts.' }); }); });
export type ShowingRules = z.infer<typeof rulesSchema>;
export interface Slot { start: string; label: string }

export async function getShowingRules(db: Db, listingId: string): Promise<ShowingRules | null> {
  const l = await one(db, 'select showing_rules from listings where id = $1', [listingId]);
  if (!l) throw new HttpError(404, 'Listing not found.');
  const p = l.showing_rules ? rulesSchema.safeParse(l.showing_rules) : null;
  return p?.success ? p.data : null;
}
export async function setShowingRules(db: Db, ws: string, userId: string, listingId: string, raw: unknown) {
  const parsed = rulesSchema.safeParse(raw);
  if (!parsed.success) throw new HttpError(422, parsed.error.issues[0]?.message ?? 'Check the times you entered.');
  const r = await one(db, 'update listings set showing_rules = $2 where id = $1 returning id', [listingId, parsed.data]);
  if (!r) throw new HttpError(404, 'Listing not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'listing.showing_rules', listingId, { windows: parsed.data.windows.length });
  await emit(db, ws, 'listing.updated', { listingId });
  return parsed.data;
}

interface Busy { start: number; end: number; listingId: string | null; travel: number }
/** Showings that hold time: requested or confirmed, from now on. Each carries the travel its own listing asks for. */
async function busy(db: Db): Promise<Busy[]> {
  const rows = await many(db, `select s.start_at, s.minutes, s.listing_id, l.showing_rules from showings s left join listings l on l.id = s.listing_id
    where s.status in ('requested','confirmed') and s.start_at > now() - interval '6 hours' order by s.start_at limit 500`);
  return rows.map((r) => ({ start: new Date(r.start_at).getTime(), end: new Date(r.start_at).getTime() + r.minutes * 60_000, listingId: r.listing_id, travel: Number(r.showing_rules?.travel ?? 30) }));
}
/** Two showings at the same home may run back to back; at different homes there must be room to get from one to the other. */
const clashes = (start: number, end: number, listingId: string, travel: number, b: Busy) => {
  const gap = b.listingId === listingId ? 0 : Math.max(travel, b.travel) * 60_000;
  return start < b.end + gap && end + gap > b.start;
};
export const slotLabel = (start: string | Date, zone: string) => DateTime.fromJSDate(new Date(start), { zone }).toFormat("cccc, LLLL d 'at' h:mm a");

/** The next open showing times for a listing, soonest first, at most two a day so the choice is spread out. */
export async function openSlots(db: Db, listingId: string, count = 3, now = new Date()): Promise<Slot[]> {
  const rules = await getShowingRules(db, listingId);
  if (!rules || !rules.windows.length) return [];
  const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string, taken = await busy(db);
  const earliest = now.getTime() + rules.noticeHours * 3_600_000, out: Slot[] = [], step = rules.minutes >= 60 ? 60 : 30;
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  for (let d = 0; d < 21 && out.length < count; d++) {
    const day = today.plus({ days: d });
    let onDay = 0;
    const windows = rules.windows.filter((w) => w.days.includes(day.weekday)).sort((a, b) => a.start.localeCompare(b.start));
    for (const w of windows) {
      const [sh, sm] = w.start.split(':').map(Number), [eh, em] = w.end.split(':').map(Number);
      const close = day.set({ hour: eh, minute: em });
      let last = -Infinity;
      for (let t = day.set({ hour: sh, minute: sm }); t.plus({ minutes: rules.minutes }) <= close && out.length < count && onDay < 2; t = t.plus({ minutes: step })) {
        const start = t.toMillis(), end = start + rules.minutes * 60_000;
        // Offered times on one day are kept well apart, so the buyer gets a real choice rather than 10:00 and 10:30.
        if (start < earliest || start < last + 2 * 3_600_000 || taken.some((b) => clashes(start, end, listingId, rules.travel, b))) continue;
        out.push({ start: t.toUTC().toISO()!, label: slotLabel(t.toJSDate(), zone) });
        onDay++; last = start;
      }
    }
  }
  return out;
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
/** Which of the offered times a reply means, by plain rules. Null when it is not clear. */
export function matchSlotByRules(text: string, slots: Slot[], zone: string): number | null {
  const t = ` ${text.toLowerCase().replace(/[.,!?]/g, ' ')} `;
  if (/\b(none|neither|can't|cannot|won't work|don't work|not available|different|another|other time|reschedul)/.test(t)) return null;
  const ordinal = [/\b(first|1st|option 1|number 1|#1)\b/, /\b(second|2nd|option 2|number 2|#2|middle)\b/, /\b(third|3rd|option 3|number 3|#3|last)\b/].findIndex((re) => re.test(t));
  if (ordinal >= 0 && ordinal < slots.length) return ordinal;
  const when = slots.map((s) => DateTime.fromISO(s.start, { zone }));
  let hits = slots.map((_, i) => i);
  const day = DAYS.findIndex((d) => t.includes(d) || new RegExp(`\\b${d.slice(0, 3)}\\b`).test(t));
  if (day >= 0) hits = hits.filter((i) => when[i].weekday === day + 1);
  const date = /\b(?:the )?(\d{1,2})(?:st|nd|rd|th)\b/.exec(t);
  if (date) hits = hits.filter((i) => when[i].day === Number(date[1]));
  const time = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m|p\.m)?\b/.exec(t.replace(/\b\d{1,2}(st|nd|rd|th)\b/g, ' '));
  if (time && (time[2] || time[3] || day >= 0 || !date)) {
    const h = Number(time[1]), m = Number(time[2] ?? 0), pm = time[3]?.startsWith('p'), am = time[3]?.startsWith('a');
    hits = hits.filter((i) => when[i].minute === m && (pm ? when[i].hour === (h % 12) + 12 : am ? when[i].hour === h % 12 : when[i].hour % 12 === h % 12));
  } else if (/\bmorning\b/.test(t)) hits = hits.filter((i) => when[i].hour < 12);
  else if (/\b(afternoon|evening)\b/.test(t)) hits = hits.filter((i) => when[i].hour >= 12);
  const narrowed = day >= 0 || Boolean(date) || Boolean(time) || /\b(morning|afternoon|evening)\b/.test(t);
  if (hits.length === 1 && (narrowed || slots.length === 1 && /\b(yes|yep|yeah|sure|ok|okay|works|perfect|great|sounds good|book|confirm)\b/.test(t))) return hits[0];
  return null;
}
/** As above, and when the rules cannot tell, the model is asked to pick one of the offered times or none. It can never invent a time. */
export async function matchSlot(text: string, slots: Slot[], zone: string): Promise<number | null> {
  const byRule = matchSlotByRules(text, slots, zone);
  if (byRule !== null || !aiEnabled() || !slots.length || text.trim().length < 2) return byRule;
  const r = await completeJson({ tier: 'fast', system: 'A home buyer was offered showing times and replied. Decide which offered time, if any, they accepted. Answer only from their words. If they asked for a different time, asked a question, or it is unclear, answer null.',
    task: 'Reply with {"choice": the number of the time they accepted, or null}.', data: { offered: slots.map((s, i) => ({ number: i + 1, time: s.label })), reply: text.slice(0, 500) },
    schema: z.object({ choice: z.number().int().min(1).max(slots.length).nullable() }), maxTokens: 40 }).catch(() => null);
  return r?.data.choice ? r.data.choice - 1 : null;
}

/** Holds a time for a buyer who picked it in a conversation. The showing is a request until the confirming reply is sent. */
export async function bookFromConversation(db: Db, ws: string, input: { listingId: string; itemId: string; start: string }) {
  const rules = await getShowingRules(db, input.listingId);
  const l = await one(db, 'select l.title, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [input.listingId]);
  if (!rules || !l) return null;
  const start = new Date(input.start).getTime(), end = start + rules.minutes * 60_000;
  if (start < Date.now() || (await busy(db)).some((b) => clashes(start, end, input.listingId, rules.travel, b))) return null;
  const owner = await one(db, `select user_id from members where role = 'owner' order by created_at limit 1`);
  const { contactFromItem } = await import('./inbox.js');
  const contact = await contactFromItem(db, ws, owner.user_id, input.itemId).catch(() => null);
  if (!contact) return null;
  const s = await one(db, `insert into showings(workspace_id, contact_id, listing_id, address, place, price, beds, baths, start_at, minutes, notes, created_by, inbox_item_id, source)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'instagram') returning id`,
    [ws, contact.id, input.listingId, l.title, [l.facts.city, l.facts.state].filter(Boolean).join(', '), l.facts.price ?? null, l.facts.beds ?? null, l.facts.baths ?? null, new Date(start), rules.minutes, 'Booked from an Instagram conversation.', owner.user_id, input.itemId]);
  await audit(db, ws, { type: 'system', id: 'scheduling' }, 'showing.held', s.id, { listingId: input.listingId });
  await emit(db, ws, 'showing.updated', { showingId: s.id });
  return { id: s.id as string, minutes: rules.minutes, title: l.title as string };
}

/** What holds time on a given stretch of days, for the calendar: each showing with the travel around it. */
export async function showingsBetween(db: Db, zone: string) {
  const rows = await many(db, `select s.id, s.address, s.start_at, s.minutes, s.status, s.source, s.listing_id, c.id as contact_id, c.name, l.showing_rules
    from showings s join contacts c on c.id = s.contact_id left join listings l on l.id = s.listing_id
    where s.status <> 'cancelled' and s.start_at > now() - interval '45 days' and s.start_at < now() + interval '90 days' order by s.start_at limit 400`);
  return rows.map((r) => ({ id: r.id as string, address: r.address as string, at: r.start_at as string, atLocal: DateTime.fromJSDate(new Date(r.start_at), { zone }).toFormat("yyyy-MM-dd'T'HH:mm"), minutes: r.minutes as number,
    status: r.status as string, source: r.source as string, contactId: r.contact_id as string, contact: r.name as string, travel: Number(r.showing_rules?.travel ?? 30) }));
}

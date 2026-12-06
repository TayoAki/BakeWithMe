// The things that run on a clock or summarize the workspace: the daily plan, recurring content, listing
// monitoring and the weekly report.
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { totals } from './stats.js';
import { completeJson } from '../lib/ai.js';
import { sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { storage } from '../lib/storage.js';
import { recordUsage } from '../lib/usage.js';
import { readListingPage, updateFacts, verifyListing, type Facts } from './listings.js';
import { cancelRun, createLaunchRun } from './runs.js';
import { isFashion, pack } from '../vertical/index.js';

// ---------- daily plan ----------
export interface PlanItem { key: string; kind: string; title: string; detail: string; link: string; priority: number; done: boolean; minutes: number; action: string }
const ACTIONS: Record<string, [string, number]> = { fix: ['Open run', 5], review: ['Review posts', 5], confirm: ['Confirm facts', 3], reply: ['Review replies', 5], follow_up: ['Open contact', 10], listing_change: ['Review change', 3], publishing: ['View post', 0], setup: ['Open settings', 3], launch: ['Open listing', 2], client: ['Open follow-ups', 10] };

/** First photo of each listing as a short-lived URL. */
export async function coverUrls(db: Db, listingIds: (string | null)[]) {
  const ids = [...new Set(listingIds.filter(Boolean))] as string[];
  if (!ids.length) return new Map<string, string>();
  const rows = await many(db, `select distinct on (listing_id) listing_id, object_key from assets where kind = 'photo' and listing_id = any($1) order by listing_id, position`, [ids]);
  return new Map(await Promise.all(rows.map(async (r) => [r.listing_id as string, await storage.signedUrl(r.object_key, 3600)] as const)));
}

/** Everything that needs the agent today, most urgent first. Derived from live records, so it is never stale. */
export async function dailyPlan(db: Db, zone: string) {
  const today = DateTime.now().setZone(zone).toISODate()!;
  const items: Omit<PlanItem, 'done' | 'minutes' | 'action'>[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  for (const r of await many(db, `select r.id, r.status, r.next_action, l.title from workflow_runs r join listings l on l.id = r.listing_id
      where r.definition in ('listing_launch','own_media') and r.status in ('needs_attention','needs_review','needs_input') order by r.updated_at`)) {
    if (r.status === 'needs_attention') items.push({ key: `run:${r.id}:fix`, kind: 'fix', title: `Fix the launch for ${r.title}`, detail: r.next_action ?? 'A step failed or a post did not publish.', link: `/runs/${r.id}`, priority: 0 });
    else if (r.status === 'needs_review') items.push({ key: `run:${r.id}:review`, kind: 'review', title: `Review the posts for ${r.title}`, detail: 'Approve once and they publish on schedule.', link: `/runs/${r.id}/review`, priority: 1 });
    else items.push({ key: `run:${r.id}:input`, kind: 'confirm', title: `Confirm the facts for ${r.title}`, detail: r.next_action ?? 'Drafting starts once the listing is confirmed.', link: `/runs/${r.id}`, priority: 2 });
  }
  // A listing that has never been launched is the most common thing waiting: confirm it, then launch it.
  for (const l of await many(db, `select l.id, l.title, l.status from listings l where l.status in ('draft','verified')
      and not exists (select 1 from workflow_runs r where r.listing_id = l.id and r.definition = 'listing_launch' and r.status <> 'cancelled') order by l.updated_at desc limit 6`)) {
    if (l.status === 'verified') items.push({ key: `listing:${l.id}:launch`, kind: 'launch', title: `Launch ${l.title}`, detail: 'It is confirmed. Launching drafts three posts and a story for your review.', link: `/listings/${l.id}`, priority: 1 });
    else items.push({ key: `listing:${l.id}:confirm`, kind: 'confirm', title: `Confirm the facts for ${l.title}`, detail: 'Check the facts and photo rights so its posts can be drafted.', link: `/listings/${l.id}`, priority: 2 });
  }
  const clients = await one(db, `select count(*)::int as n from touches where status in ('planned','draft') and due_at <= now()`);
  if (clients.n) items.push({ key: `clients:due:${today}:${clients.n}`, kind: 'client', title: `${plural(clients.n, 'client follow-up is', 'client follow-ups are')} due`, detail: 'Drafts are ready to review and send.', link: '/clients/nurture', priority: 2 });
  const inbox = await one(db, `select count(*)::int as n, count(*) filter (where priority = 0)::int as urgent, count(*) filter (where intent = 'showing')::int as showings,
      (array_agg(id order by priority, received_at))[1] as first from inbox_items where status in ('new','drafted','failed') and priority < 3`);
  if (inbox.n) items.push({ key: `inbox:open:${inbox.first}:${inbox.n}`, kind: 'reply', title: `Review ${plural(inbox.n, 'Instagram reply', 'Instagram replies')}`,
    detail: inbox.showings ? `${inbox.showings === 1 ? 'A buyer is' : `${inbox.showings} buyers are`} asking about a showing` : 'Replies are drafted and waiting for you to send.', link: `/drafts?item=${inbox.first}`, priority: inbox.urgent ? 0 : 1 });
  for (const ld of await many(db, `select ld.id, ld.name, ld.email, ld.handle, ld.status, l.title from leads ld left join listings l on l.id = ld.listing_id
      where ld.status in ('new','contacted','qualified') and ld.follow_up_at <= now()
        and not exists (select 1 from inbox_items i where i.id = ld.inbox_item_id and i.status in ('new','drafted','failed')) order by ld.follow_up_at limit 8`)) {
    const who = ld.name || ld.email || (ld.handle ? `@${ld.handle}` : 'a lead');
    items.push({ key: `lead:${ld.id}:${ld.status}`, kind: 'follow_up', title: ld.status === 'new' ? `Contact ${who}` : `Follow up with ${who}`, detail: ld.title ? `Asked about ${ld.title}.` : 'Asked to be contacted.', link: `/leads?lead=${ld.id}`, priority: ld.status === 'new' ? 0 : 2 });
  }
  for (const c of await many(db, `select c.id, c.changes, l.id as listing_id, l.title from listing_changes c join listings l on l.id = c.listing_id where c.status = 'new' order by c.detected_at`)) {
    items.push({ key: `change:${c.id}`, kind: 'listing_change', title: `${c.title} changed at the source`, detail: (c.changes as any[]).map((x) => x.label).join(', '), link: `/listings/changes?change=${c.id}`, priority: 1 });
  }
  const due = await many(db, `select d.id, d.run_id, d.due_at, l.title from deliveries d join workflow_runs r on r.id = d.run_id join listings l on l.id = r.listing_id
    where d.status = 'scheduled' and (d.due_at at time zone $1)::date = $2::date order by d.due_at`, [zone, today]);
  for (const d of due) items.push({ key: `post:${d.id}`, kind: 'publishing', title: `A post for ${d.title} publishes at ${DateTime.fromJSDate(new Date(d.due_at), { zone }).toFormat('h:mm a')}`, detail: 'Nothing to do unless you want to change it.', link: `/runs/${d.run_id}`, priority: 3 });
  const conn = await one(db, `select state from connections where state <> 'revoked' order by (state = 'active') desc limit 1`);
  if (!conn) items.push({ key: 'setup:connect', kind: 'setup', title: 'Connect Instagram', detail: 'Posts cannot publish until an account is connected.', link: '/settings#instagram', priority: 1 });
  else if (conn.state !== 'active') items.push({ key: 'setup:reconnect', kind: 'fix', title: 'Reconnect Instagram', detail: 'The connection stopped working. Scheduled posts are waiting.', link: '/settings#instagram', priority: 0 });

  const done = new Set((await many(db, 'select key from plan_done where day = $1', [today])).map((r) => r.key as string));
  const all: PlanItem[] = items.sort((a, b) => a.priority - b.priority).map((i) => ({ ...i, done: done.has(i.key), action: ACTIONS[i.kind]?.[0] ?? 'Open', minutes: ACTIONS[i.kind]?.[1] ?? 5 }));
  // The agenda is what has a clock time today: follow-ups set for a time and posts going out.
  const at = (d: string | Date) => DateTime.fromJSDate(new Date(d), { zone });
  const calls = await many(db, `select ld.id, ld.name, ld.email, ld.handle, ld.follow_up_at, ld.status, l.title from leads ld left join listings l on l.id = ld.listing_id
    where ld.status in ('new','contacted','qualified') and (ld.follow_up_at at time zone $1)::date = $2::date order by ld.follow_up_at limit 8`, [zone, today]);
  const agenda = [
    ...calls.map((c) => ({ at: c.follow_up_at as string, time: at(c.follow_up_at).toFormat('h:mm a'), title: `${c.status === 'new' ? 'Contact' : 'Follow up with'} ${c.name || c.email || (c.handle ? `@${c.handle}` : 'a lead')}`, detail: c.title ? `About ${c.title}` : 'Lead follow-up', link: `/leads?tab=leads&lead=${c.id}` })),
    ...due.map((d) => ({ at: d.due_at as string, time: at(d.due_at).toFormat('h:mm a'), title: 'Post publishes', detail: d.title as string, link: `/runs/${d.run_id}` })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const open = all.filter((i) => !i.done && i.priority < 3).length;
  return { date: today, items: all, open, agenda, zoneShort: DateTime.now().setZone(zone).toFormat('ZZZZ'), summary: open === 0 ? 'You are clear for today.' : `${plural(open, 'thing needs', 'things need')} you today.` };
}
export async function setPlanDone(db: Db, ws: string, zone: string, key: string, done: boolean) {
  const today = DateTime.now().setZone(zone).toISODate();
  if (done) await db.query('insert into plan_done(workspace_id, day, key) values ($1,$2,$3) on conflict do nothing', [ws, today, key.slice(0, 120)]);
  else await db.query('delete from plan_done where day = $1 and key = $2', [today, key]);
}

// ---------- recurring content ----------
/** The next occurrence of a weekday and hour in the workspace's zone, strictly after `from`. */
export function nextOccurrence(cadence: string, weekday: number, hour: number, zone: string, from = new Date()): Date {
  const start = DateTime.fromJSDate(from, { zone });
  let t = start.set({ weekday: weekday as 1, hour, minute: 0, second: 0, millisecond: 0 });
  while (t <= start) t = t.plus({ weeks: 1 });
  return t.toUTC().toJSDate();
}
const step = (cadence: string, at: Date, zone: string) => {
  const t = DateTime.fromJSDate(at, { zone });
  return (cadence === 'weekly' ? t.plus({ weeks: 1 }) : cadence === 'biweekly' ? t.plus({ weeks: 2 }) : t.plus({ weeks: 4 })).toUTC().toJSDate();
};

export async function saveRecurring(db: Db, ws: string, userId: string, listingId: string, input: { cadence: string; weekday: number; hour: number; active: boolean; name?: string; leadDays?: number }) {
  const l = await one(db, 'select id, title from listings where id = $1', [listingId]);
  if (!l) throw new HttpError(404, 'Listing not found.');
  const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
  const lead = input.leadDays ?? 2;
  // The first post day must leave room for the draft to be prepared.
  let next = nextOccurrence(input.cadence, input.weekday, input.hour, zone);
  while (next.getTime() - lead * 86400_000 <= Date.now()) next = step('weekly', next, zone);
  const p = await one(db, `insert into recurring_plans(workspace_id, listing_id, cadence, weekday, hour, active, next_run_at, created_by, name, lead_days) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    on conflict (workspace_id, listing_id) do update set cadence = excluded.cadence, weekday = excluded.weekday, hour = excluded.hour, active = excluded.active, next_run_at = excluded.next_run_at,
      name = excluded.name, lead_days = excluded.lead_days
    returning id, name, cadence, weekday, hour, active, lead_days as "leadDays", next_run_at as "nextRunAt", last_run_at as "lastRunAt"`,
    [ws, listingId, input.cadence, input.weekday, input.hour, input.active, next, userId, (input.name ?? '').trim().slice(0, 80) || `${l.title} spotlight`, lead]);
  await audit(db, ws, { type: 'user', id: userId }, 'recurring.saved', listingId, input);
  return p;
}
export const getRecurring = (db: Db, listingId: string) =>
  one(db, `select id, name, cadence, weekday, hour, active, lead_days as "leadDays", next_run_at as "nextRunAt", last_run_at as "lastRunAt", last_run_id as "lastRunId" from recurring_plans where listing_id = $1`, [listingId]);

/** Every series with its next post days and the day each draft will be prepared. */
export async function listSeries(db: Db) {
  const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
  const rows = await many(db, `select p.id, p.name, p.cadence, p.weekday, p.hour, p.active, p.lead_days as "leadDays", p.next_run_at as "nextRunAt", p.last_run_at as "lastRunAt", p.last_run_id as "lastRunId",
      p.listing_id as "listingId", l.title as "listingTitle" from recurring_plans p join listings l on l.id = p.listing_id order by p.active desc, p.next_run_at`);
  const covers = await coverUrls(db, rows.map((r) => r.listingId));
  const upcoming: { seriesId: string; name: string; postAt: string; draftAt: string }[] = [];
  for (const r of rows.filter((x) => x.active)) {
    let at = new Date(r.nextRunAt);
    for (let n = 0; n < 3; n++) { upcoming.push({ seriesId: r.id, name: r.name, postAt: at.toISOString(), draftAt: new Date(at.getTime() - r.leadDays * 86400_000).toISOString() }); at = step(r.cadence, at, zone); }
  }
  const conn = await one(db, `select handle from connections where state = 'active' order by created_at limit 1`);
  return { zone, handle: conn?.handle ?? null, series: rows.map((r) => ({ ...r, cover: covers.get(r.listingId) ?? null })), upcoming: upcoming.sort((a, b) => a.postAt.localeCompare(b.postAt)).slice(0, 6) };
}
export async function deleteSeries(db: Db, ws: string, userId: string, id: string) {
  const r = await db.query('delete from recurring_plans where id = $1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Series not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'recurring.deleted', id);
}

/** Cron: start a fresh set of drafts for each plan that is due. Drafts always wait for the agent's approval. */
export async function runRecurring(now = new Date()) {
  const due = await many(ownerPool, `select p.id, p.workspace_id, p.listing_id, p.cadence, p.next_run_at, p.lead_days, p.created_by, w.timezone from recurring_plans p
    join workspaces w on w.id = p.workspace_id join listings l on l.id = p.listing_id where p.active and p.next_run_at - make_interval(days => p.lead_days) <= $1 and l.status <> 'archived' and not w.kill_switch limit 50`, [now]);
  let started = 0;
  for (const p of due) {
    try {
      await withWorkspace(p.workspace_id, async (db) => {
        const r = await createLaunchRun(db, p.workspace_id, p.created_by, p.listing_id, null);
        let next = step(p.cadence, new Date(p.next_run_at), p.timezone);
        while (next.getTime() - p.lead_days * 86400_000 <= now.getTime()) next = step(p.cadence, next, p.timezone);
        await db.query('update recurring_plans set next_run_at = $2, last_run_at = $3, last_run_id = $4 where id = $1', [p.id, next, now, r.runId]);
        if (r.created) {
          started++;
          await notify(db, p.workspace_id, { kind: 'recurring_started', subjectType: 'run', subjectId: r.runId, title: `New posts are being drafted for ${r.title}`, body: 'Your recurring content plan started a new set. They will wait for your review.', link: `/runs/${r.runId}` });
        }
      });
    } catch (e) { console.warn(JSON.stringify({ level: 'warn', kind: 'recurring_failed', planId: p.id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  }
  return { started };
}

// ---------- listing monitoring ----------
const WATCHED: { key: keyof Facts; label: string; show: (v: any) => string }[] = [
  { key: 'price', label: 'Price', show: (v) => (typeof v === 'number' ? `$${v.toLocaleString('en-US')}` : String(v ?? 'none')) },
  { key: 'listingStatus', label: 'Status', show: (v) => String(v ?? 'none') },
  { key: 'beds', label: 'Bedrooms', show: (v) => String(v ?? 'none') },
  { key: 'baths', label: 'Bathrooms', show: (v) => String(v ?? 'none') },
  { key: 'sqft', label: 'Size', show: (v) => (v ? `${Number(v).toLocaleString('en-US')} sq ft` : 'none') },
];
/** Compares the facts on file with what the source page says now. A fact missing from the page is not a change. */
export function diffFacts(current: Facts, fresh: Facts) {
  const same = (a: unknown, b: unknown) => (typeof a === 'string' && typeof b === 'string' ? a.trim().toLowerCase() === b.trim().toLowerCase() : a === b);
  return WATCHED.filter((w) => fresh[w.key] !== undefined && !same(current[w.key], fresh[w.key]))
    .map((w) => ({ field: w.key, label: `${w.label}: ${w.show(current[w.key])} → ${w.show(fresh[w.key])}`, from: current[w.key] ?? null, to: fresh[w.key] }));
}

export async function checkListing(ws: string, listingId: string) {
  const l = await withWorkspace(ws, (db) => one(db, `select l.id, l.title, l.source_url, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1`, [listingId]));
  if (!l) throw new HttpError(404, 'Listing not found.');
  if (!l.source_url) throw new HttpError(422, 'This listing was entered by hand, so there is no source page to check.');
  let page: Awaited<ReturnType<typeof readListingPage>>;
  try { page = await readListingPage(l.source_url, { photos: false }); }
  catch (e) {
    await withWorkspace(ws, (db) => db.query('update listings set last_checked_at = now() where id = $1', [listingId]));
    throw new HttpError(502, `The source page could not be read: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
  }
  const changes = diffFacts(l.facts, page.facts);
  return withWorkspace(ws, async (db) => {
    await db.query('update listings set last_checked_at = now() where id = $1', [listingId]);
    await recordUsage(db, ws, { stage: 'listing_watch', kind: 'source_fetch', units: page.cost.units, costUsd: page.cost.usd });
    if (!changes.length) return { changed: false, changes: [] as typeof changes };
    const fingerprint = sha256(JSON.stringify(changes.map((c) => [c.field, c.to])));
    const row = await one(db, `insert into listing_changes(workspace_id, listing_id, changes, fingerprint) values ($1,$2,$3,$4) on conflict (listing_id, fingerprint) do nothing returning id`,
      [ws, listingId, JSON.stringify(changes), fingerprint]);
    if (row) {
      // An older, different change that was never handled is replaced by this one.
      await db.query(`update listing_changes set status = 'dismissed', resolved_at = now() where listing_id = $1 and status = 'new' and id <> $2`, [listingId, row.id]);
      await notify(db, ws, { kind: 'listing_changed', subjectType: 'listing_change', subjectId: row.id, title: `${l.title} changed at the source`, body: changes.map((c) => c.label).join('. '), link: `/listings/${listingId}` });
      await emit(db, ws, 'listing.updated', { listingId });
    }
    return { changed: true, changes };
  });
}

export const openChange = (db: Db, listingId: string) =>
  one(db, `select id, changes, detected_at as "detectedAt" from listing_changes where listing_id = $1 and status = 'new' order by detected_at desc limit 1`, [listingId]);

/** Applies or dismisses a detected change. Applying makes a new revision, which the agent confirms as usual. */
export async function resolveChange(db: Db, ws: string, userId: string, changeId: string, action: 'apply' | 'dismiss') {
  const c = await one(db, `select c.*, r.version from listing_changes c join listings l on l.id = c.listing_id join listing_revisions r on r.id = l.current_revision_id where c.id = $1 and c.status = 'new' for update of c`, [changeId]);
  if (!c) throw new HttpError(409, 'This change was already handled.');
  if (action === 'apply') await updateFacts(db, ws, userId, c.listing_id, Object.fromEntries((c.changes as any[]).map((x) => [x.field, x.to])), c.version);
  await db.query(`update listing_changes set status = $2, resolved_at = now() where id = $1`, [changeId, action === 'apply' ? 'applied' : 'dismissed']);
  await clearNotifications(db, changeId, ['listing_changed']);
  await audit(db, ws, { type: 'user', id: userId }, `listing_change.${action === 'apply' ? 'applied' : 'dismissed'}`, c.listing_id);
  await emit(db, ws, 'listing.updated', { listingId: c.listing_id });
}

const shown = (v: unknown) => (typeof v === 'number' ? [`$${v.toLocaleString('en-US')}`, String(v)] : [String(v ?? '')]).filter((x) => x.length > 2);
/** Drafts and scheduled posts that still show a value this change replaces. */
async function affectedPosts(db: Db, listingId: string, changes: { field: string; from: unknown }[]) {
  const needles = changes.flatMap((c) => shown(c.from));
  if (!needles.length) return [];
  const posts = await many(db, `select p.id, p.slot, p.kind, p.caption, p.doc, c.run_id, (select a.object_key from assets a where a.id = p.asset_ids[1]) as image_key,
      (select d.due_at from deliveries d where d.post_version_id = p.id and d.status = 'scheduled' limit 1) as due_at
    from post_versions p join campaigns c on c.id = p.campaign_id join workflow_runs r on r.id = c.run_id
    where c.listing_id = $1 and p.is_current and r.status in ('needs_review','scheduled','needs_attention','running')
      and not exists (select 1 from deliveries d where d.post_version_id = p.id and d.status in ('confirmed','publishing','unknown')) order by c.created_at desc, p.slot`, [listingId]);
  const out = [];
  for (const p of posts) {
    const inCaption = needles.some((n) => String(p.caption).includes(n)), inImage = needles.some((n) => JSON.stringify(p.doc).includes(n));
    if (!inCaption && !inImage) continue;
    out.push({ id: p.id, runId: p.run_id, slot: p.slot, kind: p.kind, scheduledAt: p.due_at, where: inCaption && inImage ? 'image and caption' : inImage ? 'image' : 'caption', image: p.image_key ? await storage.signedUrl(p.image_key, 3600) : null });
  }
  return out;
}

export async function listChanges(db: Db) {
  const rows = await many(db, `select c.id, c.changes, c.status, c.detected_at as "detectedAt", c.resolved_at as "resolvedAt", l.id as "listingId", l.title, r.facts, l.source_url as "sourceUrl"
    from listing_changes c join listings l on l.id = c.listing_id join listing_revisions r on r.id = l.current_revision_id order by c.detected_at desc limit 40`);
  const watched = await many(db, `select l.id, l.title, l.monitor, l.last_checked_at as "lastCheckedAt" from listings l where l.source_url is not null and l.status <> 'archived' order by l.updated_at desc limit 30`);
  const covers = await coverUrls(db, [...rows.map((r) => r.listingId), ...watched.map((w) => w.id)]);
  const view = (r: any) => ({ id: r.id, status: r.status, changes: r.changes, detectedAt: r.detectedAt, resolvedAt: r.resolvedAt, source: r.sourceUrl ? new URL(r.sourceUrl).hostname.replace(/^www\./, '') : null,
    listing: { id: r.listingId, title: r.title, place: [r.facts?.city, r.facts?.state].filter(Boolean).join(', '), cover: covers.get(r.listingId) ?? null } });
  const review = [];
  for (const r of rows.filter((x) => x.status === 'new')) review.push({ ...view(r), affected: await affectedPosts(db, r.listingId, r.changes) });
  const open = new Map(review.map((r) => [r.listing.id, r]));
  const LABEL: Record<string, string> = { price: 'Price changed', listingStatus: 'Status changed', beds: 'Details changed', baths: 'Details changed', sqft: 'Details changed' };
  const conn = await one(db, `select handle from connections where state = 'active' order by created_at limit 1`);
  const last = watched.map((w) => w.lastCheckedAt).filter(Boolean).sort().pop() ?? null;
  return { handle: conn?.handle ?? null, lastCheckedAt: last, review, history: rows.filter((x) => x.status !== 'new').map(view),
    watching: watched.map((w) => ({ ...w, cover: covers.get(w.id) ?? null, changeId: open.get(w.id)?.id ?? null, state: !w.monitor ? 'Not watched' : open.has(w.id) ? LABEL[(open.get(w.id)!.changes as any[])[0]?.field] ?? 'Changed' : 'Up to date' })) };
}

/** Accepts a change and starts fresh drafts with the new facts. Posts already published are never touched. */
export async function redraftForChange(ws: string, userId: string, changeId: string) {
  return withWorkspace(ws, async (db) => {
    const c = await one(db, `select c.listing_id, r.rights_confirmed, l.status from listing_changes c join listings l on l.id = c.listing_id join listing_revisions r on r.id = l.current_revision_id where c.id = $1 and c.status = 'new'`, [changeId]);
    if (!c) throw new HttpError(409, 'This change was already handled.');
    const wasConfirmed = c.status === 'verified';
    await resolveChange(db, ws, userId, changeId, 'apply');
    // The agent accepting the change is the confirmation of the new facts; photo rights carry over as they were.
    if (!wasConfirmed) return { runId: null as string | null, needsConfirm: true, listingId: c.listing_id as string };
    await verifyListing(db, ws, userId, c.listing_id, c.rights_confirmed);
    const active = await many(db, `select r.id, (select count(*)::int from deliveries d where d.run_id = r.id and d.status in ('confirmed','publishing','unknown')) as live
      from workflow_runs r where r.listing_id = $1 and r.definition = 'listing_launch' and r.status in ('needs_input','running','needs_review','scheduled','needs_attention')`, [c.listing_id]);
    for (const r of active.filter((x) => x.live === 0)) await cancelRun(db, ws, userId, r.id);
    const run = await createLaunchRun(db, ws, userId, c.listing_id, null);
    return { runId: run.runId as string | null, needsConfirm: false, listingId: c.listing_id as string };
  });
}

/** Checks every watched listing now. */
export async function checkAllListings(ws: string) {
  const rows = await withWorkspace(ws, (db) => many(db, `select id from listings where source_url is not null and monitor and status <> 'archived' order by last_checked_at nulls first limit 8`));
  let changed = 0, failed = 0;
  for (const r of rows) { try { if ((await checkListing(ws, r.id)).changed) changed++; } catch { failed++; } }
  return { checked: rows.length, changed, failed };
}

/** Cron: a few listings per tick, each at most once a day, only those imported from a link and still being marketed. */
export async function watchListings(now = new Date(), limit = 4) {
  const rows = await many(ownerPool, `select l.id, l.workspace_id from listings l join workspaces w on w.id = l.workspace_id
    where l.monitor and l.source_url is not null and l.status <> 'archived' and not w.kill_switch
      and (l.last_checked_at is null or l.last_checked_at < $1::timestamptz - interval '24 hours') and l.created_at < $1::timestamptz - interval '6 hours'
    order by l.last_checked_at nulls first limit $2`, [now, limit]);
  for (const r of rows) { try { await checkListing(r.workspace_id, r.id); } catch { /* recorded as checked; tried again tomorrow */ } }
  return { checked: rows.length };
}

// ---------- weekly report ----------
export async function buildReportData(db: Db, weekStart: string, zone: string) {
  const range = `(($COL at time zone $2)::date >= $1::date and ($COL at time zone $2)::date < $1::date + 7)`;
  const within = (col: string) => range.replaceAll('$COL', col);
  const n = async (sql: string) => ((await one(db, sql, [weekStart, zone]))?.n as number) ?? 0;
  const published = await n(`select count(*)::int as n from deliveries where status = 'confirmed' and ${within('confirmed_at')}`);
  const posts = await many(db, `select l.title, d.permalink, d.confirmed_at as "publishedAt" from deliveries d join workflow_runs r on r.id = d.run_id join listings l on l.id = r.listing_id
    where d.status = 'confirmed' and ${within('d.confirmed_at')} order by d.confirmed_at limit 20`, [weekStart, zone]);
  const received = await n(`select count(*)::int as n from inbox_items where intent <> 'spam' and ${within('received_at')}`);
  const replied = await n(`select count(*)::int as n from inbox_items where status = 'replied' and ${within('received_at')}`);
  const reply = await one(db, `select percentile_cont(0.5) within group (order by extract(epoch from (replied_at - received_at)) / 60)::float as median from inbox_items where status = 'replied' and ${within('received_at')}`, [weekStart, zone]);
  const leadRows = await many(db, `select source, count(*)::int as n from leads where ${within('created_at')} group by source order by n desc`, [weekStart, zone]);
  const won = await n(`select count(*)::int as n from leads where status = 'won' and ${within('updated_at')}`);
  const nextWeek = await n(`select count(*)::int as n from deliveries where status = 'scheduled' and (due_at at time zone $2)::date >= $1::date + 7`);
  const pages = await many(db, `select p.title, p.kind, p.views, (select count(*)::int from leads ld where ld.page_id = p.id and ${within('ld.created_at')}) as leads from pages p where p.published order by leads desc, p.views desc limit 6`, [weekStart, zone]);
  const changes = await n(`select count(*)::int as n from listing_changes where ${within('detected_at')}`);
  const cost = await one(db, `select coalesce(sum(cost_usd), 0)::float as usd from usage_entries where ${within('created_at')}`, [weekStart, zone]);
  const showings = await n(`select count(*)::int as n from inbox_items where intent = 'showing' and ${within('received_at')}`);
  const content = await many(db, `select l.title, pv.kind, pv.slot, d.permalink, d.stats, d.confirmed_at as "publishedAt", (select a.object_key from assets a where a.id = pv.asset_ids[1]) as "imageKey",
      (select count(*)::int from inbox_items i where i.kind = 'comment' and i.external_ref = d.provider_media_id and i.intent <> 'spam') as conversations
    from deliveries d join post_versions pv on pv.id = d.post_version_id join workflow_runs r on r.id = d.run_id join listings l on l.id = r.listing_id
    where d.status = 'confirmed' and ${within('d.confirmed_at')} order by coalesce((d.stats->>'interactions')::int, 0) desc, conversations desc, d.confirmed_at desc limit 5`, [weekStart, zone]);
  // What Instagram reported for the posts published this week, as of when the report is written.
  const engagement = totals(await many(db, `select d.stats from deliveries d where d.status = 'confirmed' and ${within('d.confirmed_at')}`, [weekStart, zone]));
  const byListing = await many(db, `select l.title, count(*)::int as n from inbox_items i join listings l on l.id = i.listing_id where i.intent <> 'spam' and ${within('i.received_at')} group by l.title order by n desc limit 3`, [weekStart, zone]);
  const series = await one(db, `select name, next_run_at as at from recurring_plans where active order by next_run_at limit 1`);
  const openLeads = ((await one(db, `select count(*)::int as n from leads where status in ('new','contacted','qualified')`))?.n as number) ?? 0;
  return {
    weekStart, posts: { published, list: posts, scheduledAhead: nextWeek },
    inbox: { received, replied, medianReplyMinutes: reply?.median === null || reply?.median === undefined ? null : Math.round(reply.median) },
    leads: { total: leadRows.reduce((s, r) => s + r.n, 0), bySource: leadRows, won, open: openLeads },
    showings, content, engagement, conversationsByListing: byListing, nextSeries: series ? { name: series.name as string, at: series.at as string } : null,
    pages, listingChanges: changes, costUsd: Math.round((cost?.usd ?? 0) * 100) / 100,
  };
}
type ReportData = Awaited<ReturnType<typeof buildReportData>>;
export function plainSummary(d: ReportData): string {
  const s = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`;
  const parts = [`${s(d.posts.published, 'post', 'posts')} published`, `${s(d.inbox.received, 'message', 'messages')} received and ${d.inbox.replied} answered`, `${s(d.leads.total, 'new lead', 'new leads')}`];
  const next = d.leads.open ? `${s(d.leads.open, 'lead is', 'leads are')} still open.` : d.posts.scheduledAhead ? `${s(d.posts.scheduledAhead, 'post is', 'posts are')} scheduled ahead.` : 'Nothing is scheduled ahead yet: launch a listing or set up recurring content.';
  const e = d.engagement;
  const seen = e?.measured ? (e.partial && !e.reach ? ` Your posts earned ${s(e.likes, 'like', 'likes')} and ${s(e.comments, 'comment', 'comments')}.` : ` Your posts reached ${e.reach.toLocaleString('en-US')} accounts and earned ${s(e.interactions, 'interaction', 'interactions')}.`) : '';
  return `This week: ${parts.join(', ')}.${seen} ${next}`;
}

export async function generateReport(ws: string, weekStart?: string) {
  const { data, zone } = await withWorkspace(ws, async (db) => {
    const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
    const start = weekStart ?? DateTime.now().setZone(zone).startOf('week').toISODate()!;
    const prev = await buildReportData(db, DateTime.fromISO(start).minus({ weeks: 1 }).toISODate()!, zone);
    const data = await buildReportData(db, start, zone);
    return { data: { ...data, prior: { published: prev.posts.published, received: prev.inbox.received, leads: prev.leads.total, showings: prev.showings } }, zone };
  });
  let summary = plainSummary(data);
  const active = data.posts.published + data.inbox.received + data.leads.total > 0;
  const r = active ? await completeJson({
    tier: 'fast',
    system: 'You write a three-sentence weekly summary for ' + pack().persona + ' about their Instagram marketing. Plain, specific, encouraging without hype. Use only the numbers given; never invent figures or causes. Leave out anything that is zero unless it is the point. End with the single most useful next step.',
    task: 'Reply with {"summary":"..."}.', data, schema: z.object({ summary: z.string().min(20).max(700) }), maxTokens: 300,
  }) : null;
  if (r) summary = r.data.summary.trim();
  return withWorkspace(ws, async (db) => {
    if (r) await recordUsage(db, ws, { stage: 'weekly_report', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd });
    const row = await one(db, `insert into reports(workspace_id, week_start, data, summary) values ($1,$2,$3,$4)
      on conflict (workspace_id, week_start) do update set data = excluded.data, summary = excluded.summary, created_at = now() returning id, to_char(week_start, 'YYYY-MM-DD') as "weekStart", data, summary, created_at as "createdAt"`,
      [ws, data.weekStart, JSON.stringify(data), summary]);
    await emit(db, ws, 'report.updated', { reportId: row.id });
    return { ...row, zone };
  });
}

/** Cron (hourly): on Monday morning in each workspace's own time, write the report for the week that just ended. */
export async function weeklyReports(now = new Date()) {
  const spaces = await many(ownerPool, 'select id, timezone from workspaces where not kill_switch');
  for (const w of spaces) {
    const local = DateTime.fromJSDate(now, { zone: w.timezone });
    if (local.weekday !== 1 || local.hour !== 7) continue;
    const last = local.startOf('week').minus({ weeks: 1 }).toISODate()!;
    if (await one(ownerPool, 'select 1 from reports where workspace_id = $1 and week_start = $2', [w.id, last])) continue;
    try {
      const rep = await generateReport(w.id, last);
      await withWorkspace(w.id, (db) => notify(db, w.id, { kind: 'weekly_report', subjectType: 'report', subjectId: rep.id, title: 'Your weekly report is ready', body: rep.summary.slice(0, 160), link: `/reports?week=${last}` }));
    } catch (e) { console.warn(JSON.stringify({ level: 'warn', kind: 'report_failed', workspaceId: w.id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  }
}

/** Saved reports, with fresh short-lived image links for the posts they mention. */
export async function listReports(db: Db) {
  const rows = await many(db, `select id, to_char(week_start, 'YYYY-MM-DD') as "weekStart", data, summary, created_at as "createdAt" from reports order by week_start desc limit 26`);
  for (const r of rows) for (const c of r.data.content ?? []) { c.image = c.imageKey && c.kind !== 'reel' ? await storage.signedUrl(c.imageKey, 3600).catch(() => null) : null; delete c.imageKey; }
  const conn = await one(db, `select handle from connections where state = 'active' order by created_at limit 1`);
  return { handle: conn?.handle ?? null, reports: rows };
}

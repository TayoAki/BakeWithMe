// The things that run on a clock or summarize the workspace: the daily plan, recurring content, listing
// monitoring and the weekly report.
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { recordUsage } from '../lib/usage.js';
import { readListingPage, updateFacts, type Facts } from './listings.js';
import { createLaunchRun } from './runs.js';

// ---------- daily plan ----------
export interface PlanItem { key: string; kind: string; title: string; detail: string; link: string; priority: number; done: boolean }

/** Everything that needs the agent today, most urgent first. Derived from live records, so it is never stale. */
export async function dailyPlan(db: Db, zone: string) {
  const today = DateTime.now().setZone(zone).toISODate()!;
  const items: Omit<PlanItem, 'done'>[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  for (const r of await many(db, `select r.id, r.status, r.next_action, l.title from workflow_runs r join listings l on l.id = r.listing_id
      where r.definition = 'listing_launch' and r.status in ('needs_attention','needs_review','needs_input') order by r.updated_at`)) {
    if (r.status === 'needs_attention') items.push({ key: `run:${r.id}:fix`, kind: 'fix', title: `Fix the launch for ${r.title}`, detail: r.next_action ?? 'A step failed or a post did not publish.', link: `/runs/${r.id}`, priority: 0 });
    else if (r.status === 'needs_review') items.push({ key: `run:${r.id}:review`, kind: 'review', title: `Review the posts for ${r.title}`, detail: 'Approve once and they publish on schedule.', link: `/runs/${r.id}/review`, priority: 1 });
    else items.push({ key: `run:${r.id}:input`, kind: 'confirm', title: `Confirm the facts for ${r.title}`, detail: r.next_action ?? 'Drafting starts once the listing is confirmed.', link: `/runs/${r.id}`, priority: 2 });
  }
  const urgent = await many(db, `select id, from_handle, intent, body from inbox_items where status in ('new','drafted','failed') and priority = 0 order by received_at limit 5`);
  for (const i of urgent) items.push({ key: `inbox:${i.id}`, kind: 'reply', title: `Reply to @${i.from_handle || 'a buyer'}`, detail: i.body.slice(0, 110), link: `/inbox?item=${i.id}`, priority: 0 });
  const inbox = await one(db, `select count(*)::int as n from inbox_items where status in ('new','drafted','failed') and priority in (1,2)`);
  if (inbox.n) items.push({ key: `inbox:open:${inbox.n}`, kind: 'reply', title: `Answer ${plural(inbox.n, 'message', 'messages')} in the inbox`, detail: 'Replies are drafted and waiting for you to send.', link: '/inbox', priority: 1 });
  for (const ld of await many(db, `select ld.id, ld.name, ld.email, ld.handle, ld.status, l.title from leads ld left join listings l on l.id = ld.listing_id
      where ld.status in ('new','contacted','qualified') and ld.follow_up_at <= now() order by ld.follow_up_at limit 8`)) {
    const who = ld.name || ld.email || (ld.handle ? `@${ld.handle}` : 'a lead');
    items.push({ key: `lead:${ld.id}:${ld.status}`, kind: 'follow_up', title: ld.status === 'new' ? `Contact ${who}` : `Follow up with ${who}`, detail: ld.title ? `Asked about ${ld.title}.` : 'Asked to be contacted.', link: `/leads?lead=${ld.id}`, priority: ld.status === 'new' ? 0 : 2 });
  }
  for (const c of await many(db, `select c.id, c.changes, l.id as listing_id, l.title from listing_changes c join listings l on l.id = c.listing_id where c.status = 'new' order by c.detected_at`)) {
    items.push({ key: `change:${c.id}`, kind: 'listing_change', title: `${c.title} changed at the source`, detail: (c.changes as any[]).map((x) => x.label).join(', '), link: `/listings/${c.listing_id}`, priority: 1 });
  }
  const due = await many(db, `select d.id, d.run_id, d.due_at, l.title from deliveries d join workflow_runs r on r.id = d.run_id join listings l on l.id = r.listing_id
    where d.status = 'scheduled' and (d.due_at at time zone $1)::date = $2::date order by d.due_at`, [zone, today]);
  for (const d of due) items.push({ key: `post:${d.id}`, kind: 'publishing', title: `A post for ${d.title} publishes at ${DateTime.fromJSDate(new Date(d.due_at), { zone }).toFormat('h:mm a')}`, detail: 'Nothing to do unless you want to change it.', link: `/runs/${d.run_id}`, priority: 3 });
  const conn = await one(db, `select state from connections where state <> 'revoked' order by (state = 'active') desc limit 1`);
  if (!conn) items.push({ key: 'setup:connect', kind: 'setup', title: 'Connect Instagram', detail: 'Posts cannot publish until an account is connected.', link: '/settings#instagram', priority: 1 });
  else if (conn.state !== 'active') items.push({ key: 'setup:reconnect', kind: 'fix', title: 'Reconnect Instagram', detail: 'The connection stopped working. Scheduled posts are waiting.', link: '/settings#instagram', priority: 0 });

  const done = new Set((await many(db, 'select key from plan_done where day = $1', [today])).map((r) => r.key as string));
  const all: PlanItem[] = items.sort((a, b) => a.priority - b.priority).map((i) => ({ ...i, done: done.has(i.key) }));
  const open = all.filter((i) => !i.done && i.priority < 3).length;
  return { date: today, items: all, open, summary: open === 0 ? 'You are clear for today.' : `${plural(open, 'thing needs', 'things need')} you today.` };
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

export async function saveRecurring(db: Db, ws: string, userId: string, listingId: string, input: { cadence: string; weekday: number; hour: number; active: boolean }) {
  const l = await one(db, 'select id from listings where id = $1', [listingId]);
  if (!l) throw new HttpError(404, 'Listing not found.');
  const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
  const next = nextOccurrence(input.cadence, input.weekday, input.hour, zone);
  const p = await one(db, `insert into recurring_plans(workspace_id, listing_id, cadence, weekday, hour, active, next_run_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (workspace_id, listing_id) do update set cadence = excluded.cadence, weekday = excluded.weekday, hour = excluded.hour, active = excluded.active, next_run_at = excluded.next_run_at
    returning id, cadence, weekday, hour, active, next_run_at as "nextRunAt", last_run_at as "lastRunAt"`, [ws, listingId, input.cadence, input.weekday, input.hour, input.active, next, userId]);
  await audit(db, ws, { type: 'user', id: userId }, 'recurring.saved', listingId, input);
  return p;
}
export const getRecurring = (db: Db, listingId: string) =>
  one(db, `select id, cadence, weekday, hour, active, next_run_at as "nextRunAt", last_run_at as "lastRunAt", last_run_id as "lastRunId" from recurring_plans where listing_id = $1`, [listingId]);

/** Cron: start a fresh set of drafts for each plan that is due. Drafts always wait for the agent's approval. */
export async function runRecurring(now = new Date()) {
  const due = await many(ownerPool, `select p.id, p.workspace_id, p.listing_id, p.cadence, p.next_run_at, p.created_by, w.timezone from recurring_plans p
    join workspaces w on w.id = p.workspace_id join listings l on l.id = p.listing_id where p.active and p.next_run_at <= $1 and l.status <> 'archived' and not w.kill_switch limit 50`, [now]);
  let started = 0;
  for (const p of due) {
    try {
      await withWorkspace(p.workspace_id, async (db) => {
        const r = await createLaunchRun(db, p.workspace_id, p.created_by, p.listing_id, null);
        let next = step(p.cadence, new Date(p.next_run_at), p.timezone);
        while (next <= now) next = step(p.cadence, next, p.timezone);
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
  const openLeads = ((await one(db, `select count(*)::int as n from leads where status in ('new','contacted','qualified')`))?.n as number) ?? 0;
  return {
    weekStart, posts: { published, list: posts, scheduledAhead: nextWeek },
    inbox: { received, replied, medianReplyMinutes: reply?.median === null || reply?.median === undefined ? null : Math.round(reply.median) },
    leads: { total: leadRows.reduce((s, r) => s + r.n, 0), bySource: leadRows, won, open: openLeads },
    pages, listingChanges: changes, costUsd: Math.round((cost?.usd ?? 0) * 100) / 100,
  };
}
type ReportData = Awaited<ReturnType<typeof buildReportData>>;
export function plainSummary(d: ReportData): string {
  const s = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`;
  const parts = [`${s(d.posts.published, 'post', 'posts')} published`, `${s(d.inbox.received, 'message', 'messages')} received and ${d.inbox.replied} answered`, `${s(d.leads.total, 'new lead', 'new leads')}`];
  const next = d.leads.open ? `${s(d.leads.open, 'lead is', 'leads are')} still open.` : d.posts.scheduledAhead ? `${s(d.posts.scheduledAhead, 'post is', 'posts are')} scheduled ahead.` : 'Nothing is scheduled ahead yet: launch a listing or set up recurring content.';
  return `This week: ${parts.join(', ')}. ${next}`;
}

export async function generateReport(ws: string, weekStart?: string) {
  const { data, zone } = await withWorkspace(ws, async (db) => {
    const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
    const start = weekStart ?? DateTime.now().setZone(zone).startOf('week').toISODate()!;
    return { data: await buildReportData(db, start, zone), zone };
  });
  let summary = plainSummary(data);
  const active = data.posts.published + data.inbox.received + data.leads.total > 0;
  const r = active ? await completeJson({
    tier: 'fast',
    system: 'You write a three-sentence weekly summary for a solo real estate agent about their Instagram marketing. Plain, specific, encouraging without hype. Use only the numbers given; never invent figures or causes. Leave out anything that is zero unless it is the point. End with the single most useful next step.',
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

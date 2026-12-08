import { DateTime } from 'luxon';
import { audit, emit, enqueue, many, one, withWorkspace, type Db } from '../db.js';
import { alert } from '../lib/alerts.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { proposeSlots, toLocal } from '../lib/time.js';
import { campaignView, draftPosts, renderCampaign } from './campaign.js';
import { approveBatch, releaseHeld } from './delivery.js';

const ACTIVE = ['needs_input', 'running', 'needs_review', 'scheduled', 'needs_attention'];

async function setRun(db: Db, ws: string, runId: string, status: string, stage: string, nextAction: string | null) {
  const r = await one(db, `update workflow_runs set status = $2, stage = $3, next_action = $4, updated_at = now()
    where id = $1 and (status, stage, coalesce(next_action,'')) is distinct from ($2, $3, coalesce($4,'')) returning thread_id`, [runId, status, stage, nextAction]);
  if (r) await emit(db, ws, 'run.updated', { runId, status, stage, nextAction }, { runId, threadId: r.thread_id });
}

/** "Launch Oak Street" creates one run. Asking again while it is active returns the same run. */
export async function createLaunchRun(db: Db, ws: string, userId: string, listingId: string, threadId: string | null) {
  const l = await one(db, 'select id, title, status from listings where id = $1 for update', [listingId]);
  if (!l) throw new HttpError(404, 'Listing not found.');
  const active = await one(db, `select id from workflow_runs where listing_id = $1 and definition = 'listing_launch' and status = any($2)`, [listingId, ACTIVE]);
  if (active) return { runId: active.id as string, created: false, title: l.title as string };
  const n = await one(db, `select count(*)::int as n from workflow_runs where listing_id = $1 and definition = 'listing_launch'`, [listingId]);
  const verified = l.status === 'verified';
  const run = await one(db, `insert into workflow_runs(workspace_id, definition, trigger_key, listing_id, thread_id, status, stage, next_action, created_by)
    values ($1,'listing_launch',$2,$3,$4,$5,$6,$7,$8) returning id`,
    [ws, `launch:${listingId}:${n.n + 1}`, listingId, threadId, verified ? 'running' : 'needs_input', verified ? 'drafting' : 'verify_listing',
      verified ? null : 'Confirm the listing facts and photo rights', userId]);
  await audit(db, ws, { type: 'user', id: userId }, 'run.created', run.id, { listingId });
  await emit(db, ws, 'run.updated', { runId: run.id, status: verified ? 'running' : 'needs_input' }, { runId: run.id, threadId });
  if (verified) await enqueue(db, 'run_step', { workspaceId: ws, runId: run.id }, { jobKey: `run:${run.id}` });
  else await notify(db, ws, { kind: 'verify_listing', subjectType: 'run', subjectId: run.id, title: `Confirm the facts for ${l.title}`, body: 'Shebly starts drafting as soon as the listing is confirmed.', link: `/listings/${listingId}` });
  return { runId: run.id as string, created: true, title: l.title as string };
}

async function step<T>(ws: string, runId: string, name: string, fn: () => Promise<T>): Promise<boolean> {
  const state = await withWorkspace(ws, async (db) => {
    const s = await one(db, `insert into step_runs(workspace_id, run_id, step) values ($1,$2,$3)
      on conflict (run_id, step) do update set attempt = step_runs.attempt + (step_runs.status <> 'done')::int,
        status = case when step_runs.status = 'done' then 'done' else 'running' end returning status, attempt`, [ws, runId, name]);
    if (s.status !== 'done') await emit(db, ws, 'step.updated', { runId, step: name, status: 'running' }, { runId });
    return s;
  });
  if (state.status === 'done') return true;
  try {
    const result = await fn();
    await withWorkspace(ws, async (db) => {
      await db.query(`update step_runs set status = 'done', result = $3, error = null, finished_at = now() where run_id = $1 and step = $2`, [runId, name, JSON.stringify(result ?? null)]);
      await emit(db, ws, 'step.updated', { runId, step: name, status: 'done' }, { runId });
    });
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await withWorkspace(ws, async (db) => {
      await db.query(`update step_runs set status = 'failed', error = $3, finished_at = now() where run_id = $1 and step = $2`, [runId, name, message]);
      await setRun(db, ws, runId, 'needs_attention', name, 'A step failed. Retry it from this run.');
      await notify(db, ws, { kind: 'run_failed', subjectType: 'run', subjectId: runId, periodKey: `${name}:${state.attempt}`, title: 'A run needs your attention', body: `The ${name.replace('_', ' ')} step failed.`, link: `/runs/${runId}` });
    });
    await alert('step_failed', { workspaceId: ws, runId, step: name, error: message });
    return false;
  }
}

/** Job: move a launch run forward. Each step's result is saved before the next begins, so a restart resumes. */
export async function advanceRun(ws: string, runId: string) {
  const run = await withWorkspace(ws, (db) => one(db, `select r.*, l.status as listing_status, l.title from workflow_runs r join listings l on l.id = r.listing_id where r.id = $1`, [runId]));
  if (!run || run.paused || !['running', 'needs_attention'].includes(run.status)) return;
  if (run.listing_status !== 'verified') {
    await withWorkspace(ws, (db) => setRun(db, ws, runId, 'needs_input', 'verify_listing', 'Confirm the listing facts and photo rights'));
    return;
  }
  await withWorkspace(ws, (db) => setRun(db, ws, runId, 'running', 'drafting', null));
  if (!(await step(ws, runId, 'draft_posts', () => draftPosts(ws, runId)))) return;
  await withWorkspace(ws, (db) => setRun(db, ws, runId, 'running', 'rendering', null));
  if (!(await step(ws, runId, 'render_posts', () => renderCampaign(ws, runId)))) return;
  await withWorkspace(ws, async (db) => {
    const first = await one(db, `select 1 from step_runs where run_id = $1 and step = 'ready_for_review'`, [runId]);
    await refreshRunStatus(db, ws, runId);
    if (first) return;
    await db.query(`insert into step_runs(workspace_id, run_id, step, status, finished_at) values ($1,$2,'ready_for_review','done',now())`, [ws, runId]);
    // Auto mode: the owner has approved in advance, so the posts are scheduled now unless something needs a person.
    const auto = await autoSchedule(db, ws, runId, run.title);
    if (auto.done) {
      if (run.thread_id) {
        const m = await one(db, `insert into messages(workspace_id, thread_id, role, content, card) values ($1,$2,'assistant',$3,$4) returning id`,
          [ws, run.thread_id, `Auto mode is on, so the posts and story for ${run.title} are drafted and scheduled. Open the launch to change a time or cancel.`, { type: 'run', runId }]);
        await emit(db, ws, 'message.created', { messageId: m.id }, { threadId: run.thread_id, runId });
      }
      return;
    }
    if (auto.held) await notify(db, ws, { kind: 'auto_held', subjectType: 'run', subjectId: runId, title: `Auto mode left ${run.title} for you`, body: auto.held, link: `/runs/${runId}/review` });
    await notify(db, ws, { kind: 'review_needed', subjectType: 'run', subjectId: runId, title: `Posts for ${run.title} are ready to review`, body: 'Approve them together to schedule.', link: `/runs/${runId}/review` });
    if (run.thread_id) {
      const m = await one(db, `insert into messages(workspace_id, thread_id, role, content, card) values ($1,$2,'assistant',$3,$4) returning id`,
        [ws, run.thread_id, `The posts and story for ${run.title} are drafted. Review them and pick the times.`, { type: 'run', runId, action: 'review' }]);
      await emit(db, ws, 'message.created', { messageId: m.id }, { threadId: run.thread_id, runId });
    }
  });
}

/**
 * Schedules a freshly drafted run without waiting for review, when the workspace has auto mode on. It only acts when
 * nothing looks wrong: every image rendered, no caption warning, one Instagram account that can publish. Otherwise it
 * says why and the run waits for a person as usual. The approval is recorded in the name of whoever turned auto mode on.
 */
export async function autoSchedule(db: Db, ws: string, runId: string, title: string): Promise<{ done: boolean; held?: string }> {
  const policy = await one(db, `select mode, paused, auto, auto_by from workflow_policies where workflow = 'listing_launch'`);
  if (!policy?.auto) return { done: false };
  if (policy.mode !== 'approve' || policy.paused) return { done: false, held: 'Publishing is paused or turned off, so nothing was scheduled.' };
  const by = policy.auto_by && (await one(db, `select user_id from members where user_id = $1 and role = 'owner'`, [policy.auto_by]))?.user_id;
  if (!by) return { done: false, held: 'The person who turned auto mode on is no longer an owner here. Turn it on again in Settings.' };
  const w = await one(db, 'select timezone, kill_switch from workspaces limit 1');
  if (w.kill_switch) return { done: false, held: 'Publishing is paused for this workspace, so nothing was scheduled.' };
  const conns = await many(db, `select id, handle from connections where state = 'active' and can_publish order by created_at`);
  if (conns.length !== 1) return { done: false, held: conns.length ? 'More than one Instagram account is connected, so you need to choose which one posts.' : 'No Instagram account that can publish is connected.' };
  const camp = await one(db, 'select id from campaigns where run_id = $1', [runId]);
  const posts = camp ? await many(db, `select id, slot, version, kind, asset_ids, warnings from post_versions where campaign_id = $1 and is_current order by slot`, [camp.id]) : [];
  // Posts that already have a time, or are already out, are left exactly as they are.
  const settled = (await many(db, `select distinct p.slot from deliveries d join post_versions p on p.id = d.post_version_id where d.run_id = $1 and d.status in ('scheduled','publishing','unknown','confirmed') and p.is_current`, [runId])).map((r) => r.slot as number);
  for (let i = posts.length - 1; i >= 0; i--) if (settled.includes(posts[i].slot)) posts.splice(i, 1);
  if (!posts.length) return { done: false };
  if (posts.some((p) => p.kind !== 'reel' && !p.asset_ids.length)) return { done: false, held: 'An image did not finish rendering.' };
  const warned = posts.find((p) => p.warnings.length);
  if (warned) return { done: false, held: `A caption needs a look: ${warned.warnings[0]}` };
  const slots = proposeSlots(w.timezone);
  try {
    const out = await approveBatch(db, ws, by, camp.id, { connectionId: conns[0].id, zone: w.timezone, items: posts.map((p) => ({ postVersionId: p.id, version: p.version, scheduledLocal: slots[p.slot - 1] })) });
    const first = out.map((o) => o.dueAt).sort((a, b) => a.getTime() - b.getTime())[0];
    await audit(db, ws, { type: 'system', id: 'auto_mode' }, 'campaign.auto_approved', camp.id, { onBehalfOf: by, posts: out.length });
    await notify(db, ws, { kind: 'auto_scheduled', subjectType: 'run', subjectId: runId, title: `Shebly scheduled ${out.length} posts for ${title}`, body: `Auto mode is on. The first goes out ${DateTime.fromJSDate(first, { zone: w.timezone }).toFormat("cccc, LLLL d 'at' h:mm a")}. Open it to change or cancel.`, link: `/runs/${runId}` });
    return { done: true };
  } catch (e) {
    return { done: false, held: e instanceof HttpError ? e.message : 'The posts could not be scheduled automatically.' };
  }
}

/** Derives the run's status from its posts and deliveries. Called after every change to either. */
export async function refreshRunStatus(db: Db, ws: string, runId: string) {
  const run = await one(db, 'select status, listing_id from workflow_runs where id = $1 for update', [runId]);
  if (!run || ['cancelled', 'needs_input'].includes(run.status)) return;
  const posts = await one(db, `select count(*)::int as n from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.is_current`, [runId]);
  if (!posts.n) return;
  // The latest delivery per slot is the one that counts.
  const ds = await many(db, `select distinct on (p.slot) p.slot, d.status from deliveries d join post_versions p on p.id = d.post_version_id
    where d.run_id = $1 order by p.slot, d.created_at desc`, [runId]);
  const live = ds.filter((d) => d.status !== 'cancelled');
  const count = (s: string) => live.filter((d) => d.status === s).length;
  if (count('needs_attention')) return setRun(db, ws, runId, 'needs_attention', 'publishing', 'A post needs your attention');
  if (count('confirmed') === posts.n) {
    await setRun(db, ws, runId, 'completed', 'published', null);
    await clearNotifications(db, runId);
    const l = await one(db, 'select title from listings where id = $1', [run.listing_id]);
    return notify(db, ws, { kind: 'campaign_published', subjectType: 'run', subjectId: runId, title: `Every post for ${l?.title ?? 'your listing'} is live`, body: 'Links are saved on the run.', link: `/runs/${runId}` });
  }
  if (live.length === posts.n) return setRun(db, ws, runId, 'scheduled', 'publishing', count('confirmed') ? `${count('confirmed')} of ${posts.n} published` : null);
  return setRun(db, ws, runId, 'needs_review', 'review', live.length ? 'Some posts need a new approval' : 'Review and schedule the posts');
}

export async function pauseRun(db: Db, ws: string, userId: string, runId: string, paused: boolean) {
  const r = await one(db, 'update workflow_runs set paused = $2, updated_at = now() where id = $1 returning status, thread_id', [runId, paused]);
  if (!r) throw new HttpError(404, 'Run not found.');
  await audit(db, ws, { type: 'user', id: userId }, paused ? 'run.paused' : 'run.resumed', runId);
  await emit(db, ws, 'run.updated', { runId, paused }, { runId, threadId: r.thread_id });
  if (!paused) {
    await releaseHeld(db, ws, runId);
    if (r.status === 'running') await enqueue(db, 'run_step', { workspaceId: ws, runId }, { jobKey: `run:${runId}` });
  }
}

export async function retryRun(db: Db, ws: string, userId: string, runId: string) {
  const failed = await one(db, `select 1 from step_runs where run_id = $1 and status = 'failed'`, [runId]);
  if (!failed) throw new HttpError(409, 'No failed step to retry.');
  await db.query(`update workflow_runs set status = 'running', next_action = null, updated_at = now() where id = $1`, [runId]);
  await clearNotifications(db, runId, ['run_failed']);
  await audit(db, ws, { type: 'user', id: userId }, 'run.retried', runId);
  await enqueue(db, 'run_step', { workspaceId: ws, runId }, { jobKey: `run:${runId}` });
}

/** Cancel stops everything still pending. Posts already published stay published. */
export async function cancelRun(db: Db, ws: string, userId: string, runId: string) {
  const r = await one(db, 'select status, thread_id from workflow_runs where id = $1 for update', [runId]);
  if (!r) throw new HttpError(404, 'Run not found.');
  if (['completed', 'cancelled'].includes(r.status)) throw new HttpError(409, 'This run is already finished.');
  const busy = await one(db, `select 1 from deliveries where run_id = $1 and status in ('publishing','unknown')`, [runId]);
  if (busy) throw new HttpError(409, 'A post is being published right now. Try again in a minute.');
  await db.query(`update deliveries set status = 'cancelled', last_error = 'Run cancelled.', updated_at = now() where run_id = $1 and status in ('scheduled','needs_attention')`, [runId]);
  await db.query(`update approvals a set status = 'revoked' from campaigns c where c.id = a.campaign_id and c.run_id = $1 and a.status = 'active'`, [runId]);
  await db.query(`update workflow_runs set status = 'cancelled', next_action = null, updated_at = now() where id = $1`, [runId]);
  await clearNotifications(db, runId);
  await audit(db, ws, { type: 'user', id: userId }, 'run.cancelled', runId);
  await emit(db, ws, 'run.updated', { runId, status: 'cancelled' }, { runId, threadId: r.thread_id });
}

export async function runSummaries(db: Db, where = 'true', params: unknown[] = []) {
  return many(db, `select r.id, r.status, r.stage, r.next_action, r.paused, r.created_at, r.updated_at, r.listing_id, l.title as listing_title,
      (select count(*)::int from deliveries d where d.run_id = r.id and d.status = 'confirmed') as published,
      (select min(d.due_at) from deliveries d where d.run_id = r.id and d.status = 'scheduled') as next_due,
      (select count(*)::int from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = r.id and p.is_current) as total
    from workflow_runs r left join listings l on l.id = r.listing_id where ${where} order by r.updated_at desc limit 100`, params);
}

export async function runDetail(db: Db, ws: string, runId: string) {
  const [run] = await runSummaries(db, 'r.id = $1', [runId]);
  if (!run) throw new HttpError(404, 'Run not found.');
  const w = await one(db, 'select timezone from workspaces where id = $1', [ws]);
  const camp = await one(db, 'select id, listing_revision_id from campaigns where run_id = $1', [runId]);
  const posts = camp ? await campaignView(db, camp.id) : [];
  const deliveries = await many(db, `select distinct on (p.slot) d.id, p.slot, d.status, d.due_at, d.permalink, d.last_error, d.hold_reason, d.confirmed_at, d.removed_at, d.attempt, d.stats, d.stats_at, c.handle, a.scheduled_zone
    from deliveries d join post_versions p on p.id = d.post_version_id left join connections c on c.id = d.connection_id left join approvals a on a.id = d.approval_id
    where d.run_id = $1 order by p.slot, d.created_at desc`, [runId]);
  const steps = await many(db, 'select step, status, attempt, error, started_at, finished_at from step_runs where run_id = $1 order by started_at', [runId]);
  const place = (await one(db, `select r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1`, [run.listing_id]))?.facts;
  const account = await one(db, `select handle from connections where state = 'active' order by can_publish desc, created_at limit 1`);
  const events = await many(db, 'select id, kind, payload, created_at from run_events where run_id = $1 order by id desc limit 60', [runId]);
  const stale = camp ? !(await one(db, `select 1 from listings l where l.id = $1 and l.current_revision_id = $2 and l.status = 'verified'`, [run.listing_id, camp.listing_revision_id])) : false;
  return {
    run: { ...run, timezone: w.timezone, campaignId: camp?.id ?? null, staleFacts: stale },
    posts: posts.map((p) => {
      const d = deliveries.find((x) => x.slot === p.slot);
      return { ...p, delivery: d ? { id: d.id, status: d.status, dueAt: d.due_at, dueLocal: toLocal(d.due_at, d.scheduled_zone ?? w.timezone), zone: d.scheduled_zone ?? w.timezone, permalink: d.permalink, error: d.last_error, hold: d.hold_reason, confirmedAt: d.confirmed_at, removedAt: d.removed_at ?? null, handle: d.handle, stats: d.stats ?? null, statsAt: d.stats_at ?? null } : null };
    }),
    proposedSlots: proposeSlots(w.timezone),
    listing: place ? { city: place.city ?? null, state: place.state ?? null } : null,
    account: account?.handle ?? null,
    steps, events: events.reverse(),
  };
}

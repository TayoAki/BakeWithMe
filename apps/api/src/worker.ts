// Background worker: run steps, scheduled publishing, reconciliation, the backup sweep and the digest.
import { run, type Runner, type TaskList } from 'graphile-worker';
import { DateTime } from 'luxon';
import { config } from './config.js';
import { enqueue, many, ownerPool, withWorkspace } from './db.js';
import { alert } from './lib/alerts.js';
import { deliver, reconcile } from './modules/delivery.js';
import { advanceRun } from './modules/runs.js';
import { syncAllInboxes } from './modules/inbox.js';
import { syncAllStats } from './modules/stats.js';
import { runRecurring, watchListings, weeklyReports } from './modules/routines.js';
import { checkPublishedPosts } from './modules/postCheck.js';

type P = { workspaceId: string; runId?: string; deliveryId?: string };

/**
 * Durable backup. Scheduling normally relies on the job created with the approval; this catches anything
 * that slipped (lost job, crashed worker) and raises operator alerts. It reads ids only, across workspaces.
 */
export async function sweep(now = new Date()) {
  const overdue = await many(ownerPool, `select d.id, d.workspace_id, d.run_id, d.due_at from deliveries d join workspaces w on w.id = d.workspace_id
    where d.status = 'scheduled' and d.publisher_owner = 'new' and d.hold_reason is null and not w.kill_switch and d.due_at < $1::timestamptz - interval '2 minutes'
      and not exists (select 1 from graphile_worker.jobs j where j.key = 'deliver:' || d.id)`, [now]);
  for (const d of overdue) {
    await enqueue(ownerPool, 'deliver', { workspaceId: d.workspace_id, deliveryId: d.id }, { jobKey: `deliver:${d.id}` });
    await alert('due_lag', { workspaceId: d.workspace_id, runId: d.run_id, deliveryId: d.id, dueAt: d.due_at });
  }
  // A claim with no result for five minutes means the worker died mid-publish. Treat the outcome as unknown.
  const stuck = await many(ownerPool, `update deliveries set status = 'unknown', last_error = 'Worker stopped during publishing.', updated_at = now()
    where status = 'publishing' and claimed_at < $1::timestamptz - interval '5 minutes' returning id, workspace_id, run_id`, [now]);
  for (const d of stuck) {
    await enqueue(ownerPool, 'reconcile', { workspaceId: d.workspace_id, deliveryId: d.id }, { jobKey: `reconcile:${d.id}` });
    await alert('stale_claim', { workspaceId: d.workspace_id, runId: d.run_id, deliveryId: d.id });
  }
  const orphans = await many(ownerPool, `select d.id, d.workspace_id from deliveries d where d.status = 'unknown' and d.updated_at < $1::timestamptz - interval '10 minutes'
    and not exists (select 1 from graphile_worker.jobs j where j.key = 'reconcile:' || d.id)`, [now]);
  for (const d of orphans) await enqueue(ownerPool, 'reconcile', { workspaceId: d.workspace_id, deliveryId: d.id }, { jobKey: `reconcile:${d.id}` });
  const stale = await many(ownerPool, `select id, workspace_id, handle from connections where state = 'active' and expires_at < $1::timestamptz + interval '7 days'`, [now]);
  for (const c of stale) await alert('connection_expiring', { workspaceId: c.workspace_id, connectionId: c.id, handle: c.handle });
  const spend = await many(ownerPool, `select w.id, sum(u.cost_usd)::float as cost, w.budget_alert_usd from workspaces w join usage_entries u on u.workspace_id = w.id
    where u.created_at >= date_trunc('month', $1::timestamptz) group by w.id having sum(u.cost_usd) > w.budget_alert_usd`, [now]);
  for (const s of spend) await alert('budget_threshold', { workspaceId: s.id, monthCostUsd: s.cost, thresholdUsd: s.budget_alert_usd });
  return { requeued: overdue.length, stuck: stuck.length };
}

/** Opt-in daily email. One per member per local day, never inside quiet hours. */
export async function digest(now = new Date()) {
  const members = await many(ownerPool, `select m.workspace_id, m.user_id, m.digest_hour, m.quiet_start, m.quiet_end, u.email, w.timezone, w.name
    from members m join users u on u.id = m.user_id join workspaces w on w.id = m.workspace_id where m.digest_opt_in`);
  for (const m of members) {
    const local = DateTime.fromJSDate(now, { zone: m.timezone });
    const quiet = m.quiet_start > m.quiet_end ? local.hour >= m.quiet_start || local.hour < m.quiet_end : local.hour >= m.quiet_start && local.hour < m.quiet_end;
    if (local.hour !== m.digest_hour || quiet) continue;
    await withWorkspace(m.workspace_id, async (db) => {
      const items = await many(db, `select title, link from notifications where state = 'unread' order by created_at desc limit 10`);
      if (!items.length) return;
      const sent = await db.query(`insert into notifications(workspace_id, kind, subject_type, subject_id, period_key, title, link, state)
        values ($1,'digest_sent','member',$2,$3,'Daily digest sent','/today','cleared') on conflict do nothing returning id`, [m.workspace_id, m.user_id, local.toISODate()]);
      if (!sent.rowCount) return;
      const text = `${items.length} ${items.length === 1 ? 'item needs' : 'items need'} you in ${m.name}:\n\n${items.map((i) => `- ${i.title}\n  ${config.webOrigin}${i.link}`).join('\n')}`;
      if (!config.resendKey) { console.log(JSON.stringify({ level: 'info', kind: 'digest', to: m.user_id, items: items.length })); return; }
      await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: config.digestFrom, to: m.email, subject: `${items.length} to review in ${m.name}`, text }), signal: AbortSignal.timeout(10000) }).catch(() => {});
    });
  }
}

export const taskList: TaskList = {
  run_step: async (p) => { const { workspaceId, runId } = p as P; await advanceRun(workspaceId, runId!); },
  deliver: async (p) => { const { workspaceId, deliveryId } = p as P; await deliver(workspaceId, deliveryId!); },
  reconcile: async (p) => { const { workspaceId, deliveryId } = p as P; await reconcile(workspaceId, deliveryId!); },
  sweep: async () => { await sweep(); },
  digest: async () => { await digest(); },
  inbox_sync: async () => { await syncAllInboxes(); },
  recurring: async () => { await runRecurring(); },
  listing_watch: async () => { await watchListings(); },
  post_check: async () => { await checkPublishedPosts(); },
  order_sync: async () => { const { syncAllOrders } = await import('./modules/revenue.js'); await syncAllOrders(); },
  conversation_sync: async () => { const { syncAllConversations } = await import('./modules/conversations.js'); await syncAllConversations(); },
  engage_daily: async () => { const { refreshAll } = await import('./modules/engage.js'); await refreshAll(); },
  weekly_report: async () => { await weeklyReports(); },
  stats_sync: async () => { await syncAllStats(); },
  store_sync: async () => { const { syncAllStores } = await import('./modules/storeAuto.js'); await syncAllStores(); },
};

export function startWorker(): Promise<Runner> {
  return run({ connectionString: config.ownerUrl, concurrency: 4, noHandleSignals: false, pollInterval: 1000, taskList, crontab: '* * * * * sweep\n0 * * * * digest\n*/5 * * * * inbox_sync\n*/15 * * * * recurring\n20 * * * * listing_watch\n5 * * * * weekly_report\n35 * * * * stats_sync\n*/30 * * * * store_sync\n50 */6 * * * post_check\n17 * * * * engage_daily\n43 * * * * order_sync\n*/5 * * * * conversation_sync' });
}

if (process.argv[1]?.endsWith('worker.ts')) {
  const runner = await startWorker();
  await runner.promise;
}

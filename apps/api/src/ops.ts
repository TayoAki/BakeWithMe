// Operator commands for the thin MVP. Every action is written to the audit log with the operator's name.
//   npm run ops -- runs [--attention]            list runs across workspaces that are late or need attention
//   npm run ops -- trace <runId>                 steps, deliveries and recent events for one run
//   npm run ops -- kill-switch <workspaceId> on|off
//   npm run ops -- reconcile <deliveryId>
//   npm run ops -- privacy list | export <requestId> | delete <requestId> --confirm
//   npm run ops -- migrate import <snapshot.json> <workspaceId> | cutover <batchId> | rollback <batchId>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from './config.js';
import { audit, closePools, enqueue, many, one, ownerPool, withWorkspace } from './db.js';
import { storage } from './lib/storage.js';
import { releaseHeld } from './modules/delivery.js';
import { cutover, importSnapshot, rollback } from './modules/migration.js';

const operator = process.env.OPERATOR ?? process.env.USER ?? 'operator';
const [cmd, ...args] = process.argv.slice(2);
const need = (v: string | undefined, what: string) => { if (!v) { console.error(`Missing ${what}.`); process.exit(2); } return v; };

export const TENANT_TABLES = ['members', 'workflow_policies', 'connections', 'threads', 'messages', 'listings', 'listing_revisions', 'assets', 'workflow_runs', 'step_runs',
  'campaigns', 'post_versions', 'approvals', 'deliveries', 'notifications', 'usage_entries', 'privacy_requests', 'migration_batches', 'audit_events',
  'content_presets', 'inbox_items', 'pages', 'leads', 'recurring_plans', 'listing_changes', 'reports',
  'auto_templates', 'sequences', 'contacts', 'touches', 'showings', 'transactions', 'transaction_tasks', 'documents', 'seller_packs', 'mailboxes'];

export async function exportWorkspace(workspaceId: string, requestId: string) {
  const dir = resolve(config.dataDir, 'exports', requestId);
  await mkdir(dir, { recursive: true });
  const data: Record<string, unknown[]> = { workspaces: await many(ownerPool, 'select * from workspaces where id = $1', [workspaceId]) };
  for (const t of TENANT_TABLES) {
    const rows = await many(ownerPool, `select * from ${t} where workspace_id = $1`, [workspaceId]);
    data[t] = t === 'connections' ? rows.map(({ token_enc, ...r }) => r) : rows; // tokens are never exported
  }
  await writeFile(resolve(dir, 'workspace.json'), JSON.stringify(data, null, 2));
  for (const a of data.assets as any[]) {
    const body = await storage.get(a.object_key).catch(() => null);
    if (body) { await mkdir(resolve(dir, 'media'), { recursive: true }); await writeFile(resolve(dir, 'media', `${a.id}.jpg`), body); }
  }
  await ownerPool.query(`update privacy_requests set status = 'completed', operator = $2, completed_at = now(), notes = $3 where id = $1`, [requestId, operator, `Exported to ${dir}`]);
  await audit(ownerPool, workspaceId, { type: 'operator', id: operator }, 'privacy.export_completed', requestId);
  return dir;
}

export async function deleteWorkspace(workspaceId: string, requestId: string) {
  // Stop anything still pending, drop provider tokens, remove media, then remove the records.
  await ownerPool.query(`update deliveries set status = 'cancelled', last_error = 'Workspace deleted.' where workspace_id = $1 and status in ('scheduled','needs_attention')`, [workspaceId]);
  await ownerPool.query(`delete from graphile_worker._private_jobs where payload->>'workspaceId' = $1`, [workspaceId]);
  await ownerPool.query(`update connections set token_enc = null, state = 'revoked' where workspace_id = $1`, [workspaceId]);
  for (const a of await many(ownerPool, 'select object_key from assets where workspace_id = $1', [workspaceId])) await storage.remove(a.object_key);
  const members = await many(ownerPool, 'select user_id from members where workspace_id = $1', [workspaceId]);
  await ownerPool.query('delete from workspaces where id = $1', [workspaceId]); // cascades to every tenant table
  for (const m of members) {
    const other = await one(ownerPool, 'select 1 from members where user_id = $1', [m.user_id]);
    if (!other) await ownerPool.query('delete from users where id = $1', [m.user_id]);
  }
  // The tombstone keeps no tenant data: only that a deletion was completed, when and by whom.
  await audit(ownerPool, null, { type: 'operator', id: operator }, 'privacy.delete_completed', requestId, { workspaceId });
}

async function main() {
  switch (cmd) {
    case 'runs': {
      const rows = await many(ownerPool, `select r.id, r.workspace_id, r.status, r.stage, r.paused, r.updated_at,
          (select count(*) from deliveries d where d.run_id = r.id and d.status in ('unknown','needs_attention')) as trouble,
          (select min(d.due_at) from deliveries d where d.run_id = r.id and d.status = 'scheduled' and d.due_at < now() - interval '2 minutes') as late_since
        from workflow_runs r where r.status not in ('completed','cancelled') ${args.includes('--attention') ? `and (r.status = 'needs_attention' or exists (select 1 from deliveries d where d.run_id = r.id and (d.status = 'unknown' or (d.status = 'scheduled' and d.due_at < now() - interval '2 minutes'))))` : ''}
        order by r.updated_at desc limit 200`);
      console.table(rows);
      break;
    }
    case 'trace': {
      const runId = need(args[0], 'run id');
      console.log('run'); console.table(await many(ownerPool, 'select id, workspace_id, status, stage, next_action, paused, updated_at from workflow_runs where id = $1', [runId]));
      console.log('steps'); console.table(await many(ownerPool, 'select step, status, attempt, error, started_at, finished_at from step_runs where run_id = $1 order by started_at', [runId]));
      console.log('deliveries'); console.table(await many(ownerPool, 'select id, status, due_at, attempt, reconcile_attempts, hold_reason, provider_media_id, last_error from deliveries where run_id = $1 order by due_at', [runId]));
      console.log('events'); console.table(await many(ownerPool, 'select id, kind, created_at from run_events where run_id = $1 order by id desc limit 30', [runId]));
      break;
    }
    case 'kill-switch': {
      const ws = need(args[0], 'workspace id'), on = need(args[1], 'on|off') === 'on';
      await ownerPool.query('update workspaces set kill_switch = $2 where id = $1', [ws, on]);
      await audit(ownerPool, ws, { type: 'operator', id: operator }, on ? 'kill_switch.on' : 'kill_switch.off', ws);
      const released = on ? 0 : await withWorkspace(ws, (db) => releaseHeld(db, ws));
      console.log(on ? 'Kill switch ON. No new publish attempts will start for this workspace.' : `Kill switch off. ${released} held deliveries released.`);
      break;
    }
    case 'reconcile': {
      const d = await one(ownerPool, 'select id, workspace_id, status from deliveries where id = $1', [need(args[0], 'delivery id')]);
      if (!d) throw new Error('Delivery not found.');
      if (d.status === 'publishing') await ownerPool.query(`update deliveries set status = 'unknown' where id = $1`, [d.id]);
      else if (d.status !== 'unknown') throw new Error(`Delivery is ${d.status}; only publishing or unknown deliveries are reconciled.`);
      await enqueue(ownerPool, 'reconcile', { workspaceId: d.workspace_id, deliveryId: d.id }, { jobKey: `reconcile:${d.id}` });
      await audit(ownerPool, d.workspace_id, { type: 'operator', id: operator }, 'delivery.reconcile_requested', d.id);
      console.log('Reconcile queued.');
      break;
    }
    case 'privacy': {
      if (args[0] === 'list') { console.table(await many(ownerPool, `select id, workspace_id, kind, status, created_at from privacy_requests where status <> 'completed' order by created_at`)); break; }
      const r = await one(ownerPool, 'select * from privacy_requests where id = $1', [need(args[1], 'request id')]);
      if (!r || r.kind !== args[0]) throw new Error(`No open ${args[0]} request with that id.`);
      if (r.status === 'completed') throw new Error('That request is already completed.');
      await ownerPool.query(`update privacy_requests set status = 'in_progress', operator = $2 where id = $1`, [r.id, operator]);
      if (r.kind === 'export') console.log('Exported to', await exportWorkspace(r.workspace_id, r.id));
      else {
        if (!args.includes('--confirm')) throw new Error('Deletion is permanent. Re-run with --confirm.');
        await deleteWorkspace(r.workspace_id, r.id); console.log('Workspace deleted.');
      }
      break;
    }
    case 'migrate': {
      if (args[0] === 'import') console.log(await importSnapshot(JSON.parse(await readFile(need(args[1], 'snapshot file'), 'utf8')), need(args[2], 'workspace id'), operator));
      else if (args[0] === 'cutover') console.log(await cutover(need(args[1], 'batch id'), operator));
      else if (args[0] === 'rollback') console.log(await rollback(need(args[1], 'batch id'), operator));
      else throw new Error('Use: migrate import|cutover|rollback');
      break;
    }
    default:
      console.log('Commands: runs [--attention] | trace <runId> | kill-switch <ws> on|off | reconcile <deliveryId> | privacy list|export|delete <requestId> | migrate import|cutover|rollback');
  }
}
if (process.argv[1]?.endsWith('ops.ts')) main().then(closePools, async (e) => { console.error(e.message ?? e); await closePools(); process.exit(1); });

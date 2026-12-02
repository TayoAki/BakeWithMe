import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
pg.types.setTypeParser(20, (v) => Number(v)); // bigint

export const appPool = new pg.Pool({ connectionString: config.appUrl, max: 10 });
/** Owner pool: migrations, queue internals, sweeps and operator commands only. */
export const ownerPool = new pg.Pool({ connectionString: config.ownerUrl, max: 5 });

export type Db = pg.PoolClient;

/** Runs fn in a transaction scoped to one workspace. Row level security does the filtering. */
export async function withWorkspace<T>(workspaceId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function one<T = any>(db: { query: Db['query'] }, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await db.query(sql, params)).rows[0];
}
export async function many<T = any>(db: { query: Db['query'] }, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows;
}

export async function emit(db: Db, workspaceId: string, kind: string, payload: Record<string, unknown>, ids: { runId?: string | null; threadId?: string | null } = {}) {
  await db.query('insert into run_events(workspace_id, run_id, thread_id, kind, payload) values ($1,$2,$3,$4,$5)', [
    workspaceId, ids.runId ?? null, ids.threadId ?? null, kind, payload,
  ]);
}
export async function audit(db: { query: Db['query'] }, workspaceId: string | null, actor: { type: 'user' | 'system' | 'operator'; id?: string }, action: string, subject?: string, details: Record<string, unknown> = {}) {
  await db.query('insert into audit_events(workspace_id, actor_type, actor_id, action, subject, details) values ($1,$2,$3,$4,$5,$6)', [
    workspaceId, actor.type, actor.id ?? null, action, subject ?? null, details,
  ]);
}

/** Enqueue a job inside the caller's transaction, so the job exists exactly when the state does. */
export async function enqueue(db: { query: Db['query'] }, task: string, payload: Record<string, unknown>, opts: { runAt?: Date; jobKey?: string } = {}) {
  await db.query('select enqueue_job($1, $2::json, $3::timestamptz, $4)', [task, JSON.stringify(payload), opts.runAt ?? null, opts.jobKey ?? null]);
}

export async function closePools() {
  await Promise.all([appPool.end(), ownerPool.end()]);
}

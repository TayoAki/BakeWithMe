import { emit, type Db } from '../db.js';

export interface NotifyInput { kind: string; subjectType: string; subjectId: string; periodKey?: string; title: string; body?: string; link: string }

/** One notification per workspace, kind, record and period. A repeat is a no-op. */
export async function notify(db: Db, workspaceId: string, n: NotifyInput) {
  const r = await db.query(
    `insert into notifications(workspace_id, kind, subject_type, subject_id, period_key, title, body, link)
     values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (workspace_id, kind, subject_id, period_key) do nothing returning id`,
    [workspaceId, n.kind, n.subjectType, n.subjectId, n.periodKey ?? '', n.title, n.body ?? '', n.link],
  );
  if (r.rowCount) await emit(db, workspaceId, 'notification.created', { id: r.rows[0].id, title: n.title, link: n.link });
}

/** Clears reminders once the record they point at has been handled. */
export async function clearNotifications(db: Db, subjectId: string, kinds?: string[]) {
  await db.query(
    `update notifications set state = 'cleared' where subject_id = $1 and state <> 'cleared' and ($2::text[] is null or kind = any($2))`,
    [subjectId, kinds ?? null],
  );
}

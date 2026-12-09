// Published posts are checked now and then to see they are still on Instagram. A post its owner deleted there
// is marked removed here: it leaves the published numbers, and comments waiting on it are closed.
import { audit, emit, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { HttpError } from '../lib/http.js';
import { postMissing } from '../providers/outstand.js';

/** Marks one published post as no longer on Instagram and tidies what hung off it. */
export async function markRemoved(db: Db, ws: string, deliveryId: string, by: { type: 'user' | 'system'; id: string | null }) {
  const d = await one(db, `select d.id, d.run_id, d.status, d.removed_at, d.provider_media_id, l.title from deliveries d join workflow_runs r on r.id = d.run_id left join listings l on l.id = r.listing_id where d.id = $1 for update of d`, [deliveryId]);
  if (!d) throw new HttpError(404, 'Post not found.');
  if (d.status !== 'confirmed') throw new HttpError(409, 'Only a published post can be marked as removed.');
  if (d.removed_at) return { removed: true, closed: 0 };
  await db.query('update deliveries set removed_at = now(), updated_at = now() where id = $1', [deliveryId]);
  const closed = d.provider_media_id ? (await db.query(`update inbox_items set status = 'dismissed', reason = 'The post this comment was on is no longer on Instagram.'
    where kind = 'comment' and external_ref = $1 and status in ('new', 'drafted', 'failed')`, [d.provider_media_id])).rowCount ?? 0 : 0;
  await db.query(`insert into notifications(workspace_id, kind, subject_type, subject_id, period_key, title, body, link) values ($1,'post_removed','run',$2,$3,$4,$5,$6) on conflict do nothing`,
    [ws, d.run_id, deliveryId, 'A post is no longer on Instagram', `${d.title ?? 'A published post'} was removed on Instagram. It is marked as removed here${closed ? `, and ${closed} waiting ${closed === 1 ? 'comment was' : 'comments were'} closed` : ''}.`, `/runs/${d.run_id}`]);
  await audit(db, ws, by.type === 'user' ? { type: 'user', id: by.id! } : { type: 'system' }, 'delivery.removed', deliveryId, { closed });
  await emit(db, ws, 'run.updated', { runId: d.run_id });
  await emit(db, ws, 'inbox.updated', {});
  return { removed: true, closed };
}

/** Checks one published post now. Returns what was found; a post that cannot be found is marked removed at once, since a person asked. */
export async function checkOne(ws: string, deliveryId: string, userId: string) {
  const r = await withWorkspace(ws, (db) => one(db, `select d.id, d.status, d.removed_at, d.provider_media_id, c.provider, c.account_id from deliveries d left join connections c on c.id = d.connection_id where d.id = $1`, [deliveryId]));
  if (!r) throw new HttpError(404, 'Post not found.');
  if (r.status !== 'confirmed' || !r.provider_media_id) throw new HttpError(409, 'Only a published post can be checked.');
  if (r.removed_at) return { onInstagram: false, removed: true };
  if (r.provider !== 'outstand') throw new HttpError(422, 'This connection cannot check whether a post is still on Instagram.');
  const missing = await postMissing({ accountId: String(r.account_id) }, String(r.provider_media_id));
  if (!missing) return { onInstagram: true, removed: false };
  await withWorkspace(ws, (db) => markRemoved(db, ws, deliveryId, { type: 'user', id: userId }));
  return { onInstagram: false, removed: true };
}

/** Cron: posts published in the last 30 days through Outstand. Two checks in a row must fail to find a post. */
export async function checkPublishedPosts() {
  const rows = (await ownerPool.query(`select d.id, d.workspace_id, d.provider_media_id, d.missing_checks, c.account_id from deliveries d join connections c on c.id = d.connection_id
    where d.status = 'confirmed' and d.removed_at is null and d.provider_media_id is not null and c.provider = 'outstand' and c.state = 'active'
      and d.confirmed_at > now() - interval '30 days' order by d.confirmed_at desc limit 400`)).rows;
  let removed = 0;
  for (const r of rows) {
    try {
      const missing = await postMissing({ accountId: String(r.account_id) }, String(r.provider_media_id));
      if (!missing) { if (r.missing_checks) await ownerPool.query('update deliveries set missing_checks = 0 where id = $1', [r.id]); continue; }
      if (r.missing_checks + 1 < 2) { await ownerPool.query('update deliveries set missing_checks = missing_checks + 1 where id = $1', [r.id]); continue; }
      await withWorkspace(r.workspace_id, (db) => markRemoved(db, r.workspace_id, r.id, { type: 'system', id: null }));
      removed++;
    } catch { /* could not be checked this time; the next run tries again */ }
  }
  return { checked: rows.length, removed };
}

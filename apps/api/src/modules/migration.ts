// Pilot workspace cutover (F29).
//
// The legacy RealtorOS code was not available when this was written, so the importer reads a neutral
// snapshot format (below) rather than the old tables directly. Map the old export to this shape first.
//
//   { "snapshotId": "ws-123-2026-12-01",
//     "properties": [{ "legacyId": "p1", "address": "...", "city": "...", "state": "...", "zip": "...", "price": 0, "beds": 0, "baths": 0, "sqft": 0, "description": "...", "sourceUrl": null }],
//     "published":  [{ "legacyId": "d1", "propertyLegacyId": "p1", "caption": "...", "mediaId": "...", "permalink": "...", "publishedAt": "ISO" }],
//     "scheduled":  [{ "legacyId": "d2", "propertyLegacyId": "p1", "caption": "...", "altText": "...", "dueAt": "ISO", "accountHandle": "..." }] }
//
// Rules: shadow mode never sends. Each scheduled delivery has exactly one publisher owner. Imported scheduled
// posts stay owned by the legacy system until cutover, and cutover requires the agent to re-approve them here.
import { audit, many, one, ownerPool, withWorkspace } from '../db.js';

export const MAP_VERSION = 1;
interface Snapshot { snapshotId: string; properties?: any[]; published?: any[]; scheduled?: any[] }

export async function importSnapshot(snap: Snapshot, ws: string, operator: string) {
  if (!snap?.snapshotId) throw new Error('Snapshot has no snapshotId.');
  return withWorkspace(ws, async (db) => {
    if (await one(db, 'select 1 from migration_batches where legacy_snapshot_id = $1', [snap.snapshotId])) throw new Error('This snapshot was already imported.');
    const idMap: Record<string, string> = {};
    const diff = { listings: 0, listingsSkipped: 0, receipts: 0, scheduledShadow: 0, problems: [] as string[] };
    for (const p of snap.properties ?? []) {
      if (!p.address) { diff.problems.push(`Property ${p.legacyId} has no address; skipped.`); diff.listingsSkipped++; continue; }
      const key = `legacy:${p.legacyId}`;
      const facts = Object.fromEntries(['address', 'city', 'state', 'zip', 'price', 'beds', 'baths', 'sqft', 'description'].filter((k) => p[k] != null && p[k] !== '').map((k) => [k, p[k]]));
      const l = await one(db, `insert into listings(workspace_id, source_key, source_url, title, legacy_id) values ($1,$2,$3,$4,$5)
        on conflict (workspace_id, source_key) do nothing returning id`, [ws, key, p.sourceUrl ?? null, p.address, p.legacyId]);
      if (!l) { diff.listingsSkipped++; continue; }
      const rev = await one(db, 'insert into listing_revisions(workspace_id, listing_id, version, facts, provenance) values ($1,$2,1,$3,$4) returning id',
        [ws, l.id, facts, { _source: `legacy snapshot ${snap.snapshotId}` }]);
      await db.query('update listings set current_revision_id = $1 where id = $2', [rev.id, l.id]);
      idMap[p.legacyId] = l.id; diff.listings++;
    }
    // Receipts and scheduled posts hang off a "legacy import" run per listing so history and links are kept.
    const carrier = async (legacyPropertyId: string) => {
      const listingId = idMap[legacyPropertyId];
      if (!listingId) return null;
      const rev = await one(db, 'select current_revision_id as id from listings where id = $1', [listingId]);
      const run = await one(db, `insert into workflow_runs(workspace_id, definition, trigger_key, listing_id, status, stage, next_action)
        values ($1,'legacy_import',$2,$3,'completed','imported',null) on conflict (workspace_id, trigger_key) do update set updated_at = now() returning id`, [ws, `legacy:${snap.snapshotId}:${legacyPropertyId}`, listingId]);
      const camp = await one(db, `insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,'{"source":"legacy"}')
        on conflict (run_id) do update set brief = campaigns.brief returning id`, [ws, run.id, listingId, rev.id]);
      return { runId: run.id as string, campaignId: camp.id as string };
    };
    const slotOf: Record<string, number> = {};
    const post = async (c: { campaignId: string }, caption: string, alt: string) => {
      const slot = (slotOf[c.campaignId] = (slotOf[c.campaignId] ?? 0) + 1);
      if (slot > 3) return null;
      return one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, created_by)
        values ($1,$2,$3,1,'photo',$4,$5,'{"template":"just_listed","slides":[]}','legacy') returning id`, [ws, c.campaignId, slot, caption ?? '', alt || 'Imported post']);
    };
    for (const r of snap.published ?? []) {
      const c = await carrier(r.propertyLegacyId); const p = c && (await post(c, r.caption, r.altText));
      if (!c || !p) { diff.problems.push(`Receipt ${r.legacyId} could not be attached.`); continue; }
      await db.query(`insert into deliveries(workspace_id, run_id, post_version_id, effect_key, payload_hash, due_at, status, publisher_owner, provider_media_id, permalink, confirmed_at)
        values ($1,$2,$3,$4,'legacy',$5,'confirmed','legacy',$6,$7,$5) on conflict (effect_key) do nothing`, [ws, c.runId, p.id, `legacy:${r.legacyId}`, r.publishedAt, r.mediaId ?? null, r.permalink ?? null]);
      idMap[r.legacyId] = p.id; diff.receipts++;
    }
    for (const s of snap.scheduled ?? []) {
      const c = await carrier(s.propertyLegacyId); const p = c && (await post(c, s.caption, s.altText));
      if (!c || !p) { diff.problems.push(`Scheduled post ${s.legacyId} could not be attached.`); continue; }
      // Owner stays 'legacy': the new worker will not touch it.
      await db.query(`insert into deliveries(workspace_id, run_id, post_version_id, effect_key, payload_hash, due_at, status, publisher_owner, hold_reason)
        values ($1,$2,$3,$4,'legacy',$5,'scheduled','legacy','legacy_owner') on conflict (effect_key) do nothing`, [ws, c.runId, p.id, `legacy:${s.legacyId}`, s.dueAt]);
      idMap[s.legacyId] = p.id; diff.scheduledShadow++;
    }
    const b = await one(db, `insert into migration_batches(workspace_id, legacy_snapshot_id, map_version, id_map, diff) values ($1,$2,$3,$4,$5) returning id`, [ws, snap.snapshotId, MAP_VERSION, idMap, diff]);
    await audit(db, ws, { type: 'operator', id: operator }, 'migration.imported', b.id, diff);
    return { batchId: b.id as string, state: 'shadow', ...diff };
  });
}

/**
 * Cutover: the legacy system must already have cancelled its own jobs for this workspace. Imported scheduled
 * posts are then cancelled here too, because an approval made in the old system does not cover the new one.
 * The agent re-approves them through Review, which makes the new system the single owner.
 */
export async function cutover(batchId: string, operator: string) {
  const b = await one(ownerPool, 'select * from migration_batches where id = $1', [batchId]);
  if (!b || b.state !== 'shadow') throw new Error('Batch not found or not in shadow state.');
  return withWorkspace(b.workspace_id, async (db) => {
    const pending = await many(db, `update deliveries set status = 'cancelled', last_error = 'Scheduled in the previous system. Approve it again to publish from here.', updated_at = now()
      where publisher_owner = 'legacy' and status = 'scheduled' returning id, run_id, due_at`);
    for (const p of pending) {
      await db.query(`update workflow_runs set status = 'needs_attention', next_action = 'Re-create this scheduled post: it was not moved automatically' where id = $1`, [p.run_id]);
      await db.query(`insert into notifications(workspace_id, kind, subject_type, subject_id, period_key, title, body, link) values ($1,'migration_reapprove','run',$2,$3,$4,$5,$6) on conflict do nothing`,
        [b.workspace_id, p.run_id, p.id, 'A post scheduled in the old system needs a new approval', `It was due ${new Date(p.due_at).toISOString()}. Launch the listing again to reschedule it.`, `/runs/${p.run_id}`]);
    }
    await db.query(`update migration_batches set state = 'cutover', updated_at = now() where id = $1`, [batchId]);
    await audit(db, b.workspace_id, { type: 'operator', id: operator }, 'migration.cutover', batchId, { needReapproval: pending.length });
    return { state: 'cutover', needReapproval: pending.length };
  });
}

/** Rollback: hand publishing back to the legacy system. Anything scheduled here for this workspace is held. */
export async function rollback(batchId: string, operator: string) {
  const b = await one(ownerPool, 'select * from migration_batches where id = $1', [batchId]);
  if (!b || b.state !== 'cutover') throw new Error('Batch not found or not cut over.');
  await ownerPool.query('update workspaces set kill_switch = true where id = $1', [b.workspace_id]);
  await ownerPool.query(`update migration_batches set state = 'rolled_back', updated_at = now() where id = $1`, [batchId]);
  await audit(ownerPool, b.workspace_id, { type: 'operator', id: operator }, 'migration.rolled_back', batchId);
  return { state: 'rolled_back', note: 'Kill switch is ON for this workspace so the new system publishes nothing. Re-enable the legacy scheduler.' };
}

import sharp from 'sharp';
import { DateTime } from 'luxon';
import { appPool, many, one, ownerPool, withWorkspace } from '../db.js';
import { hashPassword } from '../lib/crypto.js';
import { approveBatch, timing } from '../modules/delivery.js';
import { addPhoto, createManual, verifyListing } from '../modules/listings.js';
import { advanceRun, createLaunchRun } from '../modules/runs.js';

timing.reconcileDelayMs = 0; timing.notPublishedGraceMs = 0; timing.containerPollMs = 0;

let n = 0;
export const ZONE = 'America/Chicago';
export async function photo(seed: number) {
  return sharp({ create: { width: 900, height: 1100, channels: 3, background: { r: (seed * 70) % 255, g: 120, b: 160 } } }).jpeg().toBuffer();
}

export async function makeWorkspace() {
  n++;
  const tag = `${Date.now()}${n}`;
  const user = await one(appPool, 'insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [`u${tag}@example.com`, 'Ava', hashPassword('password123')]);
  const ws = (await one(appPool, 'select create_workspace($1,$2,$3,$4,$5) as id', [user.id, `WS ${tag}`, 'US', ZONE, { displayName: 'Ava Homes', color: '#1f3a34' }])).id as string;
  const accountId = `sbx_${tag}`;
  const conn = await withWorkspace(ws, (db) => one(db, `insert into connections(workspace_id, provider, account_id, handle, can_read, can_publish, scopes)
    values ($1,'sandbox',$2,$3,true,true,'{a,b}') returning id`, [ws, accountId, `ava${tag}`]));
  return { ws, userId: user.id as string, connectionId: conn.id as string, accountId };
}

export async function makeListing(w: { ws: string; userId: string }, opts: { photos?: number; verify?: boolean; address?: string } = {}) {
  const address = opts.address ?? `${10 + n} Oak Street`;
  const { listingId } = await withWorkspace(w.ws, (db) => createManual(db, w.ws, w.userId, { address, city: 'Austin', state: 'TX', zip: '78701', price: 725000, beds: 3, baths: 2, sqft: 1850, description: 'Sunlit bungalow with a renovated kitchen.' }));
  for (let i = 0; i < (opts.photos ?? 3); i++) { const b = await photo(i + n * 3); await withWorkspace(w.ws, (db) => addPhoto(db, w.ws, listingId, b)); }
  if (opts.verify !== false) await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
  return listingId;
}

/** Listing -> run -> drafts rendered -> ready for review. */
export async function draftedRun(w: { ws: string; userId: string }) {
  const listingId = await makeListing(w);
  const { runId } = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, listingId, null));
  await advanceRun(w.ws, runId);
  const campaign = await withWorkspace(w.ws, (db) => one(db, 'select id from campaigns where run_id = $1', [runId]));
  return { listingId, runId, campaignId: campaign.id as string };
}

export const currentPosts = (ws: string, campaignId: string) =>
  withWorkspace(ws, (db) => many(db, 'select id, slot, version, kind, asset_ids from post_versions where campaign_id = $1 and is_current order by slot', [campaignId]));

export async function approve(w: { ws: string; userId: string; connectionId: string }, campaignId: string) {
  const posts = await currentPosts(w.ws, campaignId);
  const base = DateTime.now().setZone(ZONE).plus({ days: 2 }).set({ hour: 10, minute: 0 });
  return withWorkspace(w.ws, (db) => approveBatch(db, w.ws, w.userId, campaignId, {
    connectionId: w.connectionId, zone: ZONE,
    items: posts.map((p, i) => ({ postVersionId: p.id, version: p.version, scheduledLocal: base.plus({ hours: i }).toFormat("yyyy-MM-dd'T'HH:mm") })),
  }));
}

/** Makes scheduled deliveries due now, as if the approved time had arrived. The approved time itself is unchanged. */
export async function makeDue(ws: string, runId: string) {
  await ownerPool.query(`update deliveries set due_at = now() - interval '1 second' where run_id = $1 and status = 'scheduled'`, [runId]);
  await ownerPool.query(`update graphile_worker._private_jobs set run_at = now() where key in (select 'deliver:' || id from deliveries where run_id = $1)`, [runId]);
}
export const deliveries = (ws: string, runId: string) =>
  withWorkspace(ws, (db) => many(db, `select d.*, p.slot from deliveries d join post_versions p on p.id = d.post_version_id where d.run_id = $1 order by p.slot, d.created_at`, [runId]));
export const runStatus = async (ws: string, runId: string) => (await withWorkspace(ws, (db) => one(db, 'select status from workflow_runs where id = $1', [runId]))).status as string;
/** Posts actually visible on the simulated account. */
export const publishedOnAccount = async (accountId: string) =>
  (await many(ownerPool, `select id from sandbox_media where account_id = $1 and status = 'PUBLISHED' and kind <> 'carousel_item'`, [accountId])).length;

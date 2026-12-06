// Automation for a connected store: drafting as soon as a product is picked, and noticing what changes in the store
// (a new product, something back in stock, a price that dropped, something sold out) and drafting from it.
//
// All of it rests on one statement the owner makes per store: that its product details are accurate and its photos
// are theirs to use. Without that statement every product still waits for its own confirmation. Drafts made here are
// scheduled without review only when the workspace's auto mode for posts is also on.
import { z } from 'zod';
import { audit, emit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { HttpError } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { updateFacts, verifyListing } from './listings.js';
import { autoSchedule, createLaunchRun } from './runs.js';
import { browsePages, importFromStore, storeKey } from './stores.js';
import { createFromTemplate } from './templates.js';
import type { StoreProduct } from '../providers/stores.js';

export interface StoreSettings { onPick: 'confirm' | 'draft'; newProducts: boolean; backInStock: boolean; priceDrops: boolean }
const DEFAULTS: StoreSettings = { onPick: 'confirm', newProducts: false, backInStock: false, priceDrops: false };
export const settingsOf = (c: { settings?: Partial<StoreSettings> | null }): StoreSettings => ({ ...DEFAULTS, ...(c.settings ?? {}) });
const watching = (s: StoreSettings) => s.newProducts || s.backInStock || s.priceDrops;
/** The most a single check of the store will draft, so a bulk upload does not become a flood of posts. */
export const MAX_DRAFTS_PER_CHECK = 5;

const settingsInput = z.object({ attest: z.boolean().optional(), onPick: z.enum(['confirm', 'draft']).optional(), newProducts: z.boolean().optional(), backInStock: z.boolean().optional(), priceDrops: z.boolean().optional() });
export async function setStoreAutomation(db: Db, ws: string, userId: string, storeId: string, raw: unknown) {
  const b = settingsInput.parse(raw);
  const c = await one(db, 'select * from store_connections where id = $1 for update', [storeId]);
  if (!c) throw new HttpError(404, 'Store not found.');
  const attested = b.attest === undefined ? Boolean(c.attested_at) : b.attest;
  const { attest: _a, ...rest } = b;
  // Withdrawing the statement switches every automatic mode off with it.
  const next: StoreSettings = attested ? { ...settingsOf(c), ...rest } : DEFAULTS;
  if (!attested && (rest.onPick === 'draft' || rest.newProducts || rest.backInStock || rest.priceDrops)) throw new HttpError(422, 'First confirm that this store\'s product details are accurate and its photos are yours to use.');
  await db.query(`update store_connections set settings = $2, attested_at = case when $3 then coalesce(attested_at, now()) else null end, attested_by = case when $3 then coalesce(attested_by, $4::uuid) else null end, updated_at = now() where id = $1`, [storeId, next, attested, userId]);
  await audit(db, ws, { type: 'user', id: userId }, 'store.automation', storeId, { attested, ...next });
  await emit(db, ws, 'store.updated', { storeId });
  return { attested, settings: next };
}

/** Confirms a record on the strength of the store's standing statement, in the name of whoever made it. */
async function confirmUnderStatement(ws: string, c: { attested_by: string | null }, listingId: string) {
  if (!c.attested_by) return false;
  await withWorkspace(ws, async (db) => { if ((await one(db, 'select status from listings where id = $1', [listingId]))?.status !== 'verified') await verifyListing(db, ws, c.attested_by!, listingId, true); });
  return true;
}

/** Picking a product: brings it in and, when the store is set to draft on pick, confirms it and starts its drop. */
export async function useStoreProduct(ws: string, userId: string, storeId: string, externalId: string) {
  const got = await importFromStore(ws, userId, storeId, externalId);
  const c = await withWorkspace(ws, (db) => one(db, 'select attested_at, attested_by, settings from store_connections where id = $1', [storeId]));
  if (!c?.attested_at || settingsOf(c).onPick !== 'draft') return { ...got, runId: null as string | null };
  await confirmUnderStatement(ws, c, got.listingId);
  const run = await withWorkspace(ws, (db) => createLaunchRun(db, ws, userId, got.listingId, null));
  return { ...got, runId: run.runId };
}

type Change = { kind: 'new' | 'back_in_stock' | 'price_drop' | 'sold_out' | 'changed'; p: StoreProduct; was?: { price: number | null; availability: string | null } };
const sold = (a?: string | null) => /sold ?out|out of stock/i.test(a ?? '');

/** Brings the record for a store product up to date with the store, keeping it confirmed under the standing statement. */
async function refresh(ws: string, c: any, listingId: string, p: StoreProduct, was?: number | null) {
  const cur = await withWorkspace(ws, (db) => one(db, 'select r.version, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [listingId]));
  if (!cur) return;
  // A lower price than last time is a real earlier price, so it may be shown as "was" even if the store has no sale flag.
  const compareAt = p.compareAt ?? (was && p.price && was > p.price ? was : undefined);
  const want: Record<string, unknown> = { price: p.price ?? '', compareAtPrice: compareAt ?? '', availability: p.availability ?? '' };
  const changed = Object.fromEntries(Object.entries(want).filter(([k, v]) => String(cur.facts[k] ?? '') !== String(v)));
  if (!Object.keys(changed).length) return;
  await withWorkspace(ws, (db) => updateFacts(db, ws, c.attested_by, listingId, changed, cur.version));
  await confirmUnderStatement(ws, c, listingId);
}

/**
 * Compares the store with what it looked like last time and acts on the difference. The first check of a store only
 * records what is there: nothing is drafted for products that were already in the store when watching began.
 */
export async function syncStore(ws: string, storeId: string): Promise<{ checked: number; drafted: string[]; baseline: boolean; skipped: number }> {
  const c = await withWorkspace(ws, (db) => one(db, `select * from store_connections where id = $1 and state = 'active'`, [storeId]));
  if (!c) throw new HttpError(404, 'Store not found.');
  const settings = settingsOf(c), products = await browsePages(ws, storeId, 10);
  const before = new Map((await withWorkspace(ws, (db) => many(db, 'select external_id, price, compare_at, availability from store_products where connection_id = $1', [storeId]))).map((r) => [r.external_id as string, r]));
  const baseline = before.size === 0, changes: Change[] = [];
  for (const p of products) {
    const b = before.get(p.externalId);
    if (!b) { if (!baseline) changes.push({ kind: 'new', p }); continue; }
    const was = { price: b.price === null ? null : Number(b.price), availability: b.availability as string | null };
    if (sold(was.availability) && p.availability && !sold(p.availability)) changes.push({ kind: 'back_in_stock', p, was });
    else if (!sold(was.availability) && sold(p.availability)) changes.push({ kind: 'sold_out', p, was });
    else if (was.price && p.price && p.price < was.price) changes.push({ kind: 'price_drop', p, was });
    else if ((was.price ?? null) !== (p.price ?? null) || (was.availability ?? null) !== (p.availability ?? null)) changes.push({ kind: 'changed', p, was });
  }
  await withWorkspace(ws, async (db) => {
    for (const p of products) await db.query(`insert into store_products(connection_id, external_id, workspace_id, name, price, compare_at, availability) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (connection_id, external_id) do update set name = excluded.name, price = excluded.price, compare_at = excluded.compare_at, availability = excluded.availability, updated_at = now()`,
      [storeId, p.externalId, ws, p.name, p.price ?? null, p.compareAt ?? null, p.availability ?? null]);
    await db.query('update store_connections set last_synced_at = now() where id = $1', [storeId]);
  });
  const drafted: string[] = []; let skipped = 0;
  if (!c.attested_at || !c.attested_by) return { checked: products.length, drafted, baseline, skipped };
  const existing = async (p: StoreProduct) => (await withWorkspace(ws, (db) => one(db, 'select id from listings where source_key = $1', [storeKey(c, p.externalId)])))?.id as string | undefined;
  const say = (title: string, body: string, link: string, key: string) => withWorkspace(ws, (db) => notify(db, ws, { kind: 'store_auto', subjectType: 'store', subjectId: storeId, periodKey: key, title, body, link }));
  for (const ch of changes) {
    const p = ch.p, id = await existing(p);
    try {
      // A record that already exists is always kept true to the store, whatever is switched on: a caption must not show an old price.
      if (id) await refresh(ws, c, id, p, ch.was?.price);
      const wanted = (ch.kind === 'new' && settings.newProducts) || (ch.kind === 'back_in_stock' && settings.backInStock) || (ch.kind === 'price_drop' && settings.priceDrops);
      if (ch.kind === 'sold_out' && id) await say(`${p.name} sold out`, 'Its record was updated, and any posts still scheduled for it were stopped so it is not advertised.', `/listings/${id}`, `sold:${p.externalId}:${Date.now()}`);
      if (!wanted) continue;
      if (drafted.length >= MAX_DRAFTS_PER_CHECK) { skipped++; continue; }
      if (ch.kind === 'new') {
        const got = await importFromStore(ws, c.attested_by, storeId, p.externalId);
        await confirmUnderStatement(ws, c, got.listingId);
        const run = await withWorkspace(ws, (db) => createLaunchRun(db, ws, c.attested_by, got.listingId, null));
        await say(`New in your store: ${p.name}`, 'Shebly brought it in and is drafting its drop.', `/runs/${run.runId}`, `new:${p.externalId}`);
      } else {
        const listingId = id ?? (await importFromStore(ws, c.attested_by, storeId, p.externalId)).listingId;
        if (!id) { await confirmUnderStatement(ws, c, listingId); await refresh(ws, c, listingId, p, ch.was?.price); }
        const made = await createFromTemplate(ws, c.attested_by, listingId, ch.kind === 'back_in_stock' ? 'back_in_stock' : 'on_sale', {});
        // With auto mode for posts on, this post is scheduled like a drop would be; otherwise it waits in Review.
        const auto = await withWorkspace(ws, (db) => autoSchedule(db, ws, made.runId, p.name));
        await say(ch.kind === 'back_in_stock' ? `${p.name} is back in stock` : `${p.name} dropped in price`, auto.done ? 'Shebly drafted a post and scheduled it. Open it to change or cancel.' : 'Shebly drafted a post for you to review.', `/runs/${made.runId}/review?post=${made.postId}`, `${ch.kind}:${p.externalId}:${Date.now()}`);
      }
      drafted.push(`${ch.kind}:${p.name}`);
    } catch (e) {
      // One product that cannot be drafted (no price, no photo) must not stop the rest.
      console.warn(JSON.stringify({ level: 'warn', kind: 'store_auto_failed', storeId, product: p.externalId, change: ch.kind, error: String((e as Error)?.message ?? e).slice(0, 200) }));
    }
  }
  if (skipped) await say(`${skipped} more ${skipped === 1 ? 'change' : 'changes'} in your store`, `Shebly drafts at most ${MAX_DRAFTS_PER_CHECK} at a time. Pick the others from your store when you want them.`, '/listings?pick=1', `skipped:${Date.now()}`);
  return { checked: products.length, drafted, baseline, skipped };
}

/** The recurring job: every active store that is set to watch for something. */
export async function syncAllStores() {
  const rows = (await ownerPool.query(`select id, workspace_id, settings from store_connections where state = 'active' and attested_at is not null`)).rows;
  for (const r of rows) {
    if (!watching(settingsOf(r))) continue;
    try { await syncStore(r.workspace_id, r.id); } catch (e) { console.warn(JSON.stringify({ level: 'warn', kind: 'store_sync_failed', storeId: r.id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  }
}

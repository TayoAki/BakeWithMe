// A workspace's connected store: connecting it, browsing its products, and bringing one in as a product record.
// A product brought in from the store is still only data. The owner confirms its details and their right to use its
// photos before anything is drafted from it, exactly as for a product typed in by hand.
import { z } from 'zod';
import { config } from '../config.js';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { decryptToken, encryptToken, sign, verifySig } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { squareAdapter, squareAuthorizeUrl, squareConfigured, squareExchange, squareMerchant, squareRefresh, StoreError, wooAdapter, wooAuthorizeUrl, wooBase, wooCheck,
  type Platform, type SquareCreds, type StoreProduct, type WooCreds } from '../providers/stores.js';
import { pack } from '../vertical/index.js';
import { addPhoto, assertPublicUrl, fetchCapped, saveFromStore, type Facts } from './listings.js';

const LABEL: Record<Platform, string> = { woocommerce: 'WooCommerce', square: 'Square' };
const view = (c: any) => ({ id: c.id as string, platform: c.platform as Platform, label: LABEL[c.platform as Platform], name: (c.store_name || c.store_url || LABEL[c.platform as Platform]) as string, url: c.store_url as string | null, state: c.state as string, currency: c.currency as string | null, lastError: c.last_error as string | null,
  attested: Boolean(c.attested_at), settings: { onPick: 'confirm', newProducts: false, backInStock: false, priceDrops: false, ...(c.settings ?? {}) }, lastCheckedAt: (c.last_synced_at ?? null) as string | null });
/** How a store product is known in the workspace: once per store and product. */
export const storeKey = (c: { platform: string; account_ref: string }, externalId: string) => `store:${c.platform}:${c.account_ref}:${externalId}`;

export async function listStores(db: Db) {
  const rows = await many(db, 'select * from store_connections order by created_at');
  return { stores: rows.map(view), platforms: [{ id: 'woocommerce', label: 'WooCommerce', ready: true }, { id: 'square', label: 'Square', ready: squareConfigured() }] };
}

/** A short-lived, signed note of who started a connection, so the store's answer can only finish that attempt. */
function stateFor(ws: string, userId: string, platform: Platform, storeUrl = '') {
  const base = Buffer.from(JSON.stringify({ ws, userId, platform, storeUrl, exp: Date.now() + 20 * 60_000 })).toString('base64url');
  return `${base}.${sign(base)}`;
}
function readState(state: string, platform: Platform) {
  const [base, sig] = String(state ?? '').split('.');
  if (!base || !sig || !verifySig(base, sig)) throw new HttpError(400, 'This connection request is not valid. Start again from Settings.');
  const s = JSON.parse(Buffer.from(base, 'base64url').toString()) as { ws: string; userId: string; platform: Platform; storeUrl: string; exp: number };
  if (s.platform !== platform || s.exp < Date.now()) throw new HttpError(400, 'This connection request has expired. Start again from Settings.');
  return s;
}

async function save(ws: string, userId: string, platform: Platform, accountRef: string, o: { name: string; url: string | null; creds: unknown; expiresAt?: Date | null; currency?: string | null }) {
  return withWorkspace(ws, async (db) => {
    const c = await one(db, `insert into store_connections(workspace_id, platform, account_ref, store_name, store_url, credentials_enc, expires_at, currency, created_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (workspace_id, platform, account_ref) do update set store_name = excluded.store_name, store_url = excluded.store_url, credentials_enc = excluded.credentials_enc,
        expires_at = excluded.expires_at, currency = coalesce(excluded.currency, store_connections.currency), state = 'active', last_error = null, updated_at = now() returning *`,
      [ws, platform, accountRef, o.name.slice(0, 120), o.url, encryptToken(JSON.stringify(o.creds)), o.expiresAt ?? null, o.currency ?? null, userId]);
    await audit(db, ws, { type: 'user', id: userId }, 'store.connected', c.id, { platform });
    await emit(db, ws, 'store.updated', { storeId: c.id });
    return view(c);
  });
}

// ---------- WooCommerce ----------
/** Where to send the owner: a page in their own WordPress admin that asks them to approve read-only access. */
export async function startWoo(ws: string, userId: string, rawUrl: string) {
  const url = wooBase(rawUrl);
  await assertPublicUrl(url);
  if (!config.publicBaseUrl.startsWith('https://')) throw new HttpError(422, 'Approving from your store needs this app to be on a secure address. Paste read-only API keys instead.');
  return { url: wooAuthorizeUrl(url, stateFor(ws, userId, 'woocommerce', url), pack().name) };
}
/** WooCommerce posts the new keys here, server to server. Anything but a 200 makes it throw the keys away. */
export async function finishWoo(body: unknown) {
  const b = z.object({ user_id: z.string(), consumer_key: z.string().min(10).max(200), consumer_secret: z.string().min(10).max(200), key_permissions: z.string().optional() }).parse(body);
  const s = readState(b.user_id, 'woocommerce');
  return connectWooKeys(s.ws, s.userId, { storeUrl: s.storeUrl, key: b.consumer_key, secret: b.consumer_secret });
}
export async function connectWooKeys(ws: string, userId: string, raw: unknown) {
  const b = z.object({ storeUrl: z.string().trim().min(4).max(300), key: z.string().trim().regex(/^ck_[A-Za-z0-9]{20,80}$/, 'The consumer key starts with ck_'), secret: z.string().trim().regex(/^cs_[A-Za-z0-9]{20,80}$/, 'The consumer secret starts with cs_') }).safeParse(raw);
  if (!b.success) throw new HttpError(422, b.error.issues[0]?.message ?? 'Check the address and keys.');
  const url = wooBase(b.data.storeUrl), creds: WooCreds = { url, key: b.data.key, secret: b.data.secret };
  await assertPublicUrl(url);
  let currency: string | null = null;
  try { ({ currency } = await wooCheck(creds)); } catch (e) { throw new HttpError(422, e instanceof StoreError ? e.message.replace('Connect it again.', 'Check the keys and try again.') : 'The store could not be reached.'); }
  return save(ws, userId, 'woocommerce', url.replace(/^https?:\/\//, '').toLowerCase(), { name: new URL(url).hostname.replace(/^www\./, ''), url, creds, currency });
}

// ---------- Square ----------
export function startSquare(ws: string, userId: string) {
  if (!squareConfigured()) throw new HttpError(503, 'Square is not set up on this server yet.');
  return { url: squareAuthorizeUrl(stateFor(ws, userId, 'square')) };
}
export async function finishSquare(code: string, state: string) {
  const s = readState(state, 'square');
  let t;
  try { t = await squareExchange(code); } catch (e) { throw new HttpError(422, e instanceof StoreError ? e.message : 'Square could not be reached.'); }
  const creds: SquareCreds = { accessToken: t.accessToken, refreshToken: t.refreshToken, merchantId: t.merchantId };
  const m = await squareMerchant(creds).catch(() => ({ name: '', currency: null }));
  return save(s.ws, s.userId, 'square', t.merchantId || 'merchant', { name: m.name || 'Square', url: null, creds, expiresAt: t.expiresAt, currency: m.currency });
}

// ---------- using a connected store ----------
/** The saved access for a store, renewed first when it is about to run out. */
async function open(ws: string, storeId: string) {
  const c = await withWorkspace(ws, (db) => one(db, 'select * from store_connections where id = $1', [storeId]));
  if (!c) throw new HttpError(404, 'Store not found.');
  if (c.state !== 'active') throw new HttpError(409, `${LABEL[c.platform as Platform]} needs to be connected again in Settings.`, { repair: 'reconnect' });
  let creds = JSON.parse(decryptToken(c.credentials_enc));
  if (c.platform === 'square' && c.expires_at && new Date(c.expires_at).getTime() - Date.now() < 5 * 86400_000 && creds.refreshToken) {
    try {
      const t = await squareRefresh(creds.refreshToken);
      creds = { accessToken: t.accessToken, refreshToken: t.refreshToken ?? creds.refreshToken, merchantId: creds.merchantId };
      await withWorkspace(ws, (db) => db.query('update store_connections set credentials_enc = $2, expires_at = $3, updated_at = now() where id = $1', [storeId, encryptToken(JSON.stringify(creds)), t.expiresAt]));
    } catch { /* the saved token is tried as it is; a refusal below marks the store for reconnecting */ }
  }
  return { c, creds, adapter: (c.platform === 'square' ? squareAdapter : wooAdapter) as { list: (c: unknown, o: { search?: string; cursor?: string | null }) => Promise<{ products: StoreProduct[]; next: string | null }>; get: (c: unknown, id: string) => Promise<StoreProduct | null> } };
}
async function guarded<T>(ws: string, storeId: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    if (e.reconnect) await withWorkspace(ws, (db) => db.query(`update store_connections set state = 'needs_reconnect', last_error = $2, updated_at = now() where id = $1`, [storeId, e.message]));
    throw new HttpError(e.reconnect ? 409 : 502, e.message, e.reconnect ? { repair: 'reconnect' } : {});
  }
}

/** A page of the store's products, each marked if it is already in the workspace. */
export async function browseStore(ws: string, storeId: string, opts: { search?: string; cursor?: string | null }) {
  const s = await open(ws, storeId);
  const page = await guarded(ws, storeId, () => s.adapter.list(s.creds, { search: opts.search?.trim().slice(0, 80) || undefined, cursor: opts.cursor || null }));
  const keys = page.products.map((p) => storeKey(s.c, p.externalId));
  const have = await withWorkspace(ws, (db) => many(db, 'select id, source_key, status from listings where source_key = any($1)', [keys]));
  return { store: view(s.c), next: page.next, products: page.products.map((p, i) => { const l = have.find((h) => h.source_key === keys[i]); return { ...p, image: p.images[0] ?? null, images: undefined, currency: p.currency ?? s.c.currency, listingId: l?.id ?? null, listingStatus: l?.status ?? null }; }) };
}

/** The store's products, read page by page up to a limit, for comparing with what was there before. */
export async function browsePages(ws: string, storeId: string, maxPages: number) {
  const s = await open(ws, storeId), all: StoreProduct[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const page: { products: StoreProduct[]; next: string | null } = await guarded(ws, storeId, () => s.adapter.list(s.creds, { cursor }));
    all.push(...page.products);
    if (!page.next) break;
    cursor = page.next;
  }
  return all;
}

/** Brings one store product in as a product record with its photos. Picking it again returns the same record. */
/** The store's own photos, asked for under this product's own name: the owner connected the store, and some hosts turn away clients that pose as a browser. */
async function storePhotos(images: string[]): Promise<Buffer[]> {
  const out: Buffer[] = [], agent = `${pack().name.replace(/[^A-Za-z0-9]+/g, '')}-StoreSync/1.0 (+${config.publicBaseUrl})`;
  for (const src of images.slice(0, 8)) { try { out.push((await fetchCapped(await assertPublicUrl(src), 15 * 1024 * 1024, 'image/*', agent)).body); } catch { /* one photo that fails is skipped */ } }
  return out;
}
export async function importFromStore(ws: string, userId: string, storeId: string, externalId: string) {
  const s = await open(ws, storeId), key = storeKey(s.c, externalId);
  const known = await withWorkspace(ws, (db) => one(db, `select l.id, (select count(*)::int from assets a where a.listing_id = l.id and a.kind = 'photo') as photos from listings l where l.source_key = $1`, [key]));
  if (known && known.photos > 0) return { listingId: known.id as string, created: false, photos: 0 };
  const p = await guarded(ws, storeId, () => s.adapter.get(s.creds, externalId));
  if (!p || !p.name) { if (known) return { listingId: known.id as string, created: false, photos: 0 }; throw new HttpError(404, 'That product is no longer in your store.'); }
  // A product that came in without its photos gets them on the next import.
  if (known) {
    const got = await storePhotos(p.images);
    const n = await withWorkspace(ws, async (db) => { let n = 0; for (const body of got) { try { await addPhoto(db, ws, known.id, body); n++; } catch { /* unusable image */ } } if (n) await emit(db, ws, 'listing.updated', { listingId: known.id }); return n; });
    return { listingId: known.id as string, created: false, photos: n };
  }
  const from = `your ${LABEL[s.c.platform as Platform]} store`;
  const facts: Facts = { name: p.name, price: p.price, compareAtPrice: p.compareAt, sizes: p.sizes, colors: p.colors, materials: p.materials, category: p.category, availability: p.availability, productUrl: p.url, sku: p.sku, description: p.description };
  for (const k of Object.keys(facts) as (keyof Facts)[]) if (facts[k] === undefined) delete facts[k];
  // Photos are fetched before the record is written, so the slow part never holds a transaction open.
  const photos = await storePhotos(p.images);
  return withWorkspace(ws, async (db) => {
    const { id, created } = await saveFromStore(db, ws, key, facts, Object.fromEntries(Object.keys(facts).map((k) => [k, from])), p.url ?? null);
    let n = 0;
    if (created) { for (const body of photos) { try { await addPhoto(db, ws, id, body); n++; } catch { /* unusable image */ } } await audit(db, ws, { type: 'user', id: userId }, 'listing.imported', id, { source: from, photos: n }); await emit(db, ws, 'listing.updated', { listingId: id }); }
    return { listingId: id, created, photos: n };
  });
}

export async function disconnectStore(db: Db, ws: string, userId: string, storeId: string) {
  const c = await one(db, 'delete from store_connections where id = $1 returning platform', [storeId]);
  if (!c) throw new HttpError(404, 'Store not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'store.disconnected', storeId, { platform: c.platform });
  await emit(db, ws, 'store.updated', { storeId });
  return { ok: true };
}

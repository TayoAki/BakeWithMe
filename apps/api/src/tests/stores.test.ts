import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { sign } from '../lib/crypto.js';
import { verifyListing } from '../modules/listings.js';
import { advanceRun, createLaunchRun } from '../modules/runs.js';
import { browseStore, connectWooKeys, disconnectStore, finishSquare, finishWoo, importFromStore, listStores, startSquare, startWoo } from '../modules/stores.js';
import { setStoreAutomation, syncStore, useStoreProduct } from '../modules/storeAuto.js';
import { makeWorkspace, photo, runStatus } from './helpers.js';

// Stand-ins for a WooCommerce site and for Square, answering in the shapes their documentation gives.
const KEY = 'ck_' + 'a'.repeat(40), SECRET = 'cs_' + 'b'.repeat(40);
let server: Server, base = '';
const seen: { path: string; auth: string }[] = [];
const WOO_PRODUCTS: any[] = [
  { id: 101, name: 'Marlow Linen Dress', type: 'variable', status: 'publish', permalink: 'https://shop.example/product/marlow-linen-dress', price: '111.00', regular_price: '148.00', sale_price: '111.00', on_sale: true, stock_status: 'instock', manage_stock: false,
    sku: 'NF-101', short_description: '<p>A relaxed midi dress cut from <strong>washed linen</strong>.</p>', description: '<p>Longer text.</p>', categories: [{ id: 3, name: 'Dresses' }],
    attributes: [{ name: 'Size', options: ['XS', 'S', 'M', 'L'] }, { name: 'Color', options: ['Ecru', 'Black'] }, { name: 'Material', options: ['100% linen'] }], images: [{ id: 1, src: '%BASE%/img/1.jpg' }, { id: 2, src: '%BASE%/img/2.jpg' }] },
  { id: 102, name: 'Juno Wool Coat', type: 'simple', status: 'publish', permalink: 'https://shop.example/product/juno-wool-coat', price: '320.00', regular_price: '320.00', sale_price: '', on_sale: false, stock_status: 'outofstock', sku: '', short_description: '', description: '<p>A double-breasted coat.</p>', categories: [], attributes: [], images: [{ id: 3, src: '%BASE%/img/3.jpg' }] },
];
const SQUARE_ITEM = { type: 'ITEM', id: 'ITEMSILKSCARF01', item_data: { name: 'Silk Scarf', description_plaintext: 'A hand-rolled silk scarf.', image_ids: ['IMG0000001'], product_type: 'REGULAR',
  variations: [{ id: 'VARSMALL0001', type: 'ITEM_VARIATION', item_variation_data: { name: 'Small', sku: 'SC-S', price_money: { amount: 6400, currency: 'USD' }, track_inventory: true } }, { id: 'VARLARGE0001', type: 'ITEM_VARIATION', item_variation_data: { name: 'Large', sku: 'SC-L', price_money: { amount: 7200, currency: 'USD' }, track_inventory: true } }] } };
const body = (req: IncomingMessage) => new Promise<any>((res) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch { res({}); } }); });

beforeAll(async () => {
  (config as { product: string }).product = 'fashion';
  process.env.ALLOW_PRIVATE_FETCH = '1';
  server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x'), auth = String(req.headers.authorization ?? '');
    seen.push({ path: u.pathname, auth });
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data).replaceAll('%BASE%', base)); };
    // Each address serves its own picture: two identical photos would be stored once.
    if (u.pathname.startsWith('/img/')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(await photo(u.pathname.length * 7 + u.pathname.charCodeAt(5))); }
    if (u.pathname.startsWith('/wp-json/wc/v3')) {
      if (auth !== `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`) return json(401, { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature', data: { status: 401 } });
      if (u.pathname.endsWith('/data/currencies/current')) return json(200, { code: 'USD', name: 'US dollar', symbol: '$' });
      const one1 = /\/products\/(\d+)$/.exec(u.pathname);
      if (one1) { const p = WOO_PRODUCTS.find((x) => x.id === Number(one1[1])); return p ? json(200, p) : json(404, { code: 'woocommerce_rest_product_invalid_id', message: 'Invalid ID.', data: { status: 404 } }); }
      const q = (u.searchParams.get('search') ?? '').toLowerCase();
      return json(200, WOO_PRODUCTS.filter((p) => p.name.toLowerCase().includes(q)), { 'x-wp-total': '2', 'x-wp-totalpages': '1' });
    }
    if (u.pathname === '/oauth2/token') { const b = await body(req); return b.client_secret === 'sq-secret' && (b.code === 'good-code' || b.refresh_token === 'refresh-1') ? json(200, { access_token: b.code ? 'access-1' : 'access-2', token_type: 'bearer', refresh_token: 'refresh-1', merchant_id: 'MERCHANT1', expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() }) : json(401, { errors: [{ detail: 'bad code' }] }); }
    if (u.pathname.startsWith('/v2/')) {
      if (!['Bearer access-1', 'Bearer access-2'].includes(auth)) return json(401, { errors: [{ category: 'AUTHENTICATION_ERROR', detail: 'This request could not be authorized.' }] });
      if (u.pathname === '/v2/merchants/me') return json(200, { merchant: { id: 'MERCHANT1', business_name: 'Northfold Studio', currency: 'USD' } });
      const b = await body(req);
      if (u.pathname === '/v2/catalog/search-catalog-items') return json(200, { items: !b.text_filter || 'silk scarf'.includes(String(b.text_filter).toLowerCase()) ? [SQUARE_ITEM] : [] });
      if (u.pathname === '/v2/catalog/batch-retrieve') return json(200, { objects: (b.object_ids as string[]).map((i) => (i === 'IMG0000001' ? { type: 'IMAGE', id: i, image_data: { url: `${base}/img/sq.jpg` } } : i === SQUARE_ITEM.id ? SQUARE_ITEM : null)).filter(Boolean) });
      if (u.pathname === '/v2/inventory/counts/batch-retrieve') return json(200, { counts: [{ catalog_object_id: 'VARSMALL0001', state: 'IN_STOCK', quantity: '4' }, { catalog_object_id: 'VARLARGE0001', state: 'IN_STOCK', quantity: '0' }] });
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(config, { squareAppId: 'sq-app', squareAppSecret: 'sq-secret', squareApiBase: base });
});
afterAll(async () => { (config as { product: string }).product = 'realtor'; Object.assign(config, { squareAppId: '', squareAppSecret: '', squareApiBase: '' }); delete process.env.ALLOW_PRIVATE_FETCH; await new Promise((r) => server.close(r)); await closePools(); });

const listing = (ws: string, id: string) => withWorkspace(ws, (db) => one(db, 'select l.title, l.status, l.source_key, r.facts, r.provenance, (select count(*)::int from assets a where a.listing_id = l.id) as photos from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [id]));

describe('a connected WooCommerce store', () => {
  it('connects with read-only keys, lists the store\'s products and keeps the keys encrypted', async () => {
    const w = await makeWorkspace();
    await expect(connectWooKeys(w.ws, w.userId, { storeUrl: base, key: 'not-a-key', secret: SECRET })).rejects.toMatchObject({ status: 422 });
    await expect(connectWooKeys(w.ws, w.userId, { storeUrl: base, key: 'ck_' + 'z'.repeat(40), secret: SECRET })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/refused the saved keys\. Check the keys/) });
    const store = await connectWooKeys(w.ws, w.userId, { storeUrl: `${base}/`, key: KEY, secret: SECRET });
    expect(store).toMatchObject({ platform: 'woocommerce', label: 'WooCommerce', state: 'active', currency: 'USD' });
    const saved = await one(ownerPool, 'select credentials_enc from store_connections where id = $1', [store.id]);
    expect(saved.credentials_enc).not.toContain(SECRET);
    const page = await browseStore(w.ws, store.id, {});
    expect(page.next).toBeNull();
    expect(page.products.map((p) => [p.name, p.price, p.compareAt, p.availability, p.listingId])).toEqual([['Marlow Linen Dress', 111, 148, 'In stock', null], ['Juno Wool Coat', 320, undefined, 'Sold out', null]]);
    expect(page.products[0]).toMatchObject({ sizes: 'XS, S, M, L', colors: 'Ecru, Black', materials: '100% linen', category: 'Dresses', image: `${base}/img/1.jpg` });
    expect((await browseStore(w.ws, store.id, { search: 'coat' })).products.map((p) => p.name)).toEqual(['Juno Wool Coat']);
    expect((await withWorkspace(w.ws, (db) => listStores(db))).stores.length).toBe(1);
    // Another workspace cannot use it.
    const other = await makeWorkspace();
    await expect(browseStore(other.ws, store.id, {})).rejects.toMatchObject({ status: 404 });
  });

  it('brings a picked product in with its details and photos, ready to confirm and drop', async () => {
    const w = await makeWorkspace();
    const store = await connectWooKeys(w.ws, w.userId, { storeUrl: base, key: KEY, secret: SECRET });
    const got = await importFromStore(w.ws, w.userId, store.id, '101');
    expect(got).toMatchObject({ created: true, photos: 2 });
    const l = await listing(w.ws, got.listingId);
    expect(l).toMatchObject({ title: 'Marlow Linen Dress', status: 'draft', photos: 2 });
    expect(l.facts).toMatchObject({ name: 'Marlow Linen Dress', price: 111, compareAtPrice: 148, sizes: 'XS, S, M, L', colors: 'Ecru, Black', materials: '100% linen', availability: 'In stock', productUrl: 'https://shop.example/product/marlow-linen-dress', sku: 'NF-101', description: 'A relaxed midi dress cut from washed linen.' });
    expect(l.provenance.price).toBe('your WooCommerce store');
    // Picking it again does not make a second record, and the picker shows it as already in.
    expect(await importFromStore(w.ws, w.userId, store.id, '101')).toMatchObject({ listingId: got.listingId, created: false });
    expect((await browseStore(w.ws, store.id, {})).products[0]).toMatchObject({ listingId: got.listingId, listingStatus: 'draft' });
    await expect(importFromStore(w.ws, w.userId, store.id, '999')).rejects.toMatchObject({ status: 404 });
    // From here it is an ordinary product: confirm it, and a drop is drafted from the store's own details.
    await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, got.listingId, true));
    const { runId } = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, got.listingId, null));
    await advanceRun(w.ws, runId);
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    const posts = await withWorkspace(w.ws, (db) => many(db, 'select p.doc, p.caption, p.warnings from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.is_current order by p.slot', [runId]));
    expect(posts[0].doc.slides[0]).toMatchObject({ eyebrow: 'Now on sale', headline: 'Marlow Linen Dress', sub: '$111 · was $148' });
    expect(posts.every((p) => p.warnings.length === 0)).toBe(true);
  });

  it('finishes a connection the store approves itself, and only for the attempt that was started', async () => {
    const w = await makeWorkspace(), was = config.publicBaseUrl;
    await expect(startWoo(w.ws, w.userId, base)).rejects.toMatchObject({ status: 422 });
    (config as { publicBaseUrl: string }).publicBaseUrl = 'https://app.example';
    try {
      const { url } = await startWoo(w.ws, w.userId, base);
      const u = new URL(url);
      expect(u.pathname).toBe('/wc-auth/v1/authorize');
      expect(Object.fromEntries(u.searchParams)).toMatchObject({ scope: 'read', callback_url: 'https://app.example/api/stores/woocommerce/callback', app_name: 'StyleOS' });
      const state = u.searchParams.get('user_id')!;
      await expect(finishWoo({ key_id: 1, user_id: `${state.split('.')[0]}.forged`, consumer_key: KEY, consumer_secret: SECRET, key_permissions: 'read' })).rejects.toMatchObject({ status: 400 });
      const stale = Buffer.from(JSON.stringify({ ws: w.ws, userId: w.userId, platform: 'woocommerce', storeUrl: base, exp: Date.now() - 1000 })).toString('base64url');
      await expect(finishWoo({ key_id: 1, user_id: `${stale}.${sign(stale)}`, consumer_key: KEY, consumer_secret: SECRET })).rejects.toMatchObject({ status: 400 });
      expect(await finishWoo({ key_id: 1, user_id: state, consumer_key: KEY, consumer_secret: SECRET, key_permissions: 'read' })).toMatchObject({ platform: 'woocommerce', state: 'active' });
    } finally { (config as { publicBaseUrl: string }).publicBaseUrl = was; }
    // Keys the store later revokes: the store is marked for reconnecting rather than failing silently.
    const { stores } = await withWorkspace(w.ws, (db) => listStores(db));
    await ownerPool.query('update store_connections set credentials_enc = (select credentials_enc from store_connections where id = $1) where id = $1', [stores[0].id]);
    const { encryptToken } = await import('../lib/crypto.js');
    await ownerPool.query('update store_connections set credentials_enc = $2 where id = $1', [stores[0].id, encryptToken(JSON.stringify({ url: base, key: 'ck_' + 'q'.repeat(40), secret: SECRET }))]);
    await expect(browseStore(w.ws, stores[0].id, {})).rejects.toMatchObject({ status: 409 });
    expect((await withWorkspace(w.ws, (db) => listStores(db))).stores[0].state).toBe('needs_reconnect');
    await withWorkspace(w.ws, (db) => disconnectStore(db, w.ws, w.userId, stores[0].id));
    expect((await withWorkspace(w.ws, (db) => listStores(db))).stores).toEqual([]);
  });
});

describe('a connected Square account', () => {
  it('connects by sign-in, reads the catalog with prices, sizes, stock and photos, and brings a product in', async () => {
    const w = await makeWorkspace();
    const { url } = startSquare(w.ws, w.userId);
    const u = new URL(url);
    expect(u.pathname).toBe('/oauth2/authorize');
    expect(u.searchParams.get('scope')).toBe('ITEMS_READ INVENTORY_READ MERCHANT_PROFILE_READ');
    expect(u.searchParams.get('session')).toBe('false');
    const state = u.searchParams.get('state')!;
    await expect(finishSquare('bad-code', state)).rejects.toMatchObject({ status: 422 });
    await expect(finishSquare('good-code', 'made.up')).rejects.toMatchObject({ status: 400 });
    const store = await finishSquare('good-code', state);
    expect(store).toMatchObject({ platform: 'square', name: 'Northfold Studio', currency: 'USD', state: 'active' });
    const page = await browseStore(w.ws, store.id, {});
    expect(page.products).toEqual([expect.objectContaining({ externalId: 'ITEMSILKSCARF01', name: 'Silk Scarf', price: 64, sizes: 'Small, Large', availability: 'In stock', image: `${base}/img/sq.jpg` })]);
    expect((await browseStore(w.ws, store.id, { search: 'boots' })).products).toEqual([]);
    const got = await importFromStore(w.ws, w.userId, store.id, 'ITEMSILKSCARF01');
    expect(await listing(w.ws, got.listingId)).toMatchObject({ title: 'Silk Scarf', photos: 1, facts: { name: 'Silk Scarf', price: 64, sizes: 'Small, Large', description: 'A hand-rolled silk scarf.' }, provenance: { name: 'your Square store' } });
    // A token close to running out is renewed before it is used.
    await ownerPool.query(`update store_connections set expires_at = now() + interval '1 day' where id = $1`, [store.id]);
    await browseStore(w.ws, store.id, {});
    expect(seen.filter((s) => s.path === '/v2/catalog/search-catalog-items').at(-1)!.auth).toBe('Bearer access-2');
    expect((await withWorkspace(w.ws, (db) => listStores(db))).platforms).toEqual([{ id: 'woocommerce', label: 'WooCommerce', ready: true }, { id: 'square', label: 'Square', ready: true }]);
  });
});

describe('store automation', () => {
  const auto = (w: { ws: string; userId: string }, id: string, body: unknown) => withWorkspace(w.ws, (db) => setStoreAutomation(db, w.ws, w.userId, id, body));
  const posts = (ws: string, listingId: string) => withWorkspace(ws, (db) => many(db, `select p.slot, p.kind, p.doc from post_versions p join campaigns c on c.id = p.campaign_id where c.listing_id = $1 and p.is_current order by p.slot`, [listingId]));
  const byName = (ws: string, name: string) => withWorkspace(ws, (db) => one(db, 'select l.id, l.status, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.title = $1', [name]));

  it('drafts as soon as a product is picked, once the owner has vouched for the store', async () => {
    const w = await makeWorkspace();
    const store = await connectWooKeys(w.ws, w.userId, { storeUrl: base, key: KEY, secret: SECRET });
    // Without the statement, picking only brings the product in.
    expect(await useStoreProduct(w.ws, w.userId, store.id, '102')).toMatchObject({ created: true, runId: null });
    await expect(auto(w, store.id, { onPick: 'draft' })).rejects.toMatchObject({ status: 422 });
    expect(await auto(w, store.id, { attest: true, onPick: 'draft' })).toEqual({ attested: true, settings: { onPick: 'draft', newProducts: false, backInStock: false, priceDrops: false } });
    const got = await useStoreProduct(w.ws, w.userId, store.id, '101');
    expect(got.runId).toBeTruthy();
    expect((await byName(w.ws, 'Marlow Linen Dress')).status).toBe('verified');
    await advanceRun(w.ws, got.runId!);
    expect(await runStatus(w.ws, got.runId!)).toBe('needs_review');
    expect((await posts(w.ws, got.listingId)).map((p) => p.kind)).toEqual(['photo', 'photo', 'carousel', 'story']);
    // Withdrawing the statement switches the automatic modes off with it.
    expect(await auto(w, store.id, { attest: false })).toEqual({ attested: false, settings: { onPick: 'confirm', newProducts: false, backInStock: false, priceDrops: false } });
    expect((await useStoreProduct(w.ws, w.userId, store.id, '102')).runId).toBeNull();
  });

  it('notices what changes in the store and drafts from it, without drafting what was already there', async () => {
    const w = await makeWorkspace();
    const store = await connectWooKeys(w.ws, w.userId, { storeUrl: base, key: KEY, secret: SECRET });
    await auto(w, store.id, { attest: true, newProducts: true, backInStock: true, priceDrops: true });
    const dress = WOO_PRODUCTS[0], coat = WOO_PRODUCTS[1], saved = JSON.parse(JSON.stringify(WOO_PRODUCTS));
    try {
      expect(await syncStore(w.ws, store.id)).toEqual({ checked: 2, drafted: [], baseline: true, skipped: 0 });
      expect(await syncStore(w.ws, store.id)).toMatchObject({ drafted: [], baseline: false });
      // Three things happen in the store: a new product, a restock and a price drop.
      WOO_PRODUCTS.push({ ...JSON.parse(JSON.stringify(dress)), id: 103, name: 'Sol Ribbed Tank', price: '38.00', regular_price: '38.00', sale_price: '', on_sale: false, permalink: 'https://shop.example/product/sol-ribbed-tank', sku: 'NF-103', images: [{ id: 9, src: '%BASE%/img/9.jpg' }] });
      coat.stock_status = 'instock';
      dress.price = '99.00'; dress.sale_price = '99.00';
      const r = await syncStore(w.ws, store.id);
      expect(r.drafted.sort()).toEqual(['back_in_stock:Juno Wool Coat', 'new:Sol Ribbed Tank', 'price_drop:Marlow Linen Dress']);
      const tank = await byName(w.ws, 'Sol Ribbed Tank');
      expect(tank).toMatchObject({ status: 'verified', facts: { price: 38 } });
      expect(await withWorkspace(w.ws, (db) => one(db, `select definition from workflow_runs where listing_id = $1`, [tank.id]))).toMatchObject({ definition: 'listing_launch' });
      const coatRec = await byName(w.ws, 'Juno Wool Coat'), dressRec = await byName(w.ws, 'Marlow Linen Dress');
      expect(coatRec.facts.availability).toBe('In stock');
      expect((await posts(w.ws, coatRec.id))[0].doc.slides[0]).toMatchObject({ eyebrow: 'Back in stock', headline: 'Juno Wool Coat' });
      expect(dressRec.facts).toMatchObject({ price: 99, compareAtPrice: 148 });
      expect((await posts(w.ws, dressRec.id))[0].doc.slides[0]).toMatchObject({ eyebrow: 'Now on sale', sub: '$99 · was $148' });
      expect((await withWorkspace(w.ws, (db) => many(db, `select title from notifications where kind = 'store_auto' order by title`))).map((n) => n.title)).toEqual(['Juno Wool Coat is back in stock', 'Marlow Linen Dress dropped in price', 'New in your store: Sol Ribbed Tank']);
      // Nothing changed since: nothing more is drafted.
      expect((await syncStore(w.ws, store.id)).drafted).toEqual([]);
      // It sells out: the record follows, and it is not offered as a restock or a sale.
      dress.stock_status = 'outofstock';
      expect((await syncStore(w.ws, store.id)).drafted).toEqual([]);
      expect((await byName(w.ws, 'Marlow Linen Dress')).facts.availability).toBe('Sold out');
      expect((await withWorkspace(w.ws, (db) => many(db, `select 1 from notifications where kind = 'store_auto' and title = 'Marlow Linen Dress sold out'`))).length).toBe(1);
    } finally { WOO_PRODUCTS.length = 0; WOO_PRODUCTS.push(...saved); }
  });

  it('schedules what it drafts only when auto mode for posts is on, and drafts nothing for a store nobody vouched for', async () => {
    const w = await makeWorkspace(), saved = JSON.parse(JSON.stringify(WOO_PRODUCTS));
    const store = await connectWooKeys(w.ws, w.userId, { storeUrl: base, key: KEY, secret: SECRET });
    try {
      await syncStore(w.ws, store.id);
      WOO_PRODUCTS[1].stock_status = 'instock';
      // Watching is not possible without the statement, and an unvouched store is only recorded.
      expect((await syncStore(w.ws, store.id)).drafted).toEqual([]);
      WOO_PRODUCTS[1].stock_status = 'outofstock';
      await syncStore(w.ws, store.id);
      await auto(w, store.id, { attest: true, backInStock: true });
      await withWorkspace(w.ws, (db) => db.query(`update workflow_policies set auto = true, auto_by = $1 where workflow = 'listing_launch'`, [w.userId]));
      WOO_PRODUCTS[1].stock_status = 'instock';
      expect((await syncStore(w.ws, store.id)).drafted).toEqual(['back_in_stock:Juno Wool Coat']);
      const d = await withWorkspace(w.ws, (db) => many(db, `select status, due_at from deliveries`));
      expect(d.length).toBe(1);
      expect(d[0].status).toBe('scheduled');
      expect((await withWorkspace(w.ws, (db) => one(db, `select body from notifications where kind = 'store_auto'`))).body).toMatch(/scheduled it/);
    } finally { WOO_PRODUCTS.length = 0; WOO_PRODUCTS.push(...saved); }
  });
});

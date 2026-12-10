import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { parse } from 'node-html-parser';
import { audit, emit, enqueue, many, one, withWorkspace, type Db } from '../db.js';
import { sha256 } from '../lib/crypto.js';
import { normalizePhoto } from '../lib/render.js';
import { storage } from '../lib/storage.js';
import { recordUsage, PRICES } from '../lib/usage.js';
import { HttpError } from '../lib/http.js';
import { FIRECRAWL_USD_PER_CREDIT, firecrawlEnabled, productLinks, scrapeListing, scrapeProduct, scrapeProductLinks } from '../lib/firecrawl.js';
import { notify } from '../lib/notify.js';
import { invalidateSlot } from './delivery.js';
import { isFashion, pack } from '../vertical/index.js';

export interface Facts {
  address?: string; city?: string; state?: string; zip?: string;
  price?: number; beds?: number; baths?: number; sqft?: number;
  propertyType?: string; description?: string; listingStatus?: string; mlsNumber?: string; listedBy?: string;
  // A product, when the deployment is a store rather than an agent.
  name?: string; compareAtPrice?: number; category?: string; sizes?: string; colors?: string; materials?: string; availability?: string; productUrl?: string; sku?: string;
}
export const FACT_KEYS = ['address', 'city', 'state', 'zip', 'price', 'beds', 'baths', 'sqft', 'propertyType', 'description', 'listingStatus', 'mlsNumber', 'listedBy',
  'name', 'compareAtPrice', 'category', 'sizes', 'colors', 'materials', 'availability', 'productUrl', 'sku'] as const;

function cleanFacts(input: Record<string, unknown>): Facts {
  const f: Facts = {};
  const str = (k: keyof Facts, max: number) => { const v = input[k]; if (typeof v === 'string' && v.trim()) (f as any)[k] = v.trim().slice(0, max); };
  const num = (k: keyof Facts) => { const v = Number(String(input[k] ?? '').replace(/[$,\s]/g, '')); if (Number.isFinite(v) && v > 0) (f as any)[k] = v; };
  str('address', 200); str('city', 80); str('state', 40); str('zip', 12); str('propertyType', 60); str('listingStatus', 40); str('description', 2000); str('mlsNumber', 40); str('listedBy', 160);
  num('price'); num('beds'); num('baths'); num('sqft');
  str('name', 120); str('category', 60); str('sizes', 120); str('colors', 120); str('materials', 200); str('availability', 40); str('productUrl', 300); str('sku', 60); num('compareAtPrice');
  return f;
}
const titleOf = (f: Facts) => (isFashion() ? f.name ?? 'Untitled product' : f.address ?? 'Untitled listing');
const addressKey = (f: Facts) => (isFashion() ? `product:${[f.name, f.sku].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : `addr:${[f.address, f.zip].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);

// ---------- permitted fetch ----------
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'That does not look like a link.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, 'Only http and https links can be imported.');
  if (process.env.ALLOW_PRIVATE_FETCH === '1') return url;
  const addrs = isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname, { all: true }).catch(() => []);
  const priv = (a: string) => /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80)/i.test(a);
  if (!addrs.length || addrs.some((a) => priv(a.address))) throw new HttpError(400, 'That link cannot be reached from here.');
  return url;
}
export async function fetchCapped(url: URL, maxBytes: number, accept: string, agent = 'Mozilla/5.0 (compatible; listing-import)'): Promise<{ body: Buffer; type: string }> {
  const res = await fetch(url, { headers: { accept, 'user-agent': agent }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new HttpError(422, `The page answered with ${res.status}. Upload the facts and photos instead.`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new HttpError(422, 'The page is too large to import.');
  return { body: buf, type: res.headers.get('content-type') ?? '' };
}

/** Pulls facts out of a listing page. Everything found is data for the agent to confirm, never instructions. */
export function parseListingHtml(html: string, baseUrl: string): { facts: Facts; provenance: Record<string, string>; images: string[] } {
  const root = parse(html);
  const raw: Record<string, unknown> = {}, provenance: Record<string, string> = {};
  const set = (k: string, v: unknown, src: string) => { if (v !== undefined && v !== null && v !== '' && raw[k] === undefined) { raw[k] = v; provenance[k] = src; } };
  const images: string[] = [];
  const addImage = (u: unknown) => { if (typeof u === 'string') { try { const abs = new URL(u, baseUrl).toString(); if (!images.includes(abs)) images.push(abs); } catch { /* skip */ } } };

  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    let data: any; try { data = JSON.parse(s.text); } catch { continue; }
    const nodes: any[] = (Array.isArray(data) ? data : data['@graph'] ?? [data]).flatMap((n: any) => [n, n?.mainEntity, n?.itemOffered, n?.about].filter(Boolean));
    for (const n of nodes) {
      const addr = n.address;
      if (addr && typeof addr === 'object') {
        set('address', addr.streetAddress, 'structured data'); set('city', addr.addressLocality, 'structured data');
        set('state', addr.addressRegion, 'structured data'); set('zip', addr.postalCode, 'structured data');
      }
      const offer = Array.isArray(n.offers) ? n.offers[0] : n.offers;
      set('price', offer?.price ?? n.price, 'structured data');
      set('beds', n.numberOfBedrooms ?? n.numberOfRooms, 'structured data');
      set('baths', n.numberOfBathroomsTotal ?? n.numberOfFullBathrooms, 'structured data');
      set('sqft', n.floorSize?.value, 'structured data');
      set('description', n.description, 'structured data');
      if (typeof n['@type'] === 'string' && /^(Product|ProductGroup|IndividualProduct)$/.test(n['@type'])) {
        // A store's product page. Only the first offer is read; anything else is for the owner to fill in.
        set('name', n.name, 'structured data'); set('sku', n.sku ?? n.mpn, 'structured data'); set('category', typeof n.category === 'string' ? n.category.split('>').pop()?.trim() : undefined, 'structured data');
        set('colors', n.color, 'structured data'); set('materials', n.material, 'structured data'); set('sizes', Array.isArray(n.size) ? n.size.join(', ') : n.size, 'structured data');
        const av = String(offer?.availability ?? ''); set('availability', /OutOfStock|SoldOut/i.test(av) ? 'Sold out' : /PreOrder/i.test(av) ? 'Pre-order' : /LimitedAvailability/i.test(av) ? 'Low stock' : /InStock/i.test(av) ? 'In stock' : undefined, 'structured data');
      }
      if (typeof n['@type'] === 'string' && /Residence|House|Apartment|Condo/i.test(n['@type'])) set('propertyType', n['@type'].replace(/([a-z])([A-Z])/g, '$1 $2'), 'structured data');
      for (const im of [n.image, n.photo].flat().filter(Boolean)) addImage(typeof im === 'string' ? im : im.url ?? im.contentUrl);
    }
  }
  const meta = (p: string) => root.querySelector(`meta[property="${p}"]`)?.getAttribute('content') ?? root.querySelector(`meta[name="${p}"]`)?.getAttribute('content');
  for (const m of root.querySelectorAll('meta[property="og:image"]')) addImage(m.getAttribute('content'));
  const title = meta('og:title') ?? root.querySelector('title')?.text ?? '';
  const desc = meta('og:description') ?? meta('description') ?? '';
  const text = `${title} ${desc}`;
  set('description', desc, 'page description');
  if (isFashion()) { set('name', title.split(/\s[|–—-]\s/)[0].trim(), 'page title'); set('productUrl', baseUrl, 'the link you pasted'); set('price', text.match(/\$\s?(\d[\d,]*(?:\.\d{2})?)/)?.[1], 'page text'); }
  set('price', text.match(/\$\s?([\d,]{5,})/)?.[1], 'page text');
  set('beds', text.match(/(\d+(?:\.\d)?)\s*(?:bd|beds?|bedrooms?)\b/i)?.[1], 'page text');
  set('baths', text.match(/(\d+(?:\.\d)?)\s*(?:ba|baths?|bathrooms?)\b/i)?.[1], 'page text');
  set('sqft', text.match(/([\d,]{3,})\s*(?:sq\.?\s?ft|sqft|square feet)/i)?.[1], 'page text');
  const addr = title.match(/(\d+[^|,–-]{3,60}?(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Way|Ct|Court|Pl|Place|Ter|Terrace)\b\.?)/i)?.[1];
  set('address', addr, 'page title');
  const facts = cleanFacts(raw);
  for (const k of Object.keys(provenance)) if ((facts as any)[k] === undefined) delete provenance[k];
  return { facts, provenance, images: images.slice(0, 8) };
}

// ---------- records ----------
async function upsertListing(db: Db, ws: string, key: string, facts: Facts, provenance: Record<string, string>, sourceUrl: string | null) {
  const existing = await one(db, 'select id from listings where source_key = $1', [key]);
  if (existing) return { id: existing.id as string, created: false };
  const l = await one(db, 'insert into listings(workspace_id, source_key, source_url, title) values ($1,$2,$3,$4) returning id', [ws, key, sourceUrl, titleOf(facts)]);
  const rev = await one(db, 'insert into listing_revisions(workspace_id, listing_id, version, facts, provenance) values ($1,$2,1,$3,$4) returning id', [ws, l.id, facts, provenance]);
  await db.query('update listings set current_revision_id = $1 where id = $2', [rev.id, l.id]);
  return { id: l.id as string, created: true };
}

/** Writes a record that came from a connected store, once per store product. */
export const saveFromStore = (db: Db, ws: string, key: string, facts: Facts, provenance: Record<string, string>, sourceUrl: string | null) => upsertListing(db, ws, key, facts, provenance, sourceUrl);

export async function addPhoto(db: Db, ws: string, listingId: string, input: Buffer, altText?: string) {
  const { body, width, height } = await normalizePhoto(input);
  const hash = sha256(body);
  const dup = await one(db, `select id from assets where listing_id = $1 and kind = 'photo' and content_hash = $2`, [listingId, hash]);
  if (dup) return dup.id as string;
  const key = `ws/${ws}/listings/${listingId}/photo-${hash.slice(0, 16)}.jpg`;
  await storage.put(key, body, 'image/jpeg');
  const pos = await one(db, `select coalesce(max(position), -1) + 1 as p from assets where listing_id = $1 and kind = 'photo'`, [listingId]);
  const a = await one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, width, height, alt_text, position)
    values ($1,$2,'photo',$3,$4,'image/jpeg',$5,$6,$7,$8) returning id`, [ws, listingId, key, hash, width, height, altText ?? null, pos.p]);
  return a.id as string;
}

const MAX_IMPORT_PHOTOS = 20;

/**
 * Reads a listing page: facts, where each came from, and the photos. No database work happens here, so the
 * slow network part never holds a transaction open.
 */
export async function readListingPage(rawUrl: string, opts: { photos?: boolean; maxPhotos?: number } = {}) {
  const url = await assertPublicUrl(rawUrl);
  let facts: Facts, provenance: Record<string, string>, images: string[], cost: { units: number; usd: number };
  if (firecrawlEnabled() && process.env.ALLOW_PRIVATE_FETCH !== '1') {
    const s = isFashion() ? await scrapeProduct(url.toString()) : await scrapeListing(url.toString());
    facts = cleanFacts(s.facts);
    provenance = Object.fromEntries(Object.keys(facts).map((k) => [k, `read from ${url.hostname.replace(/^www\./, '')}`]));
    images = s.images;
    if (s.html) {
      // The page's own markup names its photos more reliably than the extraction does; use both, markup first.
      const own = parseListingHtml(s.html, url.toString());
      images = [...new Set([...own.images, ...images])];
      for (const [k, v] of Object.entries(own.facts)) if ((facts as any)[k] === undefined) { (facts as any)[k] = v; provenance[k] = own.provenance[k] ?? provenance[k]; }
    }
    cost = { units: s.credits, usd: s.credits * FIRECRAWL_USD_PER_CREDIT };
  } else {
    const page = await fetchCapped(url, 3 * 1024 * 1024, 'text/html');
    ({ facts, provenance, images } = parseListingHtml(page.body.toString('utf8'), url.toString()));
    cost = { units: 1, usd: PRICES.source_fetch };
  }
  // Photos are fetched a few at a time; one that fails is skipped and can be uploaded by hand.
  const photos: Buffer[] = [];
  const queue = (opts.photos === false ? [] : images.slice(0, opts.maxPhotos ?? MAX_IMPORT_PHOTOS)).map((src, i) => ({ src, i }));
  const got: (Buffer | null)[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try { got[job.i] = (await fetchCapped(await assertPublicUrl(job.src), 15 * 1024 * 1024, 'image/*')).body; } catch { got[job.i] = null; }
    }
  }));
  for (const b of got) if (b) photos.push(b);
  if (opts.photos !== false && images.length && !photos.length) console.warn(`import: none of ${images.length} photos could be fetched from ${url.hostname}`);
  return { url, facts, provenance, photos, cost };
}

export const sourceKeyFor = (url: URL) => `url:${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}`.toLowerCase();

export async function saveImported(db: Db, ws: string, userId: string, page: Awaited<ReturnType<typeof readListingPage>>) {
  const { url, facts, provenance } = page;
  const { id, created } = await upsertListing(db, ws, sourceKeyFor(url), facts, { ...provenance, _source: url.toString() }, url.toString());
  let photos = 0;
  if (created) {
    await recordUsage(db, ws, { stage: 'listing_import', kind: 'source_fetch', units: page.cost.units, costUsd: page.cost.usd });
    for (const body of page.photos) { try { await addPhoto(db, ws, id, body); photos++; } catch { /* unusable image */ } }
    await audit(db, ws, { type: 'user', id: userId }, 'listing.imported', id, { source: url.toString(), photos });
    await emit(db, ws, 'listing.updated', { listingId: id });
  }
  const missing = (isFashion() ? ['name', 'price', 'sizes'] : ['address', 'price', 'beds', 'baths']).filter((k) => (facts as any)[k] === undefined);
  return { listingId: id, created, photos, missing };
}

/** Import a listing by link. Already-imported links return the existing listing without fetching again. */
export async function importListing(ws: string, userId: string, rawUrl: string) {
  const url = await assertPublicUrl(rawUrl);
  const known = await withWorkspace(ws, (db) => one(db, 'select id from listings where source_key = $1', [sourceKeyFor(url)]));
  if (known) {
    // A product that came in without photos gets another try at them; nothing else about it is touched.
    const has = await withWorkspace(ws, (db) => one(db, `select count(*)::int as n from assets where listing_id = $1 and kind = 'photo'`, [known.id]));
    let photos = 0;
    if (!has.n) {
      const page = await readListingPage(rawUrl);
      await withWorkspace(ws, async (db) => { for (const body of page.photos) { try { await addPhoto(db, ws, known.id, body); photos++; } catch { /* unusable image */ } } if (photos) await emit(db, ws, 'listing.updated', { listingId: known.id }); });
    }
    return { listingId: known.id as string, created: false, photos, missing: [] as string[] };
  }
  const page = await readListingPage(rawUrl);
  return withWorkspace(ws, (db) => saveImported(db, ws, userId, page));
}

const MAX_LATEST = 12;
/**
 * Brings in the newest products from a shop: reads the shop page for product links, then each product page.
 * Products already here are skipped without being read again. One that cannot be read is reported, not fatal.
 */
export async function importLatest(ws: string, userId: string, rawUrl: string, count = 6) {
  const site = await assertPublicUrl(rawUrl);
  // A bare site address: try the shop's newest-first page before the home page.
  const tries = site.pathname === '/' && !site.search ? [new URL('/shop/?orderby=date', site), new URL('/collections/all?sort_by=created-descending', site), site] : [site];
  let links: string[] = [], from = site;
  for (const t of tries) {
    try {
      if (firecrawlEnabled() && process.env.ALLOW_PRIVATE_FETCH !== '1') {
        const r = await scrapeProductLinks(t.toString()); links = r.links;
        await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'listing_import', kind: 'source_fetch', units: r.credits, costUsd: r.credits * FIRECRAWL_USD_PER_CREDIT }));
      } else links = productLinks((await fetchCapped(t, 3 * 1024 * 1024, 'text/html')).body.toString('utf8'), t.toString());
    } catch { links = []; }
    if (links.length) { from = t; break; }
  }
  if (!links.length) throw new HttpError(422, 'No products were found on that page. Paste the address of your shop page, or a single product link.');
  const want = Math.max(1, Math.min(MAX_LATEST, Math.floor(count) || 6));
  const products: { listingId: string; created: boolean; url: string }[] = [], failed: string[] = [];
  for (const link of links) {
    if (products.filter((p) => p.created).length >= want || products.length + failed.length >= want * 2) break;
    try { const r = await importListing(ws, userId, link); products.push({ listingId: r.listingId, created: r.created, url: link }); } catch { failed.push(link); }
  }
  return { from: from.toString(), found: links.length, products, failed };
}

export async function createManual(db: Db, ws: string, userId: string, input: Record<string, unknown>) {
  const facts = cleanFacts(input);
  if (isFashion() ? !facts.name : !facts.address) throw new HttpError(400, isFashion() ? 'Add at least the product name.' : 'Add at least the street address.');
  const provenance = Object.fromEntries(Object.keys(facts).map((k) => [k, (isFashion() ? 'entered by you' : 'entered by agent')]));
  const { id, created } = await upsertListing(db, ws, addressKey(facts), facts, provenance, null);
  if (created) await audit(db, ws, { type: 'user', id: userId }, 'listing.created', id);
  await emit(db, ws, 'listing.updated', { listingId: id });
  return { listingId: id, created };
}

/** Editing facts creates a new unverified revision. Posts approved against the old facts are held for review. */
export async function updateFacts(db: Db, ws: string, userId: string, listingId: string, input: Record<string, unknown>, expectedVersion: number) {
  const cur = await one(db, 'select r.* from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1 for update of l', [listingId]);
  if (!cur) throw new HttpError(404, 'Listing not found.');
  if (cur.version !== expectedVersion) throw new HttpError(409, 'This listing changed in another window. Reload to see the latest facts.');
  const facts = { ...cur.facts, ...cleanFacts(input) };
  for (const k of FACT_KEYS) if (input[k] === '' || input[k] === null) delete (facts as any)[k];
  const provenance = { ...cur.provenance };
  for (const k of FACT_KEYS) if (k in input && (facts as any)[k] !== cur.facts[k]) provenance[k] = (isFashion() ? 'entered by you' : 'entered by agent');
  const rev = await one(db, 'insert into listing_revisions(workspace_id, listing_id, version, facts, provenance) values ($1,$2,$3,$4,$5) returning id, version',
    [ws, listingId, cur.version + 1, facts, provenance]);
  await db.query(`update listings set current_revision_id = $1, title = $2, status = 'draft', updated_at = now() where id = $3`, [rev.id, titleOf(facts), listingId]);
  // Anything still scheduled was approved against the old facts: withdraw it before it can publish.
  const stale = await many(db, `select distinct c.id as campaign_id, c.run_id, p.slot from campaigns c join approvals a on a.campaign_id = c.id and a.status = 'active'
    join post_versions p on p.id = a.post_version_id join deliveries d on d.approval_id = a.id and d.status = 'scheduled' where c.listing_id = $1`, [listingId]);
  for (const s of stale) await invalidateSlot(db, ws, s.campaign_id, s.slot, 'The listing facts changed after approval.');
  for (const runId of new Set(stale.map((s) => s.run_id as string))) {
    await notify(db, ws, { kind: 'facts_changed', subjectType: 'run', subjectId: runId, periodKey: String(rev.version), title: `Scheduled posts for ${titleOf(facts)} were stopped`, body: 'The listing facts changed. Cancel that run and launch again so the posts match.', link: `/runs/${runId}` });
  }
  await audit(db, ws, { type: 'user', id: userId }, 'listing.facts_changed', listingId, { version: rev.version });
  await emit(db, ws, 'listing.updated', { listingId });
  return { version: rev.version as number };
}

export async function verifyListing(db: Db, ws: string, userId: string, listingId: string, rightsConfirmed: boolean) {
  const cur = await one(db, 'select r.id, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1 for update of l', [listingId]);
  if (!cur) throw new HttpError(404, 'Listing not found.');
  const missing = pack().required.filter((k) => cur.facts[k] === undefined);
  if (missing.length) throw new HttpError(422, `Add the ${missing.map((k) => pack().facts.find((x) => x.key === k)?.label.toLowerCase() ?? k).join(' and ')} before confirming.`);
  const photos = await one(db, `select count(*)::int as n from assets where listing_id = $1 and kind = 'photo'`, [listingId]);
  if (photos.n > 0 && !rightsConfirmed) throw new HttpError(422, 'Confirm that you have the right to use these photos.');
  await db.query('update listing_revisions set verified_at = now(), verified_by = $1, rights_confirmed = $2 where id = $3', [userId, rightsConfirmed, cur.id]);
  await db.query(`update listings set status = 'verified', updated_at = now() where id = $1`, [listingId]);
  await db.query(`update assets set rights = 'agent_confirmed' where listing_id = $1 and kind = 'photo'`, [listingId]);
  await audit(db, ws, { type: 'user', id: userId }, 'listing.verified', listingId, { revision: cur.id, rightsConfirmed });
  await emit(db, ws, 'listing.updated', { listingId });
  // Runs that were waiting on verification pick up from here.
  for (const r of await many(db, `select id from workflow_runs where listing_id = $1 and status = 'needs_input'`, [listingId])) {
    await db.query(`update workflow_runs set status = 'running', next_action = null, updated_at = now() where id = $1`, [r.id]);
    await enqueue(db, 'run_step', { workspaceId: ws, runId: r.id }, { jobKey: `run:${r.id}` });
  }
}

export async function getListing(db: Db, listingId: string) {
  const l = await one(db, `select l.id, l.title, l.status, l.source_url, l.created_at, r.id as revision_id, r.version, r.facts, r.provenance, r.verified_at, r.rights_confirmed
    from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1`, [listingId]);
  if (!l) throw new HttpError(404, 'Listing not found.');
  const photos = await many(db, `select id, object_key, alt_text, rights, width, height from assets where listing_id = $1 and kind = 'photo' order by position`, [listingId]);
  const runs = await many(db, `select id, status, paused, created_at, updated_at from workflow_runs where listing_id = $1 and definition = 'listing_launch' order by created_at desc limit 10`, [listingId]);
  return { ...l, runs, photos: await Promise.all(photos.map(async (p) => ({ id: p.id, altText: p.alt_text, rights: p.rights, width: p.width, height: p.height, url: await storage.signedUrl(p.object_key, 3600) }))) };
}

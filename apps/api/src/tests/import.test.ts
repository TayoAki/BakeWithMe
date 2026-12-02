import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { closePools, one, withWorkspace } from '../db.js';
import { getListing, importFromUrl } from '../modules/listings.js';
import { makeWorkspace, photo } from './helpers.js';

let server: Server, base: string;
beforeAll(async () => {
  const jpg = await photo(4);
  server = createServer((req, res) => {
    if (req.url === '/front.jpg') { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(jpg); }
    if (req.url === '/gone') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html><head><title>48 Birch Lane, Dallas TX | 4 beds 3 baths | $910,000</title>
      <meta property="og:image" content="/front.jpg"><meta property="og:image" content="/missing.jpg">
      <meta property="og:description" content="2,400 sq ft with a pool."></head></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => { server.close(); await closePools(); });

describe('listing import by link', () => {
  it('refuses private addresses unless explicitly allowed', async () => {
    const w = await makeWorkspace();
    delete process.env.ALLOW_PRIVATE_FETCH;
    await expect(withWorkspace(w.ws, (db) => importFromUrl(db, w.ws, w.userId, `${base}/listing/48`))).rejects.toThrow(/cannot be reached/);
    await expect(withWorkspace(w.ws, (db) => importFromUrl(db, w.ws, w.userId, 'file:///etc/passwd'))).rejects.toThrow(/http and https/);
  });
  it('imports facts and photos once, records the source, and meters the fetch', async () => {
    const w = await makeWorkspace();
    process.env.ALLOW_PRIVATE_FETCH = '1';
    const r = await withWorkspace(w.ws, (db) => importFromUrl(db, w.ws, w.userId, `${base}/listing/48`));
    expect(r).toMatchObject({ created: true, photos: 1, missing: [] });
    const l = await withWorkspace(w.ws, (db) => getListing(db, r.listingId));
    expect(l).toMatchObject({ title: '48 Birch Lane', status: 'draft', facts: { price: 910000, beds: 4, baths: 3, sqft: 2400 } });
    expect(l.provenance._source).toBe(`${base}/listing/48`);
    expect(l.photos[0].rights).toBe('unconfirmed');
    const again = await withWorkspace(w.ws, (db) => importFromUrl(db, w.ws, w.userId, `${base}/listing/48/`));
    expect(again).toMatchObject({ listingId: r.listingId, created: false });
    const usage = await withWorkspace(w.ws, (db) => one(db, `select count(*)::int as n from usage_entries where kind = 'source_fetch'`));
    expect(usage.n).toBe(1);
    await expect(withWorkspace(w.ws, (db) => importFromUrl(db, w.ws, w.userId, `${base}/gone`))).rejects.toThrow(/answered with 404/);
    delete process.env.ALLOW_PRIVATE_FETCH;
  });
});

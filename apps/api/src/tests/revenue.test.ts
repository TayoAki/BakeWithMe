import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { encryptToken } from '../lib/crypto.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { CAMPAIGN, attribute, postValue, setSaleRate, stampLinks, syncOrders } from '../modules/revenue.js';
import type { StoreOrder } from '../providers/stores.js';
import { makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
const order = (id: string, total: number, extra: Partial<StoreOrder> = {}): StoreOrder => ({ externalId: id, total, currency: 'USD', placedAt: new Date(Date.now() - 3600_000).toISOString(), coupons: [], utmSource: '', utmCampaign: '', utmContent: '', referrer: '', productIds: [], ...extra });

describe('what each post is worth', () => {
  it('marks only links to the owner\'s own store, once, and never breaks the length limit', () => {
    const hosts = ['nyonicouture.com'];
    const out = stampLinks('You can see it here: https://www.nyonicouture.com/product/gold-tux/. Or read https://example.com/a', hosts, 'c_POST1');
    expect(out).toContain(`https://www.nyonicouture.com/product/gold-tux/?utm_source=instagram&utm_medium=social&utm_campaign=${CAMPAIGN}&utm_content=c_POST1.`);
    expect(out).toContain('https://example.com/a');
    expect(stampLinks(out, hosts, 'c_OTHER')).toBe(out);
    expect(stampLinks('See https://nyonicouture.com/p', [], 'dm')).toBe('See https://nyonicouture.com/p');
    const long = `${'x'.repeat(970)} https://nyonicouture.com/p`;
    expect(stampLinks(long, hosts, 'dm', 1000)).toBe(long);
  });

  it('ties an order to Instagram only on evidence: a marked link, the coupon, or Instagram as the source', () => {
    expect(attribute(order('1', 100, { utmCampaign: CAMPAIGN, utmContent: 'c_POST1', utmSource: 'instagram' }), '')).toEqual({ source: 'link', postRef: 'POST1' });
    expect(attribute(order('2', 100, { utmCampaign: CAMPAIGN, utmContent: 'dm' }), '')).toEqual({ source: 'link', postRef: null });
    expect(attribute(order('3', 100, { coupons: ['welcome10'] }), 'WELCOME10')).toEqual({ source: 'coupon', postRef: null });
    expect(attribute(order('4', 100, { utmSource: 'ig' }), '')).toEqual({ source: 'instagram', postRef: null });
    expect(attribute(order('5', 100, { referrer: 'https://l.instagram.com/' }), '')).toEqual({ source: 'instagram', postRef: null });
    expect(attribute(order('6', 100, { utmSource: 'google', coupons: ['other'] }), 'WELCOME10')).toBeNull();
    expect(attribute(order('7', 100, { utmSource: '(direct)' }), '')).toBeNull();
  });

  it('counts interested people per post, estimates from the product price and the expected share, and adds real orders', async () => {
    const w = await makeWorkspace();
    const l = await makeListing(w, { verify: true });
    const say = (id: string, from: string, body: string, post: string) => ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${id}_${w.accountId}`, w.accountId, 'comment', post, from, body]);
    await say('c1', 'maya', 'How much is this?', 'POSTA'); await say('c2', 'maya', 'And do you ship?', 'POSTA'); await say('c3', 'theo', 'I want to buy this, where can I order?', 'POSTA'); await say('c4', 'lena', 'Beautiful', 'POSTA');
    await say('c5', 'omar', 'So nice', 'POSTB');
    await syncWorkspaceInbox(w.ws);
    await ownerPool.query(`update inbox_items set external_ref = case when from_handle = 'omar' then 'POSTB' else 'POSTA' end where workspace_id = $1`, [w.ws]);
    await withWorkspace(w.ws, (db) => db.query('insert into post_links(workspace_id, external_ref, listing_id, created_by) values ($1,$2,$3,$4)', [w.ws, 'POSTA', l, w.userId]));
    const store = (await ownerPool.query(`insert into store_connections(workspace_id, platform, account_ref, store_name, store_url, credentials_enc, currency) values ($1,'woocommerce','shop.example','Shop','https://shop.example',$2,'USD') returning id`,
      [w.ws, encryptToken(JSON.stringify({ url: 'https://shop.example', key: 'ck_x', secret: 'cs_x' }))])).rows[0].id as string;
    const r = await syncOrders(w.ws, store, async () => [order('900', 725000, { utmCampaign: CAMPAIGN, utmContent: 'c_POSTA' }), order('901', 50, { utmSource: 'ig' }), order('902', 999, { utmSource: 'google' })]);
    expect(r).toMatchObject({ read: 3, kept: 2 });
    // Reading the same orders again changes nothing.
    await syncOrders(w.ws, store, async () => [order('900', 725000, { utmCampaign: CAMPAIGN, utmContent: 'c_POSTA' })]);
    await withWorkspace(w.ws, (db) => setSaleRate(db, w.ws, w.userId, { rate: 10 }));
    const v = await withWorkspace(w.ws, (db) => postValue(db, w.ws, 30));
    const a = v.posts.find((p) => p.ref === 'POSTA')!, b = v.posts.find((p) => p.ref === 'POSTB')!;
    // Maya asked twice and counts once; Lena's praise is not interest.
    expect(a).toMatchObject({ comments: 4, people: 3, interested: 2, ready: 2, price: 725000, potential: 1450000, estimate: 145000, sold: 725000, orders: 1 });
    expect(b).toMatchObject({ interested: 0, listingId: null, potential: null, estimate: null, sold: 0 });
    expect(v.totals).toMatchObject({ sold: 725050, orders: 2, byLink: 725000, otherInstagram: 50, unmatched: 1 });
    expect(v.rate).toBe(10);
    // No customer details are kept with an order.
    const cols = (await ownerPool.query(`select column_name from information_schema.columns where table_name = 'store_orders'`)).rows.map((x) => x.column_name);
    expect(cols.some((c: string) => /name|email|phone|address/.test(c))).toBe(false);
  });
});

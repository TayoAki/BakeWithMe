// What each post is worth. Two numbers, kept apart: an estimate (people who showed interest under a post, times the
// price of the product it is about, times the share the owner expects to buy) and real orders from the connected
// store that came from Instagram. A real order is tied to one post only when the buyer followed a link sent in a
// reply about that post; otherwise it counts for Instagram as a whole.
import { z } from 'zod';
import { audit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { decryptToken } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { wooOrders, type StoreOrder, type WooCreds } from '../providers/stores.js';
import { getCapture } from './capture.js';
import { storeKey } from './stores.js';
import { averagePrice, kindShown } from './leadValue.js';

export const CAMPAIGN = 'ig_replies';
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

/** Marks links to the owner's own store in an outgoing reply, so an order that follows can be traced to the post. */
export function stampLinks(text: string, storeHosts: string[], content: string, limit = 1000): string {
  if (!storeHosts.length) return text;
  const out = text.replace(/https?:\/\/[^\s<>"')]+/g, (raw) => {
    const tail = raw.match(/[.,!?;:]+$/)?.[0] ?? '', link = tail ? raw.slice(0, -tail.length) : raw;
    let u: URL; try { u = new URL(link); } catch { return raw; }
    if (!storeHosts.includes(u.hostname.replace(/^www\./, '').toLowerCase()) || [...u.searchParams.keys()].some((k) => k.startsWith('utm_'))) return raw;
    u.searchParams.set('utm_source', 'instagram'); u.searchParams.set('utm_medium', 'social'); u.searchParams.set('utm_campaign', CAMPAIGN); u.searchParams.set('utm_content', content);
    return u.toString() + tail;
  });
  return out.length <= limit ? out : text;
}
export const storeHosts = async (db: Db) => (await many(db, `select store_url from store_connections where state = 'active' and store_url is not null`)).map((r) => hostOf(r.store_url as string)).filter(Boolean);

/** Where an order came from, or null when nothing ties it to Instagram. */
export function attribute(o: StoreOrder, coupon: string): { source: 'link' | 'coupon' | 'instagram'; postRef: string | null } | null {
  if (o.utmCampaign === CAMPAIGN) return { source: 'link', postRef: /^c_[\w.:-]{3,120}$/.test(o.utmContent) ? o.utmContent.slice(2) : null };
  if (coupon && o.coupons.includes(coupon.toLowerCase())) return { source: 'coupon', postRef: null };
  if (/^(ig|instagram|l\.instagram\.com|instagram\.com)$/.test(o.utmSource) || /(^|\.)instagram\.com/.test(o.referrer)) return { source: 'instagram', postRef: null };
  return null;
}

/** Reads new paid orders from a connected WooCommerce store and keeps the ones that came from Instagram. */
export async function syncOrders(ws: string, storeId: string, orders: (c: WooCreds, after: string) => Promise<StoreOrder[]> = wooOrders) {
  const c = await withWorkspace(ws, (db) => one(db, `select * from store_connections where id = $1 and state = 'active'`, [storeId]));
  if (!c) throw new HttpError(404, 'Store not found.');
  if (c.platform !== 'woocommerce') return { read: 0, kept: 0, supported: false };
  const creds = JSON.parse(decryptToken(c.credentials_enc as string)) as WooCreds;
  // The first look goes back 90 days; later looks overlap by a day so nothing between two runs is missed.
  const after = new Date(c.orders_synced_at ? new Date(c.orders_synced_at as string).getTime() - 86400_000 : Date.now() - 90 * 86400_000).toISOString().slice(0, 19);
  const found = await orders(creds, after);
  return withWorkspace(ws, async (db) => {
    const coupon = (await getCapture(db, ws)).coupon.code;
    let kept = 0;
    for (const o of found) {
      const a = attribute(o, coupon);
      if (!a) continue;
      const r = await db.query(`insert into store_orders(workspace_id, connection_id, external_id, total, currency, placed_at, source, post_ref, product_keys) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        on conflict (connection_id, external_id) do update set total = excluded.total, source = excluded.source, post_ref = excluded.post_ref`,
        [ws, storeId, o.externalId, o.total, o.currency ?? c.currency ?? null, o.placedAt, a.source, a.postRef, o.productIds.map((id) => storeKey(c as { platform: string; account_ref: string }, id))]);
      kept += r.rowCount ?? 0;
    }
    await db.query('update store_connections set orders_synced_at = now() where id = $1', [storeId]);
    return { read: found.length, kept, supported: true };
  });
}
export async function syncAllOrders() {
  const rows = (await ownerPool.query(`select id, workspace_id from store_connections where state = 'active' and platform = 'woocommerce' and (orders_synced_at is null or orders_synced_at < now() - interval '3 hours') limit 200`)).rows;
  for (const r of rows) await syncOrders(r.workspace_id, r.id).catch((e) => console.warn(JSON.stringify({ level: 'warn', kind: 'order_sync_failed', storeId: r.id, error: String((e as Error)?.message ?? e).slice(0, 200) })));
}
export async function syncWorkspaceOrders(ws: string) {
  const stores = await withWorkspace(ws, (db) => many(db, `select id from store_connections where state = 'active' and platform = 'woocommerce'`));
  let read = 0, kept = 0; const failed: string[] = [];
  for (const s of stores) { try { const r = await syncOrders(ws, s.id as string); read += r.read; kept += r.kept; } catch (e) { failed.push(String((e as Error).message).slice(0, 160)); } }
  return { stores: stores.length, read, kept, failed };
}

export async function setSaleRate(db: Db, ws: string, userId: string, raw: unknown) {
  const b = z.object({ rate: z.number().min(0).max(100) }).parse(raw);
  await db.query('update workspaces set sale_rate = $2 where id = $1', [ws, b.rate]);
  await audit(db, ws, { type: 'user', id: userId }, 'insights.sale_rate_set', ws, { rate: b.rate });
  return { rate: b.rate };
}

/** Each post people commented on: who showed interest, what that could be worth, and what was really sold. */
export async function postValue(db: Db, ws: string, days: number) {
  const d = Math.max(1, Math.min(90, Math.floor(days)));
  const w = await one(db, 'select sale_rate from workspaces where id = $1', [ws]);
  const rate = Number(w?.sale_rate ?? 5);
  const store = await one(db, `select platform, currency, orders_synced_at as "syncedAt" from store_connections where state = 'active' order by created_at limit 1`);
  // Interest is counted in people, not comments: one person asking three times is one possible sale.
  const rows = await many(db, `
    with c as (
      select i.external_ref as ref, max(i.context) as caption, mode() within group (order by i.listing_id) as seen_listing,
        count(*)::int as comments, count(distinct lower(i.from_handle))::int as people,
        count(distinct lower(i.from_handle)) filter (where i.tags && array['buying_interest','price','sizing']::text[])::int as interested,
        count(distinct lower(i.from_handle)) filter (where 'buying_interest' = any(i.tags))::int as ready,
        count(distinct lower(i.from_handle)) filter (where i.tags && array['buying_interest','price','sizing']::text[] and i.status in ('new','drafted','failed'))::int as waiting
      from inbox_items i where i.kind = 'comment' and i.external_ref is not null and i.intent is distinct from 'spam' and i.received_at > now() - make_interval(days => $1) group by 1)
    select c.*, x.listing_id, l.title as product, (select pl.auto from post_links pl where pl.external_ref = c.ref) as auto,
      (select jsonb_build_object('listingId', ps.listing_id, 'product', sl.title, 'confidence', ps.confidence, 'reason', ps.reason, 'saw', ps.saw) from post_suggestions ps left join listings sl on sl.id = ps.listing_id where ps.external_ref = c.ref) as suggestion, nullif(regexp_replace(coalesce(r.facts->>'price', ''), '[^0-9.]', '', 'g'), '')::numeric as price,
      coalesce((select sum(o.total) from store_orders o where o.post_ref = c.ref and o.placed_at > now() - make_interval(days => $1)), 0)::float as sold,
      (select count(*)::int from store_orders o where o.post_ref = c.ref and o.placed_at > now() - make_interval(days => $1)) as orders
    from c cross join lateral (select coalesce((select pl.listing_id from post_links pl where pl.external_ref = c.ref),
        (select ca.listing_id from deliveries dv join post_versions pv on pv.id = dv.post_version_id join campaigns ca on ca.id = pv.campaign_id where dv.provider_media_id = c.ref limit 1), c.seen_listing) as listing_id) x
      left join listings l on l.id = x.listing_id left join listing_revisions r on r.id = l.current_revision_id
    order by (c.interested * coalesce(nullif(regexp_replace(coalesce(r.facts->>'price', ''), '[^0-9.]', '', 'g'), '')::numeric, 0)) desc, c.comments desc limit 25`, [d]);
  // A post tied to no product is valued by the kind of piece it shows, at the average price of that kind.
  const kinds = new Map<string, { kind: string; average: number; n: number } | null>();
  for (const p of rows) if (!p.listing_id || p.price === null) { const kind = await kindShown(db, p.ref as string); const a = kind ? await averagePrice(db, kind) : null; kinds.set(p.ref as string, kind && a ? { kind, ...a } : null); }
  const posts = rows.map((p) => { const k = kinds.get(p.ref as string) ?? null; const price = p.price !== null && p.listing_id ? Number(p.price) : k ? k.average : null; return { priceBasis: p.price !== null && p.listing_id ? 'product' as const : k ? 'kind' as const : null, kind: k ? { name: k.kind, average: k.average, n: k.n } : null, ref: p.ref as string, caption: p.caption as string | null, listingId: p.listing_id as string | null, product: p.product as string | null, price,
    matchedBy: p.listing_id ? (p.auto === true ? 'auto' : p.auto === false ? 'you' : 'post') : null, suggestion: (p.suggestion ?? null) as { listingId: string | null; product: string | null; confidence: number; reason: string; saw: string } | null,
    comments: p.comments as number, people: p.people as number, interested: p.interested as number, ready: p.ready as number, waiting: p.waiting as number,
    // If everyone who showed interest bought one, and what the owner's expected share of them comes to.
    potential: price === null ? null : Math.round(p.interested * price), estimate: price === null ? null : Math.round(p.interested * price * rate) / 100, sold: Number(p.sold), orders: p.orders as number }; });
  const o = await one(db, `select coalesce(sum(total), 0)::float as total, count(*)::int as n, coalesce(sum(total) filter (where source = 'link'), 0)::float as link, coalesce(sum(total) filter (where source = 'coupon'), 0)::float as coupon,
    coalesce(sum(total) filter (where source = 'instagram'), 0)::float as other from store_orders where placed_at > now() - make_interval(days => $1)`, [d]);
  const pipe = await one(db, `select coalesce(sum(value) filter (where status in ('new','contacted','qualified')), 0)::float as open, count(*) filter (where status in ('new','contacted','qualified'))::int as n, coalesce(sum(value) filter (where status = 'won'), 0)::float as won
    from leads where source in ('dm','comment') and created_at > now() - make_interval(days => $1)`, [d]);
  return { days: d, rate, pipeline: { open: pipe.open as number, leads: pipe.n as number, won: pipe.won as number }, currency: (store?.currency as string) ?? 'USD', store: store ? { platform: store.platform as string, orders: store.platform === 'woocommerce', syncedAt: store.syncedAt as string | null } : null,
    totals: { estimate: Math.round(posts.reduce((a, p) => a + (p.estimate ?? 0), 0)), potential: posts.reduce((a, p) => a + (p.potential ?? 0), 0), sold: o.total as number, orders: o.n as number, byLink: o.link as number, byCoupon: o.coupon as number, otherInstagram: o.other as number,
      unmatched: posts.filter((p) => !p.listingId).length, unvalued: posts.filter((p) => p.price === null).length }, posts };
}

/** One post, opened up: every comment on it with what it is, the leads it produced, the product it is tied to and what was sold from it. */
export async function postDetail(db: Db, ws: string, ref: string) {
  const comments = await many(db, `select i.id, i.from_handle as "from", i.body, i.received_at as "receivedAt", i.status, i.tags, i.sentiment, i.reply_text as "replyText", i.replied_at as "repliedAt", i.context,
      (select ld.id from leads ld where ld.inbox_item_id = i.id limit 1) as "leadId", (select ld.value::float from leads ld where ld.inbox_item_id = i.id limit 1) as "leadValue"
    from inbox_items i where i.external_ref = $1 and i.kind = 'comment' order by ('buying_interest' = any(i.tags)) desc, (i.status in ('new','drafted','failed')) desc, i.received_at desc limit 300`, [ref]);
  if (!comments.length) throw new HttpError(404, 'That post has no comments here.');
  const tie = await one(db, `select x.listing_id as "listingId", l.title as product, nullif(regexp_replace(coalesce(r.facts->>'price', ''), '[^0-9.]', '', 'g'), '')::float as price, (select pl.auto from post_links pl where pl.external_ref = $1) as auto,
      exists(select 1 from deliveries d where d.provider_media_id = $1) as "madeHere"
    from (select coalesce((select pl.listing_id from post_links pl where pl.external_ref = $1), (select ca.listing_id from deliveries dv join post_versions pv on pv.id = dv.post_version_id join campaigns ca on ca.id = pv.campaign_id where dv.provider_media_id = $1 limit 1)) as listing_id) x
      left join listings l on l.id = x.listing_id left join listing_revisions r on r.id = l.current_revision_id`, [ref]);
  const sg = await one(db, `select ps.listing_id as "listingId", l.title as product, ps.confidence::float as confidence, ps.reason, ps.saw from post_suggestions ps left join listings l on l.id = ps.listing_id where ps.external_ref = $1`, [ref]);
  const orders = await one(db, `select coalesce(sum(total), 0)::float as sold, count(*)::int as n from store_orders where post_ref = $1`, [ref]);
  const leads = await one(db, `select count(*)::int as n, coalesce(sum(ld.value), 0)::float as value from leads ld join inbox_items i on i.id = ld.inbox_item_id where i.external_ref = $1 and ld.status in ('new','contacted','qualified')`, [ref]);
  const w = await one(db, 'select sale_rate from workspaces where id = $1', [ws]);
  const people = new Set(comments.map((c) => String(c.from).toLowerCase())), interested = new Set(comments.filter((c) => (c.tags as string[] ?? []).some((t) => ['buying_interest', 'price', 'sizing'].includes(t))).map((c) => String(c.from).toLowerCase()));
  const shown = tie?.listingId && tie.price !== null ? null : await kindShown(db, ref), avg = shown ? await averagePrice(db, shown) : null;
  const price = tie?.listingId && tie.price !== null ? (tie.price as number) : avg ? avg.average : null, rate = Number(w?.sale_rate ?? 5);
  const byTag: Record<string, number> = {};
  for (const c of comments) for (const t of (c.tags as string[] ?? [])) byTag[t] = (byTag[t] ?? 0) + 1;
  return { ref, caption: (comments.find((c) => c.context)?.context as string | null) ?? null, product: tie?.listingId ? { listingId: tie.listingId as string, title: tie.product as string, price, matchedBy: tie.madeHere ? 'post' : tie.auto ? 'auto' : 'you' } : null, suggestion: sg ?? null,
    kind: shown && avg ? { name: shown, average: avg.average, n: avg.n } : null,
    numbers: { comments: comments.length, people: people.size, interested: interested.size, waiting: comments.filter((c) => ['new', 'drafted', 'failed'].includes(String(c.status))).length, rate,
      potential: price === null ? null : Math.round(interested.size * price), estimate: price === null ? null : Math.round(interested.size * price * rate) / 100, leads: leads.n as number, leadValue: leads.value as number, sold: orders.sold as number, orders: orders.n as number },
    byTag: Object.entries(byTag).map(([tag, n]) => ({ tag, n })).sort((a, b) => b.n - a.n), comments: comments.map(({ context, ...c }) => c) };
}

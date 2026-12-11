// Leads from Instagram engagement, each with what the sale could be worth. A comment or message that shows buying
// interest becomes a lead without anyone pressing a button. Its value is the price of the product the post is
// about; when the post is tied to no product, it is the average price of the kind of piece the person named.
import { emit, many, one, withWorkspace, type Db } from '../db.js';
import { balksAtPrice, wantsText } from './inbox.js';

/** Kinds of piece a shopper names, each with the words that count as naming it. Longer names first. */
const KINDS: [string, RegExp][] = [
  ['pocket square', /\bpocket\s?squares?\b/], ['tuxedo', /\b(tux|tuxedo|tuxedos)\b/], ['three-piece suit', /\b(three|3)[- ]piece\b/], ['suit', /\bsuits?\b/], ['blazer', /\bblazers?\b/], ['overcoat', /\b(overcoat|top ?coat|trench)s?\b/],
  ['jacket', /\bjackets?\b/], ['shirt', /\bshirts?\b/], ['tie', /(?<!black[- ])\b(neck-?)?ties?\b/], ['pants', /\b(pants|trousers|slacks)\b/], ['sweatsuit', /\b(sweatsuit|tracksuit)s?\b/], ['vest', /\b(vest|waistcoat)s?\b/], ['shoes', /\bshoes?\b/], ['senator set', /\b(senator|kaftan)\b/],
];
const NOT_A_PRODUCT = /alteration|alterations|express service|extress|membership|hem\b/i;
/** The piece named first is the one meant: "sweatsuit, long sleeves, pants" is a sweatsuit, and "suit, pocket square" is a suit. At the same spot the longer name wins. */
export function kindNamed(text: string): string | null {
  const t = text.toLowerCase();
  let best: { kind: string; at: number; len: number } | null = null;
  for (const [kind, re] of KINDS) { const m = re.exec(t); if (m && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { kind, at: m.index, len: m[0].length }; }
  return best?.kind ?? null;
}
const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };

/** The average price of the catalogue's pieces of one kind, leaving out services. Null when there are none. */
export async function averagePrice(db: Db, kind: string): Promise<{ average: number; n: number } | null> {
  const re = KINDS.find(([k]) => k === kind)?.[1];
  if (!re) return null;
  const rows = await many(db, `select l.title, r.facts->>'price' as price from listings l join listing_revisions r on r.id = l.current_revision_id where l.title <> '' limit 2000`);
  // "Suit" must not sweep in sweatsuits, and a tuxedo shirt is a shirt.
  const prices = rows.filter((r) => re.test(String(r.title).toLowerCase()) && !NOT_A_PRODUCT.test(String(r.title)) && (kind !== 'tuxedo' || !/\b(shirt|pant|pants)\b/i.test(String(r.title)))).map((r) => num(r.price)).filter((n): n is number => n !== null);
  return prices.length ? { average: Math.round((prices.reduce((a, b) => a + b, 0) / prices.length) * 100) / 100, n: prices.length } : null;
}

/** The kind of piece a post shows, from what was seen in its picture, else from its caption. */
export async function kindShown(db: Db, ref: string): Promise<string | null> {
  const s = await one(db, `select ps.saw, ps.reason, (select max(i.context) from inbox_items i where i.external_ref = $1) as caption from (select $1::text as ref) x left join post_suggestions ps on ps.external_ref = x.ref`, [ref]);
  return kindNamed(String(s?.saw ?? '')) ?? kindNamed(String(s?.reason ?? '')) ?? kindNamed(String(s?.caption ?? ''));
}
/** What one interested comment or message could be worth, and on what basis. */
export async function valueFor(db: Db, item: { body: string; listing_id: string | null; external_ref: string | null; kind: string }): Promise<{ listingId: string | null; value: number | null; basis: string | null }> {
  const tied = item.kind === 'comment' && item.external_ref ? await one(db, `select coalesce((select pl.listing_id from post_links pl where pl.external_ref = $1),
    (select ca.listing_id from deliveries dv join post_versions pv on pv.id = dv.post_version_id join campaigns ca on ca.id = pv.campaign_id where dv.provider_media_id = $1 limit 1)) as id`, [item.external_ref]) : null;
  const listingId = (tied?.id as string | null) ?? item.listing_id;
  const named = kindNamed(item.body);
  if (listingId) {
    const p = await one(db, `select l.title, r.facts->>'price' as price from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1`, [listingId]);
    // Someone asking for "this shirt" under a post about a suit means the shirt: the kind they named wins when the product is another kind.
    const sameKind = !named || kindNamed(String(p?.title ?? '')) === named;
    if (p && num(p.price) !== null && sameKind) return { listingId, value: num(p.price), basis: `Price of ${p.title}` };
  }
  if (named) { const a = await averagePrice(db, named); if (a) return { listingId: null, value: a.average, basis: `Average of your ${a.n} ${named} ${a.n === 1 ? 'price' : 'prices'}` }; }
  // Nothing named and no product tied: a custom piece. What the post shows says what kind it is.
  const shown = item.kind === 'comment' && item.external_ref ? await kindShown(db, item.external_ref) : null;
  if (shown) { const a = await averagePrice(db, shown); if (a) return { listingId: null, value: a.average, basis: `The post shows a ${shown}: average of your ${a.n} ${shown} ${a.n === 1 ? 'price' : 'prices'}` }; }
  return { listingId: listingId ?? null, value: null, basis: null };
}

/** Turns every interested comment and message without a lead into one, and refreshes the value of open leads made this way. */
export async function autoLeads(ws: string) {
  return withWorkspace(ws, async (db) => {
    const fresh = await many(db, `select i.* from inbox_items i where 'buying_interest' = any(i.tags) and i.intent is distinct from 'spam' and i.from_handle <> '' and i.received_at > now() - interval '400 days'
      and not exists (select 1 from leads ld where ld.inbox_item_id = i.id)
      and not exists (select 1 from leads ld where lower(ld.handle) = lower(i.from_handle) and ld.status in ('new','contacted','qualified') and ld.created_at > now() - interval '30 days' and ld.listing_id is not distinct from i.listing_id)
      order by i.received_at limit 100`);
    // Leads made earlier from a comment that only balks at the price are withdrawn, unless someone has already worked them.
    for (const ld of await many(db, `select ld.id, i.id as item, i.body from leads ld join inbox_items i on i.id = ld.inbox_item_id where ld.auto and ld.status = 'new'`)) {
      if (wantsText(String(ld.body))) continue;
      // Not a wish to buy: an objection to the price becomes a complaint, anything else simply stops counting as interest.
      await db.query('delete from leads where id = $1', [ld.id]);
      if (balksAtPrice(String(ld.body))) await db.query(`update inbox_items set tags = array_append(array_remove(array_remove(tags, 'buying_interest'), 'complaint'), 'complaint'), sentiment = 'negative' where id = $1`, [ld.item]);
      else await db.query(`update inbox_items set tags = array_remove(tags, 'buying_interest') where id = $1`, [ld.item]);
    }
    let created = 0;
    const seen = new Set<string>();
    for (const item of fresh) {
      if (balksAtPrice(String(item.body))) { await db.query(`update inbox_items set tags = array_append(array_remove(array_remove(tags, 'buying_interest'), 'complaint'), 'complaint'), sentiment = 'negative' where id = $1`, [item.id]); continue; }
      if (!wantsText(String(item.body))) { await db.query(`update inbox_items set tags = array_remove(tags, 'buying_interest') where id = $1`, [item.id]); continue; }
      // One person asking twice in one batch is still one lead.
      const key = `${String(item.from_handle).toLowerCase()}|${item.listing_id ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const v = await valueFor(db, item);
      await db.query(`insert into leads(workspace_id, source, listing_id, inbox_item_id, handle, name, message, follow_up_at, value, value_basis, auto, created_at) values ($1,$2,$3,$4,$5,$6,$7, now(), $8, $9, true, $10)`,
        [ws, item.kind, v.listingId, item.id, item.from_handle, `@${item.from_handle}`, String(item.body).slice(0, 1000), v.value, v.basis, item.received_at]);
      created++;
    }
    // A post matched to a product after its lead was made gives the lead a firmer value.
    let revalued = 0;
    for (const ld of await many(db, `select ld.id, ld.value, ld.value_basis, i.body, i.listing_id, i.external_ref, i.kind from leads ld join inbox_items i on i.id = ld.inbox_item_id where ld.auto and ld.status in ('new','contacted','qualified') limit 300`)) {
      const v = await valueFor(db, ld as { body: string; listing_id: string | null; external_ref: string | null; kind: string });
      if (v.value !== null && (Number(ld.value) !== v.value || ld.value_basis !== v.basis)) { await db.query('update leads set value = $2, value_basis = $3, listing_id = coalesce($4, listing_id) where id = $1', [ld.id, v.value, v.basis, v.listingId]); revalued++; }
    }
    if (created) await emit(db, ws, 'lead.created', {});
    return { created, revalued };
  });
}

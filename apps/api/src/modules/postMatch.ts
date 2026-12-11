// Matching a post to the product it shows. The post's caption, and its picture when one can be read, are
// described in plain words; the catalogue is narrowed to the products those words fit; and one is chosen, or none.
// A confident match ties the post to the product. Anything less is kept as a suggestion for a person to accept.
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { postPreview } from '../providers/outstand.js';
import { videoFrame } from '../lib/videoFrame.js';
import { storage } from '../lib/storage.js';
import { config } from '../config.js';

export const SURE = 0.8;
const STOP = new Set(['the', 'and', 'with', 'for', 'from', 'this', 'that', 'your', 'our', 'made', 'new', 'set', 'piece', 'copy', 'mens', 'men', 'luxury', 'custom', 'classic']);
/** The same thing is written many ways: "double-breasted", "Double Breast", "DB". One spelling each, so a caption and a product name can meet. */
const SAME: [RegExp, string][] = [[/\bdouble[- ]?breast(ed)?\b|\bdb\b/g, 'doublebreasted'], [/\b(three|3)[- ]?piece\b/g, 'threepiece'], [/\b(two|2)[- ]?piece\b/g, 'twopiece'], [/\btux\b/g, 'tuxedo'], [/\bgrey\b/g, 'gray'], [/\bpin[- ]?stripes?\b|\bpinstriped\b|\bstripes\b|\bstriped\b/g, 'stripe'],
  [/\bglen ?(check|plaid)\b|\bwindowpane\b|\bchecks?\b|\bchecked\b|\bplaid\b/g, 'plaid'], [/\bshirts\b/g, 'shirt'], [/\bsuits\b/g, 'suit'], [/\bblazers\b/g, 'blazer'], [/\btrousers\b|\bpant\b/g, 'pants'], [/\bsweat ?suits?\b|\btrack ?suits?\b/g, 'sweatsuit'], [/\bkaftans?\b|\bsenator( set)?\b/g, 'senator']];
const FAMILY: Record<string, string> = { noir: 'black', jet: 'black', obsidian: 'black', ivory: 'white', cream: 'white', bianco: 'white', navy: 'blue', midnight: 'blue', cobalt: 'blue', azure: 'blue', sapphire: 'blue', royal: 'blue', sky: 'blue', mocha: 'brown', espresso: 'brown', chocolate: 'brown', camel: 'brown', tan: 'brown', beige: 'brown', khaki: 'brown', sand: 'brown', taupe: 'brown', walnut: 'brown', bronze: 'brown',
  crimson: 'red', scarlet: 'red', burgundy: 'red', maroon: 'red', wine: 'red', ruby: 'red', olive: 'green', emerald: 'green', forest: 'green', sage: 'green', charcoal: 'gray', graphite: 'gray', silver: 'gray', slate: 'gray', plum: 'purple', mauve: 'purple', amethyst: 'purple', rose: 'pink', golden: 'gold', rust: 'orange' };
const tokens = (s: string) => {
  let t = s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 -]+/g, ' ');
  for (const [re, to] of SAME) t = t.replace(re, to);
  const words = t.replace(/-/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
  // A shade also counts as its colour: a "navy" post and a "Royal Blue" product are both blue.
  return [...new Set([...words, ...words.map((w) => FAMILY[w]).filter(Boolean)])];
};
export interface Candidate { id: string; title: string; category: string | null; colors: string | null; price: string | null }

/** The products whose names share the most words with what the post says and shows. Words every product shares (the brand's own name) count for nothing. */
export function shortlist(text: string, products: Candidate[], take = 16): (Candidate & { score: number })[] {
  const words = new Set(tokens(text));
  const common = new Map<string, number>();
  for (const p of products) for (const t of tokens(`${p.title} ${p.category ?? ''}`)) common.set(t, (common.get(t) ?? 0) + 1);
  const rare = (t: string) => (common.get(t) ?? 0) <= Math.max(3, products.length * 0.4);
  return products.map((p) => { const own = tokens(`${p.title} ${p.colors ?? ''} ${p.category ?? ''}`).filter(rare); const hit = own.filter((t) => words.has(t)); return { ...p, score: hit.length + (own.length && hit.length === tokens(p.title).filter(rare).length ? 1 : 0) }; })
    .filter((p) => p.score > 0).sort((a, b) => b.score - a.score).slice(0, take);
}

const COLOURS: Record<string, string> = { black: 'black', noir: 'black', jet: 'black', obsidian: 'black', white: 'white', ivory: 'white', cream: 'white', bianco: 'white', blue: 'blue', navy: 'blue', midnight: 'blue', cobalt: 'blue', azure: 'blue', sapphire: 'blue', royal: 'blue', sky: 'blue',
  brown: 'brown', mocha: 'brown', espresso: 'brown', chocolate: 'brown', camel: 'brown', tan: 'brown', beige: 'brown', khaki: 'brown', sand: 'brown', taupe: 'brown', walnut: 'brown', bronze: 'brown',
  red: 'red', crimson: 'red', scarlet: 'red', burgundy: 'red', maroon: 'red', wine: 'red', ruby: 'red', green: 'green', olive: 'green', emerald: 'green', forest: 'green', sage: 'green', grey: 'grey', gray: 'grey', charcoal: 'grey', graphite: 'grey', silver: 'grey', slate: 'grey',
  purple: 'purple', plum: 'purple', mauve: 'purple', amethyst: 'purple', pink: 'pink', rose: 'pink', gold: 'gold', golden: 'gold', yellow: 'gold', orange: 'orange', rust: 'orange' };
const colours = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).map((w) => COLOURS[w]).filter(Boolean));
/** Both name colours and share none. Silence on either side is not a clash. */
export function clash(post: string, product: string) { const a = colours(post), b = colours(product); return a.size > 0 && b.size > 0 && ![...a].some((c) => b.has(c)); }
const seen = z.object({ garment: z.string().max(120).catch(''), colors: z.array(z.string().max(30)).max(6).catch([]), details: z.array(z.string().max(40)).max(8).catch([]) });
const picked = z.object({ id: z.string().nullable().catch(null), confidence: z.number().min(0).max(1).catch(0), reason: z.string().max(200).catch('') });

/** Looks at one post and decides which product it shows. Saves the result; ties the post when sure. */
export async function matchPost(ws: string, userId: string | null, ref: string, opts: { force?: boolean } = {}) {
  const ctx = await withWorkspace(ws, async (db) => {
    if (await one(db, 'select 1 from deliveries where provider_media_id = $1', [ref])) return { done: 'made_here' as const };
    const link = await one(db, 'select listing_id, auto from post_links where external_ref = $1', [ref]);
    if (link && !link.auto) return { done: 'linked' as const };
    if (!opts.force && await one(db, 'select 1 from post_suggestions where external_ref = $1', [ref])) return { done: 'tried' as const };
    const item = await one(db, `select i.context, c.account_id, c.provider from inbox_items i join connections c on c.id = i.connection_id where i.external_ref = $1 and i.kind = 'comment' order by (i.context is not null) desc, i.received_at desc limit 1`, [ref]);
    const products = await many<Candidate>(db, `select l.id, l.title, r.facts->>'category' as category, r.facts->>'colors' as colors, r.facts->>'price' as price from listings l join listing_revisions r on r.id = l.current_revision_id where l.title <> '' order by l.updated_at desc limit 1500`);
    return { done: null, item, products };
  });
  if (ctx.done) return { ref, sawPicture: false, status: ctx.done, listingId: null as string | null, confidence: 0, reason: '' };
  if (!ctx.item) throw new HttpError(404, 'That post has no comments here yet.');
  const caption = (ctx.item.context as string | null) ?? '';
  // The post's own picture. A reel hands over a video, so one frame is taken from it. Nothing else on the post record (the account's avatar, say) is ever used.
  const media = ctx.item.provider === 'outstand' ? await postPreview(String(ctx.item.account_id), ref).catch(() => null) : null;
  const image = media?.mediaUrl ? (media.video ? await videoFrame(media.mediaUrl) : media.mediaUrl) : null;
  // What the post shows, in plain words. The picture matters most for clothes: captions rarely name the product.
  let saw = '';
  if (aiEnabled() && (image || caption)) {
    const r = await completeJson({ tier: 'fast', system: 'You describe the main product in an Instagram post from a clothing brand, from its picture and caption. Only what is visible or written: the kind of garment, its colours, and details such as fabric, pattern, lapel or cut. No guesses about brand or price.',
      task: 'Reply with {"garment":"...","colors":["..."],"details":["..."]}.', data: { caption: caption.slice(0, 600) }, schema: seen as unknown as z.ZodType<Record<string, unknown>>, maxTokens: 300, ...(image ? { images: [image] } : {}) }).catch(() => null);
    if (r) { const d = r.data as z.infer<typeof seen>; saw = [d.garment, ...d.colors, ...d.details].filter(Boolean).join(', ').slice(0, 300); await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'post_match_see', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd })); }
  }
  const short = shortlist(`${caption} ${saw}`, ctx.products!);
  let choice: { id: string | null; confidence: number; reason: string } = { id: null, confidence: 0, reason: short.length ? '' : 'Nothing in the catalogue fits what this post says or shows.' };
  // The picker is shown the post's picture beside each candidate's own photo. Without both, it can only suggest.
  const top = short.slice(0, 12), covers: { id: string; url: string }[] = [];
  if (image && aiEnabled()) {
    const keys = await withWorkspace(ws, (db) => many(db, `select distinct on (listing_id) listing_id, object_key from assets where kind = 'photo' and listing_id = any($1) order by listing_id, position`, [top.map((p) => p.id)]));
    for (const p of top) { const k = keys.find((x) => x.listing_id === p.id); if (k) covers.push({ id: p.id, url: await storage.signedUrl(k.object_key as string, 900) }); }
  }
  const visual = Boolean(image) && covers.length > 0;
  if (short.length) {
    const r = aiEnabled() ? await completeJson({ tier: 'escalation', system: `You decide which product from a short list an Instagram post is about.${visual ? ' The first picture is the Instagram post. Each picture after it is one product\'s own photo, in the order given under "photos". Choose a product only when its photo shows the same garment as the post: the same kind of piece, the same colour and the same pattern or fabric. A similar style in another colour or pattern is not a match, and neither is a different cut: single-breasted is not double-breasted, two-piece is not three-piece. When the caption names a colour or a cut, the product must agree with it.' : ' You have no product photos, only names, so you can never be sure: keep "confidence" at 0.7 or below.'} If two fit equally, or none fits, answer null. "confidence" is 0 to 1: above 0.8 only when garment, colour and pattern all match and no other product on the list does. A caption that only talks about the brand in general is about no product in particular.`,
      task: 'Reply with {"id":"<product id or null>","confidence":0-1,"reason":"one short sentence for the owner"}.', data: { caption: caption.slice(0, 600), picture: saw || null, products: (visual ? short.filter((p) => covers.some((c) => c.id === p.id)) : short).map((p) => ({ id: p.id, name: p.title, category: p.category, colors: p.colors })), ...(visual ? { photos: covers.map((c, n) => `picture ${n + 2} is ${c.id}`) } : {}) },
      schema: picked as unknown as z.ZodType<Record<string, unknown>>, maxTokens: 250, ...(config.matchModel ? { model: config.matchModel } : {}), ...(visual ? { images: [image!, ...covers.map((c) => c.url)] } : {}) }).catch(() => null) : null;
    if (r) { const d = r.data as z.infer<typeof picked>; choice = short.some((p) => p.id === d.id) ? { id: d.id, confidence: visual && covers.some((c) => c.id === d.id) ? d.confidence : Math.min(d.confidence, 0.7), reason: d.reason } : { id: null, confidence: 0, reason: d.reason || 'No product on the list fits clearly.' }; await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'post_match_pick', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd })); }
    // With no model, only a caption that names one product outright counts, and never as a sure match.
    else if (short[0].score >= 3 && (short.length === 1 || short[0].score > short[1].score)) choice = { id: short[0].id, confidence: 0.6, reason: 'The caption uses this product\'s name.' };
  }
  // A caption or picture that names one colour cannot be tied to a product named for another.
  const chosen = short.find((p) => p.id === choice.id);
  if (chosen && clash(`${caption} ${saw}`, `${chosen.title} ${chosen.colors ?? ''}`)) choice = { ...choice, confidence: Math.min(choice.confidence, 0.6), reason: `${choice.reason} The colours named do not agree, so check it.`.trim() };
  const sure = Boolean(choice.id) && choice.confidence >= SURE;
  await withWorkspace(ws, async (db) => {
    await db.query(`insert into post_suggestions(workspace_id, external_ref, listing_id, confidence, reason, saw) values ($1,$2,$3,$4,$5,$6)
      on conflict (workspace_id, external_ref) do update set listing_id = excluded.listing_id, confidence = excluded.confidence, reason = excluded.reason, saw = excluded.saw, created_at = now()`, [ws, ref, choice.id, choice.confidence, choice.reason.slice(0, 200), saw]);
    // A tie made by an earlier look does not outlive a look that is no longer sure.
    if (!sure) await db.query('delete from post_links where external_ref = $1 and auto', [ref]);
    if (sure) await db.query(`insert into post_links(workspace_id, external_ref, listing_id, created_by, auto, confidence, reason) values ($1,$2,$3,$4,true,$5,$6)
      on conflict (workspace_id, external_ref) do update set listing_id = excluded.listing_id, auto = true, confidence = excluded.confidence, reason = excluded.reason`, [ws, ref, choice.id, userId, choice.confidence, choice.reason.slice(0, 200)]);
    await audit(db, ws, userId ? { type: 'user', id: userId } : { type: 'system' }, 'post.matched', ref, { listingId: choice.id, confidence: choice.confidence, tied: sure });
    await emit(db, ws, 'inbox.updated', {});
  });
  return { ref, sawPicture: Boolean(image), status: sure ? 'tied' as const : choice.id ? 'suggested' as const : 'none' as const, listingId: choice.id, confidence: choice.confidence, reason: choice.reason, saw, product: short.find((p) => p.id === choice.id)?.title ?? null };
}

/** Posts with comments that nobody has tied to a product and that have not been looked at yet: a few per run. */
export async function matchNewPosts(ws: string, limit = 4) {
  const refs = await withWorkspace(ws, (db) => many(db, `select i.external_ref as ref from inbox_items i where i.kind = 'comment' and i.external_ref is not null and i.received_at > now() - interval '45 days'
    and not exists (select 1 from post_links pl where pl.external_ref = i.external_ref) and not exists (select 1 from post_suggestions ps where ps.external_ref = i.external_ref)
    and not exists (select 1 from deliveries d where d.provider_media_id = i.external_ref) and exists (select 1 from listings) group by 1 order by max(i.received_at) desc limit $1`, [limit]));
  const out = [];
  for (const r of refs) { try { out.push(await matchPost(ws, null, r.ref as string)); } catch { /* looked at again next time */ } }
  return out;
}
/** A person agrees with a suggestion (ties the post to that product) or dismisses it. Replies still only ever quote confirmed products. */
export async function answerSuggestion(ws: string, userId: string, ref: string, accept: boolean) {
  return withWorkspace(ws, async (db) => {
    const sg = await one(db, 'select listing_id from post_suggestions where external_ref = $1', [ref]);
    if (!sg) throw new HttpError(404, 'There is no suggestion for that post.');
    if (accept) {
      if (!sg.listing_id) throw new HttpError(422, 'No product was suggested for that post. Choose one yourself.');
      await db.query(`insert into post_links(workspace_id, external_ref, listing_id, created_by, auto, reason) values ($1,$2,$3,$4,false,'Accepted suggestion')
        on conflict (workspace_id, external_ref) do update set listing_id = excluded.listing_id, created_by = excluded.created_by, auto = false, created_at = now()`, [ws, ref, sg.listing_id, userId]);
    } else { await db.query('delete from post_links where external_ref = $1 and auto', [ref]); await db.query(`update post_suggestions set listing_id = null, confidence = 0, reason = 'Dismissed' where external_ref = $1`, [ref]); }
    await audit(db, ws, { type: 'user', id: userId }, accept ? 'post.match_accepted' : 'post.match_dismissed', ref, {});
    await emit(db, ws, 'inbox.updated', {});
    return { ok: true, tied: accept };
  });
}
/** What was found for each post looked at, newest first. */
export async function suggestions(ws: string) {
  return withWorkspace(ws, (db) => many(db, `select s.external_ref as ref, s.listing_id as "listingId", l.title as product, s.confidence::float as confidence, s.reason, s.saw, exists(select 1 from post_links pl where pl.external_ref = s.external_ref) as tied,
    (select max(i.context) from inbox_items i where i.external_ref = s.external_ref) as caption from post_suggestions s left join listings l on l.id = s.listing_id order by s.created_at desc limit 50`));
}

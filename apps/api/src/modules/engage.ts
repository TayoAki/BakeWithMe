// Engage: where a brand should be taking part. It finds other people's posts worth a comment (the brand's own
// community first, then accounts it follows, then its topics), says why, and drafts a comment. A person reads the
// post and posts the comment themselves in Instagram. Nothing is commented, liked or followed by this app:
// Instagram gives apps no way to comment on other accounts' posts, and automated engagement gets accounts restricted.
import { z } from 'zod';
import { audit, many, one, withWorkspace, type Db } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { isFashion } from '../vertical/index.js';
import { discovery, discoveryEnabled, type FoundPost } from '../providers/discovery.js';
import { captionVoice, getProfile } from './brandProfile.js';

/** How many comments a day the list is built for. A person's pace, well under what draws Instagram's attention. */
export const DAILY = 15;
const MAX_AGE_DAYS = 45, CREDIT_USD = 0.002;
const handle = z.string().trim().transform((s) => s.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?].*$/, '').toLowerCase()).pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, 'That does not look like an Instagram handle.'));
const topic = z.string().trim().transform((s) => s.replace(/^#/, '').replace(/\s+/g, '').toLowerCase()).pipe(z.string().regex(/^[\p{L}\p{N}_]{2,40}$/u, 'A topic is one hashtag, without spaces.'));
const search = z.string().trim().toLowerCase().pipe(z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} '&-]{2,39}$/u, 'A search is a few plain words, like "wedding suit".'));
export const planInput = z.object({ searches: z.array(search).max(5).default([]), topics: z.array(topic).max(8).default([]), accounts: z.array(handle).max(15).default([]), community: z.boolean().default(true) });
export type Plan = z.infer<typeof planInput>;

export async function getPlan(db: Db, ws: string): Promise<Plan & { refreshedAt: string | null }> {
  const w = await one(db, 'select engage from workspaces where id = $1', [ws]);
  return { ...planInput.parse(w?.engage ?? {}), refreshedAt: (w?.engage?.refreshedAt as string) ?? null };
}
export async function savePlan(db: Db, ws: string, userId: string, raw: unknown) {
  const b = planInput.parse(raw), cur = await getPlan(db, ws);
  const next = { searches: [...new Set(b.searches)], topics: [...new Set(b.topics)], accounts: [...new Set(b.accounts)], community: b.community, refreshedAt: cur.refreshedAt };
  await db.query('update workspaces set engage = $2 where id = $1', [ws, JSON.stringify(next)]);
  await audit(db, ws, { type: 'user', id: userId }, 'engage.plan_saved', ws, { topics: next.topics.length, accounts: next.accounts.length });
  return next;
}

/** Topics a brand like this one could follow, from its own description and products. Only hashtags: never accounts, which would be guesses. */
export async function suggestTopics(ws: string) {
  const ctx = await withWorkspace(ws, async (db) => ({ profile: await getProfile(db, ws).catch(() => null), products: await many(db, `select l.title, r.facts->>'category' as category from listings l join listing_revisions r on r.id = l.current_revision_id where l.status = 'verified' order by l.updated_at desc limit 12`) }));
  if (!aiEnabled()) throw new HttpError(503, 'Suggestions cannot be made just now. Add your own topics below.');
  const r = await completeJson({
    tier: 'fast',
    system: 'You suggest Instagram hashtags a small brand should follow to find conversations worth joining. Prefer specific, community-sized tags (a craft, an occasion, a style, a city or region the brand names) over huge generic ones like #fashion or #love. Only tags that plausibly exist. One word each, lowercase, no # sign, no spaces.',
    task: 'Reply with {"topics":["...", ...]} holding 8 hashtags, {"searches":["..."]} holding 4 plain two or three word phrases people in this niche make videos about (for example "wedding suit fitting"), and {"kinds":["..."]} holding 4 short descriptions of the kinds of accounts worth watching (for example "wedding planners in Charlotte"). Do not name any real account.',
    data: { about: ctx.profile?.about ?? null, audience: ctx.profile?.audience ?? null, products: ctx.products, industry: isFashion() ? 'fashion' : 'real estate' },
    schema: z.object({ topics: z.array(z.string()).catch([]), searches: z.array(z.string()).catch([]), kinds: z.array(z.string().max(120)).catch([]) }) as unknown as z.ZodType<Record<string, unknown>>, maxTokens: 400,
  });
  if (!r) throw new HttpError(503, 'Suggestions cannot be made just now. Add your own topics below.');
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'engage_suggest', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const d = r.data as { topics: string[]; searches: string[]; kinds: string[] };
  return { topics: [...new Set(d.topics.map((t) => topic.safeParse(t)).filter((x) => x.success).map((x) => x.data as string))].slice(0, 8), searches: [...new Set(d.searches.map((t) => search.safeParse(t)).filter((x) => x.success).map((x) => x.data as string))].slice(0, 4), kinds: d.kinds.filter(Boolean).slice(0, 4) };
}

/** Praise with nothing behind it: the kind of comment people and Instagram both read as noise. */
export const FILLER = /\b(love (this|seeing|it)|great (post|shot|work|content)|nice (post|one|shot)|stunning|amazing|awesome|fantastic|truly|admirable|speaks volumes|so good|well done|keep it up)\b/i;
const BANNED = /https?:\/\/|www\.|\b(link in (our )?bio|shop (now|our)|check (out )?our|dm us|use code|discount|% off|follow (us|back)|we sell|our (shop|store|website|collection|brand))\b|\$\s?\d/i;
/** A drafted comment is kept only if it is about their post, not ours: no links, no selling, no prices, short. */
export function commentOk(text: string, own: string): boolean {
  const t = text.trim();
  return t.length >= 12 && t.length <= 240 && !BANNED.test(t) && !/#\w/.test(t) && !(own && new RegExp(`@?${own.replace(/[.]/g, '\\.')}`, 'i').test(t)) && (t.match(/\p{Extended_Pictographic}/gu) ?? []).length <= 1;
}

const own_ok = (t: string | undefined, _own: string) => { const x = (t ?? '').trim(); return x.length >= 20 && x.length <= 400 && !/https?:\/\//i.test(x); };
const judged = z.object({ items: z.array(z.object({ i: z.number().int(), fit: z.number().min(0).max(100).catch(0), reason: z.string().max(200).catch(''), comment: z.string().max(400).catch(''), alt: z.string().max(400).catch(''), take: z.string().max(400).catch(''), ask: z.string().max(400).catch('') })).catch([]) });
const SYSTEM = () => `You help the owner of ${isFashion() ? 'an independent fashion brand' : 'a real estate practice'} decide which of other people's Instagram posts are worth a comment from the brand, and draft that comment.
A post is worth it when it is on a subject the brand genuinely knows, comes from a person or business the brand could have a real relationship with (a peer, a maker, a customer, a local or adjacent business, a creator in the niche), and a thoughtful comment would add something.
It is not worth it when it is an ad, a giveaway, engagement bait, a competitor's sales post, tragic or political news, or nothing to do with the brand.
"fit": 0 to 100. "reason": one short sentence for the owner on why this post, or why not.
"comment": what the brand would say, in one or two sentences, about THEIR post: react to something specific in the caption, or add one detail from the brand's own craft. It must read as a person who looked at the post: name one concrete thing from it (a detail, a choice, a place, a technique) or ask one genuine question about it. Praise with nothing behind it is worthless: never write \"love this\", \"great post\", \"stunning\", \"amazing\", \"truly\", \"admirable\", \"fantastic\" or \"speaks volumes\".
Never sell, never mention the brand's products, prices, shop or handle, no links, no hashtags, no "great post" filler, at most one emoji, and never claim to have seen what the caption does not say. "alt": a second, different comment. Write in the language of the caption. When "voice" is given, write the way it describes.
Posts marked "trending" are running far ahead of the posts around them. For those only, also give:
"take": one or two sentences for the owner describing a post of the brand's OWN on the same subject, with the brand's own angle or knowledge. It is a new post, never a copy of theirs, and never uses their words, footage or name. It may only involve things listed under the brand's "makes"; if nothing there fits the subject, leave "take" empty.
"ask": a short, warm note to the person who posted it, asking whether the brand may share their post with full credit. No selling, no link, no pressure.`;

/** How hard a post is running: views count for less than a like, a comment for more. */
const pull_score = (p: FoundPost) => Math.max((p.likes ?? 0) + 3 * (p.comments ?? 0), (p.plays ?? 0) / 15);
const median = (xs: number[]) => { const s = xs.filter((x) => x > 0).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const VIRAL_AGE_DAYS = 60;
/** Ahead of the posts beside it by three times or more, with enough behind it to mean something, and recent. */
export function liftOf(batch: FoundPost[]): Map<string, { lift: number; viral: boolean }> {
  const m = median(batch.map(pull_score)), out = new Map<string, { lift: number; viral: boolean }>();
  for (const p of batch) {
    const s = pull_score(p), lift = m > 0 ? Math.round((s / m) * 10) / 10 : 0;
    const recent = !p.postedAt || Date.now() - new Date(p.postedAt).getTime() < VIRAL_AGE_DAYS * 86400_000;
    out.set(p.shortcode, { lift: Math.min(lift, 9999), viral: batch.length >= 4 && lift >= 3 && s >= 300 && recent });
  }
  return out;
}

/** Finds posts, judges them and stores the ones worth a comment. Returns how many were added and what could not be read. */
export async function refresh(ws: string, userId: string | null) {
  if (!discoveryEnabled()) throw new HttpError(503, 'Finding posts is not set up on this server yet.');
  const ctx = await withWorkspace(ws, async (db) => {
    const plan = await getPlan(db, ws);
    if (plan.refreshedAt && Date.now() - new Date(plan.refreshedAt).getTime() < 20 * 60_000) throw new HttpError(429, 'The list was refreshed a few minutes ago. Work through it, then look again later.');
    const own = ((await one(db, `select handle from connections where state = 'active' order by created_at limit 1`))?.handle as string) ?? '';
    // The people who wrote to the brand most recently come first: answering their own posts is the engagement with the best support.
    const community = plan.community ? (await many(db, `select lower(from_handle) as h, max(received_at) as at from inbox_items where received_at > now() - interval '30 days' and intent is distinct from 'spam' and from_handle <> '' group by 1 order by 2 desc limit 5`)).map((r) => r.h as string) : [];
    return { plan, own: own.toLowerCase(), community, profile: await getProfile(db, ws).catch(() => null), products: await many(db, `select l.title from listings l where l.status = 'verified' order by l.updated_at desc limit 8`) };
  });
  if (!ctx.plan.topics.length && !ctx.plan.accounts.length && !ctx.plan.searches.length && !ctx.community.length) throw new HttpError(422, 'Add a topic or an account to follow first.');
  type Source = 'community' | 'account' | 'topic' | 'trend';
  const found: (FoundPost & { source: Source; label: string; lift: number; viral: boolean })[] = [], failed: string[] = [];
  let calls = 0;
  // From each place, the posts running well ahead of the rest always come along; the others up to `take`.
  const pull = async (source: Source, label: string, fn: () => Promise<FoundPost[]>, take: number) => {
    try {
      calls++;
      const batch = (await fn()).slice(0, 14).filter((p) => !p.ad), lifts = liftOf(batch);
      let plain = 0;
      for (const p of batch) { const l = lifts.get(p.shortcode)!; if (l.viral || plain++ < take) found.push({ ...p, source, label, ...l }); }
    } catch { failed.push(label); }
  };
  for (const h of ctx.community.filter((h) => h !== ctx.own)) await pull('community', `@${h}`, () => discovery().account(h), 1);
  for (const h of ctx.plan.accounts.filter((h) => h !== ctx.own)) await pull('account', `@${h}`, () => discovery().account(h), 2);
  for (const t of ctx.plan.topics) await pull('topic', `#${t}`, () => discovery().hashtag(t), 6);
  // Searches exist to find what is taking off: only the posts running ahead are kept.
  const reels = discovery().reels?.bind(discovery());
  if (reels) for (const q of ctx.plan.searches) await pull('trend', q, () => reels(q), 0);
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400_000, viralCutoff = Date.now() - VIRAL_AGE_DAYS * 86400_000, seen = new Set<string>();
  const known = new Set((await withWorkspace(ws, (db) => many(db, 'select shortcode from engage_items'))).map((r) => r.shortcode as string));
  const fresh = found.filter((p) => p.handle.toLowerCase() !== ctx.own && p.caption.trim().length >= 20 && (!p.postedAt || new Date(p.postedAt).getTime() > (p.viral ? viralCutoff : cutoff)) && !known.has(p.shortcode) && !seen.has(p.shortcode) && seen.add(p.shortcode))
    // One account does not fill the list.
    // What is taking off goes first, so it is never cut for room or by the two-per-account limit.
    .sort((a, b) => Number(b.viral) - Number(a.viral))
    .filter((p, _i, all) => all.filter((x) => x.handle === p.handle).indexOf(p) < 2).slice(0, 24);
  await withWorkspace(ws, async (db) => {
    await recordUsage(db, ws, { stage: 'engage_find', kind: 'source_fetch', units: calls, costUsd: calls * CREDIT_USD });
    await db.query(`update workspaces set engage = engage || jsonb_build_object('refreshedAt', now()) where id = $1`, [ws]);
  });
  if (!fresh.length) return { added: 0, looked: found.length, failed };
  const voice = await captionVoice(ws);
  const r = aiEnabled() ? await completeJson({
    tier: 'fast', system: SYSTEM(),
    task: 'Reply with {"items":[{"i":<index>,"fit":0-100,"reason":"...","comment":"...","alt":"..."}]} for every post given, in the same order. Add "take" and "ask" for posts marked trending.',
    data: { brand: { about: ctx.profile?.about ?? null, audience: ctx.profile?.audience ?? null, makes: ctx.products.map((p) => p.title) }, voice, posts: fresh.map((p, i) => ({ i, from: p.handle, why: p.source === 'community' ? 'this person wrote to the brand recently' : p.source === 'account' ? 'an account the brand follows' : `found under ${p.label}`, caption: p.caption.slice(0, 500), comments: p.comments, ...(p.viral ? { trending: true } : {}) })) },
    schema: judged as unknown as z.ZodType<Record<string, unknown>>, maxTokens: 3400,
  }).catch((e) => { console.warn('engage: judging failed', (e as Error).message); return null; }) : null;
  if (r) await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'engage_judge', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const verdicts = new Map(((r?.data as { items: { i: number; fit: number; reason: string; comment: string; alt: string; take?: string; ask?: string }[] } | undefined)?.items ?? []).map((v) => [v.i, v]));
  // With no model to judge, only posts from people and accounts the brand already chose are listed, without a draft.
  if (!r) fresh.forEach((p, i) => { if (p.source === 'community' || p.source === 'account') verdicts.set(i, { i, fit: p.source === 'community' ? 60 : 70, reason: p.source === 'community' ? 'They wrote to you recently.' : 'An account you follow posted this.', comment: '', alt: '' }); });
  let added = 0;
  await withWorkspace(ws, async (db) => {
    for (const [i, p] of fresh.entries()) {
      const v = verdicts.get(i);
      // Someone who wrote to the brand is worth a look even when their post is off-topic; others must fit.
      const fit = Math.round(v?.fit ?? 0) + (p.source === 'community' ? 15 : 0);
      if (!v || (p.source !== 'community' && fit < 55)) continue;
      // Of the two drafts, the one that says something goes first; one that only praises is dropped.
      const ok = [v.comment, v.alt].map((x) => x.trim()).filter((x, n, all) => commentOk(x, ctx.own) && !FILLER.test(x) && all.indexOf(x) === n);
      const draft = ok[0] ?? '', alt = ok[1] ?? '';
      const ins = await db.query(`insert into engage_items(workspace_id, source, source_label, handle, shortcode, url, caption, posted_at, likes, comments, fit, reason, draft, alt, plays, lift, viral, take, ask)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) on conflict (workspace_id, shortcode) do nothing`,
        [ws, p.source, p.label, p.handle, p.shortcode, p.url, p.caption.slice(0, 600), p.postedAt, p.likes, p.comments, Math.min(100, fit), v.reason.slice(0, 200), draft || alt, draft ? alt : '',
          p.plays, p.lift, p.viral, p.viral && own_ok(v.take, ctx.own) ? v.take!.trim() : '', p.viral && commentOk(v.ask ?? '', '') ? v.ask!.trim() : '']);
      added += ins.rowCount ?? 0;
    }
    await audit(db, ws, userId ? { type: 'user', id: userId } : { type: 'system' }, 'engage.refreshed', ws, { looked: found.length, added });
  });
  return { added, looked: found.length, failed };
}

const ITEM = `id, source, source_label as "sourceLabel", handle, url, caption, posted_at as "postedAt", likes, comments, plays, lift::float as lift, viral, take, ask, did, fit, reason, draft, alt, status, said, acted_at as "actedAt"`;
/** Today's list: what is waiting (the brand's community first, then by fit), and what has been done. */
export async function engageList(db: Db, ws: string) {
  const plan = await getPlan(db, ws);
  const doneToday = (await one(db, `select count(*)::int as n from engage_items where status = 'done' and acted_at > now() - interval '20 hours'`)).n as number;
  const queue = await many(db, `select ${ITEM} from engage_items where status = 'new' and not viral and created_at > now() - interval '10 days'
    order by array_position(array['community','account','topic'], source), fit desc, posted_at desc nulls last limit $1`, [Math.max(0, DAILY - doneToday)]);
  // Running well ahead of the posts around them: the furthest ahead first.
  const trending = await many(db, `select ${ITEM} from engage_items where status = 'new' and viral and created_at > now() - interval '14 days' order by lift desc nulls last, posted_at desc nulls last limit 6`);
  const week = await one(db, `select count(*) filter (where status = 'done')::int as done, count(*) filter (where status = 'skipped')::int as skipped, count(distinct handle) filter (where status = 'done')::int as accounts from engage_items where acted_at > now() - interval '7 days'`);
  const recent = await many(db, `select ${ITEM} from engage_items where status = 'done' order by acted_at desc limit 10`);
  // Accounts met under the brand's topics, as candidates to follow by name.
  const seen = await many(db, `select handle, count(*)::int as n, max(fit) as fit from engage_items where source = 'topic' and handle <> all($1::text[]) group by 1 having max(fit) >= 65 order by 3 desc, 2 desc limit 8`, [plan.accounts]);
  return { plan, available: discoveryEnabled(), daily: DAILY, doneToday, trending, queue, week, recent, seen };
}
export async function act(db: Db, ws: string, userId: string, id: string, raw: unknown) {
  const b = z.object({ status: z.enum(['done', 'skipped', 'new']), said: z.string().trim().max(600).optional(), did: z.enum(['commented', 'reposted', 'asked', 'made']).optional() }).parse(raw);
  const r = await one(db, `update engage_items set status = $2, said = case when $2 = 'done' then $3 else null end, acted_at = case when $2 = 'new' then null else now() end, acted_by = case when $2 = 'new' then null else $4::uuid end,
    did = case when $5::text is null or $5 = any(did) then did else array_append(did, $5) end where id = $1 returning id`, [id, b.status, b.said ?? null, userId, b.did ?? null]);
  if (!r) throw new HttpError(404, 'That post is no longer on the list.');
  return { ok: true };
}

/** Each morning, looks again for every workspace that has used Engage in the last two weeks, so the list is waiting. */
export async function refreshAll() {
  if (!discoveryEnabled()) return;
  const { ownerPool } = await import('../db.js');
  const rows = (await ownerPool.query(`select id from workspaces where (engage->>'refreshedAt')::timestamptz > now() - interval '14 days' and (engage->>'refreshedAt')::timestamptz < now() - interval '18 hours' limit 200`)).rows;
  for (const w of rows) await refresh(w.id as string, null).catch((e) => console.warn('engage: daily look failed', w.id, (e as Error).message));
}

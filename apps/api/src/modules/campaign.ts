import { z } from 'zod';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { sha256, stableStringify } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { renderSlide, type Brand, type SlideDoc } from '../lib/render.js';
import { storage } from '../lib/storage.js';
import { PRICES, recordUsage } from '../lib/usage.js';
import type { Facts } from './listings.js';
import { invalidateSlot } from './delivery.js';
import sharp from 'sharp';
import { config } from '../config.js';
import { FormeUnavailable, formeRenderEnabled, renderDesign, renderToken } from '../lib/formeRender.js';
import { buildDesign, checkDesign, setRoleText } from './design.js';
import { activePreset } from './presets.js';

/** Where the editor and the renderer fetch a listing photo from. Same origin, so the canvas can be exported. */
export const assetUrl = (ws: string, assetId: string) => `/api/assets/${assetId}/image?ws=${ws}`;

export interface PostDoc { template: 'just_listed' | 'feature' | 'carousel'; slides: SlideDoc[] }
interface DraftPost { slot: number; kind: 'photo' | 'carousel'; caption: string; altText: string; doc: PostDoc }

const money = (n?: number) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '');
const statLine = (f: Facts) => [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${f.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
const place = (f: Facts) => [f.city, f.state].filter(Boolean).join(', ');

/** Deterministic copy used when no model is configured or its answer fails validation. */
export function templateCaptions(f: Facts, brand: Brand): string[] {
  const where = place(f) ? ` in ${place(f)}` : '';
  const sign = brand.displayName ? `\n\n${brand.displayName}` : '';
  return [
    `Just listed: ${f.address}${where}.\n${[statLine(f), money(f.price)].filter(Boolean).join(' · ')}\n\nMessage me for details or a private showing.${sign}`,
    `A closer look at ${f.address}.\n${f.description ? f.description.slice(0, 280) : statLine(f)}\n\nWant the full details? Send me a message.${sign}`,
    `Take the tour: ${f.address}${where}.\nSwipe through, then message me to see it in person.${[statLine(f), money(f.price)].filter(Boolean).length ? `\n${[statLine(f), money(f.price)].filter(Boolean).join(' · ')}` : ''}${sign}`,
  ];
}

/**
 * Checks a caption against the verified facts. Any number that looks like a price, bed, bath or size figure
 * must match the listing. Wording that could raise a fair-housing question is flagged for the agent.
 */
export function validateCaption(caption: string, f: Facts): { ok: boolean; warnings: string[] } {
  const warnings: string[] = [];
  if (caption.length > 2200) return { ok: false, warnings: ['Caption is longer than Instagram allows (2,200 characters).'] };
  const num = (s: string) => Number(s.replace(/[,$]/g, ''));
  for (const m of caption.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)([kKmM]\b)?/g)) {
    const v = num(m[1]) * (m[2] ? (/[kK]/.test(m[2]) ? 1e3 : 1e6) : 1);
    if (f.price === undefined || Math.abs(v - f.price) > 0.5) return { ok: false, warnings: [`Price ${m[0].trim()} does not match the listing.`] };
  }
  const check = (re: RegExp, fact: number | undefined, label: string) => {
    for (const m of caption.matchAll(re)) if (fact === undefined || num(m[1]) !== fact) return `${label} "${m[0].trim()}" does not match the listing.`;
    return null;
  };
  const bad = check(/(\d+(?:\.\d)?)\s*-?\s*(?:bd|beds?|bedrooms?)\b/gi, f.beds, 'Bedroom count')
    ?? check(/(\d+(?:\.\d)?)\s*-?\s*(?:ba|baths?|bathrooms?)\b/gi, f.baths, 'Bathroom count')
    ?? check(/([\d,]{3,})\s*(?:sq\.?\s?ft|sqft|square feet)/gi, f.sqft, 'Size');
  if (bad) return { ok: false, warnings: [bad] };
  // Any street address in the caption must be this listing's address (house number and street name).
  const own = (f.address ?? '').toLowerCase().match(/^(\d+)\s+(\S+)/);
  for (const m of caption.matchAll(/\b(\d+)\s+((?:[A-Za-z][\w.']*\s+){1,4}?)(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Boulevard|Blvd|Way|Court|Ct|Place|Pl|Terrace|Ter)\b/g)) {
    const street = m[2].trim().split(/\s+/)[0].toLowerCase();
    if (!own || m[1] !== own[1] || street !== own[2]) return { ok: false, warnings: [`Address "${m[0].trim()}" does not match the listing.`] };
  }
  if (/\b(perfect for (families|couples|singles)|family[- ]friendly neighborhood|safe neighborhood|exclusive community|no kids|adults only|christian|walking distance to (church|temple|mosque|synagogue))\b/i.test(caption)) {
    warnings.push('Describes who should live here or the neighborhood in a way that may raise a fair-housing question. Review before approving.');
  }
  return { ok: true, warnings };
}

const captionSchema = z.object({ posts: z.array(z.object({ slot: z.number().int().min(1).max(3), caption: z.string().min(20).max(2200) })).length(3) });

async function draftCopy(facts: Facts, brand: Brand) {
  const fallback = templateCaptions(facts, brand);
  const r = await completeJson({
    tier: 'fast',
    system: 'You write Instagram captions for a US real estate agent. Use only facts given in the data. Do not invent features, prices, schools or neighborhood claims. Never describe the kind of person who should live there. Plain, warm, specific. No emoji. No more than 3 hashtags.',
    task: 'Write three captions as {"posts":[{"slot":1,"caption":"..."},{"slot":2,...},{"slot":3,...}]}. Slot 1 announces the new listing. Slot 2 highlights one or two features from the description. Slot 3 introduces a photo carousel tour. End each with an invitation to message the agent.',
    data: { facts, agent: brand.displayName ?? null },
    schema: captionSchema,
  });
  const captions = fallback.map((fb, i) => {
    const c = r?.data.posts.find((p) => p.slot === i + 1)?.caption;
    return c && validateCaption(c, facts).ok ? c : fb;
  });
  return { captions, usage: r };
}

/** Step 1 of a launch: one campaign with three editable drafts, saved once. Re-running returns the same rows. */
export async function draftPosts(ws: string, runId: string) {
  const ctx = await withWorkspace(ws, async (db) => {
    const existing = await one(db, 'select id from campaigns where run_id = $1', [runId]);
    if (existing) return { existing: existing.id as string };
    const run = await one(db, 'select listing_id from workflow_runs where id = $1', [runId]);
    const l = await one(db, `select r.id as revision_id, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1`, [run.listing_id]);
    const photos = await many(db, `select id, alt_text from assets where listing_id = $1 and kind = 'photo' order by position limit 5`, [run.listing_id]);
    const w = await one(db, 'select brand from workspaces where id = $1', [ws]);
    return { listingId: run.listing_id as string, revisionId: l.revision_id as string, facts: l.facts as Facts, photos, brand: w.brand as Brand, preset: await activePreset(db) };
  });
  if ('existing' in ctx) return ctx.existing;
  const { facts, photos, brand } = ctx;
  const { captions, usage } = await draftCopy(facts, brand);
  const ph = (i: number) => photos[i]?.id ?? photos[0]?.id ?? null;
  const footer = place(facts) || 'For sale';
  const alt = (what: string) => `${what} of ${facts.address}${place(facts) ? `, ${place(facts)}` : ''}.`;
  const tour = (photos.length >= 2 ? photos : [photos[0] ?? null, null]).slice(0, 5);
  const posts: DraftPost[] = [
    { slot: 1, kind: 'photo', caption: captions[0], altText: alt('Exterior photo'),
      doc: { template: 'just_listed', slides: [{ photoAssetId: ph(0), eyebrow: 'Just listed', headline: facts.address!, sub: [place(facts), money(facts.price)].filter(Boolean).join(' · ') || statLine(facts), footer: statLine(facts) || footer }] } },
    { slot: 2, kind: 'photo', caption: captions[1], altText: alt('Interior photo'),
      doc: { template: 'feature', slides: [{ photoAssetId: ph(1), eyebrow: 'Inside', headline: statLine(facts) || facts.address!, sub: facts.address!, footer }] } },
    { slot: 3, kind: 'carousel', caption: captions[2], altText: alt('Photo tour'),
      doc: { template: 'carousel', slides: tour.map((p, i) => ({ photoAssetId: p?.id ?? null, eyebrow: `Tour ${i + 1}/${tour.length}`, headline: i === 0 ? facts.address! : i === tour.length - 1 ? 'Message me to see it' : (statLine(facts) || facts.address!), sub: i === 0 ? money(facts.price) : footer, footer })) } },
  ];
  return withWorkspace(ws, async (db) => {
    const again = await one(db, 'select id from campaigns where run_id = $1', [runId]);
    if (again) return again.id as string;
    const c = await one(db, 'insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,$5) returning id',
      [ws, runId, ctx.listingId, ctx.revisionId, { goal: 'Launch the listing with three posts', source: usage ? 'model' : 'template' }]);
    for (const p of posts) {
      const v = validateCaption(p.caption, facts);
      const design = buildDesign({ title: `${facts.address ?? 'Listing'} · post ${p.slot}`, preset: ctx.preset, slides: p.doc.slides, brand, photoUrl: (id) => assetUrl(ws, id) });
      await db.query(`insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, warnings, design) values ($1,$2,$3,1,$4,$5,$6,$7,$8,$9)`,
        [ws, c.id, p.slot, p.kind, p.caption, p.altText, p.doc, v.warnings, design]);
    }
    if (usage) await recordUsage(db, ws, { runId, stage: 'draft_posts', kind: `model_${usage.tier}`, units: usage.inTokens + usage.outTokens, costUsd: usage.costUsd });
    await emit(db, ws, 'campaign.drafted', { campaignId: c.id }, { runId });
    return c.id as string;
  });
}

/** Step 2: render each slide once per document version. Identical documents reuse the same asset. */
export async function renderCampaign(ws: string, runId: string) {
  const posts = await withWorkspace(ws, (db) => many(db, `select p.* from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.is_current and cardinality(p.asset_ids) = 0`, [runId]));
  for (const p of posts) await renderPostVersion(ws, p.id, runId);
}

export async function renderPostVersion(ws: string, postVersionId: string, runId: string | null) {
  const ctx = await withWorkspace(ws, async (db) => {
    const p = await one(db, `select p.*, c.listing_id from post_versions p join campaigns c on c.id = p.campaign_id where p.id = $1`, [postVersionId]);
    const w = await one(db, 'select brand from workspaces where id = $1', [ws]);
    const ids = (p.doc as PostDoc).slides.map((s) => s.photoAssetId).filter(Boolean);
    const photos = await many(db, 'select id, object_key from assets where id = any($1)', [ids]);
    return { p, brand: w.brand as Brand, photos };
  });
  let assetIds: string[] = [];
  let rendered = 0;
  const viaForme = ctx.p.design ? await renderWithForme(ws, ctx.p.design, ctx.p.listing_id, ctx.p.alt_text) : null;
  if (viaForme) { assetIds = viaForme.assetIds; rendered = viaForme.rendered; }
  else for (const slide of (ctx.p.doc as PostDoc).slides) {
    const hash = sha256(stableStringify({ slide, brand: ctx.brand, v: 2 }));
    const found = await withWorkspace(ws, (db) => one(db, `select id from assets where kind = 'render' and content_hash = $1 and listing_id = $2`, [hash, ctx.p.listing_id]));
    if (found) { assetIds.push(found.id); continue; }
    const photoKey = ctx.photos.find((x) => x.id === slide.photoAssetId)?.object_key;
    const body = await renderSlide(slide, ctx.brand, photoKey ? await storage.get(photoKey) : null);
    const key = `ws/${ws}/listings/${ctx.p.listing_id}/render-${hash.slice(0, 20)}.jpg`;
    await storage.put(key, body, 'image/jpeg');
    const a = await withWorkspace(ws, (db) => one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, width, height, alt_text, rights)
      values ($1,$2,'render',$3,$4,'image/jpeg',1080,1350,$5,'agent_confirmed')
      on conflict (workspace_id, kind, content_hash, listing_id) do update set object_key = excluded.object_key returning id`, [ws, ctx.p.listing_id, key, hash, ctx.p.alt_text]));
    assetIds.push(a.id); rendered++;
  }
  await withWorkspace(ws, async (db) => {
    await db.query('update post_versions set asset_ids = $1 where id = $2', [assetIds, postVersionId]);
    if (rendered) await recordUsage(db, ws, { runId, stage: 'render_posts', kind: 'render', units: rendered, costUsd: rendered * PRICES.render });
    await emit(db, ws, 'post.updated', { postVersionId }, { runId });
  });
}

/** Stores finished page images as render assets. Identical images are stored once. */
async function storeRenders(ws: string, listingId: string, altText: string, images: Buffer[]) {
  const assetIds: string[] = [];
  let rendered = 0;
  for (const body of images) {
    const hash = sha256(body);
    const key = `ws/${ws}/listings/${listingId}/render-${hash.slice(0, 20)}.jpg`;
    const found = await withWorkspace(ws, (db) => one(db, `select id from assets where kind = 'render' and content_hash = $1 and listing_id = $2`, [hash, listingId]));
    if (found) { assetIds.push(found.id); continue; }
    await storage.put(key, body, 'image/jpeg');
    const a = await withWorkspace(ws, (db) => one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, width, height, alt_text, rights)
      values ($1,$2,'render',$3,$4,'image/jpeg',1080,1350,$5,'agent_confirmed')
      on conflict (workspace_id, kind, content_hash, listing_id) do update set object_key = excluded.object_key returning id`, [ws, listingId, key, hash, altText]));
    assetIds.push(a.id); rendered++;
  }
  return { assetIds, rendered };
}

/** Renders a post's Forme design with the headless renderer. Returns null when it is not available. */
async function renderWithForme(ws: string, design: any, listingId: string, altText: string) {
  if (!formeRenderEnabled()) return null;
  // The renderer has no session, so each photo URL gets a short-lived token; stock art resolves against this server.
  const copy = structuredClone(design);
  for (const page of copy.pages ?? []) for (const el of page.elements ?? []) {
    if (el.type !== 'image' || typeof el.src !== 'string') continue;
    if (el.ros?.assetId) el.src = `${config.internalBaseUrl}/api/assets/${el.ros.assetId}/image?rt=${renderToken(el.ros.assetId)}`;
    else if (el.src.startsWith('/')) el.src = `${config.internalBaseUrl}${el.src}`;
  }
  try {
    return await storeRenders(ws, listingId, altText, await renderDesign(copy));
  } catch (e) {
    if (e instanceof FormeUnavailable) return null;
    console.warn(JSON.stringify({ level: 'warn', kind: 'forme_render_failed', error: String((e as Error).message).slice(0, 200) }));
    return null;
  }
}

/** Saves a design edited in Forme, with the page images the editor exported, as a new version of the post. */
export async function saveDesign(ws: string, userId: string, postVersionId: string, design: any, images: Buffer[], expectedVersion: number) {
  const problem = checkDesign(design);
  if (problem) throw new HttpError(422, problem);
  const visible = design.pages.filter((p: any) => !p.hidden).length;
  if (images.length !== visible) throw new HttpError(422, 'The editor did not send an image for every slide. Try saving again.');
  const cur = await withWorkspace(ws, (db) => one(db, `select p.*, c.listing_id, c.run_id from post_versions p join campaigns c on c.id = p.campaign_id where p.id = $1`, [postVersionId]));
  if (!cur) throw new HttpError(404, 'Post not found.');
  if (!cur.is_current || cur.version !== expectedVersion) throw new HttpError(409, 'This post was edited somewhere else. Reload to see the latest version.', { currentVersion: cur.version });
  const pages: Buffer[] = [];
  for (const img of images) {
    const meta = await sharp(img).metadata().catch(() => null);
    if (!meta?.width) throw new HttpError(422, 'One of the slide images could not be read.');
    pages.push(await sharp(img).resize(1080, 1350, { fit: 'cover' }).jpeg({ quality: 90 }).toBuffer());
  }
  const { assetIds } = await storeRenders(ws, cur.listing_id, cur.alt_text, pages);
  return withWorkspace(ws, async (db) => {
    const p = await one(db, 'select * from post_versions where id = $1 for update', [postVersionId]);
    if (!p.is_current || p.version !== expectedVersion) throw new HttpError(409, 'This post was edited somewhere else. Reload to see the latest version.', { currentVersion: p.version });
    const doc = structuredClone(p.doc) as PostDoc;
    const headline = design.pages[0]?.elements?.find((e: any) => e.ros?.role === 'headline' && e.type === 'text')?.text;
    if (typeof headline === 'string' && doc.slides[0]) doc.slides[0].headline = headline.slice(0, 80);
    design.ros = { ...(design.ros ?? {}), auto: false };
    await db.query('update post_versions set is_current = false where id = $1', [p.id]);
    const n = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, asset_ids, warnings, created_by, design)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id, version`,
      [ws, p.campaign_id, p.slot, p.version + 1, assetIds.length > 1 ? 'carousel' : 'photo', p.caption, p.alt_text, doc, assetIds, p.warnings, userId, design]);
    await invalidateSlot(db, ws, p.campaign_id, p.slot, 'The post design was edited after approval.');
    await audit(db, ws, { type: 'user', id: userId }, 'post.design_edited', n.id, { slot: p.slot, version: n.version });
    await emit(db, ws, 'post.updated', { postVersionId: n.id }, { runId: cur.run_id });
    return { id: n.id as string, version: n.version as number };
  });
}

/** Editing a post creates a new version. An approval given for the old version no longer applies. */
export async function editPost(ws: string, userId: string, postVersionId: string, input: { caption?: string; altText?: string; headline?: string; sub?: string }, expectedVersion: number) {
  const out = await withWorkspace(ws, async (db) => {
    const p = await one(db, `select p.*, c.run_id, c.listing_revision_id from post_versions p join campaigns c on c.id = p.campaign_id where p.id = $1 for update of p`, [postVersionId]);
    if (!p) throw new HttpError(404, 'Post not found.');
    if (!p.is_current || p.version !== expectedVersion) throw new HttpError(409, 'This post was edited somewhere else. Reload to see the latest version.', { currentVersion: p.version });
    const rev = await one(db, 'select facts from listing_revisions where id = $1', [p.listing_revision_id]);
    const caption = (input.caption ?? p.caption).trim(), altText = (input.altText ?? p.alt_text).trim();
    if (!altText) throw new HttpError(422, 'Add alt text so the post is accessible.');
    const v = validateCaption(caption, rev.facts);
    if (!v.ok) throw new HttpError(422, v.warnings[0]);
    const doc = structuredClone(p.doc) as PostDoc;
    if (input.headline !== undefined) doc.slides[0].headline = input.headline.trim().slice(0, 80);
    if (input.sub !== undefined) doc.slides[0].sub = input.sub.trim().slice(0, 90);
    const docChanged = stableStringify(doc) !== stableStringify(p.doc);
    const design = p.design ? structuredClone(p.design) : null;
    if (design && docChanged) { setRoleText(design, 'headline', doc.slides[0].headline); if (doc.slides[0].sub) setRoleText(design, 'sub', doc.slides[0].sub); }
    if (!docChanged && caption === p.caption && altText === p.alt_text) return { id: p.id as string, version: p.version as number, docChanged: false, runId: p.run_id as string };
    await db.query('update post_versions set is_current = false where id = $1', [p.id]);
    const n = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, asset_ids, warnings, created_by, design)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id, version`,
      [ws, p.campaign_id, p.slot, p.version + 1, p.kind, caption, altText, doc, docChanged ? [] : p.asset_ids, v.warnings, userId, design]);
    await invalidateSlot(db, ws, p.campaign_id, p.slot, 'The post was edited after approval.');
    await audit(db, ws, { type: 'user', id: userId }, 'post.edited', n.id, { slot: p.slot, version: n.version });
    await emit(db, ws, 'post.updated', { postVersionId: n.id }, { runId: p.run_id });
    return { id: n.id as string, version: n.version as number, docChanged, runId: p.run_id as string };
  });
  if (out.docChanged) await renderPostVersion(ws, out.id, out.runId);
  return { id: out.id, version: out.version };
}

export async function campaignView(db: Db, campaignId: string) {
  const posts = await many(db, 'select * from post_versions where campaign_id = $1 and is_current order by slot', [campaignId]);
  const assetIds = posts.flatMap((p) => p.asset_ids);
  const assets = await many(db, 'select id, object_key, content_hash from assets where id = any($1)', [assetIds]);
  const urls = new Map(await Promise.all(assets.map(async (a) => [a.id, await storage.signedUrl(a.object_key, 3600)] as const)));
  return posts.map((p) => ({
    id: p.id, slot: p.slot, version: p.version, kind: p.kind, caption: p.caption, altText: p.alt_text, warnings: p.warnings,
    headline: (p.doc as PostDoc).slides[0].headline, sub: (p.doc as PostDoc).slides[0].sub,
    images: (p.asset_ids as string[]).map((id) => urls.get(id)).filter(Boolean) as string[],
  }));
}

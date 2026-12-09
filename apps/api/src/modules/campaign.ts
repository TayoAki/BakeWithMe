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
import { buildDesign, checkDesign, plainDesign, setRoleText } from './design.js';
import { addPhoto } from './listings.js';
import { activePreset } from './presets.js';
import { isFashion } from '../vertical/index.js';
import { captionVoice } from './brandProfile.js';
import { dropPlan, FASHION_CAPTION_SYSTEM, FASHION_CAPTION_TASK, fashionCaptions, productName, validateFashionCaption, money as shopMoney } from '../vertical/fashion.js';

/** Where the editor and the renderer fetch a listing photo from. Same origin, so the canvas can be exported. */
export const assetUrl = (ws: string, assetId: string) => `/api/assets/${assetId}/image?ws=${ws}`;

export interface PostDoc { template: 'just_listed' | 'feature' | 'carousel' | 'story' | 'reel'; slides: SlideDoc[] }
interface DraftPost { slot: number; kind: 'photo' | 'carousel' | 'story'; caption: string; altText: string; doc: PostDoc }

const money = (n?: number) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '');
const statLine = (f: Facts) => [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${f.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
const place = (f: Facts) => [f.city, f.state].filter(Boolean).join(', ');

/** Deterministic copy used when no model is configured or its answer fails validation. */
export function templateCaptions(f: Facts, brand: Brand): string[] {
  if (isFashion()) return fashionCaptions(f, brand);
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
  if (isFashion()) return validateFashionCaption(caption, f);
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

async function draftCopy(facts: Facts, brand: Brand, voice: string | null = null) {
  const fallback = templateCaptions(facts, brand);
  const r = await completeJson({
    tier: 'fast',
    ...(isFashion() ? { system: FASHION_CAPTION_SYSTEM, task: FASHION_CAPTION_TASK } : {
    system: 'You write Instagram captions for a US real estate agent. Use only facts given in the data. Do not invent features, prices, schools or neighborhood claims. Never describe the kind of person who should live there. Plain, warm, specific. No emoji. No more than 3 hashtags.',
    task: 'Write three captions as {"posts":[{"slot":1,"caption":"..."},{"slot":2,...},{"slot":3,...}]}. Slot 1 announces the new listing. Slot 2 highlights one or two features from the description. Slot 3 introduces a photo carousel tour. End each with an invitation to message the agent.' }),
    // The brand's own voice changes how a caption is said, never the facts it may state.
    data: { facts, [isFashion() ? 'brand' : 'agent']: brand.displayName ?? null, ...(voice ? { writeInThisVoice: voice } : {}) },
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
  const { captions, usage } = await draftCopy(facts, brand, await captionVoice(ws));
  const ph = (i: number) => photos[i]?.id ?? photos[0]?.id ?? null;
  const footer = place(facts) || 'For sale';
  const alt = (what: string) => `${what} of ${facts.address}${place(facts) ? `, ${place(facts)}` : ''}.`;
  const tour = (photos.length >= 2 ? photos : [photos[0] ?? null, null]).slice(0, 5);
  const drop = isFashion() ? dropPlan(facts, brand, photos.map((x) => x.id as string)) : null;
  const posts: DraftPost[] = drop ? drop.posts.map((d, i) => ({ slot: d.slot, kind: d.kind, caption: captions[Math.min(i, 2) === 2 && d.slot === 4 ? 0 : Math.min(i, 2)], altText: drop.alt(d.what), doc: { template: d.template, slides: d.slides } })) : [
    { slot: 1, kind: 'photo', caption: captions[0], altText: alt('Exterior photo'),
      doc: { template: 'just_listed', slides: [{ photoAssetId: ph(0), eyebrow: 'Just listed', headline: facts.address!, sub: [place(facts), money(facts.price)].filter(Boolean).join(' · ') || statLine(facts), footer: statLine(facts) || footer }] } },
    { slot: 2, kind: 'photo', caption: captions[1], altText: alt('Interior photo'),
      doc: { template: 'feature', slides: [{ photoAssetId: ph(1), eyebrow: 'Inside', headline: statLine(facts) || facts.address!, sub: facts.address!, footer }] } },
    { slot: 3, kind: 'carousel', caption: captions[2], altText: alt('Photo tour'),
      doc: { template: 'carousel', slides: tour.map((p, i) => ({ photoAssetId: p?.id ?? null, eyebrow: `Tour ${i + 1}/${tour.length}`, headline: i === 0 ? facts.address! : i === tour.length - 1 ? 'Message me to see it' : (statLine(facts) || facts.address!), sub: i === 0 ? money(facts.price) : footer, footer })) } },
    // A Story is published without a caption; the text lives on the image.
    { slot: 4, kind: 'story', caption: captions[0], altText: alt('Story image'),
      doc: { template: 'story', slides: [{ photoAssetId: ph(0), eyebrow: 'Just listed', headline: facts.address!, sub: [money(facts.price), statLine(facts)].filter(Boolean).join(' · ') || place(facts), footer: 'Message me for a tour' }] } },
  ];
  return withWorkspace(ws, async (db) => {
    const again = await one(db, 'select id from campaigns where run_id = $1', [runId]);
    if (again) return again.id as string;
    const c = await one(db, 'insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,$5) returning id',
      [ws, runId, ctx.listingId, ctx.revisionId, { goal: isFashion() ? 'Announce the product with three posts and a story' : 'Launch the listing with three posts', source: usage ? 'model' : 'template' }]);
    for (const p of posts) {
      const v = validateCaption(p.caption, facts);
      const design = buildDesign({ title: `${(isFashion() ? facts.name : facts.address) ?? 'Post'} · post ${p.slot}`, preset: ctx.preset, slides: p.doc.slides, brand, photoUrl: (id) => assetUrl(ws, id), story: p.kind === 'story' });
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
  if (ctx.p.kind === 'reel') return; // a Reel is the uploaded video itself
  const story = ctx.p.kind === 'story';
  let assetIds: string[] = [];
  let rendered = 0;
  const viaForme = ctx.p.design ? await renderWithForme(ws, ctx.p.design, ctx.p.listing_id, ctx.p.alt_text, story ? 1920 : 1350) : null;
  if (viaForme) { assetIds = viaForme.assetIds; rendered = viaForme.rendered; }
  else for (const slide of (ctx.p.doc as PostDoc).slides) {
    const hash = sha256(stableStringify({ slide, brand: ctx.brand, v: 2, ...(story ? { story: true } : {}) }));
    const found = await withWorkspace(ws, (db) => one(db, `select id from assets where kind = 'render' and content_hash = $1 and listing_id = $2`, [hash, ctx.p.listing_id]));
    if (found) { assetIds.push(found.id); continue; }
    const photoKey = ctx.photos.find((x) => x.id === slide.photoAssetId)?.object_key;
    const drawn = await renderSlide(slide, ctx.brand, photoKey ? await storage.get(photoKey) : null);
    // Without the designer, a Story is the post image centred on a tall dark page.
    const body = story ? await sharp(drawn).resize(1080, 1920, { fit: 'contain', background: '#111111' }).jpeg({ quality: 90 }).toBuffer() : drawn;
    const key = `ws/${ws}/listings/${ctx.p.listing_id}/render-${hash.slice(0, 20)}.jpg`;
    await storage.put(key, body, 'image/jpeg');
    const a = await withWorkspace(ws, (db) => one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, width, height, alt_text, rights)
      values ($1,$2,'render',$3,$4,'image/jpeg',1080,$6,$5,'agent_confirmed')
      on conflict (workspace_id, kind, content_hash, listing_id) do update set object_key = excluded.object_key returning id`, [ws, ctx.p.listing_id, key, hash, ctx.p.alt_text, story ? 1920 : 1350]));
    assetIds.push(a.id); rendered++;
  }
  await withWorkspace(ws, async (db) => {
    await db.query('update post_versions set asset_ids = $1 where id = $2', [assetIds, postVersionId]);
    if (rendered) await recordUsage(db, ws, { runId, stage: 'render_posts', kind: 'render', units: rendered, costUsd: rendered * PRICES.render });
    await emit(db, ws, 'post.updated', { postVersionId }, { runId });
  });
}

/** Stores finished page images as render assets. Identical images are stored once. */
async function storeRenders(ws: string, listingId: string, altText: string, images: Buffer[], height = 1350) {
  const assetIds: string[] = [];
  let rendered = 0;
  for (const body of images) {
    const hash = sha256(body);
    const key = `ws/${ws}/listings/${listingId}/render-${hash.slice(0, 20)}.jpg`;
    const found = await withWorkspace(ws, (db) => one(db, `select id from assets where kind = 'render' and content_hash = $1 and listing_id = $2`, [hash, listingId]));
    if (found) { assetIds.push(found.id); continue; }
    await storage.put(key, body, 'image/jpeg');
    const a = await withWorkspace(ws, (db) => one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, width, height, alt_text, rights)
      values ($1,$2,'render',$3,$4,'image/jpeg',1080,$6,$5,'agent_confirmed')
      on conflict (workspace_id, kind, content_hash, listing_id) do update set object_key = excluded.object_key returning id`, [ws, listingId, key, hash, altText, height]));
    assetIds.push(a.id); rendered++;
  }
  return { assetIds, rendered };
}

/** Renders a post's Forme design with the headless renderer. Returns null when it is not available. */
async function renderWithForme(ws: string, design: any, listingId: string, altText: string, height = 1350) {
  if (!formeRenderEnabled()) return null;
  // The renderer has no session, so each photo URL gets a short-lived token; stock art resolves against this server.
  const copy = structuredClone(design);
  for (const page of copy.pages ?? []) for (const el of page.elements ?? []) {
    if (el.type !== 'image' || typeof el.src !== 'string') continue;
    if (el.ros?.assetId) el.src = `${config.internalBaseUrl}/api/assets/${el.ros.assetId}/image?rt=${renderToken(el.ros.assetId)}`;
    else if (el.src.startsWith('/')) el.src = `${config.internalBaseUrl}${el.src}`;
  }
  try {
    return await storeRenders(ws, listingId, altText, await renderDesign(copy), height);
  } catch (e) {
    if (e instanceof FormeUnavailable) return null;
    console.warn(JSON.stringify({ level: 'warn', kind: 'forme_render_failed', error: String((e as Error).message).slice(0, 200) }));
    return null;
  }
}

/** Saves a design edited in Forme, with the page images the editor exported, as a new version of the post. */
export async function saveDesign(ws: string, userId: string, postVersionId: string, design: any, images: Buffer[], expectedVersion: number) {
  if (!design || !Array.isArray(design.pages)) throw new HttpError(422, 'The design has no pages.');
  const visible = design.pages.filter((p: any) => !p.hidden).length;
  if (images.length !== visible) throw new HttpError(422, 'The editor did not send an image for every slide. Try saving again.');
  const cur = await withWorkspace(ws, (db) => one(db, `select p.*, c.listing_id, c.run_id from post_versions p join campaigns c on c.id = p.campaign_id where p.id = $1`, [postVersionId]));
  if (!cur) throw new HttpError(404, 'Post not found.');
  if (cur.kind === 'reel') throw new HttpError(422, 'A Reel is a video and has no design to edit.');
  const tall = cur.kind === 'story';
  const problem = checkDesign(design, tall);
  if (problem) throw new HttpError(422, problem);
  if (!cur.is_current || cur.version !== expectedVersion) throw new HttpError(409, 'This post was edited somewhere else. Reload to see the latest version.', { currentVersion: cur.version });
  const pages: Buffer[] = [];
  for (const img of images) {
    const meta = await sharp(img).metadata().catch(() => null);
    if (!meta?.width) throw new HttpError(422, 'One of the slide images could not be read.');
    pages.push(await sharp(img).resize(1080, tall ? 1920 : 1350, { fit: 'cover' }).jpeg({ quality: 90 }).toBuffer());
  }
  const { assetIds } = await storeRenders(ws, cur.listing_id, cur.alt_text, pages, tall ? 1920 : 1350);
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
      [ws, p.campaign_id, p.slot, p.version + 1, p.kind === 'story' ? 'story' : assetIds.length > 1 ? 'carousel' : 'photo', p.caption, p.alt_text, doc, assetIds, p.warnings, userId, design]);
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
    images: p.kind === 'reel' ? [] : (p.asset_ids as string[]).map((id) => urls.get(id)).filter(Boolean) as string[],
    video: p.kind === 'reel' ? urls.get(p.asset_ids[0]) ?? null : null,
  }));
}

const REEL_MAX = 80 * 1024 * 1024;
/** Adds an uploaded video to the campaign as a Reel, or replaces the one already there. Its caption is drafted from the listing facts. */
export async function addReel(ws: string, userId: string, campaignId: string, file: { name: string; mime: string; body: Buffer }, rightsConfirmed: boolean) {
  if (!rightsConfirmed) throw new HttpError(422, 'Confirm that you have the right to post this video.');
  // MP4 and MOV both carry an "ftyp" box at byte 4. Instagram accepts H.264 video with AAC audio in either.
  if (file.body.length < 12 || file.body.subarray(4, 8).toString('latin1') !== 'ftyp') throw new HttpError(422, 'Upload an MP4 or MOV video.');
  if (file.body.length > REEL_MAX) throw new HttpError(422, 'The video is larger than 80 MB. Export a smaller version and try again.');
  const mov = /qt\s\s/.test(file.body.subarray(8, 12).toString('latin1')) || /\.mov$/i.test(file.name);
  const ctx = await withWorkspace(ws, async (db) => {
    const c = await one(db, `select c.id, c.listing_id, c.run_id, r.status, rev.facts from campaigns c join workflow_runs r on r.id = c.run_id join listing_revisions rev on rev.id = c.listing_revision_id where c.id = $1`, [campaignId]);
    if (!c) throw new HttpError(404, 'Campaign not found.');
    if (['cancelled', 'completed'].includes(c.status)) throw new HttpError(409, 'This run is finished. Launch the listing again to add a Reel.');
    const live = await one(db, `select 1 from deliveries d join post_versions p on p.id = d.post_version_id where d.run_id = $1 and p.slot = 5 and d.status in ('confirmed','publishing','unknown')`, [c.run_id]);
    if (live) throw new HttpError(409, 'The Reel for this run is already published or publishing.');
    return c;
  });
  const hash = sha256(file.body), key = `ws/${ws}/listings/${ctx.listing_id}/reel-${hash.slice(0, 20)}.${mov ? 'mov' : 'mp4'}`;
  await storage.put(key, file.body, mov ? 'video/quicktime' : 'video/mp4');
  const facts = ctx.facts as Facts;
  const where = [facts.city, facts.state].filter(Boolean).join(', ');
  const caption = isFashion() ? `${productName(facts)} in motion.${facts.price ? ` ${shopMoney(facts.price)}.` : ''} ${facts.productUrl ? 'Link in bio to shop.' : 'Message us to order.'}`
    : `Take a look inside ${facts.address}${where ? ` in ${where}` : ''}.${facts.price ? ` Listed at $${facts.price.toLocaleString('en-US')}.` : ''} Message me for details or a private tour.`;
  return withWorkspace(ws, async (db) => {
    const a = await one(db, `insert into assets(workspace_id, listing_id, kind, object_key, content_hash, mime, alt_text, rights) values ($1,$2,'video',$3,$4,$5,$6,'agent_confirmed')
      on conflict (workspace_id, kind, content_hash, listing_id) do update set object_key = excluded.object_key returning id`, [ws, ctx.listing_id, key, hash, mov ? 'video/quicktime' : 'video/mp4', `Video tour of ${facts.address}.`]);
    const prev = await one(db, 'select id, version, caption from post_versions where campaign_id = $1 and slot = 5 and is_current for update', [campaignId]);
    if (prev) { await db.query('update post_versions set is_current = false where id = $1', [prev.id]); await invalidateSlot(db, ws, campaignId, 5, 'The Reel video was replaced.'); }
    const text = prev?.caption ?? caption;
    const p = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, asset_ids, warnings, created_by)
      values ($1,$2,5,$3,'reel',$4,$5,$6,$7,$8,$9) returning id, version`,
      [ws, campaignId, (prev?.version ?? 0) + 1, text, `Video tour of ${facts.address}.`, { template: 'reel', slides: [{ photoAssetId: null, eyebrow: 'Reel', headline: facts.address ?? 'Video tour', sub: '', footer: '' }] }, [a.id], validateCaption(text, facts).warnings, userId]);
    await audit(db, ws, { type: 'user', id: userId }, 'post.reel_added', p.id, { bytes: file.body.length });
    await emit(db, ws, 'post.updated', { postVersionId: p.id }, { runId: ctx.run_id });
    return { id: p.id as string, version: p.version as number };
  });
}

const isVideo = (b: Buffer) => b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' && !/^(heic|heix|mif1|avif)/.test(b.subarray(8, 12).toString('latin1'));
/**
 * The agent's own media for a listing. Photos become a post of their own (one photo, or a carousel of up to ten) that
 * can be opened on the design canvas; a video becomes the Reel. They join the listing's open launch, or start a
 * review of their own when there is none.
 */
export async function addOwnMedia(ws: string, userId: string, listingId: string, files: { name: string; mime: string; body: Buffer }[], rightsConfirmed: boolean) {
  if (!files.length) throw new HttpError(400, 'Choose a photo or a video to upload.');
  if (!rightsConfirmed) throw new HttpError(422, 'Confirm that you have the right to post this.');
  const video = files.find((f) => isVideo(f.body));
  if (video && files.length > 1) throw new HttpError(422, 'Upload a video on its own. Photos can be uploaded together as a carousel.');
  if (files.length > 10) throw new HttpError(422, 'A carousel can have at most 10 photos.');
  const run = await withWorkspace(ws, async (db) => {
    const l = await one(db, 'select id, title, status, current_revision_id from listings where id = $1 for update', [listingId]);
    if (!l) throw new HttpError(404, 'Listing not found.');
    if (l.status !== 'verified') throw new HttpError(409, 'Confirm the listing facts first, so captions can be checked against them.');
    const open = await one(db, `select r.id, c.id as campaign_id from workflow_runs r join campaigns c on c.run_id = r.id
      where r.listing_id = $1 and r.status in ('needs_review','scheduled','needs_attention') and c.listing_revision_id = $2 order by r.created_at desc limit 1`, [listingId, l.current_revision_id]);
    if (open) return { runId: open.id as string, campaignId: open.campaign_id as string, title: l.title as string };
    const n = await one(db, `select count(*)::int as n from workflow_runs where listing_id = $1 and definition = 'own_media'`, [listingId]);
    const r = await one(db, `insert into workflow_runs(workspace_id, definition, trigger_key, listing_id, status, stage, next_action, created_by)
      values ($1,'own_media',$2,$3,'needs_review','review','Review and schedule your post',$4) returning id`, [ws, `own:${listingId}:${n.n + 1}`, listingId, userId]);
    const c = await one(db, 'insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,$5) returning id', [ws, r.id, listingId, l.current_revision_id, { goal: 'Posts from your own media', source: 'upload' }]);
    await audit(db, ws, { type: 'user', id: userId }, 'run.created', r.id, { listingId, own: true });
    await emit(db, ws, 'run.updated', { runId: r.id, status: 'needs_review' }, { runId: r.id });
    return { runId: r.id as string, campaignId: c.id as string, title: l.title as string };
  });
  if (video) { const reel = await addReel(ws, userId, run.campaignId, video, true); return { runId: run.runId, postId: reel.id, slot: 5, kind: 'reel' }; }
  const assetIds: string[] = [];
  for (const f of files) {
    try { assetIds.push(await withWorkspace(ws, (db) => addPhoto(db, ws, listingId, f.body))); }
    catch (e) { throw new HttpError(422, `${f.name || 'One file'} could not be read as a photo. Use JPEG, PNG or WebP.`); }
  }
  const unique = [...new Set(assetIds)];
  const post = await withWorkspace(ws, async (db) => {
    await db.query(`update assets set rights = 'agent_confirmed' where id = any($1)`, [unique]);
    const taken = (await many(db, 'select slot from post_versions where campaign_id = $1 and is_current and slot >= 6', [run.campaignId])).map((r) => r.slot as number);
    const slot = [6, 7, 8, 9].find((x) => !taken.includes(x));
    if (!slot) throw new HttpError(409, 'This review already has four posts of your own. Schedule or remove one first.');
    const facts = (await one(db, 'select rev.facts from campaigns c join listing_revisions rev on rev.id = c.listing_revision_id where c.id = $1', [run.campaignId])).facts as Facts;
    const where = [facts.city, facts.state].filter(Boolean).join(', ');
    const caption = isFashion() ? `${productName(facts)}.${facts.price ? ` ${shopMoney(facts.price)}.` : ''} ${facts.productUrl ? 'Link in bio to shop.' : 'Message us to order.'}`
      : `${facts.address}${where ? `, ${where}` : ''}.${facts.price ? ` Listed at $${facts.price.toLocaleString('en-US')}.` : ''} Message me for details or a private tour.`;
    const doc = { template: unique.length > 1 ? 'carousel' : 'feature', slides: unique.map((a) => ({ photoAssetId: a, eyebrow: '', headline: '', sub: '', footer: '' })) };
    const design = plainDesign(`${(isFashion() ? facts.name : facts.address) ?? 'Post'} · your post`, unique, (a) => assetUrl(ws, a));
    const p = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, warnings, created_by, design)
      values ($1,$2,$3,(select coalesce(max(version), 0) + 1 from post_versions where campaign_id = $2 and slot = $3),$4,$5,$6,$7,$8,$9,$10) returning id`, [ws, run.campaignId, slot, unique.length > 1 ? 'carousel' : 'photo', caption, `Photo of ${isFashion() ? productName(facts) : facts.address}.`, doc, validateCaption(caption, facts).warnings, userId, design]);
    await audit(db, ws, { type: 'user', id: userId }, 'post.own_media_added', p.id, { photos: unique.length });
    return { id: p.id as string, slot };
  });
  await renderPostVersion(ws, post.id, run.runId);
  await withWorkspace(ws, async (db) => { const { refreshRunStatus } = await import('./runs.js'); await refreshRunStatus(db, ws, run.runId); });
  return { runId: run.runId, postId: post.id, slot: post.slot, kind: unique.length > 1 ? 'carousel' : 'photo' };
}

/** Removes a Reel, or one of the agent's own posts, that has not been published. The drafted posts and the Story stay. */
export async function removeReel(ws: string, userId: string, postVersionId: string) {
  return withWorkspace(ws, async (db) => {
    const p = await one(db, `select p.id, p.slot, p.kind, p.campaign_id, c.run_id from post_versions p join campaigns c on c.id = p.campaign_id where p.id = $1 and p.is_current for update of p`, [postVersionId]);
    if (!p) throw new HttpError(404, 'Post not found.');
    if (p.kind !== 'reel' && p.slot < 6) throw new HttpError(422, 'Only the Reel and your own posts can be removed from a launch.');
    const live = await one(db, `select 1 from deliveries where post_version_id = $1 and status in ('confirmed','publishing','unknown')`, [p.id]);
    if (live) throw new HttpError(409, 'This Reel is already published or publishing.');
    await invalidateSlot(db, ws, p.campaign_id, p.slot, 'The post was removed.');
    await db.query('update post_versions set is_current = false where id = $1', [p.id]);
    await audit(db, ws, { type: 'user', id: userId }, 'post.reel_removed', p.id);
    await emit(db, ws, 'post.updated', { postVersionId: p.id }, { runId: p.run_id });
    return { ok: true };
  });
}

// Designs kept in the workspace to edit and download: a template drawn at a size that is not published to
// Instagram (a Facebook image, a postcard, a guide). Their pages are rendered when someone downloads them.
import { DateTime } from 'luxon';
import sharp from 'sharp';
import { z } from 'zod';
import { config } from '../config.js';
import { audit, many, one, withWorkspace, type Db } from '../db.js';
import { formeRenderEnabled, imagesToPdf, renderDesign, renderToken } from '../lib/formeRender.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { assetUrl } from './campaign.js';
import { finish, FORMATS, Sheet } from './layout.js';
import { offeredPieces, pieceById, type PieceCtx } from './pieces.js';
import { buildSocial, clean, loadListing, loadStyle, maintenanceList, SOCIAL_FORMATS, socialTemplate, templateCatalogue, themeOf, type Usage } from './templates.js';

const sizeInfo = (ids: string[]) => ids.map((id) => ({ id, label: FORMATS[id].label, width: FORMATS[id].px[0], height: FORMATS[id].px[1] }));
/** Everything that can be made: post templates with the sizes they come in, and the print and branding pieces. */
export function fullCatalogue() {
  return {
    templates: templateCatalogue().map((t) => ({ ...t, sizes: sizeInfo(SOCIAL_FORMATS) })),
    pieces: offeredPieces().map(({ id, category, name, about, sizes, fields, listing, minPhotos }) => ({ id, category, name, about, fields, listing, minPhotos: minPhotos ?? (listing === 'required' ? 1 : 0), sizes: sizeInfo(sizes) })),
  };
}

const makeSchema = z.object({ template: z.string().regex(/^[a-z_]{2,40}$/), listingId: z.string().uuid().nullish(), size: z.string().regex(/^[a-z0-9_]{2,30}$/).optional(), inputs: z.record(z.unknown()).default({}) });

/** Makes a downloadable design from a template and keeps it in the workspace. */
export async function makeDesign(ws: string, userId: string, raw: unknown) {
  const b = makeSchema.parse(raw);
  let design: any, title: string, usage: Usage = null, listingId: string | null = b.listingId ?? null, size: string;
  if (socialTemplate(b.template)) {
    if (!listingId) throw new HttpError(422, 'Choose a listing for this template.');
    size = b.size ?? 'facebook';
    if (size !== 'facebook') throw new HttpError(422, 'An Instagram post or story goes to review, not to your designs.');
    ({ design, title, usage } = await buildSocial(ws, listingId, b.template, b.inputs, size));
    title = `${title} · Facebook`;
  } else {
    const piece = pieceById(b.template);
    if (!piece) throw new HttpError(404, 'That template does not exist.');
    size = b.size ?? piece.sizes[0];
    if (!piece.sizes.includes(size)) throw new HttpError(422, `Choose one of these sizes: ${piece.sizes.map((s) => FORMATS[s].label).join(', ')}.`);
    if (piece.listing === 'none') listingId = null;
    if (piece.listing === 'required' && !listingId) throw new HttpError(422, 'Choose a listing for this template.');
    const listing = listingId ? await loadListing(ws, listingId, piece.minPhotos ?? (piece.listing === 'required' ? 1 : 0)) : null;
    const style = await loadStyle(ws);
    if (!clean(style.brand.displayName, 80)) throw new HttpError(422, 'Add the name shown on your posts in Settings first; it goes on every piece.');
    let jobs: string[] = [];
    if (piece.usesJobs) { const list = await maintenanceList(clean(b.inputs.month, 12) || DateTime.now().toFormat('LLLL')); jobs = list.bullets; usage = list.usage; }
    const ctx: PieceCtx = { facts: listing?.facts ?? null, photos: listing?.photos ?? [], brand: style.brand, inputs: b.inputs, jobs };
    const f = FORMATS[size];
    title = `${listing ? `${listing.l.title} · ` : ''}${piece.name}${piece.sizes.length > 1 ? ` · ${f.label}` : ''}`;
    design = finish(title, f, piece.build(new Sheet(f, themeOf(style.preset, style.brand), (a) => assetUrl(ws, a)), ctx), { template: piece.id, size });
  }
  return withWorkspace(ws, async (db) => {
    const n = await one(db, 'select count(*)::int as n from designs');
    if (n.n >= 300) throw new HttpError(409, 'You have 300 saved designs. Delete some you no longer need first.');
    const d = await one(db, 'insert into designs(workspace_id, listing_id, template, size, title, design, page_count, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
      [ws, listingId, b.template, size, title.slice(0, 200), design, design.pages.length, userId]);
    if (usage) await recordUsage(db, ws, { runId: null, stage: 'template_copy', kind: `model_${usage.tier}`, units: usage.inTokens + usage.outTokens, costUsd: usage.costUsd });
    await audit(db, ws, { type: 'user', id: userId }, 'design.created', d.id, { template: b.template, size });
    return { designId: d.id as string, title, size, pages: design.pages.length as number };
  });
}

/** Saved designs, newest first. Each carries its first page so the list can draw a preview. */
export async function listDesigns(db: Db) {
  const rows = await many(db, `select d.id, d.title, d.template, d.size, d.page_count, d.updated_at, d.listing_id, l.title as listing_title,
    jsonb_set(d.design, '{pages}', jsonb_build_array(d.design->'pages'->0)) as cover from designs d left join listings l on l.id = d.listing_id order by d.updated_at desc limit 120`);
  return rows.map((r) => ({ id: r.id, title: r.title, template: r.template, size: r.size, sizeLabel: FORMATS[r.size]?.label ?? r.size, pages: r.page_count, updatedAt: r.updated_at, listingId: r.listing_id, listingTitle: r.listing_title, cover: r.cover }));
}
export async function getDesign(db: Db, designId: string) {
  const d = await one(db, 'select id, title, size, design, page_count, updated_at from designs where id = $1', [designId]);
  if (!d) throw new HttpError(404, 'Design not found.');
  return d;
}
/** Stores a design edited in the editor. Its size is fixed by what it was made as. */
export async function saveDesignDoc(ws: string, userId: string, designId: string, design: any) {
  if (!design || typeof design !== 'object' || !Array.isArray(design.pages) || !design.pages.length) throw new HttpError(422, 'The design has no pages.');
  if (design.pages.length > 24) throw new HttpError(422, 'A design can have at most 24 pages.');
  for (const p of design.pages) if (!Array.isArray(p.elements) || p.elements.length > 400) throw new HttpError(422, 'A page has too many layers.');
  if (JSON.stringify(design).length > 3_000_000) throw new HttpError(422, 'The design is too large to save. Uploaded images should be listing photos.');
  return withWorkspace(ws, async (db) => {
    const cur = await getDesign(db, designId), f = FORMATS[cur.size];
    if (f && (design.width !== f.px[0] || design.height !== f.px[1])) throw new HttpError(422, `This design must stay ${f.px[0]} by ${f.px[1]} pixels.`);
    await db.query('update designs set design = $2, page_count = $3, updated_at = now() where id = $1', [designId, design, design.pages.length]);
    await audit(db, ws, { type: 'user', id: userId }, 'design.edited', designId, {});
    return { ok: true, version: 0 };
  });
}
export async function deleteDesign(db: Db, ws: string, userId: string, designId: string) {
  const d = await getDesign(db, designId);
  await db.query('delete from designs where id = $1', [designId]);
  await audit(db, ws, { type: 'user', id: userId }, 'design.deleted', designId, { title: d.title });
  return { ok: true };
}

/** Renders a saved design to a PDF of every page, or a PNG of one page. */
export async function designFile(ws: string, designId: string, as: 'pdf' | 'png', pageNumber = 1) {
  if (!formeRenderEnabled()) throw new HttpError(503, 'Downloads are not available on this server yet.');
  const d = await withWorkspace(ws, (db) => getDesign(db, designId));
  const copy = structuredClone(d.design);
  // The renderer has no session, so each listing photo gets a short-lived token.
  for (const page of copy.pages ?? []) for (const el of page.elements ?? []) {
    if (el.type !== 'image' || typeof el.src !== 'string') continue;
    if (el.ros?.assetId) el.src = `${config.internalBaseUrl}/api/assets/${el.ros.assetId}/image?rt=${renderToken(el.ros.assetId)}`;
    else if (el.src.startsWith('/')) el.src = `${config.internalBaseUrl}${el.src}`;
  }
  if (as === 'png') { const visible = copy.pages.filter((p: any) => !p.hidden); copy.pages = [visible[Math.min(Math.max(1, pageNumber), visible.length) - 1]]; }
  const images = await renderDesign(copy);
  const name = String(d.title).replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'design';
  if (as === 'png') return { body: await sharp(images[0]).png().toBuffer(), mime: 'image/png', name: `${name}${d.page_count > 1 ? ` - page ${pageNumber}` : ''}.png` };
  const f = FORMATS[d.size];
  return { body: await imagesToPdf(images, f?.inches ?? [copy.width / 150, copy.height / 150]), mime: 'application/pdf', name: `${name}.pdf` };
}

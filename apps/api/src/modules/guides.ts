// Guides: a short designed booklet an agent links from their Instagram bio. Each page is laid out as a Forme design
// (the same engine that designs posts) and drawn to an image. Publishing takes a snapshot, so later edits stay a
// draft until the agent updates the live guide.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { config } from '../config.js';
import { sha256, sign, verifySig } from '../lib/crypto.js';
import { FormeUnavailable, formeRenderEnabled, renderDesign, renderToken } from '../lib/formeRender.js';
import { HttpError } from '../lib/http.js';
import { normalizePhoto } from '../lib/render.js';
import { storage } from '../lib/storage.js';
import { W, H, FONTS, layoutBlock } from './design.js';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const guidePage = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/), title: z.string().trim().max(80).default(''), body: z.string().max(1500).default(''),
  layout: z.enum(['cover', 'image_top', 'image_bottom', 'text']).default('image_top'),
  imageAssetId: z.string().uuid().nullish(), docId: z.string().uuid().nullish(), docLabel: z.string().trim().max(60).default(''),
});
export type GuidePage = z.infer<typeof guidePage>;
export const guideSchema = z.object({
  pages: z.array(guidePage).max(20).default([]),
  branding: z.object({ kicker: z.string().trim().max(60).default(''), accent: hex.default('#b9661c'), paper: hex.default('#fbfaf7'), ink: hex.default('#1b1b1a'), headingFont: z.enum(FONTS).default('DM Serif Text'), bodyFont: z.enum(FONTS).default('DM Sans') }).default({}),
  gate: z.enum(['open', 'gated']).default('gated'), freePages: z.number().int().min(1).max(10).default(2),
  // Written only by publishing. What visitors see: the text and files as they were when the page images were drawn.
  live: z.object({ at: z.string(), hash: z.string(), gate: z.enum(['open', 'gated']), freePages: z.number(), pages: z.array(z.object({ title: z.string(), body: z.string(), key: z.string().nullable(), docId: z.string().nullable(), docLabel: z.string(), docName: z.string().nullable() })) }).optional(),
});
export type Guide = z.infer<typeof guideSchema>;

const pid = () => `p${randomUUID().slice(0, 8)}`;
/** The first pages of a new guide, made from its written sections. */
/**
 * Body text carries light formatting as plain marks, so it stays readable anywhere it is shown as text:
 * **bold**, *italic*, __underline__, and lines that begin with "• " or "1. " for lists.
 */
type Run = { start: number; end: number; style: { weight?: number; italic?: boolean; underline?: boolean } };
export function richToRuns(src: string): { text: string; runs: Run[] } {
  let text = '', bold = false, italic = false, underline = false;
  const marks: (Run['style'] | null)[] = [];
  for (let i = 0; i < src.length; i++) {
    if (src.startsWith('**', i)) { bold = !bold; i++; continue; }
    if (src.startsWith('__', i)) { underline = !underline; i++; continue; }
    if (src[i] === '*') { italic = !italic; continue; }
    text += src[i];
    marks.push(bold || italic || underline ? { ...(bold ? { weight: 700 } : {}), ...(italic ? { italic: true } : {}), ...(underline ? { underline: true } : {}) } : null);
  }
  const runs: Run[] = [];
  for (let start = 0; start < marks.length;) {
    let end = start + 1;
    const key = JSON.stringify(marks[start]);
    while (end < marks.length && JSON.stringify(marks[end]) === key) end++;
    if (marks[start]) runs.push({ start, end, style: marks[start]! });
    start = end;
  }
  return { text, runs };
}
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** The same text as HTML for the readable version of a page. Everything is escaped before any tag is added. */
export function richToHtml(src: string): string {
  const inline = (line: string) => escHtml(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\*\*|__|\*/g, '');
  const out: string[] = [];
  let para: string[] = [], list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => { if (para.length) out.push(`<p>${para.join('<br>')}</p>`); para = []; if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${x}</li>`).join('')}</${list.tag}>`); list = null; };
  for (const line of src.split('\n')) {
    const b = line.match(/^\s*[•\-]\s+(.*)$/), n = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const tag = b ? 'ul' : n ? 'ol' : null;
    if (tag) { if (para.length || (list && list.tag !== tag)) flush(); list ??= { tag, items: [] }; list.items.push(inline((b ?? n)![1])); }
    else if (!line.trim()) flush();
    else { if (list) flush(); para.push(inline(line)); }
  }
  flush();
  return out.join('');
}

export function pagesFromSections(title: string, intro: string, sections: { heading: string; body: string }[]): GuidePage[] {
  return [{ id: pid(), title, body: intro, layout: 'cover', docLabel: '' }, ...sections.map((s) => ({ id: pid(), title: s.heading.slice(0, 80), body: s.body.slice(0, 700), layout: 'text' as const, docLabel: '' }))];
}

// ---------- the Forme document ----------
const M = 84;
const serif = (f: string) => ['Cormorant Garamond', 'DM Serif Text', 'Georgia'].includes(f);
function lines(text: string, size: number, width: number, isSerif: boolean) {
  const per = Math.max(8, Math.floor(width / (size * (isSerif ? 0.46 : 0.5))));
  let n = 0;
  for (const part of text.split('\n')) { let cur = 0, k = 1; for (const w of part.split(/\s+/)) { if (cur && cur + 1 + w.length > per) { k++; cur = w.length; } else cur += (cur ? 1 : 0) + w.length; } n += k; }
  return n;
}

/**
 * One guide page as a Forme page (1080 by 1350, the same shape as an Instagram carousel slide). Layers carry a
 * `ros.stack` order so the editor's own font measurements can re-flow the column before it is drawn.
 */
function formePage(g: Guide, p: GuidePage, index: number, total: number, ctx: { guideTitle: string; agent: string; photoUrl: (assetId: string) => string }) {
  const b = g.branding, width = W - M * 2, els: any[] = [], block: any[] = [];
  const id = () => randomUUID();
  // One line only: a long guide name is shortened rather than wrapped over the rule beneath it.
  const full = (b.kicker || ctx.guideTitle).toUpperCase();
  const kicker = full.length > 36 ? `${full.slice(0, 34).trimEnd()}…` : full;
  const image = (h: number) => ({ id: id(), type: 'image', x: M, y: 0, w: width, h, src: ctx.photoUrl(p.imageAssetId!), label: 'Page image', corner: 14, crop: { x: 0, y: 0, zoom: 1 }, ros: { role: 'image', assetId: p.imageAssetId, gapAfter: 34 } });
  const text = (role: string, value: string, size: number, font: string, weight: number, gapAfter: number, extra: Record<string, unknown> = {}) =>
    ({ id: id(), type: 'text', label: role, x: M, y: 0, w: width, h: Math.round(size * (extra.lineHeight as number ?? 1.1) * lines(value, size, width, serif(font)) + 6), text: value, size, font, weight, color: b.ink, align: 'left', ...extra, ros: { role, gapAfter } });

  if (p.layout === 'cover') {
    if (p.imageAssetId) els.push({ id: id(), type: 'image', x: 0, y: 0, w: W, h: 620, src: ctx.photoUrl(p.imageAssetId), label: 'Cover image', crop: { x: 0, y: 0, zoom: 1 }, ros: { role: 'image', assetId: p.imageAssetId } });
    else els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Cover band', x: 0, y: 0, w: W, h: 620, color: b.accent, ros: { role: 'band' } });
    block.push(text('kicker', kicker, 26, b.bodyFont, 700, 22, { letterSpacing: 6, color: b.accent }));
    const big = (p.title || ctx.guideTitle).length <= 34;
    block.push(text('title', p.title || ctx.guideTitle, big ? 96 : 78, b.headingFont, 700, 26, { lineHeight: 1.04 }));
    if (p.body) block.push(text('body', richToRuns(p.body).text.slice(0, 260), 34, b.bodyFont, 400, 34, { lineHeight: 1.4, opacity: 0.86 }));
    // The agent's name follows the text in the same column, so it can never sit on top of it.
    if (ctx.agent) block.push(text('agent', ctx.agent, 30, b.bodyFont, 700, 0));
    block.forEach((x, i) => { x.ros.stack = i; });
    const anchor = { edge: 'top' as const, y: 690 };
    layoutBlock(block, anchor);
    els.push(...block);
    return { id: id(), background: b.paper, elements: els, ros: { anchor } };
  }

  const hasImage = Boolean(p.imageAssetId) && p.layout !== 'text';
  els.push({ id: id(), type: 'text', label: 'Guide name', x: M, y: M - 8, w: width, h: 34, text: kicker, size: 24, font: b.bodyFont, weight: 700, color: b.ink, align: 'left', letterSpacing: 6, ros: { role: 'kicker' } });
  els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Rule', x: M, y: M + 44, w: width, h: 3, color: b.accent, ros: { role: 'rule' } });
  // Type is as large as the page allows: a page without an image has room for bigger text.
  const rich = richToRuns(p.body);
  const long = rich.text.length > (hasImage ? 360 : 520);
  const bodySize = hasImage ? (long ? 30 : 36) : long ? 36 : 42;
  const imgH = long ? 400 : 500;
  const title = text('title', p.title || 'Untitled page', hasImage ? 76 : 84, b.headingFont, 700, 30, { lineHeight: 1.06 });
  const body = rich.text.trim() ? text('body', rich.text, bodySize, b.bodyFont, 400, 30, { lineHeight: 1.42, ...(rich.runs.length ? { runs: rich.runs } : {}) }) : null;
  block.push(title);
  if (hasImage && p.layout === 'image_top') block.push(image(imgH));
  if (body) block.push(body);
  if (hasImage && p.layout === 'image_bottom') block.push(image(imgH));
  if (p.docId) block.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Document', x: M, y: 0, w: width, h: 96, corner: 12, color: '#ffffff', stroke: '#d8d4cb', strokeWidth: 2,
    caption: { text: `${p.docLabel || 'Attached document'}  ·  download below`, font: b.bodyFont, size: 28, weight: 700, color: b.ink, align: 'center' }, ros: { role: 'doc', gapAfter: 0 } });
  block.forEach((x, i) => { x.ros.stack = i; });
  const anchor = { edge: 'top' as const, y: M + 84 };
  layoutBlock(block, anchor);
  els.push(...block);
  els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Footer rule', x: M, y: H - M - 58, w: width, h: 2, color: b.accent, ros: { role: 'rule' } });
  if (ctx.agent) els.push({ id: id(), type: 'text', label: 'Agent', x: M, y: H - M - 36, w: width * 0.7, h: 36, text: ctx.agent, size: 26, font: b.bodyFont, weight: 400, color: b.ink, align: 'left', opacity: 0.8, ros: { role: 'agent' } });
  els.push({ id: id(), type: 'text', label: 'Page number', x: M + width * 0.7, y: H - M - 36, w: width * 0.3, h: 36, text: String(index + 1).padStart(2, '0'), size: 26, font: b.bodyFont, weight: 700, color: b.ink, align: 'right', ros: { role: 'folio' } });
  void total;
  return { id: id(), background: b.paper, elements: els, ros: { anchor } };
}

export function guideDesign(g: Guide, ctx: { guideTitle: string; agent: string; photoUrl: (assetId: string) => string }, only?: number) {
  const pages = g.pages.map((p, i) => ({ p, i })).filter((x) => only === undefined || x.i === only);
  return { id: randomUUID(), title: ctx.guideTitle, width: W, height: H, format: 'Guide page', updated: Date.now(), pages: pages.map(({ p, i }) => formePage(g, p, i, g.pages.length, ctx)), ros: { auto: true, preset: 'guide' } };
}

const brandOf = async (db: Db) => (((await one(db, 'select brand from workspaces limit 1'))?.brand ?? {}) as { displayName?: string; tagline?: string; color?: string });
const hashOf = (g: Guide, title: string) => sha256(JSON.stringify([title, g.pages, g.branding, g.gate, g.freePages]));
/** Whether the live guide still matches the draft. */
export const liveState = (g: Guide, title: string) => (g.live ? { publishedAt: g.live.at, pages: g.live.pages.length, designed: g.live.pages.every((p) => p.key), stale: g.live.hash !== hashOf(g, title) } : null);

/** The design for one page of a draft, with image URLs the signed-in browser can load. Used for the live preview. */
export async function previewDesign(db: Db, ws: string, title: string, raw: unknown, index: number) {
  const g = guideSchema.parse(raw);
  if (!g.pages[index]) throw new HttpError(404, 'That page does not exist.');
  return guideDesign(g, { guideTitle: title, agent: (await brandOf(db)).displayName ?? '', photoUrl: (a) => `/api/assets/${a}/image?ws=${ws}` }, index);
}

/**
 * Draws every page and takes the snapshot visitors see. Without a renderer the snapshot still happens and the public
 * page lays the same content out in HTML, so a guide can always be published.
 */
export async function publishGuide(ws: string, userId: string, pageId: string) {
  const { page, g, agent, docs } = await withWorkspace(ws, async (db) => {
    const page = await one(db, `select id, title, content from pages where id = $1 and kind = 'guide'`, [pageId]);
    if (!page) throw new HttpError(404, 'Guide not found.');
    // A guide written before the builder existed has sections but no pages yet.
    const raw = page.content.guide?.pages?.length ? page.content.guide : { ...(page.content.guide ?? {}), pages: pagesFromSections(page.title, page.content.intro ?? '', page.content.sections ?? []) };
    const g = guideSchema.parse(raw);
    if (!g.pages.length) throw new HttpError(422, 'Add at least one page before publishing.');
    const empty = g.pages.find((p) => !p.title.trim() && !p.body.trim() && !p.imageAssetId);
    if (empty) throw new HttpError(422, `Page ${g.pages.indexOf(empty) + 1} is empty. Add something to it or delete it.`);
    const docs = await many(db, `select id, name from documents where subject_type = 'guide' and subject_id = $1`, [pageId]);
    return { page, g, agent: (await brandOf(db)).displayName ?? '', docs };
  });
  let images: Buffer[] | null = null;
  if (formeRenderEnabled()) {
    const design = guideDesign(g, { guideTitle: page.title, agent, photoUrl: (a) => `${config.internalBaseUrl}/api/assets/${a}/image?rt=${renderToken(a)}` });
    try { images = await renderDesign(design); if (images.length !== g.pages.length) images = null; }
    catch (e) { if (!(e instanceof FormeUnavailable)) console.warn(JSON.stringify({ level: 'warn', kind: 'guide_render_failed', error: String((e as Error).message).slice(0, 200) })); images = null; }
  }
  const stamp = Date.now().toString(36);
  const keys: (string | null)[] = [];
  for (let i = 0; i < g.pages.length; i++) { if (!images) { keys.push(null); continue; } const key = `guides/${ws}/${pageId}/${stamp}-${i}.jpg`; await storage.put(key, images[i], 'image/jpeg'); keys.push(key); }
  const old = (g.live?.pages ?? []).map((p) => p.key).filter(Boolean) as string[];
  const live = { at: new Date().toISOString(), hash: hashOf(g, page.title), gate: g.gate, freePages: g.freePages,
    pages: g.pages.map((p, i) => ({ title: p.title, body: p.body, key: keys[i], docId: p.docId ?? null, docLabel: p.docLabel, docName: docs.find((d) => d.id === p.docId)?.name ?? null })) };
  await withWorkspace(ws, async (db) => {
    await db.query(`update pages set content = jsonb_set(content, '{guide}', $2::jsonb), published = true, updated_at = now() where id = $1`, [pageId, JSON.stringify({ ...g, live })]);
    await audit(db, ws, { type: 'user', id: userId }, 'guide.published', pageId, { pages: g.pages.length, designed: Boolean(images) });
    await emit(db, ws, 'page.updated', { pageId });
  });
  for (const k of old) await storage.remove(k).catch(() => {});
  return { pages: g.pages.length, designed: Boolean(images) };
}

/** Stores an image the agent uploaded for a guide page. */
export const addGuideImage = (ws: string, pageId: string, upload: Buffer) => addPageImage(ws, pageId, upload, 'guide');
/** Stores an image the agent uploaded for one of their pages (a guide page, a quiz cover, a result photo). */
export async function addPageImage(ws: string, pageId: string, upload: Buffer, kind?: string) {
  let n: Awaited<ReturnType<typeof normalizePhoto>>;
  try { n = await normalizePhoto(upload); } catch (e) { throw new HttpError(422, (e as Error).message); }
  const hash = sha256(n.body);
  return withWorkspace(ws, async (db) => {
    if (!(await one(db, `select 1 from pages where id = $1 and ($2::text is null or kind = $2)`, [pageId, kind ?? null]))) throw new HttpError(404, kind === 'guide' ? 'Guide not found.' : 'Page not found.');
    const have = await one(db, `select id from assets where kind = 'photo' and content_hash = $1 and listing_id is null`, [hash]);
    if (have) return { assetId: have.id as string };
    const key = `guides/${ws}/img-${hash.slice(0, 24)}.jpg`;
    await storage.put(key, n.body, 'image/jpeg');
    const a = await one(db, `insert into assets(workspace_id, kind, object_key, content_hash, mime, width, height, rights) values ($1,'photo',$2,$3,'image/jpeg',$4,$5,'agent_confirmed') returning id`, [ws, key, hash, n.width, n.height]);
    return { assetId: a.id as string };
  });
}

// ---------- the public side ----------
export const guideToken = (pageId: string) => sign(`guide:${pageId}`);
const unlocked = (pageId: string, token?: string) => Boolean(token) && verifySig(`guide:${pageId}`, String(token));
/** A page image or attached file of the live guide. Pages past the free ones need the token given after the form. */
export async function publicGuideFile(db: Db, pageId: string, guide: Guide, what: { page: number } | { docId: string }, token?: string) {
  const live = guide.live;
  if (!live) return null;
  const index = 'page' in what ? what.page : live.pages.findIndex((p) => p.docId === what.docId);
  const p = live.pages[index];
  if (!p) return null;
  if (live.gate === 'gated' && index >= live.freePages && !unlocked(pageId, token)) return null;
  if ('page' in what) return p.key ? { key: p.key, mime: 'image/jpeg', name: null as string | null } : null;
  const d = await one(db, `select object_key, mime, name from documents where id = $1 and subject_type = 'guide' and subject_id = $2`, [what.docId, pageId]);
  return d ? { key: d.object_key as string, mime: d.mime as string, name: d.name as string } : null;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The guide as a visitor reads it: designed pages in order, the form where the free pages end, files to download. */
export function renderGuidePublic(d: { page: { id: string; slug: string; title: string }; content: { intro: string; optIn: boolean; guide: Guide }; brand: { displayName?: string; tagline?: string; color?: string } }, opts: { preview?: boolean; img?: (index: number) => string } = {}): string {
  const g = d.content.guide, b = g.branding, agent = d.brand.displayName ?? '';
  // A preview shows the draft; the public page shows the snapshot taken at publishing.
  const pages = !opts.preview && g.live ? g.live.pages : g.pages.map((p) => ({ title: p.title, body: p.body, key: null as string | null, docId: p.docId ?? null, docLabel: p.docLabel, docName: null as string | null }));
  const live = opts.preview && g.live && g.live.hash === hashOf(g, d.page.title) ? g.live.pages : !opts.preview ? g.live?.pages : undefined;
  const gate = opts.preview ? 'open' : g.live?.gate ?? g.gate, free = g.live?.freePages ?? g.freePages;
  const base = `/p/${d.page.slug}`;
  const img = opts.img ?? ((i: number) => `${base}/g/${i}`);
  const sheet = (p: (typeof pages)[number], i: number, locked: boolean) => {
    const drawn = live?.[i]?.key && !locked;
    const text = `<div class="txt${drawn ? ' sr' : ''}"><p class="k">${esc((b.kicker || d.page.title).toUpperCase())}</p><h2>${esc(p.title)}</h2>${richToHtml(p.body)}</div>`;
    const doc = p.docId && !locked && !opts.preview ? `<a class="doc" href="${base}/doc/${esc(p.docId)}" data-gated="${i >= free ? 1 : 0}">${esc(p.docLabel || p.docName || 'Download the document')}<span>Download</span></a>` : '';
    return `<section class="sheet" data-i="${i}">${drawn ? `<img src="${img(i)}" alt="" width="1080" height="1350" ${i ? 'loading="lazy"' : ''} data-gated="${i >= free ? 1 : 0}">` : ''}${text}${doc}</section>`;
  };
  const shown = gate === 'gated' ? pages.slice(0, free) : pages;
  const rest = gate === 'gated' ? pages.slice(free) : [];
  const cfg = JSON.stringify({ slug: d.page.slug, preview: Boolean(opts.preview), rest: rest.map((p, k) => ({ i: free + k, title: p.title, html: richToHtml(p.body), drawn: Boolean(live?.[free + k]?.key), docId: p.docId, docLabel: p.docLabel || p.docName || 'Download the document', kicker: (b.kicker || d.page.title).toUpperCase() })) }).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(d.page.title)}${agent ? ` · ${esc(agent)}` : ''}</title><meta name="description" content="${esc(d.content.intro || pages[0]?.body || '')}"><meta property="og:title" content="${esc(d.page.title)}">${live?.[0]?.key && !opts.preview ? `<meta property="og:image" content="${esc(config.publicBaseUrl)}${img(0)}">` : ''}
<style>
:root{--a:${b.accent};--ink:${b.ink};--paper:${b.paper};--muted:#66645f;--line:#dcd8cf}
*{box-sizing:border-box}body{margin:0;font:17px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#efece5}
main{max-width:600px;margin:0 auto;padding:0 0 56px;display:grid;gap:18px}
.who{display:flex;gap:14px;align-items:center;padding:18px 20px 0}.av{width:48px;height:48px;border-radius:50%;background:#fbe3c1;color:#8f4a12;display:grid;place-items:center;font-weight:700}.who small{display:block;color:var(--muted)}
.sheet{background:var(--paper);box-shadow:0 2px 14px rgba(0,0,0,.08);display:grid}.sheet img{display:block;width:100%;height:auto}
.txt{padding:28px 26px;display:grid;gap:12px}.txt .k{font-size:13px;font-weight:700;letter-spacing:.2em;padding-bottom:12px;border-bottom:3px solid var(--a);margin:0}.txt h2{font:700 30px/1.12 Georgia,"Times New Roman",serif;margin:6px 0 0;text-wrap:balance}.txt p{margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.doc{display:flex;justify-content:space-between;gap:12px;align-items:center;margin:0 20px 22px;padding:16px 18px;border:1px solid var(--line);border-radius:10px;background:#fff;color:inherit;text-decoration:none;font-weight:700}.sheet img+.sr+.doc,.sheet img+.doc{margin-top:18px}.doc span{font-weight:400;text-decoration:underline}
form{background:#fff;border:1px solid var(--line);border-radius:14px;padding:22px;display:grid;gap:12px;margin:0 16px}form h2{font:700 24px/1.2 Georgia,serif;margin:0}
label.f{display:block;font-weight:600;font-size:15px}label.f input{display:block;margin-top:6px;width:100%;font:inherit;padding:13px;border:1px solid #cfcabd;border-radius:10px}
.consent{display:flex;gap:10px;align-items:flex-start;font-size:15px}.consent input{width:20px;height:20px;margin-top:2px}.hp{position:absolute;left:-9999px;height:0;overflow:hidden}
button{padding:15px;border:0;border-radius:10px;background:#2b2b2b;color:#fff;font:inherit;font-weight:700;font-size:18px;cursor:pointer}button:disabled{opacity:.5}
#err{color:#a3261b;font-weight:600;font-size:15px;margin:0}#err:empty{display:none}.muted{color:var(--muted)}footer{text-align:center;color:var(--muted);font-size:13px;padding:0 20px}
:focus-visible{outline:3px solid color-mix(in srgb,var(--a) 50%,transparent);outline-offset:2px}
.bar{position:sticky;top:0;z-index:2;background:#1b1b1a;color:#fff;padding:10px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px}.bar button{padding:8px 14px;font-size:15px;background:#fff;color:#1b1b1a}
@media print{.bar,form,.who,footer{display:none}body{background:#fff}main{max-width:none;gap:0;padding:0}.sheet{box-shadow:none;break-after:page;break-inside:avoid}.sheet img{max-height:100vh;width:auto;margin:0 auto}}
</style></head><body>${opts.preview ? `<div class="bar"><span>Guide preview${g.live && live ? '' : ' · drawn in a simple layout until the guide is published'}</span><button onclick="window.print()">Print or save as PDF</button></div>` : ''}<main>
<div class="who"><span class="av">${esc((agent || d.page.title).split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span><span><strong>${esc(agent || d.page.title)}</strong>${d.brand.tagline ? `<small>${esc(d.brand.tagline)}</small>` : ''}</span></div>
${shown.map((p, i) => sheet(p, i, false)).join('')}
<div id="more"></div>
${rest.length ? `<form id="lead" novalidate><h2>Read the other ${rest.length} ${rest.length === 1 ? 'page' : 'pages'}</h2><p class="muted">${esc(rest.map((p) => p.title).filter(Boolean).join(' · '))}</p>
<label class="f">First name<input name="name" autocomplete="given-name" maxlength="100"></label><label class="f">Instagram handle<input name="instagram" placeholder="@yourhandle" maxlength="40" autocapitalize="none"></label><label class="f">Email<input name="email" type="email" autocomplete="email" maxlength="200"></label>
<label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
<label class="consent"><input type="checkbox" name="consent"> <span>${esc(agent || 'The agent')} may contact me about my request.</span></label>
${d.content.optIn ? '<label class="consent"><input type="checkbox" name="optIn"> <span>Send me homebuying tips, too.</span></label>' : ''}
<p id="err" role="alert"></p><button type="submit">Send me the guide</button></form>` : ''}
<footer>${esc(agent)}${agent ? ' · ' : ''}Equal Housing Opportunity</footer></main>
<script type="application/json" id="cfg">${cfg}</script>
<script>
(function(){var C=JSON.parse(document.getElementById('cfg').textContent),f=document.getElementById('lead'),more=document.getElementById('more');
if(location.hash==='#print')window.addEventListener('load',function(){setTimeout(function(){window.print()},500)});
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e}
function reveal(token){more.style.display='grid';more.style.gap='18px';C.rest.forEach(function(p){var s=el('section','sheet');if(p.drawn){var i=el('img');i.src='/p/'+C.slug+'/g/'+p.i+'?t='+encodeURIComponent(token);i.alt='';i.width=1080;i.height=1350;s.appendChild(i)}
var t=el('div','txt'+(p.drawn?' sr':''));t.appendChild(el('p','k',p.kicker));t.appendChild(el('h2','',p.title));var bd=el('div');bd.innerHTML=p.html;t.appendChild(bd);s.appendChild(t);
if(p.docId){var a=el('a','doc',p.docLabel);a.href='/p/'+C.slug+'/doc/'+p.docId+'?t='+encodeURIComponent(token);a.appendChild(el('span','','Download'));s.appendChild(a)}more.appendChild(s)});
var done=el('p','muted','Thank you! The rest of the guide is below.');done.setAttribute('role','status');done.style.textAlign='center';f.replaceWith(done);more.firstChild&&more.firstChild.scrollIntoView({behavior:'smooth'})}
if(!f)return;var err=document.getElementById('err');
f.addEventListener('submit',function(ev){ev.preventDefault();err.textContent='';var d=new FormData(f),v=function(k){return String(d.get(k)||'').trim()};
if(!v('name')){err.textContent='Please add your first name.';return}if(!v('instagram')&&!v('email')){err.textContent='Add your Instagram handle or an email address.';return}if(!f.consent.checked){err.textContent='Please tick the box so we may contact you.';return}
var b=f.querySelector('button');b.disabled=true;b.textContent='Sending…';
fetch('/p/'+C.slug+'/lead',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:v('name'),email:v('email'),instagram:v('instagram'),website:v('website'),consent:true,optIn:!!(f.optIn&&f.optIn.checked)})})
.then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Something went wrong. Please try again.');return j})}).then(function(j){reveal(j.token||'')}).catch(function(e){err.textContent=e.message;b.disabled=false;b.textContent='Send me the guide'})})})();
</script></body></html>`;
}

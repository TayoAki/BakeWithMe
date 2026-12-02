// Post designs in Forme's document format. Shebly fills a preset with the listing's photo and copy; the same
// document opens in the embedded Forme editor and is what gets rendered to the image that publishes.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Brand, SlideDoc } from '../lib/render.js';

export const W = 1080, H = 1350, STORY_H = 1920;
export const FONTS = ['Cormorant Garamond', 'DM Serif Text', 'Georgia', 'DM Sans', 'Bricolage Grotesque'] as const;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** A preset is a small set of style choices, not a free-form layout, so every post stays legible. */
export const presetParams = z.object({
  headlineFont: z.enum(FONTS), bodyFont: z.enum(FONTS),
  headlineSize: z.number().int().min(48).max(120), headlineWeight: z.union([z.literal(400), z.literal(700), z.literal(800)]),
  uppercaseHeadline: z.boolean(),
  textColor: hex, accent: hex, tagTextColor: hex,
  tagStyle: z.enum(['pill', 'square', 'outline', 'none']),
  position: z.enum(['bottom', 'top', 'center']), align: z.enum(['left', 'center']),
  fade: z.enum(['bottom', 'top', 'full', 'none']), fadeColor: hex, fadeOpacity: z.number().min(0).max(1),
  showFooter: z.boolean(), frame: z.number().int().min(0).max(48),
});
export type PresetParams = z.infer<typeof presetParams>;
export interface Preset { id: string; name: string; description: string; builtin: boolean; params: PresetParams; referenceUrl?: string | null }

export const BUILTIN_PRESETS: Preset[] = [
  { id: 'editorial', name: 'Editorial', description: 'Serif headline low on the photo with a light tag.', builtin: true, params: {
    headlineFont: 'Cormorant Garamond', bodyFont: 'DM Sans', headlineSize: 88, headlineWeight: 700, uppercaseHeadline: false, textColor: '#fffaf2', accent: '#fffaf2', tagTextColor: '#1a1a1a',
    tagStyle: 'pill', position: 'bottom', align: 'left', fade: 'bottom', fadeColor: '#140f0d', fadeOpacity: 0.82, showFooter: true, frame: 0 } },
  { id: 'modern', name: 'Modern', description: 'Bold sans headline with a warm accent tag.', builtin: true, params: {
    headlineFont: 'Bricolage Grotesque', bodyFont: 'DM Sans', headlineSize: 80, headlineWeight: 800, uppercaseHeadline: false, textColor: '#ffffff', accent: '#ee8a52', tagTextColor: '#1a1a1a',
    tagStyle: 'square', position: 'bottom', align: 'left', fade: 'bottom', fadeColor: '#0d0f14', fadeOpacity: 0.86, showFooter: true, frame: 0 } },
  { id: 'gallery', name: 'Gallery', description: 'Centred type inside a thin frame, like a print.', builtin: true, params: {
    headlineFont: 'DM Serif Text', bodyFont: 'DM Sans', headlineSize: 76, headlineWeight: 400, uppercaseHeadline: false, textColor: '#ffffff', accent: '#ffffff', tagTextColor: '#ffffff',
    tagStyle: 'outline', position: 'bottom', align: 'center', fade: 'full', fadeColor: '#101010', fadeOpacity: 0.42, showFooter: false, frame: 28 } },
  { id: 'headline', name: 'Headline', description: 'Large uppercase title at the top, details below it.', builtin: true, params: {
    headlineFont: 'Bricolage Grotesque', bodyFont: 'DM Sans', headlineSize: 84, headlineWeight: 800, uppercaseHeadline: true, textColor: '#ffffff', accent: '#1f3a34', tagTextColor: '#ffffff',
    tagStyle: 'pill', position: 'top', align: 'left', fade: 'top', fadeColor: '#0e1512', fadeOpacity: 0.8, showFooter: true, frame: 0 } },
];
export const DEFAULT_PRESET = 'editorial';

const id = () => randomUUID();
const M = 72;
/** A rough line count for placing text before the editor measures it with the real fonts. */
export function estimateLines(text: string, size: number, width: number, serif: boolean) {
  const perLine = Math.max(6, Math.floor(width / (size * (serif ? 0.46 : 0.52))));
  let lines = 0;
  for (const part of text.split('\n')) {
    let cur = 0, n = 1;
    for (const w of part.split(/\s+/)) { if (cur && cur + 1 + w.length > perLine) { n++; cur = w.length; } else cur += (cur ? 1 : 0) + w.length; }
    lines += n;
  }
  return lines;
}

/**
 * Builds the Forme design for one post: one page per slide. `ros` fields are ours: `ros.role` names a layer so
 * later edits can find it, and `ros.stack` lets the embedded page re-flow the text block after measuring fonts.
 */
export function buildDesign(opts: { title: string; preset: Preset; slides: SlideDoc[]; brand: Brand; photoUrl: (assetId: string) => string; story?: boolean }) {
  const p = opts.preset.params;
  // A Story is taller, and Instagram covers its top and bottom with its own controls, so text stays inside.
  const H = opts.story ? STORY_H : 1350, safeTop = opts.story ? 250 : 0, safeBottom = opts.story ? 300 : 0;
  const serif = (f: string) => ['Cormorant Garamond', 'DM Serif Text', 'Georgia'].includes(f);
  const inset = p.frame ? p.frame + 44 : M;
  const width = W - inset * 2;
  const pages = opts.slides.map((s) => {
    const els: any[] = [];
    const brandColor = /^#[0-9a-fA-F]{6}$/.test(opts.brand.color ?? '') ? opts.brand.color! : '#1f3a34';
    if (s.photoAssetId) els.push({ id: id(), type: 'image', x: 0, y: 0, w: W, h: H, src: opts.photoUrl(s.photoAssetId), label: 'Listing photo', crop: { x: 0, y: 0, zoom: 1 }, ros: { role: 'photo', assetId: s.photoAssetId } });
    if (p.fade !== 'none' && s.photoAssetId) {
      // A middle stop keeps the text area dark enough to read while the top of the fade stays soft.
      const mid = (position: number) => ({ middle: { color: p.fadeColor, position, opacity: p.fadeOpacity * 0.78 } });
      const g = p.fade === 'full' ? { fromOpacity: p.fadeOpacity, toOpacity: p.fadeOpacity } : p.fade === 'bottom' ? { fromOpacity: 0, toOpacity: p.fadeOpacity, ...mid(0.5) } : { fromOpacity: p.fadeOpacity, toOpacity: 0, ...mid(0.5) };
      const half = p.fade === 'full' ? { y: 0, h: H } : p.fade === 'bottom' ? { y: Math.round(H * 0.3), h: Math.round(H * 0.7) } : { y: 0, h: Math.round(H * 0.68) };
      els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Photo fade', x: 0, ...half, w: W, color: p.fadeColor, gradient: { from: p.fadeColor, to: p.fadeColor, angle: 90, ...g }, ros: { role: 'fade' } });
    }
    if (p.frame) els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Frame', x: p.frame, y: p.frame, w: W - p.frame * 2, h: H - p.frame * 2, color: '#000000', opacity: 1, gradient: { from: '#000000', to: '#000000', angle: 0, fromOpacity: 0, toOpacity: 0 }, stroke: p.textColor, strokeWidth: 2, ros: { role: 'frame' } });

    // The text block, top to bottom: tag, headline, subline. Heights are estimates until fonts are measured.
    const block: any[] = [];
    const tagText = s.eyebrow.toUpperCase();
    if (p.tagStyle !== 'none' && tagText) {
      const tw = Math.min(width, Math.max(150, tagText.length * 19 + 64));
      block.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Tag', x: p.align === 'center' ? (W - tw) / 2 : inset, y: 0, w: tw, h: 58,
        corner: p.tagStyle === 'pill' ? 29 : p.tagStyle === 'square' ? 8 : 29,
        color: p.accent, ...(p.tagStyle === 'outline' ? { gradient: { from: p.accent, to: p.accent, angle: 0, fromOpacity: 0, toOpacity: 0 }, stroke: p.accent, strokeWidth: 2 } : {}),
        caption: { text: tagText, font: p.bodyFont, size: 24, weight: 700, color: p.tagTextColor, align: 'center', letterSpacing: 3 }, ros: { role: 'tag', gapAfter: 26 } });
    }
    const hl = estimateLines(s.headline, p.headlineSize, width, serif(p.headlineFont));
    block.push({ id: id(), type: 'text', label: 'Headline', x: inset, y: 0, w: width, h: Math.round(p.headlineSize * 1.04 * hl + 5), text: s.headline, size: p.headlineSize, font: p.headlineFont, weight: p.headlineWeight,
      color: p.textColor, align: p.align, lineHeight: 1.04, ...(p.uppercaseHeadline ? { uppercase: true } : {}), ros: { role: 'headline', gapAfter: 18 } });
    if (s.sub) block.push({ id: id(), type: 'text', label: 'Details', x: inset, y: 0, w: width, h: 46, text: s.sub, size: 36, font: p.bodyFont, weight: 400, color: p.textColor, align: p.align, opacity: 0.94, ros: { role: 'sub', gapAfter: 0 } });

    const footerH = p.showFooter ? 118 : 0;
    const anchor = p.position === 'bottom' ? { edge: 'bottom', y: H - inset - footerH - safeBottom } : p.position === 'top' ? { edge: 'top', y: inset + 8 + safeTop } : { edge: 'center', y: H / 2 };
    block.forEach((b, i) => { b.ros.stack = i; });
    layoutBlock(block, anchor as any);
    els.push(...block);

    if (p.showFooter) {
      const fy = H - inset - 56 - safeBottom;
      els.push({ id: id(), type: 'shape', kind: 'Rectangle', label: 'Rule', x: inset, y: fy - 28, w: width, h: 2, color: p.textColor, opacity: 0.5, ros: { role: 'rule' } });
      if (opts.brand.displayName) els.push({ id: id(), type: 'text', label: 'Agent', x: inset, y: fy, w: width * 0.55, h: 42, text: opts.brand.displayName, size: 32, font: p.bodyFont, weight: 700, color: p.textColor, align: 'left', ros: { role: 'agent' } });
      if (s.footer) els.push({ id: id(), type: 'text', label: 'Footer', x: inset + width * 0.45, y: fy + 2, w: width * 0.55, h: 40, text: s.footer, size: 28, font: p.bodyFont, weight: 400, color: p.textColor, align: 'right', opacity: 0.88, ros: { role: 'footer' } });
    }
    return { id: id(), background: s.photoAssetId ? '#111111' : brandColor, elements: els, ros: { anchor } };
  });
  return { id: id(), title: opts.title, width: W, height: H, format: opts.story ? 'Instagram story' : 'Instagram portrait', updated: Date.now(), pages, ros: { auto: true, preset: opts.preset.id } };
}

/** A design that is just the agent's own image on each page. Nothing is added; they can add to it on the canvas. */
export function plainDesign(title: string, assetIds: string[], photoUrl: (assetId: string) => string) {
  return { id: id(), title, width: W, height: H, format: 'Instagram portrait', updated: Date.now(), ros: { auto: false, own: true },
    pages: assetIds.map((a) => ({ id: id(), background: '#111111', ros: {}, elements: [{ id: id(), type: 'image', x: 0, y: 0, w: W, h: H, src: photoUrl(a), label: 'Your photo', crop: { x: 0, y: 0, zoom: 1 }, ros: { role: 'photo', assetId: a } }] })) };
}

/** Stacks a text block against its anchor. The embedded page runs the same rule after measuring real heights. */
export function layoutBlock(block: any[], anchor: { edge: 'bottom' | 'top' | 'center'; y: number }) {
  const total = block.reduce((sum, b, i) => sum + b.h + (i < block.length - 1 ? b.ros.gapAfter ?? 0 : 0), 0);
  let y = anchor.edge === 'bottom' ? anchor.y - total : anchor.edge === 'top' ? anchor.y : anchor.y - total / 2;
  for (const b of block) { b.y = Math.round(y); y += b.h + (b.ros.gapAfter ?? 0); }
}

/** Finds a layer by the role we gave it, on the first page unless told otherwise. */
export function setRoleText(design: any, role: string, text: string, pageIndex = 0) {
  const el = design?.pages?.[pageIndex]?.elements?.find((e: any) => e.ros?.role === role);
  if (!el) return false;
  if (el.type === 'text') el.text = text; else if (el.caption) el.caption.text = text;
  return true;
}

/** Light structural check for a design coming back from the editor. Content is the agent's own. */
export function checkDesign(design: any, story = false): string | null {
  if (!design || typeof design !== 'object' || !Array.isArray(design.pages) || !design.pages.length) return 'The design has no pages.';
  if (design.width !== W || design.height !== (story ? STORY_H : H)) return story ? `Stories must stay ${W} by ${STORY_H} pixels.` : `Posts must stay ${W} by ${H} pixels.`;
  if (story && design.pages.filter((p: any) => !p.hidden).length !== 1) return 'A story is a single page.';
  if (design.pages.length > 10) return 'A carousel can have at most 10 slides.';
  for (const p of design.pages) if (!Array.isArray(p.elements) || p.elements.length > 120) return 'A slide has too many layers.';
  return null;
}

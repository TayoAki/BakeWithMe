// Template rendering: listing photo + brand overlay to a 1080x1350 JPEG. No synthetic photos are generated;
// a slide without a photo becomes a plain brand card.
import sharp from 'sharp';

export const RENDER_W = 1080, RENDER_H = 1350;
export interface SlideDoc { photoAssetId: string | null; eyebrow: string; headline: string; sub: string; footer: string }
export interface Brand { displayName?: string; color?: string }

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));
function wrap(text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '…'); }
  return lines;
}
const validColor = (c?: string) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#1f3a34');

export async function renderSlide(slide: SlideDoc, brand: Brand, photo: Buffer | null): Promise<Buffer> {
  const color = validColor(brand.color);
  const head = wrap(slide.headline, 20, 3), sub = wrap(slide.sub, 44, 2);
  const headY = RENDER_H - 250 - head.length * 84 - sub.length * 46;
  const font = `font-family="Helvetica, Arial, 'DejaVu Sans', sans-serif"`;
  const serif = `font-family="Georgia, 'Times New Roman', 'DejaVu Serif', serif"`;
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${RENDER_W}" height="${RENDER_H}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.78"/></linearGradient></defs>
    ${photo ? `<rect width="100%" height="100%" fill="url(#g)"/>` : `<rect width="100%" height="100%" fill="${color}"/>`}
    <rect x="64" y="64" width="${Math.max(120, slide.eyebrow.length * 23 + 60)}" height="64" rx="18" fill="#fffaf2" fill-opacity="${photo ? 0.94 : 0.16}"/>
    <text x="94" y="107" ${font} font-size="30" font-weight="700" letter-spacing="4" fill="${photo ? '#1a1a1a' : '#fff'}">${esc(slide.eyebrow.toUpperCase())}</text>
    ${head.map((l, i) => `<text x="72" y="${headY + i * 84}" ${serif} font-size="80" font-weight="700" fill="#fff">${esc(l)}</text>`).join('')}
    ${sub.map((l, i) => `<text x="72" y="${headY + head.length * 84 - 14 + i * 46}" ${font} font-size="36" fill="#fff" fill-opacity="0.92">${esc(l)}</text>`).join('')}
    <rect x="72" y="${RENDER_H - 150}" width="${RENDER_W - 144}" height="2" fill="#fff" fill-opacity="0.5"/>
    <text x="72" y="${RENDER_H - 88}" ${font} font-size="32" font-weight="600" fill="#fff">${esc(brand.displayName ?? '')}</text>
    <text x="${RENDER_W - 72}" y="${RENDER_H - 88}" text-anchor="end" ${font} font-size="30" fill="#fff" fill-opacity="0.85">${esc(slide.footer)}</text>
  </svg>`;
  const base = photo
    ? sharp(photo).rotate().resize(RENDER_W, RENDER_H, { fit: 'cover', position: 'attention' })
    : sharp({ create: { width: RENDER_W, height: RENDER_H, channels: 3, background: color } });
  return base.composite([{ input: Buffer.from(overlay) }]).jpeg({ quality: 88 }).toBuffer();
}

/** Validates an upload and normalizes it to a JPEG no larger than 2160px on the long edge. */
export async function normalizePhoto(input: Buffer): Promise<{ body: Buffer; width: number; height: number }> {
  if (input.length > 15 * 1024 * 1024) throw new Error('Photo is larger than 15 MB.');
  const meta = await sharp(input).metadata().catch(() => null);
  if (!meta?.width || !meta.height || !['jpeg', 'png', 'webp', 'heif', 'avif'].includes(meta.format ?? '')) throw new Error('That file is not a supported photo (JPEG, PNG, WebP or HEIC).');
  if (meta.width < 400 || meta.height < 400) throw new Error('Photo is too small. Use one at least 400px on each side.');
  const { data, info } = await sharp(input).rotate().resize(2160, 2160, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  return { body: data, width: info.width, height: info.height };
}

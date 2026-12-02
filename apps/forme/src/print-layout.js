import { convertDimension } from './dimensions.js';
import { visualBounds } from './design.js';

export const pointsPerPixel = 0.75;

export function printLayout(design, { bleedMm = 3, cropMarks = true } = {}) {
  if (!Number.isFinite(bleedMm) || bleedMm < 0 || bleedMm > 10) throw new Error('Bleed must be between 0 and 10 mm.');
  const bleedPx = convertDimension(bleedMm, 'mm');
  const bleed = bleedPx * pointsPerPixel;
  const markGap = 3;
  const markLength = 9;
  const margin = cropMarks ? markGap + markLength + 1 : 0;
  const width = design.width * pointsPerPixel;
  const height = design.height * pointsPerPixel;
  const trim = { x: margin + bleed, y: margin + bleed, width, height };
  const artwork = { x: margin, y: margin, width: width + 2 * bleed, height: height + 2 * bleed };
  const media = [artwork.width + 2 * margin, artwork.height + 2 * margin];
  const marks = [];
  if (cropMarks) {
    for (const x of [trim.x, trim.x + width]) {
      marks.push([{ x, y: margin - markGap }, { x, y: margin - markGap - markLength }]);
      marks.push([{ x, y: media[1] - margin + markGap }, { x, y: media[1] - margin + markGap + markLength }]);
    }
    for (const y of [trim.y, trim.y + height]) {
      marks.push([{ x: margin - markGap, y }, { x: margin - markGap - markLength, y }]);
      marks.push([{ x: media[0] - margin + markGap, y }, { x: media[0] - margin + markGap + markLength, y }]);
    }
  }
  return { bleedPx, trim, artwork, media, marks, margin };
}

export function hasShortBleed(page, { width, height }, bleedPx) {
  return bleedPx > 0 && page.elements.some((item) => {
    if (!['image', 'shape'].includes(item.type) || item.opacity === 0) return false;
    const { x, y, w, h } = visualBounds([item]);
    const right = x + w;
    const bottom = y + h;
    if (right <= 0 || bottom <= 0 || x >= width || y >= height) return false;
    return (x <= 0.5 && x > -bleedPx + 0.5) || (y <= 0.5 && y > -bleedPx + 0.5) ||
      (right >= width - 0.5 && right < width + bleedPx - 0.5) ||
      (bottom >= height - 0.5 && bottom < height + bleedPx - 0.5);
  });
}

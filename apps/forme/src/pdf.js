import fontkit from '@pdf-lib/fontkit';
import { clip, degrees, endPath, PDFDocument, popGraphicsState, pushGraphicsState, rectangle, rgb, setCharacterSpacing, StandardFonts } from 'pdf-lib';
import { paint, preparePage } from './design.js';
import { captionOf, fontString, layoutText, textSegments } from './text.js';
import { pdfFontPath } from './typography.js';
import { pointsPerPixel as point, printLayout } from './print-layout.js';

const fontBytes = new Map();
const characterSets = new WeakMap();

function pdfColor(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return rgb((value >>> 16) / 255, (value >>> 8 & 255) / 255, (value & 255) / 255);
}

function fontFor(pdf, fonts, { font, weight, italic }) {
  const bold = weight >= 600;
  const base = font === 'Courier New' ? 'Courier' : 'TimesRoman';
  const standard = base + (bold && italic ? (base === 'Courier' ? 'BoldOblique' : 'BoldItalic')
    : italic ? (base === 'Courier' ? 'Oblique' : 'Italic') : bold ? 'Bold' : '');
  const path = pdfFontPath(font, weight);
  const key = path ?? standard;
  if (!fonts.has(key)) {
    if (!path) fonts.set(key, pdf.embedFont(StandardFonts[standard]));
    else {
      if (!fontBytes.has(path)) {
        const request = fetch(path).then((response) => {
          if (!response.ok) throw new Error('A PDF font could not be loaded.');
          return response.arrayBuffer();
        }).catch((error) => { fontBytes.delete(path); throw error; });
        fontBytes.set(path, request);
      }
      // Fontkit's runtime TrueType subsetter can write invalid glyph outlines for display fonts.
      fonts.set(key, fontBytes.get(path).then((bytes) => pdf.embedFont(bytes)));
    }
  }
  return fonts.get(key);
}

function location(item, x, y, pageHeight, margin) {
  const angle = (item.rotation ?? 0) * Math.PI / 180;
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  return {
    x: margin + (cx + (x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle)) * point,
    y: margin + (pageHeight - cy - (x - cx) * Math.sin(angle) - (y - cy) * Math.cos(angle)) * point,
  };
}

function supportsText(font, text) {
  if (!characterSets.has(font)) characterSets.set(font, new Set(font.getCharacterSet()));
  const available = characterSets.get(font);
  return Array.from(text).every((character) => available.has(character.codePointAt(0)));
}

export async function checkPdfText(pages) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = new Map();
  let raster = 0;
  const substitutions = new Set();
  for (const item of pages.flatMap((page) => page.elements)) {
    const caption = captionOf(item);
    if (!caption?.text.trim()) continue;
    const fallback = new Set();
    let asImage = item.flipX || item.flipY;
    if (!asImage) {
      for (const { text, style: overrides } of textSegments(caption)) {
        const style = { ...caption, ...overrides };
        const visible = (style.uppercase ? text.toUpperCase() : text).replace(/\n/g, '');
        if (!visible) continue;
        if (!supportsText(await fontFor(pdf, fonts, style), visible)) asImage = true;
        if (!pdfFontPath(style.font, style.weight)) fallback.add(style.font);
      }
    }
    if (asImage) raster++;
    else fallback.forEach((font) => substitutions.add(font));
  }
  return { raster, substitutions: [...substitutions] };
}

export async function digitalPdf(design, pages, print) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(design.title);
  const fonts = new Map();
  const canvas = document.createElement('canvas');
  const measurement = document.createElement('canvas').getContext('2d');
  const geometry = print ? printLayout(design, print) : null;
  const margin = geometry?.margin ?? 0;
  const bleedPx = geometry?.bleedPx ?? 0;
  const frame = { width: design.width + 2 * bleedPx, height: design.height + 2 * bleedPx };
  const width = frame.width * point;
  const height = frame.height * point;
  const rasterScale = geometry ? Math.min(300 / 96, 5000 / Math.max(frame.width, frame.height),
    Math.sqrt(14_000_000 / (frame.width * frame.height))) : Math.min(1, 4096 / Math.max(frame.width, frame.height));
  try {
    for (const page of pages) {
      const images = await preparePage(page);
      if ([...images.values()].some((image) => !image)) throw new Error('An image could not be loaded. Replace it before downloading.');
      const output = pdf.addPage(geometry?.media ?? [width, height]);
      if (geometry) {
        const { trim, artwork } = geometry;
        output.setTrimBox(trim.x, trim.y, trim.width, trim.height);
        output.setBleedBox(artwork.x, artwork.y, artwork.width, artwork.height);
        output.pushOperators(pushGraphicsState(), rectangle(margin, margin, width, height), clip(), endPath());
      }
      output.drawRectangle({ x: margin, y: margin, width, height, color: pdfColor(page.background) });
      let raster = [];
      async function flush() {
        if (!raster.length) return;
        paint(canvas, frame, { elements: raster }, images, rasterScale, true);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('A PDF artwork layer could not be rendered.');
        output.drawImage(await pdf.embedPng(await blob.arrayBuffer()), { x: margin, y: margin, width, height });
        raster = [];
      }

      for (const original of page.elements) {
        const item = bleedPx ? { ...original, x: original.x + bleedPx, y: original.y + bleedPx } : original;
        const caption = captionOf(item);
        if (!caption || item.flipX || item.flipY) {
          raster.push(item);
          continue;
        }
        const { parts } = layoutText(caption, measurement);
        const runs = await Promise.all(parts.map(async (part) => ({
          ...part, font: await fontFor(pdf, fonts, part.style),
        })));
        const printable = runs.every(({ text, font }) => supportsText(font, text));
        if (!printable) {
          raster.push(item);
          continue;
        }
        if (item.type === 'shape') raster.push({ ...item, caption: undefined });
        await flush();
        for (const { text, x, y, width: runWidth, style, font } of runs) {
          measurement.font = fontString(style);
          measurement.textBaseline = 'top';
          const ascentAtTop = measurement.measureText(text).actualBoundingBoxAscent;
          measurement.textBaseline = 'alphabetic';
          const baseline = measurement.measureText(text).actualBoundingBoxAscent - ascentAtTop;
          const color = pdfColor(style.color ?? '#222131');
          const opacity = item.opacity ?? 1;
          if (caption.letterSpacing) output.pushOperators(setCharacterSpacing(caption.letterSpacing * point));
          output.drawText(text, {
            ...location(item, x, y + baseline, frame.height, margin), color, opacity, font,
            size: style.size * point, rotate: degrees(-(item.rotation ?? 0)),
            xSkew: degrees(pdfFontPath(style.font, style.weight) && style.italic ? 12 : 0),
          });
          if (caption.letterSpacing) output.pushOperators(setCharacterSpacing(0));
          for (const distance of [style.underline && style.size, style.strikethrough && style.size * 0.55]) {
            if (!distance) continue;
            output.drawLine({ start: location(item, x, y + distance, frame.height, margin),
              end: location(item, x + runWidth, y + distance, frame.height, margin), color, opacity,
              thickness: Math.max(1, style.size / 18) * point });
          }
        }
      }
      await flush();
      if (geometry) {
        output.pushOperators(popGraphicsState());
        for (const [start, end] of geometry.marks) output.drawLine({ start, end, color: rgb(0, 0, 0), thickness: 0.3 });
      }
    }
    return new Blob([await pdf.save()], { type: 'application/pdf' });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

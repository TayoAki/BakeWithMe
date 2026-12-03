// A small drawing kit for template designs. A template draws on a Sheet in "units" (the sheet is always `vw` units
// wide, whatever it is printed at), and the finished design is scaled to real pixels for the editor and renderer.
import { randomUUID } from 'node:crypto';
import { estimateLines } from './design.js';

export interface Theme { ink: string; paper: string; soft: string; line: string; accent: string; head: string; headWeight: number; body: string }
/** One size a design can be made at. `px` is the real canvas; `vw` the width templates draw in; `inches` its printed size. */
export interface Format { id: string; label: string; px: [number, number]; vw: number; inches: [number, number]; safe?: [number, number] }

export const FORMATS: Record<string, Format> = Object.fromEntries(([
  ['post', 'Instagram post', 1080, 1350, 1080, 7.5, 9.375],
  ['story', 'Instagram story', 1080, 1920, 1080, 7.5, 13.333],
  ['facebook', 'Facebook post', 1200, 1000, 1080, 8, 6.667],
  ['fb_cover', 'Facebook cover', 1640, 624, 1640, 10.933, 4.16],
  ['letter', 'Letter page', 1700, 2200, 1080, 8.5, 11],
  ['postcard_6x4', 'Postcard 6 × 4 in', 1800, 1200, 1080, 6, 4],
  ['postcard_7x5', 'Postcard 7 × 5 in', 2100, 1500, 1080, 7, 5],
  ['postcard_11x6', 'Postcard 11 × 6 in', 3300, 1800, 1500, 11, 6],
  ['hanger_large', 'Door hanger 4.5 × 11 in', 1350, 3300, 600, 4.5, 11],
  ['hanger_small', 'Door hanger 3.5 × 8.5 in', 1050, 2550, 600, 3.5, 8.5],
  ['card', 'Business card 3.5 × 2 in', 1050, 600, 1050, 3.5, 2],
  ['phone', 'Phone screen', 1080, 1920, 1080, 7.5, 13.333],
  ['signature', 'Email signature', 1200, 400, 1200, 6, 2],
  ['square', 'Square', 1200, 1200, 1080, 4, 4],
  ['slide', 'Slide 16:9', 1920, 1080, 1920, 13.333, 7.5],
  ['sign', 'Sign 18 × 24 in', 1800, 2400, 1080, 18, 24],
] as const).map(([id, label, w, h, vw, wi, hi]) => [id, { id, label, px: [w, h], vw, inches: [wi, hi], ...(id === 'story' ? { safe: [250, 300] } : {}) } as Format]));

const SERIF = ['Cormorant Garamond', 'DM Serif Text', 'Georgia'];
const SCRIPT = ['Pinyon Script', 'Explora'];
const id = () => randomUUID();

export class Sheet {
  els: any[] = [];
  readonly w: number; readonly h: number; readonly k: number;
  /** Where words may go: a story keeps clear of Instagram's own controls. */
  readonly top: number; readonly bottom: number;
  constructor(readonly f: Format, readonly t: Theme, private url: (assetId: string) => string) {
    this.k = f.px[0] / f.vw; this.w = f.vw; this.h = f.px[1] / this.k;
    this.top = f.safe?.[0] ?? 0; this.bottom = this.h - (f.safe?.[1] ?? 0);
  }
  get landscape() { return this.w > this.h * 1.15; }
  measure(value: string, size: number, w: number, font = this.t.body, lh = 1.25) {
    // Script faces set narrower than a serif at the same size.
    const lines = estimateLines(value, SCRIPT.includes(font) ? size * 0.72 : size, w, SERIF.includes(font) || SCRIPT.includes(font));
    return Math.round(size * lh * lines + size * 0.16);
  }
  text(label: string, value: string, x: number, y: number, w: number, size: number, o: Record<string, unknown> = {}) {
    const font = (o.font as string) ?? this.t.body, lh = (o.lineHeight as number) ?? 1.25;
    const el = { id: id(), type: 'text', label, x, y, w, h: this.measure(value, size, w, font, lh), text: value, size, font, weight: 400, color: this.t.ink, align: 'left', lineHeight: lh, ...o, ros: { role: label.toLowerCase() } };
    this.els.push(el); return el;
  }
  head(label: string, value: string, x: number, y: number, w: number, size: number, o: Record<string, unknown> = {}) {
    return this.text(label, value, x, y, w, size, { font: this.t.head, weight: this.t.headWeight, lineHeight: 1.1, ...o });
  }
  rect(label: string, x: number, y: number, w: number, h: number, color: string, o: Record<string, unknown> = {}) {
    const el = { id: id(), type: 'shape', kind: 'Rectangle', label, x, y, w, h, color, ...o, ros: { role: label.toLowerCase() } };
    this.els.push(el); return el;
  }
  /** An outline with nothing inside it (the fill is fully transparent). */
  outline(label: string, x: number, y: number, w: number, h: number, stroke: string, width: number, o: Record<string, unknown> = {}) {
    return this.rect(label, x, y, w, h, stroke, { gradient: { from: stroke, to: stroke, angle: 0, fromOpacity: 0, toOpacity: 0 }, stroke, strokeWidth: width, ...o });
  }
  circle(label: string, x: number, y: number, d: number, color: string, o: Record<string, unknown> = {}) { return this.rect(label, x, y, d, d, color, { kind: 'Circle', ...o }); }
  /** A dark-to-clear wash over a photo so words on it can be read. */
  shade(x: number, y: number, w: number, h: number, opacity = 0.78, color = '#14110d') {
    return this.rect('Photo fade', x, y, w, h, color, { gradient: { from: color, to: color, angle: 90, fromOpacity: 0, toOpacity: opacity, middle: { color, position: 0.5, opacity: opacity * 0.7 } } });
  }
  photo(assetId: string | undefined | null, x: number, y: number, w: number, h: number, o: Record<string, unknown> = {}) {
    if (!assetId) return null;
    const el = { id: id(), type: 'image', x, y, w, h, src: this.url(assetId), label: 'Listing photo', crop: { x: 0, y: 0, zoom: 1 }, ...o, ros: { role: 'photo', assetId } };
    this.els.push(el); return el;
  }
  flow(x: number, w: number) { return new Flow(this, x, w); }
  /** Ends the page being drawn and starts the next one. */
  page(background = this.t.paper) { const p = { id: id(), background, elements: this.els, ros: {} }; this.els = []; return p; }
}

/** A column of things stacked top to bottom, measured before it is placed so it can be centred or bottom-aligned. */
export class Flow {
  private items: { h: number; draw: (y: number) => void }[] = [];
  constructor(private s: Sheet, readonly x: number, readonly w: number) {}
  text(label: string, value: string, size: number, o: Record<string, unknown> = {}) {
    if (!value) return this;
    const font = (o.font as string) ?? this.s.t.body, lh = (o.lineHeight as number) ?? 1.25;
    this.items.push({ h: this.s.measure(value, size, this.w, font, lh), draw: (y) => { this.s.text(label, value, this.x, y, this.w, size, o); } });
    return this;
  }
  head(label: string, value: string, size: number, o: Record<string, unknown> = {}) { return this.text(label, value, size, { font: this.s.t.head, weight: this.s.t.headWeight, lineHeight: 1.1, ...o }); }
  /** Small spaced capitals above a headline. */
  tag(value: string, size = 24, o: Record<string, unknown> = {}) { return this.text('Tag', value.toUpperCase(), size, { weight: 700, color: this.s.t.accent, letterSpacing: size * 0.2, ...o }); }
  gap(h: number) { this.items.push({ h, draw: () => {} }); return this; }
  box(h: number, draw: (y: number) => void) { this.items.push({ h, draw }); return this; }
  rule(width = 80, thickness = 4, align: 'left' | 'center' = 'left', color = this.s.t.accent) {
    return this.box(thickness, (y) => { this.s.rect('Rule', align === 'center' ? this.x + (this.w - width) / 2 : this.x, y, width, thickness, color); });
  }
  /** A list with a small square mark before each item. */
  bullets(items: string[], size: number, o: { gap?: number; check?: boolean; color?: string } = {}) {
    const mark = Math.round(size * 0.62), indent = Math.round(size * 1.25);
    items.forEach((b, i) => {
      const h = this.s.measure(b, size, this.w - indent, undefined, 1.3);
      this.items.push({ h: h + (o.gap ?? size * 0.5), draw: (y) => {
        if (o.check) this.s.outline(`Box ${i + 1}`, this.x, y + size * 0.2, mark, mark, this.s.t.ink, Math.max(1.5, size * 0.07), { corner: mark * 0.15 });
        else this.s.rect(`Mark ${i + 1}`, this.x, y + size * 0.36, mark * 0.7, mark * 0.7, o.color ?? this.s.t.accent, { corner: mark * 0.18 });
        this.s.text(`Item ${i + 1}`, b, this.x + indent, y, this.w - indent, size, { lineHeight: 1.3 });
      } });
    });
    return this;
  }
  get height() { return this.items.reduce((n, i) => n + i.h, 0); }
  at(y: number) { for (const i of this.items) { i.draw(Math.round(y)); y += i.h; } return y; }
  center(top: number, bottom: number) { return this.at(top + Math.max(0, (bottom - top - this.height) / 2)); }
  up(bottom: number) { return this.at(bottom - this.height); }
}

const SCALED = ['x', 'y', 'w', 'h', 'size', 'corner', 'strokeWidth', 'letterSpacing'];
/** Turns drawn pages into a finished design at the format's real pixel size. */
export function finish(title: string, f: Format, pages: any[], ros: Record<string, unknown>) {
  const k = f.px[0] / f.vw;
  const scale = (o: any) => { for (const key of SCALED) if (typeof o[key] === 'number') o[key] = Math.round(o[key] * k * 100) / 100; if (o.caption) scale(o.caption); return o; };
  if (k !== 1) for (const p of pages) p.elements.forEach(scale);
  return { id: id(), title, width: f.px[0], height: f.px[1], format: f.label, updated: Date.now(), ros: { auto: false, ...ros }, pages };
}

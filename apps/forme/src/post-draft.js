import { paint, visualBounds } from './design.js';
import { captionOf, layoutText } from './text.js';

const bottom = ({ y, h }) => y + h;
const right = ({ x, w }) => x + w;
const inside = (box, area) => box.x >= area.x - 1 && box.y >= area.y - 1 &&
  right(box) <= right(area) + 1 && bottom(box) <= bottom(area) + 1;
const overlaps = (a, b) => Math.min(right(a), right(b)) - Math.max(a.x, b.x) > 2 &&
  Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > 2;

function makeTextCheck(page, { width, height }, measure) {
  const canvas = { x: 0, y: 0, w: width, h: height };
  const entries = page.elements.flatMap((item, index) => {
    const text = captionOf(item);
    if (!text?.text.trim() || item.opacity === 0) return [];
    // A band or card is a local boundary when the text box starts inside it.
    const card = item.type === 'shape' ? item : page.elements.slice(0, index)
      .filter((layer) => layer.type === 'shape' && layer.kind === 'Rectangle' && !layer.rotation &&
        layer.h > 20 && layer.h < height * 0.4 && layer.opacity !== 0 &&
        inside({ x: text.x, y: text.y, w: text.w, h: 1 }, layer))
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    return [{ item, card, ...measure(text, item) }];
  });
  function issues(entry, boxes = entry.boxes) {
    const reasons = [];
    if (boxes.some((box) => !inside(box, canvas))) reasons.push('Text extends beyond the page.');
    if (entry.card && boxes.some((box) => !inside(box, visualBounds([entry.card])))) {
      reasons.push('Text extends beyond its card or band.');
    }
    if (entry.item.placement !== 'free' && entries.some((other) => other !== entry && other.item.placement !== 'free' &&
      boxes.some((box) => other.boxes.some((candidate) => overlaps(box, candidate))))) {
      reasons.push('Text overlaps another text layer.');
    }
    return reasons;
  }
  return { entries, issues };
}

function measureInk(text, item) {
  const rotation = (item.rotation ?? 0) * Math.PI / 180;
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const measured = layoutText(text, undefined, true);
  const boxes = measured.parts.flatMap(({ ink }) => {
    if (!ink) return [];
    if (!rotation && !item.flipX && !item.flipY) return [ink];
    const dx = (ink.x + ink.w / 2 - cx) * (item.flipX ? -1 : 1);
    const dy = (ink.y + ink.h / 2 - cy) * (item.flipY ? -1 : 1);
    return [visualBounds([{ ...ink, rotation: item.rotation,
      x: cx + dx * Math.cos(rotation) - dy * Math.sin(rotation) - ink.w / 2,
      y: cy + dx * Math.sin(rotation) + dy * Math.cos(rotation) - ink.h / 2 }])];
  });
  return { boxes, height: measured.height + 5 };
}

const linear = (value) => value <= 10.31475 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4;
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const channels = (hex) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));

export function contrastIssues(page, design, images) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 320 / Math.max(design.width, design.height));
  try {
    return page.elements.flatMap((item, index) => {
      const text = captionOf(item);
      if (!text?.text.trim() || item.opacity === 0 || item.rotation || item.flipX || item.flipY) return [];
      const elements = page.elements.slice(0, index).filter((layer) => layer.type !== 'text');
      if (item.type === 'shape') elements.push({ ...item, caption: undefined });
      paint(canvas, design, { background: page.background, elements }, images, scale);
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
      const samples = [];
      for (const { ink, style } of layoutText(text, undefined, true).parts) {
        if (!ink?.w || !ink.h) continue;
        const color = channels(style.color ?? '#222131');
        const opacity = item.opacity ?? 1;
        const threshold = (style.size >= 24 || (style.weight >= 700 && style.size >= 18.67)) ? 3 : 4.5;
        for (const fraction of [0.2, 0.5, 0.8]) {
          const x = Math.floor((ink.x + ink.w * fraction) * width / design.width);
          const y = Math.floor((ink.y + ink.h / 2) * height / design.height);
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          const offset = (y * width + x) * 4;
          const backdrop = pixels.subarray(offset, offset + 3);
          const background = luminance(backdrop);
          samples.push({ color, opacity, backdrop, background, threshold });
        }
      }
      function failures(ink) {
        return samples.filter(({ color, opacity, backdrop, background, threshold }) => {
          const foreground = luminance((ink ?? color).map((value, i) => value * opacity + backdrop[i] * (1 - opacity)));
          return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05) < threshold;
        }).length;
      }
      if (!samples.length || failures() < samples.length / 2) return [];
      const suggestedColor = item.type === 'text' && !item.runs?.length && item.placement !== 'free'
        ? ['#17151e', '#ffffff'].find((color) => failures(channels(color)) === 0)
        : undefined;
      return [{ id: item.id, suggestedColor }];
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function layoutIssues(page, design, measure = measureInk) {
  const check = makeTextCheck(page, design, measure);
  return check.entries.flatMap((entry) => {
    const reasons = check.issues(entry);
    return reasons.length ? [{ id: entry.item.id, reasons }] : [];
  });
}

export function fitLayerText(page, design, id, measure = measureInk) {
  const check = makeTextCheck(page, design, measure);
  const entry = check.entries.find(({ item }) => item.id === id);
  if (!entry || page.locked || page.hidden || entry.item.locked || entry.item.rotation || !check.issues(entry).length) return null;
  const { item } = entry;
  const text = captionOf(item);
  const floor = Math.max(12, Math.ceil(Math.min(design.width, design.height) * 0.012));
  const smallest = Math.min(text.size, ...(text.runs ?? []).map(({ style }) => style.size ?? text.size));
  const minimum = Math.ceil(text.size * floor / smallest);
  const maximum = Math.floor(text.size - 0.01);
  if (smallest < floor) return null;
  function checkSize(size, offset = 0) {
    const scaled = { size };
    if (text.runs) scaled.runs = text.runs.map((run) => run.style.size === undefined ? run :
      { ...run, style: { ...run.style, size: run.style.size * size / text.size } });
    const measured = measure({ ...text, ...scaled, y: text.y + offset }, item);
    if (check.issues(entry, measured.boxes).length) return null;
    return item.type === 'text' ? { ...item, ...scaled, y: item.y + offset, h: measured.height } :
      { ...item, caption: { ...item.caption, ...scaled } };
  }
  const step = Math.max(1, Math.ceil((maximum - minimum) / 120));
  for (let size = maximum; size > minimum; size -= step) {
    const fitted = checkSize(size);
    if (fitted) return fitted;
  }
  const minimumFit = maximum >= minimum ? checkSize(minimum) : null;
  if (minimumFit || !entry.card || item.type !== 'text') return minimumFit;
  // A small shift within the same card can make room for a wrapped contact value.
  const travel = Math.min(24, Math.floor(entry.card.h / 5));
  for (let offset = 2; offset <= travel; offset += 2) {
    const size = Math.min(text.size, minimum);
    const fitted = checkSize(size, -offset) ?? checkSize(size, offset);
    if (fitted) return fitted;
  }
  return null;
}

export function selectionUnits(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.groupId ? `group:${item.groupId}` : `layer:${item.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()].map((members) => ({ id: members[0].id, members, ...visualBounds(members) }));
}

export function tidySelection(units, design) {
  if (units.length < 3) return null;
  const bounds = visualBounds(units);
  const spread = (axis, size) => {
    const centers = units.map((unit) => unit[axis] + unit[size] / 2);
    return Math.max(...centers) - Math.min(...centers);
  };
  const horizontal = spread('x', 'w') >= spread('y', 'h');
  const [axis, size, cross, crossSize, edge, crossEdge] = horizontal ?
    ['x', 'w', 'y', 'h', design.width, design.height] : ['y', 'h', 'x', 'w', design.height, design.width];
  const length = units.reduce((total, unit) => total + unit[size], 0);
  const thickest = Math.max(...units.map((unit) => unit[crossSize]));
  const span = Math.min(edge, Math.max(bounds[size], length + 4 * (units.length - 1)));
  if (span < length || thickest > crossEdge) return null;
  const gap = (span - length) / (units.length - 1);
  let start = Math.max(0, Math.min(edge - span, bounds[axis] + (bounds[size] - span) / 2));
  const center = Math.max(thickest / 2, Math.min(crossEdge - thickest / 2, bounds[cross] + bounds[crossSize] / 2));
  return new Map([...units].sort((a, b) => a[axis] - b[axis]).flatMap((unit) => {
    const shift = { [axis]: start - unit[axis], [cross]: center - unit[cross] - unit[crossSize] / 2 };
    start += unit[size] + gap;
    return unit.members.map(({ id }) => [id, shift]);
  }));
}

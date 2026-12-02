import { newDesign, preparePage, textHeight } from './design.js';
import { contrastIssues, fitLayerText, layoutIssues } from './post-draft.js';

const alignment = { left: 0, center: 0.5, right: 1 };
const clamp = (value, lower, upper) => Math.max(lower, Math.min(value, upper));

// The editor reserves padding and final-line leading in the selection frame.
// Adjacent copy only needs clearance from the portion occupied by the letters.
function inkHeight(item, height) {
  return height - 5 - item.size * ((item.lineHeight ?? 1.13) - 1);
}

function fitText(item, room, canvasRoom, measure, minSize) {
  const fits = (candidate, measured) => measured <= canvasRoom && inkHeight(candidate, measured) <= room;
  const measured = measure(item);
  if (fits(item, measured)) return { ...item, h: measured };
  let low = minSize;
  let high = item.size;
  // Use the same wrapping and font metrics as the editor. Fitting with a character count misses wide words.
  while (high - low > 0.5) {
    const size = Math.floor((low + high) * 2) / 4;
    const candidate = { ...item, size };
    if (fits(candidate, measure(candidate))) low = size;
    else high = size;
  }
  return { ...item, size: low, h: measure({ ...item, size: low }) };
}

export function finalizeGeneratedLayout(elements, { width, height }, measure = textHeight) {
  const unit = Math.min(width, height);
  const margin = Math.round(unit * 0.035);
  const bottom = height - margin;
  const tolerance = Math.max(2, Math.round(unit * 0.012));
  const gap = Math.max(2, Math.round(unit * 0.0045));
  const flows = [];
  const planned = elements.map((item, index) => ({ item, index })).filter(({ item }) =>
    item.type === 'text' && item.placement !== 'free' && !item.rotation).sort((a, b) => a.item.y - b.item.y);
  const output = elements.map((item) => {
    if (item.type !== 'text') return item;
      const { flow, ...layer } = item;
      return layer.placement === 'free' || layer.rotation ? { ...layer, h: measure(layer) } : layer;
  });

  for (const { item, index } of planned) {
    const align = alignment[item.align];
    const anchor = item.x + item.w * align;
    // Only infer a shared edge for nearly aligned copy. Explicitly named flows can repair larger drifts.
    let flow = item.flow && flows.find((candidate) => candidate.align === align && candidate.names.has(item.flow));
    flow ??= flows.find((candidate) => candidate.align === align && (candidate.anchor === anchor ||
      (!item.flow && !candidate.names.size && Math.abs(candidate.anchor - anchor) <= tolerance)));
    if (!flow) {
      flow = { names: new Set(), align, anchor, items: [] };
      flows.push(flow);
    }
    if (item.flow) flow.names.add(item.flow);
    flow.items.push(index);
  }

  for (const { anchor, align, items } of flows) {
    const minWidth = Math.min(width * 0.2, Math.max(...items.map((index) => output[index].w)));
    const reference = clamp(anchor, margin + minWidth * align, width - margin - minWidth * (1 - align));
    let previousBottom = margin - gap;
    items.forEach((index, position) => {
      const layer = output[index];
      const maxWidth = Math.min(layer.w, align ? (reference - margin) / align : Infinity,
        align < 1 ? (width - margin - reference) / (1 - align) : Infinity);
      const left = reference - maxWidth * align;
      const backing = elements.slice(0, index).findLast((item) =>
        item.type === 'shape' && item.kind === 'Rectangle' && !item.rotation && item.h < height * 0.45 &&
        layer.y >= item.y && layer.y < item.y + item.h && left >= item.x && left + maxWidth <= item.x + item.w);
      // Centered labels in bands and cards need side padding, including between adjacent cells.
      const w = backing && align === 0.5 ? Math.max(maxWidth * 0.9, maxWidth - 3 * gap) : maxWidth;
      const x = reference - w * align;
      const minSize = Math.min(layer.size, Math.max(8, Math.ceil(layer.size * 0.7), Math.round(unit * 0.012)));
      const minHeight = measure({ ...layer, w, size: minSize });
      const y = clamp(Math.max(layer.y, previousBottom + gap), margin, bottom - minHeight);
      const next = elements[items[position + 1]];
      const fittedFrame = { ...layer, x, y, w };
      const natural = measure(fittedFrame);
      // Let separate lines of a large headline breathe if the following copy can move with them.
      const headline = layer.size >= unit * 0.036 && inkHeight(fittedFrame, natural) <= layer.size + 0.01;
      const nextEdge = next && !headline ? next.y - gap : bottom;
      const cardEdge = backing ? backing.y + backing.h - gap : bottom;
      const room = Math.min(nextEdge, cardEdge, bottom) - y;
      output[index] = fitText(fittedFrame, room, bottom - y, measure, minSize);
      previousBottom = y + inkHeight(output[index], output[index].h);
    });
  }
  return output;
}

export async function prepareGeneratedDraft(draft, ai, { preserveFrames = false } = {}) {
  const preview = newDesign(draft);
  const [page] = preview.pages;
  const images = await preparePage(page);
  if (preserveFrames) {
    const tight = new Set();
    page.elements = page.elements.map((item) => {
      if (item.type !== 'text') return item;
      const fitted = fitText(item, item.h, preview.height - item.y, textHeight, Math.min(item.size, Math.max(8, item.size * 0.7)));
      if (inkHeight(fitted, fitted.h) > item.h + 1) tight.add(item.id);
      return fitted;
    });
    const issues = layoutIssues(page, preview);
    for (const id of tight) {
      const issue = issues.find((item) => item.id === id);
      const reason = 'Text needs more space than the reference slot allows.';
      if (issue) issue.reasons.push(reason);
      else issues.push({ id, reasons: [reason] });
    }
    return { preview, issues, contrast: contrastIssues(page, preview, images) };
  }
  page.elements = ai ? finalizeGeneratedLayout(page.elements, preview) :
    page.elements.map((item) => item.type === 'text' ? { ...item, h: textHeight(item) } : item);
  for (const { id } of layoutIssues(page, preview)) {
    if (page.elements.find((item) => item.id === id)?.placement === 'free') continue;
    const fitted = fitLayerText(page, preview, id);
    if (fitted) page.elements = page.elements.map((item) => item.id === id ? fitted : item);
  }
  const contrast = contrastIssues(page, preview, images);
  const repairs = new Map(ai ? contrast.filter(({ suggestedColor }) => suggestedColor)
    .map(({ id, suggestedColor }) => [id, suggestedColor]) : []);
  if (repairs.size) page.elements = page.elements.map((item) => repairs.has(item.id) ? { ...item, color: repairs.get(item.id) } : item);
  return { preview, issues: layoutIssues(page, preview), contrast: contrast.filter(({ id }) => !repairs.has(id)) };
}

import { art, fonts, makePhotoFade, photoFade, templates, textHeight, visualBounds } from './design.js';
import { replaceStyledText } from './text.js';

export const photos = ['real-estate-portrait', 'real-estate-interior', 'interior', 'citrus', 'coast', 'desert'];
export const draftFormats = {
  'Flyer': [900, 1200], 'Social post': [1080, 1080], 'Story': [1080, 1920],
  'Poster': [800, 1200], 'Presentation': [1600, 900],
};
export const maxCopyLines = 32;
export const maxCopyLength = 250;
export const maxDraftPhotos = 4;
export const maxDraftPhotoLength = 650_000;
export const maxGeneratedReferenceAssets = 2;
export const maxArtworkNotesLength = 400;
export const referenceArtworkRatios = ['1:3', '1:2', '9:16', '2:3', '3:4', '4:5', '1:1',
  '5:4', '4:3', '3:2', '16:9', '2:1', '21:9', '3:1'];
export function referenceArtworkAspect(width, height) {
  function distance(aspect) {
    const [w, h] = aspect.split(':').map(Number);
    return Math.abs(Math.log((w / h) / (width / height)));
  }
  return referenceArtworkRatios.reduce((closest, aspect) => distance(aspect) < distance(closest) ? aspect : closest);
}
export const draftPhotoKey = (index) => `upload-${index + 1}`;
export const draftCopyLines = (value) => value.split(/\r\n?|\n/).filter((line) => line.trim());
const hex = (value) => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
const number = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const str = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const oneOf = (choices) => (value) => choices.includes(value);
const between = (min, max) => (value) => number(value, min, max);
const realEstate = templates.find(({ id }) => id === 'real-estate-partner');
const gold = { from: '#896332', to: '#b58a51', angle: 22, fromOpacity: 1, toOpacity: 1,
  middle: { color: '#f8e4ab', position: 0.47, opacity: 1 } };
const shadow = { color: '#201407', opacity: 0.35, blur: 17, x: 0, y: 7 };

function pick(value, fields) {
  if (!object(value)) return {};
  return Object.fromEntries(Object.entries(fields).filter(([key, accepts]) => accepts(value[key])).map(([key]) => [key, value[key]]));
}

function effect(value, fields) {
  return value === null || (object(value) && Object.keys(fields).every((key) => fields[key](value[key])));
}

const unit = between(0, 1);
const middleStop = (v) => v == null || effect(v, { color: hex, position: unit, opacity: unit });
const gradient = (v) => effect(v, { from: hex, to: hex, angle: between(0, 360), fromOpacity: unit, toOpacity: unit, middle: middleStop });
const dropShadow = (v) => effect(v, { color: hex, opacity: unit, blur: between(0, 80), x: between(-80, 80), y: between(-80, 80) });
const mask = (v) => object(v) && ['Rectangle', 'Rounded', 'Ellipse', 'Sweep'].includes(v.kind) &&
  Object.entries({ color: hex, curve: between(0.1, 0.75), radius: between(0, 150), width: between(0, 24) })
    .every(([key, accepts]) => v[key] === undefined || accepts(v[key]));
const cropFields = { zoom: between(1, 4), x: between(-1, 1), y: between(-1, 1), angle: between(-45, 45) };
const common = { x: between(-4000, 4000), y: between(-4000, 4000), w: between(5, 4000), h: between(5, 4000),
  rotation: between(-360, 360), opacity: unit };
const draftShapeFrame = { ...common, w: between(1, 4000), h: between(1, 4000) };
const textFields = { text: (v) => str(v, 1000), font: oneOf(fonts), size: between(8, 1200), color: hex,
  weight: oneOf([400, 700, 800]), align: oneOf(['left', 'center', 'right']), italic: (v) => typeof v === 'boolean',
  letterSpacing: between(-10, 40), lineHeight: between(0.7, 3) };
const shapeFields = { color: hex, kind: oneOf(['Rectangle', 'Circle', 'Triangle', 'Starburst']),
  corner: between(0, 400), gradient, shadow: dropShadow };
const typeFields = { text: textFields, shape: shapeFields, image: { mask } };
const transparentPlaceholder = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';

function referenceArtwork(item, { referenceView, width, height }, label, custom) {
  const crop = artworkRegion(item.referenceCrop);
  return {
    custom,
    prompt: str(item.artworkPrompt, 1000) ? item.artworkPrompt.trim() : `Recreate the ${label} shown in the reference.`,
    region: crop ?? (referenceView === 'flat' ? artworkRegion({
      left: Math.max(0, item.x / width), top: Math.max(0, item.y / height),
      right: Math.min(1, (item.x + item.w) / width), bottom: Math.min(1, (item.y + item.h) / height),
    }) : null),
    isolated: !!crop && item.referenceCrop.isolated === true,
  };
}

export function validDraft(value, reference, { format, exactCopy = [], uploads = [], allowImageOnly = false, referenceSize, reconstruct = false } = {}) {
  if (!object(value) || !number(value.width, 200, 3200) || !number(value.height, 200, 3200) ||
    !hex(value.background) || !Array.isArray(value.elements) || value.elements.length > 60) return null;
  const [width, height] = (Object.hasOwn(draftFormats, format) && draftFormats[format]) || referenceSize ||
    [Math.round(value.width), Math.round(value.height)];
  const sx = width / value.width;
  const sy = height / value.height;
  const matchedCopy = new Set();
  const matchedPhotos = new Set();
  const uploadedPhotos = new Map(uploads.map((photo, index) => [draftPhotoKey(index), photo]));
  const elements = value.elements.flatMap((item) => {
    if (!object(item) || !Object.hasOwn(typeFields, item.type)) return [];
    const frame = item.type === 'shape' ? draftShapeFrame : common;
    if (!['x', 'y', 'w', 'h'].every((key) => frame[key](item[key]))) return [];
    const geometry = { ...pick(item, frame), x: item.x * sx, y: item.y * sy, w: item.w * sx, h: item.h * sy,
      ...(str(item.section, 36) ? { section: item.section.trim() } : {}),
      ...(typeof item.module === 'string' && /^[a-z0-9-]{1,32}$/.test(item.module) ? { groupId: item.module } : {}),
    };
    if (item.type === 'text') {
      const index = Number.isInteger(item.copyIndex) && !matchedCopy.has(item.copyIndex) && exactCopy[item.copyIndex] !== undefined
        ? item.copyIndex : exactCopy.findIndex((line, i) => line === item.text && !matchedCopy.has(i));
      if (reference && exactCopy.length && index < 0) return [];
      const text = exactCopy[index] ?? item.text;
      if (!str(text, 1000)) return [];
      if (index >= 0) matchedCopy.add(index);
      return [{ type: 'text', weight: 400, font: 'DM Sans', align: 'left', color: '#18151c',
        ...geometry, ...pick(item, textFields), text, size: Math.max(8, Math.min(1200, (textFields.size(item.size) ? item.size : 32) * Math.min(sx, sy))),
        ...pick(item, {
          flow: (value) => typeof value === 'string' && /^[a-z0-9-]{1,32}$/.test(value),
          placement: oneOf(['free']),
        }) }];
    }
    if (item.type === 'shape') return [{ type: 'shape', kind: 'Rectangle', color: '#6748ed', ...geometry, ...pick(item, shapeFields),
      ...(str(item.label, 100) ? { label: item.label } : {}) }];
    const upload = uploadedPhotos.get(item.asset);
    const artwork = reconstruct && item.asset === 'artwork';
    const src = upload?.src ?? (photos.includes(item.asset) ? art(item.asset) :
      artwork ? transparentPlaceholder : item.asset === 'reference' ? reference?.src : null);
    if (!src) return [];
    if (upload && item.opacity !== 0 && geometry.x < width && geometry.y < height &&
      geometry.x + geometry.w > 0 && geometry.y + geometry.h > 0) matchedPhotos.add(item.asset);
    const label = upload?.label ?? (str(item.label, 100) ? item.label : item.asset.replaceAll('-', ' '));
    return [{ type: 'image', label, ...geometry, ...pick(item, typeFields.image), src,
      crop: { x: 0, y: 0, zoom: 1, ...pick(item.crop, cropFields) },
      ...(reconstruct && { artwork: referenceArtwork(item, value, label, artwork) }),
    }];
  });
  if (!elements.some((item) => item.type === 'text' || ((uploads.length || allowImageOnly) && item.type === 'image')) ||
    matchedCopy.size !== exactCopy.length || matchedPhotos.size !== uploads.length) return null;
  return { title: str(value.title, 100) ? value.title : 'Chat design',
    format: format || (str(value.format, 32) ? value.format : 'Custom'), width, height, background: value.background, elements };
}

export function referenceSlots(layout) {
  return layout.elements.flatMap((item, slot) => {
    if (!['text', 'image'].includes(item.type)) return [];
    const { type, section, x, y, w, h, label, text, size, font } = item;
    return [{ slot, type, section, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h),
      ...(type === 'text' ? { text, size, font } : { label, masked: !!item.mask, ...(item.artwork?.custom && { artwork: true }) }) }];
  });
}

function artworkRegion(raw) {
  if (!object(raw)) return null;
  const { left, top, right, bottom } = raw;
  return [left, top, right, bottom].every(unit) && right - left >= 0.01 && bottom - top >= 0.01 &&
    (right - left < 0.97 || bottom - top < 0.97)
    ? { left, top, right, bottom } : null;
}

function repairReferenceTextAnchors(draft) {
  const center = draft.width / 2;
  const usesCenterAnchor = (item) => item.type === 'text' && item.align === 'center' &&
    item.placement !== 'free' && !item.rotation && item.w <= draft.width && Math.abs(item.x - center) < 1;
  // Some reconstructions put the midpoint in x for every centered box, even short CTA labels.
  if (!draft.elements.some((item) => usesCenterAnchor(item) && item.x + item.w > draft.width + 1)) return draft;
  return { ...draft, elements: draft.elements.map((item) =>
    usesCenterAnchor(item) ? { ...item, x: center - item.w / 2 } : item) };
}

export function referenceLayout(raw, format, sourceSize) {
  const flat = raw?.referenceView === 'flat';
  let referenceSize;
  if (flat && sourceSize && number(raw.width, 200, 3200) && number(raw.height, 200, 3200)) {
    const [width, height] = sourceSize;
    const scale = Math.max(raw.width, raw.height) / Math.max(width, height);
    const scaled = [Math.round(width * scale), Math.round(height * scale)];
    if (scaled.every((side) => number(side, 200, 3200))) referenceSize = scaled;
  }
  const draft = validDraft(raw, null, { format, referenceSize, allowImageOnly: true, reconstruct: true });
  if (!draft) return null;
  if (format) return repairReferenceTextAnchors(draft);
  const transcription = draft.elements.filter(({ type }) => type === 'text').map(({ text }) => text.toLowerCase()).join(' ');
  const anchors = ['guiding you home', 'your trusted', 'real estate', 'exceptional service',
    'services provided', 'hello@youremail.com'];
  // This specific mockup already has a precise native reconstruction in the template library.
  if (anchors.every((phrase) => transcription.includes(phrase))) return structuredClone(realEstate);
  return repairReferenceTextAnchors(draft);
}

export function matchReferenceCopy(layout, exactCopy) {
  const key = (text) => {
    const value = text.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return '@email';
    return value.replace(/\s+/g, ' ');
  };
  const slots = referenceSlots(layout).filter(({ type }) => type === 'text');
  const copyKeys = exactCopy.map(key);
  return copyKeys.flatMap((value, copyIndex) => {
    const matches = slots.filter(({ text }) => key(text) === value);
    return matches.length === 1 && copyKeys.indexOf(value) === copyKeys.lastIndexOf(value)
      ? [{ slot: matches[0].slot, copyIndex }] : [];
  });
}

export function fillReferenceSlots(layout, mapping, { exactCopy = [], uploads = [] } = {}) {
  if (!object(mapping)) return null;
  const replacements = new Map();
  const usedCopy = new Set();
  const usedPhotos = new Set();
  const textOps = [...matchReferenceCopy(layout, exactCopy), ...(Array.isArray(mapping.text) ? mapping.text : [])];
  const photoOps = Array.isArray(mapping.photos) ? mapping.photos : [];
  const generationOps = Array.isArray(mapping.generate) ? mapping.generate : [];
  for (const op of textOps) {
    if (!Number.isInteger(op?.slot) || replacements.has(op.slot) || layout.elements[op.slot]?.type !== 'text') continue;
    if (exactCopy.length) {
      if (!Number.isInteger(op.copyIndex) || exactCopy[op.copyIndex] === undefined || usedCopy.has(op.copyIndex)) continue;
      usedCopy.add(op.copyIndex);
      replacements.set(op.slot, { text: exactCopy[op.copyIndex] });
    } else if (op.text === '' || str(op.text, 1000)) {
      replacements.set(op.slot, { text: op.text });
    }
  }
  for (const op of photoOps) {
    if (!Number.isInteger(op?.slot) || replacements.has(op.slot) || layout.elements[op.slot]?.type !== 'image' ||
      !Number.isInteger(op.uploadIndex) || !uploads[op.uploadIndex] || usedPhotos.has(op.uploadIndex)) continue;
    usedPhotos.add(op.uploadIndex);
    const { src, label } = uploads[op.uploadIndex];
    replacements.set(op.slot, { src, label, crop: { x: 0, y: 0, zoom: 1 } });
  }
  if (usedPhotos.size !== uploads.length || usedCopy.size !== exactCopy.length) return null;
  const suggestions = new Map();
  for (const op of generationOps) {
    if (!Number.isInteger(op?.slot) || layout.elements[op.slot]?.type !== 'image' ||
      replacements.has(op.slot) || suggestions.has(op.slot) || !str(op.prompt, 1000)) continue;
    suggestions.set(op.slot, op.prompt.trim());
  }
  return { ...layout, elements: layout.elements.flatMap((item, slot) => {
    const patch = replacements.get(slot);
    if (item.type === 'text' && (patch?.text === '' || (exactCopy.length && !patch))) return [];
    if (item.type !== 'image') return [{ ...item, ...patch }];
    const artwork = patch ? { uploaded: true } : { ...item.artwork,
      prompt: suggestions.get(slot) ?? item.artwork?.prompt ?? `Recreate the ${item.label} image for this layout.` };
    return [{ ...item, ...patch, artwork }];
  }) };
}

export function referenceArtworkJobs(draft, choices) {
  return draft.elements.flatMap(({ artwork, type, label }, index) => {
    if (type !== 'image' || !artwork?.prompt || artwork.uploaded || !choices[index]?.selected) return [];
    return [{ index, label, prompt: artwork.prompt, notes: choices[index].notes?.trim().slice(0, maxArtworkNotesLength) ?? '' }];
  }).slice(0, maxGeneratedReferenceAssets);
}

export function applyChatEdits(page, targetIds, operations, measure = textHeight) {
  if (page.locked || page.hidden || !Array.isArray(operations)) return { page, changes: [] };
  const targets = new Set(targetIds);
  const updates = new Map(operations.filter((operation) => object(operation) && targets.has(operation.id))
    .map(({ id, patch }) => [id, patch]));
  const changes = [];
  const elements = page.elements.flatMap((item) => {
    const patch = updates.get(item.id);
    if (item.locked || !object(patch)) return [item];
    if (patch.delete === true) {
      changes.push(item.id);
      return [];
    }
    const accepted = { ...pick(patch, common), ...pick(patch, typeFields[item.type] ?? {}) };
    const crop = pick(patch.crop, cropFields);
    if (item.type === 'image' && Object.keys(crop).length) accepted.crop = { x: 0, y: 0, zoom: 1, ...item.crop, ...crop };
    if (item.type === 'image' && photos.includes(patch.asset)) accepted.src = art(patch.asset);
    const fade = item.type === 'image' && patch.fade && gradient(patch.fade) ? patch.fade : null;
    if (!fade && !Object.entries(accepted).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(item[key]))) return [item];
    const styled = item.type === 'text' && accepted.text !== undefined ? replaceStyledText(item, accepted.text) : item;
    const next = { ...styled, ...accepted };
    if (item.type === 'text') next.h = measure(next);
    changes.push(item.id);
    return fade ? [next, makePhotoFade(next, fade)] : [next];
  });
  return { page: changes.length ? { ...page, elements } : page, changes };
}

function quoted(prompt) {
  return prompt.match(/["“]([^"”\n]{1,180})["”]/)?.[1];
}

export function localDraft(prompt, reference, { format: chosenFormat, exactCopy = [], uploads = [] } = {}) {
  const brief = prompt.trim();
  const lower = brief.toLowerCase();
  const useReference = reference && /\b(use|place|include|add) (the |my )?(uploaded |attached )?(reference|photo|image)\b/i.test(brief);
  if (!chosenFormat && !exactCopy.length && !uploads.length && !useReference && (/real estate|realtor|property agent|black.and.gold/.test(lower) || reference?.realEstate)) {
    const elements = structuredClone(realEstate.elements);
    const title = quoted(brief);
    if (title) {
      const kicker = elements.find((item) => item.text === 'GUIDING YOU HOME');
      kicker.text = title;
      kicker.size = Math.max(8, Math.min(20, Math.floor(640 / (title.length * 0.56))));
    }
    return { ...realEstate, title: title ?? realEstate.title, elements };
  }
  const format = chosenFormat || (/story/.test(lower) ? 'Story' : /presentation|landscape/.test(lower) ? 'Presentation' :
    /poster/.test(lower) ? 'Poster' : /flyer/.test(lower) ? 'Flyer' : 'Social post');
  const [width, height] = draftFormats[format];
  const subject = brief.replace(/^(?:please\s+)?(?:create|make|design|build|draft)\s+(?:me\s+)?/i, '')
    .replace(/^(?:an? |the )?(?:(?:minimalist|modern|elegant|bold|black and gold) )?(?:\w+ )?(?:flyer|poster|social post|story|presentation|design)\s*(?:for |about |called |titled )?/i, '')
    .split(/[.!\n]|\s+(?:with|using|in the style of)\s+/)[0].trim();
  const title = exactCopy[0] ?? quoted(brief) ?? (subject ? subject[0].toUpperCase() + subject.slice(1, 72) : 'New design');
  const dark = /dark|black|luxury/.test(lower);
  const [background, ink, accent] = reference?.palette ?? (dark ? ['#171411', '#fff0d8', '#d4a665'] :
    /green|nature|garden/.test(lower) ? ['#e8eee2', '#1b3528', '#406148'] :
    /blue|beach|coast/.test(lower) ? ['#e9f1f5', '#233745', '#377397'] : ['#f3e5d4', '#2b221f', '#8b4c36']);
  const asset = /market|fruit|food|citrus/.test(lower) ? 'citrus' : /beach|summer|coast/.test(lower) ? 'coast' :
    /home|interior|studio|event/.test(lower) ? 'interior' : /travel|desert/.test(lower) ? 'desert' : null;
  const draftPhotos = uploads.length ? uploads : useReference ? [{ src: reference.src, label: 'Reference image' }] :
    asset && exactCopy.length < 5 ? [{ src: art(asset), label: asset }] : [];
  const hasPhotos = draftPhotos.length > 0;
  const margin = Math.round(width * 0.075);
  const content = width - margin * 2;
  const gutter = Math.round(width * 0.025);
  const photoWidth = (content - gutter * (draftPhotos.length - 1)) / draftPhotos.length;
  const titleSize = Math.min(height * 0.13, content / (Math.min(23, Math.max(8, title.length)) * 0.55));
  const elements = [
    { type: 'shape', kind: 'Rectangle', x: margin, y: height * 0.095, w: width * 0.095, h: 5, color: accent },
    { type: 'text', x: margin, y: height * 0.13, w: content, h: height * 0.32, text: title, size: titleSize,
      font: 'Cormorant Garamond', color: ink, align: 'left', lineHeight: 0.95, weight: 700 },
    ...(hasPhotos ? draftPhotos.map(({ src, label }, i) => ({ type: 'image', src, label, section: 'Photos',
      x: margin + i * (photoWidth + gutter), y: height * (exactCopy.length > 8 ? 0.30 : 0.43), w: photoWidth,
      h: height * (exactCopy.length > 1 ? 0.22 : 0.45), mask: { kind: 'Rounded', radius: 12 } })) : exactCopy.length > 1 ? [] : [
      { type: 'shape', kind: 'Circle', x: width * 0.34, y: height * 0.43, w: width * 0.50, h: height * 0.44,
        color: accent, gradient: { from: accent, to: background, angle: 42, fromOpacity: 1, toOpacity: 0.7 } },
      { type: 'shape', kind: 'Circle', x: margin, y: height * 0.63, w: width * 0.34, h: height * 0.24, color: accent, opacity: 0.37 },
    ]),
  ];
  const detail = brief.split('\n').slice(1).filter(Boolean).join('\n').slice(0, 240);
  const lines = exactCopy.length ? exactCopy.slice(1) : detail ? [detail] : [];
  const detailStart = exactCopy.length ? hasPhotos ? (exactCopy.length > 8 ? 0.55 : 0.69) : 0.43 : 0.93;
  const columns = lines.length > 8 ? 2 : 1;
  const rows = Math.ceil(lines.length / columns);
  const columnWidth = (content - gutter * (columns - 1)) / columns;
  const step = (0.94 - detailStart) / Math.max(1, rows);
  lines.forEach((text, i) => elements.push({ type: 'text', x: margin + Math.floor(i / rows) * (columnWidth + gutter),
    y: height * (detailStart + step * (i % rows)), w: columnWidth,
    h: height * Math.max(step, 0.06), text, size: Math.min(Math.max(16, width * 0.022), Math.max(19, height * step * 0.6)),
    font: 'DM Sans', color: ink, weight: 700, align: 'left', section: 'Details' }));
  return { width, height, title, format, background, elements };
}

export function localEdits(prompt, items) {
  const lower = prompt.toLowerCase();
  const color = prompt.match(/#[a-f\d]{6}\b/i)?.[0] ?? Object.entries({ red: '#b6333b', blue: '#3257ae', cream: '#f8edd9',
    gold: '#c8a36c', black: '#171414', white: '#ffffff', green: '#3a6d56' }).find(([name]) => new RegExp(`\\b${name}\\b`).test(lower))?.[1];
  return items.map((item) => {
    const patch = {};
    if (/\b(delete|remove) (this|it|the layer|selected)\b/.test(lower)) patch.delete = true;
    if (item.type === 'image') {
      if (/darken|gradient overlay|darker background|photo fade/.test(lower)) patch.fade = photoFade;
      if (/wider|zoom out|less tight|more breathing room/.test(lower)) patch.crop = { zoom: Math.max(1, (item.crop?.zoom ?? 1) * 0.72), x: 0, y: 0 };
      if (/tighter|zoom in|closer crop/.test(lower)) patch.crop = { zoom: Math.min(4, (item.crop?.zoom ?? 1) * 1.3) };
      if (/focus|focal|pan|crop/.test(lower)) {
        const y = /\btop\b/.test(lower) ? -1 : /\bbottom\b/.test(lower) ? 1 : /center/.test(lower) ? 0 : undefined;
        if (y !== undefined) patch.crop = { ...patch.crop, x: 0, y };
      }
      if (/mask|frame/.test(lower)) {
        const kind = /circle|ellipse|oval/.test(lower) ? 'Ellipse' : /sweep|curve/.test(lower) ? 'Sweep' :
          /rounded/.test(lower) ? 'Rounded' : /rectangle|square/.test(lower) ? 'Rectangle' : null;
        if (kind) patch.mask = { ...item.mask, kind };
      }
    } else if (item.type === 'shape') {
      if (/brushed|metallic|shiny|gold gradient/.test(lower)) Object.assign(patch, { gradient: gold, shadow });
      else if (/darken|fade|overlay/.test(lower)) patch.gradient = { from: '#171212', to: '#171212', angle: 0, fromOpacity: 0.82, toOpacity: 0 };
      else if (color && /colou?r|fill|make|change/.test(lower)) Object.assign(patch, { color, gradient: null });
      if (/shadow/.test(lower)) patch.shadow = /remove|no shadow/.test(lower) ? null : shadow;
    } else if (item.type === 'text') {
      const font = fonts.find((family) => lower.includes(family.toLowerCase())) ??
        (/script|handwritten/.test(lower) ? 'Pinyon Script' : /\bserif\b/.test(lower) ? 'Cormorant Garamond' : null);
      if (font) patch.font = font;
      if (/bolder|\bbold\b/.test(lower)) patch.weight = 700;
      if (/larger|bigger/.test(lower)) patch.size = Math.min(1200, Math.round(item.size * 1.16));
      if (/smaller/.test(lower)) patch.size = Math.max(8, Math.round(item.size * 0.86));
      if (/letter spac|tracking/.test(lower)) patch.letterSpacing = Math.min(40, (item.letterSpacing ?? 0) + 2);
      if (/line height|leading|line spac/.test(lower)) patch.lineHeight = Math.min(3, (item.lineHeight ?? 1.13) + 0.16);
      if (quoted(prompt)) patch.text = quoted(prompt);
      if (color && /colou?r|make|change/.test(lower)) patch.color = color;
    }
    return { id: item.id, patch };
  });
}

export function circledLayers(points, layers) {
  if (points.length < 3) return [];
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  if (spanX < 4 || spanY < 4) return [];
  return layers.filter((item) => {
    if (item.locked) return false;
    const box = visualBounds([item]);
    const sample = [0.2, 0.5, 0.8];
    return sample.some((fx) => sample.some((fy) => {
      const x = box.x + box.w * fx;
      const y = box.y + box.h * fy;
      return points.reduce((inside, a, i) => {
        const b = points[(i + 1) % points.length];
        return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !inside : inside;
      }, false);
    }));
  }).map(({ id }) => id);
}

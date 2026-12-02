import { captionOf, fontString, layoutText } from './text.js';
import { fonts, pdfFontPath } from './typography.js';

export { fonts };
export const uid = () => crypto.randomUUID();
export const art = (name) => `/art/${name}.webp`;

export const reelFormat = { label: 'Reel', width: 1080, height: 1920, color: 'pink' };
export const formats = [
  { label: 'Presentation', width: 1600, height: 900, color: 'violet' },
  { label: 'Social post', width: 1080, height: 1080, color: 'pink' },
  { label: 'Poster', width: 800, height: 1200, color: 'mint' },
  { label: 'Flyer', width: 900, height: 1200, color: 'orange' },
  { label: 'Story', width: 900, height: 1600, color: 'blue' },
  { label: 'Custom size', color: 'neutral' },
  reelFormat,
];
export const flyerFormats = [
  { label: 'Flyer (US)', width: 816, height: 1056, color: 'violet' },
  { label: 'Flyer (Landscape, US)', width: 1056, height: 816, color: 'violet' },
];

const element = (type, x, y, w, h, attributes) => ({ type, x, y, w, h, ...attributes });
const copy = (text, x, y, w, size, color, options = {}) =>
  element('text', x, y, w, size * 1.13 * text.split('\n').length + 5,
    { text, size, color, font: fonts[0], weight: 800, align: 'left', ...options });
const photo = (name, x, y, w, h) => element('image', x, y, w, h, { src: art(name), label: name });
const shape = (kind, x, y, w, h, color) => element('shape', x, y, w, h, { kind, color });
const textLabel = (value, x, y, w, color, size = 22) =>
  copy(value, x, y, w, size, color, { font: fonts[1], weight: 700 });

const gold = '#d7b47e';
const paper = '#f4eade';
const ink = '#110f0e';
const serif = { font: 'Cormorant Garamond', weight: 400 };
const inSection = (section, items, groupId) =>
  items.map((item) => ({ ...item, section, ...(groupId ? { groupId } : {}) }));
const reelLabel = (text, x, y, w, color) =>
  copy(text, x, y, w, 26, color, { font: 'DM Sans', weight: 800, letterSpacing: 3 });
const propertyReel = {
  id: 'property-walkthrough', title: 'Property Walkthrough', format: reelFormat.label, category: 'Video',
  width: reelFormat.width, height: reelFormat.height, mat: '#dfd3bf', transition: 'dissolve',
  pages: [
    { title: 'Opening', duration: 3, background: '#162520', elements: [
      { ...photo('real-estate-interior', 0, 0, 1080, 1120), label: 'Opening property photo' },
      reelLabel('THE HOME TOUR', 90, 1245, 900, '#d9ba85'),
      copy('Come on in.', 84, 1332, 920, 159, '#fffaee', serif),
      copy('A closer look at a place to call home.', 90, 1565, 900, 38, '#fffaee', { weight: 400 }),
    ] },
    { title: 'A closer look', duration: 4, background: '#f5eddf', elements: [
      reelLabel('INSIDE THE HOME', 90, 158, 900, '#6b5334'),
      copy('Room to live.', 84, 224, 920, 119, '#162520', serif),
      { ...photo('interior', 90, 476, 900, 918), label: 'Interior detail photo' },
      copy('Warm finishes. Light-filled spaces.', 90, 1503, 900, 43, '#162520', { weight: 500 }),
    ] },
    { title: 'Book a tour', duration: 3, background: '#162520', elements: [
      { ...photo('real-estate-portrait', 258, 230, 564, 564), label: 'Agent photo', mask: { kind: 'Ellipse' },
        crop: { x: 0, y: -0.6, zoom: 1.08 } },
      { ...reelLabel('SEE IT IN PERSON', 90, 932, 900, '#d9ba85'), align: 'center' },
      copy('Book a tour', 90, 1030, 900, 126, '#fffaee', { ...serif, align: 'center' }),
      copy('hello@example.com', 90, 1280, 900, 46, '#fffaee', { font: 'DM Sans', weight: 400, align: 'center' }),
    ] },
  ],
};
const realEstate = {
  id: 'real-estate-partner', title: 'Your Real Estate Partner', category: 'Print', format: 'Flyer', style: 'Photography',
  width: 1200, height: 1200, background: ink, mat: '#e8ded2',
  elements: [
    ...inSection('Room photo', [
      { ...photo('real-estate-interior', 28, 28, 788, 796), label: 'Living room' },
      element('shape', 28, 28, 788, 796, { kind: 'Rectangle', label: 'Room darkening overlay', color: '#110f0e',
        gradient: { from: '#110f0e', to: '#110f0e', angle: 0, fromOpacity: 0.76, toOpacity: 0.08 } }),
    ]),
    ...inSection('Portrait', [
      { ...photo('real-estate-portrait', 507, 28, 665, 796), label: 'Agent portrait', crop: { x: 0, y: -0.75, zoom: 1.16 },
        mask: { kind: 'Sweep', curve: 0.52, color: gold, width: 3 } },
    ]),
    ...inSection('Headline', [
      textLabel('GUIDING YOU HOME', 65, 75, 640, gold, 20),
      copy('YOUR TRUSTED', 59, 139, 659, 61, paper, serif),
      copy('REAL ESTATE', 56, 204, 682, 94, gold, serif),
      copy('Partner', 64, 278, 553, 110, paper, { font: 'Pinyon Script', weight: 400, placement: 'free' }),
    ]),
    ...inSection('Callout', [
      element('shape', 64, 604, 396, 100, { kind: 'Rectangle', label: 'Gold callout', color: '#c8a878',
        gradient: { from: '#977040', to: '#c89c63', angle: 22, fromOpacity: 1, toOpacity: 1,
          middle: { color: '#f4d9a1', position: 0.46, opacity: 1 } },
        shadow: { color: '#1a1008', opacity: 0.38, blur: 17, x: 0, y: 6 } }),
      textLabel('EXCEPTIONAL SERVICE.\nSTRATEGIC ADVICE.\nOUTSTANDING RESULTS.', 83, 617, 357, ink, 21),
      copy('Buying, selling or investing?\nI’ll guide you through each decision,\nfrom the first call to closing day.', 65, 718, 400, 20, paper,
        { font: 'DM Sans', weight: 400 }),
    ]),
    ...inSection('Services', [
      shape('Rectangle', 56, 859, 365, 1, gold),
      shape('Rectangle', 779, 859, 365, 1, gold),
      copy('SERVICES PROVIDED', 424, 849, 352, 16, gold,
        { font: 'DM Sans', weight: 700, align: 'center' }),
    ]),
    ...[
      ['BUYING', 'Find a home that fits\nyour life and budget.'],
      ['SELLING', 'Show your property\nat its best.'],
      ['INVESTING', 'Evaluate opportunities\nfor long-term growth.'],
      ['CONSULTING', 'Get guidance for your\nreal estate goals.'],
    ].flatMap(([title, detail], index) => {
      const x = 56 + index * 272;
      return [
        ...(index ? inSection('Services', [shape('Rectangle', x, 894, 1, 81, '#75634f')]) : []),
        ...inSection('Services', [
          copy(title, x + 9, 897, 254, 26, gold, { ...serif, align: 'center' }),
          copy(detail, x + 12, 935, 248, 18, paper, { font: 'DM Sans', weight: 400, align: 'center' }),
        ], `service-${index}`),
      ];
    }),
    ...inSection('Contact', [
      shape('Rectangle', 56, 1006, 1088, 116, paper),
      copy('LET’S MAKE YOUR NEXT MOVE', 70, 1021, 1060, 18, ink,
        { font: 'DM Sans', weight: 800, align: 'center' }),
      ...[
        ['(202) 555-0148', 'CALL OR TEXT'],
        ['HELLO@EXAMPLE.COM', 'EMAIL'],
        ['YOUR CITY, STATE', 'LOCAL EXPERT'],
        ['BY APPOINTMENT', 'SCHEDULE A CHAT'],
      ].flatMap(([value, label], index) => {
        const x = 56 + index * 272;
        return [
          ...(index ? [shape('Rectangle', x, 1056, 1, 47, '#b29771')] : []),
          copy(value, x + 8, 1058, 256, 19, ink, { font: 'DM Sans', weight: 800, align: 'center' }),
          copy(label, x + 8, 1085, 256, 13, '#5f4b36', { font: 'DM Sans', weight: 700, align: 'center' }),
        ];
      }),
      element('shape', 228, 1145, 744, 31, { kind: 'Rectangle', color: ink, stroke: '#907957', strokeWidth: 1 }),
      copy('READY TO FIND YOUR NEXT HOME?', 236, 1153, 728, 13, gold,
        { font: 'DM Sans', weight: 700, align: 'center' }),
    ]),
  ],
};

export const templates = [
  realEstate,
  {
    id: 'desert', title: 'Desert Daze', category: 'Social media', format: 'Social post',
    width: 1080, height: 1080, background: '#a8502c', mat: '#f8e5da',
    elements: [
      photo('desert', 0, 0, 1080, 1080),
      element('shape', 0, 0, 1080, 1080, { kind: 'Rectangle', color: '#5c2413', opacity: 0.18 }),
      textLabel('THE OUTDOOR CLUB   /   VOLUME 01', 70, 72, 950, '#fff2e0', 26),
      copy('Desert\nDaze.', 66, 500, 940, 192, '#ffe6c0'),
      textLabel('A FIELD GUIDE TO THE AMERICAN SOUTHWEST', 76, 986, 945, '#ffe6c0', 24),
    ],
  },
  {
    id: 'northline', title: 'Northline Studio', category: 'Presentations', format: 'Presentation',
    width: 1600, height: 900, background: '#efe9d7', mat: '#eae8db',
    elements: [
      photo('interior', 801, 36, 763, 828),
      textLabel('NORTHLINE®  STUDIO', 82, 85, 630, '#293728', 26),
      copy('Spaces\nfor living.', 78, 320, 730, 142, '#283b29', { font: 'Georgia', weight: 400 }),
      textLabel('SELECTED WORK     /     2026', 88, 791, 650, '#293728', 23),
    ],
  },
  {
    id: 'good-energy', title: 'Good Energy', category: 'Print', format: 'Flyer',
    width: 900, height: 1050, background: '#d9f563', mat: '#eaf1d3',
    elements: [
      shape('Starburst', 484, -94, 590, 590, '#f1fcaa'),
      shape('Starburst', -150, 676, 555, 550, '#b9e13d'),
      shape('Circle', 690, 838, 75, 75, '#223525'),
      textLabel('SATURDAY POP-UP  /  MAY 16', 66, 79, 770, '#263924', 27),
      copy('GOOD\nENERGY', 59, 301, 815, 174, '#213225'),
      textLabel('COFFEE  ✦  SOUND  ✦  GOOD COMPANY', 66, 925, 756, '#263924', 22),
    ],
  },
  {
    id: 'sunday', title: 'The Sunday Edit', category: 'Social media', format: 'Social post',
    width: 1200, height: 960, background: '#e9e7ff', mat: '#e6e5f7',
    elements: [
      photo('coast', 217, 326, 768, 518),
      textLabel('THE SLOW LIVING SERIES', 366, 50, 470, '#272352', 24),
      copy('The Sunday Edit', 0, 133, 1200, 138, '#272352', { font: 'Georgia', weight: 400, align: 'center' }),
      textLabel('VOL. 03  /  COASTAL DAYS', 467, 874, 500, '#272352', 20),
    ],
  },
  {
    id: 'squeeze', title: 'Squeeze the Day', category: 'Social media', format: 'Social post',
    width: 1080, height: 1080, background: '#e77032', mat: '#fbebdf',
    elements: [
      photo('citrus', 0, 0, 1080, 1080),
      copy('Squeeze\nthe day.', 57, 86, 900, 170, '#fff3d4'),
      textLabel('FRESHLY PRESSED  /  IN SEASON', 71, 966, 820, '#fff3d4', 28),
    ],
  },
  {
    id: 'off-grid', title: 'Off the Grid', category: 'Print', format: 'Poster',
    width: 800, height: 1200, background: '#292155', mat: '#dbd2f3',
    elements: [
      shape('Circle', 151, 363, 500, 500, '#a6a0f9'),
      shape('Starburst', 169, 381, 464, 464, '#fbac75'),
      copy('OFF THE\nGRID', 65, 83, 685, 127, '#faf1ff'),
      textLabel('A WEEKEND AWAY FROM IT ALL', 65, 1085, 685, '#faf1ff', 25),
    ],
  },
  {
    id: 'market-flyer', title: 'Summer Market', category: 'Print', format: 'Flyer', style: 'Photography',
    width: 816, height: 1056, background: '#f8e8bf', mat: '#f8e8bf',
    elements: [
      photo('citrus', 48, 448, 720, 466),
      textLabel('NEIGHBORHOOD SERIES   /   04', 48, 57, 700, '#77342c', 24),
      copy('Summer\nMarket', 48, 111, 720, 138, '#77342c', { font: 'Georgia', weight: 400 }),
      textLabel('JUNE 20   ·   10 AM–4 PM   ·   MARKET SQUARE', 48, 956, 720, '#77342c', 24),
    ],
  },
  {
    id: 'hours-flyer', title: 'Holiday Hours', category: 'Print', format: 'Flyer', style: 'Bold',
    width: 816, height: 1056, background: '#2549ad', mat: '#2549ad',
    elements: [
      shape('Circle', 543, -70, 390, 390, '#6489ef'),
      shape('Circle', -120, 818, 405, 405, '#6489ef'),
      textLabel('THE CORNER STORE', 65, 83, 690, '#e1e8ff', 26),
      copy('Taking a\nshort break', 65, 310, 690, 122, '#fff0aa'),
      textLabel('CLOSED  DEC 24–26', 65, 748, 690, '#e1e8ff', 30),
      textLabel('SEE YOU ON DECEMBER 27', 65, 803, 690, '#e1e8ff', 25),
    ],
  },
  {
    id: 'coast-flyer', title: 'Coast Cleanup', category: 'Print', format: 'Flyer', style: 'Photography',
    width: 816, height: 1056, background: '#e0ebda', mat: '#e0ebda',
    elements: [
      photo('coast', 0, 0, 816, 514),
      textLabel('VOLUNTEERS WELCOME', 54, 552, 708, '#204c43', 24),
      copy('Coast Cleanup', 54, 606, 708, 125, '#204c43', { font: 'Georgia', weight: 400 }),
      textLabel('SATURDAY, APRIL 18  /  9 AM', 54, 928, 708, '#204c43', 26),
      textLabel('MEET AT THE SOUTH PIER', 54, 971, 708, '#204c43', 22),
    ],
  },
  {
    id: 'book-flyer', title: 'A Night of Readings', category: 'Print', format: 'Flyer', style: 'Minimalist',
    width: 816, height: 1056, background: '#f0dce9', mat: '#f0dce9',
    elements: [
      shape('Rectangle', 35, 35, 746, 986, '#faeaf3'),
      textLabel('WEST END LIBRARY PRESENTS', 83, 107, 650, '#59294f', 24),
      copy('A night of\nreadings', 83, 271, 650, 124, '#59294f', { font: 'Georgia', weight: 400 }),
      textLabel('NOV 14  /  7 PM  /  FREE ENTRY', 83, 816, 650, '#59294f', 26),
      textLabel('POETRY · FICTION · OPEN MIC', 83, 859, 650, '#59294f', 24),
    ],
  },
  {
    id: 'thanks-flyer', title: 'Thank You', category: 'Print', format: 'Flyer', style: 'Bold',
    width: 816, height: 1056, background: '#f3ebcf', mat: '#f3ebcf',
    elements: [
      element('shape', 40, 40, 736, 976, { kind: 'Rectangle', color: '#f3ebcf', stroke: '#24453c', strokeWidth: 7, corner: 28 }),
      shape('Starburst', 333, 145, 150, 150, '#dda743'),
      copy('THANK\nYOU', 57, 350, 702, 198, '#24453c', { align: 'center' }),
      copy('FOR SHOWING UP', 57, 866, 702, 35, '#24453c', { align: 'center' }),
    ],
  },
  propertyReel,
];

export function newDesign(source) {
  const { width, height, title, background = '#ffffff', elements = [], format, label, transition,
    pages = [{ background, elements }] } = source;
  return {
    id: uid(), title: title || 'Untitled design', width, height, format: format || label,
    updated: Date.now(), pages: pages.map(copyPage), ...(transition ? { transition } : {}),
  };
}

export function copyPage(page) {
  const groups = new Map();
  return { ...page, id: uid(), elements: page.elements.map((item) => {
    const copy = { ...structuredClone(item), id: uid() };
    if (item.groupId) {
      if (!groups.has(item.groupId)) groups.set(item.groupId, uid());
      copy.groupId = groups.get(item.groupId);
    }
    return copy;
  }) };
}

const loadedImages = new Map();
let fontLoad;
function imageFor(src) {
  if (!loadedImages.has(src)) {
    const image = new Image();
    loadedImages.set(src, new Promise((resolve) => {
      image.onload = () => resolve(image);
      image.onerror = () => {
        loadedImages.delete(src);
        resolve(null);
      };
      image.src = src;
    }));
  }
  return loadedImages.get(src);
}

export async function prepareFonts(page) {
  fontLoad ||= Promise.allSettled([
    document.fonts.load('800 24px "Bricolage Grotesque"'),
    document.fonts.load('700 24px "DM Sans"'),
  ]);
  await fontLoad;
  const textLayers = page.elements.map(captionOf).filter(Boolean);
  const requested = new Set(textLayers.flatMap((text) =>
    [text, ...((text.runs ?? []).map(({ style }) => ({ ...text, ...style })))]
      .filter(({ font, weight }) => pdfFontPath(font, weight))
      .map((style) => fontString({ ...style, size: 24 }))));
  const requests = [...requested].map((font) => document.fonts.load(font));
  if (textLayers.some(({ text }) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text))) {
    requests.push(document.fonts.load('400 24px "Noto Sans JP"', '日本語'));
  }
  await Promise.allSettled(requests);
}

export async function preparePage(page) {
  const [files] = await Promise.all([
    Promise.all(page.elements.filter(({ type }) => type === 'image').map(async ({ src }) => [src, await imageFor(src)])),
    prepareFonts(page),
  ]);
  return new Map(files);
}

export function cropFrame(item, ratio) {
  if (!ratio) return { x: item.x, y: item.y, w: item.w, h: item.h };
  const w = Math.min(item.w, item.h * ratio);
  const h = w / ratio;
  return { x: item.x + (item.w - w) / 2, y: item.y + (item.h - h) / 2, w, h };
}

function imageWindow(item, image) {
  const { naturalWidth, naturalHeight } = image;
  const { zoom = 1, x = 0, y = 0, angle = 0 } = item.crop ?? {};
  const radians = angle * Math.PI / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const ratio = Math.max((item.w * cos + item.h * sin) / naturalWidth, (item.w * sin + item.h * cos) / naturalHeight) * zoom;
  const w = (item.w * cos + item.h * sin) / ratio;
  const h = (item.w * sin + item.h * cos) / ratio;
  const sourceX = (naturalWidth - w) * (x + 1) / 2;
  const sourceY = (naturalHeight - h) * (y + 1) / 2;
  return { sourceX, sourceY, w, h, ratio, radians };
}

function drawImage(ctx, item, image) {
  const { sourceX, sourceY, w, h, ratio, radians } = imageWindow(item, image);
  if (!radians) {
    ctx.drawImage(image, sourceX, sourceY, w, h, item.x, item.y, item.w, item.h);
    return;
  }
  ctx.beginPath();
  ctx.rect(item.x, item.y, item.w, item.h);
  ctx.clip();
  ctx.translate(item.x + item.w / 2, item.y + item.h / 2);
  ctx.rotate(radians);
  ctx.drawImage(image, -(sourceX + w / 2) * ratio, -(sourceY + h / 2) * ratio,
    image.naturalWidth * ratio, image.naturalHeight * ratio);
}

export function imageMask(item) {
  return item.mask ?? (item.sweptEdge ? { kind: 'Sweep', color: item.sweptEdge, curve: 0.43, width: 3 } : { kind: 'Rectangle' });
}

export const photoFade = { from: '#140f0d', to: '#140f0d', angle: 0, fromOpacity: 0.84, toOpacity: 0 };

export function makePhotoFade(photo, gradient = photoFade) {
  const { x, y, w, h, rotation, flipX, flipY } = photo;
  return { id: uid(), type: 'shape', kind: 'Rectangle', label: 'Photo fade', x, y, w, h, rotation, flipX, flipY,
    overlayMask: imageMask(photo), color: gradient.from, gradient };
}

function maskPath(item, mask) {
  const { x, y, w, h } = item;
  let frame = new Path2D();
  let edge;
  if (mask.kind === 'Sweep') {
    const curve = mask.curve ?? 0.43;
    edge = new Path2D();
    edge.moveTo(x + w * curve, y);
    edge.bezierCurveTo(x + w * curve * (0.2 / 0.43), y + h * 0.25, x + w * curve * (0.37 / 0.43), y + h * 0.81, x, y + h);
    frame = new Path2D(edge);
    frame.lineTo(x + w, y + h);
    frame.lineTo(x + w, y);
    frame.closePath();
  } else if (mask.kind === 'Ellipse') {
    frame.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else frame.roundRect(x, y, w, h, Math.min(mask.kind === 'Rounded' ? (mask.radius ?? 24) : 0, w / 2, h / 2));
  return { frame, edge };
}

function drawFramedImage(ctx, item, image) {
  const mask = imageMask(item);
  if (mask.kind === 'Rectangle') {
    drawImage(ctx, item, image);
    return;
  }
  const { frame, edge } = maskPath(item, mask);
  ctx.save();
  ctx.clip(frame);
  drawImage(ctx, item, image);
  ctx.restore();
  if (mask.width && mask.color) {
    ctx.lineWidth = mask.width;
    ctx.strokeStyle = mask.color;
    ctx.stroke(edge ?? frame);
  }
}

export function panCrop(item, image, dx, dy) {
  const { w, h, ratio, radians: cropAngle } = imageWindow(item, image);
  const radians = (item.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  function pan(position, delta, windowSize, imageSize) {
    const travel = (imageSize - windowSize) * ratio;
    return travel > 0.000001 ? Math.max(-1, Math.min(1, position - 2 * delta / travel)) : position;
  }
  const { crop } = item;
  const x = (dx * cos + dy * sin) * (item.flipX ? -1 : 1);
  const y = (dy * cos - dx * sin) * (item.flipY ? -1 : 1);
  return {
    ...crop,
    x: pan(crop.x, x * Math.cos(cropAngle) + y * Math.sin(cropAngle), w, image.naturalWidth),
    y: pan(crop.y, y * Math.cos(cropAngle) - x * Math.sin(cropAngle), h, image.naturalHeight),
  };
}

export function textHeight(item) {
  return layoutText(item).height + 5;
}

function drawText(ctx, item) {
  ctx.textAlign = 'left';
  for (const { text, x, y, width, style } of layoutText(item, ctx).parts) {
    ctx.font = fontString(style);
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'top';
    ctx.fillText(text, x, y);
    const stroke = Math.max(1, style.size / 18);
    if (style.underline) ctx.fillRect(x, y + style.size, width, stroke);
    if (style.strikethrough) ctx.fillRect(x, y + style.size * 0.55, width, stroke);
  }
}

function colorOpacity(color, opacity) {
  const value = Number.parseInt(color.slice(1), 16);
  return `rgba(${value >>> 16}, ${value >>> 8 & 255}, ${value & 255}, ${opacity})`;
}

function shapeFill(ctx, item) {
  if (!item.gradient) return item.color;
  const { from, to, middle, angle, fromOpacity = 1, toOpacity = 1 } = item.gradient;
  const dx = Math.cos(angle * Math.PI / 180);
  const dy = Math.sin(angle * Math.PI / 180);
  const half = (Math.abs(dx) * item.w + Math.abs(dy) * item.h) / 2;
  const x = item.x + item.w / 2;
  const y = item.y + item.h / 2;
  const gradient = ctx.createLinearGradient(x - dx * half, y - dy * half, x + dx * half, y + dy * half);
  gradient.addColorStop(0, colorOpacity(from, fromOpacity));
  if (middle) gradient.addColorStop(middle.position, colorOpacity(middle.color, middle.opacity));
  gradient.addColorStop(1, colorOpacity(to, toOpacity));
  return gradient;
}

function drawShape(ctx, { x, y, w, h, kind, corner = 0, stroke = '#000000', strokeWidth = 0 }) {
  ctx.beginPath();
  if (kind === 'Circle') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'Rectangle') ctx.roundRect(x, y, w, h, Math.max(0, Math.min(corner, w / 2, h / 2)));
  else {
    const points = kind === 'Triangle' ? 3 : 24;
    for (let i = 0; i < points; i++) {
      const angle = i * Math.PI * 2 / points - Math.PI / 2;
      const radius = kind === 'Starburst' && i % 2 ? 0.63 : 1;
      ctx.lineTo(x + w / 2 + Math.cos(angle) * w / 2 * radius, y + h / 2 + Math.sin(angle) * h / 2 * radius);
    }
    ctx.closePath();
  }
  ctx.fill();
  if (strokeWidth > 0) {
    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export function paint(canvas, design, page, images, scale = 1, transparent = false) {
  canvas.width = Math.max(1, Math.round(design.width * scale));
  canvas.height = Math.max(1, Math.round(design.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / design.width, canvas.height / design.height);
  if (!transparent) {
    ctx.fillStyle = page.background;
    ctx.fillRect(0, 0, design.width, design.height);
  }
  for (const item of page.elements) {
    ctx.save();
    if (item.rotation || item.flipX || item.flipY) {
      const cx = item.x + item.w / 2;
      const cy = item.y + item.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((item.rotation ?? 0) * Math.PI / 180);
      ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
      ctx.translate(-cx, -cy);
    }
    ctx.globalAlpha = item.opacity ?? 1;
    ctx.fillStyle = item.color || '#222131';
    if (item.type === 'text') drawText(ctx, item);
    else if (item.type === 'shape') {
      ctx.save();
      ctx.fillStyle = shapeFill(ctx, item) || '#222131';
      if (item.shadow) {
        const { color, opacity, blur, x, y } = item.shadow;
        const ratio = canvas.width / design.width;
        ctx.shadowColor = colorOpacity(color, opacity);
        ctx.shadowBlur = blur * ratio;
        ctx.shadowOffsetX = x * ratio;
        ctx.shadowOffsetY = y * ratio;
      }
      if (item.overlayMask) ctx.fill(maskPath(item, item.overlayMask).frame);
      else drawShape(ctx, item);
      ctx.restore();
      const caption = captionOf(item);
      if (caption) drawText(ctx, caption);
    }
    else {
      const image = images.get(item.src);
      if (image) drawFramedImage(ctx, item, image);
    }
    ctx.restore();
  }
}

export function resizeFromCorner(item, dx, dy, keepRatio = false, handle = [1, 1]) {
  const angle = (item.rotation ?? 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const [sideX, sideY] = handle;
  const localX = (dx * cos + dy * sin) * sideX;
  const localY = (dy * cos - dx * sin) * sideY;
  const fontLimit = item.type === 'text' ? 8 / item.size : 0;
  const factor = Math.max(1 / item.w, 1 / item.h, fontLimit,
    1 + (localX * item.w + localY * item.h) / (item.w ** 2 + item.h ** 2));
  const w = keepRatio ? item.w * factor : Math.max(1, item.w + localX);
  const h = keepRatio ? item.h * factor : Math.max(1, item.h + localY);
  const dw = (w - item.w) / 2;
  const dh = (h - item.h) / 2;
  // Keep the opposite corner or edge fixed while moving the center.
  const position = {
    w, h,
    x: item.x + (sideX * cos - 1) * dw - sideY * sin * dh,
    y: item.y + sideX * sin * dw + (sideY * cos - 1) * dh,
  };
  return keepRatio && item.type === 'text' ? { ...position, size: item.size * factor,
    ...(item.runs?.length ? { runs: item.runs.map((run) => ({
      ...run, style: { ...run.style, ...(run.style.size ? { size: run.style.size * factor } : {}) },
    })) } : {}),
  } : position;
}

export function visualInsets(item) {
  const radians = (item.rotation ?? 0) * Math.PI / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return {
    x: (item.w * cos + item.h * sin - item.w) / 2,
    y: (item.w * sin + item.h * cos - item.h) / 2,
  };
}

export function visualBounds(items) {
  const edges = items.map((item) => {
    const inset = visualInsets(item);
    return { left: item.x - inset.x, top: item.y - inset.y,
      right: item.x + item.w + inset.x, bottom: item.y + item.h + inset.y };
  });
  const x = Math.min(...edges.map((edge) => edge.left));
  const y = Math.min(...edges.map((edge) => edge.top));
  return { x, y, w: Math.max(...edges.map((edge) => edge.right)) - x,
    h: Math.max(...edges.map((edge) => edge.bottom)) - y };
}

export function snapMove(bounds, targets, dx, dy, tolerance) {
  function adjust(axis, size, delta) {
    let guide;
    let correction = tolerance;
    for (const target of targets) {
      for (const fraction of [0, 0.5, 1]) {
        const line = target[axis] + target[size] * fraction;
        for (const origin of [0, 0.5, 1]) {
          const gap = line - bounds[axis] - bounds[size] * origin - delta;
          if (Math.abs(gap) >= Math.abs(correction)) continue;
          guide = line;
          correction = gap;
        }
      }
    }
    return [guide === undefined ? delta : delta + correction, guide];
  }
  const [x, guideX] = adjust('x', 'w', dx);
  const [y, guideY] = adjust('y', 'h', dy);
  return { dx: x, dy: y, guideX, guideY };
}

export function distributeOffsets(items, axis) {
  const size = axis === 'x' ? 'w' : 'h';
  const ordered = items.map((item) => ({ id: item.id, bounds: visualBounds([item]) }))
    .sort((a, b) => a.bounds[axis] - b.bounds[axis]);
  if (ordered.length < 3) return new Map();
  const first = ordered[0].bounds;
  const last = ordered.at(-1).bounds;
  const span = last[axis] + last[size] - first[axis];
  const gap = (span - ordered.reduce((sum, { bounds }) => sum + bounds[size], 0)) / (ordered.length - 1);
  let next = first[axis];
  return new Map(ordered.map(({ id, bounds }) => {
    const offset = next - bounds[axis];
    next += bounds[size] + gap;
    return [id, offset];
  }));
}

export function alignToPage(item, width, height) {
  const { x: horizontalInset, y: verticalInset } = visualInsets(item);
  return [
    ['Left', { x: horizontalInset }], ['Center', { x: (width - item.w) / 2 }], ['Right', { x: width - item.w - horizontalInset }],
    ['Top', { y: verticalInset }], ['Middle', { y: (height - item.h) / 2 }], ['Bottom', { y: height - item.h - verticalInset }],
  ];
}

export function moveToBoundary(items, id, front) {
  const selected = items.find((item) => item.id === id);
  if (!selected) return items;
  const rest = items.filter((item) => item.id !== id);
  return front ? [...rest, selected] : [selected, ...rest];
}

export function moveById(items, id, direction) {
  const next = [...items];
  const index = next.findIndex((item) => item.id === id);
  const target = index + direction;
  if (index >= 0 && target >= 0 && target < next.length) {
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

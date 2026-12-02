const characterProperties = ['font', 'size', 'color', 'weight', 'italic', 'underline', 'strikethrough', 'uppercase'];
const sameStyle = (a, b) => characterProperties.every((key) => a?.[key] === b?.[key]);

function characterStyles(text, runs) {
  const styles = Array(text.length);
  for (const { start, end, style } of runs ?? []) styles.fill(style, start, end);
  return styles;
}

function compact(styles) {
  const ranges = [];
  for (let start = 0; start < styles.length;) {
    const style = styles[start];
    let end = start + 1;
    while (end < styles.length && sameStyle(style, styles[end])) end++;
    if (style && Object.keys(style).length) ranges.push({ start, end, style });
    start = end;
  }
  return ranges;
}

export function styleCharacters(item, start, end, patch) {
  const styles = characterStyles(item.text, item.runs);
  const overrides = Object.fromEntries(Object.entries(patch).filter(([key]) => characterProperties.includes(key)));
  for (let index = start; index < end; index++) styles[index] = { ...styles[index], ...overrides };
  return compact(styles);
}

export function replaceStyledText(item, text) {
  const previous = item.text;
  let start = 0;
  while (start < text.length && start < previous.length && text[start] === previous[start]) start++;
  let suffix = 0;
  while (suffix < Math.min(text.length, previous.length) - start && text.at(-1 - suffix) === previous.at(-1 - suffix)) suffix++;
  const styles = characterStyles(previous, item.runs);
  const inserted = text.length - start - suffix;
  return {
    ...item, text,
    runs: compact([...styles.slice(0, start), ...Array(inserted).fill(styles[start - 1] ?? styles[start]), ...styles.slice(previous.length - suffix)]),
  };
}

export function textSegments(item) {
  const styles = characterStyles(item.text, item.runs);
  const segments = [];
  for (let start = 0; start < item.text.length;) {
    let end = start + 1;
    while (end < item.text.length && sameStyle(styles[start], styles[end])) end++;
    segments.push({ text: item.text.slice(start, end), style: styles[start] ?? {} });
    start = end;
  }
  return segments;
}

export function captionOf(item) {
  if (item.type === 'text') return item;
  if (!item.caption?.text) return null;
  return { font: 'DM Sans', size: 24, weight: 400, align: 'center', color: '#222131', ...item.caption,
    x: item.x + item.w * 0.08, y: item.y, w: item.w * 0.84, h: item.h, vertical: 'middle' };
}

let measureContext;
export function layoutText(item, context, includeInk = false) {
  const ctx = context ?? (measureContext ??= document.createElement('canvas').getContext('2d'));
  const lineHeight = item.lineHeight ?? 1.13;
  ctx.letterSpacing = `${item.letterSpacing ?? 0}px`;
  const lines = [];
  let parts = [];
  let width = 0;
  let height = item.size * lineHeight;
  let y = 0;
  const add = (text, style) => {
    const last = parts.at(-1);
    const merge = last && last.style === style;
    ctx.font = fontString(style);
    const value = merge ? last.text + text : text;
    const nextWidth = ctx.measureText(value).width;
    width += nextWidth - (merge ? last.width : 0);
    if (merge) Object.assign(last, { text: value, width: nextWidth });
    else parts.push({ text: value, width: nextWidth, style });
    height = Math.max(height, style.size * lineHeight);
  };
  const finish = () => {
    let x = item.x + (item.align === 'center' ? (item.w - width) / 2 : item.align === 'right' ? item.w - width : 0);
    for (const part of parts) {
      part.x = x;
      part.y = y;
      if (includeInk) {
        ctx.font = fontString(part.style);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const metrics = ctx.measureText(part.text);
        const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
          actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = metrics;
        if (left + right > 0 && ascent + descent > 0) {
          part.ink = { x: x - left, y: y - ascent, w: left + right, h: ascent + descent };
        }
      }
      x += part.width;
      lines.push(part);
    }
    y += height;
    parts = [];
    width = 0;
    height = item.size * lineHeight;
  };
  const paragraphs = [[]];
  for (const segment of textSegments(item)) {
    const style = { ...item, ...segment.style };
    const content = style.uppercase ? segment.text.toUpperCase() : segment.text;
    content.split('\n').forEach((paragraph, index) => {
      if (index) paragraphs.push([]);
      for (const character of paragraph) paragraphs.at(-1).push({ character, style });
    });
  }
  for (const paragraph of paragraphs) {
    for (let index = 0; index < paragraph.length;) {
      const space = /\s/u.test(paragraph[index].character);
      let end = index + 1;
      while (end < paragraph.length && /\s/u.test(paragraph[end].character) === space) end++;
      const word = paragraph.slice(index, end);
      let wordWidth = 0;
      for (let start = 0; start < word.length;) {
        let stop = start + 1;
        while (stop < word.length && word[stop].style === word[start].style) stop++;
        ctx.font = fontString(word[start].style);
        wordWidth += ctx.measureText(word.slice(start, stop).map(({ character }) => character).join('')).width;
        start = stop;
      }
      if (!space && width && width + wordWidth > item.w) finish();
      for (const { character, style } of word) {
        if (space && (!width || width + wordWidth > item.w)) continue;
        ctx.font = fontString(style);
        if (!space && width && width + ctx.measureText(character).width > item.w) finish();
        add(character, style);
      }
      index = end;
    }
    finish();
  }
  const top = item.y + (item.vertical === 'middle' ? (item.h - y) / 2 : 0);
  lines.forEach((line) => {
    line.y += top;
    if (line.ink) line.ink.y += top;
  });
  return { parts: lines, height: y };
}

export function textFontFamily(font) {
  return `"${font}", "Noto Sans JP", sans-serif`;
}

export function fontString({ font, weight, size, italic }) {
  return `${italic ? 'italic ' : ''}${weight || 400} ${size}px ${textFontFamily(font)}`;
}

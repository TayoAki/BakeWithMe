const families = {
  'Bricolage Grotesque': ['bricolage-grotesque', 400, 700, 800],
  'DM Sans': ['dm-sans', 400, 700, 800],
  Georgia: null,
  'Courier New': null,
  'Cormorant Garamond': ['cormorant-garamond', 400, 700, 700],
  'DM Serif Text': ['dm-serif-text', 400, 400, 400],
  Explora: ['explora', 400, 400, 400],
  'Pinyon Script': ['pinyon-script', 400, 400, 400],
};

export const fonts = Object.keys(families);

export function pdfFontPath(font, weight) {
  const entry = families[font];
  if (!entry) return null;
  return `/art/pdf/${entry[0]}-${entry[weight >= 750 ? 3 : weight >= 600 ? 2 : 1]}.ttf`;
}

const unitFactor = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
export const dimensionUnits = Object.keys(unitFactor);

export function convertDimension(value, from, to = 'px') {
  if (String(value).trim() === '') return '';
  const converted = Number(value) * unitFactor[from] / unitFactor[to];
  return Number(converted.toFixed(6));
}

export function validDimensions(width, height) {
  return [width, height].every((value) => Number.isFinite(value) && value >= 40 && value <= 8000);
}

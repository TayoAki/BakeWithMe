export const designImageTypes = 'image/png,image/jpeg,image/webp,image/gif';

export async function readDesignImage(file) {
  if (!designImageTypes.split(',').includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Choose a PNG, JPG, WebP, or GIF up to 12 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function resizeDesignImage(image, maxDimension, background) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function readDesignPhoto(file, maxLength, maxDimension = 1600) {
  const image = await readDesignImage(file);
  const canvas = resizeDesignImage(image, maxDimension);
  let src = canvas.toDataURL('image/webp', 0.87);
  while (src.length > maxLength && Math.max(canvas.width, canvas.height) > 540) {
    canvas.width = Math.max(1, Math.round(canvas.width * 0.8));
    canvas.height = Math.max(1, Math.round(canvas.height * 0.8));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    src = canvas.toDataURL('image/webp', 0.87);
  }
  if (src.length > maxLength) throw new Error('This photo is too large to use. Try a smaller image.');
  return { name: file.name.slice(0, 100) || 'Uploaded photo', src };
}

export function generatedPhoto(src, name, maxLength) {
  const [header, content] = src.split(',');
  const type = header.slice(5, header.indexOf(';'));
  const bytes = Uint8Array.from(atob(content), (character) => character.charCodeAt(0));
  return readDesignPhoto(new File([bytes], name, { type }), maxLength);
}

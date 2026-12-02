import { zipSync } from 'fflate';
import { paint, preparePage } from './design.js';

export async function exportSelection(design, pageIds, type, { scale = 1, transparent = false, quality = 0.94, print, onProgress, signal } = {}) {
  const title = design.title.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'design';
  if (type === 'mp4') {
    const { exportReel } = await import('./reel-export.js');
    return { blob: await exportReel(design, { onProgress, signal }), filename: `${title}.mp4` };
  }
  const pages = design.pages.filter((page) => !page.hidden && pageIds.includes(page.id));
  if (!pages.length) throw new Error('Choose at least one page.');

  if (type === 'pdf') {
    const { digitalPdf } = await import('./pdf.js');
    return { blob: await digitalPdf(design, pages, print), filename: `${title}${print ? '-print' : ''}.pdf` };
  }
  const output = document.createElement('canvas');
  const files = [];

  try {
    for (const page of pages) {
      const images = await preparePage(page);
      if ([...images.values()].some((image) => !image)) {
        throw new Error('An image could not be loaded. Replace it before downloading.');
      }
      paint(output, design, page, images, scale, type === 'png' && transparent);
      const blob = await new Promise((resolve) => output.toBlob(resolve, type === 'jpg' ? 'image/jpeg' : 'image/png', quality));
      if (!blob) throw new Error('A page could not be rendered.');
      const suffix = design.pages.length > 1 ? `-page-${design.pages.indexOf(page) + 1}` : '';
      const filename = `${title}${suffix}.${type}`;
      if (pages.length === 1) return { blob, filename };
      files.push([filename, new Uint8Array(await blob.arrayBuffer())]);
    }
    const zip = zipSync(Object.fromEntries(files), { level: 0 });
    return { blob: new Blob([zip], { type: 'application/zip' }), filename: `${title}.zip` };
  } finally {
    output.width = 0;
    output.height = 0;
  }
}

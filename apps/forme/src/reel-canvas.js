import { paint, preparePage } from './design.js';
import { slideshowFrame } from './slideshow.js';

export async function prepareReelCanvas(canvas, design, timeline, scale = 1) {
  const assets = new Map(await Promise.all(timeline.slides.map(async ({ page }) => {
    const images = await preparePage(page);
    if ([...images.values()].some((image) => !image)) {
      throw new Error('A slide photo couldn’t load. Replace it and try again.');
    }
    return [page, images];
  })));
  canvas.width = Math.round(design.width * scale);
  canvas.height = Math.round(design.height * scale);
  const context = canvas.getContext('2d', { alpha: false });
  const surfaces = [0, 1].map(() => ({ canvas: document.createElement('canvas'), page: null }));
  let last;

  function surface(page, keep) {
    const existing = surfaces.find((item) => item.page === page);
    if (existing) return existing.canvas;
    const next = surfaces.find((item) => !item.page) ?? surfaces.find((item) => item.page !== keep);
    paint(next.canvas, design, page, assets.get(page), scale);
    next.page = page;
    return next.canvas;
  }

  return {
    draw(frame) {
      const sample = slideshowFrame(timeline, frame);
      if (!sample || (last?.from === sample.from && last.to === sample.to && last.mix === sample.mix)) return;
      const { from, to, mix } = sample;
      context.globalAlpha = 1;
      context.drawImage(surface(from, to), 0, 0);
      if (to && mix) {
        context.globalAlpha = mix;
        context.drawImage(surface(to, from), 0, 0);
      }
      last = sample;
    },
    dispose() {
      for (const item of surfaces) item.canvas.width = item.canvas.height = 0;
    },
  };
}

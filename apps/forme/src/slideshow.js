export const reelFps = 30;
export const defaultSlideDuration = 3;
export const minSlideDuration = 0.5;
export const maxSlideDuration = 60;
const dissolveFrames = 12;

export function slideDuration(page) {
  const { duration } = page;
  if (!Number.isFinite(duration) || duration < minSlideDuration || duration > maxSlideDuration) return defaultSlideDuration;
  return Math.round(duration * 10) / 10;
}

export function slideshowTimeline(pages, transition) {
  let frameCount = 0;
  const slides = pages.filter(({ hidden }) => !hidden).map((page) => {
    const start = frameCount;
    frameCount += Math.round(slideDuration(page) * reelFps);
    return { page, start, end: frameCount };
  });
  return { slides, frameCount, blendFrames: transition === 'dissolve' ? dissolveFrames : 0 };
}

export function slideshowFrame({ slides, frameCount, blendFrames }, frame) {
  if (!frameCount) return null;
  const index = Math.min(frameCount - 1, Math.max(0, Math.floor(frame)));
  const active = slides.findIndex(({ end }) => index < end);
  const current = slides[active];
  const halfBlend = blendFrames / 2;
  // Center the blend around the cut to retain each slide's timing and the total reel duration.
  if (halfBlend && active > 0 && index < current.start + halfBlend) {
    return { from: slides[active - 1].page, to: current.page, mix: (index - current.start + halfBlend) / blendFrames };
  }
  if (halfBlend && active < slides.length - 1 && index >= current.end - halfBlend) {
    return { from: current.page, to: slides[active + 1].page, mix: (index - current.end + halfBlend) / blendFrames };
  }
  return { from: current.page, to: null, mix: 0 };
}

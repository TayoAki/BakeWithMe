import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, canEncodeVideo } from 'mediabunny';
import { prepareReelCanvas } from './reel-canvas.js';
import { reelFps, slideshowTimeline } from './slideshow.js';

export async function exportReel(design, { onProgress, signal }) {
  const timeline = slideshowTimeline(design.pages, design.transition);
  if (!timeline.frameCount) throw new Error('Show at least one slide before downloading.');
  const bitrate = 6_000_000;
  if (!await canEncodeVideo('avc', { width: design.width, height: design.height, bitrate, frameRate: reelFps })) {
    throw new Error('This browser can’t encode MP4 here. Open Forme over HTTPS in a recent Chrome or Edge browser and try again.');
  }
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  const renderer = await prepareReelCanvas(canvas, design, timeline);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: reelFps });
  try {
    signal?.throwIfAborted();
    await output.start();
    let progress = -1;
    for (let frame = 0; frame < timeline.frameCount; frame++) {
      signal?.throwIfAborted();
      renderer.draw(frame);
      await video.add(frame / reelFps, 1 / reelFps);
      const next = Math.floor(frame / timeline.frameCount * 100);
      if (next !== progress) {
        progress = next;
        onProgress?.(progress);
      }
    }
    await output.finalize();
    signal?.throwIfAborted();
    if (!target.buffer?.byteLength) throw new Error('The MP4 file could not be created.');
    return new Blob([target.buffer], { type: 'video/mp4' });
  } catch (error) {
    if (output.state !== 'finalized') await output.cancel();
    throw error;
  } finally {
    renderer.dispose();
  }
}

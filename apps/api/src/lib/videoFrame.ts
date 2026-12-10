// One still picture from a video address, taken with the headless browser the app already ships with.
// Used to look at a reel: Instagram hands over the video, and a model needs a picture.
import { chromium } from 'playwright-core';
import { config } from '../config.js';

export const videoFrameEnabled = () => Boolean(config.chromiumPath);
/** A JPEG data address of the frame about a second in, or null when the video cannot be opened or decoded. */
export async function videoFrame(url: string, timeoutMs = 30000): Promise<string | null> {
  if (!config.chromiumPath || !(/^https:\/\//.test(url) || (process.env.ALLOW_PRIVATE_FETCH === '1' && /^http:\/\/127\.0\.0\.1[:\/]/.test(url)))) return null;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: config.chromiumPath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
    await page.setContent('<body style="margin:0;background:#000"><video id="v" muted playsinline preload="auto" style="width:540px;height:960px;object-fit:contain"></video></body>');
    // Passed as text, so the build step cannot rewrite it into something the page does not understand.
    const ok = await page.evaluate(`new Promise(function (resolve) {
      var v = document.getElementById('v');
      setTimeout(function () { resolve(false); }, ${timeoutMs - 5000});
      v.addEventListener('error', function () { resolve(false); });
      v.addEventListener('loadeddata', function () { v.currentTime = Math.min(1.2, (v.duration || 3) / 3); });
      v.addEventListener('seeked', function () { if (v.videoWidth > 0) setTimeout(function () { resolve(true); }, 150); else resolve(false); });
      v.src = ${JSON.stringify(url)};
    })`);
    if (!ok) return null;
    const shot = await page.locator('#v').screenshot({ type: 'jpeg', quality: 72 });
    return `data:image/jpeg;base64,${shot.toString('base64')}`;
  } catch { return null; } finally { await browser?.close().catch(() => {}); }
}

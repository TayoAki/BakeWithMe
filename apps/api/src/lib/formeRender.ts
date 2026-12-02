// Renders a Forme design to images with a headless browser running Forme's own drawing code, so what publishes
// is exactly what the editor shows. When no browser is configured the caller falls back to the plain renderer.
import { chromium, type Browser } from 'playwright-core';
import { config } from '../config.js';
import { sign, verifySig } from './crypto.js';

export class FormeUnavailable extends Error {}
export const formeRenderEnabled = () => Boolean(config.chromiumPath);

let browser: Browser | null = null, idle: NodeJS.Timeout | null = null, starting: Promise<Browser> | null = null;
async function getBrowser(): Promise<Browser> {
  if (idle) { clearTimeout(idle); idle = null; }
  if (browser?.isConnected()) return browser;
  starting ??= chromium.launch({ executablePath: config.chromiumPath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] })
    .then((b) => { browser = b; starting = null; return b; }, (e) => { starting = null; throw new FormeUnavailable(`Could not start the renderer: ${e?.message ?? e}`); });
  return starting;
}
const release = () => { idle = setTimeout(() => { void browser?.close().catch(() => {}); browser = null; }, 60_000); idle.unref?.(); };
export async function closeRenderer() { if (idle) clearTimeout(idle); await browser?.close().catch(() => {}); browser = null; }

/** A short-lived token that lets the renderer (which has no session) read one asset's image. */
export function renderToken(assetId: string, ttlSeconds = 600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${exp}.${sign(`asset:${assetId}:${exp}`)}`;
}
export function checkRenderToken(assetId: string, token: string) {
  const [exp, sig] = String(token).split('.');
  return Number(exp) > Date.now() / 1000 && verifySig(`asset:${assetId}:${exp}`, sig ?? '');
}

/** Returns one JPEG per visible page, in page order. Image layers must use URLs this server can serve. */
export async function renderDesign(design: unknown): Promise<Buffer[]> {
  if (!formeRenderEnabled()) throw new FormeUnavailable('No renderer is configured.');
  const b = await getBrowser();
  const page = await b.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${config.internalBaseUrl}/forme/embed.html?render=1`, { waitUntil: 'load', timeout: 30_000 });
    await page.waitForFunction(() => document.documentElement.dataset.formeRender === 'ready', undefined, { timeout: 15_000 });
    const out = await page.evaluate((d) => (window as any).formeRender(d, 'jpg', 0.9), design as any);
    if (!Array.isArray(out) || !out.length) throw new Error('The renderer returned no pages.');
    return out.map((p: { base64: string }) => Buffer.from(p.base64, 'base64'));
  } catch (e: any) {
    if (e instanceof FormeUnavailable) throw e;
    throw new Error(`The design could not be rendered: ${String(e?.message ?? e).slice(0, 200)}`);
  } finally {
    await page.close().catch(() => {});
    release();
  }
}

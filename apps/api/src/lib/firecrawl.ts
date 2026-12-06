// Listing pages are read through Firecrawl when a key is configured: it renders the page, extracts the
// facts into a fixed shape, and returns the HTML so the listing's own photo set can be collected.
import { config } from '../config.js';
import { HttpError } from './http.js';

export const firecrawlEnabled = () => Boolean(config.firecrawlKey);
/** Firecrawl bills in credits; this is the overage rate, used as the per-credit cost. */
export const FIRECRAWL_USD_PER_CREDIT = 0.005;

const schema = {
  type: 'object',
  properties: {
    address: { type: 'string' }, city: { type: 'string' }, state: { type: 'string' }, zip: { type: 'string' },
    price: { type: 'number' }, beds: { type: 'number' }, baths: { type: 'number' }, sqft: { type: 'number' },
    propertyType: { type: 'string' }, listingStatus: { type: 'string' }, description: { type: 'string' },
    mlsNumber: { type: 'string' }, listedBy: { type: 'string' }, photos: { type: 'array', items: { type: 'string' } },
  },
};
const prompt = 'Extract the facts of the single property listing on this page. Use null for anything not stated; never guess. '
  + 'address is the street address only. photos: the listing\'s own photo URLs in page order, no logos, maps or agent headshots.';

export interface Scraped { facts: Record<string, unknown>; images: string[]; credits: number; html?: string }

/** Every image on the page that sits in the same folder as a known listing photo, in natural order. */
export function collectPhotoSet(html: string, seeds: string[], baseUrl: string): string[] {
  const abs = (u: string) => { try { const x = new URL(u.replace(/&amp;/g, '&'), baseUrl); x.search = ''; x.hash = ''; return x.toString(); } catch { return null; } };
  const folder = (u: string) => u.slice(0, u.lastIndexOf('/') + 1);
  const seedUrls = seeds.map(abs).filter(Boolean) as string[];
  const folders = new Set(seedUrls.map(folder));
  const found = new Set<string>(seedUrls);
  for (const m of html.matchAll(/https?:\/\/[^\s"'<>\\)]+?\.(?:jpe?g|png|webp)/gi)) {
    const u = abs(m[0]);
    if (u && folders.has(folder(u))) found.add(u);
  }
  return [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export async function scrapeListing(url: string): Promise<Scraped> {
  let res: Response;
  try {
    res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: { authorization: `Bearer ${config.firecrawlKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ url, formats: ['rawHtml', 'extract'], onlyMainContent: false, extract: { prompt, schema } }),
      signal: AbortSignal.timeout(90000),
    });
  } catch { throw new HttpError(502, 'The listing page took too long to read. Try again, or add the facts and photos by hand.'); }
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) {
    if (res.status === 401 || res.status === 402) throw new HttpError(502, 'Listing import is not available right now. Add the facts and photos by hand.');
    throw new HttpError(422, 'That page could not be read. Check the link, or add the facts and photos by hand.');
  }
  const data = json.data ?? {};
  const extracted = (data.extract ?? data.json ?? {}) as Record<string, unknown>;
  const seeds = [...(Array.isArray(extracted.photos) ? extracted.photos : []), data.metadata?.ogImage, data.metadata?.['og:image']].filter((x) => typeof x === 'string') as string[];
  const { photos: _photos, ...facts } = extracted;
  return { facts, images: collectPhotoSet(String(data.rawHtml ?? ''), seeds, url), credits: Number(data.metadata?.creditsUsed) || 5 };
}

const productSchema = {
  type: 'object',
  properties: {
    name: { type: 'string' }, price: { type: 'number' }, compareAtPrice: { type: 'number' }, category: { type: 'string' },
    sizes: { type: 'string' }, colors: { type: 'string' }, materials: { type: 'string' }, availability: { type: 'string' },
    description: { type: 'string' }, sku: { type: 'string' }, photos: { type: 'array', items: { type: 'string' } },
  },
};
const productPrompt = 'Extract the facts of the single product sold on this page. Use null for anything not stated; never guess. '
  + 'price is the current price as a number; compareAtPrice is the earlier, crossed-out price if one is shown. sizes and colors are comma-separated lists of the options offered. '
  + 'availability is "In stock" or "Sold out" only if the page says so. description: at most three plain sentences from the page. '
  + 'photos: this product\'s own photo URLs in page order, largest version, no logos, icons or other products.';

async function firecrawl(body: Record<string, unknown>): Promise<any> {
  let res: Response;
  try {
    res = await fetch('https://api.firecrawl.dev/v1/scrape', { method: 'POST', headers: { authorization: `Bearer ${config.firecrawlKey}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  } catch { throw new HttpError(502, 'That page took too long to read. Try again.'); }
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) throw new HttpError(res.status === 401 || res.status === 402 ? 502 : 422, 'That page could not be read.');
  return json.data ?? {};
}

/** One product page: its facts and its own photos. */
export async function scrapeProduct(url: string): Promise<Scraped> {
  const data = await firecrawl({ url, formats: ['rawHtml', 'extract'], onlyMainContent: false, extract: { prompt: productPrompt, schema: productSchema } });
  const extracted = (data.extract ?? data.json ?? {}) as Record<string, unknown>;
  const abs = (u: unknown) => { try { return typeof u === 'string' && u ? new URL(u.replace(/&amp;/g, '&'), url).toString() : null; } catch { return null; } };
  const images = [...new Set([...(Array.isArray(extracted.photos) ? extracted.photos : []), data.metadata?.ogImage, data.metadata?.['og:image']].map(abs).filter(Boolean) as string[])];
  const { photos: _photos, ...facts } = extracted;
  for (const k of Object.keys(facts)) if (facts[k] === null || facts[k] === '') delete facts[k];
  return { facts, images, credits: Number(data.metadata?.creditsUsed) || 5, html: String(data.rawHtml ?? '') };
}

/** Product links found in a page, in page order: the usual shop address shapes on the same site. */
export function productLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl), out: string[] = [];
  for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    let u: URL; try { u = new URL(m[1].replace(/&amp;/g, '&'), base); } catch { continue; }
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    if (!/\/(product|products|p|shop\/p)\/[^/?]+/i.test(u.pathname) || /\/(product-category|product-tag|cart|checkout)\b/i.test(u.pathname)) continue;
    u.search = ''; u.hash = '';
    const clean = u.toString();
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

/** The product links on a shop page, newest first where the page lists them that way. */
export async function scrapeProductLinks(url: string): Promise<{ links: string[]; credits: number }> {
  const data = await firecrawl({ url, formats: ['rawHtml'], onlyMainContent: false });
  return { links: productLinks(String(data.rawHtml ?? ''), url), credits: Number(data.metadata?.creditsUsed) || 1 };
}

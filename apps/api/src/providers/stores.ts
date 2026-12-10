// Online stores. Each platform is a small adapter behind one interface, so the rest of the app asks for "the
// products in this store" without knowing which store it is. Everything here is read-only: nothing is ever written
// to a store. What comes back is data for the owner to confirm, never instructions.
import { config } from '../config.js';
import { HttpError } from '../lib/http.js';

export type Platform = 'woocommerce' | 'square';
export interface StoreProduct {
  externalId: string; name: string; price?: number; compareAt?: number; currency?: string;
  sizes?: string; colors?: string; materials?: string; category?: string; availability?: string;
  url?: string; sku?: string; description?: string; images: string[];
}
export interface WooCreds { url: string; key: string; secret: string }
export interface SquareCreds { accessToken: string; refreshToken: string | null; merchantId: string }
export interface StoreAdapter<C> {
  platform: Platform;
  /** One page of the store's published products, newest first where the store allows it. */
  list(creds: C, opts: { search?: string; cursor?: string | null }): Promise<{ products: StoreProduct[]; next: string | null }>;
  get(creds: C, externalId: string): Promise<StoreProduct | null>;
}

/** A store that will not answer, or refuses the saved access. `reconnect` means the owner has to connect it again. */
export class StoreError extends Error { constructor(message: string, readonly reconnect = false) { super(message); } }
const plain = (html: unknown) => String(html ?? '').replace(/<(br|\/p|\/li|\/div|\/h\d)\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : undefined; };

async function getJson(url: string, init: RequestInit, who: string): Promise<{ status: number; json: any; headers: Headers }> {
  let res: Response;
  try { res = await fetch(url, { ...init, redirect: 'follow', signal: AbortSignal.timeout(20_000) }); }
  catch { throw new StoreError(`${who} could not be reached. Check that the store is online and try again.`); }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON: handled by the caller through the status */ }
  return { status: res.status, json, headers: res.headers };
}

// ---------- WooCommerce ----------
const WOO = '/wp-json/wc/v3';
export const wooBase = (raw: string) => {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new HttpError(422, 'That does not look like a store address.'); }
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
};
/** Keys go in the Authorization header. Some servers strip it; then WooCommerce documents sending them in the query. */
async function woo(c: WooCreds, path: string, query: Record<string, string> = {}) {
  const url = (withKeys: boolean) => `${c.url}${WOO}${path}?${new URLSearchParams({ ...query, ...(withKeys ? { consumer_key: c.key, consumer_secret: c.secret } : {}) })}`;
  const basic = { authorization: `Basic ${Buffer.from(`${c.key}:${c.secret}`).toString('base64')}`, accept: 'application/json' };
  let r = await getJson(url(false), { headers: basic }, 'Your WooCommerce store');
  if (r.status === 401 && c.url.startsWith('https://')) r = await getJson(url(true), { headers: { accept: 'application/json' } }, 'Your WooCommerce store');
  if (r.status === 401 || r.status === 403) throw new StoreError('Your WooCommerce store refused the saved keys. Connect it again.', true);
  if (r.status === 404 && !r.json?.code) throw new StoreError('That address does not answer as a WooCommerce store. Check the address, and that permalinks are not set to "Plain" in WordPress.');
  if (r.status >= 400) throw new StoreError(`Your WooCommerce store answered with an error (${r.json?.message ? String(r.json.message).slice(0, 120) : r.status}).`);
  return r;
}
const attr = (p: any, re: RegExp) => { const a = (p.attributes ?? []).find((x: any) => re.test(String(x?.name ?? ''))); const v = a?.options ?? (a?.option ? [a.option] : []); return v.length ? v.map(String).join(', ').slice(0, 120) : undefined; };
function fromWoo(p: any, currency?: string): StoreProduct {
  const price = num(p.price), regular = num(p.regular_price);
  return {
    externalId: String(p.id), name: plain(p.name).slice(0, 120), price, compareAt: p.on_sale && regular && price && regular > price ? regular : undefined, currency,
    sizes: attr(p, /size/i), colors: attr(p, /colou?r/i), materials: attr(p, /material|fabric|composition/i), category: p.categories?.[0]?.name ? plain(p.categories[0].name).slice(0, 60) : undefined,
    availability: p.stock_status === 'outofstock' ? 'Sold out' : p.stock_status === 'onbackorder' ? 'On backorder' : p.stock_status === 'instock' ? (p.manage_stock === true && typeof p.stock_quantity === 'number' && p.stock_quantity > 0 && p.stock_quantity <= 3 ? 'Low stock' : 'In stock') : undefined,
    url: typeof p.permalink === 'string' ? p.permalink : undefined, sku: p.sku ? String(p.sku).slice(0, 60) : undefined,
    description: plain(p.short_description || p.description).slice(0, 2000) || undefined,
    images: (p.images ?? []).map((i: any) => i?.src).filter((s: unknown): s is string => typeof s === 'string').slice(0, 8),
  };
}
export const wooAdapter: StoreAdapter<WooCreds> = {
  platform: 'woocommerce',
  async list(c, { search, cursor }) {
    const page = Math.max(1, Number(cursor ?? 1) || 1);
    const r = await woo(c, '/products', { status: 'publish', per_page: '24', page: String(page), orderby: 'date', order: 'desc', ...(search ? { search } : {}) });
    const pages = Number(r.headers.get('x-wp-totalpages') ?? 0), items = Array.isArray(r.json) ? r.json : [];
    return { products: items.filter((p: any) => p?.type !== 'grouped').map((p: any) => fromWoo(p)), next: (pages ? page < pages : items.length === 24) ? String(page + 1) : null };
  },
  async get(c, id) {
    if (!/^\d+$/.test(id)) return null;
    const r = await woo(c, `/products/${id}`).catch((e) => { if (e instanceof StoreError && !e.reconnect) return null; throw e; });
    return r?.json?.id ? fromWoo(r.json) : null;
  },
};
export interface StoreOrder { externalId: string; total: number; currency?: string; placedAt: string; coupons: string[]; utmSource: string; utmCampaign: string; utmContent: string; referrer: string; productIds: string[] }
/** Paid orders placed since a time, oldest first. Only the totals, the coupon codes and where the visit came from are asked for: no names, emails or addresses. */
export async function wooOrders(c: WooCreds, afterIso: string, max = 500): Promise<StoreOrder[]> {
  const out: StoreOrder[] = [];
  for (let page = 1; page <= Math.ceil(max / 100); page++) {
    const r = await woo(c, '/orders', { status: 'processing,completed', after: afterIso, per_page: '100', page: String(page), orderby: 'date', order: 'asc', _fields: 'id,total,currency,date_created_gmt,coupon_lines,meta_data,line_items' });
    const items = Array.isArray(r.json) ? r.json : [];
    for (const o of items) {
      const meta = (k: string) => String((o.meta_data ?? []).find((m: any) => m?.key === `_wc_order_attribution_${k}`)?.value ?? '').slice(0, 200);
      const total = Number(o.total), at = new Date(`${o.date_created_gmt}Z`);
      if (!o?.id || !Number.isFinite(total) || Number.isNaN(at.getTime())) continue;
      out.push({ externalId: String(o.id), total, currency: typeof o.currency === 'string' ? o.currency : undefined, placedAt: at.toISOString(), coupons: (o.coupon_lines ?? []).map((x: any) => String(x?.code ?? '').toLowerCase()).filter(Boolean),
        utmSource: meta('utm_source').toLowerCase(), utmCampaign: meta('utm_campaign').toLowerCase(), utmContent: meta('utm_content'), referrer: meta('referrer').toLowerCase(), productIds: (o.line_items ?? []).map((l: any) => String(l?.product_id ?? '')).filter((x: string) => /^\d+$/.test(x)) });
    }
    if (items.length < 100) break;
  }
  return out;
}
/** Proves the keys work and learns the store's currency. */
export async function wooCheck(c: WooCreds): Promise<{ currency: string | null }> {
  await woo(c, '/products', { per_page: '1' });
  const cur = await woo(c, '/data/currencies/current').catch(() => null);
  return { currency: typeof cur?.json?.code === 'string' ? cur.json.code : null };
}
/** The page in the owner's own WordPress admin where they approve read-only access; WooCommerce then sends the keys to us. */
export const wooAuthorizeUrl = (storeUrl: string, state: string, appName: string) => `${wooBase(storeUrl)}/wc-auth/v1/authorize?${new URLSearchParams({
  app_name: appName, scope: 'read', user_id: state, return_url: `${config.publicBaseUrl}/settings?store=woocommerce#store`, callback_url: `${config.publicBaseUrl}/api/stores/woocommerce/callback` })}`;

// ---------- Square ----------
const SQUARE_VERSION = '2026-11-18';
export const squareConfigured = () => Boolean(config.squareAppId && config.squareAppSecret);
const squareHost = () => config.squareApiBase || (config.squareEnv === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com');
export const squareAuthorizeUrl = (state: string) => `${squareHost()}/oauth2/authorize?client_id=${encodeURIComponent(config.squareAppId)}&scope=ITEMS_READ+INVENTORY_READ+MERCHANT_PROFILE_READ&session=false&state=${encodeURIComponent(state)}`;
async function squareToken(body: Record<string, string>) {
  const r = await getJson(`${squareHost()}/oauth2/token`, { method: 'POST', headers: { 'content-type': 'application/json', 'square-version': SQUARE_VERSION }, body: JSON.stringify({ client_id: config.squareAppId, client_secret: config.squareAppSecret, ...body }) }, 'Square');
  if (r.status >= 400 || !r.json?.access_token) throw new StoreError('Square did not accept the sign-in. Connect it again.', true);
  return { accessToken: r.json.access_token as string, refreshToken: (r.json.refresh_token as string | undefined) ?? null, merchantId: String(r.json.merchant_id ?? ''), expiresAt: r.json.expires_at ? new Date(r.json.expires_at) : null };
}
export const squareExchange = (code: string) => squareToken({ grant_type: 'authorization_code', code });
export const squareRefresh = (refreshToken: string) => squareToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
async function square(c: SquareCreds, path: string, body?: unknown) {
  const r = await getJson(`${squareHost()}/v2${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${c.accessToken}`, 'square-version': SQUARE_VERSION, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }, 'Square');
  if (r.status === 401 || r.status === 403) throw new StoreError('Square refused the saved sign-in. Connect it again.', true);
  if (r.status >= 400) throw new StoreError(`Square answered with an error (${String(r.json?.errors?.[0]?.detail ?? r.status).slice(0, 120)}).`);
  return r.json ?? {};
}
export async function squareMerchant(c: SquareCreds) {
  const m = (await square(c, '/merchants/me')).merchant ?? {};
  return { name: String(m.business_name ?? ''), currency: typeof m.currency === 'string' ? m.currency : null };
}
/** Money amounts are in the currency's smallest unit; a few currencies have none. */
const major = (m: any) => (typeof m?.amount === 'number' ? m.amount / (['JPY', 'KRW', 'VND', 'CLP', 'HUF'].includes(m.currency) ? 1 : 100) : undefined);
async function squareExtras(c: SquareCreds, items: any[]) {
  const imageIds = [...new Set(items.flatMap((o) => (o.item_data?.image_ids ?? []) as string[]))].slice(0, 400);
  const variationIds = items.flatMap((o) => (o.item_data?.variations ?? []).filter((v: any) => v.item_variation_data?.track_inventory).map((v: any) => v.id as string)).slice(0, 900);
  const [imgs, counts] = await Promise.all([
    imageIds.length ? square(c, '/catalog/batch-retrieve', { object_ids: imageIds }).catch(() => ({})) : {},
    variationIds.length ? square(c, '/inventory/counts/batch-retrieve', { catalog_object_ids: variationIds, states: ['IN_STOCK'], limit: 1000 }).catch(() => ({})) : {},
  ]) as [any, any];
  const urls = new Map<string, string>((imgs.objects ?? []).map((o: any) => [o.id, o.image_data?.url ?? o.url]).filter((x: any[]) => typeof x[1] === 'string'));
  const stock = new Map<string, number>();
  for (const n of counts.counts ?? []) stock.set(n.catalog_object_id, (stock.get(n.catalog_object_id) ?? 0) + (Number(n.quantity) || 0));
  return { urls, stock };
}
function fromSquare(o: any, x: Awaited<ReturnType<typeof squareExtras>>): StoreProduct {
  const d = o.item_data ?? {}, vars = (d.variations ?? []) as any[], prices = vars.map((v) => major(v.item_variation_data?.price_money)).filter((n): n is number => typeof n === 'number' && n > 0);
  const names = vars.map((v) => String(v.item_variation_data?.name ?? '').trim()).filter((n) => n && !/^(regular|default|standard)$/i.test(n));
  const tracked = vars.filter((v) => v.item_variation_data?.track_inventory), left = tracked.reduce((n, v) => n + (x.stock.get(v.id) ?? 0), 0);
  return {
    externalId: String(o.id), name: plain(d.name).slice(0, 120), price: prices.length ? Math.min(...prices) : undefined, currency: vars[0]?.item_variation_data?.price_money?.currency,
    // Square calls these variations; for clothing they are usually sizes. The owner sees and can correct them before confirming.
    sizes: names.length > 1 ? names.join(', ').slice(0, 120) : undefined, sku: vars.length === 1 && vars[0].item_variation_data?.sku ? String(vars[0].item_variation_data.sku).slice(0, 60) : undefined,
    availability: tracked.length ? (left > 0 ? 'In stock' : 'Sold out') : undefined, url: typeof d.ecom_uri === 'string' ? d.ecom_uri : undefined,
    description: (plain(d.description_plaintext) || plain(d.description_html) || plain(d.description)).slice(0, 2000) || undefined,
    images: ((d.image_ids ?? []) as string[]).map((i) => x.urls.get(i)).filter((u): u is string => Boolean(u)).slice(0, 8),
  };
}
export const squareAdapter: StoreAdapter<SquareCreds> = {
  platform: 'square',
  async list(c, { search, cursor }) {
    const r = await square(c, '/catalog/search-catalog-items', { limit: 24, archived_state: 'ARCHIVED_STATE_NOT_ARCHIVED', product_types: ['REGULAR'], ...(search ? { text_filter: search } : {}), ...(cursor ? { cursor } : {}) });
    const items = (r.items ?? []) as any[], x = await squareExtras(c, items);
    return { products: items.map((o) => fromSquare(o, x)), next: typeof r.cursor === 'string' && r.cursor ? r.cursor : null };
  },
  async get(c, id) {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return null;
    const r = await square(c, '/catalog/batch-retrieve', { object_ids: [id] }).catch((e) => { if (e instanceof StoreError && !e.reconnect) return null; throw e; });
    const o = (r?.objects ?? []).find((y: any) => y.type === 'ITEM');
    return o ? fromSquare(o, await squareExtras(c, [o])) : null;
  },
};

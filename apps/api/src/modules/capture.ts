// Capturing a person's details from Instagram: asking for an email in the conversation, saving what they
// share, thanking them with the owner's own coupon message, and a product enquiry page to link to.
import { z } from 'zod';
import { audit, many, one, withWorkspace, type Db } from '../db.js';
import { config } from '../config.js';
import { HttpError } from '../lib/http.js';
import { isFashion } from '../vertical/index.js';
import { createPage, updatePage } from './pages.js';

export const captureInput = z.object({
  askEmail: z.boolean().default(false),
  askText: z.string().trim().max(160).default(''),
  link: z.enum(['shop', 'page']).default('shop'),
  coupon: z.object({ enabled: z.boolean().default(false), code: z.string().trim().max(40).default(''), text: z.string().trim().max(280).default('') }).default({}),
});
export type Capture = z.infer<typeof captureInput>;
export const DEFAULT_ASK = 'What is the best email to send the details to?';
export const DEFAULT_COUPON = 'Thank you! Here is your code for your first order: {code}';
export const DEFAULT_THANKS = 'Thank you! We have your details and will be in touch.';

export async function getCapture(db: Db, ws: string): Promise<Capture> {
  const w = await one(db, 'select capture from workspaces where id = $1', [ws]);
  return captureInput.parse(w?.capture ?? {});
}
export async function saveCapture(ws: string, userId: string, raw: unknown) {
  const b = captureInput.parse(raw);
  if (b.coupon.enabled && !b.coupon.code) throw new HttpError(422, 'Add the coupon code to send.');
  if (b.coupon.text && !b.coupon.text.includes('{code}')) throw new HttpError(422, 'Put {code} in the coupon message where the code should appear.');
  await withWorkspace(ws, async (db) => {
    await db.query('update workspaces set capture = $2 where id = $1', [ws, JSON.stringify(b)]);
    await audit(db, ws, { type: 'user', id: userId }, 'capture.saved', ws, { askEmail: b.askEmail, link: b.link, coupon: b.coupon.enabled });
  });
  const pages = b.link === 'page' ? await ensureProductPages(ws, userId) : 0;
  return { ...b, pagesMade: pages };
}
export const askLine = (c: Capture) => c.askText || DEFAULT_ASK;
/** The owner's coupon message with the code in place, or null when no coupon is set up. */
export const couponMessage = (c: Capture) => (c.coupon.enabled && c.coupon.code ? (c.coupon.text || DEFAULT_COUPON).replace(/\{code\}/g, c.coupon.code) : null);

/** An email address or phone number a person typed in a message. A long number alone is not taken for a phone. */
export function findContact(text: string): { email?: string; phone?: string } {
  const out: { email?: string; phone?: string } = {};
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i)?.[0];
  if (email && email.length <= 200) out.email = email.toLowerCase().replace(/[.,]+$/, '');
  const rest = email ? text.replace(email, ' ') : text;
  for (const m of rest.matchAll(/\+?\d[\d\s().-]{6,}\d/g)) {
    const digits = m[0].replace(/\D/g, '');
    // "My order number is…" is not a phone number.
    const said = /\b(phone|call me|text me|cell|mobile|my number|whats ?app|reach me)\b/i.test(rest) && !/\b(order|tracking|invoice|reference)\b/i.test(rest);
    if (digits.length >= 10 && digits.length <= 15 && (m[0].trim().startsWith('+') || said || (/[\s().-]/.test(m[0].trim()) && !/\b(order|tracking|invoice|reference)\b/i.test(rest)))) { out.phone = m[0].trim(); break; }
  }
  return out;
}

/** Saves what a person shared onto their record, filling blanks only, and notes it in their timeline. */
export async function saveShared(db: Db, ws: string, handle: string, shared: { email?: string; phone?: string }) {
  if (!handle || (!shared.email && !shared.phone)) return null;
  const c = await one(db, 'select id, email, phone, profile from contacts where lower(ig_handle) = lower($1) for update', [handle]);
  if (!c) return null;
  const took: string[] = [];
  if (shared.email && !c.email) took.push('email');
  if (shared.phone && !c.phone) took.push('phone');
  if (took.length) {
    await db.query('update contacts set email = coalesce(email, $2), phone = coalesce(phone, $3), updated_at = now() where id = $1', [c.id, shared.email ?? null, shared.phone ?? null]);
    await db.query(`insert into contact_events(workspace_id, contact_id, kind, detail) values ($1,$2,'shared',$3)`, [ws, c.id, JSON.stringify({ what: took })]);
    await db.query(`update leads set email = coalesce(email, $2), phone = coalesce(phone, $3), updated_at = now() where lower(handle) = lower($1) and email is null`, [handle, shared.email ?? null, shared.phone ?? null]).catch(() => {});
  }
  return { contactId: c.id as string, took, hadCoupon: Boolean(c.profile?.couponSentAt) };
}
export async function markCoupon(db: Db, handle: string) {
  await db.query(`update contacts set profile = profile || jsonb_build_object('couponSentAt', now()) where lower(ig_handle) = lower($1)`, [handle]);
}

// ---------- a page per product to send people to ----------
export const pageUrl = (slug: string) => `${config.publicBaseUrl}/p/${slug}`;
/** Each confirmed product's published enquiry page, by product. */
export async function enquiryLinks(db: Db): Promise<Map<string, string>> {
  return new Map((await many(db, `select listing_id, slug from pages where kind = 'listing' and published and listing_id is not null`)).map((r) => [r.listing_id as string, pageUrl(r.slug)]));
}
/** Makes and publishes an enquiry page for every confirmed product that has none. Returns how many were made. */
export async function ensureProductPages(ws: string, userId: string) {
  const missing = await withWorkspace(ws, (db) => many(db, `select l.id from listings l where l.status = 'verified' and not exists (select 1 from pages p where p.listing_id = l.id and p.kind = 'listing') order by l.updated_at desc limit 40`));
  let made = 0;
  for (const l of missing) {
    try {
      const p = await createPage(ws, userId, { kind: 'listing', listingId: l.id });
      await withWorkspace(ws, (db) => updatePage(db, ws, userId, p.id, { published: true }));
      made++;
    } catch { /* that product is left for the owner to make a page for */ }
  }
  return made;
}
/** The link a private message should carry for a product: its enquiry page when the owner chose that and one is published, else its shop page. */
export function productLink(c: Capture, pages: Map<string, string>, listingId: string | null, facts: Record<string, unknown> | null, sourceUrl: string | null): string | null {
  const page = c.link === 'page' && listingId ? pages.get(listingId) : undefined;
  return page ?? (facts?.productUrl as string | undefined) ?? (isFashion() && /^https:\/\//.test(sourceUrl ?? '') ? sourceUrl : null);
}

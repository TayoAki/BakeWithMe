// Buyer pages: a link-in-bio page, a page per listing, a buyer quiz and a guide. Each is public at /p/<slug> and
// collects a lead. Only confirmed listings and their rights-confirmed photos are ever shown publicly.
import { z } from 'zod';
import { appPool, audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { createLead } from './leads.js';

export const PAGE_KINDS = ['bio', 'listing', 'quiz', 'guide'] as const;
type Kind = (typeof PAGE_KINDS)[number];

const link = z.object({ label: z.string().trim().min(1).max(60), url: z.string().trim().url().max(300).refine((u) => /^https?:\/\//i.test(u), 'Links must start with http:// or https://') });
const question = z.object({ id: z.string().regex(/^[a-z0-9_]{1,30}$/), label: z.string().trim().min(1).max(120), options: z.array(z.string().trim().min(1).max(60)).min(2).max(6) });
const section = z.object({ heading: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(2500) });
export const contentSchema = z.object({
  headline: z.string().trim().max(120).default(''), intro: z.string().trim().max(600).default(''), cta: z.string().trim().max(40).default(''),
  links: z.array(link).max(8).default([]), showListings: z.boolean().default(true), optIn: z.boolean().default(false),
  questions: z.array(question).max(6).default([]), sections: z.array(section).max(8).default([]),
});
export type Content = z.infer<typeof contentSchema>;

const QUIZ: Content['questions'] = [
  { id: 'timeline', label: 'When are you hoping to move?', options: ['Within 3 months', '3 to 6 months', '6 to 12 months', 'Just looking'] },
  { id: 'budget', label: 'What price range are you considering?', options: ['Under $400k', '$400k to $700k', '$700k to $1M', 'Over $1M'] },
  { id: 'beds', label: 'How many bedrooms do you need?', options: ['1 to 2', '3', '4 or more'] },
  { id: 'financing', label: 'Where are you with financing?', options: ['Pre-approved', 'Talking to a lender', 'Paying cash', 'Not started'] },
];
const GUIDE: Content['sections'] = [
  { heading: 'Know your numbers first', body: 'Before you tour a single home, talk to a lender and get pre-approved. You will know your real budget, your monthly payment, and sellers will take your offer seriously.' },
  { heading: 'Decide what matters most', body: 'Write down three must-haves and three nice-to-haves. Location, layout and condition are hard to change later; paint and fixtures are not.' },
  { heading: 'Tour with a plan', body: 'Look past the staging. Check storage, natural light, noise, the age of the roof and systems, and how the commute feels at the time you would actually drive it.' },
  { heading: 'Make a strong offer', body: 'Price is one lever. Timing, contingencies and earnest money matter too. Your agent will show you recent comparable sales so the number is grounded in what homes really sold for.' },
  { heading: 'From contract to keys', body: 'Inspection, appraisal, final loan approval and the walk-through each have a deadline. Stay close to your agent and lender, and avoid large purchases or new credit until you close.' },
];

function defaults(kind: Kind, agent: string, listingTitle?: string): { title: string; content: Content } {
  const base = contentSchema.parse({});
  if (kind === 'bio') return { title: agent || 'My links', content: { ...base, headline: agent || 'Welcome', intro: 'Homes for sale, buyer resources and the fastest way to reach me.', cta: 'Get in touch' } };
  if (kind === 'listing') return { title: listingTitle ?? 'Listing', content: { ...base, headline: listingTitle ?? '', intro: '', cta: 'Request a showing' } };
  if (kind === 'quiz') return { title: 'Find your next home', content: { ...base, headline: 'Find your next home', intro: 'Answer four quick questions and I will send you homes that fit.', cta: 'See my matches', questions: QUIZ } };
  return { title: 'The home buyer\'s guide', content: { ...base, headline: 'The home buyer\'s guide', intro: 'Five steps from first search to closing day, without the jargon.', cta: 'Send me the guide', sections: GUIDE } };
}

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'page';
async function freeSlug(base: string) {
  let slug = slugify(base);
  if (slug.length < 3) slug = `${slug}-page`;
  for (let i = 0; i < 30; i++) {
    const candidate = i === 0 ? slug : `${slug}-${i + 1}`;
    if (!(await one(appPool, 'select slug_taken($1) as taken', [candidate]))?.taken) return candidate;
  }
  return `${slug}-${Date.now().toString(36)}`;
}

export async function listPages(db: Db) {
  return many(db, `select p.id, p.slug, p.kind, p.title, p.published, p.views, p.listing_id as "listingId", l.title as "listingTitle", l.status as "listingStatus", p.updated_at as "updatedAt",
      (select count(*)::int from leads ld where ld.page_id = p.id) as leads
    from pages p left join listings l on l.id = p.listing_id order by p.kind = 'bio' desc, p.created_at desc`);
}
export async function getPage(db: Db, pageId: string) {
  const p = await one(db, `select p.id, p.slug, p.kind, p.title, p.content, p.published, p.views, p.listing_id as "listingId", l.title as "listingTitle", l.status as "listingStatus" from pages p left join listings l on l.id = p.listing_id where p.id = $1`, [pageId]);
  if (!p) throw new HttpError(404, 'Page not found.');
  return { ...p, content: contentSchema.parse(p.content) };
}

export async function createPage(ws: string, userId: string, input: { kind: Kind; listingId?: string | null; topic?: string }) {
  const { agent, listing, existing } = await withWorkspace(ws, async (db) => ({
    agent: ((await one(db, 'select brand from workspaces limit 1'))?.brand?.displayName as string) ?? '',
    listing: input.listingId ? await one(db, 'select id, title, status from listings where id = $1', [input.listingId]) : null,
    existing: input.kind === 'bio' ? await one(db, `select id from pages where kind = 'bio'`) : input.kind === 'listing' && input.listingId ? await one(db, `select id from pages where kind = 'listing' and listing_id = $1`, [input.listingId]) : null,
  }));
  if (existing) return { id: existing.id as string, created: false };
  if (input.kind === 'listing' && !listing) throw new HttpError(422, 'Choose the listing this page is for.');
  const d = defaults(input.kind, agent, listing?.title);
  if (input.kind === 'guide' && input.topic?.trim()) {
    const g = await writeGuide(ws, input.topic.trim().slice(0, 120), agent);
    if (g) { d.title = g.title; d.content = { ...d.content, headline: g.title, intro: g.intro, sections: g.sections }; }
    else d.title = d.content.headline = input.topic.trim().slice(0, 120);
  }
  const slug = await freeSlug(input.kind === 'bio' ? agent || 'agent' : input.kind === 'listing' ? listing!.title : d.title);
  return withWorkspace(ws, async (db) => {
    const p = await one(db, `insert into pages(workspace_id, slug, kind, listing_id, title, content, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [ws, slug, input.kind, input.kind === 'listing' ? listing!.id : null, d.title, JSON.stringify(d.content), userId]);
    await audit(db, ws, { type: 'user', id: userId }, 'page.created', p.id, { kind: input.kind });
    return { id: p.id as string, created: true };
  });
}

async function writeGuide(ws: string, topic: string, agent: string) {
  const r = await completeJson({
    tier: 'escalation',
    system: `You write a short, practical guide a real estate agent gives to home buyers or sellers. Plain language, no hype, generally true advice only.
Do not state current mortgage rates, prices, taxes or legal requirements as facts; tell the reader to confirm specifics with their lender, attorney or agent.
Never describe neighbourhoods or buyers in terms of race, religion, national origin, family status, disability, sex or age, and never rate schools or safety.
Write 4 to 5 sections of 50 to 90 words each.`,
    task: 'Reply with {"title":"...","intro":"one sentence","sections":[{"heading":"...","body":"..."}]}.',
    data: { topic, agentName: agent },
    schema: z.object({ title: z.string().min(3).max(120), intro: z.string().max(400), sections: z.array(section).min(3).max(6) }), maxTokens: 1800,
  });
  if (!r) return null;
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'guide_draft', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  return r.data;
}

export async function updatePage(db: Db, ws: string, userId: string, pageId: string, input: { title?: string; slug?: string; content?: unknown; published?: boolean }) {
  const cur = await one(db, 'select p.*, l.status as listing_status from pages p left join listings l on l.id = p.listing_id where p.id = $1 for update of p', [pageId]);
  if (!cur) throw new HttpError(404, 'Page not found.');
  let slug = cur.slug as string;
  if (input.slug !== undefined && input.slug !== cur.slug) {
    slug = input.slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(slug)) throw new HttpError(422, 'Use 3 to 60 lowercase letters, numbers and dashes for the link.');
    if ((await one(db, 'select slug_taken($1) as taken', [slug]))?.taken) throw new HttpError(409, 'That link is already taken. Try another.');
  }
  const published = input.published ?? cur.published;
  if (published && cur.kind === 'listing' && cur.listing_status !== 'verified') throw new HttpError(422, 'Confirm the listing facts before publishing its page.');
  const content = input.content !== undefined ? contentSchema.parse(input.content) : cur.content;
  await db.query('update pages set title = $2, slug = $3, content = $4, published = $5, updated_at = now() where id = $1', [pageId, input.title?.trim().slice(0, 120) || cur.title, slug, JSON.stringify(content), published]);
  if (published !== cur.published) await audit(db, ws, { type: 'user', id: userId }, published ? 'page.published' : 'page.unpublished', pageId);
  await emit(db, ws, 'page.updated', { pageId });
  return getPage(db, pageId);
}
export async function deletePage(db: Db, ws: string, userId: string, pageId: string) {
  const r = await db.query('delete from pages where id = $1', [pageId]);
  if (!r.rowCount) throw new HttpError(404, 'Page not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'page.deleted', pageId);
}

// ---------- public side ----------
interface PublicListing { id: string; title: string; facts: Record<string, any>; photos: string[]; pageSlug: string | null }
async function publicListings(db: Db, where = 'true', params: unknown[] = []): Promise<PublicListing[]> {
  const rows = await many(db, `select l.id, l.title, r.facts, (select pg.slug from pages pg where pg.listing_id = l.id and pg.kind = 'listing' and pg.published limit 1) as page_slug,
      array(select a.id::text from assets a where a.listing_id = l.id and a.kind = 'photo' and a.rights = 'agent_confirmed' order by a.position limit 8) as photos
    from listings l join listing_revisions r on r.id = l.current_revision_id where l.status = 'verified' and ${where} order by l.updated_at desc limit 12`, params);
  return rows.map((l) => ({ id: l.id, title: l.title, facts: l.facts, photos: l.photos, pageSlug: l.page_slug }));
}

export async function loadPublicPage(slug: string, countView: boolean) {
  if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(slug)) return null;
  const ws = (await one(appPool, 'select page_workspace($1) as ws', [slug]))?.ws as string | undefined;
  if (!ws) return null;
  return withWorkspace(ws, async (db) => {
    const p = await one(db, 'select * from pages where slug = $1 and published', [slug]);
    return p ? assemble(db, ws, p, countView) : null;
  });
}
/** The page as its owner sees it in the editor, published or not. */
export async function loadPreviewPage(db: Db, ws: string, pageId: string) {
  const p = await one(db, 'select * from pages where id = $1', [pageId]);
  if (!p) throw new HttpError(404, 'Page not found.');
  return assemble(db, ws, p, false);
}
async function assemble(db: Db, ws: string, p: any, countView: boolean) {
  {
    const slug = p.slug as string;
    const w = await one(db, 'select brand from workspaces limit 1');
    const listing = p.listing_id ? (await publicListings(db, 'l.id = $1', [p.listing_id]))[0] ?? null : null;
    if (p.kind === 'listing' && !listing) return null;
    const content = contentSchema.parse(p.content);
    const listings = p.kind === 'bio' && content.showListings ? await publicListings(db) : [];
    const others = p.kind === 'bio' ? await many(db, `select slug, title, kind from pages where published and kind in ('quiz','guide') order by created_at`) : [];
    if (countView) await db.query('update pages set views = views + 1 where id = $1', [p.id]);
    return { ws, page: { id: p.id as string, slug, kind: p.kind as Kind, title: p.title as string, listingId: p.listing_id as string | null }, content, brand: (w?.brand ?? {}) as { displayName?: string; color?: string; tagline?: string }, listing, listings, others };
  }
}

/** Stores a lead from a public page. Returns what the visitor sees next: quiz matches or the rest of the guide. */
export async function submitPublicLead(slug: string, body: any) {
  const data = await loadPublicPage(slug, false);
  if (!data) throw new HttpError(404, 'This page is no longer available.');
  if (body?.website) return { ok: true }; // filled only by bots
  if (body?.consent !== true) throw new HttpError(422, 'Please tick the box so the agent may contact you.');
  const answers: Record<string, string> = {};
  for (const q of data.content.questions) { const a = body?.answers?.[q.id]; if (typeof a === 'string' && q.options.includes(a)) answers[q.id] = a; }
  if (data.content.optIn) answers.marketing = body?.optIn === true ? 'Yes' : 'No';
  const source = data.page.kind === 'quiz' ? 'quiz' : data.page.kind === 'guide' ? 'guide' : 'page';
  await withWorkspace(data.ws, (db) => createLead(db, data.ws, { name: body?.name ?? '', email: body?.email ?? '', phone: body?.phone ?? '', message: body?.message ?? '' },
    { source, pageId: data.page.id, listingId: data.page.listingId, answers, consent: true }));
  if (data.page.kind === 'guide') return { ok: true, sections: data.content.sections };
  if (data.page.kind === 'quiz') {
    const all = await withWorkspace(data.ws, (db) => publicListings(db));
    const range: Record<string, [number, number]> = { 'Under $400k': [0, 4e5], '$400k to $700k': [4e5, 7e5], '$700k to $1M': [7e5, 1e6], 'Over $1M': [1e6, Infinity] };
    const minBeds: Record<string, number> = { '1 to 2': 1, '3': 3, '4 or more': 4 };
    const [lo, hi] = range[answers.budget] ?? [0, Infinity];
    const matches = all.filter((l) => (!l.facts.price || (l.facts.price >= lo * 0.9 && l.facts.price <= hi * 1.1)) && (!l.facts.beds || l.facts.beds >= (minBeds[answers.beds] ?? 0)));
    return { ok: true, matches: (matches.length ? matches : all).slice(0, 4).map((l) => ({ title: l.title, summary: summary(l.facts), url: l.pageSlug ? `/p/${l.pageSlug}` : null, photo: l.photos[0] ? `/p/${slug}/photo/${l.photos[0]}` : null })) };
  }
  return { ok: true };
}

/** A photo on a public page: only rights-confirmed photos of confirmed listings in the page's own workspace. */
export async function publicPhotoKey(slug: string, assetId: string) {
  if (!/^[0-9a-f-]{36}$/.test(assetId)) return null;
  const ws = (await one(appPool, 'select page_workspace($1) as ws', [slug]))?.ws as string | undefined;
  if (!ws) return null;
  return withWorkspace(ws, async (db) => (await one(db, `select a.object_key, a.mime from assets a join listings l on l.id = a.listing_id
    where a.id = $1 and a.kind = 'photo' and a.rights = 'agent_confirmed' and l.status = 'verified'`, [assetId])) ?? null);
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const price = (n: unknown) => (typeof n === 'number' ? `$${n.toLocaleString('en-US')}` : '');
const summary = (f: Record<string, any>) => [price(f.price), f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${Number(f.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');

export function renderPublicPage(d: NonNullable<Awaited<ReturnType<typeof loadPublicPage>>>, origin: string, opts: { preview?: boolean; photo?: (assetId: string) => string } = {}): string {
  const { page, content: c, brand, listing } = d;
  const color = /^#[0-9a-fA-F]{6}$/.test(brand.color ?? '') ? brand.color! : '#1f3a34';
  const agent = brand.displayName ?? '';
  const photo = opts.photo ?? ((id: string) => `/p/${page.slug}/photo/${id}`);
  const card = (l: PublicListing) => {
    const inner = `${l.photos[0] ? `<img src="${photo(l.photos[0])}" alt="" loading="lazy">` : ''}<span><strong>${esc(l.title)}</strong><small>${esc(summary(l.facts))}</small></span>`;
    return l.pageSlug ? `<a class="card" href="/p/${esc(l.pageSlug)}">${inner}</a>` : `<div class="card">${inner}</div>`;
  };
  const form = (label: string, withMessage: boolean) => `
    <form id="lead" novalidate>
      <h2>${esc(label)}</h2>
      <label>Name<input name="name" autocomplete="name" maxlength="100" required></label>
      <label>Email<input name="email" type="email" autocomplete="email" maxlength="200"></label>
      <label>Phone <span class="opt">optional</span><input name="phone" type="tel" autocomplete="tel" maxlength="40"></label>
      ${withMessage ? '<label>Message <span class="opt">optional</span><textarea name="message" rows="3" maxlength="1500"></textarea></label>' : ''}
      <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
      <label class="consent"><input type="checkbox" name="consent" required> <span>${esc(agent || 'The agent')} may contact me about my request.</span></label>
      ${c.optIn ? '<label class="consent"><input type="checkbox" name="optIn"> <span>Send me homebuying tips, too.</span></label>' : ''}
      <p id="err" role="alert"></p>
      <button type="submit">${esc(c.cta || 'Send')}</button>
    </form>`;

  let main = '';
  if (page.kind === 'bio') {
    main = `<header class="bio"><div class="avatar">${esc((agent || page.title).slice(0, 1).toUpperCase())}</div><h1>${esc(c.headline || agent || page.title)}</h1>${brand.tagline ? `<p class="tag">${esc(brand.tagline)}</p>` : ''}${c.intro ? `<p>${esc(c.intro)}</p>` : ''}</header>
      <nav class="links">${d.others.map((o) => `<a class="btn" href="/p/${esc(o.slug)}">${esc(o.title)}</a>`).join('')}${c.links.map((l) => `<a class="btn ghost" href="${esc(l.url)}" rel="noopener nofollow" target="_blank">${esc(l.label)}</a>`).join('')}</nav>
      ${d.listings.length ? `<section><h2>Homes for sale</h2><div class="cards">${d.listings.map(card).join('')}</div></section>` : ''}
      ${form(c.cta || 'Get in touch', true)}`;
  } else if (page.kind === 'listing' && listing) {
    const f = listing.facts;
    main = `${listing.photos.length ? `<div class="gallery">${listing.photos.map((id, i) => `<img src="${photo(id)}" alt="${esc(`${listing.title}, photo ${i + 1}`)}" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>` : ''}
      <header><p class="tag">${esc([f.city, f.state].filter(Boolean).join(', '))}</p><h1>${esc(c.headline || listing.title)}</h1><p class="facts">${esc(summary(f))}</p></header>
      ${c.intro || f.description ? `<p class="body">${esc(c.intro || f.description)}</p>` : ''}
      <dl>${[['Type', f.propertyType], ['Status', f.listingStatus], ['MLS', f.mlsNumber], ['Listed by', f.listedBy]].filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${form(c.cta || 'Request a showing', true)}`;
  } else if (page.kind === 'quiz') {
    main = `<header><h1>${esc(c.headline || page.title)}</h1>${c.intro ? `<p>${esc(c.intro)}</p>` : ''}</header>
      <div id="quiz">${c.questions.map((q) => `<fieldset><legend>${esc(q.label)}</legend>${q.options.map((o) => `<label class="choice"><input type="radio" name="q_${esc(q.id)}" value="${esc(o)}"> <span>${esc(o)}</span></label>`).join('')}</fieldset>`).join('')}</div>
      ${form('Where should I send your matches?', false)}<div id="after"></div>`;
  } else {
    const [first, ...rest] = c.sections;
    main = `<header><h1>${esc(c.headline || page.title)}</h1>${c.intro ? `<p>${esc(c.intro)}</p>` : ''}</header>
      ${first ? `<article><h2>${esc(first.heading)}</h2><p>${esc(first.body)}</p></article>` : ''}
      ${rest.length ? `<p class="more">${rest.length} more ${rest.length === 1 ? 'section' : 'sections'}: ${esc(rest.map((s) => s.heading).join(' · '))}</p>` : ''}
      ${form('Read the full guide', false)}<div id="after"></div>`;
  }

  const desc = c.intro || (listing ? summary(listing.facts) : brand.tagline ?? '');
  const og = listing?.photos[0] ? `<meta property="og:image" content="${esc(origin)}${photo(listing.photos[0])}">` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}${agent && agent !== page.title ? ` · ${esc(agent)}` : ''}</title><meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(page.title)}">${og}
<style>
:root{--c:${color};--ink:#1b1b1a;--muted:#66645f;--line:#e7e3da;--bg:#faf8f3}
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:640px;margin:0 auto;padding:28px 20px 56px;display:grid;gap:26px}
h1{font:600 32px/1.15 Georgia,"Times New Roman",serif;margin:0 0 8px;text-wrap:balance}h2{font-size:19px;margin:0 0 12px}p{margin:0}
.tag{color:var(--c);font-weight:600;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px}.facts{font-size:18px;font-weight:600}.body{white-space:pre-line}
.bio{text-align:center;display:grid;gap:6px;justify-items:center}.avatar{width:72px;height:72px;border-radius:50%;background:var(--c);color:#fff;display:grid;place-items:center;font:600 30px Georgia,serif;margin-bottom:8px}
.links{display:grid;gap:10px}.btn,button{display:block;text-align:center;padding:14px 18px;border-radius:12px;background:var(--c);color:#fff;font:inherit;font-weight:600;line-height:1.2;text-decoration:none;border:0;cursor:pointer;width:100%}
.btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--line)}button:disabled{opacity:.6}
.cards{display:grid;gap:12px}.card{display:grid;grid-template-columns:96px 1fr;gap:14px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px;color:inherit;text-decoration:none}
.card img{width:96px;height:96px;object-fit:cover;border-radius:10px}.card span{display:grid;gap:2px}.card small{color:var(--muted);font-size:14px}
.gallery{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;margin:0 -20px;padding:0 20px}.gallery img{height:320px;max-width:86vw;border-radius:14px;scroll-snap-align:center;object-fit:cover}
dl{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:0}dt{color:var(--muted);font-size:13px}dd{margin:0;font-weight:600}
form,article,fieldset{background:#fff;border:1px solid var(--line);border-radius:16px;padding:20px;display:grid;gap:12px;margin:0}
#quiz{display:grid;gap:14px}legend{font-weight:600;padding:0 6px}.choice{display:flex;gap:10px;align-items:center;padding:6px 0;font-weight:400}
label{display:block;font-weight:600;font-size:14px}label>input:not([type=checkbox]):not([type=radio]),label>textarea{display:block;margin-top:6px}.opt{font-weight:400;color:var(--muted)}
input:not([type=checkbox]):not([type=radio]),textarea{font:inherit;padding:12px;border:1px solid #cfcabd;border-radius:10px;width:100%;background:#fff}
input:focus-visible,textarea:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid color-mix(in srgb,var(--c) 45%,transparent);outline-offset:2px}
.consent{display:flex;gap:10px;align-items:flex-start;font-weight:400}.consent input,.choice input{width:20px;height:20px;margin-top:2px;accent-color:var(--c)}
.hp{position:absolute;left:-9999px;height:0;overflow:hidden}#err{color:#a3261b;font-weight:600;font-size:14px}#err:empty{display:none}
.more{color:var(--muted);font-size:14px}.done{text-align:center}footer{text-align:center;color:var(--muted);font-size:13px}
</style></head><body><main>${main}<footer>${esc(agent)}${agent ? ' · ' : ''}Equal Housing Opportunity</footer></main>
<script>
(function(){var f=document.getElementById('lead');if(!f)return;var err=document.getElementById('err');
if(${opts.preview ? 'true' : 'false'}){f.addEventListener('submit',function(ev){ev.preventDefault();err.textContent='This is a preview. Publish the page to collect leads.'});return}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x)e.textContent=x;return e}
f.addEventListener('submit',function(ev){ev.preventDefault();err.textContent='';
var d=new FormData(f),answers={};document.querySelectorAll('#quiz input:checked').forEach(function(i){answers[i.name.slice(2)]=i.value});
if(!String(d.get('name')||'').trim()){err.textContent='Please add your name.';f.name.focus();return}
if(!String(d.get('email')||'').trim()&&!String(d.get('phone')||'').trim()){err.textContent='Add an email address or a phone number.';f.email.focus();return}
if(!f.consent.checked){err.textContent='Please tick the box so we may contact you.';f.consent.focus();return}
var b=f.querySelector('button'),label=b.textContent;b.disabled=true;b.textContent='Sending…';
fetch(location.pathname.replace(/\\/$/,'')+'/lead',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:d.get('name'),email:d.get('email'),phone:d.get('phone'),message:d.get('message')||'',website:d.get('website'),consent:true,optIn:!!(f.optIn&&f.optIn.checked),answers:answers})})
.then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Something went wrong. Please try again.');return j})})
.then(function(j){var done=el('div','done');done.setAttribute('role','status');done.appendChild(el('h2','','Thank you!'));done.appendChild(el('p','','Your request was sent. You will hear back soon.'));f.replaceWith(done);
var after=document.getElementById('after');if(!after)return;
(j.sections||[]).slice(1).forEach(function(s){var a=el('article');a.appendChild(el('h2','',s.heading));a.appendChild(el('p','',s.body));after.appendChild(a)});
if(j.matches&&j.matches.length){after.appendChild(el('h2','','Homes that may fit'));var cs=el('div','cards');j.matches.forEach(function(m){var c=el(m.url?'a':'div','card');if(m.url)c.href=m.url;if(m.photo){var i=el('img');i.src=m.photo;i.alt='';c.appendChild(i)}var s=el('span');s.appendChild(el('strong','',m.title));s.appendChild(el('small','',m.summary));c.appendChild(s);cs.appendChild(c)});after.appendChild(cs)}
after.style.display='grid';after.style.gap='14px'})
.catch(function(e){err.textContent=e.message;b.disabled=false;b.textContent=label})})})();
</script></body></html>`;
}

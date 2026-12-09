import { isFashion } from '../vertical/index.js';
import { couponMessage, getCapture, markCoupon, saveShared } from './capture.js';
import { randomBytes } from 'node:crypto';
// Buyer pages: a link-in-bio page, a page per listing, a buyer quiz and a guide. Each is public at /p/<slug> and
// collects a lead. Only confirmed listings and their rights-confirmed photos are ever shown publicly.
import { z } from 'zod';
import { appPool, audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { storage } from '../lib/storage.js';
import { recordUsage } from '../lib/usage.js';
import { createLead } from './leads.js';
import { guideSchema, guideToken, liveState, pagesFromSections, renderGuidePublic } from './guides.js';

export const PAGE_KINDS = ['bio', 'listing', 'quiz', 'guide'] as const;
type Kind = (typeof PAGE_KINDS)[number];

const link = z.object({ label: z.string().trim().min(1).max(60), url: z.string().trim().url().max(300).refine((u) => /^https?:\/\//i.test(u), 'Links must start with http:// or https://') });
// An answer can filter the homes shown at the end (price range, minimum bedrooms) and can skip ahead to a later step.
const option = z.preprocess((o) => (typeof o === 'string' ? { label: o } : o), z.object({
  label: z.string().trim().min(1).max(60), goto: z.string().max(30).optional(), outcome: z.string().regex(/^[a-z0-9_]{1,30}$/).optional(),
  priceMin: z.number().min(0).max(1e9).optional(), priceMax: z.number().min(0).max(1e9).optional(), bedsMin: z.number().min(0).max(20).optional(),
}));
const question = z.object({
  id: z.string().regex(/^[a-z0-9_]{1,30}$/), label: z.string().trim().min(1).max(120), title: z.string().trim().max(40).default(''),
  type: z.enum(['single', 'multi']).default('single'), required: z.boolean().default(true), options: z.array(option).min(2).max(8),
});
const capture = z.object({ placement: z.enum(['before', 'after']).default('before'), email: z.boolean().default(true), phone: z.boolean().default(false), instagram: z.boolean().default(true) })
  .refine((c) => c.email || c.phone || c.instagram, 'Ask for at least one way to reach the visitor.');
const assetId = z.string().uuid().nullish();
const result = z.object({ imageAssetId: assetId, headline: z.string().trim().max(120).default('Homes that may fit'), body: z.string().trim().max(600).default(''), showListings: z.boolean().default(true), ctaLabel: z.string().trim().max(40).default(''), ctaUrl: z.string().trim().max(300).default('').refine((u) => !u || /^https?:\/\//i.test(u), 'Links must start with http:// or https://') });
/** One of several results a quiz can end on. Answers point at a result; the one with the most answers is shown. */
const outcome = result.extend({ id: z.string().regex(/^[a-z0-9_]{1,30}$/), name: z.string().trim().min(1).max(60) });
export const PLAN_LIMITS: Record<string, { label: string; quizzes: number; guides: number }> = { starter: { label: 'Starter', quizzes: 1, guides: 1 }, growth: { label: 'Growth', quizzes: 5, guides: 5 }, pro: { label: 'Pro', quizzes: 25, guides: 25 } };
const section = z.object({ heading: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(2500) });
export const contentSchema = z.object({
  headline: z.string().trim().max(120).default(''), intro: z.string().trim().max(600).default(''), cta: z.string().trim().max(40).default(''),
  links: z.array(link).max(8).default([]), showListings: z.boolean().default(true), optIn: z.boolean().default(false),
  questions: z.array(question).max(12).default([]), sections: z.array(section).max(8).default([]),
  capture: capture.default({}), result: result.default({}), guide: z.lazy(() => guideSchema).default({}),
  // The photo at the top of a quiz: the newest confirmed listing's cover, the agent's own upload, or none.
  cover: z.enum(['auto', 'none', 'custom']).default('auto'), coverAssetId: assetId, outcomes: z.array(outcome).max(6).default([]),
}).superRefine((c, ctx) => {
  const outs = c.outcomes.map((o) => o.id);
  if (new Set(outs).size !== outs.length) ctx.addIssue({ code: 'custom', message: 'Two results share the same id.' });
  c.questions.forEach((q) => q.options.forEach((o) => { if (o.outcome && !outs.includes(o.outcome)) ctx.addIssue({ code: 'custom', message: `"${o.label}" points at a result that no longer exists.` }); }));
  const ids = c.questions.map((q) => q.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Two questions share the same id.' });
  // An answer may only skip forward, so a visitor can never loop.
  c.questions.forEach((q, n) => q.options.forEach((o) => { if (o.goto && o.goto !== 'end' && !(ids.indexOf(o.goto) > n)) ctx.addIssue({ code: 'custom', message: `"${o.label}" skips to a step that is not later in the quiz.` }); }));
});
export type Content = z.infer<typeof contentSchema>;

const QUIZ: Content['questions'] = [
  { id: 'budget', title: 'Budget', label: 'What price range are you considering?', type: 'single', required: true, options: [{ label: 'Under $400k', priceMax: 400000 }, { label: '$400k to $700k', priceMin: 400000, priceMax: 700000 }, { label: '$700k to $1M', priceMin: 700000, priceMax: 1000000 }, { label: 'Over $1M', priceMin: 1000000 }] },
  { id: 'timeline', title: 'Moving timeline', label: 'When are you planning to move?', type: 'single', required: true, options: [{ label: 'Within 3 months' }, { label: '3–6 months' }, { label: '6–12 months' }, { label: 'Just exploring' }] },
  { id: 'area', title: 'Preferred area', label: 'Which areas are you considering?', type: 'multi', required: false, options: [{ label: 'In the city' }, { label: 'Close-in suburbs' }, { label: 'Further out' }, { label: 'Not sure yet' }] },
  { id: 'beds', title: 'Must-haves', label: 'How many bedrooms do you need?', type: 'single', required: true, options: [{ label: '1 to 2', bedsMin: 1 }, { label: '3', bedsMin: 3 }, { label: '4 or more', bedsMin: 4 }] },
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
  if (kind === 'listing') return { title: listingTitle ?? 'Listing', content: { ...base, headline: listingTitle ?? '', intro: '', cta: isFashion() ? 'Ask about this piece' : 'Request a showing' } };
  if (kind === 'quiz') return { title: 'Find your next home', content: { ...base, headline: 'Find your next home', intro: 'Answer four quick questions and I will send you homes that fit.', cta: 'Start', questions: QUIZ } };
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

export async function quizUsage(db: Db) {
  const w = await one(db, 'select plan from workspaces limit 1');
  const used = ((await one(db, `select count(*)::int as n from pages where kind = 'quiz'`))?.n as number) ?? 0;
  const p = PLAN_LIMITS[w?.plan] ?? PLAN_LIMITS.starter;
  const guides = ((await one(db, `select count(*)::int as n from pages where kind = 'guide'`))?.n as number) ?? 0;
  return { plan: (w?.plan as string) ?? 'starter', planLabel: p.label, limit: p.quizzes, used, guides: { limit: p.guides, used: guides } };
}
export async function listPages(db: Db) {
  return many(db, `select p.id, p.slug, p.kind, p.title, p.published, p.views, p.listing_id as "listingId", l.title as "listingTitle", l.status as "listingStatus", p.updated_at as "updatedAt",
      (select count(*)::int from leads ld where ld.page_id = p.id) as leads
    from pages p left join listings l on l.id = p.listing_id order by p.kind = 'bio' desc, p.created_at desc`);
}
export async function getPage(db: Db, pageId: string) {
  const p = await one(db, `select p.id, p.slug, p.kind, p.title, p.content, p.published, p.views, p.listing_id as "listingId", l.title as "listingTitle", l.status as "listingStatus" from pages p left join listings l on l.id = p.listing_id where p.id = $1`, [pageId]);
  if (!p) throw new HttpError(404, 'Page not found.');
  if (p.kind === 'guide' && !p.content?.guide?.pages?.length) p.content = { ...p.content, guide: { ...(p.content?.guide ?? {}), pages: pagesFromSections(p.title, p.content?.intro ?? '', p.content?.sections ?? []) } };
  const w = await one(db, 'select brand from workspaces limit 1');
  const cover = await one(db, `select a.object_key from assets a join listings l on l.id = a.listing_id where a.kind = 'photo' and a.rights = 'agent_confirmed' and l.status = 'verified' order by l.updated_at desc, a.position limit 1`);
  const conn = await one(db, `select handle from connections where state = 'active' order by created_at limit 1`);
  const content0 = contentSchema.parse(p.content);
  const docs = p.kind === 'guide' ? await many(db, `select id, name, size from documents where subject_type = 'guide' and subject_id = $1 order by created_at`, [pageId]) : [];
  return { ...p, content: content0, docs, live: p.kind === 'guide' ? liveState(content0.guide, p.title) : null, cover: cover ? await storage.signedUrl(cover.object_key, 3600) : null, agent: (w?.brand?.displayName as string) ?? '', tagline: (w?.brand?.tagline as string) ?? '', handle: (conn?.handle as string) ?? null };
}

export async function createPage(ws: string, userId: string, input: { kind: Kind; listingId?: string | null; topic?: string }) {
  const { agent, listing, existing } = await withWorkspace(ws, async (db) => ({
    agent: ((await one(db, 'select brand from workspaces limit 1'))?.brand?.displayName as string) ?? '',
    listing: input.listingId ? await one(db, 'select id, title, status from listings where id = $1', [input.listingId]) : null,
    existing: input.kind === 'bio' ? await one(db, `select id from pages where kind = 'bio'`) : input.kind === 'listing' && input.listingId ? await one(db, `select id from pages where kind = 'listing' and listing_id = $1`, [input.listingId]) : null,
  }));
  if (existing) return { id: existing.id as string, created: false };
  if (input.kind === 'guide') {
    const u = await withWorkspace(ws, (db) => quizUsage(db));
    if (u.guides.used >= u.guides.limit) throw new HttpError(402, `Your ${u.planLabel} plan includes ${u.guides.limit} ${u.guides.limit === 1 ? 'guide' : 'guides'}. Delete one, or move to a larger plan in Settings.`);
  }
  if (input.kind === 'quiz') {
    const u = await withWorkspace(ws, (db) => quizUsage(db));
    if (u.used >= u.limit) throw new HttpError(402, `Your ${u.planLabel} plan includes ${u.limit} ${u.limit === 1 ? 'quiz' : 'quizzes'}. Delete one, or move to a larger plan in Settings.`);
  }
  if (input.kind === 'listing' && !listing) throw new HttpError(422, 'Choose the listing this page is for.');
  const d = defaults(input.kind, agent, listing?.title);
  if (input.kind === 'quiz' && input.topic?.trim()) d.title = d.content.headline = input.topic.trim().slice(0, 120);
  if (input.kind === 'guide' && input.topic?.trim()) {
    const g = await writeGuide(ws, input.topic.trim().slice(0, 120), agent);
    if (g) { d.title = g.title; d.content = { ...d.content, headline: g.title, intro: g.intro, sections: g.sections }; }
    else d.title = d.content.headline = input.topic.trim().slice(0, 120);
  }
  if (input.kind === 'guide') d.content = { ...d.content, guide: guideSchema.parse({ pages: pagesFromSections(d.title, d.content.intro, d.content.sections) }) };
  const slug = await freeSlug(input.kind === 'bio' ? agent || 'agent' : input.kind === 'listing' ? listing!.title : d.title);
  const insert = (address: string) => withWorkspace(ws, async (db) => {
    const p = await one(db, `insert into pages(workspace_id, slug, kind, listing_id, title, content, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [ws, address, input.kind, input.kind === 'listing' ? listing!.id : null, d.title, JSON.stringify(d.content), userId]);
    await audit(db, ws, { type: 'user', id: userId }, 'page.created', p.id, { kind: input.kind });
    return { id: p.id as string, created: true };
  });
  for (let attempt = 0; ; attempt++) {
    try { return await insert(attempt === 0 ? slug : `${slug.slice(0, 40)}-${randomBytes(3).toString('hex')}`); }
    catch (e: any) { if (e?.code !== '23505' || attempt >= 4) throw e; }
  }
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
  // The published snapshot of a guide is written only by publishing, never by an edit.
  if (cur.kind === 'guide' && input.content !== undefined) { if (cur.content?.guide?.live) content.guide.live = cur.content.guide.live; else delete content.guide.live; }
  if (published && !cur.published && cur.kind === 'guide' && !cur.content?.guide?.live) throw new HttpError(422, 'Use Publish guide so its pages are drawn first.');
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
    if (p.kind === 'guide' && !p.content?.guide?.pages?.length) p.content = { ...p.content, guide: { ...(p.content?.guide ?? {}), pages: pagesFromSections(p.title, p.content?.intro ?? '', p.content?.sections ?? []) } };
    const content = contentSchema.parse(p.content);
    const listings = (p.kind === 'bio' && content.showListings) || p.kind === 'quiz' ? await publicListings(db) : [];
    const others = p.kind === 'bio' ? await many(db, `select slug, title, kind from pages where published and kind in ('quiz','guide') order by created_at`) : [];
    if (countView) await db.query('update pages set views = views + 1 where id = $1', [p.id]);
    return { ws, page: { id: p.id as string, slug, kind: p.kind as Kind, title: p.title as string, listingId: p.listing_id as string | null }, content, brand: (w?.brand ?? {}) as { displayName?: string; color?: string; tagline?: string }, listing, listings, others };
  }
}

/** Reads a visitor's answers against the quiz's own questions; anything else is dropped. Keys are the step names. */
function readAnswers(content: Content, raw: any) {
  const answers: Record<string, string> = {}, picked: Content['questions'][number]['options'] = [];
  for (const q of content.questions) {
    const a = raw?.[q.id];
    const labels = (Array.isArray(a) ? a : [a]).filter((x): x is string => typeof x === 'string');
    const chosen = q.options.filter((o) => labels.includes(o.label)).slice(0, q.type === 'multi' ? 8 : 1);
    if (!chosen.length) continue;
    answers[q.title || q.label] = chosen.map((o) => o.label).join(', ');
    picked.push(...chosen);
  }
  return { answers, picked };
}
/** The result these answers land on: the one most answers point at (earliest listed wins a tie), else the default. */
export function pickOutcome(content: Content, picked: { outcome?: string }[]) {
  const votes = new Map<string, number>();
  for (const o of picked) if (o.outcome) votes.set(o.outcome, (votes.get(o.outcome) ?? 0) + 1);
  let best: Content['outcomes'][number] | null = null, top = 0;
  for (const o of content.outcomes) { const n = votes.get(o.id) ?? 0; if (n > top) { best = o; top = n; } }
  return best;
}
/** Homes that fit the answers. With no fit, the newest homes are shown rather than an empty page. */
async function quizMatches(ws: string, slug: string, picked: Content['questions'][number]['options']) {
  const all = await withWorkspace(ws, (db) => publicListings(db));
  const lo = Math.min(...picked.filter((o) => o.priceMin !== undefined || o.priceMax !== undefined).map((o) => o.priceMin ?? 0), Infinity);
  const hi = Math.max(...picked.filter((o) => o.priceMin !== undefined || o.priceMax !== undefined).map((o) => o.priceMax ?? Infinity), -Infinity);
  const beds = Math.max(0, ...picked.map((o) => o.bedsMin ?? 0));
  const priced = Number.isFinite(lo) || hi > -Infinity;
  const fit = all.filter((l) => (!priced || !l.facts.price || (l.facts.price >= (Number.isFinite(lo) ? lo : 0) * 0.9 && l.facts.price <= hi * 1.1)) && (!l.facts.beds || l.facts.beds >= beds));
  return (fit.length ? fit : all).slice(0, 4).map((l) => ({ title: l.title, summary: summary(l.facts), url: l.pageSlug ? `/p/${l.pageSlug}` : null, photo: l.photos[0] ? `/p/${slug}/photo/${l.photos[0]}` : null }));
}

/** Results for a quiz that shows them before asking for contact details. */
export async function publicQuizMatches(slug: string, body: any) {
  const data = await loadPublicPage(slug, false);
  if (!data || data.page.kind !== 'quiz') throw new HttpError(404, 'This page is no longer available.');
  if (data.content.capture.placement !== 'after') throw new HttpError(403, 'Leave your details to see your matches.');
  return { ok: true, matches: data.content.result.showListings ? await quizMatches(data.ws, slug, readAnswers(data.content, body?.answers).picked) : [] };
}

/** Stores a lead from a public page. Returns what the visitor sees next: quiz matches or the rest of the guide. */
export async function submitPublicLead(slug: string, body: any) {
  const data = await loadPublicPage(slug, false);
  if (!data) throw new HttpError(404, 'This page is no longer available.');
  if (body?.website) return { ok: true }; // filled only by bots
  if (body?.consent !== true) throw new HttpError(422, 'Please tick the box so the agent may contact you.');
  const { answers, picked } = readAnswers(data.content, body?.answers);
  if (data.page.kind === 'quiz') {
    const missing = data.content.questions.find((q) => q.required && !answers[q.title || q.label] && !skipped(data.content, q.id, body?.answers));
    if (missing) throw new HttpError(422, `Please answer: ${missing.label}`);
  }
  const landed = data.page.kind === 'quiz' ? pickOutcome(data.content, picked) : null;
  if (landed) answers.Result = landed.name;
  if (data.content.optIn) answers.marketing = body?.optIn === true ? 'Yes' : 'No';
  const source = data.page.kind === 'quiz' ? 'quiz' : data.page.kind === 'guide' ? 'guide' : 'page';
  const handle = typeof body?.instagram === 'string' ? body.instagram.trim().replace(/^@/, '').toLowerCase() : '';
  if (handle && !/^[a-z0-9._]{1,30}$/.test(handle)) throw new HttpError(422, 'That does not look like an Instagram handle.');
  await withWorkspace(data.ws, (db) => createLead(db, data.ws, { name: body?.name ?? '', email: body?.email ?? '', phone: body?.phone ?? '', message: body?.message ?? '' },
    { source, pageId: data.page.id, listingId: data.page.listingId, answers, consent: true, handle: handle || undefined }));
  // The details also land on the person's own record when they gave their Instagram handle, and the owner's coupon is shown once.
  const coupon = await withWorkspace(data.ws, async (db) => {
    const cap = await getCapture(db, data.ws);
    const saved = handle ? await saveShared(db, data.ws, handle, { email: body?.email || undefined, phone: body?.phone || undefined }) : null;
    const text = data.page.kind === 'listing' && !saved?.hadCoupon ? couponMessage(cap) : null;
    if (text && handle && saved) await markCoupon(db, handle);
    return text;
  }).catch(() => null);
  if (data.page.kind === 'guide') return { ok: true, token: guideToken(data.page.id) };
  if (data.page.kind === 'quiz') return { ok: true, matches: (landed ?? data.content.result).showListings ? await quizMatches(data.ws, slug, picked) : [] };
  return { ok: true, ...(coupon ? { coupon } : {}) };
}
/** Whether routing means the visitor never saw this question, so it cannot be required of them. */
function skipped(content: Content, id: string, raw: any) {
  const ids = content.questions.map((q) => q.id);
  let n = 0;
  while (n < content.questions.length) {
    const q = content.questions[n];
    if (q.id === id) return false;
    const labels = [raw?.[q.id]].flat().filter((x) => typeof x === 'string');
    const go = q.options.find((o) => labels.includes(o.label) && o.goto)?.goto;
    if (go === 'end') return true;
    n = go && ids.indexOf(go) > n ? ids.indexOf(go) : n + 1;
  }
  return true;
}

/** A photo on a public page: only rights-confirmed photos of confirmed listings in the page's own workspace. */
export async function publicPhotoKey(slug: string, assetId: string) {
  if (!/^[0-9a-f-]{36}$/.test(assetId)) return null;
  const ws = (await one(appPool, 'select page_workspace($1) as ws', [slug]))?.ws as string | undefined;
  if (!ws) return null;
  return withWorkspace(ws, async (db) => {
    const listed = await one(db, `select a.object_key, a.mime from assets a join listings l on l.id = a.listing_id
      where a.id = $1 and a.kind = 'photo' and a.rights = 'agent_confirmed' and l.status = 'verified'`, [assetId]);
    if (listed) return listed;
    // An image the agent uploaded for this page (its cover or a result photo) is served only while the page uses it.
    const p = await one(db, 'select content from pages where slug = $1 and published', [slug]);
    const used = p ? pageImageIds(contentSchema.parse(p.content)) : [];
    return used.includes(assetId) ? (await one(db, `select object_key, mime from assets where id = $1 and kind = 'photo' and listing_id is null`, [assetId])) ?? null : null;
  });
}

export const pageImageIds = (c: Content) => [c.cover === 'custom' ? c.coverAssetId : null, c.result.imageAssetId, ...c.outcomes.map((o) => o.imageAssetId)].filter((x): x is string => typeof x === 'string');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const price = (n: unknown) => (typeof n === 'number' ? `$${n.toLocaleString('en-US')}` : '');
const summary = (f: Record<string, any>) => [price(f.price), f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${Number(f.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');

export function renderPublicPage(d: NonNullable<Awaited<ReturnType<typeof loadPublicPage>>>, origin: string, opts: { preview?: boolean; photo?: (assetId: string) => string; guideImg?: (index: number) => string } = {}): string {
  if (d.page.kind === 'quiz') return renderQuiz(d, opts);
  if (d.page.kind === 'guide') return renderGuidePublic(d, { preview: opts.preview, img: opts.guideImg });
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
      ${isFashion() ? '<label>Instagram handle <span class="opt">optional</span><input name="instagram" autocomplete="off" maxlength="31" placeholder="@you"></label>' : ''}
      ${withMessage ? '<label>Message <span class="opt">optional</span><textarea name="message" rows="3" maxlength="1500"></textarea></label>' : ''}
      <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
      <label class="consent"><input type="checkbox" name="consent" required> <span>${esc(agent || (isFashion() ? 'The brand' : 'The agent'))} may contact me about my request.</span></label>
      ${c.optIn ? `<label class="consent"><input type="checkbox" name="optIn"> <span>${isFashion() ? 'Send me news and offers, too.' : 'Send me homebuying tips, too.'}</span></label>` : ''}
      <p id="err" role="alert"></p>
      <button type="submit">${esc(c.cta || 'Send')}</button>
    </form>`;

  let main = '';
  if (page.kind === 'bio') {
    main = `<header class="bio"><div class="avatar">${esc((agent || page.title).slice(0, 1).toUpperCase())}</div><h1>${esc(c.headline || agent || page.title)}</h1>${brand.tagline ? `<p class="tag">${esc(brand.tagline)}</p>` : ''}${c.intro ? `<p>${esc(c.intro)}</p>` : ''}</header>
      <nav class="links">${d.others.map((o) => `<a class="btn" href="/p/${esc(o.slug)}">${esc(o.title)}</a>`).join('')}${c.links.map((l) => `<a class="btn ghost" href="${esc(l.url)}" rel="noopener nofollow" target="_blank">${esc(l.label)}</a>`).join('')}</nav>
      ${d.listings.length ? `<section><h2>Homes for sale</h2><div class="cards">${d.listings.map(card).join('')}</div></section>` : ''}
      ${form(c.cta || 'Get in touch', true)}`;
  } else if (page.kind === 'listing' && listing && isFashion()) {
    // A product: what it is and what it costs, then the form. Only what the product's confirmed details say.
    const f = listing.facts;
    const was = f.compareAtPrice && Number(f.compareAtPrice) > Number(f.price) ? ` <s>${esc(price(f.compareAtPrice))}</s>` : '';
    main = `${listing.photos.length ? `<div class="gallery">${listing.photos.map((id, i) => `<img src="${photo(id)}" alt="${esc(`${listing.title}, photo ${i + 1}`)}" ${i ? 'loading="lazy"' : ''}>`).join('')}</div>` : ''}
      <header>${f.category ? `<p class="tag">${esc(f.category)}</p>` : ''}<h1>${esc(c.headline || listing.title)}</h1>${f.price ? `<p class="facts">${esc(price(f.price))}${was}</p>` : ''}</header>
      ${c.intro || f.description ? `<p class="body">${esc(c.intro || f.description)}</p>` : ''}
      <dl>${[['Sizes', f.sizes], ['Colours', f.colors], ['Made of', f.materials], ['Availability', f.availability]].filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${f.productUrl && /^https:\/\//.test(String(f.productUrl)) ? `<p><a class="btn ghost" href="${esc(f.productUrl)}" rel="noopener" target="_blank">See it in the shop</a></p>` : ''}
      ${form(c.cta || 'Ask about this piece', true)}`;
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
</style></head><body><main>${main}<footer>${isFashion() ? esc(agent) : `${esc(agent)}${agent ? ' · ' : ''}Equal Housing Opportunity`}</footer></main>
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
fetch(location.pathname.replace(/\\/$/,'')+'/lead',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:d.get('name'),email:d.get('email'),phone:d.get('phone'),instagram:d.get('instagram')||undefined,message:d.get('message')||'',website:d.get('website'),consent:true,optIn:!!(f.optIn&&f.optIn.checked),answers:answers})})
.then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Something went wrong. Please try again.');return j})})
.then(function(j){var done=el('div','done');done.setAttribute('role','status');done.appendChild(el('h2','','Thank you!'));done.appendChild(el('p','','Your request was sent. You will hear back soon.'));if(j.coupon){var cp=el('p','coupon',j.coupon);cp.style.cssText='margin-top:12px;padding:12px 14px;border:1px dashed currentColor;border-radius:12px;font-weight:600';done.appendChild(cp)}f.replaceWith(done);
var after=document.getElementById('after');if(!after)return;
(j.sections||[]).slice(1).forEach(function(s){var a=el('article');a.appendChild(el('h2','',s.heading));a.appendChild(el('p','',s.body));after.appendChild(a)});
if(j.matches&&j.matches.length){after.appendChild(el('h2','','Homes that may fit'));var cs=el('div','cards');j.matches.forEach(function(m){var c=el(m.url?'a':'div','card');if(m.url)c.href=m.url;if(m.photo){var i=el('img');i.src=m.photo;i.alt='';c.appendChild(i)}var s=el('span');s.appendChild(el('strong','',m.title));s.appendChild(el('small','',m.summary));c.appendChild(s);cs.appendChild(c)});after.appendChild(cs)}
after.style.display='grid';after.style.gap='14px'})
.catch(function(e){err.textContent=e.message;b.disabled=false;b.textContent=label})})})();
</script></body></html>`;
}

/** The quiz as a visitor takes it: one question at a time, then contact details and results (in the order the agent chose). */
function renderQuiz(d: NonNullable<Awaited<ReturnType<typeof loadPublicPage>>>, opts: { preview?: boolean; photo?: (assetId: string) => string }): string {
  const { page, content: c, brand } = d;
  const color = /^#[0-9a-fA-F]{6}$/.test(brand.color ?? '') ? brand.color! : '#1f3a34';
  const agent = brand.displayName ?? '';
  const photo = opts.photo ?? ((id: string) => `/p/${page.slug}/photo/${id}`);
  const cover = c.cover === 'none' ? null : c.cover === 'custom' && c.coverAssetId ? c.coverAssetId : d.listings.find((l) => l.photos[0])?.photos[0];
  const shown = (r: Content['result']) => ({ headline: r.headline, body: r.body, showListings: r.showListings, ctaLabel: r.ctaLabel, ctaUrl: r.ctaUrl, image: r.imageAssetId ? photo(r.imageAssetId) : null });
  const cfg = { slug: page.slug, preview: Boolean(opts.preview), agent, headline: c.headline || page.title, intro: c.intro, cta: c.cta || 'Start', optIn: c.optIn, capture: c.capture, result: shown(c.result),
    outcomes: c.outcomes.map((o) => ({ id: o.id, ...shown(o) })),
    questions: c.questions.map((q) => ({ id: q.id, label: q.label, type: q.type, required: q.required, options: q.options.map((o) => ({ label: o.label, goto: o.goto ?? null, outcome: o.outcome ?? null })) })) };
  const json = JSON.stringify(cfg).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(page.title)}${agent ? ` · ${esc(agent)}` : ''}</title><meta name="description" content="${esc(c.intro)}"><meta property="og:title" content="${esc(page.title)}">
<style>
:root{--c:${color};--ink:#1b1b1a;--muted:#66645f;--line:#dcd8cf;--bg:#faf8f3;--warm:#fdf1e2;--warmline:#e9a55b}
*{box-sizing:border-box}body{margin:0;font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:560px;margin:0 auto;padding:0 0 48px;display:grid;gap:18px}
.who{display:flex;gap:14px;align-items:center;padding:18px 20px 0}.av{width:52px;height:52px;border-radius:50%;background:#fbe3c1;color:#8f4a12;display:grid;place-items:center;font-weight:700}.who small{display:block;color:var(--muted)}
.cover{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}
#step{padding:0 20px;display:grid;gap:14px}.meta{display:flex;justify-content:space-between;align-items:center;color:var(--muted);font-size:15px}.bars{display:flex;gap:6px}.bars i{width:38px;height:8px;border-radius:4px;background:#e2dfd8}.bars i.on{background:#c96f1e}
h1{font:700 30px/1.15 Georgia,"Times New Roman",serif;margin:4px 0;text-wrap:balance}p{margin:0}.muted{color:var(--muted)}
.opt{display:flex;gap:14px;align-items:center;width:100%;padding:15px 18px;border:1px solid var(--line);border-radius:10px;background:#fff;font:inherit;text-align:left;cursor:pointer}
.opt input{width:22px;height:22px;accent-color:#c96f1e;flex:none}.opt:has(input:checked){background:var(--warm);border-color:var(--warmline)}
button.go,a.go{display:block;width:100%;padding:16px;border:0;border-radius:10px;background:#2b2b2b;color:#fff;font:inherit;font-weight:700;font-size:19px;cursor:pointer;text-align:center;text-decoration:none}button.go:disabled{opacity:.5}
.back{background:none;border:0;font:inherit;text-decoration:underline;color:var(--ink);cursor:pointer;justify-self:center;padding:8px}
label.f{display:block;font-weight:600;font-size:15px}label.f input{display:block;margin-top:6px;width:100%;font:inherit;padding:13px;border:1px solid #cfcabd;border-radius:10px;background:#fff}
.consent{display:flex;gap:10px;align-items:flex-start;font-size:15px}.consent input{width:20px;height:20px;margin-top:2px;accent-color:var(--c)}.hp{position:absolute;left:-9999px;height:0;overflow:hidden}
#err{color:#a3261b;font-weight:600;font-size:15px}#err:empty{display:none}
.card{display:grid;grid-template-columns:96px 1fr;gap:14px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px;color:inherit;text-decoration:none}.card img{width:96px;height:96px;object-fit:cover;border-radius:10px}.card span{display:grid}.card small{color:var(--muted)}.rimg{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:14px;display:block}
:focus-visible{outline:3px solid color-mix(in srgb,var(--c) 45%,transparent);outline-offset:2px}footer{text-align:center;color:var(--muted);font-size:13px;padding:0 20px}
</style></head><body><main>
<div class="who"><span class="av">${esc((agent || page.title).split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span><span><strong>${esc(agent || page.title)}</strong>${brand.tagline ? `<small>${esc(brand.tagline)}</small>` : ''}</span></div>
${cover ? `<img class="cover" src="${photo(cover)}" alt="">` : ''}
<div id="step" aria-live="polite"></div>
<footer>${isFashion() ? esc(agent) : `${esc(agent)}${agent ? ' · ' : ''}Equal Housing Opportunity`}</footer></main>
<script type="application/json" id="cfg">${json}</script>
<script>
(function(){var C=JSON.parse(document.getElementById('cfg').textContent),root=document.getElementById('step'),A={},path=[],at=-1,lead=null,matches=null;
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e}
function ids(){return C.questions.map(function(q){return q.id})}
function nextFrom(n){var q=C.questions[n],v=[].concat(A[q.id]||[]),go=null;q.options.forEach(function(o){if(v.indexOf(o.label)>=0&&o.goto&&!go)go=o.goto});if(go==='end')return C.questions.length;var k=go?ids().indexOf(go):-1;return k>n?k:n+1}
function show(node){root.replaceChildren(node);if(at>=0)window.scrollTo({top:root.offsetTop-12,behavior:'smooth'})}
function welcome(){at=-1;var b=el('div');b.style.display='grid';b.style.gap='14px';b.appendChild(el('h1','',C.headline));if(C.intro)b.appendChild(el('p','muted',C.intro));var g=el('button','go',C.cta);g.type='button';g.onclick=function(){path=[];C.questions.length?question(0):afterQuestions()};b.appendChild(g);b.appendChild(el('p','muted',C.questions.length+' question'+(C.questions.length===1?'':'s')+' · About 1 minute'));show(b)}
function question(n){at=n;var q=C.questions[n],b=el('div');b.style.display='grid';b.style.gap='12px';
var m=el('div','meta');m.appendChild(el('span','','Question '+(n+1)+' of '+C.questions.length));var bars=el('span','bars');C.questions.forEach(function(_,k){var i=el('i',k<=n?'on':'');bars.appendChild(i)});m.appendChild(bars);b.appendChild(m);
var fs=el('fieldset');fs.style.cssText='border:0;padding:0;margin:0;display:grid;gap:10px';var lg=el('legend');lg.style.padding='0';var h=el('h1','',q.label);lg.appendChild(h);fs.appendChild(lg);if(q.type==='multi')fs.appendChild(el('p','muted','Choose any that apply.'));
var cur=[].concat(A[q.id]||[]);q.options.forEach(function(o){var l=el('label','opt'),i=el('input');i.type=q.type==='multi'?'checkbox':'radio';i.name='q';i.value=o.label;i.checked=cur.indexOf(o.label)>=0;i.onchange=sync;l.appendChild(i);l.appendChild(el('span','',o.label));fs.appendChild(l)});b.appendChild(fs);
var g=el('button','go','Continue');g.type='button';b.appendChild(g);var bk=el('button','back','Back');bk.type='button';bk.onclick=function(){var p=path.pop();p===undefined?welcome():question(p)};b.appendChild(bk);
function sync(){var v=[];fs.querySelectorAll('input:checked').forEach(function(i){v.push(i.value)});A[q.id]=q.type==='multi'?v:v[0];g.disabled=q.required&&!v.length}
g.onclick=function(){path.push(n);var k=nextFrom(n);k<C.questions.length?question(k):afterQuestions()};sync();show(b)}
function afterQuestions(){at=C.questions.length;if(C.capture.placement==='after'&&!lead){loadMatches(function(){results(true)})}else if(!lead){capture()}else{results(false)}}
function field(label,name,type,ph){var l=el('label','f',label),i=el('input');i.name=name;i.type=type;if(ph)i.placeholder=ph;i.maxLength=200;l.appendChild(i);return l}
function capture(){var f=el('form');f.noValidate=true;f.style.cssText='display:grid;gap:12px';f.appendChild(el('h1','',C.capture.placement==='after'?'Want me to send these to you?':'Where should I send your matches?'));
f.appendChild(field('First name','name','text'));if(C.capture.instagram)f.appendChild(field('Instagram handle','instagram','text','@yourhandle'));if(C.capture.email)f.appendChild(field('Email','email','email'));if(C.capture.phone)f.appendChild(field('Phone','phone','tel'));
var hp=field('Website','website','text');hp.className='hp';hp.setAttribute('aria-hidden','true');hp.firstElementChild.tabIndex=-1;f.appendChild(hp);
var c=el('label','consent'),ci=el('input');ci.type='checkbox';ci.name='consent';c.appendChild(ci);c.appendChild(el('span','',(C.agent||'The agent')+' may contact me about my request.'));f.appendChild(c);
if(C.optIn){var o=el('label','consent'),oi=el('input');oi.type='checkbox';oi.name='optIn';o.appendChild(oi);o.appendChild(el('span','','Send me homebuying tips, too.'));f.appendChild(o)}
var err=el('p');err.id='err';err.setAttribute('role','alert');f.appendChild(err);var g=el('button','go',C.capture.placement==='after'?'Send them to me':'See my matches');g.type='submit';f.appendChild(g);
var bk=el('button','back','Back');bk.type='button';bk.onclick=function(){if(C.capture.placement==='after'){results(true);return}var p=path.pop();p===undefined?welcome():question(p)};f.appendChild(bk);
f.onsubmit=function(ev){ev.preventDefault();err.textContent='';var d=new FormData(f),v=function(k){return String(d.get(k)||'').trim()};
if(!v('name')){err.textContent='Please add your first name.';return}if(!v('instagram')&&!v('email')&&!v('phone')){err.textContent='Add a way to reach you.';return}if(!ci.checked){err.textContent='Please tick the box so we may contact you.';return}
if(C.preview){lead=true;matches=matches||[];results(false);return}
g.disabled=true;g.textContent='Sending…';fetch('/p/'+C.slug+'/lead',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:v('name'),email:v('email'),phone:v('phone'),instagram:v('instagram'),website:v('website'),consent:true,optIn:!!(f.optIn&&f.optIn.checked),answers:A})})
.then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Something went wrong. Please try again.');return j})}).then(function(j){lead=true;matches=j.matches||matches||[];results(false)}).catch(function(e){err.textContent=e.message;g.disabled=false;g.textContent='See my matches'})};
show(f)}
function loadMatches(done){if(C.preview||matches){matches=matches||[];done();return}fetch('/p/'+C.slug+'/matches',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({answers:A})}).then(function(r){return r.json()}).then(function(j){matches=j.matches||[];done()}).catch(function(){matches=[];done()})}
function landed(){var v={},best=null,top=0;C.questions.forEach(function(q){var a=[].concat(A[q.id]||[]);q.options.forEach(function(o){if(o.outcome&&a.indexOf(o.label)>=0)v[o.outcome]=(v[o.outcome]||0)+1})});C.outcomes.forEach(function(o){var n=v[o.id]||0;if(n>top){best=o;top=n}});return best||C.result}
function results(askAfter){var R=landed(),b=el('div');b.style.cssText='display:grid;gap:14px';if(R.image){var ri=el('img','rimg');ri.src=R.image;ri.alt='';b.appendChild(ri)}b.appendChild(el('h1','',lead&&R===C.result?'Thank you! '+R.headline:R.headline));if(R.body)b.appendChild(el('p','muted',R.body));
if(C.preview&&R.showListings)b.appendChild(el('p','muted','Your confirmed listings that fit the answers appear here.'));
(matches||[]).forEach(function(m){var c=el(m.url?'a':'div','card');if(m.url)c.href=m.url;if(m.photo){var i=el('img');i.src=m.photo;i.alt='';c.appendChild(i)}var s=el('span');s.appendChild(el('strong','',m.title));s.appendChild(el('small','',m.summary));c.appendChild(s);b.appendChild(c)});
if(askAfter){var g=el('button','go','Send these to me');g.type='button';g.onclick=capture;b.appendChild(g)}
else if(R.ctaUrl&&R.ctaLabel){var a=el('a','go',R.ctaLabel);a.href=R.ctaUrl;a.rel='noopener';b.appendChild(a)}
if(lead)b.appendChild(el('p','muted','Your answers were sent. You will hear back soon.'));show(b)}
welcome()})();
</script></body></html>`;
}

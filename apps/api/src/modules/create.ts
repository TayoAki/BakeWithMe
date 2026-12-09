// The create studio: a carousel built from a concept (hook, arc, close) and a short-video script with a shot list.
// The method follows two MIT-licensed open-source kits (slideshow-kit and scrollclaw by Matt Berman): formats with
// slide roles, hook patterns, a deterministic lint, and timed A-roll / B-roll segments. Here the slides are drawn by
// this app's own renderer from the product's confirmed photos, and nothing pretends to be a customer.
import { z } from 'zod';
import { audit, emit, one, withWorkspace } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { isFashion } from '../vertical/index.js';
import { captionVoice, getProfile, policyText } from './brandProfile.js';
import { assetUrl, renderPostVersion, validateCaption } from './campaign.js';
import { buildDesign } from './design.js';
import { joinReview, loadListing, loadStyle } from './templates.js';

// ---------- carousels ----------
export const FORMATS = [
  { id: 'narrative', name: 'A story', about: 'How the piece came to be, or one moment it was made for.', body: [3, 6] },
  { id: 'numbered', name: 'A numbered list', about: 'Three to six things worth knowing, one per slide.', body: [3, 6] },
  { id: 'process', name: 'How it is made', about: 'The steps behind the product, in order.', body: [3, 6] },
  { id: 'anatomy', name: 'The details', about: 'A close look at two to four parts of the piece.', body: [2, 4] },
  { id: 'before_after', name: 'Before and after', about: 'A change the piece makes, shown in two halves.', body: [2, 4] },
  { id: 'counter', name: 'A common belief, corrected', about: 'What people assume, and what is actually true.', body: [2, 5] },
] as const;
export const HOOKS = [
  { id: 'single_claim', name: 'One bold claim' }, { id: 'question', name: 'A question' }, { id: 'scene', name: 'A moment' },
  { id: 'contrast', name: 'A contrast' }, { id: 'observation', name: 'Something you notice' },
] as const;
export const CLOSES = [{ id: 'save', name: 'Save this' }, { id: 'share', name: 'Send to someone' }, { id: 'comment', name: 'Comment' }, { id: 'soft', name: 'Soft sign-off' }] as const;
const formatIds = FORMATS.map((f) => f.id) as [string, ...string[]], hookIds = HOOKS.map((h) => h.id) as [string, ...string[]], closeIds = CLOSES.map((c) => c.id) as [string, ...string[]];

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const LIMITS = { hook: { headline: [3, 12], text: [0, 16] }, body: { headline: [1, 9], text: [4, 24] }, close: { headline: [2, 10], text: [0, 20] } } as const;
const JARGON = /\b(leverage|optimi[sz]e|iterate|synergy|game[- ]?changer|elevate your|unlock|revolutionary|seamless(ly)?|curated|must[- ]have)\b/i;
const TELLS: [RegExp, string][] = [
  [/—/, 'Uses a long dash; write it as two sentences or with a comma.'],
  [/\bnot (just |only )?[^.,;]{2,40}(, |; | — | - )(it'?s|but)\b/i, 'Uses the "not this, but that" turn; say the thing directly.'],
  [/^(the truth is|here'?s the thing|let'?s be honest|in today'?s world)\b/i, 'Opens with a filler phrase.'],
];
export const slideInput = z.object({ role: z.enum(['hook', 'body', 'close']), headline: z.string().trim().max(120), text: z.string().trim().max(240).default('') });
export type Slide = z.infer<typeof slideInput>;

/** What is wrong with a set of slides, by plain rules: lengths, order, filler, the brand's banned words, and prices that are not the product's. */
export function lintSlides(slides: Slide[], formatId: string, facts: any, avoid: string[] = []) {
  const f = FORMATS.find((x) => x.id === formatId) ?? FORMATS[0];
  const issues: { slide: number | null; message: string }[] = [];
  const body = slides.filter((s) => s.role === 'body').length;
  if (slides[0]?.role !== 'hook') issues.push({ slide: 0, message: 'The first slide should be the hook.' });
  if (slides[slides.length - 1]?.role !== 'close') issues.push({ slide: slides.length - 1, message: 'The last slide should be the close.' });
  if (body < f.body[0] || body > f.body[1]) issues.push({ slide: null, message: `${f.name} works with ${f.body[0]} to ${f.body[1]} slides between the hook and the close; this has ${body}.` });
  if (slides.length > 10) issues.push({ slide: null, message: 'Instagram shows at most 10 slides here.' });
  slides.forEach((s, i) => {
    const lim = LIMITS[s.role], h = words(s.headline), t = words(s.text);
    if (!s.headline) issues.push({ slide: i, message: 'This slide has no headline.' });
    else if (h > lim.headline[1]) issues.push({ slide: i, message: `The headline is ${h} words; keep it to ${lim.headline[1]} so it reads at a glance.` });
    if (t > lim.text[1]) issues.push({ slide: i, message: `The text is ${t} words; keep it to ${lim.text[1]} so it fits the slide.` });
    if (s.role === 'body' && t < lim.text[0]) issues.push({ slide: i, message: 'This slide needs a line of text under its headline.' });
    const all = `${s.headline}. ${s.text}`;
    for (const [re, msg] of TELLS) if (re.test(s.headline) || re.test(s.text)) issues.push({ slide: i, message: msg });
    const j = all.match(JARGON); if (j) issues.push({ slide: i, message: `"${j[0]}" reads like marketing filler; say what it actually does.` });
    const banned = avoid.find((w) => w && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(all));
    if (banned) issues.push({ slide: i, message: `Uses "${banned}", a word your brand avoids.` });
    const check = validateCaption(all, facts as any);
    if (!check.ok) issues.push({ slide: i, message: check.warnings[0] });
    if (/\b(customers? (say|love|rave)|\d+\s?%\s+of|best[- ]selling|#1|award[- ]winning|as seen (in|on)|sold out in)\b/i.test(all)) issues.push({ slide: i, message: 'Makes a claim about customers, sales or awards. Keep it only if you can show it.' });
  });
  return issues;
}

const RULES = (thing: string) => `You plan Instagram carousels for ${isFashion() ? 'an independent fashion brand' : 'a real estate agent'}. Use only the facts in the data about the ${thing}.
Never invent a price, a material, a statistic, an award, a customer quote, a review, a personal story or a date. No hashtags, no emoji unless the brand voice uses them, no long dashes.
Write plainly and specifically. When "voice" is given, write the way it describes.`;
const conceptSchema = z.object({ concepts: z.array(z.object({
  format: z.string(), hookPattern: z.string(), close: z.string(), hook: z.string().min(6).max(120), arc: z.string().max(400).catch(''), why: z.string().max(240).catch(''),
  alternatives: z.array(z.string().max(120)).catch([]),
})).min(1).max(8) });

async function brandFor(ws: string) {
  const p = await withWorkspace(ws, (db) => getProfile(db, ws)).catch(() => null);
  return { voice: await captionVoice(ws), avoid: p?.voice.avoid ?? [], about: p?.about || null, policies: policyText(p) };
}

/** Five ways to open and shape a carousel about one product. */
export async function carouselConcepts(ws: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), angle: z.string().trim().max(200).optional(), format: z.enum(formatIds).optional() }).parse(raw);
  const ctx = await loadListing(ws, b.listingId, 1), brand = await brandFor(ws);
  if (!aiEnabled()) throw new HttpError(503, 'Ideas cannot be written just now. Try again in a moment.');
  const r = await completeJson({
    tier: 'fast', system: RULES('product'),
    task: `Propose five different carousel concepts as {"concepts":[{"format","hookPattern","close","hook","alternatives":["...","..."],"arc","why"}]}. `
      + `"format" is one of: ${FORMATS.map((f) => `${f.id} (${f.about})`).join('; ')}. "hookPattern" is one of: ${HOOKS.map((h) => h.id).join(', ')}. "close" is one of: ${CLOSES.map((c) => c.id).join(', ')}. `
      + `"hook" is the first slide's headline, 4 to 12 words, specific to this product. "alternatives": two other wordings of the hook. "arc": one sentence on what the slides after it cover. "why": one sentence on why someone would stop for it. `
      + `Make the five genuinely different in format and hook pattern.${b.format ? ` At least three must use the format "${b.format}".` : ''}`,
    data: { product: ctx.facts, brand: brand.about, voice: brand.voice, angle: b.angle ?? null }, schema: conceptSchema, maxTokens: 1400,
  });
  if (!r) throw new HttpError(503, 'Ideas cannot be written just now. Try again in a moment.');
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'carousel_concepts', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const fix = (v: string, ids: readonly string[], d: string) => (ids.includes(v) ? v : d);
  const cs = r.data.concepts as { format: string; hookPattern: string; close: string; hook: string; arc: string; why: string; alternatives: string[] }[];
  return { concepts: cs.map((c) => ({ ...c, format: fix(c.format, formatIds, 'numbered'), hookPattern: fix(c.hookPattern, hookIds, 'single_claim'), close: fix(c.close, closeIds, 'save'), alternatives: c.alternatives.filter(Boolean).slice(0, 2) }))
    // A hook that already breaks the writing rules is not offered.
    .filter((c) => validateCaption(c.hook, ctx.facts).ok && !TELLS.some(([re]) => re.test(c.hook)) && !JARGON.test(c.hook)).slice(0, 5) };
}

const scriptSchema = z.object({ slides: z.array(z.object({ role: z.string(), headline: z.string().max(160), text: z.string().max(300).catch('') })).min(3).max(10), caption: z.string().max(1200).catch('') });
/** Writes the slides and the caption for a chosen concept, then checks them. */
export async function carouselScript(ws: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), format: z.enum(formatIds), close: z.enum(closeIds).default('save'), hook: z.string().trim().min(4).max(120), arc: z.string().trim().max(400).optional() }).parse(raw);
  const ctx = await loadListing(ws, b.listingId, 1), brand = await brandFor(ws), f = FORMATS.find((x) => x.id === b.format)!;
  if (!aiEnabled()) throw new HttpError(503, 'The slides cannot be written just now. Try again in a moment.');
  const r = await completeJson({
    tier: 'fast', system: RULES('product'),
    task: `Write the carousel as {"slides":[{"role","headline","text"}],"caption"}. Format: ${f.name} (${f.about}). `
      + `Slide 1 has role "hook" and its headline is exactly the hook given; its text is optional, at most 16 words. Then ${f.body[0]} to ${f.body[1]} slides with role "body": a headline of at most 9 words and a text of 6 to 24 words, each making one point. `
      + `The last slide has role "close": a headline of at most 10 words and a text of at most 20 words that ${b.close === 'save' ? 'gives a reason to save the post' : b.close === 'share' ? 'suggests who to send it to' : b.close === 'comment' ? 'asks one easy question to answer in the comments' : 'signs off simply'}, and says how to buy only as the data allows. `
      + `"caption": two or three sentences for under the post, ending with how to shop (the link in bio). No slide numbers in the text.`,
    data: { product: ctx.facts, brand: brand.about, voice: brand.voice, policies: brand.policies || null, hook: b.hook, arc: b.arc ?? null }, schema: scriptSchema, maxTokens: 1500,
  });
  if (!r) throw new HttpError(503, 'The slides cannot be written just now. Try again in a moment.');
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'carousel_script', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const sd = r.data as { slides: { role: string; headline: string; text: string }[]; caption: string };
  const raws = sd.slides, slides: Slide[] = raws.map((s, i) => ({ role: i === 0 ? 'hook' : i === raws.length - 1 ? 'close' : 'body', headline: s.headline.replace(/—/g, ', ').trim(), text: s.text.replace(/—/g, ', ').trim() }));
  slides[0].headline = b.hook;
  const caption = validateCaption(sd.caption, ctx.facts).ok ? sd.caption.trim() : '';
  return { slides, caption, issues: lintSlides(slides, b.format, ctx.facts, brand.avoid), photos: ctx.photos.length };
}

export async function carouselLint(ws: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), format: z.enum(formatIds), slides: z.array(slideInput).min(1).max(12) }).parse(raw);
  const ctx = await loadListing(ws, b.listingId, 0), brand = await brandFor(ws);
  return { issues: lintSlides(b.slides, b.format, ctx.facts, brand.avoid) };
}

/** Draws the slides over the product's confirmed photos and puts the carousel in that product's review. */
export async function carouselToReview(ws: string, userId: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), format: z.enum(formatIds), slides: z.array(slideInput).min(2).max(10), caption: z.string().trim().min(10, 'Write a caption for under the post.').max(2200) }).parse(raw);
  const ctx = { ...(await loadListing(ws, b.listingId, 1)), ...(await loadStyle(ws)) }, brand = await brandFor(ws);
  const blocking = lintSlides(b.slides, b.format, ctx.facts, brand.avoid).filter((i) => /does not match|no headline|at most 10 slides/.test(i.message));
  if (blocking.length) throw new HttpError(422, blocking[0].message);
  const check = validateCaption(b.caption, ctx.facts);
  if (!check.ok) throw new HttpError(422, check.warnings[0]);
  const name = FORMATS.find((f) => f.id === b.format)!.name;
  // Each slide sits on one of the product's own photos, in turn.
  const slides = b.slides.map((s, i) => ({ photoAssetId: ctx.photos[i % ctx.photos.length] ?? null, eyebrow: s.role === 'hook' ? '' : s.role === 'close' ? '' : `${i} / ${b.slides.length - 2}`, headline: s.headline.slice(0, 80), sub: s.text.slice(0, 160), footer: s.role === 'close' ? ctx.brand.displayName ?? '' : '' }));
  const title = `${ctx.l.title} · carousel`;
  const design = buildDesign({ title, preset: ctx.preset, brand: ctx.brand as any, photoUrl: (a) => assetUrl(ws, a), slides });
  const made = await withWorkspace(ws, async (db) => {
    const { run, slot } = await joinReview(db, ws, userId, b.listingId, ctx.l.current_revision_id, 'carousel');
    const p = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, warnings, created_by, design)
      values ($1,$2,$3,(select coalesce(max(version), 0) + 1 from post_versions where campaign_id = $2 and slot = $3),'carousel',$4,$5,$6,$7,$8,$9) returning id`,
      [ws, run.campaign_id, slot, b.caption, `A ${b.slides.length}-slide carousel about ${ctx.l.title}: ${b.slides[0].headline}`, { template: 'carousel', slides }, check.warnings, userId, design]);
    await audit(db, ws, { type: 'user', id: userId }, 'post.carousel_added', p.id, { format: b.format, slides: b.slides.length });
    await emit(db, ws, 'run.updated', { runId: run.id, status: 'needs_review' }, { runId: run.id });
    return { runId: run.id, postId: p.id as string, slot };
  });
  await renderPostVersion(ws, made.postId, made.runId);
  await withWorkspace(ws, async (db) => { const { refreshRunStatus } = await import('./runs.js'); await refreshRunStatus(db, ws, made.runId); });
  return { ...made, format: name, slides: b.slides.length };
}

// ---------- short video scripts ----------
export const VIDEO_FORMATS = [
  { id: 'talking_head', name: 'Talking to camera', about: 'You, or someone on your team, speaking straight to the phone.' },
  { id: 'hook_demo', name: 'Hook, then the product', about: 'A few seconds to camera, then the piece itself: worn, handled, up close.' },
  { id: 'wall_of_text', name: 'Text over footage', about: 'No one speaks. A few lines of text over a clip of the product.' },
  { id: 'transformation', name: 'Before and after', about: 'The same person or space, before and after the piece.' },
] as const;
export const SPEAKERS = [
  { id: 'owner', name: 'Me or my team', note: 'Written in your own first person.' },
  { id: 'creator', name: 'A customer or creator I work with', note: 'A real person films it in their own words. If they were paid or given the product, the video must say so.' },
] as const;
const videoIds = VIDEO_FORMATS.map((f) => f.id) as [string, ...string[]], speakerIds = SPEAKERS.map((s) => s.id) as [string, ...string[]];
const segSchema = z.object({ segments: z.array(z.object({ kind: z.string(), say: z.string().max(400).catch(''), show: z.string().max(300).catch(''), onScreen: z.string().max(120).catch(''), seconds: z.number().min(1).max(15).catch(4) })).min(2).max(8), caption: z.string().max(800).catch(''), shots: z.array(z.string().max(200)).catch([]) });

/** Checks a video plan by plain rules: does the speech fit the time, does it open fast, is there text for people watching muted. */
export function checkPlan(segments: { kind: string; say: string; onScreen: string; seconds: number }[], target: number, speaker: string, facts: any) {
  const out: { ok: boolean; label: string; note: string }[] = [];
  const total = segments.reduce((n, s) => n + s.seconds, 0), spoken = segments.reduce((n, s) => n + words(s.say), 0), first = segments[0];
  out.push({ ok: Math.abs(total - target) <= 3, label: 'Length', note: `${total} seconds planned for a ${target}-second video.` });
  out.push({ ok: spoken === 0 || spoken / Math.max(1, total) <= 2.8, label: 'Pace', note: spoken ? `${spoken} spoken words in ${total} seconds (${(spoken / Math.max(1, total)).toFixed(1)} a second; about 2.5 is comfortable).` : 'No speech: the text carries it.' });
  out.push({ ok: !!first && first.seconds <= 4 && (words(first.say) <= 14), label: 'Opening', note: first ? `The first shot is ${first.seconds} seconds${first.say ? ` and ${words(first.say)} words` : ''}. People decide in the first three.` : 'No opening.' });
  out.push({ ok: segments.some((s) => s.onScreen.trim()) && !!first?.onScreen.trim(), label: 'Text on screen', note: first?.onScreen.trim() ? 'The opening has text for people watching without sound.' : 'Add text to the opening: most people watch muted.' });
  const said = segments.map((s) => `${s.say} ${s.onScreen}`).join(' ');
  const price = validateCaption(said, facts as any);
  out.push({ ok: price.ok, label: 'Facts', note: price.ok ? 'Nothing said contradicts the product details.' : price.warnings[0] });
  if (speaker === 'creator') out.push({ ok: /(#ad\b|#gifted\b|#partner\b|\b(gifted|paid partnership|partnered with|sponsored)\b)/i.test(said), label: 'Disclosure', note: 'A creator who was paid or given the product must say so, in the video and with Instagram\'s paid partnership label.' });
  return out;
}

/** A timed script, a shot list and a caption for a short vertical video about one product, to be filmed by real people. */
export async function videoPlan(ws: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), format: z.enum(videoIds), speaker: z.enum(speakerIds).default('owner'), seconds: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(25)]).default(15), angle: z.string().trim().max(200).optional() }).parse(raw);
  const ctx = await loadListing(ws, b.listingId, 0), brand = await brandFor(ws), f = VIDEO_FORMATS.find((x) => x.id === b.format)!;
  if (!aiEnabled()) throw new HttpError(503, 'The script cannot be written just now. Try again in a moment.');
  const r = await completeJson({
    tier: 'fast',
    system: `You plan short vertical videos (Reels) for ${isFashion() ? 'an independent fashion brand' : 'a real estate agent'}, to be filmed on a phone by real people. Use only the facts in the product data.
Never invent a price, a statistic, a review, a customer quote, a result or a personal story. Never write a testimonial for someone to recite as their own experience: a creator's lines are prompts in brackets for what to say in their own words.
Spoken lines are short and natural, about 2.5 words a second. When "voice" is given, the owner's lines follow it.`,
    task: `Write the plan as {"segments":[{"kind","say","show","onScreen","seconds"}],"caption","shots":[...]}. Format: ${f.name} (${f.about}). Total about ${b.seconds} seconds. `
      + `"kind" is "A-ROLL" (a person on camera), "B-ROLL" (the product, no one speaking to camera) or "TEXT" (text over footage). ${b.format === 'wall_of_text' ? 'Use only TEXT and B-ROLL; "say" stays empty.' : ''} `
      + `The first segment is the hook: at most 4 seconds, at most 12 spoken words, with "onScreen" text of at most 8 words. "show" says what the camera sees. `
      + `${b.speaker === 'creator' ? 'The speaker is a real customer or creator: write each "say" as a bracketed prompt such as "[say what you first noticed about the fabric]", never as finished words, and include one segment whose onScreen text is "#ad" or "gifted".' : 'The speaker is the owner or their team: write "say" in first person.'} `
      + `End with how to buy, only as the data allows. "caption": two sentences for under the video. "shots": four to six extra clips worth filming while the camera is out.`,
    data: { product: ctx.facts, brand: brand.about, voice: b.speaker === 'owner' ? brand.voice : null, angle: b.angle ?? null }, schema: segSchema, maxTokens: 1500,
  });
  if (!r) throw new HttpError(503, 'The script cannot be written just now. Try again in a moment.');
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'video_plan', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const vd = r.data as { segments: { kind: string; say: string; show: string; onScreen: string; seconds: number }[]; caption: string; shots: string[] };
  const segments = vd.segments.map((s) => ({ kind: /^a/i.test(s.kind) ? 'A-ROLL' : /^t/i.test(s.kind) ? 'TEXT' : 'B-ROLL', say: s.say.replace(/—/g, ', ').trim(), show: s.show.trim(), onScreen: s.onScreen.trim(), seconds: Math.round(s.seconds) }));
  return { title: ctx.l.title, format: f.name, seconds: b.seconds, speaker: b.speaker, segments, caption: validateCaption(vd.caption, ctx.facts).ok ? vd.caption.trim() : '', shots: vd.shots.filter(Boolean).slice(0, 6), checks: checkPlan(segments, b.seconds, b.speaker, ctx.facts) };
}

export async function videoCheck(ws: string, raw: unknown) {
  const b = z.object({ listingId: z.string().uuid(), speaker: z.enum(speakerIds).default('owner'), seconds: z.number().int().min(5).max(60), segments: z.array(z.object({ kind: z.string(), say: z.string().max(400), onScreen: z.string().max(120), seconds: z.number().min(1).max(30) })).min(1).max(10) }).parse(raw);
  const ctx = await loadListing(ws, b.listingId, 0);
  return { checks: checkPlan(b.segments, b.seconds, b.speaker, ctx.facts) };
}

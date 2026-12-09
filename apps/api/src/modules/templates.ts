// Post templates: kinds of post an agent makes again and again (open house, new price, a tip, a market snapshot).
// Each one is an original layout drawn in the workspace's own style, at post, story or Facebook size. Shebly fills it
// from the confirmed listing and from what the agent types in; numbers come only from those two places, never from
// the model.
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace, type Db } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import type { Brand } from '../lib/render.js';
import { recordUsage } from '../lib/usage.js';
import { assetUrl, renderPostVersion, validateCaption } from './campaign.js';
import { buildDesign, type Preset } from './design.js';
import { finish, FORMATS, Sheet, type Format, type Theme } from './layout.js';
import type { Facts } from './listings.js';
import { activePreset } from './presets.js';
import { isFashion } from '../vertical/index.js';
import { FASHION_TEMPLATES, writeFashionCopy } from '../vertical/fashionTemplates.js';
import { inVoice } from './brandProfile.js';

type Layout = 'photo' | 'card' | 'list' | 'stats' | 'collage' | 'choice' | 'number' | 'quote';
export interface Field { key: string; label: string; kind: 'text' | 'long' | 'date' | 'time' | 'choice' | 'stats'; required?: boolean; options?: string[]; hint?: string; max?: number;
  /** For `stats`: what the two boxes of each row are, and how many rows there can be. */
  pair?: { a: string; b: string; aMax: number; bMax: number; rows: number; aHint: string; bHint: string } }
export interface Template { id: string; group: 'Listing' | 'Teach' | 'Engage'; name: string; about: string; layout: Layout; fields: Field[]; minPhotos?: number; writes: 'facts' | 'model' | 'agent'; plain?: boolean }
export type BrandInfo = Brand & { displayName?: string; tagline?: string; phone?: string; email?: string; website?: string; brokerage?: string; license?: string };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const NUMBERS: NonNullable<Field['pair']> = { a: 'Number', b: 'What it is', aMax: 12, bMax: 40, rows: 6, aHint: '28', bHint: 'Average days on market' };
const REASONS: Record<string, string[]> = {
  'Reasons to buy a home': ['Your payment builds something you own', 'You decide what to change and when', 'A fixed-rate loan keeps the core payment steady', 'Room to grow into, not out of', 'A place that is yours to put down roots'],
  'Reasons to sell this season': ['Your home has more equity than you may think', 'Your needs have changed since you bought', 'Buyers are looking right now', 'A well-prepared home stands out', 'Selling first can simplify your next move'],
  'Reasons to work with an agent': ['Pricing based on recent nearby sales', 'Marketing that reaches serious buyers', 'Someone to negotiate on your side', 'Help with deadlines and paperwork', 'A guide when something unexpected comes up'],
  'Reasons to get pre-approved first': ['You know your budget before you fall in love', 'Sellers take your offer more seriously', 'Fewer surprises once you are under contract', 'You can move quickly on the right home', 'You see your options side by side'],
};

export const TEMPLATES: Template[] = [
  { id: 'just_listed', group: 'Listing', name: 'Just listed', about: 'Announces the home with its price and size.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'open_house', group: 'Listing', name: 'Open house', about: 'The day and time of an open house, over the listing photo.', layout: 'photo', writes: 'facts',
    fields: [{ key: 'date', label: 'Date', kind: 'date', required: true }, { key: 'start', label: 'Starts', kind: 'time', required: true }, { key: 'end', label: 'Ends', kind: 'time', required: true }] },
  { id: 'new_price', group: 'Listing', name: 'New price', about: 'Announces the price now on the confirmed listing.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'under_contract', group: 'Listing', name: 'Under contract', about: 'The home has an accepted offer.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'sold', group: 'Listing', name: 'Sold', about: 'A sold announcement that invites the next seller.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'home_facts', group: 'Listing', name: 'Home at a glance', about: 'Price, beds, baths and size in a clean grid.', layout: 'stats', writes: 'facts', fields: [] },
  { id: 'photo_tour', group: 'Listing', name: 'Photo collage', about: 'Four listing photos in one image with the address.', layout: 'collage', writes: 'facts', fields: [], minPhotos: 3 },
  { id: 'tip', group: 'Teach', name: 'Buyer or seller tip', about: 'One practical tip, written for you to check.', layout: 'card', writes: 'model',
    fields: [{ key: 'audience', label: 'For', kind: 'choice', options: ['Buyers', 'Sellers'], required: true }, { key: 'topic', label: 'Topic (optional)', kind: 'text', hint: 'For example: staging, pre-approval, inspections', max: 80 }] },
  { id: 'myth_fact', group: 'Teach', name: 'Myth or fact', about: 'A common belief for followers to vote on; the answer goes in the caption.', layout: 'choice', writes: 'model',
    fields: [{ key: 'topic', label: 'Topic (optional)', kind: 'text', hint: 'For example: down payments, spring listings', max: 80 }] },
  { id: 'did_you_know', group: 'Teach', name: 'Did you know', about: 'A fact you supply. Shebly does not make up statistics.', layout: 'card', writes: 'agent',
    fields: [{ key: 'fact', label: 'Your fact', kind: 'long', required: true, hint: 'Write it as you would say it. Include where it comes from if it is a number.', max: 220 }] },
  { id: 'big_number', group: 'Teach', name: 'One big number', about: 'A single figure you supply, with what it means.', layout: 'number', writes: 'agent', plain: true,
    fields: [{ key: 'number', label: 'The number', kind: 'text', required: true, max: 8, hint: 'For example: 32% or 28' }, { key: 'meaning', label: 'What it means', kind: 'text', required: true, max: 80, hint: 'For example: of buyers here last year were buying for the first time' },
      { key: 'source', label: 'Where it comes from', kind: 'text', required: true, max: 60, hint: 'For example: Charleston MLS, November 2026' }] },
  { id: 'reasons', group: 'Teach', name: 'Five reasons', about: 'A short list on a topic you choose.', layout: 'list', writes: 'model',
    fields: [{ key: 'topic', label: 'Topic', kind: 'choice', options: Object.keys(REASONS), required: true }] },
  { id: 'market_update', group: 'Teach', name: 'Market update', about: 'Your own market numbers in a grid.', layout: 'stats', writes: 'agent',
    fields: [{ key: 'area', label: 'Area', kind: 'text', required: true, max: 40, hint: 'For example: Decatur, GA' }, { key: 'stats', label: 'Numbers', kind: 'stats', required: true, pair: NUMBERS, hint: 'Use numbers from your MLS or a source you trust. Shebly does not supply market numbers.' }] },
  { id: 'maintenance', group: 'Teach', name: 'Home maintenance checklist', about: 'Five seasonal jobs for homeowners.', layout: 'list', writes: 'model',
    fields: [{ key: 'month', label: 'Month', kind: 'choice', options: MONTHS }] },
  { id: 'would_you_rather', group: 'Engage', name: 'Would you rather', about: 'Two options over two of the listing photos.', layout: 'choice', writes: 'agent', minPhotos: 2,
    fields: [{ key: 'a', label: 'Option A', kind: 'text', required: true, max: 60 }, { key: 'b', label: 'Option B', kind: 'text', required: true, max: 60 }] },
  { id: 'question', group: 'Engage', name: 'Question', about: 'One short question to start a conversation.', layout: 'card', writes: 'agent',
    fields: [{ key: 'question', label: 'Your question', kind: 'text', required: true, max: 80, hint: 'For example: Are you ready to buy this year?' }] },
  { id: 'local_spot', group: 'Engage', name: 'Discover local', about: 'A local place you recommend, in your words.', layout: 'card', writes: 'agent', plain: true,
    fields: [{ key: 'name', label: 'The place', kind: 'text', required: true, max: 50, hint: 'For example: Second Street Bakery' }, { key: 'what', label: 'What it is', kind: 'text', required: true, max: 40, hint: 'For example: Bakery and coffee' },
      { key: 'why', label: 'Why you like it (optional)', kind: 'long', max: 160 }] },
  { id: 'testimonial', group: 'Engage', name: 'Client review', about: 'A real client\'s words, shared with their permission.', layout: 'quote', writes: 'agent', plain: true,
    fields: [{ key: 'quote', label: 'What they said', kind: 'long', required: true, max: 280, hint: 'Use their words exactly. Only post a review the client has agreed to share.' }, { key: 'client', label: 'Who said it', kind: 'text', required: true, max: 40, hint: 'A first name or initials is enough.' }] },
  { id: 'statement', group: 'Engage', name: 'Bold line', about: 'A few words in large type over a listing photo.', layout: 'card', writes: 'model',
    fields: [{ key: 'line', label: 'Your line (optional)', kind: 'text', max: 40, hint: 'Leave empty and Shebly will suggest one.' }] },
];
/** The templates this product offers. */
const offered = () => (isFashion() ? FASHION_TEMPLATES : TEMPLATES);
export const SOCIAL_FORMATS = ['post', 'story', 'facebook'];
export const socialTemplate = (templateId: string) => offered().find((t) => t.id === templateId);
export const templateCatalogue = () => offered().map(({ id, group, name, about, layout, fields, minPhotos, writes }) => ({ id, group, name, about, layout, fields, minPhotos: minPhotos ?? 1, writes }));

// ---------- what goes on the image ----------
export interface Content { eyebrow: string; headline: string; body: string; bullets: string[]; stats: { value: string; label: string }[]; options: [string, string] | null; footer: string; caption: string; alt: string }
export type Usage = { tier: string; inTokens: number; outTokens: number; costUsd: number } | null;
export const money = (n?: number) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '');
export const where = (f: Facts) => [f.city, f.state].filter(Boolean).join(', ');
export const statLine = (f: Facts) => [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${f.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
export const clean = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Text the model writes is checked the same way wherever it lands: no figures, no promises about people. */
const RISKY = /\d|%|\$|guarantee|always|never fails|safe neighbou?rhood|perfect for (families|couples|singles)|ideal for (families|couples|singles)/i;
const RULES = 'You write short Instagram graphics for a US real estate agent. Be practical and plain. Do not use any numbers, percentages, statistics, prices, rates or dates. Do not give legal, tax or lending advice, and never promise an outcome. Never describe who should live in a home or what kind of neighbourhood it is (fair housing). No emoji, no hashtags.';

const inputSchema = z.record(z.unknown()).default({});
/** Rows of two short values typed by the agent, such as a number and what it measures. */
export function pairs(raw: unknown, pair: NonNullable<Field['pair']>, what: string) {
  const parsed = z.array(z.object({ value: z.string().trim().min(1).max(pair.aMax), label: z.string().trim().min(1).max(pair.bMax) })).min(1).max(pair.rows).safeParse(raw);
  if (!parsed.success) throw new HttpError(422, what);
  return parsed.data;
}
const MAINTENANCE = ['Test smoke and carbon monoxide alarms', 'Replace or clean HVAC filters', 'Check gutters and downspouts', 'Look for drafts around doors and windows', 'Walk the outside and note anything that changed'];

/** Five seasonal jobs for the month, from the model when it is available and stays within the rules. */
export async function maintenanceList(month: string): Promise<{ bullets: string[]; caption: string; usage: Usage }> {
  const plain = { bullets: MAINTENANCE, caption: `Your ${month} home maintenance checklist. Save this one for the weekend.`, usage: null as Usage };
  if (!aiEnabled()) return plain;
  const r = await completeJson({ tier: 'fast', system: RULES, task: `Write five short seasonal home maintenance jobs for ${month} as {"bullets":[...5 items, each under 70 characters], "caption": one or two sentences}.`, data: { month },
    schema: z.object({ bullets: z.array(z.string().min(8).max(70)).length(5), caption: z.string().min(20).max(400) }), maxTokens: 500 });
  const usage = r ? { tier: r.tier, inTokens: r.inTokens, outTokens: r.outTokens, costUsd: r.costUsd } : null;
  if (!r || RISKY.test([...r.data.bullets, r.data.caption].join(' '))) return { ...plain, usage };
  return { bullets: r.data.bullets.map((b) => clean(b, 70)), caption: clean(r.data.caption, 400), usage };
}

async function writeCopy(t: Template, inputs: Record<string, unknown>, facts: Facts, agent: string): Promise<{ content: Content; usage: Usage }> {
  const addr = facts.address ?? 'This home', place = where(facts), ask = 'Message me for details.';
  const base: Content = { eyebrow: '', headline: '', body: '', bullets: [], stats: [], options: null, footer: agent, caption: '', alt: `Graphic about ${addr}.` };
  const need = (key: string, what: string, max = 240) => { const v = clean(inputs[key], max); if (!v) throw new HttpError(422, `Add ${what}.`); return v; };
  let usage: Usage = null;
  switch (t.id) {
    case 'just_listed':
      return { usage, content: { ...base, eyebrow: 'Just listed', headline: addr, body: [place, money(facts.price)].filter(Boolean).join(' · '), footer: statLine(facts), caption: `Just listed: ${addr}${place ? ` in ${place}` : ''}.${facts.price ? ` Offered at ${money(facts.price)}.` : ''} ${ask}`, alt: `Just listed announcement for ${addr}.` } };
    case 'open_house': {
      const day = DateTime.fromISO(String(inputs.date ?? '')), from = DateTime.fromISO(`2000-01-01T${String(inputs.start ?? '')}`), to = DateTime.fromISO(`2000-01-01T${String(inputs.end ?? '')}`);
      if (!day.isValid || !from.isValid || !to.isValid) throw new HttpError(422, 'Add the date and the start and end times of the open house.');
      if (to <= from) throw new HttpError(422, 'The open house must end after it starts.');
      const date = day.toFormat('cccc, LLLL d'), hours = `${from.toFormat('h:mm')}–${to.toFormat('h:mm a')}`, when = `${date}, ${hours}`;
      return { usage, content: { ...base, eyebrow: 'Open house', headline: date, body: `${hours} · ${addr}`, footer: [money(facts.price), statLine(facts)].filter(Boolean).join(' · '), caption: `Open house at ${addr}${place ? ` in ${place}` : ''}: ${when}. Come see it in person. ${ask}`, alt: `Open house announcement for ${addr}.` } };
    }
    case 'new_price':
      if (!facts.price) throw new HttpError(422, 'Add the price to the listing first.');
      return { usage, content: { ...base, eyebrow: 'New price', headline: money(facts.price), body: addr, footer: statLine(facts), caption: `New price for ${addr}${place ? ` in ${place}` : ''}: ${money(facts.price)}. ${ask}`, alt: `New price announcement for ${addr}.` } };
    case 'under_contract':
      return { usage, content: { ...base, eyebrow: 'Under contract', headline: addr, body: place, footer: statLine(facts), caption: `${addr} is under contract. Thinking about a move of your own? ${ask}`, alt: `Under contract announcement for ${addr}.` } };
    case 'sold':
      return { usage, content: { ...base, eyebrow: 'Sold', headline: addr, body: place, footer: 'Thinking of selling? Message me.', caption: `Sold: ${addr}${place ? ` in ${place}` : ''}. Congratulations to my clients. If you are thinking of selling, message me and I will walk you through what it takes.`, alt: `Sold announcement for ${addr}.` } };
    case 'home_facts': {
      const stats = [facts.price && { value: money(facts.price), label: 'Price' }, facts.beds && { value: String(facts.beds), label: facts.beds === 1 ? 'Bedroom' : 'Bedrooms' }, facts.baths && { value: String(facts.baths), label: facts.baths === 1 ? 'Bathroom' : 'Bathrooms' }, facts.sqft && { value: facts.sqft.toLocaleString('en-US'), label: 'Square feet' }].filter(Boolean) as Content['stats'];
      if (stats.length < 2) throw new HttpError(422, 'Add the price, bedrooms, bathrooms or size to the listing first.');
      return { usage, content: { ...base, eyebrow: 'At a glance', headline: addr, body: place, stats, caption: `${addr}${place ? `, ${place}` : ''} at a glance. ${ask}`, alt: `Key facts for ${addr}.` } };
    }
    case 'photo_tour':
      return { usage, content: { ...base, headline: addr, body: [place, money(facts.price)].filter(Boolean).join(' · '), caption: `A look around ${addr}${place ? ` in ${place}` : ''}. ${ask}`, alt: `Photo collage of ${addr}.` } };
    case 'did_you_know': {
      const fact = need('fact', 'your fact');
      return { usage, content: { ...base, eyebrow: 'Did you know?', headline: fact, caption: `Did you know? ${fact} Questions about buying or selling? Message me.`, alt: 'A real estate fact.' } };
    }
    case 'big_number': {
      const number = need('number', 'the number', 8), meaning = need('meaning', 'what the number means', 80), source = need('source', 'where the number comes from', 60);
      return { usage, content: { ...base, eyebrow: 'By the numbers', headline: number, body: meaning, bullets: [`Source: ${source}`], caption: `${number} ${meaning}. Source: ${source}. Want to know what this means for you? Message me.`, alt: `A statistic: ${number} ${meaning}.` } };
    }
    case 'question': {
      const q = need('question', 'your question');
      return { usage, content: { ...base, eyebrow: 'Tell me below', headline: q, caption: `${q} Tell me in the comments.`, alt: 'A question for followers.' } };
    }
    case 'local_spot': {
      const name = need('name', 'the name of the place', 50), what = need('what', 'what the place is', 40), why = clean(inputs.why, 160);
      return { usage, content: { ...base, eyebrow: 'Discover local', headline: name, body: why || what, bullets: why ? [what] : [], caption: `Local favorite: ${name}. ${why ? `${why} ` : ''}What is your go-to spot nearby? Tell me below.`, alt: `A local recommendation: ${name}.` } };
    }
    case 'testimonial': {
      const quote = need('quote', 'what your client said', 280).replace(/^["“”]+|["“”]+$/g, ''), client = need('client', 'who said it', 40);
      return { usage, content: { ...base, eyebrow: 'Kind words', headline: quote, body: client, caption: `Kind words from ${client}. Thank you for trusting me with your move. Thinking about yours? Message me.`, alt: `A client review from ${client}.` } };
    }
    case 'would_you_rather': {
      const a = need('a', 'option A'), b = need('b', 'option B');
      return { usage, content: { ...base, eyebrow: 'Comment A or B', headline: 'Would you rather…', options: [a, b], caption: `Would you rather: ${a}, or ${b}? Comment A or B.`, alt: `A would-you-rather question: ${a} or ${b}.` } };
    }
    case 'market_update': {
      const area = need('area', 'the area'), stats = pairs(inputs.stats, NUMBERS, 'Add between one and six numbers, each with a short label.');
      return { usage, content: { ...base, eyebrow: `${DateTime.now().toFormat('LLLL yyyy')}`, headline: `${area} market update`, stats, caption: `Here is the latest on the ${area} market. Message me for what it means for your home or your search.`, alt: `Market numbers for ${area}.` } };
    }
    case 'maintenance': {
      const month = clean(inputs.month, 12) || DateTime.now().toFormat('LLLL'), list = await maintenanceList(month);
      return { usage: list.usage, content: { ...base, eyebrow: month, headline: 'Home maintenance checklist', bullets: list.bullets, caption: list.caption, alt: `A home maintenance checklist for ${month}.` } };
    }
  }
  // The rest are written by the model, within tight rules, with a plain fallback when it is unavailable or strays.
  const audience = clean(inputs.audience, 10) || 'Buyers', topic = clean(inputs.topic, 80), line = clean(inputs.line, 40);
  const reasonsTopic = REASONS[topic] ? topic : Object.keys(REASONS)[0];
  const fallback: Record<string, Content> = {
    tip: { ...base, eyebrow: `${audience === 'Sellers' ? 'Seller' : 'Buyer'} tip`, headline: audience === 'Sellers' ? 'First impressions start at the curb' : 'Get pre-approved before you tour', body: audience === 'Sellers' ? 'Tidy the entry, clear the walkway and replace tired bulbs. Small jobs done before photos make the whole listing look cared for.' : 'A pre-approval tells you what you can comfortably spend and shows sellers you are ready when the right home appears.', caption: `${audience === 'Sellers' ? 'Seller' : 'Buyer'} tip. Questions about your own plans? Message me.`, alt: `A tip for home ${audience.toLowerCase()}.` },
    myth_fact: { ...base, eyebrow: 'Myth or fact?', headline: 'Looking at homes is the first step to buying one.', options: ['Myth', 'Fact'], caption: 'Myth or fact? Comment A or B. Answer: myth. The first step is knowing your budget, which usually means talking to a lender before you tour. Message me and I will point you to where to start.', alt: 'A myth or fact question about buying a home.' },
    reasons: { ...base, eyebrow: 'Five', headline: reasonsTopic, bullets: REASONS[reasonsTopic], caption: `${reasonsTopic}. Which one matters most to you? Tell me below.`, alt: `A list: ${reasonsTopic.toLowerCase()}.` },
    statement: { ...base, headline: line || 'Home is where your story starts', caption: `${line || 'Home is where your story starts'}. Ready when you are. Message me.`, alt: 'A short line in large type over a home photo.' },
  };
  if (!aiEnabled() || (t.id === 'statement' && line)) return { usage, content: fallback[t.id] };
  const shape = t.id === 'reasons' ? z.object({ bullets: z.array(z.string().min(8).max(60)).length(5) })
    : t.id === 'myth_fact' ? z.object({ statement: z.string().min(15).max(110), answer: z.enum(['Myth', 'Fact']), why: z.string().min(20).max(260) })
    : t.id === 'statement' ? z.object({ line: z.string().min(6).max(40) })
    : z.object({ headline: z.string().min(8).max(60), body: z.string().min(40).max(230), caption: z.string().min(20).max(400) });
  const r = await completeJson({
    tier: 'fast', system: RULES,
    task: t.id === 'reasons' ? `Write five short points for a list titled "${reasonsTopic}" as {"bullets":[...5 items, each under 60 characters]}. No claims about money made or saved.`
      : t.id === 'myth_fact' ? `Write one widely held belief about buying or selling a home${topic ? ` on the topic "${topic}"` : ''} for followers to vote on, as {"statement": the belief in one sentence, "answer": "Myth" or "Fact", "why": one or two sentences explaining the answer}.`
      : t.id === 'statement' ? 'Write one warm, lightly playful line of at most six words about home or moving, for large type over a photo, as {"line": "..."}. No claims.'
      : `Write one practical tip for home ${audience.toLowerCase()}${topic ? ` about "${topic}"` : ''} as {"headline": under 60 characters, "body": two short sentences, "caption": one or two sentences that end by inviting a message}.`,
    data: { audience, topic }, schema: shape as z.ZodType<any>, maxTokens: 500,
  });
  if (r) usage = { tier: r.tier, inTokens: r.inTokens, outTokens: r.outTokens, costUsd: r.costUsd };
  const d: any = r?.data;
  const texts = d ? [d.headline, d.body, d.statement, d.why, d.caption, d.line, ...(d.bullets ?? [])].filter(Boolean).join(' ') : '';
  if (!d || RISKY.test(texts)) return { usage, content: fallback[t.id] };
  if (t.id === 'reasons') return { usage, content: { ...fallback.reasons, bullets: d.bullets.map((b: string) => clean(b, 60)) } };
  if (t.id === 'statement') { const l = clean(d.line, 40).replace(/[.]$/, ''); return { usage, content: { ...fallback.statement, headline: l, caption: `${l}. Ready when you are. Message me.` } }; }
  if (t.id === 'myth_fact') return { usage, content: { ...fallback.myth_fact, headline: clean(d.statement, 110), caption: `Myth or fact? Comment A or B. Answer: ${String(d.answer).toLowerCase()}. ${clean(d.why, 260)} Message me with your questions.` } };
  return { usage, content: { ...fallback.tip, headline: clean(d.headline, 60), body: clean(d.body, 230), caption: clean(d.caption, 400) } };
}

// ---------- how it is drawn ----------
export function themeOf(preset: Preset, brand: Brand): Theme {
  return { ink: '#1b1b1a', paper: '#fbf9f4', soft: '#6a665d', line: '#ddd7cb', accent: /^#[0-9a-fA-F]{6}$/.test(brand.color ?? '') ? brand.color! : '#1f3a34',
    head: preset.params.headlineFont, headWeight: preset.params.headlineWeight, body: preset.params.bodyFont };
}

/** Draws one template at one size. Every layout works from the sheet's own height, so a post, a story and a Facebook image share it. */
export function drawSocial(t: Template, c: Content, f: Format, preset: Preset, brand: Brand, photoIds: string[], ws: string, title: string) {
  const ros = { template: t.id, size: f.id };
  if (t.layout === 'photo' && f.id !== 'facebook') {
    const d = buildDesign({ title, preset, brand, photoUrl: (a) => assetUrl(ws, a), story: f.id === 'story', slides: [{ photoAssetId: photoIds[0] ?? null, eyebrow: c.eyebrow, headline: c.headline, sub: c.body, footer: c.footer }] });
    return { ...d, ros: { ...d.ros, auto: false, ...ros } };
  }
  const th = themeOf(preset, brand), s = new Sheet(f, th, (a) => assetUrl(ws, a));
  // A story is seen full-screen on a phone, so its type is set a little larger; a Facebook image is shorter, so smaller.
  const { w, h, top: T, bottom: B } = s, z = h < 1000 ? 0.78 : f.id === 'story' ? 1.12 : 1, m = 96;
  const pic = t.plain ? [] : photoIds;
  const sign = (y: number, color = th.soft) => { if (c.footer) s.text('Agent', c.footer, m, y, w - m * 2, 30 * z, { weight: 700, color, align: 'center', letterSpacing: 1 }); };
  const base = (y: number) => { s.rect('Rule', m, y, w - m * 2, 2, th.line); s.text('Agent', c.footer, m, y + 30 * z, w - m * 2, 30 * z, { weight: 700, color: th.soft }); };

  if (t.layout === 'photo') {
    s.photo(pic[0], 0, 0, w, h); s.shade(0, h * 0.25, w, h * 0.75);
    const fl = s.flow(64, w - 128), tw = Math.min(w - 128, c.eyebrow.length * 17 + 60);
    if (c.eyebrow) fl.box(50, (y) => { s.rect('Tag', 64, y, tw, 50, '#fffaf2', { corner: 25, caption: { text: c.eyebrow.toUpperCase(), font: th.body, size: 21, weight: 700, color: '#1a1a1a', align: 'center', letterSpacing: 3 } }); }).gap(22);
    fl.head('Headline', c.headline, 72, { color: '#fffaf2' }).gap(10).text('Details', c.body, 32, { color: '#fffaf2' }).gap(26)
      .box(2, (y) => { s.rect('Rule', 64, y, w - 128, 2, '#fffaf2', { opacity: 0.5 }); }).gap(20)
      .box(40, (y) => { s.text('Agent', brand.displayName ?? '', 64, y, (w - 128) * 0.45, 28, { weight: 700, color: '#fffaf2' }); s.text('Footer', c.footer, 64 + (w - 128) * 0.4, y + 2, (w - 128) * 0.6, 25, { color: '#fffaf2', align: 'right' }); });
    fl.up(h - 56);
  } else if (t.layout === 'card') {
    // A paper card over the listing photo, as tall as its words need.
    s.photo(pic[0], 0, 0, w, h);
    s.rect('Shade', 0, 0, w, h, pic[0] ? '#14110d' : th.accent, { opacity: pic[0] ? 0.38 : 1 });
    const big = t.id === 'statement', size = (big ? 92 : c.headline.length > 110 ? 50 : c.headline.length > 60 ? 60 : 72) * z;
    const fl = s.flow(150, w - 300).gap(80 * z);
    if (c.eyebrow) fl.tag(c.eyebrow, 26 * z, { align: 'center' }).gap(34 * z);
    fl.head('Headline', c.headline, size, { align: 'center', lineHeight: 1.12 });
    if (c.body) fl.gap(30 * z).text('Details', c.body, 36 * z, { color: th.soft, align: 'center', lineHeight: 1.4 });
    if (c.bullets[0]) fl.gap(18 * z).text('Note', c.bullets[0], 26 * z, { color: th.soft, align: 'center', weight: 700 });
    fl.gap(44 * z).rule(80, 4, 'center').gap(34 * z).text('Agent', c.footer, 30 * z, { weight: 700, color: th.soft, align: 'center', letterSpacing: 1 }).gap(70 * z);
    const y0 = T + Math.max(40, (B - T - fl.height) / 2);
    s.rect('Card', 84, y0, w - 168, fl.height, th.paper, { corner: 28 });
    fl.at(y0);
  } else if (t.layout === 'list' || t.layout === 'stats') {
    const ph = Math.round(f.id === 'story' ? 660 : h * (h < 1000 ? 0.24 : 0.3));
    s.rect('Paper', 0, 0, w, h, th.paper); s.photo(pic[0], 0, 0, w, ph);
    const fl = s.flow(m, w - m * 2).tag(c.eyebrow, 24 * z).gap(14 * z).head('Headline', c.headline, 66 * z, { lineHeight: 1.08 });
    if (t.layout === 'list') { fl.gap(36 * z).bullets(c.bullets, 38 * z, { gap: 20 * z }).at(ph + 62 * z); }
    else {
      if (c.body) fl.gap(8 * z).text('Details', c.body, 32 * z, { color: th.soft });
      const y0 = fl.at(ph + 56 * z) + 44 * z, y1 = B - 170 * z, n = c.stats.length;
      const cols = h < 1000 ? Math.min(n, n <= 4 ? 4 : 3) : n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), gap = 20, cw = (w - m * 2 - gap * (cols - 1)) / cols, ch = Math.min(210 * Math.max(1, z), (y1 - y0 - gap * (rows - 1)) / rows);
      c.stats.forEach((st, i) => {
        const x = m + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + gap), vs = Math.min(st.value.length > 8 ? 50 : 66, ch * 0.34, cw * 1.8 / Math.max(4, st.value.length));
        s.rect(`Cell ${i + 1}`, x, y, cw, ch, '#ffffff', { corner: 18, stroke: th.line, strokeWidth: 2 });
        s.head(`Number ${i + 1}`, st.value, x + 12, y + ch / 2 - vs * 0.95, cw - 24, vs, { weight: 700, align: 'center', lineHeight: 1.05 });
        s.text(`Label ${i + 1}`, st.label.toUpperCase(), x + 12, y + ch / 2 + vs * 0.3, cw - 24, Math.min(22, ch * 0.12), { color: th.soft, weight: 700, align: 'center', letterSpacing: 2, lineHeight: 1.25 });
      });
    }
    base(B - 140 * z);
  } else if (t.layout === 'collage') {
    s.rect('Paper', 0, 0, w, h, th.paper);
    const ids = [...pic, ...pic].slice(0, 4), g = 12, gh = B - 300 * z, r1 = Math.round(gh * 0.6);
    s.photo(ids[0], 0, 0, w * 0.59, r1); s.photo(ids[1], w * 0.59 + g, 0, w * 0.41 - g, r1); s.photo(ids[2], 0, r1 + g, w * 0.4, gh - r1 - g); s.photo(ids[3], w * 0.4 + g, r1 + g, w * 0.6 - g, gh - r1 - g);
    const fl = s.flow(72, w - 144).head('Headline', c.headline, 58 * z, { align: 'center', lineHeight: 1.08 });
    if (c.body) fl.gap(10).text('Details', c.body, 32 * z, { color: th.soft, align: 'center' });
    fl.gap(30 * z).text('Agent', c.footer, 28 * z, { weight: 700, color: th.soft, align: 'center', letterSpacing: 1 }).center(gh, B);
  } else if (t.layout === 'choice') {
    // Two choices, each a labelled band. With photos they sit over the photos; without, on the brand colour.
    s.rect('Paper', 0, 0, w, h, th.paper);
    const y0 = s.flow(m, w - m * 2).tag(c.eyebrow, 26 * z, { align: 'center' }).gap(18 * z).head('Headline', c.headline, (c.headline.length > 60 ? 46 : 60) * z, { align: 'center', lineHeight: 1.12 }).at(T + 80 * z) + 40 * z;
    const y1 = B - 120 * z, band = (y1 - y0 - 16) / 2;
    (c.options ?? ['A', 'B']).forEach((o, i) => {
      const y = y0 + i * (band + 16), pid = t.id === 'would_you_rather' ? pic[i] : undefined, light = Boolean(pid) || i === 0, d = 84 * z;
      if (pid) { s.photo(pid, 60, y, w - 120, band); s.rect(`Shade ${i + 1}`, 60, y, w - 120, band, '#14110d', { opacity: 0.55 }); }
      else s.rect(`Band ${i + 1}`, 60, y, w - 120, band, i === 0 ? th.accent : '#ffffff', { corner: 24, ...(i === 1 ? { stroke: th.line, strokeWidth: 2 } : {}) });
      s.rect(`Badge ${i + 1}`, 100, y + 36 * z, d, d, light ? '#ffffff' : th.accent, { corner: d / 2, caption: { text: i === 0 ? 'A' : 'B', font: th.body, size: 40 * z, weight: 800, color: light ? th.ink : '#ffffff', align: 'center' } });
      const os = 64 * z; s.head(`Option ${i + 1}`, o, 110, y + band / 2 - s.measure(o, os, w - 220, th.head, 1.1) / 2 + 10 * z, w - 220, os, { color: light ? '#ffffff' : th.ink, align: 'center' });
    });
    sign(B - 84 * z);
  } else if (t.layout === 'number') {
    // One figure inside a ring, with what it measures and where it comes from underneath.
    s.rect('Paper', 0, 0, w, h, th.paper);
    const d = 430 * z, ns = Math.min(170, 620 / Math.max(3, c.headline.length)) * z;
    s.flow(m, w - m * 2).tag(c.eyebrow, 26 * z, { align: 'center' }).gap(44 * z)
      .box(d, (y) => { s.circle('Ring', (w - d) / 2, y, d, '#ffffff', { stroke: th.accent, strokeWidth: 22 * z }); s.head('Number', c.headline, (w - d) / 2 + 30, y + d / 2 - ns * 0.62, d - 60, ns, { weight: 700, align: 'center', lineHeight: 1 }); })
      .gap(46 * z).head('Meaning', c.body, 50 * z, { align: 'center', lineHeight: 1.15 }).gap(22 * z).text('Source', c.bullets[0] ?? '', 24 * z, { color: th.soft, align: 'center' })
      .gap(40 * z).rule(80, 4, 'center').gap(30 * z).text('Agent', c.footer, 30 * z, { weight: 700, color: th.soft, align: 'center', letterSpacing: 1 }).center(T + 40, B - 40);
  } else {
    // A client's words, set large, with their name.
    s.rect('Paper', 0, 0, w, h, th.paper); s.rect('Bar', 0, 0, w, 18, th.accent);
    const qs = (c.headline.length > 200 ? 40 : c.headline.length > 120 ? 48 : 58) * z;
    s.flow(130, w - 260).text('Mark', '“', 230 * z, { font: 'DM Serif Text', color: th.accent, align: 'center', lineHeight: 0.62 }).gap(8 * z).tag(c.eyebrow, 24 * z, { align: 'center' }).gap(30 * z)
      .head('Quote', c.headline, qs, { align: 'center', lineHeight: 1.22 }).gap(40 * z).rule(80, 4, 'center').gap(26 * z).text('Client', c.body, 34 * z, { weight: 700, align: 'center' })
      .gap(60 * z).text('Agent', c.footer, 26 * z, { color: th.soft, align: 'center', letterSpacing: 1 }).center(T + 40, B - 40);
  }
  return finish(title, f, [s.page()], ros);
}

/** What a template needs from the listing, checked the same way for a post and for a downloadable design. */
export async function loadListing(ws: string, listingId: string, minPhotos: number) {
  return withWorkspace(ws, async (db) => {
    const l = await one(db, 'select l.id, l.title, l.status, l.current_revision_id, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [listingId]);
    if (!l) throw new HttpError(404, 'Listing not found.');
    if (l.status !== 'verified') throw new HttpError(409, 'Confirm the listing facts first, so the design can be checked against them.');
    const photos = (await many(db, `select id from assets where listing_id = $1 and kind = 'photo' and rights = 'agent_confirmed' order by position limit 6`, [listingId])).map((r) => r.id as string);
    if (photos.length < minPhotos) throw new HttpError(422, `This template needs ${minPhotos} confirmed listing ${minPhotos === 1 ? 'photo' : 'photos'}. Add ${minPhotos === 1 ? 'one' : 'more'} on the listing.`);
    return { l, facts: l.facts as Facts, photos };
  });
}
export const loadStyle = (ws: string) => withWorkspace(ws, async (db) => ({ brand: ((await one(db, 'select brand from workspaces limit 1'))?.brand ?? {}) as BrandInfo, preset: await activePreset(db) }));

/** Writes and draws a social template without saving it anywhere. */
export async function buildSocial(ws: string, listingId: string, templateId: string, rawInputs: unknown, formatId: string) {
  const t = socialTemplate(templateId), f = FORMATS[formatId];
  if (!t) throw new HttpError(404, 'That template does not exist.');
  if (!f || !SOCIAL_FORMATS.includes(formatId)) throw new HttpError(422, 'Choose Instagram post, Instagram story or Facebook post.');
  const ctx = { ...(await loadListing(ws, listingId, t.plain ? 0 : t.minPhotos ?? 1)), ...(await loadStyle(ws)) };
  const { content, usage } = await (isFashion() ? writeFashionCopy : writeCopy)(t, inputSchema.parse(rawInputs), ctx.facts, ctx.brand.displayName ?? '');
  // Fixed wording is said again in the brand's voice, when the brand has described one and the facts stay the same.
  if (content.caption && formatId !== 'story') content.caption = await inVoice(ws, content.caption, (c) => validateCaption(c, ctx.facts).ok);
  const check = validateCaption(content.caption, ctx.facts);
  if (!check.ok) throw new HttpError(422, check.warnings[0]);
  const title = `${ctx.l.title} · ${t.name}`;
  return { t, f, ctx, content, usage, warnings: check.warnings, title, design: drawSocial(t, content, f, ctx.preset, ctx.brand, ctx.photos, ws, title) };
}

/** Joins the listing's open review, or starts one of its own, and finds the next free place for an extra post. */
export async function joinReview(db: Db, ws: string, userId: string, listingId: string, revisionId: string, source: string) {
    // Join the listing's open review, or start one of its own.
    let run = await one(db, `select r.id, c.id as campaign_id from workflow_runs r join campaigns c on c.run_id = r.id
      where r.listing_id = $1 and r.status in ('needs_review','scheduled','needs_attention') and c.listing_revision_id = $2 order by r.created_at desc limit 1`, [listingId, revisionId]);
    if (!run) {
      const n = await one(db, `select count(*)::int as n from workflow_runs where listing_id = $1 and definition = 'own_media'`, [listingId]);
      const r = await one(db, `insert into workflow_runs(workspace_id, definition, trigger_key, listing_id, status, stage, next_action, created_by)
        values ($1,'own_media',$2,$3,'needs_review','review','Review and schedule your post',$4) returning id`, [ws, `own:${listingId}:${n.n + 1}`, listingId, userId]);
      const c = await one(db, 'insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,$5) returning id', [ws, r.id, listingId, revisionId, { goal: 'Posts from templates', source: 'template' }]);
      await audit(db, ws, { type: 'user', id: userId }, 'run.created', r.id, { listingId, template: source });
      run = { id: r.id, campaign_id: c.id };
    }
    const taken = (await many(db, 'select slot from post_versions where campaign_id = $1 and is_current and slot >= 6', [run.campaign_id])).map((r) => r.slot as number);
    const slot = [6, 7, 8, 9].find((x) => !taken.includes(x));
    if (!slot) throw new HttpError(409, 'This review already has four extra posts. Schedule or remove one first.');
    return { run: run as { id: string; campaign_id: string }, slot };
}

/** Makes one post or story from a template for a confirmed listing and puts it in that listing's review. */
export async function createFromTemplate(ws: string, userId: string, listingId: string, templateId: string, rawInputs: unknown, formatId = 'post') {
  if (formatId !== 'post' && formatId !== 'story') throw new HttpError(422, 'Only an Instagram post or story goes to review.');
  const { t, ctx, content, usage, warnings, design } = await buildSocial(ws, listingId, templateId, rawInputs, formatId);
  const made = await withWorkspace(ws, async (db) => {
    const { run, slot } = await joinReview(db, ws, userId, listingId, ctx.l.current_revision_id, t.id);
    const doc = { template: 'feature', slides: [{ photoAssetId: t.plain ? null : ctx.photos[0] ?? null, eyebrow: content.eyebrow, headline: content.headline.slice(0, 80), sub: content.body.slice(0, 90), footer: content.footer }] };
    const p = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, warnings, created_by, design)
      values ($1,$2,$3,(select coalesce(max(version), 0) + 1 from post_versions where campaign_id = $2 and slot = $3),$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ws, run.campaign_id, slot, formatId === 'story' ? 'story' : 'photo', content.caption, content.alt, doc, warnings, userId, design]);
    if (usage) await recordUsage(db, ws, { runId: run.id, stage: 'template_copy', kind: `model_${usage.tier}`, units: usage.inTokens + usage.outTokens, costUsd: usage.costUsd });
    await audit(db, ws, { type: 'user', id: userId }, 'post.template_added', p.id, { template: t.id, size: formatId });
    await emit(db, ws, 'run.updated', { runId: run.id, status: 'needs_review' }, { runId: run.id });
    return { runId: run.id as string, postId: p.id as string, slot };
  });
  await renderPostVersion(ws, made.postId, made.runId);
  await withWorkspace(ws, async (db) => { const { refreshRunStatus } = await import('./runs.js'); await refreshRunStatus(db, ws, made.runId); });
  return { ...made, template: t.id, size: formatId, caption: content.caption, wroteBy: usage ? 'model' : t.writes === 'model' ? 'fallback' : t.writes };
}

// Post templates: kinds of post an agent makes again and again (open house, new price, a tip, a market snapshot).
// Each one is an original layout drawn in the workspace's own style. Shebly fills it from the confirmed listing and
// from what the agent types in; numbers come only from those two places, never from the model.
import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { audit, emit, many, one, withWorkspace } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import type { Brand } from '../lib/render.js';
import { recordUsage } from '../lib/usage.js';
import { assetUrl, renderPostVersion, validateCaption } from './campaign.js';
import { buildDesign, estimateLines, H, W, type Preset } from './design.js';
import type { Facts } from './listings.js';
import { activePreset } from './presets.js';

type Layout = 'photo' | 'card' | 'list' | 'stats' | 'collage' | 'choice';
interface Field { key: string; label: string; kind: 'text' | 'long' | 'date' | 'time' | 'choice' | 'stats'; required?: boolean; options?: string[]; hint?: string; max?: number }
export interface Template { id: string; group: 'Listing' | 'Teach' | 'Engage'; name: string; about: string; layout: Layout; fields: Field[]; minPhotos?: number; writes: 'facts' | 'model' | 'agent' }

export const TEMPLATES: Template[] = [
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
  { id: 'market_update', group: 'Teach', name: 'Market update', about: 'Your own market numbers in a grid.', layout: 'stats', writes: 'agent',
    fields: [{ key: 'area', label: 'Area', kind: 'text', required: true, max: 40, hint: 'For example: Decatur, GA' }, { key: 'stats', label: 'Numbers', kind: 'stats', required: true, hint: 'Up to six. For example 28 · Average days on market' }] },
  { id: 'maintenance', group: 'Teach', name: 'Home maintenance checklist', about: 'Five seasonal jobs for homeowners.', layout: 'list', writes: 'model',
    fields: [{ key: 'month', label: 'Month', kind: 'choice', options: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] }] },
  { id: 'would_you_rather', group: 'Engage', name: 'Would you rather', about: 'Two options over two of the listing photos.', layout: 'choice', writes: 'agent', minPhotos: 2,
    fields: [{ key: 'a', label: 'Option A', kind: 'text', required: true, max: 60 }, { key: 'b', label: 'Option B', kind: 'text', required: true, max: 60 }] },
  { id: 'question', group: 'Engage', name: 'Question', about: 'One short question to start a conversation.', layout: 'card', writes: 'agent',
    fields: [{ key: 'question', label: 'Your question', kind: 'text', required: true, max: 80, hint: 'For example: Are you ready to buy this year?' }] },
];
const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));
export const templateCatalogue = () => TEMPLATES.map(({ id, group, name, about, layout, fields, minPhotos, writes }) => ({ id, group, name, about, layout, fields, minPhotos: minPhotos ?? 1, writes }));

// ---------- what goes on the image ----------
interface Content { eyebrow: string; headline: string; body: string; bullets: string[]; stats: { value: string; label: string }[]; options: [string, string] | null; footer: string; caption: string; alt: string }
const money = (n?: number) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '');
const where = (f: Facts) => [f.city, f.state].filter(Boolean).join(', ');
const statLine = (f: Facts) => [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${f.sqft.toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
const clean = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Text the model writes is checked the same way wherever it lands: no figures, no promises about people. */
const RISKY = /\d|%|\$|guarantee|always|never fails|safe neighbou?rhood|perfect for (families|couples|singles)|ideal for (families|couples|singles)/i;

const inputSchema = z.record(z.unknown()).default({});
const statsInput = z.array(z.object({ value: z.string().trim().min(1).max(12), label: z.string().trim().min(1).max(40) })).min(1).max(6);

async function writeCopy(t: Template, inputs: Record<string, unknown>, facts: Facts, agent: string): Promise<{ content: Content; usage: { tier: string; inTokens: number; outTokens: number; costUsd: number } | null }> {
  const addr = facts.address ?? 'This home', place = where(facts), ask = 'Message me for details.';
  const base: Content = { eyebrow: '', headline: '', body: '', bullets: [], stats: [], options: null, footer: agent, caption: '', alt: `Graphic about ${addr}.` };
  const need = (key: string, what: string) => { const v = clean(inputs[key], 240); if (!v) throw new HttpError(422, `Add ${what}.`); return v; };
  let usage = null;
  switch (t.id) {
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
    case 'question': {
      const q = need('question', 'your question');
      return { usage, content: { ...base, eyebrow: 'Tell me below', headline: q, caption: `${q} Tell me in the comments.`, alt: 'A question for followers.' } };
    }
    case 'would_you_rather': {
      const a = need('a', 'option A'), b = need('b', 'option B');
      return { usage, content: { ...base, eyebrow: 'Comment A or B', headline: 'Would you rather…', options: [a, b], caption: `Would you rather: ${a}, or ${b}? Comment A or B.`, alt: `A would-you-rather question: ${a} or ${b}.` } };
    }
    case 'market_update': {
      const area = need('area', 'the area'), parsed = statsInput.safeParse(inputs.stats);
      if (!parsed.success) throw new HttpError(422, 'Add between one and six numbers, each with a short label.');
      return { usage, content: { ...base, eyebrow: `${DateTime.now().toFormat('LLLL yyyy')}`, headline: `${area} market update`, stats: parsed.data, caption: `Here is the latest on the ${area} market. Message me for what it means for your home or your search.`, alt: `Market numbers for ${area}.` } };
    }
  }
  // The rest are written by the model, within tight rules, with a plain fallback when it is unavailable or strays.
  const month = clean(inputs.month, 12) || DateTime.now().toFormat('LLLL'), audience = clean(inputs.audience, 10) || 'Buyers', topic = clean(inputs.topic, 80);
  const fallback: Record<string, Content> = {
    tip: { ...base, eyebrow: `${audience === 'Sellers' ? 'Seller' : 'Buyer'} tip`, headline: audience === 'Sellers' ? 'First impressions start at the curb' : 'Get pre-approved before you tour', body: audience === 'Sellers' ? 'Tidy the entry, clear the walkway and replace tired bulbs. Small jobs done before photos make the whole listing look cared for.' : 'A pre-approval tells you what you can comfortably spend and shows sellers you are ready when the right home appears.', caption: `${audience === 'Sellers' ? 'Seller' : 'Buyer'} tip. Questions about your own plans? Message me.`, alt: `A tip for home ${audience.toLowerCase()}.` },
    myth_fact: { ...base, eyebrow: 'Myth or fact?', headline: 'Looking at homes is the first step to buying one.', options: ['Myth', 'Fact'], caption: 'Myth or fact? Comment A or B. Answer: myth. The first step is knowing your budget, which usually means talking to a lender before you tour. Message me and I will point you to where to start.', alt: 'A myth or fact question about buying a home.' },
    maintenance: { ...base, eyebrow: month, headline: 'Home maintenance checklist', bullets: ['Test smoke and carbon monoxide alarms', 'Replace or clean HVAC filters', 'Check gutters and downspouts', 'Look for drafts around doors and windows', 'Walk the outside and note anything that changed'], caption: `Your ${month} home maintenance checklist. Save this one for the weekend.`, alt: `A home maintenance checklist for ${month}.` },
  };
  if (!aiEnabled()) return { usage, content: fallback[t.id] };
  const shape = t.id === 'maintenance' ? z.object({ bullets: z.array(z.string().min(8).max(70)).length(5), caption: z.string().min(20).max(400) })
    : t.id === 'myth_fact' ? z.object({ statement: z.string().min(15).max(110), answer: z.enum(['Myth', 'Fact']), why: z.string().min(20).max(260) })
    : z.object({ headline: z.string().min(8).max(60), body: z.string().min(40).max(230), caption: z.string().min(20).max(400) });
  const r = await completeJson({
    tier: 'fast',
    system: 'You write short Instagram graphics for a US real estate agent. Be practical and plain. Do not use any numbers, percentages, statistics, prices, rates or dates. Do not give legal, tax or lending advice, and never promise an outcome. Never describe who should live in a home or what kind of neighbourhood it is (fair housing). No emoji, no hashtags.',
    task: t.id === 'maintenance' ? `Write five short seasonal home maintenance jobs for ${month} as {"bullets":[...5 items, each under 70 characters], "caption": one or two sentences}.`
      : t.id === 'myth_fact' ? `Write one widely held belief about buying or selling a home${topic ? ` on the topic "${topic}"` : ''} for followers to vote on, as {"statement": the belief in one sentence, "answer": "Myth" or "Fact", "why": one or two sentences explaining the answer}.`
      : `Write one practical tip for home ${audience.toLowerCase()}${topic ? ` about "${topic}"` : ''} as {"headline": under 60 characters, "body": two short sentences, "caption": one or two sentences that end by inviting a message}.`,
    data: { audience, month, topic }, schema: shape as z.ZodType<any>, maxTokens: 500,
  });
  if (r) usage = { tier: r.tier, inTokens: r.inTokens, outTokens: r.outTokens, costUsd: r.costUsd };
  const d: any = r?.data;
  const texts = d ? [d.headline, d.body, d.statement, d.why, d.caption, ...(d.bullets ?? [])].filter(Boolean).join(' ') : '';
  if (!d || RISKY.test(texts)) return { usage, content: fallback[t.id] };
  if (t.id === 'maintenance') return { usage, content: { ...fallback.maintenance, bullets: d.bullets.map((b: string) => clean(b, 70)), caption: clean(d.caption, 400) } };
  if (t.id === 'myth_fact') return { usage, content: { ...fallback.myth_fact, headline: clean(d.statement, 110), caption: `Myth or fact? Comment A or B. Answer: ${String(d.answer).toLowerCase()}. ${clean(d.why, 260)} Message me with your questions.` } };
  return { usage, content: { ...fallback.tip, headline: clean(d.headline, 60), body: clean(d.body, 230), caption: clean(d.caption, 400) } };
}

// ---------- how it is drawn ----------
const id = () => randomUUID();
const serifs = ['Cormorant Garamond', 'DM Serif Text', 'Georgia'];
function draw(t: Template, c: Content, preset: Preset, brand: Brand, photoIds: string[], ws: string, title: string) {
  const p = preset.params;
  if (t.layout === 'photo') return buildDesign({ title, preset, brand, photoUrl: (a) => assetUrl(ws, a), slides: [{ photoAssetId: photoIds[0] ?? null, eyebrow: c.eyebrow, headline: c.headline, sub: c.body, footer: c.footer }] });
  const ink = '#1b1b1a', paper = '#fbf9f4', soft = '#6a665d', line = '#ddd7cb';
  const accent = /^#[0-9a-fA-F]{6}$/.test(brand.color ?? '') ? brand.color! : '#1f3a34';
  const els: any[] = [];
  const text = (label: string, value: string, x: number, y: number, w: number, size: number, o: Record<string, unknown> = {}) => {
    const font = (o.font as string) ?? p.bodyFont, lh = (o.lineHeight as number) ?? 1.25;
    const el = { id: id(), type: 'text', label, x, y, w, h: Math.round(size * lh * estimateLines(value, size, w, serifs.includes(font)) + 6), text: value, size, font, weight: 400, color: ink, align: 'left', lineHeight: lh, ...o, ros: { role: label.toLowerCase() } };
    els.push(el); return el;
  };
  const rect = (label: string, x: number, y: number, w: number, h: number, color: string, o: Record<string, unknown> = {}) => els.push({ id: id(), type: 'shape', kind: 'Rectangle', label, x, y, w, h, color, ...o, ros: { role: label.toLowerCase() } });
  const photo = (assetId: string | undefined, x: number, y: number, w: number, h: number, o: Record<string, unknown> = {}) => { if (assetId) els.push({ id: id(), type: 'image', x, y, w, h, src: assetUrl(ws, assetId), label: 'Listing photo', crop: { x: 0, y: 0, zoom: 1 }, ...o, ros: { role: 'photo', assetId } }); };
  const sign = (y: number, color = soft) => { if (c.footer) text('Agent', c.footer, 96, y, W - 192, 30, { weight: 700, color, align: 'center', letterSpacing: 1 }); };
  const eyebrow = (y: number, color = accent, align = 'center') => { if (c.eyebrow) text('Tag', c.eyebrow.toUpperCase(), 96, y, W - 192, 26, { weight: 700, color, align, letterSpacing: 5 }); };

  if (t.layout === 'card') {
    // A paper card over the listing photo: the words are the post.
    photo(photoIds[0], 0, 0, W, H);
    rect('Shade', 0, 0, W, H, '#14110d', { opacity: photoIds[0] ? 0.38 : 1 });
    // The card is as tall as its words need, and sits in the middle of the photo.
    const size = c.headline.length > 110 ? 50 : c.headline.length > 60 ? 60 : 72;
    const lines = (v: string, sz: number, w: number, font: string, lh: number) => Math.round(sz * lh * estimateLines(v, sz, w, serifs.includes(font)) + 6);
    const hh = lines(c.headline, size, W - 300, p.headlineFont, 1.12), bh = c.body ? lines(c.body, 36, W - 320, p.bodyFont, 1.4) + 36 : 0;
    const tall = 90 + (c.eyebrow ? 70 : 0) + hh + bh + 70 + (c.footer ? 76 : 0) + 70, top = Math.round((H - tall) / 2);
    rect('Card', 84, top, W - 168, tall, paper, { corner: 28 });
    let y = top + 90;
    if (c.eyebrow) { eyebrow(y); y += 70; }
    text('Headline', c.headline, 150, y, W - 300, size, { font: p.headlineFont, weight: p.headlineWeight, align: 'center', lineHeight: 1.12 }); y += hh;
    if (c.body) { text('Details', c.body, 160, y + 36, W - 320, 36, { color: soft, align: 'center', lineHeight: 1.4 }); y += bh; }
    rect('Rule', W / 2 - 40, y + 44, 80, 4, accent);
    sign(y + 84);
  } else if (t.layout === 'list') {
    rect('Paper', 0, 0, W, H, paper);
    photo(photoIds[0], 0, 0, W, 430);
    eyebrow(500, accent, 'left');
    const h = text('Headline', c.headline, 96, 548, W - 192, 68, { font: p.headlineFont, weight: p.headlineWeight, lineHeight: 1.08 });
    let y = h.y + h.h + 40;
    for (const [i, b] of c.bullets.entries()) { rect(`Mark ${i + 1}`, 96, y + 12, 22, 22, accent, { corner: 6 }); const line2 = text(`Item ${i + 1}`, b, 140, y, W - 236, 38, { lineHeight: 1.3 }); y = line2.y + line2.h + 22; }
    rect('Rule', 96, H - 150, W - 192, 2, line);
    text('Agent', c.footer, 96, H - 118, W - 192, 30, { weight: 700, color: soft });
  } else if (t.layout === 'stats') {
    rect('Paper', 0, 0, W, H, paper);
    photo(photoIds[0], 0, 0, W, 400);
    eyebrow(462, accent, 'left');
    const h = text('Headline', c.headline, 96, 510, W - 192, 64, { font: p.headlineFont, weight: p.headlineWeight, lineHeight: 1.08 });
    if (c.body) text('Details', c.body, 96, h.y + h.h + 10, W - 192, 32, { color: soft });
    const cols = c.stats.length <= 4 ? 2 : 3, gap = 20, cw = (W - 192 - gap * (cols - 1)) / cols, top = h.y + h.h + (c.body ? 92 : 50), rows = Math.ceil(c.stats.length / cols);
    const ch = Math.min(210, (H - 170 - top - gap * (rows - 1)) / rows);
    c.stats.forEach((s, i) => {
      const x = 96 + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ch + gap);
      rect(`Cell ${i + 1}`, x, y, cw, ch, '#ffffff', { corner: 18, stroke: line, strokeWidth: 2 });
      text(`Number ${i + 1}`, s.value, x + 16, y + ch / 2 - 62, cw - 32, s.value.length > 8 ? 50 : 66, { font: p.headlineFont, weight: 700, align: 'center', lineHeight: 1.05 });
      text(`Label ${i + 1}`, s.label.toUpperCase(), x + 16, y + ch / 2 + 22, cw - 32, 22, { color: soft, weight: 700, align: 'center', letterSpacing: 2, lineHeight: 1.25 });
    });
    rect('Rule', 96, H - 140, W - 192, 2, line);
    text('Agent', c.footer, 96, H - 108, W - 192, 30, { weight: 700, color: soft });
  } else if (t.layout === 'collage') {
    rect('Paper', 0, 0, W, H, paper);
    const ids = [...photoIds, ...photoIds].slice(0, 4), g = 12, top = 1040;
    photo(ids[0], 0, 0, 640, 620); photo(ids[1], 640 + g, 0, W - 640 - g, 620); photo(ids[2], 0, 620 + g, 430, top - 620 - g); photo(ids[3], 430 + g, 620 + g, W - 430 - g, top - 620 - g);
    const h = text('Headline', c.headline, 72, top + 50, W - 144, 58, { font: p.headlineFont, weight: p.headlineWeight, align: 'center', lineHeight: 1.08 });
    if (c.body) text('Details', c.body, 72, h.y + h.h + 12, W - 144, 32, { color: soft, align: 'center' });
    sign(H - 78);
  } else {
    // Two choices, each a labelled band. With photos they sit over the photos; without, on the brand colour.
    rect('Paper', 0, 0, W, H, paper);
    const band = 440, top = 320;
    eyebrow(86);
    text('Headline', c.headline, 96, 132, W - 192, c.headline.length > 60 ? 46 : 60, { font: p.headlineFont, weight: p.headlineWeight, align: 'center', lineHeight: 1.12 });
    (c.options ?? ['A', 'B']).forEach((o, i) => {
      const y = top + i * (band + 16), pid = t.id === 'would_you_rather' ? photoIds[i] : undefined;
      if (pid) { photo(pid, 60, y, W - 120, band, { corner: 24 }); rect(`Shade ${i + 1}`, 60, y, W - 120, band, '#14110d', { opacity: 0.55, corner: 24 }); }
      else rect(`Band ${i + 1}`, 60, y, W - 120, band, i === 0 ? accent : '#ffffff', { corner: 24, ...(i === 1 ? { stroke: line, strokeWidth: 2 } : {}) });
      const light = Boolean(pid) || i === 0;
      rect(`Badge ${i + 1}`, 100, y + 40, 84, 84, light ? '#ffffff' : accent, { corner: 42, caption: { text: i === 0 ? 'A' : 'B', font: p.bodyFont, size: 40, weight: 800, color: light ? ink : '#ffffff', align: 'center' } });
      text(`Option ${i + 1}`, o, 110, y + band / 2 - 20, W - 220, 64, { font: p.headlineFont, weight: p.headlineWeight, color: light ? '#ffffff' : ink, align: 'center', lineHeight: 1.1 });
    });
    sign(H - 84);
  }
  return { id: id(), title, width: W, height: H, format: 'Instagram portrait', updated: Date.now(), ros: { auto: false, template: t.id }, pages: [{ id: id(), background: paper, elements: els, ros: {} }] };
}

/** Makes one post from a template for a confirmed listing and puts it in that listing's review. */
export async function createFromTemplate(ws: string, userId: string, listingId: string, templateId: string, rawInputs: unknown) {
  const t = BY_ID.get(templateId);
  if (!t) throw new HttpError(404, 'That template does not exist.');
  const inputs = inputSchema.parse(rawInputs);
  const ctx = await withWorkspace(ws, async (db) => {
    const l = await one(db, 'select l.id, l.title, l.status, l.current_revision_id, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [listingId]);
    if (!l) throw new HttpError(404, 'Listing not found.');
    if (l.status !== 'verified') throw new HttpError(409, 'Confirm the listing facts first, so the post can be checked against them.');
    const photos = (await many(db, `select id from assets where listing_id = $1 and kind = 'photo' and rights = 'agent_confirmed' order by position limit 6`, [listingId])).map((r) => r.id as string);
    if (photos.length < (t.minPhotos ?? 1)) throw new HttpError(422, `This template needs ${t.minPhotos ?? 1} confirmed listing ${(t.minPhotos ?? 1) === 1 ? 'photo' : 'photos'}. Add ${(t.minPhotos ?? 1) === 1 ? 'one' : 'more'} on the listing.`);
    const w = await one(db, 'select brand from workspaces limit 1');
    return { l, facts: l.facts as Facts, photos, brand: (w?.brand ?? {}) as Brand & { displayName?: string }, preset: await activePreset(db) };
  });
  const { content, usage } = await writeCopy(t, inputs, ctx.facts, ctx.brand.displayName ?? '');
  const design = draw(t, content, ctx.preset, ctx.brand, ctx.photos, ws, `${ctx.l.title} · ${t.name}`);
  const check = validateCaption(content.caption, ctx.facts);
  if (!check.ok) throw new HttpError(422, check.warnings[0]);
  const made = await withWorkspace(ws, async (db) => {
    // Join the listing's open review, or start one of its own.
    let run = await one(db, `select r.id, c.id as campaign_id from workflow_runs r join campaigns c on c.run_id = r.id
      where r.listing_id = $1 and r.status in ('needs_review','scheduled','needs_attention') and c.listing_revision_id = $2 order by r.created_at desc limit 1`, [listingId, ctx.l.current_revision_id]);
    if (!run) {
      const n = await one(db, `select count(*)::int as n from workflow_runs where listing_id = $1 and definition = 'own_media'`, [listingId]);
      const r = await one(db, `insert into workflow_runs(workspace_id, definition, trigger_key, listing_id, status, stage, next_action, created_by)
        values ($1,'own_media',$2,$3,'needs_review','review','Review and schedule your post',$4) returning id`, [ws, `own:${listingId}:${n.n + 1}`, listingId, userId]);
      const c = await one(db, 'insert into campaigns(workspace_id, run_id, listing_id, listing_revision_id, brief) values ($1,$2,$3,$4,$5) returning id', [ws, r.id, listingId, ctx.l.current_revision_id, { goal: 'Posts from templates', source: 'template' }]);
      await audit(db, ws, { type: 'user', id: userId }, 'run.created', r.id, { listingId, template: t.id });
      run = { id: r.id, campaign_id: c.id };
    }
    const taken = (await many(db, 'select slot from post_versions where campaign_id = $1 and is_current and slot >= 6', [run.campaign_id])).map((r) => r.slot as number);
    const slot = [6, 7, 8, 9].find((x) => !taken.includes(x));
    if (!slot) throw new HttpError(409, 'This review already has four extra posts. Schedule or remove one first.');
    const doc = { template: 'feature', slides: [{ photoAssetId: ctx.photos[0] ?? null, eyebrow: content.eyebrow, headline: content.headline.slice(0, 80), sub: content.body.slice(0, 90), footer: content.footer }] };
    const p = await one(db, `insert into post_versions(workspace_id, campaign_id, slot, version, kind, caption, alt_text, doc, warnings, created_by, design)
      values ($1,$2,$3,(select coalesce(max(version), 0) + 1 from post_versions where campaign_id = $2 and slot = $3),'photo',$4,$5,$6,$7,$8,$9) returning id`, [ws, run.campaign_id, slot, content.caption, content.alt, doc, check.warnings, userId, design]);
    if (usage) await recordUsage(db, ws, { runId: run.id, stage: 'template_copy', kind: `model_${usage.tier}`, units: usage.inTokens + usage.outTokens, costUsd: usage.costUsd });
    await audit(db, ws, { type: 'user', id: userId }, 'post.template_added', p.id, { template: t.id });
    await emit(db, ws, 'run.updated', { runId: run.id, status: 'needs_review' }, { runId: run.id });
    return { runId: run.id as string, postId: p.id as string, slot };
  });
  await renderPostVersion(ws, made.postId, made.runId);
  await withWorkspace(ws, async (db) => { const { refreshRunStatus } = await import('./runs.js'); await refreshRunStatus(db, ws, made.runId); });
  return { ...made, template: t.id, caption: content.caption, wroteBy: usage ? 'model' : t.writes === 'model' ? 'fallback' : t.writes };
}

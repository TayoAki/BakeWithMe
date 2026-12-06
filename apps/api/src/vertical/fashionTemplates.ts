// Post templates for a fashion brand: the posts a store makes again and again between drops. They reuse the same
// layouts as RealtorOS's templates. Prices, discounts, sizes and care instructions come only from the confirmed
// product or from what the owner types; the model writes styling ideas and short lines, never facts.
import { z } from 'zod';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import type { Facts } from '../modules/listings.js';
import type { Content, Template, Usage } from '../modules/templates.js';
import { detailLine, money, onSale, productName } from './fashion.js';

export const FASHION_TEMPLATES: Template[] = [
  { id: 'new_drop', group: 'Listing', name: 'New drop', about: 'Announces the product with its price.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'back_in_stock', group: 'Listing', name: 'Back in stock', about: 'Tells followers a product is available again.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'on_sale', group: 'Listing', name: 'On sale', about: 'The new price beside the earlier one, taken from the product.', layout: 'photo', writes: 'facts', fields: [] },
  { id: 'the_details', group: 'Listing', name: 'The details', about: 'Fabric, sizes and colors as a short list.', layout: 'list', writes: 'facts', fields: [] },
  { id: 'lookbook', group: 'Listing', name: 'Lookbook collage', about: 'Four product photos in one image.', layout: 'collage', writes: 'facts', fields: [], minPhotos: 3 },
  { id: 'styling_tip', group: 'Teach', name: 'How to wear it', about: 'One styling idea for the piece, written for you to check.', layout: 'card', writes: 'model',
    fields: [{ key: 'occasion', label: 'Occasion (optional)', kind: 'text', max: 60, hint: 'For example: a summer wedding, the office, weekends' }] },
  { id: 'size_guide', group: 'Teach', name: 'Size guide', about: 'Your sizing notes, one per line.', layout: 'list', writes: 'agent',
    fields: [{ key: 'lines', label: 'Sizing notes', kind: 'long', required: true, max: 400, hint: 'One note per line, up to five. For example: Runs true to size / Model is 5\'9" and wears S' }] },
  { id: 'care_guide', group: 'Teach', name: 'Care guide', about: 'How to look after the piece, in your words.', layout: 'list', writes: 'agent',
    fields: [{ key: 'lines', label: 'Care instructions', kind: 'long', required: true, max: 400, hint: 'One instruction per line, up to five, as on the care label.' }] },
  { id: 'fabric_note', group: 'Teach', name: 'About the fabric', about: 'A fact about the material or how it is made, supplied by you.', layout: 'card', writes: 'agent',
    fields: [{ key: 'fact', label: 'Your note', kind: 'long', required: true, max: 220, hint: 'Only say what you can back up.' }] },
  { id: 'this_or_that', group: 'Engage', name: 'This or that', about: 'Two options over two product photos.', layout: 'choice', writes: 'agent', minPhotos: 2,
    fields: [{ key: 'a', label: 'Option A', kind: 'text', required: true, max: 60 }, { key: 'b', label: 'Option B', kind: 'text', required: true, max: 60 }] },
  { id: 'question', group: 'Engage', name: 'Question', about: 'One short question to start a conversation.', layout: 'card', writes: 'agent',
    fields: [{ key: 'question', label: 'Your question', kind: 'text', required: true, max: 80, hint: 'For example: Which color should we restock first?' }] },
  { id: 'customer_review', group: 'Engage', name: 'Customer review', about: 'A real customer\'s words, shared with their permission.', layout: 'quote', writes: 'agent', plain: true,
    fields: [{ key: 'quote', label: 'What they said', kind: 'long', required: true, max: 280, hint: 'Use their words exactly. Only post a review the customer has agreed to share, and say so if they were given the product.' }, { key: 'client', label: 'Who said it', kind: 'text', required: true, max: 40, hint: 'A first name or handle is enough.' }] },
  { id: 'behind_the_scenes', group: 'Engage', name: 'Behind the scenes', about: 'A few words about how the piece or the brand is made.', layout: 'card', writes: 'agent',
    fields: [{ key: 'note', label: 'Your note', kind: 'long', required: true, max: 200 }] },
  { id: 'statement', group: 'Engage', name: 'Bold line', about: 'A few words in large type over a product photo.', layout: 'card', writes: 'model',
    fields: [{ key: 'line', label: 'Your line (optional)', kind: 'text', max: 40, hint: 'Leave empty and Shebly will suggest one.' }] },
];

const clean = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const lines = (s: unknown) => String(s ?? '').split(/\n|;/).map((x) => x.replace(/^[-•*\s]+/, '').trim().slice(0, 70)).filter(Boolean).slice(0, 5);
/** Words the model must not produce here: figures, urgency, claims that need evidence, comments on bodies. */
const RISKY = /\d|%|\$|guarantee|sustainab|eco|ethical|organic|recycled|vegan|limited|last chance|selling fast|slimming|flattering|hides/i;
const RULES = 'You write short Instagram graphics for an independent fashion brand. Do not use any numbers, prices, percentages or dates. Do not claim anything about materials, sustainability, stock or delivery, and do not create urgency. Do not comment on the wearer\'s body or say who the piece suits. No emoji, no hashtags.';

export async function writeFashionCopy(t: Template, inputs: Record<string, unknown>, facts: Facts, brand: string): Promise<{ content: Content; usage: Usage }> {
  const name = productName(facts), price = money(facts.price), detail = detailLine(facts), buy = facts.productUrl ? 'Link in bio to shop.' : 'Message us to order.';
  const base: Content = { eyebrow: '', headline: '', body: '', bullets: [], stats: [], options: null, footer: brand, caption: '', alt: `Graphic about ${name}.` };
  const need = (key: string, what: string, max = 240) => { const v = clean(inputs[key], max); if (!v) throw new HttpError(422, `Add ${what}.`); return v; };
  let usage: Usage = null;
  switch (t.id) {
    case 'new_drop':
      return { usage, content: { ...base, eyebrow: 'New drop', headline: name, body: price, footer: detail, caption: `New drop: ${name}.${price ? ` ${price}.` : ''} ${buy}`, alt: `New product: ${name}.` } };
    case 'back_in_stock':
      if (/sold ?out|out of stock/i.test(facts.availability ?? '')) throw new HttpError(422, 'This product is marked sold out. Update its availability first.');
      return { usage, content: { ...base, eyebrow: 'Back in stock', headline: name, body: price, footer: detail, caption: `Back in stock: ${name}.${price ? ` ${price}.` : ''} ${buy}`, alt: `${name} is back in stock.` } };
    case 'on_sale':
      if (!onSale(facts)) throw new HttpError(422, 'Add the earlier "was" price to the product first, so the sale is shown truthfully.');
      return { usage, content: { ...base, eyebrow: 'Now on sale', headline: name, body: `${price} · was ${money(facts.compareAtPrice)}`, footer: detail, caption: `${name} is now ${price}, was ${money(facts.compareAtPrice)}. ${buy}`, alt: `${name} is on sale.` } };
    case 'the_details': {
      const bullets = [facts.materials, facts.sizes && `Sizes: ${facts.sizes}`, facts.colors && `Colors: ${facts.colors}`, facts.category, price].filter(Boolean).map((b) => String(b).slice(0, 70)) as string[];
      if (bullets.length < 2) throw new HttpError(422, 'Add the materials, sizes or colors to the product first.');
      return { usage, content: { ...base, eyebrow: 'The details', headline: name, bullets, caption: `The details on ${name}. ${buy}`, alt: `Details of ${name}.` } };
    }
    case 'lookbook':
      return { usage, content: { ...base, headline: name, body: [price, detail].filter(Boolean).join(' · '), caption: `${name}, from every angle. ${buy}`, alt: `Photo collage of ${name}.` } };
    case 'size_guide': case 'care_guide': {
      const bullets = lines(inputs.lines);
      if (!bullets.length) throw new HttpError(422, t.id === 'size_guide' ? 'Add at least one sizing note.' : 'Add at least one care instruction.');
      const care = t.id === 'care_guide';
      return { usage, content: { ...base, eyebrow: care ? 'Care guide' : 'Size guide', headline: name, bullets, caption: care ? `How to look after your ${name}. Save this for later.` : `Sizing for ${name}. Unsure which to pick? Message us and we will help.`, alt: `${care ? 'Care' : 'Size'} guide for ${name}.` } };
    }
    case 'fabric_note': {
      const fact = need('fact', 'your note', 220);
      return { usage, content: { ...base, eyebrow: 'About the fabric', headline: fact, caption: `${fact} ${buy}`, alt: `A note about ${name}.` } };
    }
    case 'behind_the_scenes': {
      const note = need('note', 'your note', 200);
      return { usage, content: { ...base, eyebrow: 'Behind the scenes', headline: note, caption: `${note} More from the studio soon.`, alt: 'A note from behind the scenes.' } };
    }
    case 'question': {
      const q = need('question', 'your question');
      return { usage, content: { ...base, eyebrow: 'Tell us below', headline: q, caption: `${q} Tell us in the comments.`, alt: 'A question for followers.' } };
    }
    case 'this_or_that': {
      const a = need('a', 'option A'), b = need('b', 'option B');
      return { usage, content: { ...base, eyebrow: 'Comment A or B', headline: 'This or that?', options: [a, b], caption: `This or that: ${a}, or ${b}? Comment A or B.`, alt: `A choice between ${a} and ${b}.` } };
    }
    case 'customer_review': {
      const quote = need('quote', 'what your customer said', 280).replace(/^["“”]+|["“”]+$/g, ''), who = need('client', 'who said it', 40);
      return { usage, content: { ...base, eyebrow: 'Kind words', headline: quote, body: who, caption: `Kind words from ${who}. Thank you for wearing us.`, alt: `A customer review from ${who}.` } };
    }
  }
  // Written by the model within tight rules, with a plain fallback when it is unavailable or strays.
  const occasion = clean(inputs.occasion, 60), line = clean(inputs.line, 40);
  const fallback: Record<string, Content> = {
    styling_tip: { ...base, eyebrow: 'How to wear it', headline: 'Keep the rest simple', body: `Let ${name} do the talking: pair it with pieces you already reach for, and add one accessory you love.`, caption: `One way to wear ${name}. How would you style it? ${buy}`, alt: `A styling idea for ${name}.` },
    statement: { ...base, headline: line || 'Made to be worn often', caption: `${line || 'Made to be worn often'}. ${buy}`, alt: 'A short line in large type over a product photo.' },
  };
  if (!aiEnabled() || (t.id === 'statement' && line)) return { usage, content: fallback[t.id] };
  const r = await completeJson({
    tier: 'fast', system: RULES,
    task: t.id === 'statement' ? 'Write one confident line of at most six words for large type over a product photo, as {"line":"..."}.'
      : `Write one styling idea for the piece${occasion ? ` for this occasion: "${occasion}"` : ''}, as {"headline": under 50 characters, "body": two short sentences naming kinds of garments or accessories to pair it with}. Use only the product's name, category and colors from the data.`,
    data: { name, category: facts.category ?? null, colors: facts.colors ?? null, occasion },
    schema: (t.id === 'statement' ? z.object({ line: z.string().min(6).max(40) }) : z.object({ headline: z.string().min(6).max(50), body: z.string().min(30).max(220) })) as z.ZodType<any>, maxTokens: 300,
  }).catch(() => null);
  if (r) usage = { tier: r.tier, inTokens: r.inTokens, outTokens: r.outTokens, costUsd: r.costUsd };
  const d: any = r?.data;
  if (!d || RISKY.test([d.line, d.headline, d.body].filter(Boolean).join(' '))) return { usage, content: fallback[t.id] };
  if (t.id === 'statement') { const l = clean(d.line, 40).replace(/[.]$/, ''); return { usage, content: { ...fallback.statement, headline: l, caption: `${l}. ${buy}` } }; }
  return { usage, content: { ...fallback.styling_tip, headline: clean(d.headline, 50), body: clean(d.body, 220) } };
}

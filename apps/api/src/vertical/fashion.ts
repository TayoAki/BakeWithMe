// What differs for a fashion brand: how a product is described, what a drop's posts say, what a caption may claim,
// and how questions from followers are answered. As everywhere in the app, numbers and claims come only from the
// confirmed product or from what the owner typed; the model is never the source of a price, a discount or a material.
import type { Brand } from '../lib/render.js';
import type { Facts } from '../modules/listings.js';

export const money = (n?: number) => (n ? `$${Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(2)}` : '');
const list = (s?: string) => (s ?? '').split(/[,/|]/).map((x) => x.trim()).filter(Boolean);
export const productName = (f: Facts) => f.name ?? 'Untitled product';
/** "Sizes XS to XL · Black, Ecru" — the short line under a product's name. */
export const detailLine = (f: Facts) => {
  const sizes = list(f.sizes), colors = list(f.colors);
  return [sizes.length > 2 ? `Sizes ${sizes[0]} to ${sizes[sizes.length - 1]}` : sizes.length ? `Sizes ${sizes.join(', ')}` : '', colors.slice(0, 3).join(', ')].filter(Boolean).join(' · ');
};
export const onSale = (f: Facts) => Boolean(f.price && f.compareAtPrice && f.compareAtPrice > f.price);
const soldOut = (f: Facts) => /sold ?out|out of stock/i.test(f.availability ?? '');
const buy = (f: Facts) => (f.productUrl ? 'Link in bio to shop.' : 'Message us to order.');

/** Captions used when no model is configured or its answer fails the check. */
export function fashionCaptions(f: Facts, brand: Brand): string[] {
  const name = productName(f), price = money(f.price), detail = detailLine(f), sign = brand.displayName ? `\n\n${brand.displayName}` : '';
  return [
    `New drop: ${name}.${price ? ` ${price}.` : ''}${detail ? `\n${detail}` : ''}\n\n${buy(f)}${sign}`,
    `A closer look at ${name}.\n${f.description ? f.description.slice(0, 280) : [f.materials, detail].filter(Boolean).join(' · ')}\n\nQuestions about fit or sizing? Message us.${sign}`,
    `${name}, from every angle.\nSwipe through.${[detail, price].filter(Boolean).length ? `\n${[detail, price].filter(Boolean).join(' · ')}` : ''}\n\n${buy(f)}${sign}`,
  ];
}

/**
 * Checks a caption against the confirmed product. A price must be the product's price (or its real earlier price),
 * a percentage off must match the two prices, and claims that need evidence are flagged for the owner to check.
 */
export function validateFashionCaption(caption: string, f: Facts): { ok: boolean; warnings: string[] } {
  const warnings: string[] = [];
  if (caption.length > 2200) return { ok: false, warnings: ['Caption is longer than Instagram allows (2,200 characters).'] };
  const allowed = [f.price, f.compareAtPrice].filter((n): n is number => typeof n === 'number');
  for (const m of caption.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)/g)) {
    const v = Number(m[1].replace(/,/g, ''));
    if (!allowed.some((a) => Math.abs(a - v) < 0.005)) return { ok: false, warnings: [`Price ${m[0].trim()} does not match the product.`] };
  }
  for (const m of caption.matchAll(/(\d{1,2})\s?%\s*(?:off|discount|savings?)/gi)) {
    const real = onSale(f) ? Math.round((1 - f.price! / f.compareAtPrice!) * 100) : null;
    if (real === null || Math.abs(real - Number(m[1])) > 1) return { ok: false, warnings: [`"${m[0].trim()}" does not match the product's prices.`] };
  }
  if (/\b(was|originally|reduced from|marked down|on sale|sale price)\b/i.test(caption) && !onSale(f)) return { ok: false, warnings: ['The caption says the product is on sale, but it has no earlier price. Add the "was" price or remove the claim.'] };
  if (soldOut(f) && /\b(shop now|available now|in stock|get yours|order now)\b/i.test(caption)) return { ok: false, warnings: ['The caption says the product can be bought now, but it is marked sold out.'] };
  const claim = caption.match(/\b(sustainab\w*|eco[- ]friendly|ethical(?:ly)?|organic|recycled|vegan|carbon[- ]neutral|biodegradable|cruelty[- ]free|fair[- ]trade)\b/i)?.[1];
  // A word that is on the product's own materials line ("organic cotton") is a fact about the product, not a new claim.
  if (claim && !(f.materials ?? '').toLowerCase().includes(claim.toLowerCase()))
    warnings.push('Makes an environmental or ethical claim. Only say it if you can show evidence for it; review before approving.');
  if (/\b(last chance|only \d+ left|selling fast|almost gone|limited (stock|edition|time)|ends (tonight|today|soon))\b/i.test(caption)) warnings.push('Says stock or time is limited. Check that this is true before approving.');
  if (/\b(slimming|flattering for|hides|anti[- ]ag|makes you look (thinner|younger))\b/i.test(caption)) warnings.push('Makes a claim about the wearer\'s body. Review before approving.');
  return { ok: true, warnings };
}

export const FASHION_CAPTION_SYSTEM = 'You write Instagram captions for an independent fashion brand. Use only facts given in the data. Do not invent prices, discounts, materials, sizes, stock levels, delivery times or environmental claims, and do not create urgency that is not in the data. Do not comment on the wearer\'s body. Confident, specific, a little editorial. No emoji. No more than 3 hashtags.';
export const FASHION_CAPTION_TASK = 'Write three captions as {"posts":[{"slot":1,"caption":"..."},{"slot":2,...},{"slot":3,...}]}. Slot 1 announces the new product. Slot 2 describes the piece: fabric, cut or detail taken from the description. Slot 3 introduces a photo carousel of the product. End each by saying how to buy: "Link in bio to shop." when the data has a link, otherwise "Message us to order."';

export interface DropSlide { photoAssetId: string | null; eyebrow: string; headline: string; sub: string; footer: string }
/** The slides of a drop: an announcement, a detail post, a carousel and a story. */
export function dropPlan(f: Facts, brand: Brand, photoIds: (string | null)[]) {
  const name = productName(f), price = money(f.price), detail = detailLine(f), ph = (i: number) => photoIds[i] ?? photoIds[0] ?? null;
  const tag = soldOut(f) ? 'Sold out' : onSale(f) ? 'Now on sale' : 'New drop', footer = f.category || brand.displayName || 'New in';
  const tour = (photoIds.length >= 2 ? photoIds : [photoIds[0] ?? null, null]).slice(0, 5);
  const priceLine = onSale(f) ? `${price} · was ${money(f.compareAtPrice)}` : price;
  return {
    alt: (what: string) => `${what} of ${name}${f.colors ? ` in ${list(f.colors)[0]}` : ''}.`,
    posts: [
      { slot: 1, kind: 'photo' as const, template: 'just_listed' as const, what: 'Product photo', slides: [{ photoAssetId: ph(0), eyebrow: tag, headline: name, sub: priceLine || detail, footer: detail || footer }] },
      { slot: 2, kind: 'photo' as const, template: 'feature' as const, what: 'Detail photo', slides: [{ photoAssetId: ph(1), eyebrow: 'The details', headline: f.materials?.slice(0, 60) || detail || name, sub: name, footer }] },
      { slot: 3, kind: 'carousel' as const, template: 'carousel' as const, what: 'Photo set', slides: tour.map((p, i) => ({ photoAssetId: p, eyebrow: `${i + 1}/${tour.length}`, headline: i === 0 ? name : i === tour.length - 1 ? (f.productUrl ? 'Link in bio to shop' : 'Message us to order') : (detail || name), sub: i === 0 ? priceLine : footer, footer })) },
      { slot: 4, kind: 'story' as const, template: 'story' as const, what: 'Story image', slides: [{ photoAssetId: ph(0), eyebrow: tag, headline: name, sub: [priceLine, detail].filter(Boolean).join(' · '), footer: f.productUrl ? 'Link in bio' : 'Message us to order' }] },
    ],
  };
}

// ---------- questions from followers ----------
export const FASHION_TRIAGE_SYSTEM = `You help the owner of an independent fashion brand answer Instagram messages and comments. Sort the message and write the reply the owner would send.
Rules for the reply: friendly, brief (comments under 250 characters, messages under 500), written as the brand in first person plural, no hashtags, at most one emoji.
State only facts found in the product data. Never invent a price, a discount, a size, stock, a restock date, a delivery time or a returns policy; when a fact is missing, say you will check and follow up.
Never comment on the person's body or tell them what would suit their shape; for sizing, give the sizes the product comes in and offer to help with measurements.
"intent": price, details (size, fit, fabric, how to buy), availability (stock, restock), showing (never used here), praise, spam, other (order problems, returns, collaborations and anything else).
"priority": 0 urgent (a problem with an order, a complaint), 1 a real question, 2 general, 3 no reply needed (praise, spam).
"simple": true only when the reply is a thank-you or states facts taken directly from the product data and commits the brand to nothing.
"listingId": the id of the product the message is about, or null. For spam, "reply" is an empty string.
The reply must make sense on its own: name the product and what was asked ("The Marlow Linen Dress is $148", not "It is $148"; "Thanks for asking about sizing", not "Thanks for asking").
In a direct message, when the product has a "productUrl", end with that exact link. In a public comment never write a link (it cannot be tapped); say the link is in the bio instead.
"why": one plain sentence telling the owner why this reply fits (what was asked, which facts were used, what was deliberately not promised). Say "they", never "the user".
When "brand.about" is given you are answering as that brand and no other: write its name the way it does, and speak from what it actually makes and how people buy from it. If it is a custom, bespoke or made-to-measure house, the next step for someone interested is a fitting or an appointment, not a cart: invite them to book, and name a showroom or city only when "brand.policies" lists it.
The path to a sale. When the person shows they want to buy, the reply moves them one step closer and no further.
Under a post (a public comment): one warm line that answers what they asked as far as the facts allow, then one clear next step. If "flows" lists a keyword, the next step is to message that word ("Message us FITTING and we will send the details"); otherwise it is to message the brand or use the link in the bio. Ask at most one question, and never ask for a phone number or email in public.
In a direct message: answer what they asked first. Then, if it is not yet known which piece they want, when they need it by, or which city they are in, ask for exactly one of those, in that order. Once those are known, give the way to buy that the brand data provides (the product's own link, or booking a fitting) and stop asking. A date they mention ("it's for the 19th") is the most important fact in the message: speak to it.
Someone who says they want or need a piece ("need this in red", "I need this shirt", "how do I get one") is a buyer, not a fan: never answer with only thanks. Give them the next step the brand actually offers (a fitting, an appointment, a direct message, the online store) and, when they name a colour, size or city, answer that part or say you will check.
Never state the brand's plans, travel, stock or what it does not do unless "brand" or the product data says so. Asked "are you coming to my city?" when the brand data does not say: do not say yes or no; say you will check, and offer what the brand does say (its showrooms, private appointments).
A person tagging friends, or a comment you cannot make sense of, needs no question back: a short friendly line is enough.
A thank-you is never a stock line. Tie it to what the post shows, taken from "postCaption" (the piece, its colour, the occasion), in one short sentence in the brand's voice, and do not reuse the same wording from one reply to the next. An emoji-only comment gets a few warm words, not a paragraph, and never a sales pitch.
"brand.examples" are the brand's own captions. They show rhythm and word choice only: never reuse a fact, date, place or promise from them.
"postCaption" is the caption of the post a comment was left on, and "postIsAbout" names the product that post was made for when that is known. When "postIsAbout" is given, the comment is about that product. When the post is clearly about something that is not in the product data, or you cannot tell which product is meant, set "listingId" to null, quote no facts, and ask which product they mean or say you will follow up.\n"pastReplies" are replies this owner wrote by hand. Match their tone, length, greeting and emoji habits. They are examples of voice only: never reuse a fact, price or promise from them.\nWrite the reply in the language the person wrote in. Product names stay as they are.\n"brand" describes the brand: follow "brand.voice" for how to write. "brand.policies" are the brand's own policies (shipping, returns, sizing, payment, discounts, locations, contact): state them only as written there, and when a question is about something they do not cover, say you will check.`;

export const FASHION_WHY = {
  showing: 'A general message. The reply invites them to say what they need.',
  price: 'They asked about price. The reply states only the price on the confirmed product.',
  details: 'They asked about the product. The reply uses only details on the confirmed product.',
  availability: 'They asked about stock. The reply states only what the product record says and promises nothing else.',
  praise: 'A kind comment. A short thank-you is enough.', spam: 'This looks like spam, so no reply is suggested.', other: 'This needs you: an order, a return or something the product record cannot answer.',
};

interface Lite { id: string; title: string; facts: Record<string, any> }
/** Sorting and a reply without a model: keyword rules and the product's confirmed details. */
export function fashionTriageByRules(item: { kind: string; body: string; context: string | null; assume?: boolean }, products: Lite[]) {
  const t = item.body.toLowerCase();
  const about = products.find((l) => l.title && (t.includes(l.title.toLowerCase()) || (item.context ?? '').toLowerCase().includes(l.title.toLowerCase()))) ?? (item.assume !== false && products.length === 1 ? products[0] : null);
  const f = (about?.facts ?? {}) as Facts, id = about?.id ?? null, name = about?.title ?? 'it';
  // A link can be tapped in a message but not in a public comment, so a comment points to the bio instead.
  const dm = item.kind === 'dm', link = f.productUrl ? (dm ? ` Here it is: ${f.productUrl}` : ' The link is in our bio.') : '';
  const which = about ? '' : ' Which piece do you mean?';
  const out = (intent: 'price' | 'details' | 'availability' | 'praise' | 'spam' | 'other', priority: number, simple: boolean, reply: string) => ({ intent, priority, simple, listingId: id, reply });
  if (/(follower|click my link|promo|crypto|giveaway|earn \$|dm me for|collab\?*$)/.test(t)) return out('spam', 3, false, '');
  if (/(my order|where is my|hasn'?t arrived|tracking|refund|return|exchange|wrong (size|item)|damaged|faulty)/.test(t)) return out('other', 0, false, 'So sorry about that. Can you send us your order number so we can look into it right away?');
  if (/(how much|price|cost|\$)/.test(t)) return f.price ? out('price', 1, true, `${name} is ${money(f.price)}.${link || ' Message us to order.'}`) : out('price', 1, false, about ? `Thanks for asking about the price of ${name}! Let us check and get right back to you.` : `Thanks for asking about the price!${which} We will send you the details.`);
  if (/(size|sizing|fit|true to size|measurement|length|petite|tall)/.test(t)) return f.sizes ? out('details', 1, true, `${name} comes in ${list(f.sizes).join(', ')}. Happy to send measurements if that helps!`) : out('details', 1, false, about ? `Good question about sizing for ${name}! Let us check and get back to you.` : `Good question about sizing!${which} We will check for you.`);
  if (/(in stock|restock|available|sold out|back in|still have)/.test(t)) return f.availability ? out('availability', 1, true, `${name} is currently ${f.availability.toLowerCase()}.${soldOut(f) ? ' We will let you know if it comes back.' : ''}`) : out('availability', 1, false, `Thanks for checking${about ? ` on ${name}` : ''}! Let us confirm stock and get right back to you.`);
  if (/(link|where (can|do) i (buy|get|order)|how (can|do) i (buy|get|order)|shop|website|purchase)/.test(t)) return f.productUrl ? out('details', 1, true, dm ? `You can shop ${name} here: ${f.productUrl}` : `${name} is linked in our bio. Want us to message you the link?`) : out('details', 1, false, about ? `Thanks for asking how to order ${name}! Message us and we will help you.` : `Thanks for asking how to order!${which} We will help you from there.`);
  if (/(fabric|material|made of|cotton|linen|wool|silk|lined)/.test(t)) return f.materials ? out('details', 1, true, `${name} is ${f.materials}.`) : out('details', 1, false, about ? `Good question about the fabric of ${name}! Let us check and get back to you.` : `Good question about the fabric!${which} We will check for you.`);
  if (/(love|beautiful|gorgeous|stunning|obsessed|need this|amazing|wow|cute|so good)/.test(t)) return out('praise', 3, true, 'Thank you so much! 🤍');
  return out('other', 2, false, 'Thanks for reaching out! How can we help?');
}

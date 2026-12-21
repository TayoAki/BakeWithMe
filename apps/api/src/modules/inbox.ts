// Instagram messages and comments: bring them in, sort them, draft a reply, and send only what the agent approves
// (or, when the agent has turned it on, simple factual answers).
import { stampLinks, storeHosts } from './revenue.js';
import { z } from 'zod';
import { isFashion } from '../vertical/index.js';
import { postCaption } from '../providers/outstand.js';
import { DEFAULT_THANKS, askLine, couponMessage, enquiryLinks, findContact, getCapture, markCoupon, productLink, saveShared, type Capture } from './capture.js';
import { forPrompt, getProfile, policyText, type BrandProfile } from './brandProfile.js';
import { validateFashionCaption } from '../vertical/fashion.js';
import { FASHION_TRIAGE_SYSTEM, FASHION_WHY, fashionTriageByRules } from '../vertical/fashion.js';
import { bookFromConversation, matchSlot, openSlots, slotLabel, type Slot } from './scheduling.js';
import { audit, emit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { storage } from '../lib/storage.js';
import { recordUsage } from '../lib/usage.js';
import { autoReplyFor } from './automations.js';
import { inboxFor, type InboundItem } from '../providers/inbox.js';
import { ProviderError, toProviderConnection } from '../providers/index.js';

const INTENTS = ['showing', 'price', 'details', 'availability', 'praise', 'spam', 'other'] as const;
type Intent = (typeof INTENTS)[number];
interface Triage { intent: Intent; priority: number; simple: boolean; listingId: string | null; reply: string; reason?: string; tags?: string[]; sentiment?: Sentiment; alternatives?: string[] }
export const TAGS = ['buying_interest', 'price', 'sizing', 'shipping', 'order_issue', 'complaint', 'feedback', 'praise', 'question', 'contest', 'collab', 'emoji_only', 'spam'] as const;
type Sentiment = 'positive' | 'neutral' | 'negative';
/** Balking at a price is an objection, not a wish to buy: "Price tag RIDICULOUS", "$795 sheeesh!". Asking the price is not balking. */
export const PRICE_OBJECTION = /\b(ridiculous|outrageous|overpriced|over ?priced|too (much|expensive|high|pricey)|so expensive|way too|rip ?off|she+sh|crazy (price|expensive)|insane (price|prices)|who('s| is) (paying|buying)|for (that|this) price\?*$|not worth|daylight robbery|highway robbery)\b/i;
export const balksAtPrice = (body: string) => PRICE_OBJECTION.test(body) && (/(price|cost|\$\s?\d|expensive|pricey|priced|worth|robbery|rip ?off)/i.test(body)) && !/\b(how much|what('s| is) the price|price\?)/i.test(body);
/** Words that show someone wants the piece. A flame, a compliment or a question about something else is not a wish to buy, whatever a model made of it. */
const WANTS = /\b(need|want|wanna|how much|price|cost|order|buy|purchase|get (one|this|these|it|that|mine)|how (do|can) i get|where (do|can) i|would love (to have|to get|to own|if you)|love to (have|get|own|buy)|custom (his|her|my|me|a|one)|make (me|one|this|mine)|size (small|medium|large|xl|xxl|\d+)|in (my|a) size|ship(ping)? to|deliver to|available|in stock|book|appointment|fitting|dm (me|sent)|inbox me|sign me up|take my money|i'?ll take|link)\b/i;
export const showsWant = (body: string) => /[a-z]/i.test(body) && WANTS.test(body) && !balksAtPrice(body);
/** The message itself shows a wish to buy, by these words or by the plain rules. */
export const wantsText = (body: string): boolean => showsWant(body) || tagsByRules(body, 'general').tags.includes('buying_interest');
/** Tags and mood from plain rules: what is used when no model answers, and the floor under what it says. */
export function tagsByRules(body: string, intent: string): { tags: string[]; sentiment: Sentiment } {
  const t = body.toLowerCase(), tags = new Set<string>();
  if (intent === 'spam') return { tags: ['spam'], sentiment: 'neutral' };
  if (/(how (can|do) i (buy|order|get)|where (can|do) i (buy|order|get)|i('ll| will) take|want (to buy|one|this|it)|need (this|one|it)|order(ing)? (now|one)|add to cart|link\??$|in stock\?|still available|take my money|book(ing)? (a )?(fitting|showing|appointment)|can i (see|view|come))/.test(t)) tags.add('buying_interest');
  if (/(how much|price|cost|\$\d)/.test(t)) { tags.add('price'); tags.add('buying_interest'); }
  if (balksAtPrice(body)) { tags.delete('buying_interest'); tags.add('price'); tags.add('complaint'); }
  if (/(size|sizing|fit\b|measurement|true to size)/.test(t)) tags.add('sizing');
  if (/(ship|deliver|postage|customs)/.test(t)) tags.add('shipping');
  if (/(my order|tracking|hasn'?t arrived|refund|return|exchange|wrong (size|item)|damaged|faulty)/.test(t)) tags.add('order_issue');
  if (/(disappoint|terrible|awful|worst|scam|rip ?off|never again|waste of|poor quality|still waiting|no (reply|response))/.test(t)) tags.add('complaint');
  if (/(giveaway|contest|win\b|enter(ed)?\b)/.test(t)) tags.add('contest');
  if (/(collab|partnership|ambassador|sponsor)/.test(t)) tags.add('collab');
  if (intent === 'praise') tags.add('praise');
  if (!/[a-z0-9]/i.test(body)) tags.add('emoji_only');
  if (!tags.size && /\?/.test(t)) tags.add('question');
  const sentiment: Sentiment = tags.has('complaint') || tags.has('order_issue') ? 'negative' : tags.has('praise') || /(love|beautiful|gorgeous|stunning|obsessed|amazing|perfect|thank)/.test(t) ? 'positive' : 'neutral';
  return { tags: [...tags], sentiment };
}
const WHY: Record<Intent, string> = {
  showing: 'They asked to see a home. The reply asks for a time and a phone number and does not promise a slot.',
  price: 'They asked about price. The reply states only the price on the confirmed listing.',
  details: 'They asked about the home. The reply uses only facts on the confirmed listing.',
  availability: 'They asked whether it is still available. The reply promises to confirm rather than guess.',
  praise: 'A kind comment. A short thank-you is enough.', spam: 'This looks like spam, so no reply is suggested.', other: 'A general message. The reply invites them to say what they need.',
};
interface ListingLite { id: string; title: string; facts: Record<string, any> }

const money = (n: unknown) => (typeof n === 'number' ? `$${n.toLocaleString('en-US')}` : null);

/** Sorting and a reply without a model: keyword rules and the listing's confirmed facts. */
export function triageByRules(item: { kind: string; body: string; context: string | null; assume?: boolean }, listings: ListingLite[], agent: string): Triage {
  if (isFashion()) return fashionTriageByRules(item, listings);
  const t = item.body.toLowerCase();
  const about = listings.find((l) => l.title && (t.includes(l.title.toLowerCase()) || (item.context ?? '').toLowerCase().includes(l.title.toLowerCase()))) ?? (item.assume !== false && listings.length === 1 ? listings[0] : null);
  const f = about?.facts ?? {};
  const sign = agent ? ` ${agent}` : '';
  if (/(follower|click my link|promo|crypto|giveaway|earn \$|dm me for)/.test(t)) return { intent: 'spam', priority: 3, simple: false, listingId: null, reply: '' };
  if (/(tour|showing|see it|see the|(can|could|may) (we|i) (see|view|come)|visit|viewing|open house|walk ?through|appointment)/.test(t)) {
    return { intent: 'showing', priority: 0, simple: false, listingId: about?.id ?? null, reply: `Thanks for reaching out! I'd be glad to set up a showing${about ? ` at ${about.title}` : ''}. What day and time work best for you, and what's the best number to reach you on?${sign ? ` –${sign}` : ''}` };
  }
  if (/(price|how much|asking|cost|\$)/.test(t)) {
    const p = money(f.price);
    return { intent: 'price', priority: 1, simple: Boolean(p), listingId: about?.id ?? null, reply: p ? `Thanks for asking! ${about!.title} is listed at ${p}. Happy to send more details or set up a showing.` : 'Thanks for asking! Which home are you looking at? I\'ll send the price and details right over.' };
  }
  if (/(available|still for sale|sold|under contract|pending)/.test(t)) {
    return { intent: 'availability', priority: 1, simple: false, listingId: about?.id ?? null, reply: `Thanks for checking in${about ? ` about ${about.title}` : ''}! Let me confirm where it stands and get right back to you.` };
  }
  if (/(bed|bath|sq ?ft|square|garage|yard|hoa|school|parking|how big|how many)/.test(t)) {
    const bits = [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`, f.sqft && `${Number(f.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(', ');
    return { intent: 'details', priority: 1, simple: false, listingId: about?.id ?? null, reply: bits ? `Great question! ${about!.title} has ${bits}. I can send the full details if you'd like.` : 'Great question! Let me check and get back to you with the details.' };
  }
  if (/(love|beautiful|gorgeous|stunning|congrat|amazing|wow|nice)/.test(t)) return { intent: 'praise', priority: 3, simple: true, listingId: about?.id ?? null, reply: 'Thank you so much! 🙏' };
  return { intent: 'other', priority: 2, simple: false, listingId: about?.id ?? null, reply: 'Thanks for reaching out! How can I help?' };
}

const triageSchema = z.object({
  intent: z.enum(INTENTS).catch('other'), priority: z.number().int().min(0).max(3).catch(2), simple: z.boolean().catch(false),
  listingId: z.string().nullable().catch(null), reply: z.string().max(900).catch(''), why: z.string().max(240).catch(''),
  tags: z.array(z.string()).catch([]), sentiment: z.enum(['positive', 'neutral', 'negative']).catch('neutral'), alternatives: z.array(z.string().max(900)).catch([]),
});
const SYSTEM = `You help a real estate agent answer Instagram messages and comments. Sort the message and write the reply the agent would send.
Rules for the reply: friendly, brief (comments under 250 characters, messages under 500), written as the agent in first person, no hashtags, at most one emoji.
State only facts found in the listing data. Never invent a price, availability, incentives or a showing time; when a fact is missing, say you will check and follow up.
Never describe who a home or neighbourhood is suited to in terms of race, religion, national origin, family status, disability, sex or age, and do not steer.
"intent": showing (wants to see a home), price, details (facts about a home), availability, praise, spam, other.
"priority": 0 urgent (wants a showing, ready buyer), 1 a real question, 2 general, 3 no reply needed (praise, spam).
"simple": true only when the reply is a thank-you or states facts taken directly from the listing data and commits the agent to nothing.
"listingId": the id of the listing the message is about, or null. For spam, "reply" is an empty string.
"why": one plain sentence telling the agent why this reply fits (what was asked, which facts were used, what was deliberately not promised).
"postCaption" is the caption of the post a comment was left on, and "postIsAbout" names the listing that post was made for when that is known. When "postIsAbout" is given, the comment is about that listing. When the post is clearly about something that is not in the listing data, or you cannot tell which listing is meant, set "listingId" to null, quote no facts, and ask which listing they mean or say you will follow up.\n"pastReplies" are replies this owner wrote by hand. Match their tone, length, greeting and emoji habits. They are examples of voice only: never reuse a fact, price or promise from them.\nWrite the reply in the language the person wrote in. Product names stay as they are.\nNever assume the person is a customer. Someone commenting on a post is reacting to what the post shows: a remark that the sleeves look too short is an opinion about the look in the picture, not a complaint about something they bought. Unless they say they ordered, bought or received something, do not mention their order, their purchase or their own garment, do not apologise for a problem with something they own, and do not ask for order details. Answer the opinion itself: thank them, and say briefly how the piece is cut or that fit is made to each person's measurements, if the facts support it.\n"brand" describes the brand: follow "brand.voice" for how to write. "brand.policies" are the brand's own policies (shipping, returns, sizing, payment, discounts, locations, contact): state them only as written there, and when a question is about something they do not cover, say you will check.`;

const URL_RE = /https?:\/\/[^\s)]+/g;
/**
 * A reply's links, made safe and useful: only a product's own page is ever linked; a public comment carries no link
 * (it cannot be tapped there); a message about a product ends with that product's page.
 */
export function withLink(reply: string, kind: string, productUrl: string | undefined, known: string[], wantLink: boolean) {
  const clean = (u: string) => u.replace(/[.,!?]+$/, '');
  // A link that is not kept goes together with the words that led up to it ("See", "here:", "at").
  let text = reply.replace(/((?:\b(?:see|visit|here|at|via|link|shop it here|check it out)\b[:\s]*)?)(https?:\/\/[^\s)]+)/gi, (_all, lead: string, u: string) => (kind === 'dm' && known.includes(clean(u)) ? `${lead}${u}` : ''))
    .replace(/\s+([.,!?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  if (kind === 'dm' && productUrl && wantLink && !text.includes(productUrl)) text = `${text} Here is the link: ${productUrl}`.trim();
  return text;
}

/**
 * The same answer, written to arrive as a private message after a public comment: it says which comment it
 * answers, because the person receives it with nothing around it, and it carries the product's link.
 */
export function dmVersion(comment: string, draft: string, title: string | null, productUrl: string | null, extra: string | null = null) {
  const said = comment.replace(/\s+/g, ' ').trim(), quoted = said.length > 80 ? `${said.slice(0, 77)}…` : said;
  // Only a whole sentence that does nothing but point at the bio is dropped. A phrase inside a longer sentence stays, so the sentence still reads.
  const body = draft.replace(/(^|(?<=[.!?])\s+)(The link is in our bio\.|Link in (our )?bio( to shop)?\.?|Want us to message you the link\?)(?=\s|$)/gi, '').trim();
  const link = productUrl && !body.includes(productUrl) ? ` You can see it here: ${productUrl}` : '';
  return `Hi! You commented "${quoted}"${title ? ` on our post about ${title}` : ' on our post'}. ${body}${link}${extra ? ` ${extra}` : ''}`.trim();
}

const UNBACKED: [RegExp, string][] = [
  [/\b(free (shipping|delivery|returns?)|ships? free)\b/i, 'free shipping or returns'],
  [/\b(\d+\s?%\s*off|discount code|promo code|coupon|use code)\b/i, 'a discount'],
  [/\b(refund|money[- ]back|guarantee[ds]?|warranty)\b/i, 'a refund or guarantee'],
  [/\b(arrives?|delivered|deliver(y|ies)|ships?|dispatch(ed)?|ready)\b[^.!?]{0,40}\b(today|tomorrow|tonight|within|in \d+|by (mon|tues|wednes|thurs|fri|satur|sun)day|\d+\s?(-|to)\s?\d+ (business )?days?|next week|this week|before the)\b/i, 'a delivery or ready-by time'],
  [/\b(we('ll| will) (hold|reserve|set aside)|reserved for you|i('ll| will) (hold|reserve)|(hold|reserve|set aside) (one|it|this|that|yours|a piece)\b)/i, 'holding an item'],
  [/\b(restock(ing|ed)?|back in stock)\b[^.!?]{0,30}\b(on|by|in|next|this|soon)\b/i, 'a restock date'],
];
/** A promise of this kind is allowed once the brand's own policies speak to it. */
const POLICY_TOPICS: Record<string, RegExp> = {
  'free shipping or returns': /free (shipping|delivery|returns?)/i, 'a discount': /discount|% off|code/i, 'a refund or guarantee': /refund|guarantee|warranty|money[- ]back/i,
  'a delivery or ready-by time': /\b(days?|weeks?|hours?)\b/i, 'holding an item': /\b(hold|reserve)/i, 'a restock date': /restock/i,
};
const DENIALS = /\b(we|i)('re| are)? (do not|don't|cannot|can't|no longer|not)( \w+){0,2} (carry|offer|have|make|sell|ship|stock|do|set up|able|planning|coming|visiting|travell?ing|opening)\b([^.!?]*)/i;
const PERSONAL = /\b(slimming|flatter(s|ing)? (your|on you)|your (body|figure|shape|weight|size is)|look(s)? (thinner|slimmer|younger))\b/i;
const OFF_LIMITS = /\b(diagnos\w*|medical advice|lawsuit|legal advice|politic\w*|election|religio\w*|damn|hell\b|shit|fuck\w*|stupid|idiot)\b/i;
/** Messages a person should always answer themselves: complaints with stakes, health, law, threats. */
export const SENSITIVE = /\b(lawyer|attorney|sue|suing|legal action|scam(med)?|fraud|chargeback|dispute|allerg\w*|rash|injur\w*|hospital|police|report you|trading standards|bbb|harass\w*|threat\w*|refund|discriminat\w*)\b/i;

/**
 * What stops a drafted reply from going out as written. Returns the reason, or null when it is fine.
 * A reply may only state what the product's confirmed details state; it may not promise, deny, or comment on the person.
 */
/** Wording that only fits someone who has bought, and what a person says when they have. A comment on a post is an opinion about what is shown, not an order. */
const AS_CUSTOMER = /\b(your (recent |last )?(order|purchase|suit|shirt|tux|tuxedo|jacket|blazer|pants|trousers|garment|item|piece|package|delivery|fitting|measurements)|order (details|number|#)|you (bought|ordered|purchased|received)|unhappy with (the|your)|your experience with (us|your))\b/i;
const NOT_OWNING = /\b(place|placing|start|complete|with) your order\b/gi;
export const SAYS_BOUGHT = /\b(my (order|suit|shirt|tux|tuxedo|jacket|blazer|pants|trousers|package|purchase|delivery|fitting|measurements|refund)|i (bought|ordered|purchased|received|paid|returned)|mine (arrived|came|is|was)|order ?(#|number|no\.?)|refund|exchange|returning|i got (it|mine))\b/i;
export function guardReply(reply: string, kind: string, facts: Record<string, unknown> | null, policies = '', message?: string): string | null {
  if (message !== undefined && AS_CUSTOMER.test(reply.replace(NOT_OWNING, '')) && !SAYS_BOUGHT.test(message)) return 'it treated the person as a customer, which their message does not say';
  // What the brand has said itself, in its product details or its policies, is what a reply may repeat.
  const known = `${JSON.stringify(facts ?? {})} ${policies}`.toLowerCase();
  const pol = policies.toLowerCase();
  // A promise is covered only when the policies speak to that topic and every number and day it names is in them.
  const covered = (what: string, said: string) => (POLICY_TOPICS[what]?.test(policies) ?? false)
    && (said.match(/\d+/g) ?? []).every((n) => new RegExp(`\\b${n}\\b`).test(pol))
    && (said.toLowerCase().match(/today|tomorrow|tonight|next week|this week|before the|(mon|tues|wednes|thurs|fri|satur|sun)day/g) ?? []).every((w) => pol.includes(w));
  // Saying something is not offered is allowed only when a policy that says no names the same thing.
  const refusals = pol.split(/[.!?\n]+/).filter((x) => /\b(do not|don't|cannot|can't|no longer|not)\b/.test(x)).join(' ');
  const denied = (m: RegExpMatchArray) => (m[0].toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => !['cannot', 'longer', 'currently', 'offer', 'carry', 'stock'].includes(w)).some((w) => refusals.includes(w.replace(/(s|ed|ing)$/, '')));
  if (kind === 'comment' && reply.length > 300) return 'it was too long for a comment';
  if (isFashion() && facts) { const v = validateFashionCaption(reply, facts as any); if (!v.ok) return v.warnings[0].replace(/^The caption/, 'It').replace(/caption/g, 'reply'); }
  for (const [re, what] of UNBACKED) { const m = reply.match(re); if (m && !known.includes(m[0].toLowerCase()) && !covered(what, m[0])) return `it promised ${what}, which is not in your confirmed details`; }
  const no = reply.match(DENIALS);
  if (no && !/sold out|unavailable|discontinued/.test(known) && !denied(no)) return 'it said something is not offered, which your confirmed details do not state';
  if (PERSONAL.test(reply)) return 'it commented on the person\'s body or looks';
  if (OFF_LIMITS.test(reply)) return 'it went beyond what a brand should say in a reply';
  return null;
}

/** Whether a text names a product: its whole title, or two of the title's distinctive words. */
export function namesProduct(text: string, title: string) {
  const t = text.toLowerCase(), name = title.toLowerCase().trim();
  if (!name) return false;
  if (t.includes(name)) return true;
  const words = name.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !['with', 'from', 'this', 'that', 'made', 'your'].includes(w));
  return words.filter((w) => new RegExp(`\\b${w}`).test(t)).length >= Math.min(2, words.length) && words.length > 0;
}

async function triage(ws: string, item: { kind: string; body: string; context: string | null; from_handle: string; assume?: boolean; pinned?: string | null }, listings: ListingLite[], agent: string, voice: string[] = [], profile: BrandProfile | null = null): Promise<Triage> {
  const rules = triageByRules(item, listings, agent);
  const base = tagsByRules(item.body, rules.intent);
  Object.assign(rules, base);
  // Keywords the owner has switched on, so a public reply can point a buyer at one.
  const flows = (await withWorkspace(ws, (db) => many(db, `select t.name, t.keywords from auto_templates t join workspaces w on w.id = t.workspace_id where t.kind = 'flow' and t.enabled and w.auto_send`))).map((f) => ({ about: f.name as string, keyword: String(f.keywords).split(',')[0].trim().toUpperCase() }));
  const r = await completeJson({
    // Plain praise is quick work. Anything that asks, wants or complains gets the stronger model.
    tier: base.tags.every((t) => t === 'praise' || t === 'emoji_only') && base.tags.length > 0 ? 'fast' : 'escalation', system: isFashion() ? FASHION_TRIAGE_SYSTEM : SYSTEM, task: `Reply with {"intent":"...","priority":2,"simple":false,"listingId":null,"reply":"...","alternatives":["...","..."],"tags":[],"sentiment":"neutral","why":"..."}. `
      + `"alternatives": two other ways to answer, under the same rules as "reply" and stating the same facts, each with a different angle (for example shorter, warmer, or ending with a question). `
      + `"tags": every one that fits from ${TAGS.join(', ')}; "buying_interest" means the person shows they want to buy, order or book. "sentiment": how the person feels.`,
    data: { channel: item.kind === 'dm' ? 'direct message' : 'public comment', from: item.from_handle, message: item.body, postCaption: item.context, postIsAbout: item.pinned ? listings.find((l) => l.id === item.pinned)?.title ?? null : null, agentName: agent, pastReplies: voice, brand: forPrompt(profile), flows, listings: listings.slice(0, 12) },
    schema: triageSchema, maxTokens: 900,
  });
  if (!r) return { ...rules, reason: WHY[rules.intent] };
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'inbox_triage', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const d = r.data as Triage;
  const byRule = tagsByRules(item.body, d.intent);
  const tags = [...new Set([...(d.tags ?? []).filter((t) => (TAGS as readonly string[]).includes(t)), ...byRule.tags])].filter((t) => d.intent === 'spam' ? t === 'spam' : t !== 'spam')
    // An objection to the price is never a wish to buy, whatever the model made of it.
    .filter((t) => !(t === 'buying_interest' && !wantsText(item.body)));
  const mood = { tags, sentiment: (byRule.sentiment === 'negative' ? 'negative' : d.sentiment ?? byRule.sentiment) as Sentiment };
  Object.assign(rules, mood);
  let listingId = d.listingId && listings.some((l) => l.id === d.listingId) ? d.listingId : rules.listingId;
  // A comment on a post made here is about the product that post was made for.
  if (item.pinned) listingId = item.pinned;
  // A comment on a post we know nothing about (not made here, no caption) that names no product: nothing is assumed,
  // and the reply quotes no product. The rule-based reply already asks or promises to follow up.
  // A comment on a post that was not made here is only about a product when the post or the comment names it.
  // The model is not trusted on this: with one product in the workspace it tends to answer about that product.
  else if (item.assume === false && listingId && listingId !== rules.listingId && !namesProduct(`${item.context ?? ''} ${item.body}`, listings.find((l) => l.id === listingId)?.title ?? ''))
    return { ...rules, intent: d.intent, priority: d.priority, simple: false, listingId: null, reason: 'The post it is on is not about one of your products, so none was assumed and the reply quotes no details.' };
  else if (item.assume === false && !item.context && !rules.listingId) return { ...rules, intent: d.intent, priority: d.priority, simple: false, listingId: null, reason: 'It is on a post that was not made here and names no product, so none was assumed and the reply quotes no details.' };
  // Anything that mentions money must match the listing's confirmed price, or the rule-based reply is used.
  const prices = [...d.reply.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s*([kKmM])?/g)].map((m) => Number(m[1].replace(/,/g, '')) * (m[2] ? (/[kK]/.test(m[2]) ? 1e3 : 1e6) : 1));
  const known = new Set(listings.map((l) => Number(l.facts.price)).filter(Boolean));
  if (prices.some((p) => !known.has(p))) return { ...rules, intent: d.intent, priority: d.priority, listingId, reason: `${WHY[d.intent]} A first draft mentioned a price that is not on the listing, so it was replaced.` };
  // Guardrails: a draft that promises, denies or strays is not kept. The plain rule-based reply takes its place and a person decides.
  const problem = d.intent === 'spam' ? null : guardReply(d.reply, item.kind, (listings.find((l) => l.id === listingId)?.facts as Record<string, unknown>) ?? null, policyText(profile), item.body);
  if (problem) {
    // One of the other wordings may be sound. If none is, an opinion about a post gets a plain thank-you, not a customer-service script.
    const facts0 = (listings.find((l) => l.id === listingId)?.facts as Record<string, unknown>) ?? null;
    const alt = (d.alternatives ?? []).map((x) => String(x).trim()).find((x) => x && !/\$\s?\d/.test(x) && !guardReply(x, item.kind, facts0, policyText(profile), item.body));
    const opinion = /treated the person as a customer/.test(problem);
    // Someone who wants the piece is never thanked for feedback: they are pointed at the next step.
    const fallback = wantsText(item.body) ? 'We would love to make this for you. Message us and we will get you started.' : opinion ? 'Thank you for the honest feedback. We appreciate you taking the time to share it.' : null;
    return { ...rules, ...(alt ? { reply: alt } : fallback ? { reply: fallback } : {}), intent: d.intent, priority: d.priority, simple: false, listingId, reason: `A first draft was replaced because ${problem}.` };
  }
  // A message with real stakes is never answered automatically, whatever the draft says.
  if (SENSITIVE.test(item.body)) { d.simple = false; d.priority = 0; (d as any).why = `${(d as any).why ?? ''} This one is sensitive, so it always waits for you.`.trim(); }
  d.reply = withLink(d.reply, item.kind, listings.find((l) => l.id === listingId)?.facts?.productUrl as string | undefined, listings.map((l) => l.facts?.productUrl).filter(Boolean) as string[], ['price', 'details', 'availability'].includes(d.intent));
  // The other two options pass the same checks as the first, or they are not offered.
  const product = listings.find((l) => l.id === listingId), urls = listings.map((l) => l.facts?.productUrl).filter(Boolean) as string[];
  const okPrice = (text: string) => [...text.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s*([kKmM])?/g)].every((m) => known2.has(Number(m[1].replace(/,/g, '')) * (m[2] ? (/[kK]/.test(m[2]) ? 1e3 : 1e6) : 1)));
  const known2 = new Set(listings.map((l) => Number(l.facts.price)).filter(Boolean));
  const alternatives = d.intent === 'spam' ? [] : (d.alternatives ?? []).map((x) => withLink(String(x), item.kind, product?.facts?.productUrl as string | undefined, urls, ['price', 'details', 'availability'].includes(d.intent)).trim())
    .filter((x) => x && x !== d.reply.trim() && okPrice(x) && !guardReply(x, item.kind, (product?.facts as Record<string, unknown>) ?? null, policyText(profile), item.body)).slice(0, 2);
  return { ...mood, alternatives, intent: d.intent, priority: tags.includes('buying_interest') ? Math.min(d.priority, 1) : d.priority, simple: d.simple && d.intent !== 'showing', listingId, reply: d.intent === 'spam' ? '' : d.reply.trim() || rules.reply, reason: (d as any).why?.trim() || (isFashion() ? FASHION_WHY : WHY)[d.intent] };
}

async function context(db: Db) {
  const w = await one(db, 'select id, brand, reply_mode, draft_others from workspaces limit 1');
  const listings = await many(db, `select l.id, l.title, l.source_url, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.status = 'verified' order by l.updated_at desc limit 12`);
  // How the owner writes: the last replies a person sent by hand, as examples of tone. Never facts to repeat.
  const voice = (await many(db, `select reply_text from inbox_items where status = 'replied' and not auto_replied and reply_text is not null and length(reply_text) between 12 and 400 and reply_text !~ '[0-9$]' order by replied_at desc limit 6`)).map((r) => String(r.reply_text));
  const profile = await getProfile(db, w?.id ?? '').catch(() => null);
  const capture = await getCapture(db, w?.id ?? ''), pages = capture.link === 'page' ? await enquiryLinks(db) : new Map<string, string>();
  for (const l of listings) { const link = productLink(capture, pages, l.id, l.facts, l.source_url); if (link) l.facts = { ...l.facts, productUrl: link }; }
  return { voice, profile, capture, agent: (w?.brand?.displayName as string) ?? '', mode: (w?.reply_mode as string) ?? 'draft', draftOthers: w?.draft_others !== false, listings: listings.map((l) => ({ id: l.id, title: l.title, facts: { ...l.facts, ...(isFashion() && !l.facts.productUrl && /^https:\/\//.test(l.source_url ?? '') ? { productUrl: l.source_url } : {}), description: String(l.facts.description ?? '').slice(0, 400) } })) as ListingLite[] };
}

/** Sorts one item and stores the suggested reply. A showing or price question also becomes a lead. */
export async function draftReply(ws: string, itemId: string, force = false) {
  const { item, ctx } = await withWorkspace(ws, async (db) => ({ item: await one(db, 'select * from inbox_items where id = $1', [itemId]), ctx: await context(db) }));
  if (!item) throw new HttpError(404, 'Message not found.');
  if (['replied', 'sending'].includes(item.status)) return item;
  // Templates and flows answer what has just arrived. A comment brought in from weeks ago, or one being redrafted, is never answered by itself.
  const recent = Date.now() - new Date(item.received_at).getTime() < 3 * 86400_000;
  if (item.status === 'new' && !force && recent) {
    const auto = await withWorkspace(ws, (db) => autoReplyFor(db, ws, item));
    if (auto && 'flow' in auto && auto.flow && item.kind === 'comment') {
      const provider = String((await withWorkspace(ws, (db) => one(db, 'select provider from connections where id = $1', [item.connection_id])))?.provider ?? '');
      const canDm = Boolean(item.author_ref) && Boolean(inboxFor(provider)?.privateReply);
      await withWorkspace(ws, (db) => db.query(`update inbox_items set template_id = $2, draft_reply = $3, intent = 'details', priority = 1, status = 'drafted', reason = 'Matched one of your keyword flows.' where id = $1`, [itemId, auto.templateId, canDm ? auto.flow!.dm : auto.flow!.publicOnly]));
      if (canDm) {
        try { const done = await sendReply(ws, null, itemId, auto.flow.dm, 'dm'); await acknowledge(ws, itemId, auto.flow.note).catch(() => {}); return done; }
        catch { await withWorkspace(ws, (db) => db.query(`update inbox_items set status = 'drafted', last_error = null, draft_reply = $2 where id = $1 and status = 'failed'`, [itemId, auto.flow!.publicOnly])); }
      }
      try { return await sendReply(ws, null, itemId, auto.flow.publicOnly, 'public'); } catch { return withWorkspace(ws, (db) => one(db, 'select * from inbox_items where id = $1', [itemId])); }
    }
    if (auto) {
      await withWorkspace(ws, (db) => db.query(`update inbox_items set template_id = $2, draft_reply = $3, intent = $4, priority = 2, status = 'drafted', reason = 'Matched one of your auto-send templates.' where id = $1`,
        [itemId, auto.templateId, auto.text, auto.kind === 'thanks' ? 'praise' : 'details']));
      // A link in a comment reply cannot be tapped. When the connection can, a guide or quiz link goes by direct message.
      const byDm = item.kind === 'comment' && ['guide', 'quiz'].includes(auto.kind) && Boolean(item.author_ref) && Boolean(inboxFor(String((await withWorkspace(ws, (db) => one(db, 'select provider from connections where id = $1', [item.connection_id])))?.provider ?? ''))?.privateReply);
      try { return await sendReply(ws, null, itemId, auto.text, byDm ? 'dm' : 'public'); } catch { return withWorkspace(ws, (db) => one(db, 'select * from inbox_items where id = $1', [itemId])); }
    }
  }
  // They may be answering showing times offered earlier in this conversation. If so, hold that time and say so.
  if (!force && item.from_handle && ['new', 'drafted'].includes(item.status)) {
    const prev = await withWorkspace(ws, (db) => one(db, `select id, listing_id, offered_slots from inbox_items where connection_id = $1 and lower(from_handle) = lower($2) and id <> $3 and status = 'replied'
      and offered_slots is not null and listing_id is not null and replied_at > now() - interval '72 hours' order by replied_at desc limit 1`, [item.connection_id, item.from_handle, itemId]));
    const slots = (prev?.offered_slots ?? []) as Slot[], zone = prev ? ((await withWorkspace(ws, (db) => one(db, 'select timezone from workspaces limit 1'))).timezone as string) : '';
    const pick = prev ? await matchSlot(item.body, slots, zone) : null;
    if (prev && pick !== null) {
      const booked = await withWorkspace(ws, async (db) => {
        const s = await bookFromConversation(db, ws, { listingId: prev.listing_id, itemId, start: slots[pick].start });
        if (!s) return null;
        const text = `You're booked for ${slots[pick].label} at ${s.title}. See you there! If anything changes, just message me.`;
        const u = await one(db, `update inbox_items set intent = 'showing', priority = 0, simple = false, listing_id = $2, draft_reply = $3, status = 'drafted', showing_id = $4,
          reason = 'They picked one of the times you offered. It is held on your calendar and is confirmed when this reply is sent.' where id = $1 returning *`, [itemId, prev.listing_id, text, s.id]);
        await db.query('update inbox_items set offered_slots = null where id = $1', [prev.id]);
        await notify(db, ws, { kind: 'inbox_reply', subjectType: 'inbox_item', subjectId: itemId, title: `@${item.from_handle} picked a showing time`, body: `${slots[pick].label} at ${s.title}. Send the reply to confirm it.`, link: '/drafts' });
        await emit(db, ws, 'inbox.updated', { itemId });
        return { u, text };
      });
      if (booked) return (await autoSend(ws, itemId, booked.text, false)) ?? booked.u;
    }
  }
  // Which post a comment sits on decides what it is about: a post made here belongs to one product; any other post is not assumed to be about anything.
  let pinned: string | null = null;
  if (item.kind === 'comment' && item.external_ref) {
    const own = await withWorkspace(ws, (db) => one(db, `select c.listing_id from deliveries d join post_versions p on p.id = d.post_version_id join campaigns c on c.id = p.campaign_id where d.provider_media_id = $1 limit 1`, [item.external_ref]));
    const tied = own?.listing_id ? own : await withWorkspace(ws, (db) => one(db, 'select listing_id from post_links where external_ref = $1', [item.external_ref]));
    pinned = tied?.listing_id && ctx.listings.some((l) => l.id === tied.listing_id) ? tied.listing_id : null;
  }
  // A comment that came in as a live notification has no caption yet: read the post's once and keep it.
  if (item.kind === 'comment' && item.external_ref && !item.context && !pinned) {
    const conn = await withWorkspace(ws, (db) => one(db, 'select provider, account_id from connections where id = $1', [item.connection_id]));
    if (conn?.provider === 'outstand') {
      const caption = await postCaption(String(conn.account_id), String(item.external_ref)).catch(() => null);
      if (caption) { item.context = caption; await withWorkspace(ws, (db) => db.query('update inbox_items set context = $2 where id = $1', [itemId, caption])); }
    }
  }
  const seen = { ...item, pinned, assume: item.kind !== 'comment' };
  if (pinned) seen.context = [ctx.listings.find((l) => l.id === pinned)?.title, item.context].filter(Boolean).join(' · ');
  const t = ctx.draftOthers || force ? await triage(ws, seen, ctx.listings, ctx.agent, ctx.voice, ctx.profile) : { ...triageByRules(seen, ctx.listings, ctx.agent), reply: '', reason: undefined };
  // A showing request for a listing with availability set is answered with real open times, not a vague promise.
  let offered: Slot[] | null = null;
  if (t.intent === 'showing' && t.listingId && (ctx.draftOthers || force)) {
    const slots = await withWorkspace(ws, (db) => openSlots(db, t.listingId!, 3));
    const title = ctx.listings.find((l) => l.id === t.listingId)?.title ?? 'the home';
    if (slots.length) {
      offered = slots; t.simple = false;
      t.reply = `Thanks for reaching out! I can show ${title} at ${slots.length === 1 ? 'this time' : 'these times'}:\n${slots.map((s) => `• ${s.label}`).join('\n')}\n${slots.length === 1 ? 'Does that work for you?' : 'Which works best for you?'}`;
      t.reason = 'They asked for a showing. These are the next open times from the availability you set on the listing.';
    } else t.reason = `${t.reason ? `${t.reason} ` : ''}Set showing availability on the listing and Shebly will offer real times.`.trim();
  }
  // Someone who wants to buy, and whose email we do not have, is asked for it: in the message itself, or in the
  // private version of a comment reply. Never under a post, where an address would be public.
  let dmExtra: string | null = null;
  if (ctx.capture.askEmail && t.intent !== 'spam' && !SENSITIVE.test(item.body) && ((t.tags ?? []).includes('buying_interest') || t.intent === 'price') && !findContact(item.body).email && t.reply && (ctx.draftOthers || force)) {
    const has = item.from_handle ? await withWorkspace(ws, (db) => one(db, 'select email from contacts where lower(ig_handle) = lower($1)', [item.from_handle])) : null;
    if (!has?.email) { if (item.kind === 'dm') t.reply = `${t.reply} ${askLine(ctx.capture)}`.slice(0, 990); else dmExtra = askLine(ctx.capture); }
  }
  const updated = await withWorkspace(ws, async (db) => {
    const status = t.intent === 'spam' ? 'dismissed' : 'drafted';
    const u = await one(db, `update inbox_items set intent = $2, priority = $3, simple = $4, listing_id = $5, draft_reply = $6, reason = $8, offered_slots = $9, tags = $10, sentiment = $11, alt_replies = $12, dm_extra = $13, coupon = false, status = case when status in ('new','drafted','failed') then $7 else status end
      where id = $1 returning *`, [itemId, t.intent, t.priority, t.simple, t.listingId, t.reply || null, status, t.reason ?? null, offered ? JSON.stringify(offered) : null, t.tags ?? [], t.sentiment ?? null, JSON.stringify(offered ? [] : t.alternatives ?? []), dmExtra]);
    if (['showing', 'price', 'availability'].includes(t.intent) && !(await one(db, 'select 1 from leads where inbox_item_id = $1', [itemId]))) {
      const lead = await one(db, `insert into leads(workspace_id, source, listing_id, inbox_item_id, handle, name, message, follow_up_at) values ($1,$2,$3,$4,$5,$5,$6, now()) returning id`,
        [ws, item.kind, t.listingId, itemId, item.from_handle, item.body.slice(0, 1000)]);
      await emit(db, ws, 'lead.created', { leadId: lead.id });
    }
    if (isFashion() && t.intent !== 'spam' && item.from_handle) {
      const owner = await one(db, `select user_id from members where role = 'owner' order by created_at limit 1`);
      const known = await one(db, 'select id, stage from contacts where lower(ig_handle) = lower($1)', [item.from_handle]);
      if (!known && owner) await contactFromItem(db, ws, owner.user_id, itemId).catch(() => null);
      // Someone who only followed along and now asks about a product has moved a step closer.
      else if (known?.stage === 'follower' && ['price', 'details', 'availability'].includes(t.intent)) await db.query(`update contacts set stage = 'shopper', updated_at = now() where id = $1`, [known.id]);
    }
    if (t.priority <= 1) await notify(db, ws, { kind: 'inbox_reply', subjectType: 'inbox_item', subjectId: itemId, title: `@${item.from_handle || 'someone'} ${t.intent === 'showing' ? 'wants a showing' : 'asked a question'}`, body: item.body.slice(0, 140), link: `/inbox?item=${itemId}` });
    await emit(db, ws, 'inbox.updated', { itemId });
    return u;
  });
  // Auto mode for replies: send what was just drafted, within the level the owner chose and a daily ceiling.
  const shared = t.intent === 'spam' ? {} : findContact(item.body);
  if (item.kind === 'dm' && item.from_handle && (shared.email || shared.phone) && updated && ['new', 'drafted'].includes(updated.status)) {
    const thanks = await withWorkspace(ws, async (db) => {
      const saved = await saveShared(db, ws, item.from_handle, shared);
      if (!saved || !saved.took.length) return null;
      const coupon = saved.hadCoupon ? null : couponMessage(ctx.capture);
      const text = coupon ?? DEFAULT_THANKS;
      await db.query(`update inbox_items set draft_reply = $2, alt_replies = '[]', simple = true, coupon = $3, reason = $4 where id = $1`,
        [itemId, text, Boolean(coupon), `They shared their ${saved.took.join(' and ')}, now saved on their record. ${coupon ? 'This is your coupon message.' : 'This is a plain thank-you.'}`]);
      await emit(db, ws, 'contact.updated', { contactId: saved.contactId });
      await emit(db, ws, 'inbox.updated', { itemId });
      return text;
    });
    if (thanks) return force ? withWorkspace(ws, (db) => one(db, 'select * from inbox_items where id = $1', [itemId])) : (await autoSend(ws, itemId, thanks, true)) ?? withWorkspace(ws, (db) => one(db, 'select * from inbox_items where id = $1', [itemId]));
  }
  if (t.intent === 'spam' && item.kind === 'comment' && item.status === 'new' && !item.hidden_at) {
    const w = await withWorkspace(ws, (db) => one(db, 'select auto_hide_spam, kill_switch from workspaces limit 1'));
    if (w?.auto_hide_spam && !w.kill_switch) await hideComment(ws, null, itemId, true).catch(() => {});
  }
  if (updated?.status === 'drafted' && t.reply && !force) return (await autoSend(ws, itemId, t.reply, t.simple)) ?? updated;
  return updated;
}

/** Auto mode for replies: sends what was just drafted, within the level the owner chose and a daily ceiling. Null when it did not send. */
async function autoSend(ws: string, itemId: string, text: string, simple: boolean) {
  const auto = await withWorkspace(ws, async (db) => {
    const w = await one(db, 'select auto_reply, auto_reply_dm, kill_switch from workspaces limit 1');
    if (!w || w.auto_reply === 'off' || w.kill_switch || (w.auto_reply === 'simple' && !simple)) return null;
    const item = await one(db, `select i.kind, i.body, i.intent, i.external_ref, i.author_ref, i.listing_id, i.dm_extra, l.title, l.source_url, r.facts, c.provider
      from inbox_items i join connections c on c.id = i.connection_id left join listings l on l.id = i.listing_id left join listing_revisions r on r.id = l.current_revision_id where i.id = $1`, [itemId]);
    if (!item) return null;
    // The cap is per post for comments (one busy post cannot use up another's), and per day for messages.
    const sent = item.kind === 'comment' && item.external_ref
      ? await one(db, `select count(*)::int as n from inbox_items where auto_replied and kind = 'comment' and external_ref = $1 and replied_at > now() - interval '24 hours'`, [item.external_ref])
      : await one(db, `select count(*)::int as n from inbox_items where auto_replied and kind = 'dm' and replied_at > now() - interval '24 hours'`);
    if (sent.n >= AUTO_REPLY_LIMIT) return null;
    return { w, item };
  });
  if (!auto) return null;
  const { w, item } = auto;
  // A product question left as a comment can be answered where a link can be tapped: one private message, and a short note under the post.
  const cap = await withWorkspace(ws, async (db) => ({ c: await getCapture(db, ws), pages: await enquiryLinks(db) }));
  const url = productLink(cap.c, cap.pages, item.listing_id, item.facts, item.source_url);
  if (w.auto_reply_dm && item.kind === 'comment' && item.author_ref && item.listing_id && url && ['price', 'details', 'availability'].includes(item.intent) && inboxFor(item.provider)?.privateReply) {
    try {
      const done = await sendReply(ws, null, itemId, dmVersion(item.body, text, item.title, url, item.dm_extra), 'dm');
      await acknowledge(ws, itemId).catch(() => {});
      return done;
    } catch { /* the private message was refused (for example, one was already sent): answer under the post as usual */
      await withWorkspace(ws, (db) => db.query(`update inbox_items set status = 'drafted', last_error = null where id = $1 and status = 'failed'`, [itemId]));
    }
  }
  try { return await sendReply(ws, null, itemId, text, 'public'); } catch { return null; /* stays drafted for a person */ }
}

/** After a comment was answered by private message: a short public note, so the commenter and others know to look. */
async function acknowledge(ws: string, itemId: string, note = 'Thanks for asking! We just sent you a message with the details.') {
  const r = await withWorkspace(ws, (db) => one(db, 'select i.kind, i.external_id, i.external_ref, c.* from inbox_items i join connections c on c.id = i.connection_id where i.id = $1', [itemId]));
  const adapter = r ? inboxFor(r.provider) : null;
  if (!adapter || !r.external_ref) return;
  await adapter.reply(toProviderConnection(r), { kind: 'comment', externalId: r.external_id, externalRef: r.external_ref }, note.slice(0, 300));
}

/** Sends a reply to Instagram. The row is claimed first, so two clicks or two workers cannot send twice. */
export async function sendReply(ws: string, userId: string | null, itemId: string, text: string, via: 'public' | 'dm' = 'public') {
  text = text.trim();
  if (!text) throw new HttpError(400, 'Write a reply first.');
  const claim = await withWorkspace(ws, async (db) => {
    const item = await one(db, `update inbox_items set status = 'sending', last_error = null where id = $1 and status in ('new','drafted','failed') returning *`, [itemId]);
    if (!item) throw new HttpError(409, 'This message was already answered or is being sent.');
    if (via === 'dm' && item.kind !== 'comment') throw new HttpError(422, 'Only a comment can be answered in a direct message this way.');
    const limit = item.kind === 'comment' && via === 'public' ? 300 : 1000;
    if (text.length > limit) throw new HttpError(422, `Keep ${limit === 300 ? 'comment replies' : 'messages'} under ${limit} characters.`);
    const conn = await one(db, `select * from connections where id = $1 and state = 'active'`, [item.connection_id]);
    if (!conn) throw new HttpError(409, 'Reconnect Instagram before replying.');
    // Links to the owner's own store are marked with the post they answer, so an order that follows can be traced to it.
    text = stampLinks(text, await storeHosts(db), item.kind === 'comment' && item.external_ref ? `c_${item.external_ref}` : 'dm', limit);
    return { item, conn };
  });
  const adapter = inboxFor(claim.conn.provider);
  try {
    if (!adapter) throw new ProviderError('This connection cannot send replies.', 'definite', { permanent: true });
    if (via === 'dm') {
      if (!adapter.privateReply) throw new ProviderError('This connection cannot answer a comment in a direct message. Reply in public instead.', 'definite', { permanent: true });
      await adapter.privateReply(toProviderConnection(claim.conn), { externalId: claim.item.external_id, authorRef: claim.item.author_ref }, text);
    } else await adapter.reply(toProviderConnection(claim.conn), { kind: claim.item.kind, externalId: claim.item.external_id, externalRef: claim.item.external_ref }, text);
  } catch (e: any) {
    // An unknown outcome may have been delivered: it is not offered for an automatic resend.
    const unknown = e instanceof ProviderError && e.outcome === 'unknown';
    const message = unknown ? 'Instagram did not confirm this reply. Check the conversation on Instagram before sending again.' : String(e?.message ?? e).slice(0, 300);
    await withWorkspace(ws, async (db) => {
      await db.query(`update inbox_items set status = 'failed', last_error = $2 where id = $1`, [itemId, message]);
      await emit(db, ws, 'inbox.updated', { itemId });
    });
    throw new HttpError(502, message);
  }
  return withWorkspace(ws, async (db) => {
    const u = await one(db, `update inbox_items set status = 'replied', reply_text = $2, replied_at = now(), replied_by = $3, auto_replied = $4, reply_via = $5 where id = $1 returning *`, [itemId, text, userId, userId === null, via]);
    await clearNotifications(db, itemId, ['inbox_reply']);
    if (u.coupon && u.from_handle) await markCoupon(db, u.from_handle);
    if (u.showing_id) {
      // The buyer has now been told, so the held time becomes a confirmed showing.
      const s = await one(db, `update showings set status = 'confirmed' where id = $1 and status = 'requested' returning id, address, start_at`, [u.showing_id]);
      if (s) {
        const zone = (await one(db, 'select timezone from workspaces limit 1')).timezone as string;
        await notify(db, ws, { kind: 'showing_booked', subjectType: 'inbox_item', subjectId: itemId, title: `Showing booked at ${s.address}`, body: `${slotLabel(s.start_at, zone)} with @${u.from_handle}. It is on your calendar.`, link: '/clients/showings' });
        await emit(db, ws, 'showing.updated', { showingId: s.id });
      }
    }
    await audit(db, ws, userId ? { type: 'user', id: userId } : { type: 'system' }, 'inbox.replied', itemId, { kind: claim.item.kind, auto: userId === null, via });
    await emit(db, ws, 'inbox.updated', { itemId });
    return u;
  });
}

export async function dismissItem(db: Db, ws: string, itemId: string) {
  const u = await one(db, `update inbox_items set status = 'dismissed' where id = $1 and status in ('new','drafted','failed') returning id`, [itemId]);
  if (!u) throw new HttpError(409, 'This message was already handled.');
  await clearNotifications(db, itemId, ['inbox_reply']);
  await emit(db, ws, 'inbox.updated', { itemId });
}

/** The most replies auto mode will send for one workspace in a day, so a flood of comments cannot become a flood of replies. */
/** Automatic replies in 24 hours: on any one post's comments, and separately across direct messages. */
export const AUTO_REPLY_LIMIT = 500;

/** Brings in new items for one workspace and drafts replies for them. */
export async function syncWorkspaceInbox(ws: string): Promise<{ added: number; available: boolean; reason?: string }> {
  const conn = await withWorkspace(ws, (db) => one(db, `select * from connections where state = 'active' order by created_at limit 1`));
  if (!conn) return { added: 0, available: false, reason: 'Connect Instagram first.' };
  const adapter = inboxFor(conn.provider);
  if (!adapter) return { added: 0, available: false, reason: 'This kind of connection cannot read messages yet.' };
  const mode = (await withWorkspace(ws, (db) => one(db, 'select reply_mode from workspaces limit 1')))?.reply_mode;
  if (mode === 'off') return { added: 0, available: true };
  const last = await withWorkspace(ws, (db) => one(db, 'select max(received_at) as at from inbox_items where connection_id = $1', [conn.id]));
  const since = last?.at ? new Date(new Date(last.at).getTime() - 60_000) : new Date(Date.now() - 7 * 86400_000);
  let items: InboundItem[];
  try {
    items = await adapter.fetch(toProviderConnection(conn), since);
  } catch (e: any) {
    await withWorkspace(ws, (db) => db.query('update connections set can_inbox = false where id = $1', [conn.id]));
    return { added: 0, available: false, reason: e instanceof ProviderError && (e.opts.reconnect || e.opts.permanent) ? 'Instagram has not granted access to messages and comments for this connection.' : 'Instagram could not be reached. It will be tried again shortly.' };
  }
  const fresh = await storeInbound(ws, conn, items);
  for (const id of fresh) { try { await draftReply(ws, id); } catch { /* stays new; the agent can still answer by hand */ } }
  // Messages from before tags existed get theirs from the plain rules, once.
  await withWorkspace(ws, async (db) => {
    for (const r of await many(db, `select id, body, intent from inbox_items where sentiment is null limit 300`)) {
      const t = tagsByRules(String(r.body), String(r.intent ?? 'general'));
      await db.query('update inbox_items set tags = $2, sentiment = $3 where id = $1', [r.id, t.tags, t.sentiment]);
    }
  });
  return { added: fresh.length, available: true };
}

/**
 * Ties an Instagram post to a product (or unties it), then redrafts the comments still waiting on that post,
 * so they are answered about that product.
 */
export async function linkPost(ws: string, userId: string, postRef: string, listingId: string | null) {
  const open = await withWorkspace(ws, async (db) => {
    if (await one(db, 'select 1 from deliveries where provider_media_id = $1', [postRef])) throw new HttpError(409, 'This post was made here, so it already belongs to its product.');
    if (listingId) {
      // Any product can be tied to a post, so its value can be worked out. Replies still only ever quote confirmed products.
      if (!(await one(db, 'select 1 from listings where id = $1', [listingId]))) throw new HttpError(422, 'Choose a product from your catalogue.');
      await db.query(`insert into post_links(workspace_id, external_ref, listing_id, created_by) values ($1,$2,$3,$4) on conflict (workspace_id, external_ref) do update set listing_id = excluded.listing_id, created_by = excluded.created_by, auto = false, created_at = now()`, [ws, postRef, listingId, userId]);
    } else await db.query('delete from post_links where external_ref = $1', [postRef]);
    await audit(db, ws, { type: 'user', id: userId }, 'post.linked', postRef, { listingId });
    return many(db, `select id from inbox_items where kind = 'comment' and external_ref = $1 and status in ('new','drafted','failed') and template_id is null`, [postRef]);
  });
  // Redrafted for a person to read: tying a post never sends anything by itself.
  for (const r of open) { try { await draftReply(ws, r.id, true); } catch { /* keeps its earlier draft */ } }
  await withWorkspace(ws, (db) => emit(db, ws, 'inbox.updated', {}));
  return { linked: Boolean(listingId), redrafted: open.length };
}

/** Hides a comment on Instagram, or shows it again. A hidden comment needs no answer, so it is closed here too. */
export async function hideComment(ws: string, userId: string | null, itemId: string, hidden: boolean) {
  const r = await withWorkspace(ws, (db) => one(db, 'select i.kind, i.external_id, i.external_ref, i.hidden_at, i.status, c.* from inbox_items i join connections c on c.id = i.connection_id where i.id = $1', [itemId]));
  if (!r) throw new HttpError(404, 'Message not found.');
  if (r.kind !== 'comment') throw new HttpError(422, 'Only a comment can be hidden.');
  const adapter = inboxFor(r.provider);
  if (!adapter?.hide) throw new HttpError(422, 'This connection cannot hide comments.');
  try { await adapter.hide(toProviderConnection(r), { externalId: r.external_id, externalRef: r.external_ref }, hidden); }
  catch (e: any) { throw new HttpError(502, /permission|forbidden|403|interactions/i.test(String(e?.message)) ? 'The Instagram connection is not allowed to hide comments yet. Its access needs the permission to moderate comments.' : String(e?.message ?? e).slice(0, 240)); }
  return withWorkspace(ws, async (db) => {
    const u = await one(db, `update inbox_items set hidden_at = case when $2 then now() else null end, hidden_auto = $3, status = case when $2 and status in ('new','drafted','failed') then 'dismissed' else status end,
      reason = case when $2 then $4 else reason end where id = $1 returning id, status, hidden_at`, [itemId, hidden, hidden && userId === null, userId === null ? 'It looked like spam, so it was hidden on Instagram.' : 'Hidden on Instagram.']);
    await audit(db, ws, userId ? { type: 'user', id: userId } : { type: 'system' }, hidden ? 'inbox.hidden' : 'inbox.unhidden', itemId, {});
    await emit(db, ws, 'inbox.updated', { itemId });
    return { hidden: Boolean(u.hidden_at) };
  });
}

/** Stores inbound items once each and returns the ids of the new ones. */
async function storeInbound(ws: string, conn: any, items: InboundItem[]): Promise<string[]> {
  return withWorkspace(ws, async (db) => {
    if (!conn.can_inbox) await db.query('update connections set can_inbox = true where id = $1', [conn.id]);
    const ids: string[] = [];
    for (const i of items.slice(0, 50)) {
      const r = await one(db, `insert into inbox_items(workspace_id, connection_id, kind, external_id, external_ref, from_handle, body, context, received_at, author_ref)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (workspace_id, kind, external_id) do nothing returning id`,
        [ws, conn.id, i.kind, i.externalId, i.externalRef, i.fromHandle.slice(0, 60), i.body.slice(0, 2000), i.context, i.receivedAt, i.authorRef ?? null]);
      // The same comment can arrive twice (an event, then the poll). Whichever knows more fills in the gaps.
      if (!r && (i.authorRef || i.externalRef)) await db.query(`update inbox_items set author_ref = coalesce(author_ref, $3), external_ref = coalesce(external_ref, $4) where workspace_id = $1 and kind = $5 and external_id = $2`, [ws, i.externalId, i.authorRef ?? null, i.externalRef, i.kind]);
      if (r) {
        ids.push(r.id);
        // Someone already in the CRM wrote in: remember their Instagram id (it is what a DM is addressed to) and tell the agent.
        const known = i.fromHandle ? await one(db, 'select id, name from contacts where lower(ig_handle) = lower($1)', [i.fromHandle]) : null;
        if (known) {
          if (i.kind === 'dm' && i.externalRef) await db.query('update contacts set ig_user_id = $2 where id = $1 and ig_user_id is distinct from $2', [known.id, i.externalRef]);
          await notify(db, ws, { kind: 'contact_replied', subjectType: 'contact', subjectId: known.id, periodKey: r.id, title: `${known.name} ${i.kind === 'dm' ? 'messaged you' : 'commented'} on Instagram`, body: i.body.slice(0, 140), link: `/clients/nurture?contact=${known.id}` });
          await emit(db, ws, 'contact.updated', { contactId: known.id });
        }
      }
    }
    return ids;
  });
}
/** Items that arrived as events rather than through a poll: stored, then triaged and drafted like any other. */
/**
 * Brings in a whole history of comments at once. Every one is stored and sorted by the plain rules straight away;
 * replies are drafted afterwards, a few at a time, the ones that ask, want or complain first. A year of comments
 * would otherwise hold the request open for many minutes.
 */
export async function ingestHistory(ws: string, connectionId: string, items: InboundItem[]): Promise<number> {
  const conn = await withWorkspace(ws, (db) => one(db, `select * from connections where id = $1 and state = 'active'`, [connectionId]));
  const mode = (await withWorkspace(ws, (db) => one(db, 'select reply_mode from workspaces limit 1')))?.reply_mode;
  if (!conn || mode === 'off') return 0;
  let added = 0;
  for (let k = 0; k < items.length; k += 50) {
    const ids = await storeInbound(ws, conn, items.slice(k, k + 50));
    added += ids.length;
    if (ids.length) await withWorkspace(ws, async (db) => {
      for (const r of await many(db, 'select id, body from inbox_items where id = any($1)', [ids])) { const t = tagsByRules(String(r.body), 'general'); await db.query('update inbox_items set tags = $2, sentiment = $3 where id = $1', [r.id, t.tags, t.sentiment]); }
    });
  }
  if (added) await withWorkspace(ws, (db) => emit(db, ws, 'inbox.updated', {}));
  return added;
}
/** Drafts replies for messages that arrived in bulk and have none yet: buyers, questions and complaints before praise. */
export async function draftBacklog(ws: string, limit = 10): Promise<number> {
  const rows = await withWorkspace(ws, (db) => many(db, `select id from inbox_items where status = 'new' and draft_reply is null and intent is null
    order by ('buying_interest' = any(tags)) desc, (tags && array['question','price','sizing','shipping','complaint','order_issue']::text[]) desc, received_at desc limit $1`, [limit]));
  let n = 0;
  // Drafted for a person to read: a comment from months ago is never answered automatically, whatever the auto-send settings say.
  for (const r of rows) { try { await draftReply(ws, r.id as string, true); n++; } catch { /* tried again on the next pass */ } }
  return n;
}
export async function ingestInbound(ws: string, connectionId: string, items: InboundItem[]): Promise<number> {
  const conn = await withWorkspace(ws, (db) => one(db, `select * from connections where id = $1 and state = 'active'`, [connectionId]));
  const mode = (await withWorkspace(ws, (db) => one(db, 'select reply_mode from workspaces limit 1')))?.reply_mode;
  if (!conn || mode === 'off') return 0;
  const fresh = await storeInbound(ws, conn, items);
  for (const id of fresh) { try { await draftReply(ws, id); } catch { /* stays new */ } }
  return fresh.length;
}

/** Cron: every workspace with an active connection. One failing workspace does not stop the rest. */
export async function syncAllInboxes() {
  const rows = await many(ownerPool, `select distinct c.workspace_id from connections c join workspaces w on w.id = c.workspace_id
    where c.state = 'active' and c.provider in ('sandbox','composio','outstand') and w.reply_mode <> 'off' and not w.kill_switch
      and (c.can_inbox or c.provider in ('sandbox','outstand') or extract(minute from now()) < 5)`); // a connection without inbox access is retried hourly, not every run
  for (const r of rows) { try { await syncWorkspaceInbox(r.workspace_id); await draftBacklog(r.workspace_id, 10); const { fillPostMedia } = await import('./postMedia.js'); await fillPostMedia(r.workspace_id, 3); const { matchNewPosts } = await import('./postMatch.js'); await matchNewPosts(r.workspace_id); const { autoLeads } = await import('./leadValue.js'); await autoLeads(r.workspace_id); } catch (e) { console.warn(JSON.stringify({ level: 'warn', kind: 'inbox_sync_failed', workspaceId: r.workspace_id, error: String((e as Error)?.message ?? e).slice(0, 200) })); } }
}

export async function listInbox(db: Db, filter: 'open' | 'done' | 'all') {
  const where = filter === 'open' ? `i.status in ('new','drafted','failed','sending')` : filter === 'done' ? `i.status in ('replied','dismissed')` : 'true';
  const rows = await many(db, `select i.id, i.kind, i.from_handle as "from", i.body, i.context, i.received_at as "receivedAt", i.intent, i.priority, i.simple, i.status, i.reason,
      i.draft_reply as "draftReply", i.dm_extra as "dmExtra", i.coupon, i.alt_replies as "options", i.tags, i.sentiment, i.hidden_at as "hiddenAt", i.hidden_auto as "hiddenAuto", i.reply_text as "replyText", i.replied_at as "repliedAt", i.auto_replied as "autoReplied", i.last_error as "lastError",
      i.listing_id as "listingId", l.title as "listingTitle", l.source_url as "sourceUrl", r.facts, t.kind as "templateKind", i.reply_via as "replyVia", (i.kind = 'comment' and i.author_ref is not null) as "hasAuthor", case when i.kind = 'comment' then i.external_ref end as "postRef",
      (select pl.listing_id from post_links pl where pl.external_ref = i.external_ref) as "postListingId",
      exists(select 1 from deliveries d where d.provider_media_id = i.external_ref) as "postMadeHere",
      (select a.object_key from assets a where a.listing_id = l.id and a.kind = 'photo' order by a.position limit 1) as cover_key,
      (select ld.id from leads ld where ld.inbox_item_id = i.id limit 1) as "leadId",
      (select c.id from contacts c where i.from_handle <> '' and lower(c.ig_handle) = lower(i.from_handle) limit 1) as "contactId"
    from inbox_items i left join listings l on l.id = i.listing_id left join listing_revisions r on r.id = l.current_revision_id left join auto_templates t on t.id = i.template_id
    where ${where} order by (i.status in ('replied','dismissed')), i.priority, ('buying_interest' = any(i.tags)) desc, i.received_at desc limit 400`);
  const signed = new Map<string, string>();
  for (const k of new Set(rows.map((x) => x.cover_key).filter(Boolean))) signed.set(k, await storage.signedUrl(k, 3600));
  const cap: Capture = await getCapture(db, (await one(db, 'select id from workspaces limit 1'))?.id ?? ''), pages = cap.link === 'page' ? await enquiryLinks(db) : new Map<string, string>();
  const items = rows.map(({ facts, cover_key, sourceUrl, dmExtra, ...x }) => ({ ...x, draftDm: x.kind === 'comment' && x.draftReply && !x.templateKind ? dmVersion(x.body, x.draftReply, x.listingTitle ?? null, productLink(cap, pages, x.listingId, facts, sourceUrl), dmExtra) : null, listing: x.listingId ? { id: x.listingId, title: x.listingTitle, price: facts?.price ?? null, place: [facts?.city, facts?.state].filter(Boolean).join(', '), cover: cover_key ? signed.get(cover_key) : null } : null }));
  const conn = await one(db, `select handle, provider, can_inbox from connections where state = 'active' order by created_at limit 1`);
  const w = await one(db, 'select reply_mode, auto_send from workspaces limit 1');
  const counts = await one(db, `select count(*) filter (where status in ('new','drafted','failed'))::int as open, count(*) filter (where status in ('new','drafted','failed') and draft_reply is not null)::int as drafts,
    count(*) filter (where status = 'replied')::int as replied from inbox_items`);
  return { items, counts, replyMode: w.reply_mode, autoSend: w.auto_send, connection: conn ? { handle: conn.handle, simulated: conn.provider === 'sandbox', canInbox: conn.can_inbox || conn.provider === 'sandbox', canPrivateReply: Boolean(inboxFor(conn.provider)?.privateReply) } : null };
}

/** Saves the agent's edit of a suggested reply without sending it. */
export async function saveDraft(db: Db, ws: string, itemId: string, text: string) {
  const u = await one(db, `update inbox_items set draft_reply = $2, status = 'drafted' where id = $1 and status in ('new','drafted','failed') returning id`, [itemId, text.trim() || null]);
  if (!u) throw new HttpError(409, 'This message was already handled.');
  await emit(db, ws, 'inbox.updated', { itemId });
}

/** Rewrites a reply shorter or warmer. The meaning and the facts stay the same. */
export async function rewriteReply(ws: string, itemId: string, tone: 'shorter' | 'warmer', text: string) {
  const item = await withWorkspace(ws, (db) => one(db, 'select kind, body from inbox_items where id = $1', [itemId]));
  if (!item) throw new HttpError(404, 'Message not found.');
  text = text.trim();
  if (!text) throw new HttpError(400, 'Write a reply first.');
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text];
  let out = tone === 'shorter' ? sentences.slice(0, Math.max(1, Math.ceil(sentences.length / 2))).join('').trim() : /^(thanks|thank you|hi|hello)/i.test(text) ? text : `Thanks so much for reaching out! ${text}`;
  const r = await completeJson({
    tier: 'fast',
    system: `You edit a real estate agent's reply to an Instagram ${item.kind === 'dm' ? 'message' : 'comment'}. Keep every fact, number and commitment exactly as written and add none. No hashtags, at most one emoji.`,
    task: tone === 'shorter' ? 'Make the reply about half as long while keeping its question or next step. Reply with {"reply":"..."}.' : 'Make the reply warmer and more personal without making it longer than one extra short sentence. Reply with {"reply":"..."}.',
    data: { theirMessage: item.body, reply: text }, schema: z.object({ reply: z.string().min(2).max(900) }), maxTokens: 400,
  });
  if (r) {
    await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'inbox_rewrite', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
    // A rewrite that introduces a number the original did not have is discarded.
    const nums = (t: string) => new Set(t.match(/\d[\d,.]*/g) ?? []);
    const before = nums(text);
    if ([...nums(r.data.reply)].every((n) => before.has(n))) out = r.data.reply.trim();
  }
  await withWorkspace(ws, (db) => saveDraft(db, ws, itemId, out));
  return { reply: out };
}

/** Adds the person behind a message to the leads list, once. */
export async function leadFromItem(db: Db, ws: string, itemId: string) {
  const item = await one(db, 'select * from inbox_items where id = $1', [itemId]);
  if (!item) throw new HttpError(404, 'Message not found.');
  const existing = await one(db, 'select id from leads where inbox_item_id = $1', [itemId]);
  if (existing) return { id: existing.id as string, created: false };
  const lead = await one(db, `insert into leads(workspace_id, source, listing_id, inbox_item_id, handle, name, message, follow_up_at) values ($1,$2,$3,$4,$5,$5,$6, now()) returning id`,
    [ws, item.kind, item.listing_id, itemId, item.from_handle, String(item.body).slice(0, 1000)]);
  await emit(db, ws, 'lead.created', { leadId: lead.id });
  await emit(db, ws, 'inbox.updated', { itemId });
  return { id: lead.id as string, created: true };
}

/** Adds the person behind a message or comment to the CRM, keyed by their Instagram handle. */
export async function contactFromItem(db: Db, ws: string, userId: string, itemId: string) {
  const item = await one(db, 'select * from inbox_items where id = $1', [itemId]);
  if (!item) throw new HttpError(404, 'Message not found.');
  if (!item.from_handle) throw new HttpError(422, 'Instagram did not say who sent this, so it cannot be added as a contact.');
  const existing = await one(db, 'select id from contacts where lower(ig_handle) = lower($1)', [item.from_handle]);
  if (existing) return { id: existing.id as string, created: false };
  const { createContact } = await import('./crm.js');
  const asked = item.intent === 'showing' || item.intent === 'price' || item.intent === 'availability' || item.intent === 'details';
  const stage = isFashion() ? (asked ? 'shopper' : 'follower') : asked ? 'buyer_lead' : 'other';
  const c = await createContact(db, ws, userId, { name: `@${item.from_handle}`, igHandle: item.from_handle, igUserId: item.kind === 'dm' ? item.external_ref ?? undefined : undefined, stage, listingId: item.listing_id, nextLabel: 'Follow up on their message', notes: `First reached out on Instagram: "${String(item.body).slice(0, 200)}"` });
  await emit(db, ws, 'inbox.updated', { itemId });
  return { id: c.id, created: true };
}

// Which product this deployment is, as the server describes it (GET /api/product). RealtorOS is the default and its
// wording is what the screens are written in. For a store, w() swaps the handful of words that differ, so a screen
// written once reads correctly in both products. It is applied to the app's own labels, never to what people typed.

export interface FactField { key: string; label: string; kind: 'text' | 'money' | 'number' | 'long'; max?: number; required?: boolean; hint?: string }
interface Noun { one: string; many: string; One: string; Many: string }
export interface Product {
  id: 'realtor' | 'fashion'; name: string; assistant: string; tagline: string;
  record: Noun; person: Noun; launch: { noun: string; verb: string; tag: string };
  facts: FactField[]; required: string[]; hidden: string[]; stages: { id: string; label: string }[];
}

const REALTOR: Product = {
  id: 'realtor', name: 'RealtorOS', assistant: 'Shebly', tagline: 'A workspace for one agent: listings in, scheduled Instagram posts out.',
  record: { one: 'listing', many: 'listings', One: 'Listing', Many: 'Listings' }, person: { one: 'client', many: 'clients', One: 'Client', Many: 'Clients' },
  launch: { noun: 'launch', verb: 'Launch', tag: 'Just listed' }, facts: [], required: ['address', 'price'], hidden: [], stages: [],
};
let current: Product = REALTOR;
let swap: RegExp | null = null;
let words = new Map<string, string>();

export const product = () => current;
export const isStore = () => current.id === 'fashion';
/** True when this product does not have the named screen or section. */
export const hidden = (what: string) => current.hidden.includes(what);

/** Phrases first, then single words, so "listing facts" is handled before "listing". */
const STORE_WORDS: [string, string][] = [
  ['RealtorOS', '\u0000NAME'], ['listing facts', 'product details'], ['Listing facts', 'Product details'], ['Listing changes', 'Product changes'], ['listing page', 'product page'], ['Listing page', 'Product page'],
  ['listing photos', 'product photos'], ['listing photo', 'product photo'], ['Launch on Instagram', 'Drop on Instagram'], ['Instagram launch', 'Instagram drop'],
  ['Buyer pages', 'Shop pages'], ['Buyer quiz', 'Style quiz'], ['buyer quiz', 'style quiz'], ['Lead capture', 'Grow your list'], ['Clients overview', 'People'], ['CRM nurture', 'Follow-ups'],
  ['who asked about a home', 'who asked about a product'], ['about a home', 'about a product'], ['the home', 'the product'], ['a showing', 'a question'],
  ['Listings', 'Products'], ['listings', 'products'], ['Listing', 'Product'], ['listing', 'product'],
  ['Launches', 'Drops'], ['launches', 'drops'], ['Launch', 'Drop'], ['launch', 'drop'],
  ['Clients', 'People'], ['clients', 'people'], ['Client', 'Person'], ['client', 'person'],
  ['Leads', 'Subscribers'], ['leads', 'subscribers'], ['Lead', 'Subscriber'], ['lead', 'subscriber'],
  ['the agent', 'the owner'], ['Message me', 'Message us'],
];

export function setProduct(p: Product | null) {
  current = p && (p.id === 'fashion' || p.id === 'realtor') ? p : REALTOR;
  words = new Map(current.id === 'fashion' ? STORE_WORDS.map(([from, to]) => [from, to.replace('\u0000NAME', current.name)]) : []);
  // One pass with the longest phrases first, so a phrase is never taken apart by a shorter word inside it and
  // nothing that was just written is looked at again.
  const alt = [...words.keys()].sort((x, y) => y.length - x.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  swap = alt ? new RegExp(`(?<![A-Za-z])(?:${alt})(?![A-Za-z])`, 'g') : null;
  document.title = current.name;
}

/** The app's own wording for this product. Pass only text the app wrote, never a caption, a name or a message. */
export function w<T>(text: T): T {
  if (typeof text !== 'string' || !swap) return text;
  return text.replace(swap, (m) => words.get(m) ?? m) as T;
}

export async function loadProduct() {
  try { const r = await fetch('/api/product'); setProduct(r.ok ? ((await r.json()) as Product) : null); } catch { setProduct(null); }
}

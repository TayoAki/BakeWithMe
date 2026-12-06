// Which product this deployment is. One codebase runs as RealtorOS (real estate agents) or as the fashion product
// (independent fashion brands selling online), chosen by the PRODUCT setting at start-up. Each has its own database,
// address and customers. Everything a person reads that differs between the two is described here; logic that
// differs lives in fashion.ts and is reached through product() checks at the few places it applies.
//
// Internally the central record is still called a "listing". For a store it is a product; only the wording changes.
import { config } from '../config.js';

export type ProductId = 'realtor' | 'fashion';
export interface FactField { key: string; label: string; kind: 'text' | 'money' | 'number' | 'long'; max?: number; required?: boolean; hint?: string }
export interface Pack {
  id: ProductId;
  /** The product's name, as shown to customers. */
  name: string;
  assistant: string;
  /** One line under the name on sign-in and sign-up. */
  tagline: string;
  /** Who the customer is, for the AI's instructions: "a US real estate agent". */
  persona: string;
  /** What the central record is called. */
  record: { one: string; many: string; One: string; Many: string };
  /** What a person in the CRM is called. */
  person: { one: string; many: string; One: string; Many: string };
  /** What a launch is called and what it announces. */
  launch: { noun: string; verb: string; tag: string };
  /** The fields of a record, in the order the form shows them. */
  facts: FactField[];
  /** Fields that must be filled before a record can be confirmed. */
  required: string[];
  /** Screens this product does not have. */
  hidden: string[];
  /** Stages a person can be in, with their labels. */
  stages: { id: string; label: string }[];
}

const REALTOR: Pack = {
  id: 'realtor', name: 'RealtorOS', assistant: 'Shebly', tagline: 'A workspace for one agent: listings in, scheduled Instagram posts out.',
  persona: 'a US real estate agent',
  record: { one: 'listing', many: 'listings', One: 'Listing', Many: 'Listings' },
  person: { one: 'client', many: 'clients', One: 'Client', Many: 'Clients' },
  launch: { noun: 'launch', verb: 'Launch', tag: 'Just listed' },
  facts: [
    { key: 'address', label: 'Street address', kind: 'text', max: 200, required: true }, { key: 'city', label: 'City', kind: 'text', max: 80 }, { key: 'state', label: 'State', kind: 'text', max: 40 }, { key: 'zip', label: 'ZIP', kind: 'text', max: 12 },
    { key: 'price', label: 'Price', kind: 'money', required: true }, { key: 'beds', label: 'Bedrooms', kind: 'number' }, { key: 'baths', label: 'Bathrooms', kind: 'number' }, { key: 'sqft', label: 'Square feet', kind: 'number' },
    { key: 'propertyType', label: 'Property type', kind: 'text', max: 60 }, { key: 'description', label: 'Description', kind: 'long', max: 2000 },
  ],
  required: ['address', 'price'], hidden: [],
  stages: [{ id: 'buyer_lead', label: 'Buyer lead' }, { id: 'seller_lead', label: 'Seller lead' }, { id: 'past_client', label: 'Past client' }, { id: 'other', label: 'Other' }],
};

const FASHION: Pack = {
  id: 'fashion', name: process.env.PRODUCT_NAME?.trim() || 'StyleOS', assistant: 'Shebly', tagline: 'Run your brand from Instagram: products in, posts out, every follower a customer record.',
  persona: 'the owner of an independent fashion brand that sells online and finds its customers on Instagram',
  record: { one: 'product', many: 'products', One: 'Product', Many: 'Products' },
  person: { one: 'person', many: 'people', One: 'Person', Many: 'People' },
  launch: { noun: 'drop', verb: 'Drop', tag: 'New drop' },
  facts: [
    { key: 'name', label: 'Product name', kind: 'text', max: 120, required: true }, { key: 'price', label: 'Price', kind: 'money', required: true },
    { key: 'compareAtPrice', label: 'Was price (only if it is on sale)', kind: 'money', hint: 'The earlier price the product was really sold at.' },
    { key: 'category', label: 'Category', kind: 'text', max: 60, hint: 'For example: Dress, Outerwear, Denim' },
    { key: 'sizes', label: 'Sizes', kind: 'text', max: 120, hint: 'For example: XS, S, M, L, XL' }, { key: 'colors', label: 'Colors', kind: 'text', max: 120 },
    { key: 'materials', label: 'Materials', kind: 'text', max: 200, hint: 'As on the label. For example: 100% organic cotton' },
    { key: 'availability', label: 'Availability', kind: 'text', max: 40, hint: 'In stock, Low stock, Sold out or Pre-order' },
    { key: 'productUrl', label: 'Link to buy', kind: 'text', max: 300 }, { key: 'sku', label: 'SKU', kind: 'text', max: 60 },
    { key: 'description', label: 'Description', kind: 'long', max: 2000 },
  ],
  required: ['name', 'price'],
  hidden: ['showings', 'transactions', 'packs', 'post-close', 'showing-rules', 'print-realtor'],
  stages: [{ id: 'follower', label: 'Follower' }, { id: 'shopper', label: 'Asked about a product' }, { id: 'customer', label: 'Customer' }, { id: 'vip', label: 'VIP' }, { id: 'other', label: 'Other' }],
};

const PACKS: Record<ProductId, Pack> = { realtor: REALTOR, fashion: FASHION };
export const product = (): ProductId => (config.product === 'fashion' ? 'fashion' : 'realtor');
export const pack = (): Pack => PACKS[product()];
export const isFashion = () => product() === 'fashion';
/** What the web app needs to label itself: nothing here is secret. */
export const publicPack = () => { const p = pack(); return { id: p.id, name: p.name, assistant: p.assistant, tagline: p.tagline, record: p.record, person: p.person, launch: p.launch, facts: p.facts, required: p.required, hidden: p.hidden, stages: p.stages }; };

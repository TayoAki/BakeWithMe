// The one file in the admin area that knows what this product is. Everything else in this folder is generic:
// accounts, workspaces, sign-up control, cost and bug reports work the same for any product built on this base.
// To reuse the admin area for another industry, copy the folder and rewrite only this file.
//
// Each `sql` is run by the owner role across every workspace and must return rows of (workspace_id, n).

import { isFashion, pack } from '../vertical/index.js';

export interface Counter { key: string; label: string; sql: string }
export interface FunnelStep { key: string; label: string; /** Rows of (workspace_id) that have reached this step. */ sql: string }

const REALTOR = {
  product: 'RealtorOS',
  /** What one customer account does with the product, counted per workspace. Shown as columns and on the detail page. */
  counters: [
    { key: 'listings', label: 'Listings', sql: `select workspace_id, count(*)::int as n from listings where status <> 'archived' group by 1` },
    { key: 'scheduled', label: 'Posts scheduled', sql: `select workspace_id, count(*)::int as n from deliveries where status in ('scheduled','publishing') group by 1` },
    { key: 'published', label: 'Posts published', sql: `select workspace_id, count(*)::int as n from deliveries where status = 'confirmed' group by 1` },
    { key: 'messages', label: 'Messages received', sql: `select workspace_id, count(*)::int as n from inbox_items group by 1` },
    { key: 'replies', label: 'Replies sent', sql: `select workspace_id, count(*)::int as n from inbox_items where status = 'replied' group by 1` },
    { key: 'pages', label: 'Lead pages live', sql: `select workspace_id, count(*)::int as n from pages where published group by 1` },
    { key: 'leads', label: 'Leads', sql: `select workspace_id, count(*)::int as n from leads group by 1` },
    { key: 'contacts', label: 'Clients', sql: `select workspace_id, count(*)::int as n from contacts group by 1` },
    { key: 'designs', label: 'Designs made', sql: `select workspace_id, count(*)::int as n from designs group by 1` },
  ] as Counter[],
  /** The path from signing up to getting value, in order. Each step is counted on its own, so the drop between two steps is where people stall. */
  funnel: [
    { key: 'workspace', label: 'Created a workspace', sql: `select id as workspace_id from workspaces` },
    { key: 'connected', label: 'Connected Instagram', sql: `select distinct workspace_id from connections where state = 'active' and can_publish` },
    { key: 'listing', label: 'Confirmed a listing', sql: `select distinct workspace_id from listings where status = 'verified'` },
    { key: 'drafted', label: 'Had posts drafted', sql: `select distinct workspace_id from campaigns` },
    { key: 'scheduled', label: 'Approved and scheduled', sql: `select distinct workspace_id from deliveries` },
    { key: 'published', label: 'Published a post', sql: `select distinct workspace_id from deliveries where status = 'confirmed'` },
    { key: 'lead', label: 'Captured a lead', sql: `select distinct workspace_id from leads` },
  ] as FunnelStep[],
  /** Plain names for the kinds of metered cost the product records in usage_entries. */
  costKinds: { model_fast: 'AI, everyday model', model_escalation: 'AI, stronger model', render: 'Image rendering', source_fetch: 'Listing import' } as Record<string, string>,
  /** The connected account shown beside a workspace, if the product has one. Rows of (workspace_id, label). */
  connection: `select distinct on (workspace_id) workspace_id, '@' || handle || ' · ' || provider as label from connections where state = 'active' order by workspace_id, created_at desc`,
};

/** The same shape for a fashion store: products instead of listings, people instead of clients, no showings. */
const FASHION: typeof REALTOR = {
  ...REALTOR,
  product: pack().name,
  counters: [
    { key: 'listings', label: 'Products', sql: `select workspace_id, count(*)::int as n from listings where status <> 'archived' group by 1` },
    ...REALTOR.counters.filter((c) => ['scheduled', 'published', 'messages', 'replies', 'pages', 'designs'].includes(c.key)),
    { key: 'leads', label: 'Subscribers', sql: `select workspace_id, count(*)::int as n from leads group by 1` },
    { key: 'contacts', label: 'People', sql: `select workspace_id, count(*)::int as n from contacts group by 1` },
    { key: 'customers', label: 'Customers', sql: `select workspace_id, count(*)::int as n from contacts where stage in ('customer','vip') group by 1` },
  ],
  funnel: [
    REALTOR.funnel[0], REALTOR.funnel[1],
    { key: 'listing', label: 'Confirmed a product', sql: `select distinct workspace_id from listings where status = 'verified'` },
    { key: 'drafted', label: 'Had a drop drafted', sql: `select distinct workspace_id from campaigns` },
    REALTOR.funnel[4], REALTOR.funnel[5],
    { key: 'person', label: 'Heard from a follower', sql: `select distinct workspace_id from contacts` },
  ],
};
export const VERTICAL = isFashion() ? FASHION : REALTOR;

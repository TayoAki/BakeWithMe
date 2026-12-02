export interface ProviderConnection { accountId: string; handle: string; token: string | null }

export type ContainerStatus = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

export interface ContainerInput {
  kind: 'photo' | 'carousel_item' | 'carousel' | 'story' | 'reel';
  imageUrl?: string;
  videoUrl?: string;
  altText?: string;
  caption?: string;
  children?: string[];
}
export interface ProviderMedia { id: string; caption: string | null; permalink: string; timestamp: string; imageUrl?: string | null; likes?: number | null; comments?: number | null }
/** What Instagram reports for one published post. A number is null when Instagram does not report it for that format. */
export interface MediaStats {
  views: number | null; reach: number | null; likes: number | null; comments: number | null; saves: number | null; shares: number | null; replies: number | null; interactions: number | null;
  /** True when only likes and comments could be read because the connection lacks the insights permission. */
  partial: boolean;
}
export const emptyStats = (): MediaStats => ({ views: null, reach: null, likes: null, comments: null, saves: null, shares: null, replies: null, interactions: null, partial: false });
/** Metric names follow Meta's media insights; a name a format does not support fails the whole request, so each list is conservative. */
export const INSIGHT_METRICS = { feed: ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions'], reel: ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions'], story: ['views', 'reach', 'replies', 'shares', 'total_interactions'] } as const;
export type StatsKind = keyof typeof INSIGHT_METRICS;
/** Reads Meta's insights rows: [{ name, values: [{ value }] }] or [{ name, total_value: { value } }]. */
export function statsFromInsights(rows: any[]): MediaStats {
  const v = (name: string) => { const r = rows.find((x) => x?.name === name); const n = r?.values?.[0]?.value ?? r?.total_value?.value; return typeof n === 'number' ? n : null; };
  return { views: v('views'), reach: v('reach'), likes: v('likes'), comments: v('comments'), saves: v('saved'), shares: v('shares'), replies: v('replies'), interactions: v('total_interactions'), partial: false };
}

/**
 * How a provider call failed, which decides what the delivery ledger may do next:
 *  - definite: the provider refused or the request never left. Safe to retry or to stop.
 *  - unknown: the request may have been applied (timeout, 5xx, dropped connection). Reconcile before any retry.
 */
export class ProviderError extends Error {
  constructor(message: string, public outcome: 'definite' | 'unknown', public opts: { retryAfterSeconds?: number; reconnect?: boolean; permanent?: boolean } = {}) {
    super(message);
  }
}

export interface PublishingAdapter {
  verify(conn: ProviderConnection): Promise<{ handle: string; canRead: boolean; canPublish: boolean; scopes: string[] }>;
  createContainer(conn: ProviderConnection, input: ContainerInput): Promise<string>;
  containerStatus(conn: ProviderConnection, containerId: string): Promise<ContainerStatus>;
  publish(conn: ProviderConnection, containerId: string): Promise<string>;
  media(conn: ProviderConnection, mediaId: string): Promise<ProviderMedia>;
  recentMedia(conn: ProviderConnection, limit?: number): Promise<ProviderMedia[]>;
  insights(conn: ProviderConnection, mediaId: string, kind: StatsKind): Promise<MediaStats>;
}

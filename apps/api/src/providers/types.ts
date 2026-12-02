export interface ProviderConnection { accountId: string; handle: string; token: string | null }

export type ContainerStatus = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

export interface ContainerInput {
  kind: 'photo' | 'carousel_item' | 'carousel';
  imageUrl?: string;
  altText?: string;
  caption?: string;
  children?: string[];
}
export interface ProviderMedia { id: string; caption: string | null; permalink: string; timestamp: string; imageUrl?: string | null }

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
}

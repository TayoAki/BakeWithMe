import { decryptToken } from '../lib/crypto.js';
import { composioAdapter } from './composio.js';
import { instagramAdapter } from './instagram.js';
import { sandboxAdapter } from './sandbox.js';
import { outstandAdapter } from './outstand.js';
import type { ProviderConnection, PublishingAdapter } from './types.js';

export function adapterFor(provider: string): PublishingAdapter {
  return provider === 'instagram' ? instagramAdapter : provider === 'composio' ? composioAdapter : provider === 'outstand' ? outstandAdapter : sandboxAdapter;
}
export function toProviderConnection(row: { account_id: string; handle: string; token_enc: string | null }): ProviderConnection {
  return { accountId: row.account_id, handle: row.handle, token: row.token_enc ? decryptToken(row.token_enc) : null };
}
export * from './types.js';

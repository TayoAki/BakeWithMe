// A member's own mailbox, connected through Composio. Email approved in the app is sent from their real address,
// so replies come back to them and the message sits in their Sent folder.
import { one, withWorkspace, type Db } from '../db.js';
import { decryptToken, encryptToken } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { accountStatus, composioHttp, removeAccount } from './composio.js';

export const MAIL_PROVIDERS = ['gmail', 'outlook'] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];
const NAME: Record<MailProvider, string> = { gmail: 'RealtorOS email (Gmail)', outlook: 'RealtorOS email (Outlook)' };
// Gmail is asked only for permission to send and to read the account's own address, not to read mail.
const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile'];
const cached = new Map<MailProvider, string>();
const err = (j: any) => String(j?.error?.message ?? j?.error ?? j?.message ?? 'Composio request failed');

/** This app's own auth config for the mail provider, matched by exact name and created once. */
async function authConfig(provider: MailProvider): Promise<string> {
  if (cached.has(provider)) return cached.get(provider)!;
  const list = await composioHttp('GET', `/auth_configs?toolkit_slug=${provider}`);
  if (list.status === 401) throw new Error('Composio rejected the API key.');
  let id = (list.json?.items ?? []).find((a: any) => a.status !== 'DISABLED' && a.name === NAME[provider])?.id as string | undefined;
  if (!id) {
    const make = (credentials?: unknown) => composioHttp('POST', '/auth_configs', { toolkit: { slug: provider }, auth_config: { type: 'use_composio_managed_auth', name: NAME[provider], ...(credentials ? { credentials } : {}) } });
    let made = provider === 'gmail' ? await make({ scopes: GMAIL_SCOPES }) : await make();
    if (!made.json?.auth_config?.id && provider === 'gmail') made = await make();
    id = made.json?.auth_config?.id;
    if (!id) throw new Error(`Could not set up ${provider} in Composio: ${err(made.json)}`);
  }
  cached.set(provider, id);
  return id;
}

export const composioUser = (ws: string, userId: string) => `${ws}:${userId}`;
export async function startMailboxLink(ws: string, userId: string, provider: MailProvider, callbackUrl: string) {
  const r = await composioHttp('POST', '/connected_accounts/link', { auth_config_id: await authConfig(provider), user_id: composioUser(ws, userId), callback_url: callbackUrl });
  if (!r.json?.redirect_url || !r.json?.connected_account_id) throw new Error(`Composio did not start the connection: ${err(r.json)}`);
  return { redirectUrl: r.json.redirect_url as string, connectedAccountId: r.json.connected_account_id as string };
}

async function exec(ca: string, user: string, slug: string, args: Record<string, unknown>) {
  const r = await composioHttp('POST', `/tools/execute/${slug}`, { connected_account_id: ca, user_id: user, arguments: args }, 45000);
  if (r.status >= 400 || r.json?.successful === false) { const e: any = new Error(err(r.json)); e.auth = r.status === 401 || r.status === 403 || /token|expired|revoked|unauthor|not connected|connected account|insufficient/i.test(err(r.json)); throw e; }
  let data = r.json?.data;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { /* text */ } }
  return data?.response_data ?? data?.data ?? data ?? {};
}

/** Completes a connection after the provider redirects back: checks it is live and reads the mailbox's address. */
export async function finishMailboxLink(db: Db, ws: string, userId: string, provider: MailProvider, connectedAccountId: string, fallbackAddress: string) {
  if ((await accountStatus(connectedAccountId)) !== 'ACTIVE') throw new HttpError(400, 'The mailbox has not finished connecting. Try again in a moment.');
  const user = composioUser(ws, userId);
  let address = '';
  for (const slug of provider === 'gmail' ? ['GMAIL_WHO_AM_I', 'GMAIL_GET_PROFILE'] : ['OUTLOOK_GET_PROFILE']) {
    try { const d: any = await exec(connectedAccountId, user, slug, slug.endsWith('WHO_AM_I') ? {} : { user_id: 'me' }); address = String(d?.email ?? d?.emailAddress ?? d?.mail ?? d?.userPrincipalName ?? ''); if (address.includes('@')) break; } catch { /* try the next way */ }
  }
  const old = await one(db, 'select token_enc from mailboxes where user_id = $1', [userId]);
  await db.query(`insert into mailboxes(workspace_id, user_id, provider, address, token_enc) values ($1,$2,$3,$4,$5)
    on conflict (workspace_id, user_id) do update set provider = excluded.provider, address = excluded.address, token_enc = excluded.token_enc, state = 'active', created_at = now()`,
    [ws, userId, provider, address.includes('@') ? address : fallbackAddress, encryptToken(JSON.stringify({ ca: connectedAccountId, user }))]);
  if (old) { try { const t = JSON.parse(decryptToken(old.token_enc)); if (t.ca !== connectedAccountId) await removeAccount(t.ca); } catch { /* nothing to revoke */ } }
}

export const getMailbox = (db: Db, userId: string) => one<{ provider: MailProvider; address: string; state: string }>(db, 'select provider, address, state from mailboxes where user_id = $1', [userId]);
export async function disconnectMailbox(db: Db, userId: string) {
  const m = await one(db, 'delete from mailboxes where user_id = $1 returning token_enc', [userId]);
  if (m) { try { await removeAccount(JSON.parse(decryptToken(m.token_enc)).ca); } catch { /* already gone */ } }
}

/**
 * Sends from the member's connected mailbox. Returns false when they have none, so the caller can fall back.
 * A mailbox whose access was withdrawn is marked for reconnecting and the send fails loudly rather than silently.
 */
export async function sendFromMailbox(ws: string, userId: string, m: { to: string; subject: string; text: string }): Promise<{ sent: boolean; from?: string }> {
  const box = await withWorkspace(ws, (db) => one(db, `select * from mailboxes where user_id = $1`, [userId]));
  if (!box) return { sent: false };
  if (box.state !== 'active') throw new HttpError(409, 'Your email connection needs to be reconnected in Settings before this can be sent.');
  const t = JSON.parse(decryptToken(box.token_enc)) as { ca: string; user: string };
  try {
    if (box.provider === 'gmail') await exec(t.ca, t.user, 'GMAIL_SEND_EMAIL', { user_id: 'me', recipient_email: m.to, subject: m.subject.slice(0, 200), body: m.text, is_html: false });
    else await exec(t.ca, t.user, 'OUTLOOK_SEND_EMAIL', { user_id: 'me', to: m.to, subject: m.subject.slice(0, 200), body: m.text, is_html: false, save_to_sent_items: true });
  } catch (e: any) {
    if (e?.auth) { await withWorkspace(ws, (db) => db.query(`update mailboxes set state = 'needs_reconnect' where user_id = $1`, [userId])); throw new HttpError(409, 'Your mailbox refused the message. Reconnect your email in Settings and try again.'); }
    throw new HttpError(502, `Your mailbox could not send this: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  return { sent: true, from: box.address as string };
}

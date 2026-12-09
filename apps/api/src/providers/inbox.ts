// Reading and answering Instagram messages and comments. Separate from publishing: an account can be able to
// publish without having granted inbox access, and the other way round.
import { randomBytes } from 'node:crypto';
import { ownerPool } from '../db.js';
import { composioExec } from './composio.js';
import { outstandInbox } from './outstand.js';
import { ProviderError, type ProviderConnection } from './types.js';

export interface InboundItem {
  kind: 'dm' | 'comment';
  externalId: string;
  /** A message: the sender's id, which a reply is addressed to. A comment: the post it was left on. */
  externalRef: string | null;
  fromHandle: string;
  body: string;
  /** A comment: the commenter's Instagram id, which a private reply is addressed to. Not every provider reports it. */
  authorRef?: string | null;
  /** What the person was looking at, e.g. the caption of the post they commented on. */
  context: string | null;
  receivedAt: string;
}
export interface InboxAdapter {
  /** New messages and comments from other people since the given time. Throws ProviderError with reconnect when access was not granted. */
  fetch(conn: ProviderConnection, since: Date): Promise<InboundItem[]>;
  reply(conn: ProviderConnection, item: { kind: 'dm' | 'comment'; externalId: string; externalRef: string | null }, text: string): Promise<void>;
  /** Answers a comment in a direct message instead of in public. Instagram allows one per comment, within seven days of it. */
  privateReply?(conn: ProviderConnection, item: { externalId: string; authorRef: string | null }, text: string): Promise<void>;
  /** Sends a direct message to someone who has written before. Instagram only delivers it within 24 hours of their last message. */
  message(conn: ProviderConnection, recipientId: string, text: string): Promise<void>;
  /** Hides a comment on Instagram so other people no longer see it, or shows it again. The commenter is not told. */
  hide?(conn: ProviderConnection, item: { externalId: string; externalRef: string | null }, hidden: boolean): Promise<void>;
}

// ---------- sandbox ----------
const SAMPLES: { kind: 'dm' | 'comment'; from: string; body: string }[] = [
  { kind: 'dm', from: 'maya.keller', body: 'Hi! Is the house still available? Could we see it this Saturday morning?' },
  { kind: 'comment', from: 'jon_and_priya', body: 'Love this kitchen. What is the asking price?' },
  { kind: 'dm', from: 'd.okafor', body: 'How many bedrooms does it have, and is there a garage?' },
  { kind: 'comment', from: 'atl.homes.daily', body: 'Gorgeous listing, congrats!' },
  { kind: 'dm', from: 'promo_boost_77', body: 'Grow your followers fast!! Click my link for 10k followers today' },
  { kind: 'dm', from: 'rachel.tn', body: 'We are relocating in March and pre-approved up to 900k. Do you have anything similar coming up?' },
];
const STORE_SAMPLES: typeof SAMPLES = [
  { kind: 'dm', from: 'marcus.d.ellis', body: 'Is this still available in a 42 regular? I have a wedding on the 20th.' },
  { kind: 'comment', from: 'tobi.styles', body: 'This is clean. How much is it?' },
  { kind: 'dm', from: 'k.whitfield', body: 'Do you ship to Canada, and how long does delivery take?' },
  { kind: 'comment', from: 'groomsmen.atl', body: 'Sharp! Do you do group orders for a wedding party of six?' },
  { kind: 'dm', from: 'promo_boost_77', body: 'Grow your followers fast!! Click my link for 10k followers today' },
  { kind: 'dm', from: 'andre.lamont', body: 'I ordered last week and the jacket is a little tight in the shoulders. Can I exchange it for the next size up?' },
];
/** Adds simulated inbound items to a sandbox account, as if people had written in. */
export async function simulateInbound(accountId: string, context: string | null, count = 3, store = false) {
  const SAMPLES_ = store ? STORE_SAMPLES : SAMPLES;
  const start = store && count >= SAMPLES_.length ? 0 : Math.floor(Math.random() * SAMPLES_.length);
  for (let i = 0; i < count; i++) {
    const s = SAMPLES_[(start + i) % SAMPLES_.length];
    await ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)',
      [`${s.kind}_${randomBytes(8).toString('hex')}`, accountId, s.kind, `igsid_${s.from}`, s.from, s.body, s.kind === 'comment' ? context : null]);
  }
}
const sandboxInbox: InboxAdapter = {
  async fetch(conn, since) {
    const r = await ownerPool.query('select * from sandbox_inbox where account_id = $1 and created_at > $2 and reply is null order by created_at', [conn.accountId, since]);
    return r.rows.map((m) => ({ kind: m.kind, externalId: m.id, externalRef: m.kind === 'dm' ? m.from_id : null, authorRef: m.kind === 'comment' ? `igsid_${m.from_handle}` : null, fromHandle: m.from_handle, body: m.body, context: m.context, receivedAt: new Date(m.created_at).toISOString() }));
  },
  async message(conn, recipientId, text) {
    await ownerPool.query(`insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, reply) values ($1,$2,'sent',$3,$4,'',$5)`,
      [`sent_${randomBytes(8).toString('hex')}`, conn.accountId, recipientId, recipientId.replace(/^igsid_/, ''), text]);
  },
  async reply(conn, item, text) {
    const r = await ownerPool.query('update sandbox_inbox set reply = $3 where id = $1 and account_id = $2 and reply is null', [item.externalId, conn.accountId, text]);
    if (!r.rowCount) throw new ProviderError('That message was already answered or no longer exists.', 'definite', { permanent: true });
  },
  async hide(conn, item, hidden) {
    const r = await ownerPool.query(`update sandbox_inbox set hidden = $3 where id = $1 and account_id = $2 and kind = 'comment'`, [item.externalId, conn.accountId, hidden]);
    if (!r.rowCount) throw new ProviderError('That comment no longer exists.', 'definite', { permanent: true });
  },
  async privateReply(conn, item, text) {
    const r = await ownerPool.query(`update sandbox_inbox set reply = $3 where id = $1 and account_id = $2 and kind = 'comment' and reply is null`, [item.externalId, conn.accountId, `[sent as a direct message] ${text}`]);
    if (!r.rowCount) throw new ProviderError('That comment was already answered or no longer exists.', 'definite', { permanent: true });
  },
};

// ---------- Composio ----------
const list = (d: any): any[] => (Array.isArray(d) ? d : d?.data ?? d?.items ?? []);
async function comments(conn: ProviderConnection, sinceMs: number): Promise<InboundItem[]> {
  const out: InboundItem[] = [];
    // Comments on the most recent posts. A comment we already answered carries a reply from our own account.
    const media = list(await composioExec(conn, 'INSTAGRAM_GET_IG_USER_MEDIA', { ig_user_id: conn.accountId, limit: 8, fields: 'id,caption,comments_count' }));
    for (const m of media.filter((x) => Number(x.comments_count ?? 1) > 0)) {
      const comments = list(await composioExec(conn, 'INSTAGRAM_GET_IG_MEDIA_COMMENTS', { ig_media_id: String(m.id), limit: 25, fields: 'id,text,username,timestamp,replies{username}' }));
      for (const c of comments) {
        if (!c?.id || !c.text || c.username === conn.handle || new Date(c.timestamp).getTime() <= sinceMs) continue;
        if (list(c.replies).some((r) => r.username === conn.handle)) continue;
        out.push({ kind: 'comment', externalId: String(c.id), externalRef: String(m.id), fromHandle: c.username ?? '', body: String(c.text), context: m.caption ? String(m.caption).slice(0, 300) : null, receivedAt: new Date(c.timestamp).toISOString() });
      }
    }
  return out;
}
async function messages(conn: ProviderConnection, sinceMs: number): Promise<InboundItem[]> {
  const out: InboundItem[] = [];
    // The latest message of each recent conversation, when it came from the other person.
    const convs = list(await composioExec(conn, 'INSTAGRAM_LIST_ALL_CONVERSATIONS', { platform: 'instagram', limit: 15, fields: 'id,updated_time' }));
    for (const c of convs.filter((x) => !x.updated_time || new Date(x.updated_time).getTime() > sinceMs).slice(0, 10)) {
      const msgs = list(await composioExec(conn, 'INSTAGRAM_LIST_ALL_MESSAGES', { conversation_id: String(c.id), limit: 3, fields: 'id,created_time,from,message' }));
      const last = msgs.sort((a, b) => new Date(b.created_time).getTime() - new Date(a.created_time).getTime())[0];
      if (!last?.id || !last.message || last.from?.username === conn.handle || String(last.from?.id) === conn.accountId) continue;
      if (new Date(last.created_time).getTime() <= sinceMs) continue;
      out.push({ kind: 'dm', externalId: String(last.id), externalRef: String(last.from?.id ?? ''), fromHandle: last.from?.username ?? '', body: String(last.message), context: null, receivedAt: new Date(last.created_time).toISOString() });
    }
  return out;
}
const composioInbox: InboxAdapter = {
  async fetch(conn, since) {
    // Comments and messages are separate permissions, so one being refused does not hide the other.
    const out: InboundItem[] = [];
    let failures = 0, lastError: unknown;
    for (const part of [comments, messages]) { try { out.push(...(await part(conn, since.getTime()))); } catch (e) { failures++; lastError = e; } }
    if (failures === 2) throw lastError;
    return out;
  },
  async message(conn, recipientId, text) {
    await composioExec(conn, 'INSTAGRAM_SEND_TEXT_MESSAGE', { recipient_id: recipientId, text: text.slice(0, 1000) }, { write: true });
  },
  async reply(conn, item, text) {
    if (item.kind === 'comment') await composioExec(conn, 'INSTAGRAM_POST_IG_COMMENT_REPLIES', { ig_comment_id: item.externalId, message: text.slice(0, 300) }, { write: true });
    else {
      if (!item.externalRef) throw new ProviderError('Instagram did not say who sent this message, so it cannot be answered from here.', 'definite', { permanent: true });
      await composioExec(conn, 'INSTAGRAM_SEND_TEXT_MESSAGE', { recipient_id: item.externalRef, text: text.slice(0, 1000) }, { write: true });
    }
  },
};

export function inboxFor(provider: string): InboxAdapter | null {
  return provider === 'sandbox' ? sandboxInbox : provider === 'composio' ? composioInbox : provider === 'outstand' ? outstandInbox : null;
}

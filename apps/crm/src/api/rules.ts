// Meta's messaging rules, in one place so the UI and the backend agree.
import type { Comment, Thread } from './types';
const H = 3600_000;
export type WindowState =
  | { kind: 'open'; hoursLeft: number }        // free-form replies allowed
  | { kind: 'human_agent'; hoursLeft: number } // only with the HUMAN_AGENT tag (up to 7 days)
  | { kind: 'closed' };                        // wait for the contact to write again
export function replyWindow(t: Pick<Thread, 'last_inbound_at'>, now: number): WindowState {
  const since = (now - Date.parse(t.last_inbound_at)) / H;
  if (since < 24) return { kind: 'open', hoursLeft: 24 - since };
  if (since < 24 * 7) return { kind: 'human_agent', hoursLeft: 24 * 7 - since };
  return { kind: 'closed' };
}
export type PrivateReplyState = { ok: true; hoursLeft: number } | { ok: false; reason: 'sent' | 'expired' };
export function privateReply(c: Comment, now: number): PrivateReplyState {
  if (c.private_reply_sent_at) return { ok: false, reason: 'sent' };
  const left = 24 * 7 - (now - Date.parse(c.created_at)) / H;
  return left > 0 ? { ok: true, hoursLeft: left } : { ok: false, reason: 'expired' };
}

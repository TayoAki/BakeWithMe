// Outgoing email. Without a configured provider nothing is sent and the caller is told so, so the screen can hand
// the message to the agent's own mail app instead of pretending it went out.
import { config } from '../config.js';

export const emailEnabled = () => Boolean(config.resendKey);

export async function sendEmail(m: { to: string; subject: string; text: string; replyTo?: string; fromName?: string }): Promise<boolean> {
  if (!emailEnabled()) return false;
  const address = config.digestFrom.match(/<([^>]+)>/)?.[1] ?? config.digestFrom;
  const from = m.fromName ? `${m.fromName.replace(/[<>"\r\n]/g, '')} <${address}>` : config.digestFrom;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to: m.to, subject: m.subject.slice(0, 200), text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`The email service refused the message (${res.status}).`);
  return true;
}

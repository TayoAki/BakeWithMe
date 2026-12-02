import { config } from '../config.js';

/** Operator alert. Always a structured log line; also POSTed when ALERT_WEBHOOK_URL is set. */
export async function alert(kind: string, details: Record<string, unknown>) {
  const line = { level: 'alert', kind, at: new Date().toISOString(), ...details };
  console.error(JSON.stringify(line));
  if (!config.alertWebhook) return;
  try {
    await fetch(config.alertWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(line), signal: AbortSignal.timeout(5000) });
  } catch { /* the log line is the durable record */ }
}

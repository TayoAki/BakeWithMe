export function ago(iso: string, now: number) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 86400 / 7)}w`;
}
export function due(iso: string, now: number) {
  const s = (Date.parse(iso) - now) / 1000;
  const abs = Math.abs(s);
  const t = abs < 3600 ? `${Math.max(1, Math.round(abs / 60))}m` : abs < 86400 ? `${Math.round(abs / 3600)}h` : `${Math.round(abs / 86400)}d`;
  return s < 0 ? `${t} overdue` : `in ${t}`;
}
export const money = (cents: number) => cents ? `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '$0';
export const compact = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
export const clock = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

/** "5m ago", or "just now" under a minute. */
export const agoText = (iso: string, now: number) => { const a = ago(iso, now); return a === 'now' ? 'just now' : `${a} ago`; };

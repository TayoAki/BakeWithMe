// Engagement numbers for a published post, as Instagram reports them.
import type { ReactNode } from 'react';

export interface PostStats {
  views?: number | null; reach?: number | null; likes?: number | null; comments?: number | null; saves?: number | null; shares?: number | null;
  replies?: number | null; interactions?: number | null; partial?: boolean;
}
export interface StatTotals { measured: number; views: number; reach: number; likes: number; comments: number; saves: number; shares: number; interactions: number; partial: boolean }

export const fmtN = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K` : n.toLocaleString('en-US'));
export const KIND_LABEL: Record<string, string> = { photo: 'Photo', carousel: 'Carousel', story: 'Story', reel: 'Reel' };

const svg = (d: ReactNode) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const METRICS: { key: keyof PostStats; one: string; many: string; icon: ReactNode }[] = [
  { key: 'views', one: 'view', many: 'views', icon: svg(<><path d="M2.5 12s3.500-6.500 9.500-6.500 9.500 6.500 9.500 6.500-3.500 6.500-9.500 6.500S2.500 12 2.500 12z" /><circle cx="12" cy="12" r="2.800" /></>) },
  { key: 'reach', one: 'account reached', many: 'accounts reached', icon: svg(<><circle cx="9" cy="8.500" r="3.200" /><path d="M3 19.500c.600-3.300 3-5 6-5s5.400 1.700 6 5M16 5.700a3.200 3.200 0 0 1 0 5.600M17.500 14.800c1.900.600 3.100 2.200 3.500 4.700" /></>) },
  { key: 'likes', one: 'like', many: 'likes', icon: svg(<path d="M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.400 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z" />) },
  { key: 'comments', one: 'comment', many: 'comments', icon: svg(<path d="M12 4a8 8 0 1 1-3.600 15.100L4.500 20l.900-3.700A8 8 0 0 1 12 4z" />) },
  { key: 'replies', one: 'reply', many: 'replies', icon: svg(<path d="M12 4a8 8 0 1 1-3.600 15.100L4.500 20l.900-3.700A8 8 0 0 1 12 4z" />) },
  { key: 'saves', one: 'save', many: 'saves', icon: svg(<path d="M6.500 4h11v16l-5.500-4-5.500 4z" />) },
  { key: 'shares', one: 'share', many: 'shares', icon: svg(<path d="M20.500 4 3.500 10.500l6.500 2.500m10.500-9-8 16-2.500-7m10.500-9-10.500 9" />) },
];

/** The numbers for one post. `compact` shows icons with numbers only (the words stay available to screen readers). */
export function StatsRow({ stats, compact = false, only }: { stats: PostStats | null | undefined; compact?: boolean; only?: (keyof PostStats)[] }) {
  if (!stats) return null;
  const shown = METRICS.filter((m) => typeof stats[m.key] === 'number' && (!only || only.includes(m.key)));
  if (!shown.length) return null;
  return (
    <ul className={`pstats ${compact ? 'pstats-compact' : ''}`} aria-label="Engagement">
      {shown.map((m) => {
        const n = stats[m.key] as number;
        return <li key={m.key} title={`${n.toLocaleString('en-US')} ${n === 1 ? m.one : m.many}`}>{m.icon}<strong>{fmtN(n)}</strong><span className={compact ? 'sr-only' : 'pstats-label'}>{n === 1 ? m.one : m.many}</span></li>;
      })}
    </ul>
  );
}

/** What to say on a published post that has no numbers yet, or only some. */
export function StatsNote({ stats, kind }: { stats: PostStats | null | undefined; kind?: string }) {
  if (!stats) return <p className="muted small">{kind === 'story' ? 'Story numbers appear within the hour and stop after 24 hours.' : 'Numbers from Instagram appear within the hour.'}</p>;
  if (stats.partial) return <p className="muted small">Reach, views and saves need the insights permission. <a href="/settings#instagram">Reconnect Instagram in Settings</a> to see them.</p>;
  return null;
}

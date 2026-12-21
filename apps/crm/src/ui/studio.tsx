import type { ReactNode } from 'react';
import type { Channel, MediaItem, Platform } from '../api/studio';

export const PLATFORM_COLOR: Record<Platform, string> = { instagram: '#E1306C', facebook: '#1877F2', tiktok: '#111111', youtube: '#FF0000', pinterest: '#BD081C' };
export const PLATFORM_SHORT: Record<Platform, string> = { instagram: 'IG', facebook: 'FB', tiktok: 'TT', youtube: 'YT', pinterest: 'P' };

export function PDot({ p, title }: { p: Platform; title?: string }) {
  return <span className="pdot" style={{ background: PLATFORM_COLOR[p] }} title={title ?? p}>{PLATFORM_SHORT[p]}</span>;
}
export function ChannelDots({ ids, channels }: { ids: string[]; channels: Channel[] }) {
  const cs = ids.map(id => channels.find(c => c.id === id)).filter(Boolean) as Channel[];
  return <span className="pdots">{cs.map(c => <PDot key={c.id} p={c.platform} title={c.label} />)}</span>;
}

/** A stand-in thumbnail: the file's two dominant colors, its shape, and a play mark for video. */
export function Thumb({ m, overlay, size = 'md', fit }: { m: MediaItem | undefined; overlay?: [string, string] | null; size?: 'sm' | 'md' | 'lg'; fit?: '9:16' | '4:5' | '1:1' }) {
  if (!m) return <span className={`thumbx ${size} r-1x1 missing`} aria-hidden />;
  const r = fit ? fit.replace(':', 'x') : m.orientation === 'vertical' ? '9x16' : m.orientation === 'horizontal' ? '16x9' : '1x1';
  return (
    <span className={`thumbx ${size} r-${r}`} style={{ background: `linear-gradient(160deg, ${m.colors[0]}, ${m.colors[1]})` }} role="img" aria-label={m.tags?.activity ?? m.name}>
      {m.type === 'video' && <span className="play" aria-hidden>▶</span>}
      {m.duration_s !== null && <span className="dur">0:{String(m.duration_s).padStart(2, '0')}</span>}
      {overlay && (
        <span className="ovl">
          <span className="ovl1">{overlay[0]}</span>
          {overlay[1] && <span className="ovl2">{overlay[1]}</span>}
        </span>
      )}
      {!m.tags && <span className="tagging">Tagging…</span>}
    </span>
  );
}

export function Phone({ title, children, label }: { title?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <figure className="phone" aria-label={label}>
      {title && <figcaption>{title}</figcaption>}
      <div className="phone-body">{children}</div>
    </figure>
  );
}

export const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
export const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
export const big = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n);
export const pct = (a: number, b: number) => b ? `${Math.round((100 * a) / b)}%` : '-';

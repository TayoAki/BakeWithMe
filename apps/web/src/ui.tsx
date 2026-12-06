import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, errorText } from './api';
import { w } from './product';

// ---------- formatting ----------
const pad = (n: number) => String(n).padStart(2, '0');

/** Formats a wall-clock string ("2026-12-03T09:00") without shifting it through the browser's zone. */
export function fmtLocal(local: string | null | undefined, opts: { weekday?: boolean } = { weekday: true }) {
  const m = local?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: opts.weekday ? 'short' : undefined, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}
export function fmtInstant(iso: string | null | undefined, zone: string, opts: { seconds?: boolean } = {}) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: opts.seconds ? '2-digit' : undefined }).format(new Date(iso));
  } catch { return new Date(iso).toLocaleString(); }
}
export function fmtDay(iso: string) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso));
}
/** "America/Chicago (CST)" */
export function zoneLabel(zone: string, at: Date = new Date()) {
  try {
    const short = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value;
    return short ? `${zone.replace(/_/g, ' ')} (${short})` : zone;
  } catch { return zone; }
}
export function nowLocalIn(zone: string, plusMinutes = 0) {
  const d = new Date(Date.now() + plusMinutes * 60_000);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${pad(Number(p.hour) % 24)}:${p.minute}`;
}
export const money = (n?: number | null) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '');
export const usd = (n: number) => `$${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`;
export const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}`;

// ---------- status ----------
type Tone = 'neutral' | 'accent' | 'amber' | 'red' | 'green';
const STATUS: Record<string, { label: string; tone: Tone }> = {
  needs_input: { label: 'Needs input', tone: 'amber' },
  running: { label: 'Working', tone: 'accent' },
  needs_review: { label: 'Needs review', tone: 'amber' },
  scheduled: { label: 'Scheduled', tone: 'accent' },
  needs_attention: { label: 'Needs attention', tone: 'red' },
  completed: { label: 'Completed', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  publishing: { label: 'Publishing', tone: 'accent' },
  unknown: { label: 'Checking result', tone: 'amber' },
  confirmed: { label: 'Published', tone: 'green' },
  draft: { label: 'Not confirmed', tone: 'amber' },
  verified: { label: 'Confirmed', tone: 'green' },
  paused: { label: 'Paused', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'red' },
  done: { label: 'Done', tone: 'green' },
  planned: { label: 'Planned', tone: 'accent' },
  not_drafted: { label: 'Not scheduled', tone: 'neutral' },
};
export const statusLabel = (s: string) => STATUS[s]?.label ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export function Chip({ status, label, tone }: { status?: string; label?: string; tone?: Tone }) {
  const s = status ? STATUS[status] : undefined;
  return <span className={`chip chip-${tone ?? s?.tone ?? 'neutral'}`}><span className="chip-dot" aria-hidden="true" />{w(label ?? (status ? statusLabel(status) : ''))}</span>;
}

// ---------- icons ----------
const PATHS: Record<string, ReactNode> = {
  chat: <path d="M4 5.5h16v10.5H9.5L5.5 19.5V16H4z" />,
  today: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  listings: <><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8h2M13 8h2M9 12h2M13 12h2M10.5 20.5V17h3v3.5" /></>,
  profile: <><rect x="4" y="4" width="6.5" height="6.5" /><rect x="13.5" y="4" width="6.5" height="6.5" /><rect x="4" y="13.5" width="6.5" height="6.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" /></>,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5h4" /></>,
  back: <path d="M14.5 5.5 8 12l6.5 6.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  external: <><path d="M13 5h6v6" /><path d="M19 5 10.5 13.5" /><path d="M17 14v5H5V7h5" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  left: <path d="M14 6l-6 6 6 6" />,
  right: <path d="M10 6l6 6-6 6" />,
  history: <path d="M4 6.5h16M4 12h16M4 17.5h10" />,
  home: <><path d="M4 10.5 12 4l8 6.5V20H4z" /><path d="M10 20v-5h4v5" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></>,
  sidebar: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><path d="M9.5 5v14" /></>,
  up: <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />,
  down: <path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" />,
  enter: <path d="M19 6v6a2 2 0 0 1-2 2H6m3.5-3.5L6 14l3.5 3.5" />,
  alert: <><path d="M12 4.5 3.5 19h17z" /><path d="M12 10v4.5M12 17v.2" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  inbox: <><path d="M4 13.5 6.5 5h11L20 13.5V19H4z" /><path d="M4 13.500h4.500l1 2.500h5l1-2.500H20" /></>,
  leads: <><circle cx="9" cy="9" r="3.2" /><path d="M3.500 19c.6-3 2.800-4.500 5.500-4.500s4.900 1.500 5.500 4.500" /><circle cx="17" cy="8" r="2.400" /><path d="M16.500 13.200c2.200.2 3.600 1.500 4 3.800" /></>,
  reports: <><path d="M4.500 19.500h15" /><path d="M7.500 16v-5M12 16V6M16.500 16v-8" /></>,
  plan: <><rect x="4" y="5.500" width="16" height="14.500" rx="2.500" /><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4" /></>,
  drafts: <><path d="m4.500 19.500 1-4L16 5a2.100 2.100 0 0 1 3 3L8.500 18.500z" /><path d="m14.500 6.500 3 3" /></>,
  capture: <><circle cx="9.500" cy="8.500" r="3.300" /><path d="M3.500 19.500c.6-3.200 3-5 6-5s5.400 1.800 6 5" /><path d="M18 7v5M15.500 9.500h5" /></>,
  content: <><path d="m12 4 8 4-8 4-8-4z" /><path d="m4 12 8 4 8-4M4 16l8 4 8-4" /></>,
  bolt: <path d="M13 3.500 5.500 13.500H11l-1 7 7.500-10H12z" />,
  instagram: <><rect x="4" y="4" width="16" height="16" rx="4.500" /><circle cx="12" cy="12" r="3.600" /><path d="M16.800 7.200v.1" /></>,
  dm: <path d="M20 4 3.500 10.500l6 2.500 2.500 6z" />,
  comment: <path d="M5 5.500h14v10H10l-4 3.500v-3.500H5z" />,
  book: <><path d="M4 5.500c2.500-1 5.500-1 8 .5 2.500-1.500 5.500-1.500 8-.5V19c-2.500-1-5.500-1-8 .5-2.500-1.500-5.500-1.500-8-.5z" /><path d="M12 6v13.500" /></>,
  clock: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500V12l3 2" /></>,
  heart: <path d="M12 19.500C6 15.500 4 12.500 4 9.500A4 4 0 0 1 12 8a4 4 0 0 1 8 1.500c0 3-2 6-8 10z" />,
  refresh: <><path d="M19.500 12a7.500 7.500 0 0 1-13.300 4.700M4.500 12a7.500 7.500 0 0 1 13.300-4.700" /><path d="M18 3.500v4h-4M6 20.500v-4h4" /></>,
  sparkle: <path d="M12 4.500 13.800 10l5.700 2-5.700 2L12 19.500 10.200 14l-5.700-2 5.700-2z" />,
  doc: <><path d="M6.500 3.500h7l4 4v13h-11z" /><path d="M13.500 3.500v4h4" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1" /><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1" /></>,
  play: <path d="M8 5.500v13l10-6.500z" />,
  download: <><path d="M12 4.500v10M7.500 10.500l4.500 4.500 4.500-4.500" /><path d="M5 19.500h14" /></>,
  bulb: <><path d="M9 17.500h6M10 20.500h4" /><path d="M8.500 14.500a6 6 0 1 1 7 0c-.6.500-.9 1.200-1 2h-5c-.1-.800-.4-1.500-1-2z" /></>,
  pin: <><path d="M12 20.500c4-4.500 6-7.500 6-10.500a6 6 0 0 0-12 0c0 3 2 6 6 10.500z" /><circle cx="12" cy="10" r="2.200" /></>,
  review: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8.5 12.5 2.5 2.5 4.5-5" /></>,
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{PATHS[name]}</svg>;
}

// ---------- feedback ----------
export function ErrorNote({ error, onReload, children }: { error: unknown; onReload?: () => void; children?: ReactNode }) {
  if (!error) return null;
  const stale = error instanceof ApiError && error.status === 409;
  return (
    <div className="note note-red" role="alert">
      <span>{typeof error === 'string' ? error : errorText(error)}</span>
      {stale && onReload && <button type="button" className="btn btn-small" onClick={onReload}>Reload</button>}
      {children}
    </div>
  );
}
/** Grey bars inside white cards while a page loads. */
export function Skeleton({ cards = 2 }: { cards?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="card skeleton-card"><span className="sk sk-title" /><span className="sk sk-line" /><span className="sk sk-block" /></div>
      ))}
    </div>
  );
}
export const Loading = () => <Skeleton cards={1} />;
export function Kbd({ children }: { children: ReactNode }) { return <kbd className="kbd">{children}</kbd>; }
export function IconTile({ name, tone }: { name: string; tone?: 'warm' | 'red' | 'green' }) {
  return <span className={`icon-tile ${tone ? `icon-tile-${tone}` : ''}`} aria-hidden="true"><Icon name={name} size={18} /></span>;
}
/** "2h", "5m", then "Nov 7". */
export function relTime(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)}h`;
  return fmtDay(iso);
}
export function PageState<T>({ q, children }: { q: { data: T | undefined; error: unknown; loading: boolean; reload: () => void }; children: (data: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <div className="note note-red" role="alert"><span>{errorText(q.error)}</span><button type="button" className="btn btn-small" onClick={() => q.reload()}>Try again</button></div>;
  return <Skeleton />;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><p className="empty-title">{w(title)}</p>{children}</div>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: (id: string, hintId?: string) => ReactNode; className?: string }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{w(label)}</label>
      {children(id, hintId)}
      {hint && <p className="hint" id={hintId}>{hint}</p>}
    </div>
  );
}

export function PageHeader({ title, back, actions, children }: { title: ReactNode; back?: { to: string; label: string }; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      {back && <Link to={back.to} className="back-link"><Icon name="back" size={16} />{w(back.label)}</Link>}
      <div className="page-header-row">
        <h1>{w(title)}</h1>
        {actions && <div className="row">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

// ---------- searchable time zone select ----------
const allZones = (): string[] => {
  try { return (Intl as any).supportedValuesOf('timeZone') as string[]; } catch { return ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu']; }
};
export function ZoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (zone: string) => void }) {
  const zones = useMemo(() => { const z = allZones(); return z.includes(value) || !value ? z : [value, ...z]; }, [value]);
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { setText(value); }, [value]);
  const q = text.trim().toLowerCase().replace(/\s+/g, '_');
  const matches = useMemo(() => (open ? zones.filter((z) => !q || q === value.toLowerCase() || z.toLowerCase().includes(q)).slice(0, 60) : []), [zones, q, open, value]);
  const pick = (z: string) => { onChange(z); setText(z); setOpen(false); };
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <div className="combo">
      <input id={id} type="text" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        aria-activedescendant={open && matches[active] ? `${id}-opt-${active}` : undefined}
        value={text} placeholder="Search time zones"
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
        onBlur={() => { setOpen(false); setText(value); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, matches.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open && matches[active]) { e.preventDefault(); pick(matches[active]); }
          else if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); setText(value); }
        }} />
      {open && (
        <ul className="combo-list" id={`${id}-list`} role="listbox" ref={listRef}>
          {matches.length === 0 && <li className="combo-empty">No time zone matches.</li>}
          {matches.map((z, i) => (
            <li key={z} id={`${id}-opt-${i}`} role="option" aria-selected={i === active} className={z === value ? 'is-current' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(z); }} onMouseEnter={() => setActive(i)}>
              {z.replace(/_/g, ' ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A small listing or post image. Decorative: the name is always beside it. Falls back to an icon tile. */
export function Thumb({ src, size = 'm', icon = 'listings' }: { src?: string | null; size?: 's' | 'm' | 'l' | 'cover'; icon?: string }) {
  return src
    ? <img className={`thumb thumb-${size}`} src={src} alt="" loading="lazy" />
    : <span className={`thumb thumb-${size} thumb-empty`} aria-hidden="true"><Icon name={icon} size={size === 'cover' ? 26 : 18} /></span>;
}

// ---------- tabs and small shared pieces ----------
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {tabs.map((t) => <button key={t.id} type="button" aria-pressed={value === t.id} className="tab" onClick={() => onChange(t.id)}>{w(t.label)}{t.count !== undefined && <span className="tab-count">{t.count}</span>}</button>)}
    </div>
  );
}
export function Handle({ handle }: { handle?: string | null }) {
  return handle ? <p className="handle"><Icon name="instagram" size={20} />@{handle}</p> : <p className="handle"><Icon name="instagram" size={20} /><Link to="/settings#instagram">Connect Instagram</Link></p>;
}
export const initials = (name: string) => { const p = name.replace(/^@/, '').split(/[\s._&]+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)); return ((p[0]?.[0] ?? '?') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase(); };
export function Avatar({ name, size = 'm' }: { name: string; size?: 's' | 'm' | 'l' }) { return <span className={`avatar avatar-${size}`} aria-hidden="true">{initials(name)}</span>; }

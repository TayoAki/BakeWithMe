import type { ReactNode, ButtonHTMLAttributes } from 'react';
import type { Contact, Stage } from '../api/types';
import type { WindowState } from '../api/rules';

export function Avatar({ c, size = 40, ring = false }: { c: Pick<Contact, 'display_name' | 'avatar_color'> & { avatar_url?: string | null }; size?: number; ring?: boolean }) {
  const initials = c.display_name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  // The person's own picture, when Instagram gives one. Their initials show under it, so a link that has expired leaves no gap.
  return (
    <span className={ring ? 'av ring' : 'av'} style={{ width: size, height: size, ['--c' as string]: c.avatar_color, fontSize: size * 0.36 }} aria-hidden>
      <span>{initials}</span>
      {c.avatar_url && <img className="av-img" src={c.avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
    </span>
  );
}

export function Btn({ kind = 'secondary', size, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' }) {
  return <button {...p} className={`btn ${kind} ${size ?? ''} ${className ?? ''}`}>{children}</button>;
}

const STAGE_TONE: Record<string, string> = { st_new: 'new', st_qual: 'qual', st_prop: 'prop', st_won: 'won', st_lost: 'lost' };
export function StageBadge({ stage }: { stage: Stage | undefined }) {
  if (!stage) return <span className="badge muted">No stage</span>;
  return <span className={`badge stage-${STAGE_TONE[stage.id] ?? 'new'}`}>{stage.name}</span>;
}

export function WindowBadge({ w, compact }: { w: WindowState; compact?: boolean }) {
  if (w.kind === 'open') {
    const h = Math.floor(w.hoursLeft);
    const urgent = w.hoursLeft < 6;
    const label = h < 1 ? `${Math.max(1, Math.round(w.hoursLeft * 60))}m` : `${h}h`;
    return <span className={`badge ${urgent ? 'warn' : 'okay'}`} title="Free-form replies are allowed for 24 hours after their last message">{compact ? label + ' left' : `Reply window closes in ${label}`}</span>;
  }
  if (w.kind === 'human_agent') return <span className="badge muted" title="Between 24 hours and 7 days you can reply with the human agent tag">{compact ? 'Agent tag' : `Human agent reply only, ${Math.floor(w.hoursLeft / 24)}d left`}</span>;
  return <span className="badge closed" title="More than 7 days since their last message">{compact ? 'Closed' : 'Window closed'}</span>;
}

export function Chip({ on, children, onClick, count }: { on?: boolean; children: ReactNode; onClick?: () => void; count?: number }) {
  return <button className={`chip ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on}>{children}{count !== undefined && <span className="cnt">{count}</span>}</button>;
}

export function Tag({ children, onRemove }: { children: ReactNode; onRemove?: () => void }) {
  return <span className="tag">{children}{onRemove && <button aria-label="Remove tag" onClick={onRemove}>×</button>}</span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Card({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="card">{(title || action) && <header><h3>{title}</h3>{action}</header>}{children}</section>;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Kbd } from './ui';
import { w } from './product';

export interface Command { id: string; group: string; label: string; sub: string; icon: string; detail: string; stats?: [string, string][]; run: () => void }

/** Cmd/Ctrl+K. Focus stays in the search field; arrows move the active option, Enter opens it, Esc closes. */
export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  // With nothing typed, each group shows its first few entries; typing searches everything.
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const seen: Record<string, number> = {};
    return commands.filter((c) => {
      const hay = `${c.label} ${c.sub} ${c.group}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
      seen[c.group] = (seen[c.group] ?? 0) + 1;
      return seen[c.group] <= (words.length ? 8 : 6);
    });
  }, [q, commands]);
  const current = shown[Math.min(active, shown.length - 1)];

  useEffect(() => { inputRef.current?.focus(); const el = restore.current; return () => { el?.focus?.(); }; }, []);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const choose = (c?: Command) => { if (!c) return; onClose(); c.run(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(current); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'Tab') {
      // Two stops only: the search field and the Esc button.
      e.preventDefault();
      const esc = (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('.palette-esc');
      if (document.activeElement === inputRef.current) esc?.focus(); else inputRef.current?.focus();
    }
  };
  const groups = [...new Set(shown.map((c) => c.group))].map((g) => ({ g, items: shown.filter((c) => c.group === g) }));

  return (
    <div className="palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands" onKeyDown={onKey}>
        <div className="palette-search">
          <Icon name="search" />
          <label htmlFor="palette-input" className="sr-only">{w('Search pages, listings, runs, chats and actions')}</label>
          <input id="palette-input" ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" autoComplete="off" spellCheck={false}
            aria-activedescendant={current ? `cmd-${current.id}` : undefined} placeholder={w('Search pages, listings, runs, chats…')} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} />
          <button type="button" className="kbd palette-esc" onClick={onClose} aria-label="Close command palette">Esc</button>
        </div>
        <div className="palette-body">
          <div className="palette-list" id="palette-list" role="listbox" aria-label="Commands" ref={listRef}>
            {shown.length === 0 && <p className="muted palette-none">Nothing matches "{q.trim()}".</p>}
            {groups.map(({ g, items }) => (
              <div key={g} role="group" aria-label={g}>
                <p className="palette-group" aria-hidden="true">{g}</p>
                {items.map((c) => {
                  const on = c === current;
                  return (
                    <div key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={on} className={`palette-item ${on ? 'is-active' : ''}`} onMouseMove={() => setActive(shown.indexOf(c))} onClick={() => choose(c)}>
                      <span className={`icon-tile ${on ? 'icon-tile-warm' : ''}`} aria-hidden="true"><Icon name={c.icon} size={18} /></span>
                      <span className="palette-text"><span className="palette-label">{c.label}</span><span className="palette-sub">{c.sub}</span></span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {current && (
            <div className="palette-preview" aria-hidden="true">
              <div className="palette-art"><Icon name={current.icon} size={44} /></div>
              <p className="palette-preview-title">{current.label}</p>
              <p className="muted">{current.detail}</p>
              {current.stats && <dl className="palette-stats">{current.stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
            </div>
          )}
        </div>
        <div className="palette-foot">
          <span role="status">{shown.length} {shown.length === 1 ? 'result' : 'results'}</span>
          <span className="palette-keys" aria-hidden="true"><Kbd><Icon name="up" size={13} /></Kbd><Kbd><Icon name="down" size={13} /></Kbd> move <Kbd><Icon name="enter" size={13} /></Kbd> open</span>
        </div>
      </div>
    </div>
  );
}

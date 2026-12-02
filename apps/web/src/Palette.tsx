import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Kbd } from './ui';

export interface Command { id: string; group: 'Go to' | 'Actions'; label: string; sub: string; icon: string; detail: string; run: () => void }

/** Cmd/Ctrl+K. Focus stays in the search field; arrows move the active option, Enter opens it, Esc closes. */
export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const shown = useMemo(() => { const s = q.trim().toLowerCase(); return commands.filter((c) => !s || `${c.label} ${c.sub}`.toLowerCase().includes(s)); }, [q, commands]);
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
  const groups = (['Go to', 'Actions'] as const).map((g) => ({ g, items: shown.filter((c) => c.group === g) })).filter((x) => x.items.length);

  return (
    <div className="palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <div className="palette-search">
          <Icon name="search" />
          <label htmlFor="palette-input" className="sr-only">Type a command or search</label>
          <input id="palette-input" ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" autoComplete="off" spellCheck={false}
            aria-activedescendant={current ? `cmd-${current.id}` : undefined} placeholder="Type a command or search" value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} />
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

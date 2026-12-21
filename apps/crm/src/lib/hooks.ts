import { useEffect, useState, useSyncExternalStore, useCallback } from 'react';
import { crm } from '../api/http';

// Re-runs the read whenever the data changes (the mock emits on every write; the real
// backend would emit on a websocket or SSE event).
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  // Data is keyed by deps, so switching (say) conversations never shows the previous
  // conversation's data while the new one loads.
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; data: T } | undefined>();
  useEffect(() => {
    let alive = true;
    // A read that fails keeps what was on screen and says why, once.
    const run = () => { fn().then(v => { if (alive) setState({ key, data: v }); }, (e: unknown) => { if (alive) toast(e instanceof Error ? e.message : 'Could not load this. Try again.', 'err'); }); };
    run();
    const off = crm.subscribe(run);
    return () => { alive = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.data : undefined;
}

export function useNow() {
  const [now, setNow] = useState(crm.now());
  useEffect(() => {
    const off = crm.subscribe(() => setNow(crm.now()));
    const t = setInterval(() => setNow(crm.now()), 30_000);
    return () => { off(); clearInterval(t); };
  }, []);
  return now;
}

const subHash = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };
export function useRoute(): string[] {
  const h = useSyncExternalStore(subHash, () => location.hash);
  const parts = h.replace(/^#\/?/, '').split('/').filter(Boolean);
  return parts.length ? parts : ['home'];
}
export const go = (path: string) => { location.hash = path; };

export function useMedia(q: string) {
  const sub = useCallback((cb: () => void) => { const m = matchMedia(q); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); }, [q]);
  return useSyncExternalStore(sub, () => matchMedia(q).matches);
}

// Tiny toast bus
type Toast = { id: number; text: string; tone?: 'ok' | 'err' };
let toasts: Toast[] = []; const tl = new Set<() => void>(); let tid = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok') {
  const t = { id: ++tid, text, tone }; toasts = [...toasts, t]; tl.forEach(f => f());
  setTimeout(() => { toasts = toasts.filter(x => x.id !== t.id); tl.forEach(f => f()); }, 3200);
}
export function useToasts() { return useSyncExternalStore(cb => { tl.add(cb); return () => { tl.delete(cb); }; }, () => toasts); }

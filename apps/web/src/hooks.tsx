import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Me, type Workspace } from './api';

// ---------- session ----------
export interface Session { me: Me; workspace: Workspace; reload: () => Promise<void> }
export const SessionContext = createContext<Session | null>(null);
export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('No session');
  return s;
}

// ---------- live announcements (state changes only) ----------
const AnnounceContext = createContext<(text: string) => void>(() => {});
export const useAnnounce = () => useContext(AnnounceContext);
export function Announcer({ children }: { children: ReactNode }) {
  const [text, setText] = useState('');
  const announce = useCallback((t: string) => { setText(''); window.setTimeout(() => setText(t), 50); }, []);
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      <div className="sr-only" aria-live="polite" role="status">{text}</div>
    </AnnounceContext.Provider>
  );
}

// ---------- event stream ----------
export const EVENT_NAMES = ['run.updated', 'step.updated', 'delivery.updated', 'message.created', 'post.updated',
  'notification.created', 'listing.updated', 'assistant.progress', 'campaign.drafted', 'inbox.updated', 'lead.created', 'lead.updated', 'page.updated', 'report.updated', 'contact.updated', 'showing.updated', 'transaction.updated', 'pack.updated'] as const;
export type LiveEvent = { name: string; data: Record<string, any> };
type Handler = (e: LiveEvent) => void;
const handlers = new Set<Handler>();

/** One EventSource per workspace. The browser reconnects by itself and sends Last-Event-ID. */
export function EventStream({ workspaceId }: { workspaceId: string }) {
  useEffect(() => {
    const es = new EventSource(`/api/events?ws=${workspaceId}`, { withCredentials: true });
    const on = (name: string) => (ev: MessageEvent) => {
      let data: Record<string, any> = {};
      try { data = JSON.parse(ev.data); } catch { /* ignore */ }
      handlers.forEach((h) => h({ name, data }));
    };
    const bound = EVENT_NAMES.map((n) => [n, on(n)] as const);
    bound.forEach(([n, h]) => es.addEventListener(n, h as EventListener));
    return () => { bound.forEach(([n, h]) => es.removeEventListener(n, h as EventListener)); es.close(); };
  }, [workspaceId]);
  return null;
}

export function useLiveEvent(handler: Handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const h: Handler = (e) => ref.current(e);
    handlers.add(h);
    return () => { handlers.delete(h); };
  }, []);
}

// ---------- queries ----------
export interface Query<T> { data: T | undefined; error: unknown; loading: boolean; reload: () => Promise<void> }

/**
 * Fetches `path` and refetches when one of `events` arrives (optionally filtered) or the tab regains focus.
 * The previous data stays on screen while a refetch is in flight.
 */
export function useQuery<T>(path: string | null, events: readonly string[] = [], filter?: (e: LiveEvent) => boolean): Query<T> {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: unknown; loading: boolean }>({ path, loading: !!path });
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++seq.current;
    // The server restarts for a few seconds on each release; a read that cannot reach it is tried again before giving up.
    for (let attempt = 0; ; attempt++) {
      try {
        const data = await api<T>(path);
        if (mine === seq.current) setState({ path, data, loading: false });
        return;
      } catch (error) {
        if (mine !== seq.current) return;
        const unreachable = (error as { status?: number })?.status === 0 || [502, 503, 504].includes((error as { status?: number })?.status ?? -1)
          || (error as { extra?: { message?: unknown } })?.extra?.message === 'Application not found'; // the host's answer while a release is switching over
        if (unreachable && attempt < 3) { await new Promise((r) => window.setTimeout(r, 1500 * (attempt + 1))); if (mine !== seq.current) return; continue; }
        setState((s) => ({ path, data: s.path === path ? s.data : undefined, error, loading: false }));
        return;
      }
    }
  }, [path]);
  useEffect(() => {
    setState((s) => (s.path === path ? { ...s, loading: !!path } : { path, loading: !!path }));
    void load();
    return () => { seq.current++; };
  }, [path, load]);

  const timer = useRef<number>();
  const soon = useCallback(() => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void load(), 120); }, [load]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useLiveEvent((e) => { if (path && events.includes(e.name) && (!filter || filter(e))) soon(); });
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') soon(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [soon]);

  const current = state.path === path ? state : { path, loading: !!path, data: undefined, error: undefined };
  return { data: current.data, error: current.error, loading: current.loading, reload: load };
}

// ---------- layout ----------
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/** Runs an action with busy and error state for a button. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setError(null);
    try { await fn(); return true; } catch (e) { setError(e); return false; } finally { setBusy(null); }
  }, []);
  return { busy, error, setError, run };
}

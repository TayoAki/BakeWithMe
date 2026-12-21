import { createContext, useContext, type ReactNode } from 'react';
import type { Bootstrap } from '../api/crm';
import { crm } from '../api/http';
import { useQuery } from './hooks';

const Ctx = createContext<Bootstrap | null>(null);
export function BootProvider({ children }: { children: ReactNode }) {
  const boot = useQuery(() => crm.bootstrap());
  if (!boot) return <div className="boot">Loading…</div>;
  return <Ctx.Provider value={boot}>{children}</Ctx.Provider>;
}
export function useBoot() {
  const b = useContext(Ctx);
  if (!b) throw new Error('useBoot outside BootProvider');
  return b;
}
export function useStage(id: string | null | undefined) {
  return useBoot().stages.find(s => s.id === id);
}

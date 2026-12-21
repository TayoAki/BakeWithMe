// The real backend behind the screens. It implements the part of CrmApi that the live screens use, against
// /api/shell/*. Anything the backend does not do yet answers "coming soon" instead of inventing data.
import type { Bootstrap, CrmApi } from './crm';
import type { Activity, AiSettings, Automation, CrmSettings, Integration, Meeting, Message, SavedReply, ShopifyOrder } from './types';

export class ComingSoon extends Error {
  constructor(what = 'This') { super(`${what} is coming soon.`); this.name = 'ComingSoon'; }
}
export interface TodayData {
  connected: boolean; handle: string | null;
  waiting: { conversations: number; comments: number; buyers: number; followUps: number };
  leads: { open: number; value: number; fresh: number; won30: number };
  week: { messages: number; people: number; answered: number };
  topics: { tag: string; n: number }[];
  buyers: { comment: { id: string; text: string; created_at: string; post_id: string }; contact: { id: string; username: string; display_name: string; avatar_color: string }; post: { caption: string } }[];
}

export interface PostDetail { id: string; caption: string; media_url: string | null; video: boolean; thumb_url: string | null; permalink: string | null; posted_at: string | null; comments: number; waiting: number; buyers: number; product: string | null }

let workspace: string | null = null;
const listeners = new Set<() => void>();
let pending: ReturnType<typeof setTimeout> | null = null;
/** Tells every screen to read again. Bursts are folded into one. */
function changed() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; listeners.forEach((f) => f()); }, 120);
}

async function session(): Promise<string> {
  if (workspace) return workspace;
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (res.status === 401) { window.location.assign('/login'); throw new Error('Sign in to continue.'); }
  const me = (await res.json()) as { workspaces: { id: string }[] };
  let saved: string | null = null;
  try { saved = localStorage.getItem('workspace'); } catch { /* storage unavailable */ }
  const ws = me.workspaces.find((w) => w.id === saved) ?? me.workspaces[0];
  if (!ws) { window.location.assign('/'); throw new Error('Set up your workspace first.'); }
  workspace = ws.id;
  listen(ws.id);
  return ws.id;
}
/** The server says when something changed; a slow poll covers a dropped connection. */
function listen(ws: string) {
  try { const es = new EventSource(`/api/events?ws=${ws}`, { withCredentials: true }); es.onmessage = changed; for (const t of ['inbox.updated', 'lead.created', 'lead.updated', 'contact.updated']) es.addEventListener(t, changed); } catch { /* polling still runs */ }
  setInterval(changed, 45_000);
}
async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const ws = await session();
  const res = await fetch(`/api/shell${path}`, { method: init?.method ?? (init?.body !== undefined ? 'POST' : 'GET'), credentials: 'same-origin',
    headers: { 'x-workspace-id': ws, ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: init?.body !== undefined ? JSON.stringify(init.body) : undefined });
  if (res.status === 401) { window.location.assign('/login'); throw new Error('Sign in to continue.'); }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(json.error ?? json.message ?? 'That did not work. Try again.'));
  return json as T;
}
const write = async <T>(path: string, init: { method?: string; body?: unknown }): Promise<T> => { const r = await call<T>(path, init); changed(); return r; };
const e = encodeURIComponent;

const AI: AiSettings = { org_id: '', agent_enabled: false, suggestions_enabled: true, knowledge: [], handoff_keywords: [], tone: '', rules: [] };

const live = {
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  now: () => Date.now(),
  bootstrap: () => call<Bootstrap>('/bootstrap'),
  today: () => call<TodayData>('/today'),
  post: (id: string) => call<PostDetail>(`/posts/${e(id)}`),
  /** Reads one conversation from Instagram again, so replies sent from the Instagram app and any media show up. */
  syncThread: async (threadId: string) => { const r = await call<{ messages: number; answered: number }>('/sync', { body: { thread: threadId } }); if (r.messages || r.answered) changed(); },

  listThreads: async (accountId?: string) => { const rows = await call<Awaited<ReturnType<CrmApi['listThreads']>>>('/threads'); return accountId ? rows.filter((r) => r.thread.ig_account_id === accountId) : rows; },
  getThread: (id: string) => call<Awaited<ReturnType<CrmApi['getThread']>>>(`/threads/${e(id)}`),
  sendMessage: async (threadId: string, body: string, opts?: { tag?: 'HUMAN_AGENT'; attachments?: unknown[] }) => {
    if (opts?.attachments?.length) throw new ComingSoon('Sending photos');
    return write<Message>(`/threads/${e(threadId)}/messages`, { body: { body } });
  },
  retryMessage: async () => { throw new Error('Write the message again to resend it.'); },
  markRead: async (threadId: string) => { await write(`/threads/${e(threadId)}/read`, { body: {} }); },
  setThreadStatus: async (threadId: string, status: 'open' | 'done') => { await write(`/threads/${e(threadId)}/status`, { body: { status } }); },
  assignThread: async () => { throw new ComingSoon('Assigning conversations'); },
  setAiPaused: async () => { throw new ComingSoon('The AI agent'); },
  suggestReplies: async (threadId: string) => (await call<{ replies: string[] }>(`/threads/${e(threadId)}/suggest`, { body: {} })).replies,

  listContacts: () => call<Awaited<ReturnType<CrmApi['listContacts']>>>('/contacts'),
  getContact: (id: string) => call<Awaited<ReturnType<CrmApi['getContact']>>>(`/contacts/${e(id)}`),
  updateContact: async (id: string, patch: unknown) => { await write(`/contacts/${e(id)}`, { method: 'PATCH', body: patch }); },
  setStage: async (contactId: string, stageId: string) => { await write(`/contacts/${e(contactId)}/stage`, { body: { stage_id: stageId } }); },
  exportContactsCsv: async () => {
    const rows = await call<Awaited<ReturnType<CrmApi['listContacts']>>>('/contacts'), q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    return ['username,name,email,phone,tags,stage,last_activity', ...rows.map((r) => [r.contact.username, r.contact.display_name, r.contact.custom_fields.email ?? '', r.contact.custom_fields.phone ?? '', r.contact.tags.join(' '), r.contact.stage_id ?? '', r.contact.last_activity_at].map(q).join(','))].join('\n');
  },
  importContactsCsv: async () => { throw new ComingSoon('Importing contacts'); },

  listDeals: () => call<Awaited<ReturnType<CrmApi['listDeals']>>>('/deals'),
  createDeal: (d: unknown) => write<Awaited<ReturnType<CrmApi['createDeal']>>>('/deals', { body: d }),
  moveDeal: async (id: string, stageId: string) => { await write(`/deals/${e(id)}`, { method: 'PATCH', body: { stage_id: stageId } }); },
  updateDeal: async (id: string, patch: unknown) => { await write(`/deals/${e(id)}`, { method: 'PATCH', body: patch }); },

  listComments: (postId?: string) => call<Awaited<ReturnType<CrmApi['listComments']>>>(`/comments${postId ? `?post=${e(postId)}` : ''}`),
  replyPublicly: async (commentId: string, text: string) => { await write(`/comments/${e(commentId)}/reply`, { body: { text, via: 'public' } }); },
  replyPrivately: async (commentId: string, text: string) => (await write<{ thread_id: string }>(`/comments/${e(commentId)}/reply`, { body: { text, via: 'dm' } })).thread_id,
  addCommentAsLead: async (commentId: string) => { await write(`/comments/${e(commentId)}/lead`, { body: {} }); },

  listTasks: () => call<Awaited<ReturnType<CrmApi['listTasks']>>>('/tasks'),
  createTask: async (t: unknown) => { await write('/tasks', { body: t }); },
  toggleTask: async (id: string) => { await write(`/tasks/${e(id)}/toggle`, { body: {} }); },

  // Parts of the live screens that have no backend yet answer with nothing, so the screen simply leaves them out.
  listAutomations: async (): Promise<Automation[]> => [],
  listIntegrations: async (): Promise<Integration[]> => [],
  listSavedReplies: async (): Promise<SavedReply[]> => [],
  listOrders: async (): Promise<ShopifyOrder[]> => [],
  listMeetings: async (): Promise<Meeting[]> => [],
  listNewLeads: async () => [],
  contactActivity: async (): Promise<Activity[]> => [],
  findDuplicates: async () => [],
  copilotSuggest: async () => [],
  getAiSettings: async (): Promise<AiSettings> => AI,
  getCrmSettings: async (): Promise<CrmSettings> => ({ org_id: '', auto_link_duplicates: false }),
  attribution: async (contactId: string) => { const c = await call<{ contact: { source: string; created_at: string } } | null>(`/contacts/${e(contactId)}`); const kind = c?.contact.source === 'comment' ? 'comment' : 'dm'; return { kind, ref: null, label: kind === 'comment' ? 'Commented on a post' : 'Sent a direct message', account: '', first_seen: c?.contact.created_at ?? new Date().toISOString(), utm_campaign: '' }; },
  quizzes: { forContact: async () => [] },
};

/** Anything not listed above is not built on the backend yet. Asking for it says so. */
const soon = (name: string) => () => Promise.reject(new ComingSoon(name.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim()));
const guard = <T extends object>(target: T): T => new Proxy(target, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : typeof k === 'string' ? (k === 'then' ? undefined : soon(k)) : undefined) });
export const today = live.today;
export const getPost = live.post;
export const syncThread = live.syncThread;
export const crm = guard({ ...live, quizzes: guard(live.quizzes), studio: guard({}), growth: guard({}), setup: guard({}) }) as unknown as CrmApi;

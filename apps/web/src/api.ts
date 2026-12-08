// Thin fetch wrapper and the response shapes the API returns.

export class ApiError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}

let workspaceId: string | null = null;
export const setWorkspaceId = (id: string | null) => { workspaceId = id; };
export const getWorkspaceId = () => workspaceId;

/** Set by the bug reporter so a report can include the last refusal the person saw. */
let onApiError: ((e: ApiError, path: string) => void) | null = null;
export const setApiErrorListener = (fn: typeof onApiError) => { onApiError = fn; };

interface Options { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string> }

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers };
  if (workspaceId) headers['x-workspace-id'] = workspaceId;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
  let res: Response;
  try {
    const method = opts.method ?? (body ? 'POST' : 'GET');
    // A read that gets no answer is given up on, so the screen can say so and try again instead of waiting forever.
    res = await fetch(path, { method, headers, body, credentials: 'include', ...(method === 'GET' ? { signal: AbortSignal.timeout(20000) } : {}) });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const { error, ...extra } = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const failure = new ApiError(res.status, typeof error === 'string' ? error : `The request failed (${res.status}).`, extra);
    onApiError?.(failure, path);
    throw failure;
  }
  return data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
export const isStale = (e: unknown) => e instanceof ApiError && e.status === 409;

// ---------- shapes ----------
export interface Workspace { id: string; name: string; timezone: string; role: string }
export interface Me { user: { id: string; email: string; name: string }; workspaces: Workspace[]; providerMode: string; admin?: boolean }

export type RunStatus = 'needs_input' | 'running' | 'needs_review' | 'scheduled' | 'needs_attention' | 'completed' | 'cancelled';
export type DeliveryStatus = 'scheduled' | 'publishing' | 'unknown' | 'confirmed' | 'needs_attention' | 'cancelled';

export interface RunSummary {
  id: string; status: RunStatus; stage: string; next_action: string | null; paused: boolean;
  created_at: string; updated_at: string; listing_id: string | null; listing_title: string | null;
  published: number; next_due: string | null; cover?: string | null;
 total?: number }
export interface Delivery {
  id: string; status: DeliveryStatus; dueAt: string; dueLocal: string; zone: string; permalink: string | null;
  error: string | null; hold: string | null; confirmedAt: string | null; removedAt?: string | null; handle: string | null;
  stats?: import('./Stats').PostStats | null; statsAt?: string | null;
}
export interface Post {
  id: string; slot: number; version: number; kind: 'photo' | 'carousel' | 'story' | 'reel'; caption: string; altText: string;
  warnings: string[]; headline: string; sub: string; images: string[]; video?: string | null; delivery: Delivery | null;
}
export interface Step { step: string; status: string; attempt: number; error: string | null; started_at: string; finished_at: string | null }
export interface RunEvent { id: string | number; kind: string; payload: Record<string, any>; created_at: string }
export interface RunDetail {
  run: RunSummary & { timezone: string; campaignId: string | null; staleFacts: boolean };
  posts: Post[]; proposedSlots: string[]; steps: Step[]; events: RunEvent[];
  listing?: { city: string | null; state: string | null } | null; account?: string | null;
}
export interface TodayDay { date: string; label: string; isToday: boolean; published: number; scheduled: number }
export interface TodayUpcoming { id: string; runId: string; dueAt: string; dueLocal: string; hold: string | null; image: string | null; slot: number; kind: 'photo' | 'carousel'; listingTitle: string | null }
export interface TodayListing { id: string; title: string; status: string; cover: string | null; run: { id: string; status: RunStatus; paused: boolean } | null }
export interface Today {
  timezone: string; needsYou: RunSummary[]; running: RunSummary[]; done: RunSummary[];
  week: { days: TodayDay[]; publishedThisWeek: number; scheduledThisWeek: number; publishedLastWeek: number };
  upcoming: TodayUpcoming[];
  setup: { listings: number; connection: { handle: string; state: string; canPublish: boolean; simulated: boolean } | null; publishingPaused: boolean; killSwitch: boolean; held: number };
  listings: TodayListing[];
}

export interface Facts {
  address?: string; city?: string; state?: string; zip?: string; price?: number; beds?: number; baths?: number;
  sqft?: number; propertyType?: string; description?: string; listingStatus?: string; mlsNumber?: string; listedBy?: string;
}
export interface ListingRow { id: string; title: string; status: string; cover?: string | null; updated_at: string; facts: Facts; photos: number }
export interface Listing {
  id: string; title: string; status: string; source_url: string | null; version: number; facts: Facts;
  provenance: Record<string, string>; verified_at: string | null; rights_confirmed: boolean | null;
  photos: ListingPhoto[];
  runs?: { id: string; status: RunStatus; paused: boolean; created_at: string; updated_at: string }[];
}
export interface ListingPhoto { id: string; altText: string | null; url: string; width: number; height: number }

export interface Connection {
  id: string; provider: string; handle: string; state: string; canRead: boolean; canPublish: boolean; canInbox?: boolean; canInsights?: boolean;
  scopes: string[] | null; expiresAt: string | null; lastVerifiedAt: string | null;
}
export interface Thread { id: string; title: string; updated_at: string }
export type Card =
  | { type: 'run'; runId: string; action?: 'verify' | 'review'; listingId?: string }
  | { type: 'listing'; listingId: string; suggest?: { label: string; message: string }[] }
  | { type: 'choices'; options: { label: string; message: string }[] }
  | { type: 'runs'; runIds: string[] }
  | { type: 'link'; to: string; label: string; auto?: boolean }
  | { type: 'manual'; text: string };
export interface Message { id: string; role: 'user' | 'assistant'; content: string; card: Card | null; created_at: string }
export interface Notification { id: string; kind: string; title: string; body: string | null; link: string | null; state: string; created_at: string }
export interface ProfileTile {
  id: string; state: 'published' | 'planned'; at: string; atLocal: string; image: string | null; caption: string;
  kind: string; permalink: string | null; runId: string | null; video?: string | null; stats?: import('./Stats').PostStats | null;
}
export interface CalShowing { id: string; address: string; at: string; atLocal: string; minutes: number; status: string; source: string; contactId: string; contact: string; travel: number }
export interface Profile { account: Connection | null; synced: boolean; timezone: string; tiles: ProfileTile[]; showings?: CalShowing[] }
export interface WorkspaceSettings {
  workspace: { id: string; name: string; region: string; timezone: string; brand: { displayName?: string; color?: string; tagline?: string; phone?: string; email?: string; website?: string; brokerage?: string; license?: string }; kill_switch: boolean; auto_reply?: 'off' | 'simple' | 'all' };
  policy: { mode: string; paused: boolean; version: number; auto?: boolean; auto_at?: string | null } | null;
  member: { role: string; digest_opt_in: boolean; digest_hour: number; quiet_start: number; quiet_end: number };
}
export interface Usage { month: string; totalUsd: number; postsPublished: number; byKind: { kind: string; units: number; cost: number }[] }
export interface PrivacyRequest { id: string; kind: 'export' | 'delete'; status: string; created_at: string; completed_at: string | null }
export interface ActivityRow { id: string | number; actor_type: 'user' | 'system' | 'operator'; action: string; subject: string | null; created_at: string; actor_name: string | null }

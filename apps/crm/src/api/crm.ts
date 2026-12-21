// The one interface the UI talks to. MockCrm (mock.ts) implements it on fixtures.json today;
// an HttpCrm that calls the real backend can replace it without touching the screens.
import type {
  AiSettings, ApiKey, Attachment, Audience, Automation, AutomationRun, BioPage, Broadcast, Comment, Contact, CrmEvent, CustomFieldDef, Deal, FlowRun, ID,
  IgAccount, Integration, AssignSettings, Segment, Goal, Activity, CrmSettings, IntegrationProvider, Meeting, Message, OutEvent, Post, Role, SavedReply, ShopifyOrder, Stage, Task, Thread, User, WebhookDelivery, WebhookEndpoint,
} from './types';
import type { StudioApi } from './studioMock';
import type { QuizApi } from './quizMock';
import type { Estimate, FollowBatch, FollowCheck, GrowthConfig, GrowthReport, GrowthState, MiningRun, Scored, SimilarBrand, SourceBrand, SpendLine, Suppressed, TrackRec } from './growth';

export interface ThreadRow { thread: Thread; contact: Contact; last: Message | undefined; deal: Deal | undefined; account: IgAccount | undefined }
export interface ThreadDetail { thread: Thread; contact: Contact; messages: Message[]; deal: Deal | undefined; tasks: Task[]; flow: (FlowRun & { automation: Automation }) | undefined; account: IgAccount | undefined }
export interface ContactRow { contact: Contact; deal: Deal | undefined; thread: Thread | undefined }
export interface CommentRow { comment: Comment; contact: Contact; post: Post; deal: Deal | undefined; thread: Thread | undefined }
export type TimelineItem =
  | { kind: 'message'; at: string; message: Message }
  | { kind: 'comment'; at: string; comment: Comment; post: Post }
  | { kind: 'deal'; at: string; deal: Deal; text: string }
  | { kind: 'task'; at: string; task: Task };
export interface ContactDetail extends ContactRow { deals: Deal[]; tasks: Task[]; comments: CommentRow[]; timeline: TimelineItem[]; stats: { dms: number; comments: number; storyReplies: number } }
export interface Bootstrap { product?: { name: string; store: boolean }; org: { id: ID; name: string; plan: string }; me: User; users: User[]; stages: Stage[]; accounts: IgAccount[]; posts: Post[]; fields: CustomFieldDef[] }
export interface NewAutomation { name: string; trigger: Automation['trigger']; graph: Automation['graph'] }
export interface NewLeadRow { contact: Contact; thread: Thread | undefined; first: { text: string; at: string }; account: IgAccount | undefined; duplicates: Contact[] }
export interface SegmentRow { segment: Segment; matched: number; eligible: number }
export interface DropOffRow { stage: Stage; entered: number; moved_on: number; lost: number; lost_cents: number; still: number; avg_hours: number | null }
export interface DuplicatePair { keep: Contact; drop: Contact; reasons: string[] }
export interface CopilotSuggestion { field: string; value: string; quote: string }
export interface GoalRow { goal: Goal; user: User | null; value: number; expected: number }
export interface RoiRow { leads: number; open_cents: number; won_cents: number }
export interface RoiReport { posts: (RoiRow & { post: Post })[]; ads: (RoiRow & { ad_id: string; name: string; spend_cents: number })[] }
export interface Attribution { kind: string; ref: string | null; label: string; account: string; first_seen: string; utm_campaign: string }
export interface AudiencePreview { matched: number; eligible: number; skipped_window: number; skipped_unsubscribed: number; sample: { contact: Contact; reason: 'ok' | 'window' | 'unsubscribed' | 'no_thread' }[] }
export interface BioStats { views: number; taps: number; clicks: Record<ID, number>; submits: number; dms: number; leads: number; pipeline_cents: number; daily: { day: string; views: number; taps: number }[] }
export interface Report {
  firstResponse: { medianMin: number | null; within1h: number; total: number };
  byTeammate: { user: User; replies: number; medianMin: number | null }[];
  automatedReplies: number;
  leadsBySource: { source: Contact['source']; leads: number; open_cents: number; won_cents: number }[];
  pipeline: { date: string; open_value_cents: number; won_value_cents: number }[];
  missedWindows: number;
  winRate: number | null;
}
export interface ImportResult { created: number; updated: number; skipped: { line: number; reason: string }[] }

// First 1000 followers (ported from ig-first-1000-kit). Paid steps need owner/admin, the data opt-in
// and stay under config.max_spend_usd per run. Following is always done by hand in the Instagram app.
export interface TodayRow { item: Scored; rec: TrackRec | null }
export interface GrowthOverview {
  config: GrowthConfig; sources: SourceBrand[]; suppressed: Suppressed[]; similar: GrowthState['similar'];
  run: (MiningRun & { has_raw: boolean }) | null;
  runs: { id: string; at: string; brands: string[]; spend_usd: number; scored: number; excluded: number; has_raw: boolean }[];
  report: GrowthReport; today: FollowBatch | null; todayRows: TodayRow[]; eligible: number; account: IgAccount | undefined;
  tracker: { handle: string; rec: TrackRec }[];
  estimate: Estimate; checkEstimate: { calls: number; usd: number; capped: boolean };
  spend30: { usd: number; calls: number }; spendLog: SpendLine[]; checks: FollowCheck[];
  batches: { id: string; day: string; created_at: string; count: number }[];
}
export interface GrowthApi {
  overview(): Promise<GrowthOverview>;
  optIn(accept: boolean): Promise<void>;
  updateConfig(cfg: GrowthConfig): Promise<void>;
  addSource(handle: string, why: string): Promise<void>;
  removeSource(handle: string): Promise<void>;
  findSimilar(seed: string): Promise<SimilarBrand[]>;   // paid: one call
  collect(): Promise<MiningRun>;                         // paid: see overview().estimate
  rescore(): Promise<void>;
  purge(): Promise<number>;
  buildList(): Promise<FollowBatch>;
  markFollowed(handles: string[], on?: boolean): Promise<void>;
  markUnfollowed(handles: string[]): Promise<void>;
  checkFollowBacks(): Promise<Record<string, number>>;   // paid: see overview().checkEstimate
  suppress(handle: string, reason: string): Promise<void>;
  unsuppress(handle: string): Promise<void>;
}

export interface CrmApi {
  growth: GrowthApi;
  studio: StudioApi;
  quizzes: QuizApi;
  subscribe(cb: () => void): () => void;
  now(): number;
  bootstrap(): Promise<Bootstrap>;
  // Inbox
  listThreads(accountId?: ID): Promise<ThreadRow[]>;
  getThread(id: ID): Promise<ThreadDetail | null>;
  sendMessage(threadId: ID, body: string, opts?: { tag?: 'HUMAN_AGENT'; attachments?: Attachment[] }): Promise<Message>;
  retryMessage(messageId: ID): Promise<void>;
  markRead(threadId: ID): Promise<void>;
  setThreadStatus(threadId: ID, status: Thread['status']): Promise<void>;
  assignThread(threadId: ID, userId: ID | null): Promise<void>;
  setAiPaused(threadId: ID, paused: boolean): Promise<void>;
  suggestReplies(threadId: ID): Promise<string[]>;
  // Contacts
  listContacts(): Promise<ContactRow[]>;
  getContact(id: ID): Promise<ContactDetail | null>;
  updateContact(id: ID, patch: Partial<Pick<Contact, 'tags' | 'owner_id' | 'custom_fields'>>): Promise<void>;
  setStage(contactId: ID, stageId: ID): Promise<void>;
  exportContactsCsv(): Promise<string>;
  importContactsCsv(csv: string): Promise<ImportResult>;
  // Pipeline
  listDeals(): Promise<(Deal & { contact: Contact })[]>;
  createDeal(d: { contact_id: ID; title: string; value_cents: number; stage_id: ID }): Promise<Deal>;
  moveDeal(id: ID, stageId: ID): Promise<void>;
  updateDeal(id: ID, patch: Partial<Pick<Deal, 'title' | 'value_cents'>>): Promise<void>;
  // Comments
  listComments(postId?: ID): Promise<CommentRow[]>;
  replyPublicly(commentId: ID, text: string): Promise<void>;
  replyPrivately(commentId: ID, text: string): Promise<ID>;
  addCommentAsLead(commentId: ID): Promise<void>;
  // Tasks
  listTasks(): Promise<(Task & { contact: Contact | undefined })[]>;
  createTask(t: { title: string; due_at: string; contact_id: ID | null; thread_id: ID | null }): Promise<void>;
  toggleTask(id: ID): Promise<void>;
  // Automations
  listAutomations(): Promise<Automation[]>;
  listRuns(): Promise<AutomationRun[]>;
  listFlowRuns(): Promise<FlowRun[]>;
  getAutomation(id: ID): Promise<Automation | null>;
  toggleAutomation(id: ID): Promise<void>;
  createAutomation(a: NewAutomation): Promise<ID>;
  updateAutomation(id: ID, a: NewAutomation): Promise<void>;
  deleteAutomation(id: ID): Promise<void>;
  // Broadcasts
  previewAudience(a: Audience): Promise<AudiencePreview>;
  listBroadcasts(): Promise<Broadcast[]>;
  saveBroadcast(b: { id?: ID; name: string; body: string; audience: Audience; when: 'draft' | 'now' | string }): Promise<ID>;
  cancelBroadcast(id: ID): Promise<void>;
  // Integrations
  listIntegrations(): Promise<Integration[]>;
  connectIntegration(p: IntegrationProvider, label: string, settings?: Record<string, string>): Promise<void>;
  disconnectIntegration(p: IntegrationProvider): Promise<void>;
  listWebhooks(): Promise<{ endpoints: WebhookEndpoint[]; deliveries: WebhookDelivery[] }>;
  saveWebhook(w: { id?: ID; url: string; events: OutEvent[] }): Promise<string>;
  deleteWebhook(id: ID): Promise<void>;
  testWebhook(id: ID): Promise<void>;
  retryDelivery(id: ID): Promise<void>;
  listApiKeys(): Promise<ApiKey[]>;
  createApiKey(name: string, scopes: ApiKey['scopes']): Promise<string>;
  revokeApiKey(id: ID): Promise<void>;
  sendBookingLink(threadId: ID): Promise<Message>;
  listOrders(contactId: ID): Promise<ShopifyOrder[]>;
  listMeetings(contactId?: ID): Promise<Meeting[]>;
  // New leads, round robin, segments, drop-off
  listNewLeads(): Promise<NewLeadRow[]>;
  acceptLead(contactId: ID): Promise<User | null>;
  declineLead(contactId: ID, reason: string): Promise<void>;
  linkLead(contactId: ID, intoId: ID): Promise<void>;
  getAssignSettings(): Promise<AssignSettings & { next_user_id: ID | null }>;
  updateAssignSettings(patch: Partial<Omit<AssignSettings, 'org_id'>>): Promise<void>;
  setAway(userId: ID, away: boolean): Promise<void>;
  listSegments(): Promise<SegmentRow[]>;
  saveSegment(name: string, audience: Audience, id?: ID): Promise<void>;
  deleteSegment(id: ID): Promise<void>;
  dropOff(days: number): Promise<DropOffRow[]>;
  // Remaining Kommo gaps
  findDuplicates(): Promise<DuplicatePair[]>;
  mergeContacts(keepId: ID, dropId: ID, picks: Record<string, 'keep' | 'drop'>): Promise<void>;
  dismissDuplicate(a: ID, b: ID): Promise<void>;
  getCrmSettings(): Promise<CrmSettings>;
  setAutoLink(on: boolean): Promise<void>;
  bookingSlots(): Promise<string[]>;
  createBooking(input: { username: string; email: string; slot: string }, via?: 'bio' | 'website'): Promise<{ contact_id: ID }>;
  copilotSuggest(contactId: ID): Promise<CopilotSuggestion[]>;
  copilotApply(contactId: ID, picks: { field: string; value: string }[]): Promise<void>;
  listGoals(): Promise<GoalRow[]>;
  saveGoal(g: Omit<Goal, 'id' | 'period'> & { id?: ID }): Promise<void>;
  deleteGoal(id: ID): Promise<void>;
  roi(): Promise<RoiReport>;
  setAdSpend(adId: string, cents: number): Promise<void>;
  attribution(contactId: ID): Promise<Attribution>;
  listActivity(filter?: { userId?: ID; contactId?: ID }): Promise<Activity[]>;
  contactActivity(contactId: ID): Promise<Activity[]>;
  // Link in bio
  getBioPage(): Promise<BioPage>;
  updateBioPage(patch: Partial<Pick<BioPage, 'title' | 'bio' | 'theme' | 'published' | 'blocks' | 'slug'>>): Promise<void>;
  bioStats(days: number): Promise<BioStats>;
  submitBioForm(blockId: ID, input: { username: string; values: Record<string, string> }, via?: 'bio' | 'website'): Promise<{ contact_id: ID; created: boolean; linked: boolean }>;
  // AI
  getAiSettings(): Promise<AiSettings>;
  updateAiSettings(patch: Partial<Omit<AiSettings, 'org_id'>>): Promise<void>;
  // Saved replies, fields
  listSavedReplies(): Promise<SavedReply[]>;
  saveReply(r: { id?: ID; shortcut: string; title: string; body: string }): Promise<void>;
  deleteReply(id: ID): Promise<void>;
  createField(f: Pick<CustomFieldDef, 'label' | 'type' | 'options'>): Promise<void>;
  deleteField(id: ID): Promise<void>;
  // Accounts and team
  connectAccount(username: string, replaceId?: ID): Promise<void>;
  disconnectAccount(id: ID): Promise<void>;
  inviteUser(email: string, role: Role): Promise<void>;
  setRole(userId: ID, role: Role): Promise<void>;
  removeUser(userId: ID): Promise<void>;
  // Reports
  report(days: number): Promise<Report>;
  // Event log (webhook_events)
  listEvents(): Promise<CrmEvent[]>;
}

// Only the mock has these: they stand in for Instagram sending webhooks.
export interface Simulator {
  inboundDM(threadId?: ID): void;
  contactSays(threadId: ID, text: string): void;
  inboundStoryReply(): void;
  storyMention(): void;
  adClick(): void;
  followBackDM(): ID | null;
  newComment(keyword: boolean): void;
  nativeAppSend(threadId: ID): void;
  advanceClock(hours: number): void;
  bioDM(): ID;
  websiteChat(): ID;
  bioView(): void;
  bioTap(blockId: ID): void;
  bookMeeting(threadId: ID): boolean;
  replyToBroadcast(stop?: boolean): ID | null;
  tick(): void;
  failNextSend(on: boolean): void;
  viewAs(userId: ID): void;
  failNext: boolean;
  reset(): void;
}

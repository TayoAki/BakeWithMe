// Row types. Each one mirrors a table in the backend plan (snake_case columns kept on purpose,
// so the real API can return rows as they are).
export type ID = string;
export type LeadSource = 'dm' | 'comment' | 'story_reply' | 'story_mention' | 'ad' | 'link_in_bio' | 'website' | 'quiz';
export type ISO = string;

export type Role = 'owner' | 'admin' | 'agent';
export interface User { id: ID; org_id: ID; name: string; email: string; role: Role; status: 'active' | 'invited'; away?: boolean }
export interface IgAccount {
  id: ID; org_id: ID; provider: 'outstand' | 'meta'; provider_account_id: string;
  username: string; display_name: string; followers: number;
  status: 'connected' | 'needs_reauth' | 'disconnected'; connected_at: ISO | null;
}
export interface Contact {
  id: ID; org_id: ID; ig_account_id: ID; ig_scoped_id: string; username: string; display_name: string;
  avatar_color: string; avatar_url?: string | null; followers: number; bio: string; stage_id: ID | null; tags: string[];
  owner_id: ID | null; source: LeadSource;
  custom_fields: Record<string, string>; // keys are custom_field_defs.key (email, phone, notes, ...)
  unsubscribed_at?: ISO | null;           // replied STOP: excluded from broadcasts
  follows_you?: boolean;                  // from the Instagram follower check
  triage?: 'pending' | 'accepted' | 'declined'; triage_reason?: string | null; // the New leads column
  created_at: ISO; last_activity_at: ISO;
}
export interface Thread {
  id: ID; org_id: ID; ig_account_id: ID; contact_id: ID; provider: string; provider_thread_id: string;
  last_inbound_at: ISO; unread_count: number; status: 'open' | 'done'; assignee_id: ID | null;
  opened_via: 'dm' | 'comment' | 'story_mention' | 'ad' | 'link_in_bio' | 'website';
  bio_ref?: string | null;       // ig.me ?ref= from a link-in-bio DM button
  ad_ref: string | null;          // referral.ad_id when the thread came from a click-to-DM ad
  ai_paused: boolean;             // a human took over, so the AI agent stays quiet
}
export type Attachment =
  | { type: 'image'; url: string; width: number; height: number; alt: string }
  | { type: 'video'; url: string }
  | { type: 'audio'; url: string; duration_s: number }
  | { type: 'share'; url: string | null; caption: string; author: string }
  | { type: 'story'; url: string | null; mention: boolean }
  | { type: 'file'; url: string | null; label: string };
export interface Message {
  id: ID; thread_id: ID; direction: 'in' | 'out';
  source: 'contact' | 'crm' | 'native_app' | 'automation' | 'ai' | 'broadcast';
  broadcast_id?: ID | null;
  kind: 'text' | 'story_reply' | 'story_mention' | 'media'; body: string; attachments: Attachment[];
  sent_by: ID | null; // users.id for crm sends
  status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  tag: 'HUMAN_AGENT' | null; provider_message_id: string | null; created_at: ISO;
}
export interface Post { id: ID; ig_account_id: ID; caption: string; media_color: string; posted_at: ISO; permalink: string; thumb_url?: string | null; video?: boolean; comments?: number; waiting?: number }
export interface Comment {
  id: ID; post_id: ID; contact_id: ID; text: string; created_at: ISO;
  handled_by_rule: ID | null; private_reply_sent_at: ISO | null; public_reply: string | null;
}
export interface Stage { id: ID; org_id: ID; name: string; position: number; kind: 'open' | 'won' | 'lost' }
export interface Deal {
  id: ID; org_id: ID; contact_id: ID; stage_id: ID; title: string; value_cents: number; currency: string;
  owner_id: ID | null; created_at: ISO; updated_at: ISO; closed_at: ISO | null;
}
export interface Task {
  id: ID; org_id: ID; contact_id: ID | null; thread_id: ID | null; title: string; due_at: ISO;
  done_at: ISO | null; owner_id: ID | null; source: 'manual' | 'automation';
}
export type Trigger =
  | { type: 'comment.received'; post_id: ID | null; keywords: string[] }
  | { type: 'message.received'; kind?: 'story_reply' | 'text'; keywords: string[] }
  | { type: 'story.mention'; keywords: string[] }
  | { type: 'ad.click'; ad_id: string | null; keywords: string[] }
  | { type: 'window.closing'; hours_left: number; keywords: string[] }
  | { type: 'bio.dm'; ref: string | null; keywords: string[] }
  | { type: 'stage.entered'; stage_id: ID | null; keywords: string[] }
  | { type: 'no_reply'; hours: number; keywords: string[] }
  | { type: 'date.field'; field: string; offset_h: number; keywords: string[] }
  | { type: 'quiz.completed'; quiz_id: ID | null; outcome_id: ID | null; keywords: string[] };
export interface FlowRun {
  id: ID; automation_id: ID; thread_id: ID; contact_id: ID;
  node_id: ID | null;                 // the node it is parked on
  waiting_for: 'answer' | 'time' | null; wake_at: ISO | null;
  path: ID[];                         // nodes visited, for the canvas highlight
  status: 'waiting' | 'done' | 'failed'; last_answer: string | null; created_at: ISO; updated_at: ISO;
}
export interface Audience { tags: string[]; stage_ids: ID[]; sources: LeadSource[]; account_id: ID | null }
export interface Broadcast {
  id: ID; org_id: ID; name: string; body: string; audience: Audience;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'; scheduled_at: ISO | null; sent_at: ISO | null; created_by: ID; created_at: ISO;
  stats: { eligible: number; sent: number; skipped_window: number; skipped_unsubscribed: number; failed: number; replied: number };
}
export type IntegrationProvider = 'zapier' | 'make' | 'shopify' | 'calendly' | 'slack' | 'sheets' | 'meta_capi';
export interface Integration { id: ID; org_id: ID; provider: IntegrationProvider; status: 'connected' | 'disconnected'; account_label: string; connected_at: ISO | null; settings: Record<string, string> }
export type OutEvent = 'contact.created' | 'deal.stage_changed' | 'message.received' | 'broadcast.sent' | 'flow.completed' | 'meeting.booked';
export interface WebhookEndpoint { id: ID; org_id: ID; url: string; events: OutEvent[]; secret: string; enabled: boolean; created_at: ISO }
export interface WebhookDelivery { id: ID; target: string; event: OutEvent; status_code: number; attempt: number; created_at: ISO; summary: string }
export interface ApiKey { id: ID; org_id: ID; name: string; prefix: string; scopes: ('read' | 'write')[]; created_at: ISO; last_used_at: ISO | null; revoked_at: ISO | null }
export interface ShopifyOrder { id: ID; contact_id: ID; number: string; total_cents: number; status: 'paid' | 'fulfilled' | 'refunded'; items: string; created_at: ISO }
export interface Meeting { id: ID; contact_id: ID; title: string; starts_at: ISO; status: 'booked' | 'cancelled'; created_at: ISO }
export type BioBlock =
  | { id: ID; type: 'dm'; label: string; ref: string; enabled: boolean }
  | { id: ID; type: 'form'; label: string; fields: string[]; button: string; tag: string; stage_id: ID | null; notify: boolean; enabled: boolean }
  | { id: ID; type: 'booking'; label: string; enabled: boolean }
  | { id: ID; type: 'shop'; label: string; url: string; enabled: boolean }
  | { id: ID; type: 'link'; label: string; url: string; enabled: boolean };
export interface BioPage { id: ID; org_id: ID; ig_account_id: ID; slug: string; title: string; bio: string; avatar_color: string; theme: 'cream' | 'light' | 'dark'; published: boolean; blocks: BioBlock[]; created_at: ISO }
export interface BioDaily { page_id: ID; day: string; views: number; clicks: Record<ID, number>; submits: number; dms: number }
export interface Segment { id: ID; org_id: ID; name: string; audience: Audience; created_at: ISO }
export interface AssignSettings { org_id: ID; enabled: boolean; user_ids: ID[]; skip_away: boolean; next_index: number; on: 'accept' | 'arrive'; weights: Record<ID, number> }
export interface CrmSettings { org_id: ID; auto_link_duplicates: boolean }
export interface Goal { id: ID; user_id: ID | null; metric: 'won_value' | 'deals_won' | 'replies' | 'leads_accepted'; target: number; period: 'month' }
export interface AdSpend { ad_id: string; name: string; spend_cents: number }
export interface Activity { id: ID; at: ISO; actor_id: ID | null; actor_kind: 'user' | 'automation' | 'ai' | 'system'; text: string; contact_id: ID | null }
export interface StageEvent { id: ID; deal_id: ID; from_stage: ID | null; to_stage: ID; at: ISO }
export interface SavedReply { id: ID; org_id: ID; shortcut: string; title: string; body: string }
export interface CustomFieldDef { id: ID; org_id: ID; key: string; label: string; type: 'text' | 'email' | 'phone' | 'number' | 'date' | 'select'; options: string[]; position: number }
export type AiWhen = 'gives_email' | 'gives_phone' | 'mentions_wedding' | 'asks_price' | 'wants_booking' | 'is_upset';
export type AiDo = 'set_field' | 'tag' | 'move_stage' | 'book' | 'handoff';
export interface AiRule { id: ID; when: AiWhen; do: AiDo; value: string; enabled: boolean }
export interface AiSettings { org_id: ID; agent_enabled: boolean; suggestions_enabled: boolean; knowledge: { q: string; a: string }[]; handoff_keywords: string[]; tone: string; rules: AiRule[] }
export interface PipelineSnapshot { date: string; open_value_cents: number; won_value_cents: number }
// Visual flows: a graph of nodes joined by edges from an output port to the next node.
type At = { id: ID; x: number; y: number };
export type FlowNode =
  | (At & { type: 'trigger' })
  | (At & { type: 'message'; text: string })
  | (At & { type: 'private_reply'; text: string })
  | (At & { type: 'ask'; question: string; save_to: string; validate: 'any' | 'email' | 'phone'; retry_text: string; timeout_h: number | null })
  | (At & { type: 'condition'; subject: 'answer' | 'field' | 'tag' | 'follower'; field: string; op: 'contains' | 'equals' | 'is_empty' | 'gt'; value: string })
  | (At & { type: 'tag'; tag: string })
  | (At & { type: 'deal'; stage_id: ID; title: string })
  | (At & { type: 'task'; title: string; in_hours: number })
  | (At & { type: 'wait'; hours: number })
  | (At & { type: 'handoff'; text: string })
  | (At & { type: 'booking_link'; text: string })
  | (At & { type: 'assign'; mode: 'round_robin' | 'user'; user_id: ID | null })
  | (At & { type: 'set_field'; field: string; value: string })
  | (At & { type: 'integration'; target: 'zapier' | 'make' | 'slack' | 'sheets' | 'webhook'; note: string });
export type Port = 'next' | 'yes' | 'no' | 'answered' | 'timeout';
export interface FlowEdge { id: ID; from: ID; port: Port; to: ID }
export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[] }
export interface Automation {
  id: ID; org_id: ID; name: string; enabled: boolean; trigger: Trigger; conditions: unknown[];
  actions: unknown[]; // legacy linear form, kept empty; flows live in `graph`
  graph: FlowGraph;
  run_count: number; last_run_at: ISO | null; created_at: ISO;
}
export interface AutomationRun { id: ID; automation_id: ID; event_type: string; event_ref: ID; status: 'succeeded' | 'failed'; created_at: ISO }

// Events, as the backend's provider layer normalises webhooks (CrmEvent in the plan).
export type CrmEvent =
  | { type: 'message.received'; thread_id: ID; message_id: ID; at: ISO }
  | { type: 'message.sent'; thread_id: ID; message_id: ID; source: 'crm' | 'native_app' | 'automation' | 'ai' | 'broadcast'; at: ISO }
  | { type: 'message.failed'; thread_id: ID; message_id: ID; at: ISO }
  | { type: 'message.read'; thread_id: ID; at: ISO }
  | { type: 'comment.received'; comment_id: ID; post_id: ID; at: ISO }
  | { type: 'story.mention'; thread_id: ID; message_id: ID; at: ISO }
  | { type: 'ad.click'; thread_id: ID; message_id: ID; ad_id: string; at: ISO }
  | { type: 'bio.dm'; thread_id: ID; message_id: ID; ref: string; at: ISO }
  | { type: 'stage.entered'; contact_id: ID; deal_id: ID; stage_id: ID; at: ISO }
  | { type: 'window.closing'; thread_id: ID; at: ISO }
  | { type: 'no_reply'; thread_id: ID; at: ISO }
  | { type: 'date.field'; contact_id: ID; at: ISO }
  | { type: 'quiz.completed'; contact_id: ID; quiz_id: ID; outcome_id: ID; response_id: ID; at: ISO };

export interface Db {
  orgs: { id: ID; name: string; plan: string }[]; users: User[]; ig_accounts: IgAccount[];
  contacts: Contact[]; threads: Thread[]; messages: Message[]; posts: Post[]; comments: Comment[];
  pipeline_stages: Stage[]; deals: Deal[]; tasks: Task[]; automations: Automation[];
  automation_runs: AutomationRun[]; webhook_events: CrmEvent[];
  flow_runs: FlowRun[]; saved_replies: SavedReply[]; custom_field_defs: CustomFieldDef[];
  ai_settings: AiSettings[]; pipeline_snapshots: PipelineSnapshot[];
  broadcasts: Broadcast[]; integrations: Integration[]; webhook_endpoints: WebhookEndpoint[]; webhook_deliveries: WebhookDelivery[];
  api_keys: ApiKey[]; shopify_orders: ShopifyOrder[]; meetings: Meeting[];
  bio_pages: BioPage[]; bio_daily: BioDaily[];
  stage_events: StageEvent[]; segments: Segment[]; assign_settings: AssignSettings[];
  crm_settings: CrmSettings[]; goals: Goal[]; ad_spend: AdSpend[]; activity: Activity[];
}

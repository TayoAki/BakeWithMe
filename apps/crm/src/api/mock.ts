import fixtures from '../data/fixtures.json';
import type { CrmApi, Simulator, ThreadRow, ContactRow, CommentRow, TimelineItem, NewAutomation, Report, ImportResult, AudiencePreview, BioStats, NewLeadRow, SegmentRow, DropOffRow, DuplicatePair, CopilotSuggestion, GoalRow, RoiReport, Attribution } from './crm';
type ISOString = string;
import type { Activity, AiRule, AiSettings, ApiKey, AssignSettings, Goal, Attachment, Audience, Automation, BioPage, Broadcast, Comment, Contact, CrmEvent, Db, Deal, FlowRun, ID, IntegrationProvider, Message, OutEvent, Port, Role, Thread } from './types';
import { evalCondition, nextOf, validate } from './flow';
import { privateReply, replyWindow } from './rules';
import { parseCsv, toCsv } from '../lib/csv';
import { GrowthMock } from './growthMock';
import { QuizMock, type CaptureInput } from './quizMock';
import type { CrmInsights } from './quiz';
import { StudioMock } from './studioMock';
import type { Utterance } from './studio';

const LATENCY = 120;
const wait = <T,>(v: T) => new Promise<T>(r => setTimeout(() => r(v), LATENCY));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
let seq = 1000;
const nid = (p: string) => `${p}_${++seq}`;
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9 ()-]{7,}$/;

const INBOUND_LINES = [
  'Are you open on Sunday?', 'Do you deliver to Brooklyn?', 'Do you have anything gluten free?',
  'Sending the deposit now', 'Could you do 2 dozen instead of 1?', 'Perfect, thank you!',
];
const NEW_PEOPLE = [
  ['nina.eats', 'Nina Alvarez', '#E07B00'], ['marco.b', 'Marco Bianchi', '#3B5BFD'], ['zoe.wren', 'Zoe Wren', '#9B36E5'],
  ['ike.okafor', 'Ike Okafor', '#0B8A5B'], ['lila.moon', 'Lila Moon', '#F5317F'],
] as const;

export class Forbidden extends Error {}

export class MockCrm implements CrmApi, Simulator {
  private db: Db = clone(fixtures) as unknown as Db;
  private offset = 0;
  private base = Date.parse(fixtures._meta.now);
  private started = Date.now();
  private listeners = new Set<() => void>();
  private meId: ID = 'u_1';
  failNext = false;
  private n = 0;
  readonly growth: GrowthMock = new GrowthMock({
    now: () => this.now(), emit: () => this.emit(), role: () => this.me().role,
    account: id => this.db.ig_accounts.find(a => a.id === id), accounts: () => this.db.ig_accounts,
    onFollowBack: handles => { for (const c of this.db.contacts) if (handles.includes(c.username)) c.follows_you = true; },
  });
  readonly studio: StudioMock = new StudioMock({
    now: () => this.now(), emit: () => this.emit(), role: () => this.me().role,
    accounts: () => this.db.ig_accounts, automations: () => this.db.automations,
    utterances: (): Utterance[] => [
      ...this.db.messages.filter(m => m.direction === 'in' && m.body).map(m => { const t = this.thread(m.thread_id); return { text: m.body, at: m.created_at, origin: 'instagram_dm' as const, contact: t ? this.contact(t.contact_id)?.username ?? '' : '' }; }),
      ...this.db.comments.map(c => ({ text: c.text, at: c.created_at, origin: 'instagram_comment' as const, contact: this.contact(c.contact_id)?.username ?? '' })),
    ],
  });
  readonly quizzes: QuizMock = new QuizMock({
    now: () => this.now(), emit: () => this.emit(), role: () => this.me().role,
    capture: i => this.quizCapture(i), dealState: id => this.quizDealState(id), insights: () => this.quizInsights(),
    contactLabel: id => { const c = this.db.contacts.find(x => x.id === id); return c ? { name: c.display_name, username: c.username } : null; },
    addBioLink: (label, url) => { this.require('owner', 'admin'); const p = this.page(); if (!p.blocks.some(b => b.type === 'link' && b.url === url)) p.blocks.unshift({ id: nid('bb'), type: 'link', label, url, enabled: true }); this.act(`Added "${label}" to the link in bio`, null); },
    addCommentFlow: (name, keyword, text) => {
      this.require('owner', 'admin');
      const id = nid('a');
      this.db.automations.unshift({ id, org_id: 'org_1', name, enabled: true, conditions: [], actions: [], run_count: 0, last_run_at: null, created_at: this.iso(),
        trigger: { type: 'comment.received', post_id: null, keywords: [keyword] },
        graph: { nodes: [{ id: 'n_t', type: 'trigger', x: 60, y: 60 }, { id: 'n_pr', type: 'private_reply', text, x: 60, y: 200 }, { id: 'n_tag', type: 'tag', tag: 'quiz-link-sent', x: 60, y: 340 }], edges: [{ id: 'e1', from: 'n_t', port: 'next', to: 'n_pr' }, { id: 'e2', from: 'n_pr', port: 'next', to: 'n_tag' }] } });
      this.act(`Created the flow "${name}"`, null);
      return id;
    },
  });
  constructor() { setInterval(() => this.tick(), 2000); }

  subscribe(cb: () => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private emit() { for (const l of this.listeners) l(); }
  now() { return this.base + (Date.now() - this.started) + this.offset; }
  private iso(addMs = 0) { return new Date(this.now() + addMs).toISOString(); }
  private log(e: CrmEvent) { this.db.webhook_events.unshift(e); }
  private me() { return this.db.users.find(u => u.id === this.meId)!; }
  private require(...roles: Role[]) { if (!roles.includes(this.me().role)) throw new Forbidden(`Your role (${this.me().role}) can't do this. Ask an owner or admin.`); }
  private visible(t: Thread) { return this.me().role !== 'agent' || !t.assignee_id || t.assignee_id === this.meId; }

  private contact(id: ID) { return this.db.contacts.find(c => c.id === id)!; }
  private thread(id: ID) { return this.db.threads.find(t => t.id === id)!; }
  private threadFor(contactId: ID) { return this.db.threads.find(t => t.contact_id === contactId); }
  private dealFor(contactId: ID) {
    const ds = this.db.deals.filter(d => d.contact_id === contactId).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return ds.find(d => !d.closed_at) ?? ds[0];
  }
  private lastMsg(threadId: ID) { const ms = this.db.messages.filter(m => m.thread_id === threadId); return ms[ms.length - 1]; }
  private touch(c: Contact) { c.last_activity_at = this.iso(); }
  private ai(): AiSettings { return this.db.ai_settings[0]; }

  async bootstrap() {
    const d = this.db;
    return wait(clone({ org: d.orgs[0], me: this.me(), users: d.users, stages: d.pipeline_stages, accounts: d.ig_accounts, posts: d.posts, fields: [...d.custom_field_defs].sort((a, b) => a.position - b.position) }));
  }

  // ---------- Inbox
  async listThreads(accountId?: ID): Promise<ThreadRow[]> {
    const rows = this.db.threads.filter(t => this.visible(t) && (!accountId || t.ig_account_id === accountId))
      .map(t => ({ thread: t, contact: this.contact(t.contact_id), last: this.lastMsg(t.id), deal: this.dealFor(t.contact_id), account: this.db.ig_accounts.find(a => a.id === t.ig_account_id) }));
    rows.sort((a, b) => (b.last?.created_at ?? '').localeCompare(a.last?.created_at ?? ''));
    return wait(clone(rows));
  }
  async getThread(id: ID) {
    const t = this.db.threads.find(x => x.id === id);
    if (!t || !this.visible(t)) return wait(null);
    const run = this.db.flow_runs.find(r => r.thread_id === id && r.status === 'waiting');
    return wait(clone({
      thread: t, contact: this.contact(t.contact_id),
      messages: this.db.messages.filter(m => m.thread_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
      deal: this.dealFor(t.contact_id),
      tasks: this.db.tasks.filter(k => k.contact_id === t.contact_id && !k.done_at),
      flow: run ? { ...run, automation: this.db.automations.find(a => a.id === run.automation_id)! } : undefined,
      account: this.db.ig_accounts.find(a => a.id === t.ig_account_id),
    }));
  }
  async sendMessage(threadId: ID, body: string, opts: { tag?: 'HUMAN_AGENT'; attachments?: Attachment[] } = {}) {
    const t = this.thread(threadId);
    const w = replyWindow(t, this.now());
    if (w.kind === 'closed') throw new Error('The reply window is closed. Wait for them to message you.');
    if (w.kind === 'human_agent' && opts.tag !== 'HUMAN_AGENT') throw new Error('Outside 24 hours you can only reply with the human agent tag.');
    const atts = opts.attachments ?? [];
    const m: Message = { id: nid('m'), thread_id: threadId, direction: 'out', source: 'crm', kind: atts.length && !body ? 'media' : 'text', body, attachments: atts,
      status: 'sending', tag: opts.tag ?? null, provider_message_id: null, created_at: this.iso(), sent_by: this.meId };
    this.db.messages.push(m);
    t.unread_count = 0;
    t.ai_paused = true; // a human replied, so the AI agent steps back in this thread
    this.act(`Replied to ${this.contact(t.contact_id).display_name}`, t.contact_id, 'user');
    const run = this.db.flow_runs.find(r => r.thread_id === threadId && r.status === 'waiting');
    if (run) { run.status = 'done'; run.updated_at = this.iso(); }
    this.emit();
    this.deliver(m);
    return wait(clone(m));
  }
  private deliver(m: Message) {
    const fail = this.failNext; this.failNext = false;
    setTimeout(() => {
      if (fail) { m.status = 'failed'; this.log({ type: 'message.failed', thread_id: m.thread_id, message_id: m.id, at: this.iso() }); }
      else { m.status = 'sent'; m.provider_message_id = nid('pm'); this.log({ type: 'message.sent', thread_id: m.thread_id, message_id: m.id, source: 'crm', at: this.iso() }); }
      this.emit();
    }, 700);
  }
  async retryMessage(id: ID) { const m = this.db.messages.find(x => x.id === id)!; m.status = 'sending'; this.emit(); this.deliver(m); return wait(undefined); }
  async markRead(threadId: ID) {
    const t = this.thread(threadId);
    if (t.unread_count) { t.unread_count = 0; this.log({ type: 'message.read', thread_id: threadId, at: this.iso() }); this.emit(); }
    return wait(undefined);
  }
  async setThreadStatus(threadId: ID, status: Thread['status']) { this.thread(threadId).status = status; this.emit(); return wait(undefined); }
  async assignThread(threadId: ID, userId: ID | null) {
    const t = this.thread(threadId); t.assignee_id = userId; this.contact(t.contact_id).owner_id = userId; this.emit(); return wait(undefined);
  }
  async setAiPaused(threadId: ID, paused: boolean) { this.thread(threadId).ai_paused = paused; this.emit(); return wait(undefined); }

  // Simulated AI. The real backend would call Claude with the thread, the contact and the
  // knowledge base; the UI contract (a list of draft replies) stays the same.
  private knowledgeMatch(text: string) {
    const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
    let best: { a: string; score: number } | null = null;
    for (const k of this.ai().knowledge) {
      const score = k.q.split(' ').filter(q => words.some(w => w.startsWith(q) || q.startsWith(w))).length;
      if (score && (!best || score > best.score)) best = { a: k.a, score };
    }
    return best?.a ?? null;
  }
  async suggestReplies(threadId: ID) {
    const ms = this.db.messages.filter(m => m.thread_id === threadId);
    const lastIn = [...ms].reverse().find(m => m.direction === 'in');
    const c = this.contact(this.thread(threadId).contact_id);
    const first = c.display_name.split(' ')[0];
    const out: string[] = [];
    const text = lastIn?.body ?? '';
    const k = this.knowledgeMatch(text);
    if (k) out.push(k);
    if (lastIn?.kind === 'media') out.push(`Love this, ${first}! We can definitely do something like it. What date and how many guests?`);
    if (lastIn?.kind === 'story_mention') out.push(`Thank you so much for the shout-out, ${first}! It made our day.`);
    if (/cost|price|how much/i.test(text)) out.push('For a three-tier cake for 120 guests it would be around $1,200. Want me to send a full quote?');
    if (/\?/.test(text) && !k) out.push(`Great question, ${first}. Let me check with the team and get back to you today.`);
    out.push(`Thanks ${first}! Would you like to book a tasting this Saturday?`);
    return new Promise<string[]>(r => setTimeout(() => r([...new Set(out)].slice(0, 3)), 600));
  }

  // ---------- Contacts
  async listContacts(): Promise<ContactRow[]> {
    const rows = this.db.contacts.map(c => ({ contact: c, deal: this.dealFor(c.id), thread: this.threadFor(c.id) }));
    rows.sort((a, b) => b.contact.last_activity_at.localeCompare(a.contact.last_activity_at));
    return wait(clone(rows));
  }
  async getContact(id: ID) {
    const c = this.db.contacts.find(x => x.id === id);
    if (!c) return wait(null);
    const thread = this.threadFor(id);
    const tids = new Set(this.db.threads.filter(t => t.contact_id === id).map(t => t.id)); // a linked lead can bring a second conversation
    const msgs = this.db.messages.filter(m => tids.has(m.thread_id));
    const comments = this.commentRows().filter(r => r.contact.id === id);
    const deals = this.db.deals.filter(d => d.contact_id === id);
    const tasks = this.db.tasks.filter(t => t.contact_id === id);
    const stage = (sid: ID) => this.db.pipeline_stages.find(s => s.id === sid)?.name;
    const timeline: TimelineItem[] = [
      ...msgs.map(m => ({ kind: 'message' as const, at: m.created_at, message: m })),
      ...comments.map(r => ({ kind: 'comment' as const, at: r.comment.created_at, comment: r.comment, post: r.post })),
      ...deals.map(d => ({ kind: 'deal' as const, at: d.created_at, deal: d, text: `Deal created in ${stage(d.stage_id)}` })),
      ...tasks.map(t => ({ kind: 'task' as const, at: t.done_at ?? t.due_at, task: t })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return wait(clone({
      contact: c, thread, deal: this.dealFor(id), deals, tasks, comments, timeline,
      stats: { dms: msgs.filter(m => m.kind === 'text' || m.kind === 'media').length, comments: comments.length, storyReplies: msgs.filter(m => m.kind === 'story_reply').length },
    }));
  }
  async updateContact(id: ID, patch: Partial<Pick<Contact, 'tags' | 'owner_id' | 'custom_fields'>>) {
    Object.assign(this.contact(id), patch); this.emit(); return wait(undefined);
  }
  async setStage(contactId: ID, stageId: ID) {
    const d = this.dealFor(contactId);
    if (d) await this.moveDeal(d.id, stageId);
    else await this.createDeal({ contact_id: contactId, title: 'New deal', value_cents: 0, stage_id: stageId });
  }
  async exportContactsCsv() {
    this.require('owner', 'admin');
    const fields = [...this.db.custom_field_defs].sort((a, b) => a.position - b.position);
    const stage = (id: ID | null) => this.db.pipeline_stages.find(s => s.id === id)?.name ?? '';
    const user = (id: ID | null) => this.db.users.find(u => u.id === id)?.name ?? '';
    const rows = [['username', 'display_name', 'stage', 'deal_value', 'tags', 'owner', 'source', ...fields.map(f => f.key), 'notes', 'last_activity_at']];
    for (const c of this.db.contacts) {
      const d = this.dealFor(c.id);
      rows.push([c.username, c.display_name, stage(c.stage_id), d ? String(d.value_cents / 100) : '', c.tags.join(';'), user(c.owner_id), c.source,
        ...fields.map(f => c.custom_fields[f.key] ?? ''), c.custom_fields.notes ?? '', c.last_activity_at]);
    }
    return wait(toCsv(rows));
  }
  async importContactsCsv(csv: string): Promise<ImportResult> {
    this.require('owner', 'admin');
    const rows = parseCsv(csv.trim());
    const res: ImportResult = { created: 0, updated: 0, skipped: [] };
    if (!rows.length) return wait(res);
    const head = rows[0].map(h => h.trim().toLowerCase());
    const col = (r: string[], k: string) => { const i = head.indexOf(k); return i >= 0 ? (r[i] ?? '').trim() : undefined; };
    if (!head.includes('username')) { res.skipped.push({ line: 1, reason: 'No "username" column' }); return wait(res); }
    const fieldKeys = this.db.custom_field_defs.map(f => f.key).concat('notes');
    rows.slice(1).forEach((r, i) => {
      const line = i + 2;
      const username = col(r, 'username')?.replace(/^@/, '').toLowerCase();
      if (!username || !/^[a-z0-9._]{1,30}$/.test(username)) { res.skipped.push({ line, reason: `Bad username "${col(r, 'username') ?? ''}"` }); return; }
      const email = col(r, 'email');
      if (email && !EMAIL.test(email)) { res.skipped.push({ line, reason: `Bad email "${email}"` }); return; }
      let c = this.db.contacts.find(x => x.username === username);
      const cf: Record<string, string> = {};
      for (const k of fieldKeys) { const v = col(r, k); if (v) cf[k] = v; }
      const tags = (col(r, 'tags') ?? '').split(';').map(s => s.trim()).filter(Boolean);
      const stageName = col(r, 'stage');
      const stage = this.db.pipeline_stages.find(s => s.name.toLowerCase() === stageName?.toLowerCase());
      if (c) {
        c.custom_fields = { ...c.custom_fields, ...cf };
        c.tags = [...new Set([...c.tags, ...tags])];
        if (col(r, 'display_name')) c.display_name = col(r, 'display_name')!;
        res.updated++;
      } else {
        c = this.newContact(username, col(r, 'display_name') || username, '#6B6B6B', 'dm');
        c.ig_scoped_id = ''; // not known until they message us
        c.custom_fields = { email: '', phone: '', notes: '', ...cf };
        c.tags = [...tags, 'imported'];
        res.created++;
      }
      if (stage && c.stage_id !== stage.id) this.setStageSync(c.id, stage.id);
    });
    this.emit();
    return wait(res);
  }
  private setStageSync(contactId: ID, stageId: ID) {
    const d = this.dealFor(contactId);
    if (d) this.moveDealSync(d, stageId);
    else this.newDealSync(contactId, stageId, 'Imported deal');
  }

  // ---------- Pipeline
  async listDeals() { return wait(clone(this.db.deals.map(d => ({ ...d, contact: this.contact(d.contact_id) })))); }
  async createDeal(d: { contact_id: ID; title: string; value_cents: number; stage_id: ID }) {
    const deal: Deal = { id: nid('d'), org_id: 'org_1', currency: 'USD', owner_id: this.contact(d.contact_id).owner_id, created_at: this.iso(), updated_at: this.iso(), closed_at: null, ...d };
    this.db.deals.push(deal);
    this.contact(d.contact_id).stage_id = d.stage_id;
    this.contact(d.contact_id).triage = 'accepted';
    this.stageEntered(deal, null);
    this.emit(); return wait(clone(deal));
  }
  async moveDeal(id: ID, stageId: ID) {
    const d = this.db.deals.find(x => x.id === id)!;
    this.moveDealSync(d, stageId);
    this.emit(); return wait(undefined);
  }
  async updateDeal(id: ID, patch: Partial<Pick<Deal, 'title' | 'value_cents'>>) { Object.assign(this.db.deals.find(x => x.id === id)!, patch); this.emit(); return wait(undefined); }

  private newDealSync(contactId: ID, stageId: ID, title: string) {
    const c = this.contact(contactId);
    const deal: Deal = { id: nid('d'), org_id: 'org_1', contact_id: contactId, stage_id: stageId, title, value_cents: 0, currency: 'USD', owner_id: c.owner_id, created_at: this.iso(), updated_at: this.iso(), closed_at: null };
    this.db.deals.push(deal);
    c.stage_id = stageId; c.triage = 'accepted';
    this.stageEntered(deal, null);
    return deal;
  }
  private moveDealSync(d: Deal, stageId: ID) {
    if (d.stage_id === stageId) return;
    const from = d.stage_id;
    const kind = this.db.pipeline_stages.find(s => s.id === stageId)!.kind;
    d.stage_id = stageId; d.updated_at = this.iso(); d.closed_at = kind === 'open' ? null : this.iso();
    this.contact(d.contact_id).stage_id = stageId;
    this.out('deal.stage_changed', `${this.contact(d.contact_id).display_name} to ${this.stageName(stageId)}`);
    this.act(`Moved ${this.contact(d.contact_id).display_name} to ${this.stageName(stageId)}`, d.contact_id);
    this.stageEntered(d, from);
  }
  /** Records the move for the drop-off report and fires "enters stage" automations. */
  private stageEntered(d: Deal, from: ID | null) {
    this.db.stage_events.push({ id: nid('se'), deal_id: d.id, from_stage: from, to_stage: d.stage_id, at: this.iso() });
    // Meta Conversions API: tell Meta when an ad lead qualifies or buys.
    const capi = this.integration('meta_capi'); const adT = this.db.threads.find(t => t.contact_id === d.contact_id && t.ad_ref);
    if (capi && adT && (d.stage_id === 'st_qual' || d.stage_id === 'st_won')) this.delivery('Meta Conversions API', 'deal.stage_changed', `${d.stage_id === 'st_won' ? 'Purchase' : 'Lead'} for @${this.contact(d.contact_id).username} from ${adT.ad_ref}`);
    this.runAutomations({ type: 'stage.entered', contact_id: d.contact_id, deal_id: d.id, stage_id: d.stage_id, at: this.iso() });
  }

  // ---------- Comments
  private commentRows(postId?: ID): CommentRow[] {
    return this.db.comments.filter(c => !postId || c.post_id === postId)
      .map(c => ({ comment: c, contact: this.contact(c.contact_id), post: this.db.posts.find(p => p.id === c.post_id)!, deal: this.dealFor(c.contact_id), thread: this.threadFor(c.contact_id) }))
      .sort((a, b) => b.comment.created_at.localeCompare(a.comment.created_at));
  }
  async listComments(postId?: ID) { return wait(clone(this.commentRows(postId))); }
  async replyPublicly(commentId: ID, text: string) { this.db.comments.find(c => c.id === commentId)!.public_reply = text; this.emit(); return wait(undefined); }
  private privateReplySync(commentId: ID, text: string, source: Message['source']) {
    const c = this.db.comments.find(x => x.id === commentId)!;
    const ok = privateReply(c, this.now());
    if (!ok.ok) throw new Error(ok.reason === 'sent' ? 'You already sent the one private reply this comment allows.' : 'Private replies are only allowed within 7 days of the comment.');
    c.private_reply_sent_at = this.iso();
    let t = this.threadFor(c.contact_id);
    if (!t) {
      t = { id: nid('th'), org_id: 'org_1', ig_account_id: this.contact(c.contact_id).ig_account_id, contact_id: c.contact_id, provider: 'outstand', provider_thread_id: nid('pt'),
        last_inbound_at: c.created_at, unread_count: 0, status: 'open', assignee_id: this.contact(c.contact_id).owner_id, opened_via: 'comment', ad_ref: null, ai_paused: false };
      this.db.threads.push(t);
    }
    this.pushOut(t.id, text, source);
    this.touch(this.contact(c.contact_id));
    return t;
  }
  async replyPrivately(commentId: ID, text: string) {
    const t = this.privateReplySync(commentId, text, 'crm');
    this.emit(); return wait(t.id);
  }
  async addCommentAsLead(commentId: ID) {
    const c = this.db.comments.find(x => x.id === commentId)!;
    if (!this.dealFor(c.contact_id)) {
      const post = this.db.posts.find(p => p.id === c.post_id)!;
      await this.createDeal({ contact_id: c.contact_id, title: `Lead from "${post.caption.slice(0, 24)}…"`, value_cents: 0, stage_id: 'st_new' });
    }
    const ct = this.contact(c.contact_id);
    if (!ct.tags.includes('from-comment')) ct.tags = [...ct.tags, 'from-comment'];
    this.emit(); return wait(undefined);
  }

  // ---------- Tasks
  async listTasks() { return wait(clone(this.db.tasks.map(t => ({ ...t, contact: t.contact_id ? this.contact(t.contact_id) : undefined })))); }
  async createTask(t: { title: string; due_at: string; contact_id: ID | null; thread_id: ID | null }) {
    this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', done_at: null, owner_id: this.meId, source: 'manual', ...t }); this.emit(); return wait(undefined);
  }
  async toggleTask(id: ID) { const t = this.db.tasks.find(x => x.id === id)!; t.done_at = t.done_at ? null : this.iso(); this.emit(); return wait(undefined); }

  // ---------- Automations (flow engine over graphs)
  async listAutomations() { return wait(clone(this.db.automations)); }
  async getAutomation(id: ID) { return wait(clone(this.db.automations.find(a => a.id === id) ?? null)); }
  async listRuns() { return wait(clone(this.db.automation_runs)); }
  async listFlowRuns() { return wait(clone(this.db.flow_runs)); }
  async toggleAutomation(id: ID) { this.require('owner', 'admin'); const a = this.db.automations.find(x => x.id === id)!; a.enabled = !a.enabled; this.emit(); return wait(undefined); }
  async createAutomation(a: NewAutomation) {
    this.require('owner', 'admin');
    this.checkFlow(a);
    const id = nid('a');
    this.db.automations.unshift({ id, org_id: 'org_1', enabled: true, conditions: [], actions: [], run_count: 0, last_run_at: null, created_at: this.iso(), ...clone(a) });
    this.emit(); return wait(id);
  }
  async updateAutomation(id: ID, a: NewAutomation) {
    this.require('owner', 'admin');
    this.checkFlow(a);
    Object.assign(this.db.automations.find(x => x.id === id)!, clone(a));
    this.emit(); return wait(undefined);
  }
  async deleteAutomation(id: ID) {
    this.require('owner', 'admin');
    this.db.automations = this.db.automations.filter(a => a.id !== id);
    for (const r of this.db.flow_runs) if (r.automation_id === id && r.status === 'waiting') r.status = 'done';
    this.emit(); return wait(undefined);
  }
  private checkFlow(a: NewAutomation) {
    if (!a.name.trim()) throw new Error('Give the flow a name.');
    const errs = validate(a.graph, a.trigger, this.db.integrations).filter(i => i.level === 'error');
    if (errs.length) throw new Error(errs[0].text);
  }
  private matches(keywords: string[], text: string) { return !keywords.length || keywords.some(k => text.toLowerCase().includes(k.toLowerCase())); }
  /** Runs automations for an event. Returns true if one of them handled the conversation. */
  private runAutomations(event: CrmEvent, only?: ID): boolean {
    let handled = false;
    for (const a of this.db.automations) {
      if (!a.enabled || a.trigger.type !== event.type || (only && a.id !== only)) continue;
      const tr = a.trigger;
      let contactId: ID; let threadId: ID | null = null; let comment: Comment | undefined;
      if (event.type === 'comment.received' && tr.type === 'comment.received') {
        comment = this.db.comments.find(x => x.id === event.comment_id)!;
        if (tr.post_id && tr.post_id !== comment.post_id) continue;
        if (!this.matches(tr.keywords, comment.text)) continue;
        contactId = comment.contact_id; threadId = this.threadFor(contactId)?.id ?? null;
        comment.handled_by_rule = a.id;
      } else if (event.type === 'stage.entered' && tr.type === 'stage.entered') {
        if (tr.stage_id && tr.stage_id !== event.stage_id) continue;
        contactId = event.contact_id; threadId = this.threadFor(contactId)?.id ?? null;
      } else if (event.type === 'date.field' && tr.type === 'date.field') {
        contactId = event.contact_id; threadId = this.threadFor(contactId)?.id ?? null;
      } else if (event.type === 'quiz.completed' && tr.type === 'quiz.completed') {
        if ((tr.quiz_id && tr.quiz_id !== event.quiz_id) || (tr.outcome_id && tr.outcome_id !== event.outcome_id)) continue;
        contactId = event.contact_id; threadId = this.threadFor(contactId)?.id ?? null;
      } else if ((event.type === 'window.closing' || event.type === 'no_reply') && !('message_id' in event)) {
        threadId = event.thread_id; contactId = this.thread(threadId).contact_id;
      } else if ('message_id' in event) {
        const m = this.db.messages.find(x => x.id === event.message_id)!;
        if (tr.type === 'message.received' && tr.kind && tr.kind !== m.kind) continue;
        if (tr.type === 'ad.click' && tr.ad_id && event.type === 'ad.click' && tr.ad_id !== event.ad_id) continue;
        if (tr.type === 'bio.dm' && tr.ref && event.type === 'bio.dm' && tr.ref !== event.ref) continue;
        if (!this.matches(tr.keywords, m.body)) continue;
        threadId = m.thread_id; contactId = this.thread(threadId).contact_id;
      } else continue;
      if (threadId && this.db.flow_runs.some(r => r.thread_id === threadId && r.status === 'waiting')) continue;
      const start = a.graph.nodes.find(n => n.type === 'trigger');
      if (!start) continue;
      const run: FlowRun = { id: nid('fr'), automation_id: a.id, thread_id: threadId ?? '', contact_id: contactId, node_id: start.id, waiting_for: null, wake_at: null, path: [start.id], status: 'waiting', last_answer: null, created_at: this.iso(), updated_at: this.iso() };
      this.db.flow_runs.unshift(run);
      this.advance(run, a, start.id, 'next', comment);
      a.run_count++; a.last_run_at = this.iso();
      this.db.automation_runs.unshift({ id: nid('r'), automation_id: a.id, event_type: event.type, event_ref: 'comment_id' in event ? event.comment_id : 'thread_id' in event ? event.thread_id : 'deal_id' in event ? event.deal_id : event.contact_id, status: run.status === 'failed' ? 'failed' : 'succeeded', created_at: this.iso() });
      handled = true;
    }
    return handled;
  }
  private pushOut(threadId: ID, text: string, source: Message['source'], broadcastId: ID | null = null) {
    const m: Message = { id: nid('m'), thread_id: threadId, direction: 'out', source, broadcast_id: broadcastId, kind: 'text', body: text, attachments: [], status: 'sent', tag: null, provider_message_id: nid('pm'), created_at: this.iso(++this.n), sent_by: null };
    this.db.messages.push(m);
    this.log({ type: 'message.sent', thread_id: threadId, message_id: m.id, source: source === 'contact' ? 'crm' : source, at: this.iso() });
    return m;
  }
  /** Walks the graph from `fromId` along `port`, doing each step, until it must wait or the flow ends. */
  private advance(run: FlowRun, a: Automation, fromId: ID, port: Port, comment?: Comment) { this.as('automation', () => this.advanceInner(run, a, fromId, port, comment)); }
  private advanceInner(run: FlowRun, a: Automation, fromId: ID, port: Port, comment?: Comment) {
    const ct = this.contact(run.contact_id);
    const g = a.graph;
    let from = fromId; let p: Port = port;
    for (let guard = 0; guard < 100; guard++) {
      const n = nextOf(g, from, p);
      if (!n) break;
      run.path.push(n.id); run.node_id = n.id; run.updated_at = this.iso();
      const t = run.thread_id ? this.thread(run.thread_id) : undefined;
      const canSend = !!t && replyWindow(t, this.now()).kind === 'open';
      p = 'next';
      if (n.type === 'private_reply') {
        if (comment) { try { run.thread_id = this.privateReplySync(comment.id, n.text, 'automation').id; } catch { run.status = 'failed'; return; } }
      } else if (n.type === 'message') {
        if (canSend) this.pushOut(t!.id, n.text, 'automation');
      } else if (n.type === 'booking_link') {
        const cal = this.integration('calendly');
        if (canSend && cal) this.pushOut(t!.id, `${n.text}: https://${cal.account_label}`, 'automation');
      } else if (n.type === 'ask') {
        if (!canSend) { p = 'timeout'; from = n.id; continue; }
        this.pushOut(t!.id, n.question, 'automation');
        run.status = 'waiting'; run.waiting_for = 'answer'; run.wake_at = n.timeout_h ? this.iso(n.timeout_h * 3600_000) : null;
        return;
      } else if (n.type === 'wait') {
        run.status = 'waiting'; run.waiting_for = 'time'; run.wake_at = this.iso(n.hours * 3600_000);
        return;
      } else if (n.type === 'condition') {
        p = evalCondition(n, { answer: run.last_answer, fields: ct.custom_fields, tags: ct.tags, follows: !!ct.follows_you }) ? 'yes' : 'no';
      } else if (n.type === 'assign') {
        const u = n.mode === 'user' ? this.db.users.find(x => x.id === n.user_id) : this.nextAssignee();
        if (u) { ct.owner_id = u.id; if (t) t.assignee_id = u.id; this.act(`Flow "${a.name}" assigned ${ct.display_name} to ${u.name}`, ct.id); }
      } else if (n.type === 'set_field') {
        ct.custom_fields = { ...ct.custom_fields, [n.field]: n.value }; this.act(`Flow "${a.name}" set ${n.field.replace('_', ' ')} to ${n.value}`, ct.id);
      } else if (n.type === 'tag') {
        if (!ct.tags.includes(n.tag)) { ct.tags = [...ct.tags, n.tag]; this.act(`Flow "${a.name}" tagged ${ct.display_name} "${n.tag}"`, ct.id); }
      } else if (n.type === 'deal') {
        const d = this.dealFor(ct.id);
        if (!d || d.closed_at) this.newDealSync(ct.id, n.stage_id, n.title);
        else { d.title = n.title; this.moveDealSync(d, n.stage_id); }
      } else if (n.type === 'task' || n.type === 'handoff') {
        this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: ct.id, thread_id: run.thread_id || null, title: n.type === 'task' ? n.title : n.text, due_at: this.iso((n.type === 'task' ? n.in_hours : 1) * 3600_000), done_at: null, owner_id: ct.owner_id, source: 'automation' });
        if (n.type === 'handoff' && t) t.ai_paused = true;
        this.act(n.type === 'task' ? `Flow "${a.name}" created a follow-up: ${n.title}` : `Flow "${a.name}" handed ${ct.display_name} to the team`, ct.id);
      } else if (n.type === 'integration') {
        this.toApp(n.target, n.note, ct);
      }
      from = n.id;
    }
    run.status = 'done'; run.waiting_for = null; run.wake_at = null; run.updated_at = this.iso();
    this.out('flow.completed', `${a.name}: ${ct.display_name}`);
  }
  /** Wakes flows whose wait ended or whose question timed out, and sends scheduled broadcasts. */
  tick() {
    this.studio.tick();
    let changed = this.quizzes.tick();
    for (const run of this.db.flow_runs) {
      if (run.status !== 'waiting' || !run.wake_at || Date.parse(run.wake_at) > this.now() || !run.node_id) continue;
      const a = this.db.automations.find(x => x.id === run.automation_id);
      if (!a) { run.status = 'done'; continue; }
      const port: Port = run.waiting_for === 'answer' ? 'timeout' : 'next';
      run.waiting_for = null; run.wake_at = null;
      this.advance(run, a, run.node_id, port);
      changed = true;
    }
    // Time triggers: "reply window closing" (they wrote last) and "no reply in X hours" (we wrote last).
    for (const a of this.db.automations) {
      const tr = a.trigger;
      if (!a.enabled || (tr.type !== 'window.closing' && tr.type !== 'no_reply')) continue;
      for (const t of this.db.threads) {
        if (t.status !== 'open') continue;
        const w = replyWindow(t, this.now());
        if (w.kind !== 'open') continue;
        const last = this.lastMsg(t.id);
        if (!last) continue;
        let due = false;
        if (tr.type === 'window.closing') due = last.direction === 'in' && w.hoursLeft <= tr.hours_left;
        else due = last.direction === 'out' && last.source !== 'native_app' && (this.now() - Date.parse(last.created_at)) / 3600_000 >= tr.hours;
        const key = `${a.id}:${t.id}:${t.last_inbound_at}`;
        if (!due || this.fired.has(key)) continue;
        this.fired.add(key);
        this.runAutomations({ type: tr.type, thread_id: t.id, at: this.iso() } as CrmEvent, a.id);
        changed = true;
      }
    }
    for (const a of this.db.automations) {
      const tr = a.trigger;
      if (!a.enabled || tr.type !== 'date.field') continue;
      for (const c of this.db.contacts) {
        const v = c.custom_fields[tr.field]; if (!v || isNaN(Date.parse(v))) continue;
        const at = Date.parse(v) + tr.offset_h * 3600_000;
        // Fire once when that moment passes, and never for an event that is already over.
        if (this.now() < at || this.now() > Math.max(at, Date.parse(v)) + 86400_000) continue;
        const key = `${a.id}:${c.id}:${v}`;
        if (this.fired.has(key)) continue;
        this.fired.add(key);
        this.runAutomations({ type: 'date.field', contact_id: c.id, at: this.iso() }, a.id);
        changed = true;
      }
    }
    for (const b of this.db.broadcasts) if (b.status === 'scheduled' && b.scheduled_at && Date.parse(b.scheduled_at) <= this.now()) { this.startBroadcast(b); changed = true; }
    if (changed) this.emit();
  }
  /** An inbound message goes to a waiting flow first, then the AI agent. */
  private onInbound(m: Message) {
    const run = this.db.flow_runs.find(r => r.thread_id === m.thread_id && r.status === 'waiting' && r.waiting_for === 'answer');
    if (run) {
      const a = this.db.automations.find(x => x.id === run.automation_id)!;
      const s = a.graph.nodes.find(n => n.id === run.node_id);
      if (s?.type === 'ask') {
        const ans = m.body.trim();
        const bad = (s.validate === 'email' && !EMAIL.test(ans)) || (s.validate === 'phone' && !PHONE.test(ans));
        if (bad) { this.pushOut(m.thread_id, s.retry_text || 'Sorry, could you check that?', 'automation'); return; }
        const ct = this.contact(run.contact_id);
        const value = s.save_to === 'event_type' ? (/^y(es)?\b/i.test(ans) ? 'Wedding' : ans) : ans;
        ct.custom_fields = { ...ct.custom_fields, [s.save_to]: value };
        run.last_answer = ans; run.waiting_for = null; run.wake_at = null;
        this.advance(run, a, s.id, 'answered');
        return;
      }
    }
    this.aiAgent(m);
  }
  private aiAgent(m: Message) { this.as('ai', () => this.aiAgentInner(m)); }
  /** What the AI noticed in a message. The real agent asks Claude; the mock uses patterns. */
  private aiSees(text: string): Partial<Record<AiRule['when'], string>> {
    const out: Partial<Record<AiRule['when'], string>> = {};
    const email = text.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/); if (email) out.gives_email = email[0];
    const phone = text.match(/\+?\d[\d ()-]{7,}\d/); if (phone) out.gives_phone = phone[0];
    if (/wedding|bride|groom/i.test(text)) out.mentions_wedding = 'wedding';
    if (/price|cost|how much|quote/i.test(text)) out.asks_price = 'price';
    if (/\bbook|tasting|appointment|slot/i.test(text)) out.wants_booking = 'booking';
    if (/disappointed|terrible|angry|refund|wrong order|was late/i.test(text)) out.is_upset = 'upset';
    return out;
  }
  private aiAgentInner(m: Message) {
    const ai = this.ai(); const t = this.thread(m.thread_id);
    if (!ai.agent_enabled || t.ai_paused || m.kind !== 'text' || replyWindow(t, this.now()).kind !== 'open') return;
    const ct = this.contact(t.contact_id);
    // When > Do rules: the agent updates the CRM as well as replying.
    const seen = this.aiSees(m.body);
    let handoffRule = false;
    for (const r of ai.rules.filter(x => x.enabled && seen[x.when] !== undefined)) {
      if (r.do === 'set_field' && r.value) { ct.custom_fields = { ...ct.custom_fields, [r.value]: seen[r.when]! }; this.act(`AI agent saved ${r.value.replace('_', ' ')} for ${ct.display_name}: ${seen[r.when]}`, ct.id); }
      if (r.do === 'tag' && r.value && !ct.tags.includes(r.value)) { ct.tags = [...ct.tags, r.value]; this.act(`AI agent tagged ${ct.display_name} "${r.value}"`, ct.id); }
      if (r.do === 'move_stage' && r.value) { const d = this.dealFor(ct.id); if (!d || d.closed_at) this.newDealSync(ct.id, r.value, 'AI-qualified lead'); else if (d.stage_id !== r.value && this.stagePos(r.value) > this.stagePos(d.stage_id)) this.moveDealSync(d, r.value); }
      if (r.do === 'book') { const cal = this.integration('calendly'); if (cal) { this.pushOut(t.id, `You can pick a tasting time here: https://${cal.account_label}`, 'ai'); this.act(`AI agent sent ${ct.display_name} the booking link`, ct.id); } }
      if (r.do === 'handoff') handoffRule = true;
    }
    const handoff = handoffRule || ai.handoff_keywords.some(k => m.body.toLowerCase().includes(k));
    const answer = handoff ? null : this.knowledgeMatch(m.body);
    if (answer) { this.pushOut(t.id, answer, 'ai'); return; }
    if (!handoff && seen.wants_booking && this.integration('calendly') && ai.rules.some(r => r.enabled && r.do === 'book')) return;
    this.pushOut(t.id, `Thanks ${ct.display_name.split(' ')[0]}! I'll get someone from the team to help you with that.`, 'ai');
    t.ai_paused = true;
    const summary = [seen.is_upset ? 'They sound upset.' : '', seen.asks_price ? 'Asked about price.' : '', seen.mentions_wedding ? 'Wedding.' : ''].filter(Boolean).join(' ');
    this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: ct.id, thread_id: t.id, title: `AI handed off: "${m.body.slice(0, 40)}"${summary ? ` (${summary})` : ''}`, due_at: this.iso(3600_000), done_at: null, owner_id: t.assignee_id, source: 'automation' });
    this.act(`AI agent handed ${ct.display_name} to the team${summary ? `: ${summary}` : ''}`, ct.id);
  }
  private stagePos(id: ID | null) { return this.db.pipeline_stages.find(s => s.id === id)?.position ?? 0; }

  // ---------- AI settings
  async getAiSettings() { return wait(clone(this.ai())); }
  async updateAiSettings(patch: Partial<Omit<AiSettings, 'org_id'>>) { this.require('owner', 'admin'); Object.assign(this.ai(), clone(patch)); this.act('Changed AI agent settings', null); this.emit(); return wait(undefined); }

  // ---------- Saved replies and fields
  async listSavedReplies() { return wait(clone(this.db.saved_replies)); }
  async saveReply(r: { id?: ID; shortcut: string; title: string; body: string }) {
    const shortcut = r.shortcut.replace(/^\//, '').toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!shortcut || !r.body.trim()) throw new Error('A saved reply needs a shortcut and text.');
    if (this.db.saved_replies.some(x => x.shortcut === shortcut && x.id !== r.id)) throw new Error(`/${shortcut} is already used.`);
    const ex = r.id && this.db.saved_replies.find(x => x.id === r.id);
    if (ex) Object.assign(ex, { shortcut, title: r.title, body: r.body });
    else this.db.saved_replies.push({ id: nid('sr'), org_id: 'org_1', shortcut, title: r.title || shortcut, body: r.body });
    this.emit(); return wait(undefined);
  }
  async deleteReply(id: ID) { this.db.saved_replies = this.db.saved_replies.filter(x => x.id !== id); this.emit(); return wait(undefined); }
  async createField(f: { label: string; type: 'text' | 'email' | 'phone' | 'number' | 'date' | 'select'; options: string[] }) {
    this.require('owner', 'admin');
    const key = f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!key) throw new Error('Give the field a name.');
    if (this.db.custom_field_defs.some(x => x.key === key) || key === 'notes') throw new Error('A field with that name exists.');
    this.db.custom_field_defs.push({ id: nid('cf'), org_id: 'org_1', key, label: f.label, type: f.type, options: f.options, position: this.db.custom_field_defs.length + 1 });
    this.emit(); return wait(undefined);
  }
  async deleteField(id: ID) { this.require('owner', 'admin'); this.db.custom_field_defs = this.db.custom_field_defs.filter(x => x.id !== id); this.emit(); return wait(undefined); }

  // ---------- Accounts and team
  async connectAccount(username: string, replaceId?: ID) {
    this.require('owner', 'admin');
    const ex = replaceId ? this.db.ig_accounts.find(a => a.id === replaceId) : this.db.ig_accounts.find(a => a.username === username);
    if (ex) Object.assign(ex, { username, status: 'connected', connected_at: this.iso() });
    else this.db.ig_accounts.push({ id: nid('acc'), org_id: 'org_1', provider: 'outstand', provider_account_id: nid('1784'), username, display_name: username, followers: 0, status: 'connected', connected_at: this.iso() });
    this.emit(); return wait(undefined);
  }
  async disconnectAccount(id: ID) { this.require('owner', 'admin'); this.db.ig_accounts.find(a => a.id === id)!.status = 'disconnected'; this.emit(); return wait(undefined); }
  async inviteUser(email: string, role: Role) {
    this.require('owner', 'admin');
    if (!EMAIL.test(email)) throw new Error('Enter a valid email.');
    if (role === 'owner') throw new Error('There can only be one owner.');
    if (this.db.users.some(u => u.email === email)) throw new Error('That person is already on the team.');
    this.db.users.push({ id: nid('u'), org_id: 'org_1', name: email.split('@')[0], email, role, status: 'invited' });
    this.emit(); return wait(undefined);
  }
  async setRole(userId: ID, role: Role) {
    this.require('owner', 'admin');
    const u = this.db.users.find(x => x.id === userId)!;
    if (u.role === 'owner' || role === 'owner') throw new Error('Ownership can only be transferred by the owner, from billing.');
    u.role = role; this.emit(); return wait(undefined);
  }
  async removeUser(userId: ID) {
    this.require('owner', 'admin');
    const u = this.db.users.find(x => x.id === userId)!;
    if (u.role === 'owner') throw new Error("The owner can't be removed.");
    this.db.users = this.db.users.filter(x => x.id !== userId);
    for (const t of this.db.threads) if (t.assignee_id === userId) t.assignee_id = null;
    this.emit(); return wait(undefined);
  }

  // ---------- Broadcasts
  // Meta only allows promotional DMs inside the 24h window, and the human agent tag can't be used
  // for marketing, so a broadcast only reaches people who wrote to us in the last 24 hours.
  private audienceRows(aud: Audience) {
    const rows = this.db.contacts.filter(c =>
      (!aud.account_id || c.ig_account_id === aud.account_id) &&
      (!aud.tags.length || aud.tags.some(t => c.tags.includes(t))) &&
      (!aud.stage_ids.length || (c.stage_id !== null && aud.stage_ids.includes(c.stage_id))) &&
      (!aud.sources.length || aud.sources.includes(c.source)));
    return rows.map(c => {
      const t = this.threadFor(c.id);
      const reason: 'ok' | 'window' | 'unsubscribed' | 'no_thread' = c.unsubscribed_at ? 'unsubscribed' : !t ? 'no_thread' : replyWindow(t, this.now()).kind !== 'open' ? 'window' : 'ok';
      return { contact: c, thread: t, reason };
    });
  }
  async previewAudience(aud: Audience): Promise<AudiencePreview> {
    const rows = this.audienceRows(aud);
    return wait(clone({
      matched: rows.length, eligible: rows.filter(r => r.reason === 'ok').length,
      skipped_window: rows.filter(r => r.reason === 'window' || r.reason === 'no_thread').length,
      skipped_unsubscribed: rows.filter(r => r.reason === 'unsubscribed').length,
      sample: rows.slice(0, 8).map(r => ({ contact: r.contact, reason: r.reason })),
    }));
  }
  async listBroadcasts() { return wait(clone([...this.db.broadcasts].sort((a, b) => b.created_at.localeCompare(a.created_at)))); }
  async saveBroadcast(b: { id?: ID; name: string; body: string; audience: Audience; when: 'draft' | 'now' | ISOString }) {
    this.require('owner', 'admin');
    if (!b.name.trim() || !b.body.trim()) throw new Error('A broadcast needs a name and a message.');
    if (b.body.length > 1000) throw new Error('Instagram messages are limited to 1,000 characters.');
    if (b.when !== 'draft' && b.when !== 'now' && Date.parse(b.when) <= this.now()) throw new Error('Pick a time in the future.');
    let row = b.id ? this.db.broadcasts.find(x => x.id === b.id) : undefined;
    if (!row) {
      row = { id: nid('b'), org_id: 'org_1', name: '', body: '', audience: b.audience, status: 'draft', scheduled_at: null, sent_at: null, created_by: this.meId, created_at: this.iso(), stats: { eligible: 0, sent: 0, skipped_window: 0, skipped_unsubscribed: 0, failed: 0, replied: 0 } };
      this.db.broadcasts.push(row);
    }
    Object.assign(row, { name: b.name.trim(), body: b.body.trim(), audience: clone(b.audience) });
    if (b.when === 'draft') { row.status = 'draft'; row.scheduled_at = null; }
    else if (b.when === 'now') this.startBroadcast(row);
    else { row.status = 'scheduled'; row.scheduled_at = b.when; }
    this.emit(); return wait(row.id);
  }
  async cancelBroadcast(id: ID) { this.require('owner', 'admin'); const b = this.db.broadcasts.find(x => x.id === id)!; if (b.status === 'scheduled') { b.status = 'cancelled'; } this.emit(); return wait(undefined); }
  private startBroadcast(b: Broadcast) {
    const rows = this.audienceRows(b.audience);
    const ok = rows.filter(r => r.reason === 'ok');
    b.status = 'sending'; b.sent_at = this.iso();
    this.act(`Sent the broadcast "${b.name}" to ${ok.length}`, null);
    b.stats = { eligible: ok.length, sent: 0, skipped_window: rows.filter(r => r.reason === 'window' || r.reason === 'no_thread').length, skipped_unsubscribed: rows.filter(r => r.reason === 'unsubscribed').length, failed: 0, replied: 0 };
    // Sends go out one by one (the real backend queues them under Meta's rate limits).
    ok.forEach((r, i) => setTimeout(() => {
      const first = r.contact.display_name.split(' ')[0];
      this.pushOut(r.thread!.id, b.body.replace(/\{first_name\}/g, first), 'broadcast', b.id);
      b.stats.sent++;
      if (b.stats.sent + b.stats.failed >= ok.length) { b.status = 'sent'; this.out('broadcast.sent', `${b.name}: ${b.stats.sent} sent`); }
      this.emit();
    }, 250 * (i + 1)));
    if (!ok.length) { b.status = 'sent'; this.out('broadcast.sent', `${b.name}: 0 sent`); }
  }
  private noteBroadcastReply(t: Thread, body: string) {
    const ms = this.db.messages.filter(m => m.thread_id === t.id);
    const lastOut = [...ms].reverse().find(m => m.direction === 'out');
    if (lastOut?.source === 'broadcast' && lastOut.broadcast_id) {
      const key = `${lastOut.broadcast_id}:${t.id}`;
      if (!this.replied.has(key)) { this.replied.add(key); const b = this.db.broadcasts.find(x => x.id === lastOut.broadcast_id); if (b) b.stats.replied++; }
    }
    const c = this.contact(t.contact_id);
    if (/^\s*(stop|unsubscribe)\s*$/i.test(body)) { c.unsubscribed_at = this.iso(); this.pushOut(t.id, "You're unsubscribed from updates. Reply START any time to get them again.", 'automation'); return true; }
    if (/^\s*start\s*$/i.test(body) && c.unsubscribed_at) { c.unsubscribed_at = null; this.pushOut(t.id, "You're back on our updates list. Thanks!", 'automation'); return true; }
    return false;
  }
  private replied = new Set<string>();
  private actor: Activity['actor_kind'] = 'user';
  private act(text: string, contactId: ID | null, kind: Activity['actor_kind'] = this.actor) {
    this.db.activity.unshift({ id: nid('ac'), at: this.iso(), actor_id: kind === 'user' ? this.meId : null, actor_kind: kind, text, contact_id: contactId });
  }
  private as<T>(kind: Activity['actor_kind'], fn: () => T): T { const prev = this.actor; this.actor = kind; try { return fn(); } finally { this.actor = prev; } }
  private fired = new Set<string>();

  // ---------- Integrations, webhooks, API keys
  private integration(p: IntegrationProvider) { const i = this.db.integrations.find(x => x.provider === p); return i?.status === 'connected' ? i : undefined; }
  private stageName(id: ID | null) { return this.db.pipeline_stages.find(s => s.id === id)?.name ?? ''; }
  private delivery(target: string, event: OutEvent, summary: string, code = 200, attempt = 1) {
    this.db.webhook_deliveries.unshift({ id: nid('wd'), target, event, status_code: code, attempt, created_at: this.iso(), summary });
  }
  /** Fans an event out to webhook endpoints and connected apps. */
  private out(event: OutEvent, summary: string) {
    for (const w of this.db.webhook_endpoints) if (w.enabled && w.events.includes(event)) this.delivery(w.url, event, summary, /fail/i.test(w.url) ? 500 : 200);
    for (const p of ['zapier', 'make'] as const) if (this.integration(p)) this.delivery(p === 'zapier' ? 'Zapier' : 'Make', event, summary);
    const slack = this.integration('slack');
    if (slack && (event === 'contact.created' || event === 'meeting.booked')) this.delivery(`Slack ${slack.settings.channel ?? ''}`.trim(), event, summary);
    const sheets = this.integration('sheets');
    if (sheets && event === 'contact.created') this.delivery(`Google Sheets "${sheets.settings.sheet ?? 'IG leads'}"`, event, summary);
  }
  private toApp(target: 'zapier' | 'make' | 'slack' | 'sheets' | 'webhook', note: string, c: Contact) {
    if (target === 'webhook') { for (const w of this.db.webhook_endpoints.filter(x => x.enabled)) this.delivery(w.url, 'flow.completed', `${note}: ${c.username}`, /fail/i.test(w.url) ? 500 : 200); return; }
    const i = this.integration(target);
    if (!i) return; // skipped: the builder warns about this
    const label = target === 'slack' ? `Slack ${i.settings.channel ?? ''}` : target === 'sheets' ? `Google Sheets "${i.settings.sheet ?? ''}"` : target === 'zapier' ? 'Zapier' : 'Make';
    this.delivery(label.trim(), 'flow.completed', `${note}: ${c.display_name} (@${c.username})`);
  }
  async listIntegrations() { return wait(clone(this.db.integrations)); }
  async connectIntegration(p: IntegrationProvider, label: string, settings: Record<string, string> = {}) {
    this.require('owner', 'admin');
    const i = this.db.integrations.find(x => x.provider === p)!;
    Object.assign(i, { status: 'connected', account_label: label, connected_at: this.iso(), settings: { ...i.settings, ...settings } });
    this.emit(); return wait(undefined);
  }
  async disconnectIntegration(p: IntegrationProvider) {
    this.require('owner', 'admin');
    Object.assign(this.db.integrations.find(x => x.provider === p)!, { status: 'disconnected', connected_at: null });
    this.emit(); return wait(undefined);
  }
  async listWebhooks() { return wait(clone({ endpoints: this.db.webhook_endpoints, deliveries: this.db.webhook_deliveries.slice(0, 30) })); }
  async saveWebhook(w: { id?: ID; url: string; events: OutEvent[] }) {
    this.require('owner', 'admin');
    if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(w.url)) throw new Error('Use a full https:// URL.');
    if (!w.events.length) throw new Error('Pick at least one event.');
    const ex = w.id && this.db.webhook_endpoints.find(x => x.id === w.id);
    let secret = '';
    if (ex) Object.assign(ex, { url: w.url, events: w.events });
    else { secret = `whsec_${Math.random().toString(16).slice(2, 18)}`; this.db.webhook_endpoints.push({ id: nid('wh'), org_id: 'org_1', url: w.url, events: w.events, secret, enabled: true, created_at: this.iso() }); }
    this.emit(); return wait(secret);
  }
  async deleteWebhook(id: ID) { this.require('owner', 'admin'); this.db.webhook_endpoints = this.db.webhook_endpoints.filter(x => x.id !== id); this.emit(); return wait(undefined); }
  async testWebhook(id: ID) {
    const w = this.db.webhook_endpoints.find(x => x.id === id)!;
    this.delivery(w.url, w.events[0], 'Test event', /fail/i.test(w.url) ? 500 : 200);
    this.emit(); return wait(undefined);
  }
  async retryDelivery(id: ID) {
    const d = this.db.webhook_deliveries.find(x => x.id === id)!;
    const w = this.db.webhook_endpoints.find(x => x.url === d.target);
    this.delivery(d.target, d.event, d.summary, w && /fail/i.test(w.url) ? 500 : 200, d.attempt + 1);
    this.emit(); return wait(undefined);
  }
  async listApiKeys() { return wait(clone(this.db.api_keys)); }
  async createApiKey(name: string, scopes: ApiKey['scopes']) {
    this.require('owner', 'admin');
    if (!name.trim()) throw new Error('Name the key after where it will be used.');
    if (!scopes.length) throw new Error('Pick at least one scope.');
    const raw = 'igc_live_' + Array.from({ length: 32 }, () => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 56)]).join('');
    this.db.api_keys.unshift({ id: nid('key'), org_id: 'org_1', name: name.trim(), prefix: raw.slice(0, 13), scopes, created_at: this.iso(), last_used_at: null, revoked_at: null });
    this.emit(); return wait(raw); // shown once; the backend stores only a hash
  }
  async revokeApiKey(id: ID) { this.require('owner', 'admin'); this.db.api_keys.find(k => k.id === id)!.revoked_at = this.iso(); this.emit(); return wait(undefined); }
  async sendBookingLink(threadId: ID) {
    const cal = this.integration('calendly');
    if (!cal) throw new Error('Connect Calendly in Integrations first.');
    const tag = replyWindow(this.thread(threadId), this.now()).kind === 'human_agent' ? 'HUMAN_AGENT' as const : undefined;
    return this.sendMessage(threadId, `Here's a link to book your tasting: https://${cal.account_label}`, { tag });
  }

  // ---------- Link in bio
  private page() { return this.db.bio_pages[0]; }
  private today() { return new Date(this.now()).toISOString().slice(0, 10); }
  private daily() {
    const d = this.today();
    let r = this.db.bio_daily.find(x => x.day === d);
    if (!r) { r = { page_id: this.page().id, day: d, views: 0, clicks: {}, submits: 0, dms: 0 }; this.db.bio_daily.push(r); }
    return r;
  }
  async getBioPage() { return wait(clone(this.page())); }
  async updateBioPage(patch: Partial<Pick<BioPage, 'title' | 'bio' | 'theme' | 'published' | 'blocks' | 'slug'>>) {
    this.require('owner', 'admin');
    if (patch.slug !== undefined && !/^[a-z0-9-]{3,30}$/.test(patch.slug)) throw new Error('Use 3 to 30 lowercase letters, numbers or dashes.');
    for (const b of patch.blocks ?? []) {
      if (!b.label.trim()) throw new Error('Every button needs a label.');
      if ((b.type === 'link' || b.type === 'shop') && !/^https:\/\//.test(b.url)) throw new Error(`"${b.label}" needs an https:// link.`);
      if (b.type === 'form' && !b.fields.length) throw new Error(`"${b.label}" needs at least one field.`);
    }
    Object.assign(this.page(), clone(patch)); this.emit(); return wait(undefined);
  }
  async bioStats(days: number): Promise<BioStats> {
    const since = new Date(this.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
    const rows = this.db.bio_daily.filter(r => r.day >= since).sort((a, b) => a.day.localeCompare(b.day));
    const clicks: Record<ID, number> = {};
    for (const r of rows) for (const [k, v] of Object.entries(r.clicks)) clicks[k] = (clicks[k] ?? 0) + v;
    const views = rows.reduce((s, r) => s + r.views, 0);
    const taps = Object.values(clicks).reduce((s, v) => s + v, 0);
    const leads = this.db.contacts.filter(c => c.source === 'link_in_bio' && c.created_at.slice(0, 10) >= since);
    const ds = this.db.deals.filter(d => leads.some(c => c.id === d.contact_id));
    return wait({ views, taps, clicks, submits: rows.reduce((s, r) => s + r.submits, 0), dms: rows.reduce((s, r) => s + r.dms, 0), daily: rows.map(r => ({ day: r.day, views: r.views, taps: Object.values(r.clicks).reduce((s, v) => s + v, 0) })), leads: leads.length, pipeline_cents: ds.reduce((s, d) => s + d.value_cents, 0) });
  }
  bioView() { this.daily().views++; this.emit(); }
  bioTap(blockId: ID) { const r = this.daily(); r.clicks[blockId] = (r.clicks[blockId] ?? 0) + 1; this.emit(); }
  /** Public endpoint behind the page's lead form: no login, so validate everything. */
  async submitBioForm(blockId: ID, input: { username: string; values: Record<string, string> }, via: 'bio' | 'website' = 'bio') {
    const b = this.page().blocks.find(x => x.id === blockId);
    if (!b || b.type !== 'form' || !b.enabled) throw new Error('This form is no longer available.');
    const username = input.username.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new Error('Enter your Instagram username.');
    const fields = this.db.custom_field_defs;
    for (const key of b.fields) {
      const v = (input.values[key] ?? '').trim(); const f = fields.find(x => x.key === key);
      if (f?.type === 'email' && v && !EMAIL.test(v)) throw new Error('Check your email address.');
      if (f?.type === 'phone' && v && !PHONE.test(v)) throw new Error('Check your phone number.');
    }
    if (b.fields.includes('email') && !input.values.email?.trim()) throw new Error('Add your email so we can reply.');
    let c = this.db.contacts.find(x => x.username === username);
    let linked = false;
    if (!c && this.db.crm_settings[0].auto_link_duplicates) {
      // Duplicate rule: same email or phone as someone we know means it's them.
      const em = (input.values.email ?? '').trim().toLowerCase(); const ph = (input.values.phone ?? '').replace(/\D/g, '');
      c = this.db.contacts.find(x => (em && x.custom_fields.email?.toLowerCase() === em) || (ph.length >= 7 && (x.custom_fields.phone ?? '').replace(/\D/g, '') === ph));
      if (c) { linked = true; c.custom_fields.notes = [c.custom_fields.notes, `Also @${username} (form).`].filter(Boolean).join(' '); this.act(`Linked a form from @${username} to ${c.display_name} by matching ${em ? 'email' : 'phone'}`, c.id, 'system'); }
    }
    const created = !c;
    if (!c) { c = this.newContact(username, username, '#2F7D32', via === 'website' ? 'website' : 'link_in_bio'); c.ig_scoped_id = ''; }
    const vals = Object.fromEntries(b.fields.map(k => [k, (input.values[k] ?? '').trim()]).filter(([, v]) => v));
    c.custom_fields = { ...c.custom_fields, ...vals };
    if (b.tag && !c.tags.includes(b.tag)) c.tags = [...c.tags, b.tag];
    if (b.stage_id && !this.dealFor(c.id)) this.newDealSync(c.id, b.stage_id, `${b.label} (link in bio)`);
    this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: c.id, thread_id: this.threadFor(c.id)?.id ?? null, title: `New link in bio request from @${username}: reply by email${vals.phone ? ' or phone' : ''}`, due_at: this.iso(3600_000), done_at: null, owner_id: c.owner_id, source: 'automation' });
    if (via === 'bio') this.daily().submits++;
    if (b.notify) { const s = this.integration('slack'); if (s) this.delivery(`Slack ${s.settings.channel ?? ''}`.trim(), 'contact.created', `Link in bio form: @${username}`); }
    this.touch(c);
    this.emit(); return wait({ contact_id: c.id, created, linked });
  }

  // ---------- Shopify and Calendly (read-only in the CRM)
  async listOrders(contactId: ID) { return wait(clone(this.db.shopify_orders.filter(o => o.contact_id === contactId).sort((a, b) => b.created_at.localeCompare(a.created_at)))); }
  async listMeetings(contactId?: ID) { return wait(clone(this.db.meetings.filter(m => !contactId || m.contact_id === contactId))); }

  // ---------- New leads (triage before the pipeline)
  async listNewLeads(): Promise<NewLeadRow[]> {
    const rows = this.db.contacts.filter(c => c.triage === 'pending').map(c => {
      const t = this.threadFor(c.id);
      const firstIn = t ? this.db.messages.filter(m => m.thread_id === t.id && m.direction === 'in').sort((a, b) => a.created_at.localeCompare(b.created_at))[0] : undefined;
      const cm = this.db.comments.filter(x => x.contact_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
      const first = firstIn ? { text: firstIn.kind === 'story_mention' ? 'Mentioned you in their story' : `“${firstIn.body}”`, at: firstIn.created_at } : cm ? { text: `Commented “${cm.text}”`, at: cm.created_at } : { text: '', at: c.created_at };
      const lower = c.display_name.toLowerCase();
      const maybe = this.db.contacts.filter(o => o.id !== c.id && o.triage !== 'pending' && (o.display_name.toLowerCase() === lower || (!!c.custom_fields.email && o.custom_fields.email === c.custom_fields.email)));
      return { contact: c, thread: t, first, account: this.db.ig_accounts.find(a => a.id === c.ig_account_id), duplicates: maybe };
    });
    rows.sort((a, b) => b.first.at.localeCompare(a.first.at));
    return wait(clone(rows));
  }
  async acceptLead(contactId: ID) {
    const c = this.contact(contactId);
    const who = this.assign.on === 'accept' ? this.nextAssignee() : null;
    if (who) { c.owner_id = who.id; const t = this.threadFor(contactId); if (t) t.assignee_id = who.id; }
    const label: Record<string, string> = { dm: 'DM enquiry', comment: 'Comment lead', story_reply: 'Story reply lead', story_mention: 'Story mention', ad: 'Ad enquiry', link_in_bio: 'Link in bio lead', quiz: 'Quiz lead' };
    if (!this.dealFor(contactId)) this.newDealSync(contactId, 'st_new', label[c.source] ?? 'New lead');
    c.triage = 'accepted';
    this.act(`Accepted ${c.display_name} from New leads${who ? ` and assigned ${who.name}` : ''}`, c.id);
    this.emit(); return wait(who ? clone(who) : null);
  }
  async declineLead(contactId: ID, reason: string) {
    const c = this.contact(contactId);
    c.triage = 'declined'; c.triage_reason = reason;
    if (!c.tags.includes('declined')) c.tags = [...c.tags, 'declined'];
    const t = this.threadFor(contactId); if (t) { t.status = 'done'; t.unread_count = 0; }
    this.act(`Declined ${c.display_name}: ${reason}`, c.id);
    this.emit(); return wait(undefined);
  }
  /** Merges a new lead into a contact you already have: conversations, comments and fields move over. */
  async linkLead(contactId: ID, intoId: ID) { this.mergeSync(intoId, contactId, {}); this.emit(); return wait(undefined); }
  /** Keeps `keepId`, moves everything from `dropId` onto it. `picks` chooses which value wins per field. */
  private mergeSync(keepId: ID, dropId: ID, picks: Record<string, 'keep' | 'drop'>) {
    if (keepId === dropId) throw new Error('Pick a different contact.');
    const from = this.contact(dropId); const into = this.contact(keepId);
    for (const t of this.db.threads) if (t.contact_id === dropId) { t.contact_id = keepId; t.assignee_id = t.assignee_id ?? into.owner_id; }
    for (const x of this.db.comments) if (x.contact_id === dropId) x.contact_id = keepId;
    for (const x of this.db.deals) if (x.contact_id === dropId) x.contact_id = keepId;
    for (const x of this.db.tasks) if (x.contact_id === dropId) x.contact_id = keepId;
    for (const x of this.db.meetings) if (x.contact_id === dropId) x.contact_id = keepId;
    for (const x of this.db.shopify_orders) if (x.contact_id === dropId) x.contact_id = keepId;
    for (const r of this.db.flow_runs) if (r.contact_id === dropId) r.contact_id = keepId;
    for (const [k, v] of Object.entries(from.custom_fields)) if (v && (!into.custom_fields[k] || picks[k] === 'drop') && k !== 'notes') into.custom_fields[k] = v;
    if (picks.display_name === 'drop') into.display_name = from.display_name;
    into.tags = [...new Set([...into.tags, ...from.tags])];
    into.custom_fields.notes = [into.custom_fields.notes, from.custom_fields.notes, `Also @${from.username}.`].filter(Boolean).join(' ');
    if (into.triage === 'pending' && from.triage !== 'pending') into.triage = from.triage;
    this.db.contacts = this.db.contacts.filter(c => c.id !== dropId);
    this.touch(into);
    this.act(`Merged @${from.username} into ${into.display_name}`, into.id);
  }
  // ---------- Duplicate control
  private dismissed = new Set<string>();
  private dupReasons(a: Contact, b: Contact) {
    const r: string[] = [];
    const digits = (x?: string) => (x ?? '').replace(/\D/g, '');
    if (a.custom_fields.email && a.custom_fields.email.toLowerCase() === (b.custom_fields.email ?? '').toLowerCase()) r.push('Same email');
    if (digits(a.custom_fields.phone).length >= 7 && digits(a.custom_fields.phone) === digits(b.custom_fields.phone)) r.push('Same phone');
    const [af, al] = a.display_name.toLowerCase().split(' '); const [bf, bl] = b.display_name.toLowerCase().split(' ');
    if (af === bf && al && bl && al[0] === bl[0]) r.push('Similar name');
    return r;
  }
  async findDuplicates(): Promise<DuplicatePair[]> {
    const cs = this.db.contacts.filter(c => c.triage !== 'pending' && c.triage !== 'declined');
    const out: DuplicatePair[] = [];
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const reasons = this.dupReasons(cs[i], cs[j]);
      const key = [cs[i].id, cs[j].id].sort().join(':');
      if (!reasons.length || this.dismissed.has(key)) continue;
      // Keep the older, more active record by default.
      const [keep, drop] = Date.parse(cs[i].created_at) <= Date.parse(cs[j].created_at) ? [cs[i], cs[j]] : [cs[j], cs[i]];
      out.push({ keep, drop, reasons });
    }
    return wait(clone(out));
  }
  async mergeContacts(keepId: ID, dropId: ID, picks: Record<string, 'keep' | 'drop'>) { this.mergeSync(keepId, dropId, picks); this.emit(); return wait(undefined); }
  async dismissDuplicate(a: ID, b: ID) { this.dismissed.add([a, b].sort().join(':')); this.emit(); return wait(undefined); }
  async getCrmSettings() { return wait(clone(this.db.crm_settings[0])); }
  async setAutoLink(on: boolean) { this.require('owner', 'admin'); this.db.crm_settings[0].auto_link_duplicates = on; this.act(`Turned ${on ? 'on' : 'off'} automatic duplicate linking`, null); this.emit(); return wait(undefined); }

  // ---------- Round robin
  private get assign() { return this.db.assign_settings[0]; }
  /** The rotation, with each person repeated by their weight (1 to 3). */
  private rotation() { const s = this.assign; return s.user_ids.flatMap(id => Array(Math.max(1, Math.min(3, s.weights?.[id] ?? 1))).fill(id) as ID[]); }
  private available(id: ID) { const u = this.db.users.find(x => x.id === id && x.status === 'active'); return u && !(this.assign.skip_away && u.away) ? u : undefined; }
  private nextAssignee() {
    const s = this.assign; const rot = this.rotation();
    if (!s.enabled || !rot.length) return null;
    for (let i = 0; i < rot.length; i++) {
      const idx = (s.next_index + i) % rot.length;
      const u = this.available(rot[idx]);
      if (!u) continue;
      s.next_index = (idx + 1) % rot.length;
      return u;
    }
    return null;
  }
  async getAssignSettings() {
    const s = this.assign; const rot = this.rotation();
    let next: ID | null = null;
    for (let i = 0; i < rot.length && !next; i++) { const id = rot[(s.next_index + i) % rot.length]; if (this.available(id)) next = id; }
    return wait(clone({ ...s, next_user_id: s.enabled ? next : null }));
  }
  async updateAssignSettings(patch: Partial<Omit<AssignSettings, 'org_id'>>) {
    this.require('owner', 'admin');
    Object.assign(this.assign, patch);
    if (this.assign.next_index >= this.rotation().length) this.assign.next_index = 0;
    this.act(`Changed lead assignment settings`, null);
    this.emit(); return wait(undefined);
  }
  async setAway(userId: ID, away: boolean) {
    if (userId !== this.meId) this.require('owner', 'admin');
    this.db.users.find(u => u.id === userId)!.away = away; this.emit(); return wait(undefined);
  }

  // ---------- Segments
  async listSegments(): Promise<SegmentRow[]> {
    return wait(clone(this.db.segments.map(sg => { const rows = this.audienceRows(sg.audience); return { segment: sg, matched: rows.length, eligible: rows.filter(r => r.reason === 'ok').length }; })));
  }
  async saveSegment(name: string, audience: Audience, id?: ID) {
    this.require('owner', 'admin');
    if (!name.trim()) throw new Error('Name the segment.');
    if (!audience.tags.length && !audience.stage_ids.length && !audience.sources.length && !audience.account_id) throw new Error('Pick at least one filter, or use "Everyone".');
    const ex = id && this.db.segments.find(x => x.id === id);
    if (ex) Object.assign(ex, { name: name.trim(), audience: clone(audience) });
    else this.db.segments.push({ id: nid('seg'), org_id: 'org_1', name: name.trim(), audience: clone(audience), created_at: this.iso() });
    this.emit(); return wait(undefined);
  }
  async deleteSegment(id: ID) { this.require('owner', 'admin'); this.db.segments = this.db.segments.filter(x => x.id !== id); this.emit(); return wait(undefined); }

  // ---------- Stage drop-off
  async dropOff(days: number): Promise<DropOffRow[]> {
    const since = this.now() - days * 86400_000;
    const ev = [...this.db.stage_events].sort((a, b) => a.at.localeCompare(b.at));
    const byDeal = new Map<ID, typeof ev>();
    for (const e of ev) byDeal.set(e.deal_id, [...(byDeal.get(e.deal_id) ?? []), e]);
    const order = this.db.pipeline_stages.filter(s => s.kind !== 'lost').sort((a, b) => a.position - b.position);
    const pos = (id: ID | null) => this.db.pipeline_stages.find(s => s.id === id)?.position ?? 0;
    return wait(order.map(st => {
      let entered = 0, movedOn = 0, lost = 0; const hours: number[] = []; let lostCents = 0;
      for (const [dealId, list] of byDeal) {
        list.forEach((e, i) => {
          if (e.to_stage !== st.id || Date.parse(e.at) < since) return;
          entered++;
          const nx = list[i + 1];
          if (!nx) return;
          hours.push((Date.parse(nx.at) - Date.parse(e.at)) / 3600_000);
          if (nx.to_stage === 'st_lost') { lost++; lostCents += this.db.deals.find(d => d.id === dealId)?.value_cents ?? 0; }
          else if (pos(nx.to_stage) > pos(st.id)) movedOn++;
        });
      }
      return { stage: st, entered, moved_on: movedOn, lost, lost_cents: lostCents, still: entered - movedOn - lost, avg_hours: hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null };
    }));
  }

  // ---------- Booking page (creates the lead, the meeting and a follow-up)
  async bookingSlots() {
    const out: string[] = [];
    for (let d = 1; d <= 3; d++) for (const h of [10, 12, 14, 16]) {
      const t = new Date(this.now() + d * 86400_000); t.setUTCHours(h, 0, 0, 0);
      const iso = t.toISOString();
      if (!this.db.meetings.some(m => m.starts_at === iso && m.status === 'booked')) out.push(iso);
    }
    return wait(out);
  }
  async createBooking(input: { username: string; email: string; slot: string }, via: 'bio' | 'website' = 'bio') {
    const cal = this.integration('calendly');
    const username = input.username.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new Error('Enter your Instagram username.');
    if (!EMAIL.test(input.email.trim())) throw new Error('Check your email address.');
    if (this.db.meetings.some(m => m.starts_at === input.slot && m.status === 'booked')) throw new Error('That time was just taken. Pick another.');
    let c = this.db.contacts.find(x => x.username === username || x.custom_fields.email?.toLowerCase() === input.email.trim().toLowerCase());
    if (!c) { c = this.newContact(username, username, '#006BFF', via === 'website' ? 'website' : 'link_in_bio'); c.ig_scoped_id = ''; c.triage = 'accepted'; }
    c.custom_fields = { ...c.custom_fields, email: c.custom_fields.email || input.email.trim() };
    if (!c.tags.includes('tasting-booked')) c.tags = [...c.tags, 'tasting-booked'];
    const title = cal?.settings.event ?? 'Tasting (30 min)';
    this.db.meetings.push({ id: nid('mt'), contact_id: c.id, title, starts_at: input.slot, status: 'booked', created_at: this.iso() });
    if (!this.dealFor(c.id)) this.newDealSync(c.id, 'st_new', 'Tasting booked');
    this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: c.id, thread_id: this.threadFor(c.id)?.id ?? null, title: `Prepare for @${username}'s tasting`, due_at: new Date(Date.parse(input.slot) - 3600_000).toISOString(), done_at: null, owner_id: c.owner_id, source: 'automation' });
    const block = this.page().blocks.find(b => b.type === 'booking'); if (block && via === 'bio') this.bioTap(block.id);
    this.out('meeting.booked', `@${username}, ${new Date(input.slot).toUTCString().slice(0, 22)}`);
    this.act(`@${username} booked ${title} for ${new Date(input.slot).toUTCString().slice(0, 22)} UTC`, c.id, 'system');
    this.touch(c); this.emit();
    return wait({ contact_id: c.id });
  }

  // ---------- Copilot: suggest field values from the chat, apply only on confirm
  async copilotSuggest(contactId: ID): Promise<CopilotSuggestion[]> {
    const c = this.contact(contactId);
    const tids = new Set(this.db.threads.filter(t => t.contact_id === contactId).map(t => t.id));
    const ins = this.db.messages.filter(m => tids.has(m.thread_id) && m.direction === 'in');
    const cms = this.db.comments.filter(x => x.contact_id === contactId).map(x => ({ body: x.text }));
    const out: CopilotSuggestion[] = [];
    const add = (field: string, value: string, quote: string) => { if (value && (c.custom_fields[field] ?? '') !== value && !out.some(o => o.field === field)) out.push({ field, value, quote }); };
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    for (const m of [...ins, ...cms].reverse()) {
      const t = m.body; const q = t.length > 80 ? t.slice(0, 78) + '…' : t;
      const em = t.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/); if (em) add('email', em[0].replace(/[.,!?]$/, ''), q);
      const ph = t.match(/\+?\d[\d ()-]{7,}\d/); if (ph) add('phone', ph[0], q);
      const money = t.match(/\$\s?(\d[\d,]*)/) ?? t.match(/(\d[\d,]{2,})\s?(?:dollars|usd|budget)/i); if (money) add('budget', money[1].replace(/,/g, ''), q);
      if (/wedding/i.test(t)) add('event_type', 'Wedding', q); else if (/birthday/i.test(t)) add('event_type', 'Birthday', q); else if (/corporate|office|team/i.test(t)) add('event_type', 'Corporate', q);
      const md = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i);
      if (md) { const mo = MONTHS.indexOf(md[1].toLowerCase()) + 1; const now = new Date(this.now()); let y = now.getUTCFullYear(); if (new Date(Date.UTC(y, mo - 1, +md[2])) < now) y++; add('event_date', `${y}-${String(mo).padStart(2, '0')}-${md[2].padStart(2, '0')}`, q); }
      const nm = t.match(/\b(?:i'm|i am|this is|my name is)\s+([A-Z][a-z]+)/); if (nm && !c.display_name.toLowerCase().startsWith(nm[1].toLowerCase())) add('display_name', nm[1], q);
    }
    return new Promise(r => setTimeout(() => r(clone(out)), 500));
  }
  async copilotApply(contactId: ID, picks: { field: string; value: string }[]) {
    const c = this.contact(contactId);
    for (const p of picks) { if (p.field === 'display_name') c.display_name = p.value; else c.custom_fields = { ...c.custom_fields, [p.field]: p.value }; }
    if (picks.length) this.act(`Copilot filled ${picks.map(p => p.field.replace('_', ' ')).join(', ')} for ${c.display_name} (confirmed)`, c.id);
    this.emit(); return wait(undefined);
  }

  // ---------- Goals
  private monthStart() { const d = new Date(this.now()); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  async listGoals(): Promise<GoalRow[]> {
    const start = this.monthStart();
    const snaps = [...this.db.pipeline_snapshots].sort((a, b) => a.date.localeCompare(b.date));
    const atStart = snaps.filter(s => Date.parse(s.date) <= start).at(-1)?.won_value_cents ?? 0;
    const wonNow = Math.max(snaps.at(-1)?.won_value_cents ?? 0, this.db.deals.filter(d => d.stage_id === 'st_won').reduce((s, d) => s + d.value_cents, 0));
    const progress = (g: Goal) => {
      const mine = <T extends { owner_id?: ID | null }>(x: T) => !g.user_id || x.owner_id === g.user_id;
      switch (g.metric) {
        case 'won_value': return g.user_id ? this.db.deals.filter(d => d.stage_id === 'st_won' && d.closed_at && Date.parse(d.closed_at) >= start && mine(d)).reduce((s, d) => s + d.value_cents, 0) : Math.max(0, wonNow - atStart);
        case 'deals_won': return this.db.deals.filter(d => d.stage_id === 'st_won' && d.closed_at && Date.parse(d.closed_at) >= start && mine(d)).length;
        case 'replies': return this.db.messages.filter(m => m.direction === 'out' && m.sent_by && (!g.user_id || m.sent_by === g.user_id) && Date.parse(m.created_at) >= start).length;
        case 'leads_accepted': return this.db.activity.filter(a => a.text.startsWith('Accepted ') && (!g.user_id ? true : (a.text.includes(`assigned ${this.db.users.find(u => u.id === g.user_id)?.name}`))) && Date.parse(a.at) >= start).length;
      }
    };
    const d = new Date(this.now()); const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const elapsed = (this.now() - start) / (days * 86400_000);
    return wait(clone(this.db.goals.map(g => ({ goal: g, user: this.db.users.find(u => u.id === g.user_id) ?? null, value: progress(g), expected: g.target * elapsed }))));
  }
  async saveGoal(g: Omit<Goal, 'id' | 'period'> & { id?: ID }) {
    this.require('owner', 'admin');
    if (!(g.target > 0)) throw new Error('Set a target above zero.');
    const ex = g.id && this.db.goals.find(x => x.id === g.id);
    if (ex) Object.assign(ex, g); else this.db.goals.push({ ...g, id: nid('g'), period: 'month' });
    this.act('Updated team goals', null);
    this.emit(); return wait(undefined);
  }
  async deleteGoal(id: ID) { this.require('owner', 'admin'); this.db.goals = this.db.goals.filter(g => g.id !== id); this.emit(); return wait(undefined); }

  // ---------- ROI per post and per ad (first touch)
  private firstTouch(c: Contact): { kind: 'post' | 'ad' | 'bio' | 'website' | 'story' | 'dm' | 'quiz'; ref: string | null } {
    const t = this.db.threads.filter(x => x.contact_id === c.id);
    const ad = t.find(x => x.ad_ref); if (c.source === 'ad' && ad) return { kind: 'ad', ref: ad.ad_ref };
    if (c.source === 'comment') { const cm = this.db.comments.filter(x => x.contact_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at))[0]; if (cm) return { kind: 'post', ref: cm.post_id }; }
    if (c.source === 'link_in_bio') return { kind: 'bio', ref: t.find(x => x.bio_ref)?.bio_ref ?? null };
    if (c.source === 'website') return { kind: 'website', ref: t.find(x => x.bio_ref)?.bio_ref ?? null };
    if (c.source === 'quiz') return { kind: 'quiz', ref: c.custom_fields.quiz ?? null };
    if (c.source === 'story_mention' || c.source === 'story_reply') return { kind: 'story', ref: null };
    return { kind: 'dm', ref: null };
  }
  async roi(): Promise<RoiReport> {
    const rows = (pred: (c: Contact) => boolean) => {
      const cs = this.db.contacts.filter(pred); const ds = this.db.deals.filter(d => cs.some(c => c.id === d.contact_id));
      const orders = this.db.shopify_orders.filter(o => cs.some(c => c.id === o.contact_id) && o.status !== 'refunded').reduce((s, o) => s + o.total_cents, 0);
      return { leads: cs.length, open_cents: ds.filter(d => !d.closed_at).reduce((s, d) => s + d.value_cents, 0), won_cents: ds.filter(d => d.stage_id === 'st_won').reduce((s, d) => s + d.value_cents, 0) + orders };
    };
    const posts = this.db.posts.map(p => ({ post: p, ...rows(c => { const f = this.firstTouch(c); return f.kind === 'post' && f.ref === p.id; }) }));
    const adIds = [...new Set([...this.db.threads.map(t => t.ad_ref).filter(Boolean) as string[], ...this.db.ad_spend.map(a => a.ad_id)])];
    const ads = adIds.map(id => { const sp = this.db.ad_spend.find(a => a.ad_id === id); const r = rows(c => { const f = this.firstTouch(c); return f.kind === 'ad' && f.ref === id; }); return { ad_id: id, name: sp?.name ?? id, spend_cents: sp?.spend_cents ?? 0, ...r }; });
    return wait(clone({ posts, ads }));
  }
  async setAdSpend(adId: string, cents: number) {
    this.require('owner', 'admin');
    const ex = this.db.ad_spend.find(a => a.ad_id === adId);
    if (ex) ex.spend_cents = cents; else this.db.ad_spend.push({ ad_id: adId, name: adId, spend_cents: cents });
    this.emit(); return wait(undefined);
  }
  async attribution(contactId: ID): Promise<Attribution> {
    const c = this.contact(contactId); const f = this.firstTouch(c);
    const post = f.kind === 'post' ? this.db.posts.find(p => p.id === f.ref) : undefined;
    const label = f.kind === 'post' ? `Comment on "${post?.caption.slice(0, 40)}…"` : f.kind === 'ad' ? `Ad ${f.ref}` : f.kind === 'bio' ? `Link in bio${f.ref ? ` (${f.ref})` : ''}` : f.kind === 'website' ? `Website${f.ref ? ` (${f.ref})` : ''}` : f.kind === 'quiz' ? `Quiz${f.ref ? `: ${f.ref}` : ''}` : f.kind === 'story' ? 'Your story' : 'Direct message';
    const acc = this.db.ig_accounts.find(a => a.id === c.ig_account_id);
    return wait({ kind: f.kind, ref: f.ref, label, account: acc ? `@${acc.username}` : '', first_seen: c.created_at, utm_campaign: f.kind === 'ad' ? (f.ref ?? '') : f.kind === 'bio' ? 'bio' : '' });
  }

  // ---------- Activity log
  async listActivity(filter: { userId?: ID; contactId?: ID } = {}) {
    this.require('owner', 'admin');
    return wait(clone(this.db.activity.filter(a => (!filter.userId || a.actor_id === filter.userId) && (!filter.contactId || a.contact_id === filter.contactId)).slice(0, 60)));
  }
  async contactActivity(contactId: ID) { return wait(clone(this.db.activity.filter(a => a.contact_id === contactId && a.actor_kind !== 'user').slice(0, 20))); }

  // ---------- Reports
  async report(days: number): Promise<Report> {
    const since = this.now() - days * 86400_000;
    const firsts: number[] = []; const byUser = new Map<ID, number[]>(); let within1h = 0; let automated = 0;
    for (const t of this.db.threads) {
      const ms = this.db.messages.filter(m => m.thread_id === t.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
      let waitingSince: number | null = null;
      for (const m of ms) {
        const at = Date.parse(m.created_at);
        if (m.direction === 'in') { if (waitingSince === null) waitingSince = at; continue; }
        if (m.source === 'ai' || m.source === 'automation') { if (at >= since) automated++; continue; }
        if (waitingSince !== null && at >= since) {
          const min = (at - waitingSince) / 60000;
          firsts.push(min); if (min <= 60) within1h++;
          if (m.sent_by) byUser.set(m.sent_by, [...(byUser.get(m.sent_by) ?? []), min]);
        }
        waitingSince = null;
      }
    }
    const sources: Contact['source'][] = ['dm', 'comment', 'story_reply', 'story_mention', 'ad', 'link_in_bio'];
    const leadsBySource = sources.map(source => {
      const cs = this.db.contacts.filter(c => c.source === source && Date.parse(c.created_at) >= since - 30 * 86400_000);
      const ds = this.db.deals.filter(d => cs.some(c => c.id === d.contact_id));
      return { source, leads: ds.length, open_cents: ds.filter(d => !d.closed_at).reduce((s, d) => s + d.value_cents, 0), won_cents: ds.filter(d => d.stage_id === 'st_won').reduce((s, d) => s + d.value_cents, 0) };
    });
    const openNow = this.db.deals.filter(d => !d.closed_at).reduce((s, d) => s + d.value_cents, 0);
    const wonNow = this.db.deals.filter(d => d.stage_id === 'st_won').reduce((s, d) => s + d.value_cents, 0);
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const snaps = this.db.pipeline_snapshots.filter(s => Date.parse(s.date) >= since - 86400_000 && s.date !== today);
    const closed = this.db.deals.filter(d => d.closed_at);
    const missed = this.db.threads.filter(t => { const l = this.lastMsg(t.id); return l?.direction === 'in' && replyWindow(t, this.now()).kind !== 'open'; }).length;
    return wait(clone({
      firstResponse: { medianMin: median(firsts), within1h, total: firsts.length },
      byTeammate: this.db.users.map(u => ({ user: u, replies: byUser.get(u.id)?.length ?? 0, medianMin: median(byUser.get(u.id) ?? []) })),
      automatedReplies: automated,
      leadsBySource,
      pipeline: [...snaps, { date: today, open_value_cents: Math.max(openNow, 0), won_value_cents: Math.max(wonNow, snaps.at(-1)?.won_value_cents ?? 0) }],
      missedWindows: missed,
      winRate: closed.length ? closed.filter(d => d.stage_id === 'st_won').length / closed.length : null,
    }));
  }
  async listEvents() { return wait(clone(this.db.webhook_events.slice(0, 40))); }

  // ---------- Simulator (stands in for Instagram webhooks)
  private inbound(t: Thread, body: string, kind: Message['kind'] = 'text', attachments: Attachment[] = []) {
    const m: Message = { id: nid('m'), thread_id: t.id, direction: 'in', source: 'contact', kind, body, attachments, status: 'delivered', tag: null, provider_message_id: nid('pm'), created_at: this.iso(), sent_by: null };
    this.db.messages.push(m);
    t.last_inbound_at = m.created_at; t.unread_count++; t.status = 'open';
    this.touch(this.contact(t.contact_id));
    return m;
  }
  inboundDM(threadId?: ID) { this.contactSays(threadId ?? 'th_5', INBOUND_LINES[this.n++ % INBOUND_LINES.length]); }
  contactSays(threadId: ID, text: string) {
    const t = this.thread(threadId);
    const m = this.inbound(t, text);
    const e: CrmEvent = { type: 'message.received', thread_id: t.id, message_id: m.id, at: this.iso() };
    this.log(e);
    this.out('message.received', `@${this.contact(t.contact_id).username}: ${text.slice(0, 40)}`);
    if (this.noteBroadcastReply(t, text)) { this.emit(); return; }
    const hadFlow = this.db.flow_runs.some(r => r.thread_id === t.id && r.status === 'waiting' && r.waiting_for === 'answer');
    if (hadFlow) this.onInbound(m);
    else if (!this.runAutomations(e)) this.onInbound(m);
    this.emit();
  }
  private newThread(c: Contact, via: Thread['opened_via'], ad_ref: string | null = null) {
    const t: Thread = { id: nid('th'), org_id: 'org_1', ig_account_id: c.ig_account_id, contact_id: c.id, provider: 'outstand', provider_thread_id: nid('pt'), last_inbound_at: this.iso(), unread_count: 0, status: 'open', assignee_id: null, opened_via: via, ad_ref, ai_paused: false };
    if (this.assign.on === 'arrive') { const u = this.nextAssignee(); if (u) { t.assignee_id = u.id; c.owner_id = u.id; } }
    this.db.threads.push(t); return t;
  }
  private person() { const p = NEW_PEOPLE[this.n++ % NEW_PEOPLE.length]; return { u: `${p[0]}${this.n}`, name: p[1], color: p[2] }; }
  inboundStoryReply() {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'story_reply');
    const t = this.newThread(c, 'dm');
    const m = this.inbound(t, 'Replied to your story: is this available for delivery?', 'story_reply');
    const e: CrmEvent = { type: 'message.received', thread_id: t.id, message_id: m.id, at: this.iso() };
    this.log(e); this.runAutomations(e); this.emit();
  }
  storyMention() {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'story_mention');
    const t = this.newThread(c, 'story_mention');
    const m = this.inbound(t, 'Mentioned you in their story', 'story_mention', [{ type: 'story_mention', color: p.color, expires_at: this.iso(24 * 3600_000) }]);
    const e: CrmEvent = { type: 'story.mention', thread_id: t.id, message_id: m.id, at: this.iso() };
    this.log(e); this.runAutomations(e); this.emit();
  }
  followBackDM(): ID | null {
    const p = this.growth.pickFollowBackForDM();
    if (!p) return null;
    const colors = ['#E07B00', '#3B5BFD', '#9B36E5', '#0B8A5B', '#F5317F'];
    const c = this.newContact(p.handle, this.growth.fullName(p.handle), colors[this.n++ % colors.length], 'dm');
    c.tags = ['first-1000']; c.follows_you = true;
    const t = this.newThread(c, 'dm');
    this.growth.linkContact(p.handle, c.id);
    const m = this.inbound(t, `Hi! Saw you followed me, I found you through @${p.source}. Do you do cakes for small weddings?`);
    const e: CrmEvent = { type: 'message.received', thread_id: t.id, message_id: m.id, at: this.iso() };
    this.log(e); this.runAutomations(e); this.emit();
    return t.id;
  }
  adClick() {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'ad');
    c.ig_account_id = 'acc_2';
    const t = this.newThread(c, 'ad', 'ad_wedding_2026');
    const m = this.inbound(t, 'Hi! I saw your ad about wedding cakes. Do you have June dates?');
    const e: CrmEvent = { type: 'ad.click', thread_id: t.id, message_id: m.id, ad_id: 'ad_wedding_2026', at: this.iso() };
    this.log(e); this.runAutomations(e); this.emit();
  }
  // ---------- Quiz funnels (host side: writes the lead into the CRM)
  private quizCapture(i: CaptureInput) {
    const q = i.quiz;
    let c = i.username ? this.db.contacts.find(x => x.username === i.username) : undefined;
    let linked = false;
    if (!c) {
      const ph = i.phone.replace(/\D/g, '');
      c = this.db.contacts.find(x => x.custom_fields.email?.toLowerCase() === i.email || (ph.length >= 7 && (x.custom_fields.phone ?? '').replace(/\D/g, '') === ph));
      if (c) linked = true;
    }
    const created = !c;
    if (!c) {
      const colors = ['#B4532A', '#2B8A3E', '#7048E8', '#C2255C', '#0B7285'];
      c = this.newContact(i.username || i.email.split('@')[0].replace(/[^a-z0-9._]/g, ''), i.name, colors[this.n++ % colors.length], 'quiz');
      if (!i.username) c.ig_scoped_id = '';
    }
    const ct = c;
    ct.custom_fields = { ...ct.custom_fields, email: i.email, ...(i.phone ? { phone: i.phone } : {}), ...i.fields, quiz: q.name, quiz_result: i.outcome.title };
    if (created && i.name) ct.display_name = i.name;
    for (const t of i.tags) if (t && !ct.tags.includes(t)) ct.tags = [...ct.tags, t];
    this.as('automation', () => {
      this.act(`Finished the quiz "${q.name}": ${i.outcome.title}`, ct.id, 'automation');
      if (q.crm.create_deal && q.crm.stage_id) {
        let d = this.dealFor(ct.id);
        if (!d || d.closed_at) d = this.newDealSync(ct.id, q.crm.stage_id, `${i.outcome.title} (quiz)`);
        if (!d.value_cents && i.outcome.value_cents) d.value_cents = i.outcome.value_cents;
      }
      if (q.crm.assign === 'round_robin' && !ct.owner_id) { const u = this.nextAssignee(); if (u) { ct.owner_id = u.id; this.act(`Assigned to ${u.name} by round robin`, ct.id, 'automation'); } }
      if (q.crm.follow_up_task) {
        const hot = i.tags.includes('hot-date');
        this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: ct.id, thread_id: this.threadFor(ct.id)?.id ?? null, title: `${hot ? 'Hot: ' : ''}Quiz lead ${i.name}: ${i.outcome.title}. ${i.outcome.cta.kind === 'booking' ? 'Offer a tasting' : 'Reach out'} (${i.email})`, due_at: this.iso((hot ? 1 : q.crm.task_hours) * 3600_000), done_at: null, owner_id: ct.owner_id, source: 'automation' });
      }
    });
    if (q.crm.notify_slack) { const s = this.integration('slack'); if (s) this.delivery(`Slack ${s.settings.channel ?? ''}`.trim(), 'contact.created', `Quiz lead: ${i.name} → ${i.outcome.title}`); }
    this.touch(ct);
    const e: CrmEvent = { type: 'quiz.completed', contact_id: ct.id, quiz_id: q.id, outcome_id: i.outcome.id, response_id: '', at: this.iso() };
    this.log(e); this.runAutomations(e);
    return { contact_id: ct.id, created, linked };
  }
  private quizDealState(contactId: ID) {
    const d = this.dealFor(contactId);
    if (!d) return { stage_id: null, kind: null, value_cents: 0 };
    const st = this.db.pipeline_stages.find(s => s.id === d.stage_id);
    return { stage_id: d.stage_id, kind: st?.kind ?? 'open', value_cents: d.value_cents };
  }
  private quizInsights(): CrmInsights {
    const ins = this.db.messages.filter(m => m.direction === 'in' && m.body);
    const topics: [string, RegExp][] = [['price', /price|cost|how much|\$|quote/i], ['dates', /date|available|availability|sunday|saturday|june|july|when/i], ['dietary', /gluten|vegan|nut|allerg|dairy/i], ['delivery', /deliver|pick ?up|collect/i]];
    const top_questions = topics.map(([topic, re]) => { const hits = ins.filter(m => re.test(m.body)); return { topic, count: hits.length, example: hits[0]?.body.slice(0, 60) ?? '' }; }).filter(t => t.count > 0).sort((a, b) => b.count - a.count);
    const label: Record<string, string> = { dm: 'DMs', comment: 'comments', story_reply: 'story replies', story_mention: 'story mentions', ad: 'ads', link_in_bio: 'your link in bio', website: 'your website', quiz: 'quizzes' };
    const won = (cid: ID) => { const d = this.dealFor(cid); return !!d && this.db.pipeline_stages.find(s => s.id === d.stage_id)?.kind === 'won'; };
    const bySrc = new Map<string, { count: number; won: number }>();
    for (const c of this.db.contacts) { const r = bySrc.get(c.source) ?? { count: 0, won: 0 }; r.count++; if (won(c.id)) r.won++; bySrc.set(c.source, r); }
    const top_sources = [...bySrc.entries()].map(([s, r]) => ({ source: label[s] ?? s, ...r })).sort((a, b) => b.count - a.count).slice(0, 4);
    const ev = new Map<string, number>(); for (const c of this.db.contacts) { const t = c.custom_fields.event_type; if (t) ev.set(t, (ev.get(t) ?? 0) + 1); }
    const budgets = this.db.contacts.map(c => Number(c.custom_fields.budget)).filter(n => n > 0);
    const wonDeals = this.db.deals.filter(d => this.db.pipeline_stages.find(s => s.id === d.stage_id)?.kind === 'won' && d.value_cents > 0);
    const postHits = this.db.posts.map(p => ({ p, n: this.db.comments.filter(c => c.post_id === p.id).length })).sort((a, b) => b.n - a.n)[0];
    return {
      contacts: this.db.contacts.length, top_questions, top_sources,
      event_types: [...ev.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      median_budget: median(budgets), avg_won_cents: wonDeals.length ? Math.round(wonDeals.reduce((s, d) => s + d.value_cents, 0) / wonDeals.length) : null,
      best_hook: postHits?.n ? postHits.p.caption.split(/[.!?\n]/)[0].slice(0, 70) : null,
    };
  }
  private newContact(username: string, name: string, color: string, source: Contact['source']) {
    const c: Contact = { id: nid('c'), org_id: 'org_1', ig_account_id: 'acc_1', ig_scoped_id: nid('IGSID'), username, display_name: name, avatar_color: color, followers: 300 + (this.n * 731) % 9000, bio: '', stage_id: null, tags: [], owner_id: null, source, custom_fields: { email: '', phone: '', notes: '' }, triage: 'pending', created_at: this.iso(), last_activity_at: this.iso() };
    this.db.contacts.push(c);
    this.out('contact.created', `@${username}`);
    return c;
  }
  newComment(keyword: boolean) {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'comment');
    const cm: Comment = { id: nid('cm'), post_id: 'p_1', contact_id: c.id, text: keyword ? 'MENU please!' : 'these look amazing, do you cater?', created_at: this.iso(), handled_by_rule: null, private_reply_sent_at: null, public_reply: null };
    this.db.comments.push(cm);
    const e: CrmEvent = { type: 'comment.received', comment_id: cm.id, post_id: 'p_1', at: this.iso() };
    this.log(e); this.runAutomations(e); this.emit();
  }
  nativeAppSend(threadId: ID) {
    const m = this.pushOut(threadId, 'Replying from my phone: yes, we can do that.', 'native_app');
    m.sent_by = this.meId;
    this.thread(threadId).ai_paused = true;
    this.emit();
  }
  advanceClock(hours: number) { this.offset += hours * 3600_000; this.tick(); this.emit(); }
  bioDM() {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'link_in_bio');
    const t = this.newThread(c, 'link_in_bio'); t.bio_ref = 'bio_tasting';
    const block = this.page().blocks.find(b => b.type === 'dm');
    const r = this.daily(); r.dms++; if (block) r.clicks[block.id] = (r.clicks[block.id] ?? 0) + 1;
    const m = this.inbound(t, "Hi! I found you through your bio link. I'd love to book a tasting.");
    const e: CrmEvent = { type: 'bio.dm', thread_id: t.id, message_id: m.id, ref: 'bio_tasting', at: this.iso() };
    this.log(e); if (!this.runAutomations(e)) this.onInbound(m); this.emit();
    return t.id;
  }
  websiteChat() {
    const p = this.person(); const c = this.newContact(p.u, p.name, p.color, 'website');
    const t = this.newThread(c, 'website'); t.bio_ref = 'site_chat';
    const m = this.inbound(t, 'Hi, I came from your website. Do you do wedding cakes? How much for 80 guests?');
    const e: CrmEvent = { type: 'message.received', thread_id: t.id, message_id: m.id, at: this.iso() };
    this.log(e); if (!this.runAutomations(e)) this.onInbound(m); this.emit();
    return t.id;
  }
  bookMeeting(threadId: ID) {
    const t = this.thread(threadId); const c = this.contact(t.contact_id);
    const cal = this.integration('calendly');
    if (!cal) return false;
    const start = new Date(this.now() + 3 * 86400_000); start.setUTCHours(16, 0, 0, 0);
    this.db.meetings.push({ id: nid('mt'), contact_id: c.id, title: cal.settings.event ?? 'Meeting', starts_at: start.toISOString(), status: 'booked', created_at: this.iso() });
    if (!c.tags.includes('tasting-booked')) c.tags = [...c.tags, 'tasting-booked'];
    this.db.tasks.push({ id: nid('tk'), org_id: 'org_1', contact_id: c.id, thread_id: t.id, title: `Prepare for ${c.display_name.split(' ')[0]}'s tasting`, due_at: new Date(start.getTime() - 3600_000).toISOString(), done_at: null, owner_id: c.owner_id, source: 'automation' });
    this.out('meeting.booked', `${c.display_name}, ${start.toUTCString().slice(0, 16)}`);
    this.emit(); return true;
  }
  replyToBroadcast(stop = false) {
    const last = [...this.db.messages].reverse().find(m => m.source === 'broadcast');
    if (!last) return null;
    this.contactSays(last.thread_id, stop ? 'STOP' : 'Yes please! Could I get a slot at 11?');
    return last.thread_id;
  }
  failNextSend(on: boolean) { this.failNext = on; this.emit(); }
  viewAs(userId: ID) { this.meId = userId; this.emit(); }
  reset() { this.growth.reset(); this.quizzes.reset(); this.studio.reset(); this.replied.clear(); this.fired.clear(); this.db = clone(fixtures) as unknown as Db; this.offset = 0; this.started = Date.now(); this.failNext = false; this.meId = 'u_1'; this.emit(); }
}

export const crm = new MockCrm();
export { replyWindow, privateReply };

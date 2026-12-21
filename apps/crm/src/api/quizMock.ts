// In-memory quiz funnel engine. The real backend implements the same QuizApi: the public endpoints
// (view, start, answer, complete, ctaClick) take no login and validate everything; complete() writes
// the contact through the same path as link-in-bio forms and queues the follow-up emails.
import type { Role } from './types';
import {
  defaultEmails, diagnose, draftFromBrief, renderEmail, score, stats, validateQuiz,
  type Brief, type CrmInsights, type Quiz, type QuizDaily, type QuizOutcome, type QuizResponse, type QuizSource, type QuizStats, type TemplateKey,
} from './quiz';

type ID = string;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const wait = <T,>(v: T, ms = 120) => new Promise<T>(r => setTimeout(() => r(v), ms));
const DAY = 86400000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface CaptureInput {
  quiz: Quiz; outcome: QuizOutcome; name: string; email: string; username: string; phone: string;
  fields: Record<string, string>; tags: string[]; source: QuizSource; diagnosis: string;
}
export interface QuizHost {
  now(): number; emit(): void; role(): Role;
  capture(i: CaptureInput): { contact_id: ID; created: boolean; linked: boolean };
  dealState(contactId: ID): { stage_id: ID | null; kind: 'open' | 'won' | 'lost' | null; value_cents: number };
  contactLabel(contactId: ID): { name: string; username: string } | null;
  insights(): CrmInsights;
  addBioLink(label: string, url: string): void;
  addCommentFlow(name: string, keyword: string, text: string): ID;
}
export interface QuizRow { quiz: Quiz; views: number; completes: number; leads: number; won_cents: number; rate: number | null; issues: string[] }
export interface ResponseRow { response: QuizResponse; outcome: QuizOutcome | null; contact: { id: ID; name: string; username: string } | null; stage_id: ID | null; stage_kind: 'open' | 'won' | 'lost' | null }
export interface PublicResult { response_id: ID; outcome: QuizOutcome; result: NonNullable<QuizResponse['result']>; contact_id: ID; created: boolean }

export interface QuizApi {
  list(): Promise<QuizRow[]>;
  get(id: ID): Promise<Quiz | null>;
  bySlug(slug: string, preview?: boolean): Promise<Quiz | null>;
  create(q: Quiz): Promise<ID>;
  save(q: Quiz): Promise<void>;
  duplicate(id: ID): Promise<ID>;
  remove(id: ID): Promise<void>;
  setStatus(id: ID, status: Quiz['status']): Promise<string[]>;
  insights(): Promise<CrmInsights>;
  draft(template: TemplateKey, brief: Brief): Promise<Quiz>;
  dashboard(id: ID, days: number): Promise<QuizStats>;
  responses(id: ID): Promise<ResponseRow[]>;
  forContact(contactId: ID): Promise<{ quiz: Quiz; row: ResponseRow }[]>;
  previewEmail(quizId: ID, emailId: ID, responseId?: ID): Promise<{ subject: string; body: string; to: string }>;
  // Public (no login)
  view(quizId: ID, source: QuizSource): void;
  start(quizId: ID, source: QuizSource): Promise<ID>;
  answer(responseId: ID, questionId: ID, optionIds: ID[]): Promise<void>;
  complete(responseId: ID, input: { name: string; email: string; username: string; phone: string; consent: boolean }): Promise<PublicResult>;
  ctaClick(responseId: ID): void;
  // Sharing
  shareToBio(id: ID): Promise<void>;
  shareViaComment(id: ID, keyword: string): Promise<ID>;
  // Simulator
  simulateTaker(id?: ID): Promise<ResponseRow | null>;
}

// Deterministic randomness for seeded history.
function rng(seed: number) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
const FIRST = ['Maya', 'Jordan', 'Priya', 'Sam', 'Elena', 'Chris', 'Aisha', 'Tom', 'Grace', 'Leo', 'Nadia', 'Ben', 'Hana', 'Diego', 'Ruth', 'Kofi', 'Ivy', 'Omar', 'Tess', 'Noah'];
const LAST = ['Reyes', 'Kim', 'Patel', 'Novak', 'Hughes', 'Okafor', 'Silva', 'Chen', 'Moreau', 'Brooks', 'Haddad', 'Lund'];

export class QuizMock implements QuizApi {
  private quizzes: Quiz[] = [];
  private rs: QuizResponse[] = [];
  private daily: QuizDaily[] = [];
  private seq = 0;
  private sim = 0;
  private host: QuizHost;
  constructor(host: QuizHost) { this.host = host; this.seed(); }
  reset() { this.seq = 0; this.sim = 0; this.seed(); }

  private iso(add = 0) { return new Date(this.host.now() + add).toISOString(); }
  private id(p: string) { return `${p}_${++this.seq}`; }
  private admin() { if (!['owner', 'admin'].includes(this.host.role())) throw new Error('Only owners and admins can change quizzes.'); }
  private quiz(id: ID) { const q = this.quizzes.find(x => x.id === id); if (!q) throw new Error('That quiz no longer exists.'); return q; }
  private resp(id: ID) { const r = this.rs.find(x => x.id === id); if (!r) throw new Error('This quiz session expired. Start again.'); return r; }
  private day(ms = this.host.now()) { return new Date(ms).toISOString().slice(0, 10); }
  private stageOf = (r: QuizResponse) => r.contact_id ? this.host.dealState(r.contact_id) : { stage_id: r.seed_stage ?? null, kind: (r.seed_stage === 'st_won' ? 'won' : r.seed_stage === 'st_lost' ? 'lost' : r.seed_stage ? 'open' : null) as 'open' | 'won' | 'lost' | null, value_cents: r.seed_stage === 'st_won' ? (this.quizzes.find(q => q.id === r.quiz_id)?.outcomes.find(o => o.id === r.outcome_id)?.value_cents ?? 0) : 0 };
  private row(r: QuizResponse): ResponseRow {
    const q = this.quizzes.find(x => x.id === r.quiz_id);
    const s = this.stageOf(r);
    const c = r.contact_id ? this.host.contactLabel(r.contact_id) : null;
    return { response: r, outcome: q?.outcomes.find(o => o.id === r.outcome_id) ?? null, contact: c && r.contact_id ? { id: r.contact_id, ...c } : null, stage_id: s.stage_id, stage_kind: s.kind };
  }
  private queueEmails(q: Quiz, r: QuizResponse, at: number) {
    r.emails = q.emails.filter(e => e.enabled && (!e.outcome_id || e.outcome_id === r.outcome_id))
      .map(e => ({ email_id: e.id, send_at: new Date(at + e.delay_h * 3600000).toISOString(), sent_at: null, opened_at: null, clicked_at: null }));
  }

  // ---------- Reads
  async list(): Promise<QuizRow[]> {
    const now = this.host.now();
    return wait(clone(this.quizzes.map(q => {
      const s = stats(q, this.rs, this.daily, this.stageOf, 30, now);
      return { quiz: q, views: s.views, completes: s.completes, leads: s.captured, won_cents: s.won_cents, rate: s.views ? s.completes / s.views : null, issues: validateQuiz(q) };
    })));
  }
  async get(id: ID) { return wait(clone(this.quizzes.find(q => q.id === id) ?? null)); }
  async bySlug(slug: string, preview = false) {
    const q = this.quizzes.find(x => x.slug === slug);
    return wait(clone(q && (preview || q.status === 'live') ? q : null), 60);
  }
  async insights() { return wait(clone(this.host.insights()), 300); }
  async draft(template: TemplateKey, brief: Brief) { this.admin(); return wait(draftFromBrief(template, brief, this.host.insights(), this.iso()), 900); }
  async dashboard(id: ID, days: number) { return wait(clone(stats(this.quiz(id), this.rs, this.daily, this.stageOf, days, this.host.now()))); }
  async responses(id: ID) {
    return wait(clone(this.rs.filter(r => r.quiz_id === id && r.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!)).map(r => this.row(r))));
  }
  async forContact(contactId: ID) {
    return wait(clone(this.rs.filter(r => r.contact_id === contactId && r.completed_at).map(r => ({ quiz: this.quiz(r.quiz_id), row: this.row(r) }))));
  }
  async previewEmail(quizId: ID, emailId: ID, responseId?: ID) {
    const q = this.quiz(quizId); const e = q.emails.find(x => x.id === emailId);
    if (!e) throw new Error('That email was removed.');
    const r = responseId ? this.resp(responseId) : this.rs.filter(x => x.quiz_id === quizId && x.captured && (!e.outcome_id || x.outcome_id === e.outcome_id)).at(-1);
    const sample = r ?? { name: 'Alex Sample', email: 'alex@example.com', outcome_id: e.outcome_id ?? q.outcomes[0]?.id, result: null };
    return wait({ ...renderEmail(e, q, sample), to: sample.email ?? '' });
  }

  // ---------- Editing
  private check(q: Quiz) {
    if (!q.name.trim()) throw new Error('Give the quiz a name.');
    if (!/^[a-z0-9-]{3,40}$/.test(q.slug)) throw new Error('The link needs 3 to 40 lowercase letters, numbers or dashes.');
    if (this.quizzes.some(x => x.slug === q.slug && x.id !== q.id)) throw new Error(`Another quiz already uses /q/${q.slug}.`);
    if (q.status === 'live') { const issues = validateQuiz(q); if (issues.length) throw new Error(issues[0]); }
  }
  async create(q: Quiz) {
    this.admin();
    const nq: Quiz = { ...clone(q), id: this.id('qz'), status: 'draft', created_at: this.iso(), updated_at: this.iso(), published_at: null };
    let n = 2; const base = nq.slug; while (this.quizzes.some(x => x.slug === nq.slug)) nq.slug = `${base}-${n++}`;
    this.check(nq); this.quizzes.unshift(nq); this.host.emit(); return wait(nq.id);
  }
  async save(q: Quiz) {
    this.admin(); this.check(q);
    const i = this.quizzes.findIndex(x => x.id === q.id); if (i < 0) throw new Error('That quiz no longer exists.');
    this.quizzes[i] = { ...clone(q), updated_at: this.iso() }; this.host.emit(); return wait(undefined);
  }
  async duplicate(id: ID) { const q = this.quiz(id); return this.create({ ...clone(q), name: `${q.name} (copy)`, slug: `${q.slug}-copy` }); }
  async remove(id: ID) { this.admin(); this.quizzes = this.quizzes.filter(q => q.id !== id); this.host.emit(); return wait(undefined); }
  async setStatus(id: ID, status: Quiz['status']) {
    this.admin(); const q = this.quiz(id);
    if (status === 'live') { const issues = validateQuiz(q); if (issues.length) return wait(issues); q.published_at = this.iso(); }
    q.status = status; q.updated_at = this.iso(); this.host.emit(); return wait([] as string[]);
  }

  // ---------- Public endpoints
  view(quizId: ID, source: QuizSource) {
    const day = this.day(); let d = this.daily.find(x => x.quiz_id === quizId && x.day === day);
    if (!d) { d = { quiz_id: quizId, day, views: 0, by_source: {} }; this.daily.push(d); }
    d.views++; d.by_source[source] = (d.by_source[source] ?? 0) + 1; this.host.emit();
  }
  async start(quizId: ID, source: QuizSource) {
    const q = this.quiz(quizId); if (q.status !== 'live') throw new Error('This quiz is not taking answers right now.');
    const r: QuizResponse = { id: this.id('qr'), quiz_id: quizId, source, started_at: this.iso(), completed_at: null, reached: 0, answers: {}, captured: false, name: '', email: '', username: '', phone: '', scores: {}, outcome_id: null, result: null, contact_id: null, cta_clicked_at: null, emails: [] };
    this.rs.push(r); this.host.emit(); return wait(r.id, 40);
  }
  async answer(responseId: ID, questionId: ID, optionIds: ID[]) {
    const r = this.resp(responseId); const q = this.quiz(r.quiz_id);
    const i = q.questions.findIndex(x => x.id === questionId); const qu = q.questions[i];
    if (!qu) throw new Error('That question changed. Reload the quiz.');
    const valid = optionIds.filter(o => qu.options.some(x => x.id === o));
    if (!valid.length) throw new Error('Pick an answer to continue.');
    r.answers[questionId] = qu.kind === 'single' ? valid.slice(0, 1) : valid;
    r.reached = Math.max(r.reached, i + 1); this.host.emit(); return wait(undefined, 40);
  }
  async complete(responseId: ID, input: { name: string; email: string; username: string; phone: string; consent: boolean }): Promise<PublicResult> {
    const r = this.resp(responseId); const q = this.quiz(r.quiz_id);
    if (r.completed_at && r.result) throw new Error('These results were already sent.');
    if (q.questions.some(qu => !r.answers[qu.id]?.length)) throw new Error('Answer every question first.');
    const email = input.email.trim().toLowerCase();
    if (!EMAIL.test(email)) throw new Error('Check your email address.');
    const username = input.username.trim().replace(/^@/, '').toLowerCase();
    if (username && !/^[a-z0-9._]{1,30}$/.test(username)) throw new Error('That Instagram username has characters Instagram does not allow.');
    if (q.capture.ask_name && !input.name.trim()) throw new Error('Add your first name so we know what to call you.');
    if (!input.consent) throw new Error('Tick the box so we can email your results.');
    const { scores, outcome_id } = score(q, r.answers);
    const outcome = q.outcomes.find(o => o.id === outcome_id)!;
    const name = input.name.trim() || email.split('@')[0];
    const result = diagnose(q, r.answers, name, outcome.id);
    const fields: Record<string, string> = {}; const tags = new Set<string>([q.crm.tag, outcome.tag].filter(Boolean));
    for (const qu of q.questions) for (const oid of r.answers[qu.id] ?? []) {
      const op = qu.options.find(o => o.id === oid); if (!op) continue;
      if (qu.field) fields[qu.field] = op.value ?? op.label;
      if (op.tag) tags.add(op.tag);
    }
    const cap = this.host.capture({ quiz: q, outcome, name, email, username, phone: input.phone.trim(), fields, tags: [...tags], source: r.source, diagnosis: [result.headline, result.intro].join(' ') });
    Object.assign(r, { completed_at: this.iso(), captured: true, name, email, username, phone: input.phone.trim(), scores, outcome_id, result, contact_id: cap.contact_id });
    this.queueEmails(q, r, this.host.now());
    this.tick();
    this.host.emit();
    return wait(clone({ response_id: r.id, outcome, result, contact_id: cap.contact_id, created: cap.created }), 700);
  }
  ctaClick(responseId: ID) { const r = this.rs.find(x => x.id === responseId); if (r && !r.cta_clicked_at) { r.cta_clicked_at = this.iso(); this.host.emit(); } }

  // ---------- Sharing
  async shareToBio(id: ID) { this.admin(); const q = this.quiz(id); this.host.addBioLink(q.landing.cta || 'Take the quiz', `https://igcrm.example/q/${q.slug}?src=bio`); this.host.emit(); return wait(undefined); }
  async shareViaComment(id: ID, keyword: string) {
    this.admin(); const q = this.quiz(id); const k = keyword.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,20}$/.test(k)) throw new Error('Use one word, 2 to 20 letters or numbers.');
    const aid = this.host.addCommentFlow(`Comment ${k} → ${q.name}`, k, `Here's the quiz! It takes 2 minutes: https://igcrm.example/q/${q.slug}?src=comment`);
    this.host.emit(); return wait(aid);
  }

  /** Follow-up emails go out when their time comes (the backend runs this on a queue). */
  tick() {
    const now = this.host.now(); let changed = false;
    for (const r of this.rs) for (const s of r.emails) if (!s.sent_at && Date.parse(s.send_at) <= now) { s.sent_at = new Date(now).toISOString(); changed = true; }
    return changed;
  }

  // ---------- Simulator: someone takes the live quiz from start to finish
  async simulateTaker(id?: ID) {
    const q = id ? this.quiz(id) : this.quizzes.find(x => x.status === 'live');
    if (!q || q.status !== 'live') return wait(null);
    const rnd = rng(++this.sim * 7919 + 13);
    const src: QuizSource[] = ['bio', 'story', 'comment', 'dm'];
    const source = src[Math.floor(rnd() * src.length)];
    this.view(q.id, source);
    const rid = await this.start(q.id, source);
    for (const qu of q.questions) {
      const pick = qu.options[Math.floor(rnd() * qu.options.length)];
      await this.answer(rid, qu.id, qu.kind === 'multi' && rnd() > 0.5 ? [pick.id, qu.options[(qu.options.indexOf(pick) + 1) % qu.options.length].id] : [pick.id]);
    }
    const f = FIRST[(this.sim * 3) % FIRST.length]; const l = LAST[(this.sim * 5) % LAST.length];
    const username = `${f}.${l}${this.sim}`.toLowerCase();
    await this.complete(rid, { name: `${f} ${l}`, email: `${username.replace(/\./g, '')}@example.com`, username, phone: '', consent: true });
    return wait(clone(this.row(this.resp(rid))));
  }

  // ---------- Seed: one live quiz with two weeks of history, one generated draft
  private seed() {
    this.quizzes = []; this.rs = []; this.daily = [];
    const now = this.host.now();
    const live = cakeQuiz(new Date(now - 20 * DAY).toISOString());
    this.quizzes.push(live);
    const ins: CrmInsights = { contacts: 0, top_questions: [{ topic: 'price', count: 9, example: 'How much is a 2 tier?' }], top_sources: [], event_types: [], median_budget: null, avg_won_cents: 45000, best_hook: null };
    const d = draftFromBrief('qualifier', { offer: 'a custom birthday cake', audience: 'parents planning a party', items: '', goal: 'dm', link: 'https://igcrm.example/yourbrand', tone: 'playful' }, ins, new Date(now - 2 * DAY).toISOString());
    d.id = 'qz_birthday'; d.slug = 'birthday-fit'; d.name = 'Is a custom birthday cake right for you?';
    this.quizzes.push(d);

    const rnd = rng(42);
    const stages = ['st_new', 'st_new', 'st_new', 'st_new', 'st_qual', 'st_qual', 'st_qual', 'st_prop', 'st_prop', 'st_won', 'st_won', 'st_lost'];
    const srcW: [QuizSource, number][] = [['bio', 0.38], ['story', 0.24], ['comment', 0.18], ['dm', 0.08], ['ad', 0.12]];
    const pickSrc = () => { let x = rnd(); for (const [s, w] of srcW) { if ((x -= w) <= 0) return s; } return 'bio' as QuizSource; };
    for (let dayN = 13; dayN >= 0; dayN--) {
      const dayStart = Date.parse(new Date(now - dayN * DAY).toISOString().slice(0, 10));
      const views = 38 + Math.floor(rnd() * 30) + (dayN < 5 ? 14 : 0);
      const row: QuizDaily = { quiz_id: live.id, day: new Date(dayStart).toISOString().slice(0, 10), views: 0, by_source: {} };
      for (let v = 0; v < views; v++) {
        const s = pickSrc(); row.views++; row.by_source[s] = (row.by_source[s] ?? 0) + 1;
        if (rnd() > 0.58) continue; // didn't start
        const at = Math.min(now - 60000, dayStart + Math.floor(rnd() * DAY));
        const r: QuizResponse = { id: this.id('qr'), quiz_id: live.id, source: s, started_at: new Date(at).toISOString(), completed_at: null, reached: 0, answers: {}, captured: false, name: '', email: '', username: '', phone: '', scores: {}, outcome_id: null, result: null, contact_id: null, cta_clicked_at: null, emails: [] };
        let quit = false;
        live.questions.forEach((qu, i) => {
          if (quit) return;
          const dropChance = [0.06, 0.03, 0.09, 0.07, 0.03, 0.02, 0.02][i] ?? 0.03;
          if (rnd() < dropChance) { quit = true; return; }
          const bias = s === 'ad' ? 0 : Math.floor(rnd() * qu.options.length);
          const pick = qu.options[(bias + (rnd() > 0.7 ? 1 : 0)) % qu.options.length];
          r.answers[qu.id] = qu.kind === 'multi' && rnd() > 0.6 ? [pick.id, qu.options[(qu.options.indexOf(pick) + 2) % qu.options.length].id] : [pick.id];
          r.reached = i + 1;
        });
        this.rs.push(r);
        if (quit) continue;
        if (rnd() < 0.12) { r.reached = live.questions.length; continue; } // saw the capture screen, left
        const f = FIRST[Math.floor(rnd() * FIRST.length)]; const l = LAST[Math.floor(rnd() * LAST.length)];
        const { scores, outcome_id } = score(live, r.answers);
        const done = at + 90000 + Math.floor(rnd() * 120000);
        Object.assign(r, { completed_at: new Date(Math.min(now - 30000, done)).toISOString(), captured: true, name: `${f} ${l}`, email: `${f}.${l}${Math.floor(rnd() * 90)}@example.com`.toLowerCase(), username: rnd() > 0.3 ? `${f}${l}`.toLowerCase() : '', scores, outcome_id });
        r.result = diagnose(live, r.answers, r.name, outcome_id!);
        const age = (now - at) / DAY;
        r.seed_stage = age < 1.5 ? 'st_new' : stages[Math.floor(rnd() * stages.length)];
        if (rnd() < 0.34) r.cta_clicked_at = new Date(Date.parse(r.completed_at!) + 20000).toISOString();
        this.queueEmails(live, r, Date.parse(r.completed_at!));
        for (const e of r.emails) if (Date.parse(e.send_at) <= now) { e.sent_at = e.send_at; if (rnd() < 0.58) { e.opened_at = new Date(Date.parse(e.send_at) + 3600000).toISOString(); if (rnd() < 0.3) e.clicked_at = e.opened_at; } }
      }
      this.daily.push(row);
    }
  }
}

// The seeded live quiz, written the way the bakery would.
function cakeQuiz(at: string): Quiz {
  const O = { classic: 'o_classic', naked: 'o_naked', dessert: 'o_dessert', micro: 'o_micro' };
  const op = (id: string, label: string, emoji: string, points: Record<string, number>, insight: string, extra: object = {}) => ({ id, label, emoji, points, insight, ...extra });
  const q: Quiz = {
    id: 'qz_cake', name: 'Which wedding cake fits your day?', slug: 'wedding-cake-quiz', status: 'live', theme: 'warm', accent: '#B4532A',
    landing: { eyebrow: 'Free 90-second quiz for couples', headline: 'Which wedding cake fits your day?', sub: "Answer 7 quick questions. Get a cake matched to your guest list, style and budget, with a price range and what to do next.", bullets: ['Matched to your guest count and budget', 'A price range before you ever enquire', 'Priority tasting slots for quiz takers'], cta: 'Find my cake', time_note: '7 questions · about 90 seconds' },
    questions: [
      { id: 'q_guests', text: 'How many guests are you expecting?', help: '', kind: 'single', field: null, options: [
        op('a_g1', 'Just us, under 20', '🤍', { [O.micro]: 3 }, 'With under 20 guests, one beautiful small cake beats a big one nobody finishes.'),
        op('a_g2', '20 to 60', '🥂', { [O.naked]: 2, [O.dessert]: 1 }, 'At 20 to 60 guests, a 2 to 3 tier naked cake feeds everyone without waste.'),
        op('a_g3', '60 to 150', '💐', { [O.classic]: 2, [O.naked]: 1, [O.dessert]: 1 }, 'For 60 to 150 guests, a tiered cake gives you the moment and the portions.'),
        op('a_g4', '150 or more', '🎉', { [O.classic]: 3, [O.dessert]: 2 }, 'With 150+ guests, a display cake plus a kitchen cake keeps the look grand and the cost per slice down.'),
      ] },
      { id: 'q_vibe', text: 'Pick the vibe of your day', help: 'Go with your gut.', kind: 'single', field: null, options: [
        op('a_v1', 'Black tie and timeless', '🕯️', { [O.classic]: 3 }, 'A black-tie day calls for clean tiers and sharp finishes.'),
        op('a_v2', 'Garden, boho, outdoors', '🌿', { [O.naked]: 3 }, 'Garden and boho weddings suit a naked cake dressed with fresh flowers.'),
        op('a_v3', 'A party that goes all night', '🪩', { [O.dessert]: 3 }, 'A party crowd grazes all night, which is exactly what a dessert table is for.'),
        op('a_v4', 'Small, cosy, just our people', '🏡', { [O.micro]: 3 }, 'For an intimate day, a small statement cake keeps the focus on you two.'),
      ] },
      { id: 'q_flavour', text: 'Which flavours make you happiest?', help: 'Pick as many as you like.', kind: 'multi', field: null, options: [
        op('a_f1', 'Vanilla bean and berries', '🍓', { [O.naked]: 1 }, 'Vanilla and berries are our most-loved naked cake pairing.'),
        op('a_f2', 'Chocolate and salted caramel', '🍫', { [O.classic]: 1, [O.dessert]: 1 }, 'Chocolate and salted caramel holds up beautifully in tall tiers.'),
        op('a_f3', 'Lemon and elderflower', '🍋', { [O.naked]: 1, [O.micro]: 1 }, 'Lemon and elderflower is light and perfect for a warm day.'),
        op('a_f4', 'Something unexpected', '✨', { [O.dessert]: 2 }, 'You like surprises, and a dessert table lets you try five flavours at once.'),
      ] },
      { id: 'q_budget', text: "What's your cake budget?", help: 'This stays between us. It helps us suggest something realistic.', kind: 'single', field: 'budget', options: [
        op('a_b1', 'Under $300', '', { [O.micro]: 3 }, 'Under $300 gets you a showstopping small cake, done properly.', { value: '250' }),
        op('a_b2', '$300 to $800', '', { [O.naked]: 2, [O.micro]: 1 }, 'A $300 to $800 budget is the sweet spot for a 2 to 3 tier naked cake.', { value: '550' }),
        op('a_b3', '$800 to $1,500', '', { [O.dessert]: 2, [O.classic]: 1 }, '$800 to $1,500 covers a full dessert table or a classic 3 tier.', { value: '1150' }),
        op('a_b4', 'Over $1,500', '', { [O.classic]: 3 }, 'Over $1,500 opens up 4 to 5 tiers, sugar flowers and a kitchen cake.', { value: '2000' }),
      ] },
      { id: 'q_when', text: "When's the wedding?", help: '', kind: 'single', field: null, options: [
        op('a_w1', 'In the next 3 months', '⏰', {}, "Your date is close, so we've flagged you for a tasting this week.", { tag: 'hot-date' }),
        op('a_w2', '3 to 6 months away', '', {}, '3 to 6 months out is the ideal time to book a tasting.'),
        op('a_w3', '6 to 12 months away', '', {}, "You're nicely early. Popular dates go first, so hold yours with a deposit."),
        op('a_w4', 'No date yet', '', {}, "No date yet? We'll send ideas and pricing so you're ready when you are."),
      ] },
      { id: 'q_matters', text: 'What matters most to you?', help: '', kind: 'single', field: null, options: [
        op('a_m1', 'A showstopper for photos', '📸', { [O.classic]: 2 }, 'You want the photo moment, and tiers deliver it.'),
        op('a_m2', 'Taste above everything', '😋', { [O.naked]: 1, [O.micro]: 1 }, 'Taste first: less fondant, more cake.'),
        op('a_m3', 'Something for everyone', '🧁', { [O.dessert]: 3 }, 'Something for everyone is the whole point of a dessert table.'),
        op('a_m4', 'Easy and stress free', '😌', { [O.micro]: 1, [O.dessert]: 1 }, 'Stress free: we deliver, set up and clear away.'),
      ] },
      { id: 'q_tasting', text: 'Have you had a tasting with us before?', help: '', kind: 'single', field: null, options: [
        op('a_t1', 'Yes, we loved it', '💛', {}, 'Welcome back. We already know your favourites.'),
        op('a_t2', 'No, this is our first time', '', {}, 'First time with us? Tastings are free for quiz takers this month.'),
        op('a_t3', 'Just browsing for now', '', {}, ''),
      ] },
    ],
    outcomes: [
      { id: O.classic, title: 'The Classic Tiered Showpiece', headline: '{first_name}, you need a showpiece', summary: 'Your day is big, elegant and built for photos. A 3 to 5 tier cake with clean finishes and sugar flowers will be the centre of the room.', next_steps: ['Book a tasting to pick flavours for each tier.', 'Send us your venue so we can plan delivery and set up.', 'Hold your date with a 25% deposit.'], cta: { label: 'Book a free tasting', kind: 'booking', url: '' }, tag: 'cake-classic', value_cents: 140000, color: '#B4532A' },
      { id: O.naked, title: 'The Naked & Floral Cake', headline: '{first_name}, you are naked cake people', summary: 'Relaxed, natural and all about flavour. A semi-naked cake dressed with fresh flowers from your florist fits your day perfectly.', next_steps: ['Tell us your florist so we can match the flowers.', 'Book a tasting for your favourite flavours.'], cta: { label: 'Book a free tasting', kind: 'booking', url: '' }, tag: 'cake-naked', value_cents: 65000, color: '#2B8A3E' },
      { id: O.dessert, title: 'The Dessert Table', headline: '{first_name}, skip the cake. Go for the table.', summary: 'Your crowd wants to graze and dance. A dessert table with a small cutting cake, tarts, macarons and mini cheesecakes keeps everyone happy.', next_steps: ['DM us your guest count and we will send three table layouts.', 'Pick 5 to 7 treats at your tasting.'], cta: { label: 'DM us your date', kind: 'dm', url: '' }, tag: 'cake-dessert-table', value_cents: 110000, color: '#7048E8' },
      { id: O.micro, title: 'The Micro Cake', headline: '{first_name}, small but unforgettable', summary: 'An intimate day deserves a small cake with big detail: one or two tiers, your flavours, and a finish nobody forgets.', next_steps: ['DM us a photo you love.', 'We can usually do micro cakes with 2 weeks notice.'], cta: { label: 'DM us a photo you love', kind: 'dm', url: '' }, tag: 'cake-micro', value_cents: 28000, color: '#C2255C' },
    ],
    capture: { title: 'Your cake is ready. Where should we send it?', sub: "You'll see your match on the next screen, and we'll email the full write-up with prices.", ask_name: true, ask_ig: true, ask_phone: false, consent: 'Email me my results and a few planning tips. Unsubscribe any time.', button: 'Show my cake' },
    ai: { personalize: true, tone: 'warm' },
    crm: { tag: 'wedding-quiz', stage_id: 'st_new', create_deal: true, follow_up_task: true, task_hours: 4, notify_slack: true, assign: 'round_robin' },
    emails: [],
    generated_from: null, created_at: at, updated_at: at, published_at: at,
  };
  q.emails = defaultEmails(q, 'wedding cakes').map((e, i) => ({ ...e, id: `e_cake_${i}` }));
  q.emails[1].subject = 'How much does a wedding cake really cost?';
  q.emails[3].enabled = true; q.emails[3].subject = 'Real showpiece cakes from this season';
  return q;
}

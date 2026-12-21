// Quiz funnels: landing page -> questions -> capture -> personalized results page -> follow-up emails.
// Every finished quiz becomes (or updates) a contact with their answers, a tag, a deal sized by the
// outcome, a follow-up for the team and a `quiz.completed` event that flows can start from.
// The written diagnosis below is assembled from the answers' insight lines; the real backend sends the
// same inputs (answers, outcome, brand voice, what has converted before) to Claude and stores the text.
type ISO = string;
type ID = string;

export type QuizTheme = 'clean' | 'warm' | 'bold' | 'dark';
export type QuizSource = 'bio' | 'story' | 'dm' | 'ad' | 'comment' | 'direct';
export const SOURCES: QuizSource[] = ['bio', 'story', 'dm', 'comment', 'ad', 'direct'];
export const SOURCE_LABEL: Record<QuizSource, string> = { bio: 'Link in bio', story: 'Story link', dm: 'Sent in a DM', comment: 'Comment keyword', ad: 'Ad', direct: 'Direct / other' };

export interface QuizOption {
  id: ID; label: string; emoji: string;
  points: Record<ID, number>;   // outcome id -> points
  insight: string;              // one line the results page uses when this was picked
  value?: string;               // saved to the question's field
  tag?: string;                 // extra tag, e.g. "hot-date"
}
export interface QuizQuestion { id: ID; text: string; help: string; kind: 'single' | 'multi'; field: string | null; options: QuizOption[] }
export interface QuizCta { label: string; kind: 'booking' | 'dm' | 'link'; url: string }
export interface QuizOutcome {
  id: ID; title: string; headline: string; summary: string; next_steps: string[];
  cta: QuizCta; tag: string; value_cents: number; color: string;
}
export interface QuizEmail { id: ID; outcome_id: ID | null; delay_h: number; subject: string; body: string; enabled: boolean }
export interface Quiz {
  id: ID; name: string; slug: string; status: 'draft' | 'live' | 'paused';
  theme: QuizTheme; accent: string;
  landing: { eyebrow: string; headline: string; sub: string; bullets: string[]; cta: string; time_note: string };
  questions: QuizQuestion[];
  outcomes: QuizOutcome[];
  capture: { title: string; sub: string; ask_name: boolean; ask_ig: boolean; ask_phone: boolean; consent: string; button: string };
  ai: { personalize: boolean; tone: 'warm' | 'direct' | 'playful' };
  crm: { tag: string; stage_id: ID | null; create_deal: boolean; follow_up_task: boolean; task_hours: number; notify_slack: boolean; assign: 'round_robin' | 'none' };
  emails: QuizEmail[];
  generated_from?: { template: TemplateKey; brief: Brief; reasons: string[] } | null;
  created_at: ISO; updated_at: ISO; published_at: ISO | null;
}
export interface QuizEmailSend { email_id: ID; send_at: ISO; sent_at: ISO | null; opened_at: ISO | null; clicked_at: ISO | null }
export interface QuizResponse {
  id: ID; quiz_id: ID; source: QuizSource; started_at: ISO; completed_at: ISO | null;
  reached: number;                         // questions answered, for drop-off
  answers: Record<ID, ID[]>;               // question id -> option ids
  captured: boolean; name: string; email: string; username: string; phone: string;
  scores: Record<ID, number>; outcome_id: ID | null;
  result: Diagnosis | null;
  contact_id: ID | null;
  seed_stage?: ID | null;                  // historical rows: where the lead ended up
  cta_clicked_at: ISO | null;
  emails: QuizEmailSend[];
}
export interface QuizDaily { quiz_id: ID; day: string; views: number; by_source: Partial<Record<QuizSource, number>> }

export interface Diagnosis { headline: string; intro: string; because: { q: string; a: string; why: string }[]; next_steps: string[]; written_by: 'ai' | 'template' }

// ---------- Scoring and the personalized result
export function score(q: Pick<Quiz, 'questions' | 'outcomes'>, answers: Record<ID, ID[]>) {
  const scores: Record<ID, number> = Object.fromEntries(q.outcomes.map(o => [o.id, 0]));
  for (const qu of q.questions) for (const oid of answers[qu.id] ?? []) {
    const op = qu.options.find(o => o.id === oid);
    for (const [k, v] of Object.entries(op?.points ?? {})) if (k in scores) scores[k] += v;
  }
  // Ties go to the outcome listed first, so the owner controls the default.
  let best = q.outcomes[0]?.id ?? null;
  for (const o of q.outcomes) if (best === null || scores[o.id] > scores[best]) best = o.id;
  return { scores, outcome_id: best };
}

const first = (name: string) => name.trim().split(/\s+/)[0] || 'there';
export const fill = (s: string, name: string) => s.replace(/\{first_name\}/g, first(name));
const TONE_OPEN: Record<Quiz['ai']['tone'], (n: string) => string> = {
  warm: n => `${n}, thank you for sharing all that. Here's what we'd do in your shoes.`,
  direct: n => `${n}, here's the short version.`,
  playful: n => `Okay ${n}, we've read the tea leaves (and your answers).`,
};

export function diagnose(q: Quiz, answers: Record<ID, ID[]>, name: string, outcomeId: ID): Diagnosis {
  const o = q.outcomes.find(x => x.id === outcomeId) ?? q.outcomes[0];
  const because: Diagnosis['because'] = [];
  for (const qu of q.questions) {
    const picked = (answers[qu.id] ?? []).map(id => qu.options.find(x => x.id === id)).filter((x): x is QuizOption => !!x);
    if (!picked.length) continue;
    const lead = [...picked].sort((a, b) => (b.points[o.id] ?? 0) - (a.points[o.id] ?? 0))[0];
    if (lead.insight) because.push({ q: qu.text, a: picked.map(p => p.label).join(', '), why: lead.insight });
  }
  // Lead with the answers that pushed hardest toward this outcome, then the rest.
  // Answers that carry a tag (like a close date) always make the cut: they change what happens next.
  const weight = (b: Diagnosis['because'][number]) => { const qu = q.questions.find(x => x.text === b.q); const ops = (qu ? answers[qu.id] ?? [] : []).map(id => qu!.options.find(x => x.id === id)); return Math.max(0, ...ops.map(x => (x?.points[o.id] ?? 0) + (x?.tag ? 10 : 0))); };
  because.sort((a, b) => weight(b) - weight(a));
  const intro = q.ai.personalize ? `${TONE_OPEN[q.ai.tone](first(name))} ${fill(o.summary, name)}` : fill(o.summary, name);
  return { headline: fill(o.headline, name), intro, because: because.slice(0, 4), next_steps: o.next_steps.map(s => fill(s, name)), written_by: q.ai.personalize ? 'ai' : 'template' };
}

// ---------- Validation before publishing
export function validateQuiz(q: Quiz): string[] {
  const out: string[] = [];
  if (!q.name.trim()) out.push('Give the quiz a name.');
  if (!/^[a-z0-9-]{3,40}$/.test(q.slug)) out.push('The link needs 3 to 40 lowercase letters, numbers or dashes.');
  if (!q.landing.headline.trim()) out.push('Add a headline to the landing page.');
  if (q.questions.length < 2) out.push('Add at least 2 questions.');
  if (q.questions.length > 12) out.push('Keep it to 12 questions or fewer. Completion drops fast after 10.');
  if (q.outcomes.length < 2) out.push('Add at least 2 results.');
  q.questions.forEach((qu, i) => {
    if (!qu.text.trim()) out.push(`Question ${i + 1} needs text.`);
    if (qu.options.length < 2) out.push(`Question ${i + 1} needs at least 2 answers.`);
    if (qu.options.some(o => !o.label.trim())) out.push(`Question ${i + 1} has an empty answer.`);
  });
  for (const o of q.outcomes) {
    if (!o.title.trim()) out.push('Every result needs a title.');
    if (o.cta.kind === 'link' && !/^https:\/\//.test(o.cta.url)) out.push(`"${o.title}" needs an https:// link for its button.`);
    const reachable = q.questions.some(qu => qu.options.some(op => (op.points[o.id] ?? 0) > 0));
    if (!reachable) out.push(`Nobody can get "${o.title}": no answer gives it points.`);
  }
  for (const e of q.emails) if (e.enabled && (!e.subject.trim() || !e.body.trim())) out.push('Every follow-up email needs a subject and a body.');
  return [...new Set(out)];
}

/** Where in the builder an issue from validateQuiz() gets fixed. */
export function issueTab(text: string): 'questions' | 'results' | 'emails' {
  if (/follow-up email/i.test(text)) return 'emails';
  if (/^Every result|link for its button|at least 2 results/i.test(text)) return 'results';
  return 'questions';
}
/** A one-click fix for the issues that have an obvious answer; null when a person has to decide. */
export function autoFix(q: Quiz, text: string): Quiz | null {
  const none = text.match(/^Nobody can get "(.*)": no answer gives it points\.$/);
  if (none) {
    const o = q.outcomes.find(x => x.title === none[1]);
    if (!o) return null;
    // Prefer an answer that points nowhere; otherwise share the busiest result's last answer.
    for (const qu of q.questions) {
      const op = qu.options.find(x => Object.values(x.points).every(v => !v));
      if (op) return { ...q, questions: q.questions.map(x => x.id !== qu.id ? x : { ...x, options: x.options.map(y => y.id === op.id ? { ...y, points: { [o.id]: 3 } } : y) }) };
    }
    const count = (id: string) => q.questions.reduce((a, qu) => a + qu.options.filter(op => (op.points[id] ?? 0) > 0).length, 0);
    const busiest = [...q.outcomes].sort((a, b) => count(b.id) - count(a.id))[0];
    for (const qu of [...q.questions].reverse()) {
      const op = [...qu.options].reverse().find(x => (x.points[busiest.id] ?? 0) > 0 && Object.values(x.points).filter(v => v > 0).length === 1);
      if (op && count(busiest.id) > 1) return { ...q, questions: q.questions.map(x => x.id !== qu.id ? x : { ...x, options: x.options.map(y => y.id === op.id ? { ...y, points: { [o.id]: 3 } } : y) }) };
    }
    return null;
  }
  if (/^The link needs/.test(text)) {
    const slug = q.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return slug.length >= 3 ? { ...q, slug } : null;
  }
  if (/^Add a headline/.test(text) && q.name.trim()) return { ...q, landing: { ...q.landing, headline: q.name } };
  if (/^Every follow-up email needs/.test(text)) return { ...q, emails: q.emails.map(e => e.enabled && (!e.subject.trim() || !e.body.trim()) ? { ...e, enabled: false } : e) };
  return null;
}

/** Guess which contact field a question's answer belongs in, from its wording. Null when nothing fits. */
export function suggestField(text: string, fields: { key: string; label: string; type?: string }[]): string | null {
  const t = text.toLowerCase();
  const has = (k: string) => fields.some(f => f.key === k) ? k : null;
  if (/budget|spend|price range|how much/.test(t)) return has('budget');
  if (/e-?mail/.test(t)) return has('email');
  if (/phone|number to (call|text)|whatsapp/.test(t)) return has('phone');
  if (/\bwhen\b|date|which month|how soon/.test(t)) return fields.find(f => f.type === 'date')?.key ?? null;
  if (/what kind of|what type of|occasion|celebrat|event/.test(t)) return has('event_type');
  // A custom field whose label shows up in the question.
  return fields.find(f => f.label.length > 3 && t.includes(f.label.toLowerCase().replace(/\s*\(.*\)$/, '')))?.key ?? null;
}

// ---------- Funnel numbers
export interface QuizStats {
  views: number; starts: number; answered_all: number; completes: number; captured: number; leads: number; booked: number; won: number; won_cents: number; cta_clicks: number;
  per_question: { id: ID; text: string; reached: number; drop: number }[];
  outcomes: { id: ID; title: string; color: string; count: number; won: number; won_cents: number }[];
  sources: { source: QuizSource; views: number; completes: number; leads: number; rate: number | null }[];
  answers: { id: ID; text: string; options: { id: ID; label: string; count: number }[] }[];
  daily: { day: string; views: number; completes: number }[];
  emails: { id: ID; subject: string; outcome_id: ID | null; delay_h: number; sent: number; opened: number; clicked: number; scheduled: number }[];
}
export function stats(q: Quiz, rs: QuizResponse[], daily: QuizDaily[], stageOf: (r: QuizResponse) => { stage_id: ID | null; kind: 'open' | 'won' | 'lost' | null; value_cents: number }, days: number, now: number): QuizStats {
  const since = now - days * 86400000;
  const sinceDay = new Date(since + 86400000).toISOString().slice(0, 10);
  const R = rs.filter(r => r.quiz_id === q.id && Date.parse(r.started_at) >= since);
  const D = daily.filter(d => d.quiz_id === q.id && d.day >= sinceDay);
  const views = D.reduce((s, d) => s + d.views, 0);
  const done = R.filter(r => r.completed_at);
  const cap = done.filter(r => r.captured);
  const st = cap.map(r => ({ r, s: stageOf(r) }));
  const booked = st.filter(x => x.s.stage_id && x.s.stage_id !== 'st_new' && x.s.kind !== 'lost').length;
  const won = st.filter(x => x.s.kind === 'won');
  const per_question = q.questions.map((qu, i) => {
    const reached = R.filter(r => r.reached >= i).length;
    const answered = R.filter(r => r.reached > i).length;
    return { id: qu.id, text: qu.text, reached, drop: reached ? 1 - answered / reached : 0 };
  });
  const outcomes = q.outcomes.map(o => {
    const mine = st.filter(x => x.r.outcome_id === o.id);
    const w = mine.filter(x => x.s.kind === 'won');
    return { id: o.id, title: o.title, color: o.color, count: done.filter(r => r.outcome_id === o.id).length, won: w.length, won_cents: w.reduce((s, x) => s + x.s.value_cents, 0) };
  });
  const sources = SOURCES.map(source => {
    const v = D.reduce((s, d) => s + (d.by_source[source] ?? 0), 0);
    const c = done.filter(r => r.source === source).length;
    return { source, views: v, completes: c, leads: cap.filter(r => r.source === source).length, rate: v ? c / v : null };
  }).filter(s => s.views || s.completes);
  const answers = q.questions.map(qu => ({ id: qu.id, text: qu.text, options: qu.options.map(op => ({ id: op.id, label: op.label, count: done.filter(r => (r.answers[qu.id] ?? []).includes(op.id)).length })) }));
  const dayKeys: string[] = [];
  for (let t = since + 86400000; t <= now; t += 86400000) dayKeys.push(new Date(t).toISOString().slice(0, 10));
  const dailyOut = dayKeys.map(day => ({ day, views: D.filter(d => d.day === day).reduce((s, d) => s + d.views, 0), completes: done.filter(r => r.completed_at!.slice(0, 10) === day).length }));
  const emails = q.emails.map(e => {
    const sends = cap.flatMap(r => r.emails.filter(s => s.email_id === e.id));
    return { id: e.id, subject: e.subject, outcome_id: e.outcome_id, delay_h: e.delay_h, sent: sends.filter(s => s.sent_at).length, opened: sends.filter(s => s.opened_at).length, clicked: sends.filter(s => s.clicked_at).length, scheduled: sends.filter(s => !s.sent_at).length };
  });
  return {
    views, starts: R.length, answered_all: R.filter(r => r.reached >= q.questions.length).length, completes: done.length, captured: cap.length, leads: cap.filter(r => r.contact_id || r.seed_stage !== undefined).length,
    booked, won: won.length, won_cents: won.reduce((s, x) => s + x.s.value_cents, 0), cta_clicks: done.filter(r => r.cta_clicked_at).length,
    per_question, outcomes, sources, answers, daily: dailyOut, emails,
  };
}

// ---------- Drafting a quiz from a brief (templates here; Claude on the backend)
export type TemplateKey = 'match' | 'diagnosis' | 'qualifier';
export const TEMPLATES: { key: TemplateKey; title: string; blurb: string; example: string }[] = [
  { key: 'match', title: 'Product match', blurb: 'Answers point to the offer that fits them best, then the result page sells that one.', example: '"Which wedding cake fits your day?"' },
  { key: 'diagnosis', title: 'Diagnosis / scorecard', blurb: 'They tell you what is going wrong, you send back a written diagnosis and the first fix. The format big creators run on paid traffic.', example: '"Why isn\'t your website bringing you clients?"' },
  { key: 'qualifier', title: 'Lead qualifier', blurb: 'Sorts people into ready now, nurture, or not a fit before anyone on your team spends time on them.', example: '"Is a custom cake right for your event?"' },
];
export interface Brief { offer: string; audience: string; items: string; goal: 'booking' | 'dm' | 'link'; link: string; tone: Quiz['ai']['tone'] }
export interface CrmInsights {
  contacts: number; top_questions: { topic: string; count: number; example: string }[];
  top_sources: { source: string; count: number; won: number }[]; event_types: { label: string; count: number }[];
  median_budget: number | null; avg_won_cents: number | null; best_hook: string | null;
}

const COLORS = ['#D9480F', '#0B7285', '#7048E8', '#2B8A3E', '#C2255C', '#E67700'];
let gid = 0;
const gk = (p: string) => `${p}${Date.now().toString(36)}${(++gid).toString(36)}`;
const split = (s: string, fallback: string[]) => { const xs = s.split(/[,\n]/).map(x => x.trim()).filter(Boolean); return (xs.length >= 2 ? xs : fallback).slice(0, 5); };
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'quiz';

export function blankQuiz(now: ISO): Quiz {
  const a = gk('o'), b = gk('o');
  return {
    id: gk('qz'), name: 'Untitled quiz', slug: `quiz-${Date.now().toString(36).slice(-4)}`, status: 'draft', theme: 'clean', accent: '#0064E0',
    landing: { eyebrow: 'Free 2-minute quiz', headline: 'Find out which option fits you', sub: 'Answer a few quick questions and get a personal recommendation.', bullets: [], cta: 'Start the quiz', time_note: 'Takes about 2 minutes' },
    questions: [
      { id: gk('q'), text: 'First question', help: '', kind: 'single', field: null, options: [{ id: gk('a'), label: 'Answer one', emoji: '', points: { [a]: 2 }, insight: '' }, { id: gk('a'), label: 'Answer two', emoji: '', points: { [b]: 2 }, insight: '' }] },
      { id: gk('q'), text: 'Second question', help: '', kind: 'single', field: null, options: [{ id: gk('a'), label: 'Answer one', emoji: '', points: { [a]: 1 }, insight: '' }, { id: gk('a'), label: 'Answer two', emoji: '', points: { [b]: 1 }, insight: '' }] },
    ],
    outcomes: [outcome(a, 'Result A', 0, 'booking', ''), outcome(b, 'Result B', 1, 'booking', '')],
    capture: defaultCapture(), ai: { personalize: true, tone: 'warm' }, crm: defaultCrm(), emails: [], generated_from: null, created_at: now, updated_at: now, published_at: null,
  };
}
const defaultCapture = (): Quiz['capture'] => ({ title: 'Where should we send your results?', sub: 'Your full write-up shows on the next screen and lands in your inbox.', ask_name: true, ask_ig: true, ask_phone: false, consent: 'Send me my results and a few follow-up tips. Unsubscribe any time.', button: 'Show my results' });
const defaultCrm = (): Quiz['crm'] => ({ tag: 'quiz', stage_id: 'st_new', create_deal: true, follow_up_task: true, task_hours: 4, notify_slack: false, assign: 'round_robin' });
function outcome(id: ID, title: string, i: number, goal: QuizCta['kind'], link: string): QuizOutcome {
  const cta: QuizCta = goal === 'booking' ? { label: 'Book a free call', kind: 'booking', url: '' } : goal === 'dm' ? { label: 'DM us on Instagram', kind: 'dm', url: '' } : { label: 'See the details', kind: 'link', url: link || 'https://' };
  return { id, title, headline: `{first_name}, you're a fit for ${title}`, summary: `Based on your answers, ${title} is where we'd start.`, next_steps: ['Reply to the email we just sent with any questions.', `${cta.label} and we'll take it from there.`], cta, tag: slugify(title), value_cents: 0, color: COLORS[i % COLORS.length] };
}

/** Builds a first draft. `reasons` says which CRM signal shaped which part, so the owner can see why. */
export function draftFromBrief(template: TemplateKey, brief: Brief, ins: CrmInsights, now: ISO): Quiz {
  const q = blankQuiz(now);
  const offer = brief.offer.trim() || 'our service';
  const who = brief.audience.trim() || 'people like you';
  const reasons: string[] = [];
  const opt = (label: string, emoji: string, points: Record<ID, number>, insight: string, extra: Partial<QuizOption> = {}): QuizOption => ({ id: gk('a'), label, emoji, points, insight, ...extra });
  const qu = (text: string, help: string, options: QuizOption[], kind: QuizQuestion['kind'] = 'single', field: string | null = null): QuizQuestion => ({ id: gk('q'), text, help, kind, field, options });
  const price = ins.top_questions.find(t => t.topic === 'price');
  const timing = ins.top_questions.find(t => t.topic === 'dates');
  const diet = ins.top_questions.find(t => t.topic === 'dietary');

  if (template === 'match') {
    const items = split(brief.items, ['Starter', 'Signature', 'Premium']);
    q.outcomes = items.map((t, i) => outcome(gk('o'), t, i, brief.goal, brief.link));
    const O = q.outcomes.map(o => o.id);
    const spread = (i: number, w = 2) => ({ [O[i % O.length]]: w });
    q.name = `Which ${offer} fits you?`;
    q.landing = { eyebrow: `Free quiz for ${who}`, headline: `Which ${offer} is right for you?`, sub: `Answer 6 quick questions and we'll match you with the one that fits, with the reasons why.`, bullets: ['A personal match, not a sales pitch', 'Pricing and timing for your situation', 'Your next step, ready to go'], cta: 'Find my match', time_note: 'Takes about 90 seconds' };
    q.questions = [
      qu('What are you planning for?', '', ['A big celebration', 'Something small and personal', 'A work or team event', 'Just for me'].map((l, i) => opt(l, ['🎉', '🤍', '💼', '✨'][i], spread(i), `You're planning ${l.toLowerCase()}, so we sized your match around that.`))),
      qu('Which style feels most like you?', '', ['Classic and elegant', 'Relaxed and natural', 'Bold and fun', 'Minimal'].map((l, i) => opt(l, '', spread(i + 1), `${l} styles pair best with this option.`))),
      qu('How many people is it for?', '', ['Under 10', '10 to 50', '50 to 150', '150 or more'].map((l, i) => opt(l, '', spread(items.length - 1 - i), `For ${l.toLowerCase()} people this keeps cost per person sensible.`))),
      qu("What's your budget?", price ? `${price.count} people asked about price in your DMs lately, so we ask early.` : '', ['Under $300', '$300 to $800', '$800 to $1,500', 'Over $1,500'].map((l, i) => opt(l, '', spread(i), `A ${l.toLowerCase()} budget lines up with this option.`, { value: String([250, 550, 1150, 2000][i]) })), 'single', 'budget'),
      qu('When do you need it?', timing ? `Dates come up in ${timing.count} recent DMs.` : '', ['In the next month', '1 to 3 months', '3 to 6 months', 'Not sure yet'].map((l, i) => opt(l, '', {}, i === 0 ? "You're on a short timeline, so we'll hold a slot for you this week." : `With ${l.toLowerCase()} to go there's time to get it exactly right.`, i === 0 ? { tag: 'hot-date' } : {}))),
      diet
        ? qu('Any dietary needs?', `${diet.count} DMs mentioned allergies or diets.`, ['None', 'Gluten free', 'Vegan', 'Nut free'].map(l => opt(l, '', {}, l === 'None' ? '' : `${l} is no problem. We'll note it on your order.`)), 'multi')
        : qu('What matters most to you?', '', ['The look', 'The taste', 'The price', 'Easy and stress free'].map((l, i) => opt(l, '', spread(i, 1), `Because ${l.toLowerCase()} matters most, this is the one we'd pick.`))),
    ];
    if (price) reasons.push(`Budget question moved up: ${price.count} recent DMs asked about price ("${price.example}").`);
    if (timing) reasons.push(`Timing question added: ${timing.count} DMs mention dates or availability.`);
    if (diet) reasons.push(`Dietary question added: ${diet.count} DMs ask about allergies or diets.`);
  } else if (template === 'diagnosis') {
    const gaps = split(brief.items, ['Not enough reach', 'Interest but no enquiries', 'Enquiries go quiet']);
    q.outcomes = gaps.map((t, i) => ({ ...outcome(gk('o'), t, i, brief.goal, brief.link), headline: `{first_name}, your biggest gap is: ${t.toLowerCase()}`, summary: `Your answers point to one thing holding ${offer} back more than anything else: ${t.toLowerCase()}. Fix this first and the rest gets easier.`, next_steps: [`Start with the first fix below this week.`, 'Book a free review and we will go through your numbers with you.'] }));
    const O = q.outcomes.map(o => o.id);
    q.name = `Why isn't ${offer} bringing you clients?`;
    q.landing = { eyebrow: `For ${who}`, headline: `Why isn't ${offer} bringing you clients?`, sub: 'Answer 7 questions. Get a written diagnosis in 2 minutes: where people slip away and what to fix first.', bullets: gaps.map(g => g), cta: 'Start the diagnosis', time_note: '7 questions · 2 minutes' };
    const scale = (label: string, gi: number) => qu(label, '', [['Never', 0], ['Sometimes', 1], ['Often', 2], ['All the time', 3]].map(([l, w]) => opt(String(l), '', { [O[gi % O.length]]: Number(w) }, Number(w) >= 2 ? `You said "${String(l).toLowerCase()}" to: ${label.toLowerCase()}. That's the clearest sign of ${gaps[gi % gaps.length].toLowerCase()}.` : '')));
    q.questions = [
      qu('What kind of work do you do?', '', ['Services', 'Products', 'Coaching or courses', 'Something else'].map(l => opt(l, '', {}, ''))),
      scale('How often do new people find you without you posting?', 0),
      scale('How often do people look but never get in touch?', 1),
      scale('How often do enquiries go quiet after your first reply?', 2 % O.length),
      qu('How do you follow up today?', '', [['I don\'t, really', 2], ['When I remember', 2], ['A reminder or CRM', 0], ['It\'s automated', 0]].map(([l, w]) => opt(String(l), '', { [O[(2) % O.length]]: Number(w) }, Number(w) ? `Following up "${String(l).toLowerCase()}" is where most of the lost work goes.` : ''))),
      qu('How many enquiries do you get a week?', '', [['0 to 2', 0], ['3 to 10', 1], ['11 to 30', 2], ['30+', 2]].map(([l, w], i) => opt(String(l), '', { [O[i < 2 ? 0 : 1 % O.length]]: 1 + Number(w) }, `At ${l} a week, ${i < 2 ? 'getting seen is the first lever' : 'converting what you already get is the bigger win'}.`))),
      qu('What would you fix first if you could?', '', gaps.map((g, i) => opt(g, '', { [O[i]]: 2 }, `You already suspect ${g.toLowerCase()}, and your answers agree.`))),
    ];
    reasons.push('Built as a scorecard: each "how often" question scores one gap, the highest gap becomes their diagnosis.');
    if (ins.best_hook) reasons.push(`Headline follows your best-performing hook: "${ins.best_hook}".`);
  } else {
    const ready = gk('o'), nurture = gk('o'), no = gk('o');
    q.outcomes = [
      { ...outcome(ready, "You're ready", 0, brief.goal, brief.link), headline: '{first_name}, you look like a great fit', summary: `Your timing and budget line up with ${offer}. The next step is a quick chat so we can lock in the details.`, tag: 'quiz-ready' },
      { ...outcome(nurture, 'Not quite yet', 1, 'link', brief.link), headline: '{first_name}, a little early, and that is fine', summary: `You're still planning. We'll send you ideas and prices for ${offer} so you're ready when it's time.`, tag: 'quiz-nurture', cta: { label: 'Get the price guide', kind: 'link', url: brief.link || 'https://' } },
      { ...outcome(no, 'Probably not a fit', 2, 'link', brief.link), headline: "{first_name}, we might not be the right fit", summary: `Based on your answers, ${offer} may not suit what you need right now. Here are a few options that might.`, tag: 'quiz-not-fit', cta: { label: 'See alternatives', kind: 'link', url: brief.link || 'https://' } },
    ];
    q.name = `Is ${offer} right for you?`;
    q.landing = { eyebrow: 'Quick check', headline: `Is ${offer} right for you?`, sub: `5 questions so we can tell you honestly, before anyone's time gets spent.`, bullets: ['An honest answer', 'Prices for your situation', 'No sales call unless you want one'], cta: 'Check my fit', time_note: '5 questions · 1 minute' };
    q.questions = [
      qu("What's your budget?", price ? `${price.count} DMs asked about price.` : '', ['Under $200', '$200 to $600', '$600 to $1,500', 'Over $1,500'].map((l, i) => opt(l, '', i === 0 ? { [no]: 3 } : i === 1 ? { [nurture]: 2 } : { [ready]: 2 + i - 2 }, i === 0 ? 'That budget is under our usual starting price.' : `A ${l.toLowerCase()} budget works for most of what we do.`, { value: String([150, 400, 1000, 2000][i]) })), 'single', 'budget'),
      qu('When do you need it?', '', ['Within 2 weeks', '2 weeks to 2 months', '2 to 6 months', 'Just looking'].map((l, i) => opt(l, '', i === 0 ? { [ready]: 1, [no]: 1 } : i === 1 ? { [ready]: 3 } : i === 2 ? { [nurture]: 2 } : { [nurture]: 3 }, i === 0 ? 'Under 2 weeks is tight; we will check the calendar straight away.' : `${l} gives us room to plan it properly.`, i <= 1 ? { tag: 'hot-date' } : {}))),
      qu('Have you bought something like this before?', '', ['Yes, from us', 'Yes, elsewhere', 'No, first time'].map((l, i) => opt(l, '', i === 0 ? { [ready]: 2 } : { [nurture]: 1 }, i === 0 ? 'Welcome back. We already have your details.' : ''))),
      qu('Who is deciding?', '', ['Just me', 'Me and a partner', 'A team or committee'].map((l, i) => opt(l, '', i === 0 ? { [ready]: 1 } : { [nurture]: 1 }, i === 2 ? "With a group deciding, we'll send a summary you can forward." : ''))),
      qu('How did you find us?', '', ['Instagram', 'A friend', 'Google', 'Other'].map(l => opt(l, '', {}, ''))),
    ];
    reasons.push('Qualifier: budget and timing carry most of the points, so the team only calls people who can buy soon.');
  }
  if (ins.avg_won_cents) { for (const o of q.outcomes) o.value_cents = ins.avg_won_cents; reasons.push(`Deal values start at your average won deal, $${Math.round(ins.avg_won_cents / 100).toLocaleString()}. Edit per result.`); }
  if (ins.top_sources[0]) reasons.push(`Most of your leads arrive from ${ins.top_sources[0].source}. Share the quiz there first.`);
  q.slug = slugify(q.name);
  q.ai.tone = brief.tone;
  q.crm.tag = 'quiz';
  q.emails = defaultEmails(q, offer);
  q.generated_from = { template, brief, reasons };
  return q;
}

export function defaultEmails(q: Quiz, offer: string): QuizEmail[] {
  return [
    { id: gk('e'), outcome_id: null, delay_h: 0, subject: 'Your results: {result}', body: 'Hi {first_name},\n\nHere is your full write-up from the quiz, including why we picked {result} for you.\n\n{diagnosis}\n\n{cta}', enabled: true },
    { id: gk('e'), outcome_id: null, delay_h: 48, subject: `A question people ask about ${offer}`, body: 'Hi {first_name},\n\nThe most common question we get after the quiz is about price and timing. Here is a straight answer for {result}...\n\n{cta}', enabled: true },
    { id: gk('e'), outcome_id: null, delay_h: 120, subject: 'Still thinking it over?', body: "Hi {first_name},\n\nNo pressure at all. If you'd like to talk it through, reply to this email or tap below.\n\n{cta}", enabled: true },
    ...q.outcomes.slice(0, 1).map(o => ({ id: gk('e'), outcome_id: o.id, delay_h: 24, subject: `What ${o.title} looks like in real life`, body: 'Hi {first_name},\n\nA few photos and stories from people who got the same result as you.\n\n{cta}', enabled: false })),
  ];
}

export function renderEmail(e: QuizEmail, q: Quiz, r: Pick<QuizResponse, 'name' | 'outcome_id' | 'result'>) {
  const o = q.outcomes.find(x => x.id === r.outcome_id);
  const sub = (s: string) => s.replace(/\{first_name\}/g, first(r.name)).replace(/\{result\}/g, o?.title ?? 'your result')
    .replace(/\{diagnosis\}/g, r.result ? [r.result.intro, ...r.result.because.map(b => `• ${b.why}`)].join('\n') : '')
    .replace(/\{cta\}/g, o ? `${o.cta.label} →` : '');
  return { subject: sub(e.subject), body: sub(e.body) };
}

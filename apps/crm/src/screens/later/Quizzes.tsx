import { useEffect, useState, type ReactNode } from 'react';
import { crm } from '../api/http';
import {
  SOURCE_LABEL, TEMPLATES, autoFix, suggestField, blankQuiz, issueTab, validateQuiz,
  type Brief, type CrmInsights, type Quiz, type QuizEmail, type QuizOption, type QuizOutcome, type QuizQuestion, type QuizStats, type TemplateKey,
} from '../api/quiz';
import type { ResponseRow } from '../api/quizMock';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, agoText, money } from '../lib/format';
import { toCsv } from '../lib/csv';
import { Btn, Card, Chip, Empty, StageBadge } from '../ui/kit';
import { QuizPlayer, type Step } from './QuizPlayer';

const pct = (n: number | null | undefined, digits = 0) => (n === null || n === undefined || !isFinite(n) ? '-' : `${(n * 100).toFixed(digits)}%`);
const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); return true; } catch (e) { toast((e as Error).message, 'err'); return false; } };
let kseq = 0;
const key = (p: string) => `${p}${Date.now().toString(36)}${(++kseq).toString(36)}`;
const STATUS: Record<Quiz['status'], [string, string]> = { live: ['Live', 'okay'], draft: ['Draft', 'muted'], paused: ['Paused', 'warn'] };
const THEMES: [Quiz['theme'], string][] = [['clean', 'Clean'], ['warm', 'Warm'], ['bold', 'Bold'], ['dark', 'Dark']];
const ACCENTS = ['#0064E0', '#B4532A', '#2B8A3E', '#7048E8', '#C2255C', '#111111'];
const publicUrl = (q: Quiz) => `https://igcrm.example/q/${q.slug}`;

export function Quizzes({ id, tab }: { id?: string; tab?: string }) {
  if (!id) return <QuizList />;
  if (id === 'new') return <NewQuiz />;
  return <QuizDetail id={id} tab={tab} key={id} />;
}

// ---------- List
function QuizList() {
  const rows = useQuery(() => crm.quizzes.list());
  const { me } = useBoot();
  const canEdit = me.role !== 'agent';
  if (!rows) return <div className="page"><div className="boot">Loading…</div></div>;
  const live = rows.filter(r => r.quiz.status === 'live');
  const tot = rows.reduce((a, r) => ({ views: a.views + r.views, completes: a.completes + r.completes, leads: a.leads + r.leads, won: a.won + r.won_cents }), { views: 0, completes: 0, leads: 0, won: 0 });
  return (
    <div className="page">
      <header className="page-head">
        <h1>Quiz funnels</h1>
        <span className="muted">A short quiz on your link in bio. Answers become a personal results page, a lead in your pipeline and follow-up emails.</span>
        <div className="grow" />
        {canEdit && <Btn kind="primary" onClick={() => go('/quizzes/new')}>New quiz</Btn>}
      </header>
      <div className="kpis" aria-label="Last 30 days, all quizzes">
        <div className="kpi"><span className="small muted">Quiz views</span><strong>{tot.views.toLocaleString()}</strong><span className="small muted">last 30 days</span></div>
        <div className="kpi"><span className="small muted">Finished</span><strong>{tot.completes.toLocaleString()}</strong><span className="small muted">{pct(tot.views ? tot.completes / tot.views : null)} of views</span></div>
        <div className="kpi"><span className="small muted">Leads with email</span><strong>{tot.leads.toLocaleString()}</strong><span className="small muted">added to contacts</span></div>
        <div className="kpi"><span className="small muted">Won from quizzes</span><strong>{money(tot.won)}</strong><span className="small muted">{live.length} live quiz{live.length === 1 ? '' : 'zes'}</span></div>
      </div>
      {!rows.length ? <Empty title="No quizzes yet">Start from a template or describe your offer and we'll draft one from what's in your CRM.</Empty> : (
        <ul className="qzl">
          {rows.map(({ quiz: q, views, leads, won_cents, rate, issues }) => (
            <li key={q.id} className="qzl-item">
              <button className="qzl-thumb" style={{ ['--qa' as string]: q.accent }} data-theme={q.theme} onClick={() => go(`/quizzes/${q.id}`)} aria-label={`Edit ${q.name}`}>
                <span className="qzl-eb">{q.landing.eyebrow}</span><span className="qzl-hl">{q.landing.headline}</span><span className="qzl-cta">{q.landing.cta}</span>
              </button>
              <div className="qzl-main">
                <div className="row gap-sm wrap"><strong className="qzl-name">{q.name}</strong><span className={`badge ${STATUS[q.status][1]}`}>{STATUS[q.status][0]}</span>{q.generated_from && <span className="badge stage-qual">Drafted from your CRM</span>}</div>
                <span className="small muted">{q.questions.length} questions · {q.outcomes.length} results · {q.emails.filter(e => e.enabled).length} follow-up emails · <span className="mono">/q/{q.slug}</span></span>
                {q.status !== 'live' && issues.length > 0 && <span className="small qz-issue">Before publishing: {issues[0]}</span>}
                <div className="qzl-stats">
                  <span><strong className="num">{views.toLocaleString()}</strong> views</span>
                  <span><strong className="num">{pct(rate)}</strong> finish</span>
                  <span><strong className="num">{leads}</strong> leads</span>
                  <span><strong className="num">{money(won_cents)}</strong> won</span>
                </div>
              </div>
              <div className="qzl-actions">
                <Btn size="sm" onClick={() => go(`/quizzes/${q.id}/stats`)}>Dashboard</Btn>
                <Btn size="sm" onClick={() => go(`/quizzes/${q.id}/leads`)}>Leads</Btn>
                <Btn size="sm" kind="ghost" onClick={() => go(`/q/${q.slug}/preview`)}>Preview</Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Card title="How a quiz funnel works here">
        <ol className="qz-how">
          <li><strong>Landing</strong><span>One promise, one button. Put it on your link in bio, a story link, or send it when someone comments a keyword.</span></li>
          <li><strong>Questions</strong><span>5 to 8 taps. Each answer points to a result and can fill a contact field, like budget.</span></li>
          <li><strong>Email</strong><span>They enter an email to see the result. That's the lead, with every answer saved on the contact.</span></li>
          <li><strong>Personal result</strong><span>A written diagnosis that quotes their answers back, then one next step: book, DM or buy.</span></li>
          <li><strong>Follow-up</strong><span>A deal in your pipeline, a follow-up for your team, and emails that go out on their own.</span></li>
        </ol>
      </Card>
    </div>
  );
}

// ---------- New quiz: template + brief, drafted from CRM data
function NewQuiz() {
  const ins = useQuery(() => crm.quizzes.insights());
  const [tpl, setTpl] = useState<TemplateKey | 'blank'>('match');
  const [brief, setBrief] = useState<Brief>({ offer: 'wedding cakes', audience: 'engaged couples', items: 'Classic tiered cake, Naked cake, Dessert table', goal: 'booking', link: '', tone: 'warm' });
  const [phase, setPhase] = useState(-1);
  const PHASES = ['Reading your DMs and contacts', 'Picking questions people actually ask', 'Writing results and the diagnosis', 'Writing follow-up emails', 'Setting up tags, deals and follow-ups'];
  useEffect(() => { if (phase < 0 || phase >= PHASES.length - 1) return; const t = setTimeout(() => setPhase(p => p + 1), 260); return () => clearTimeout(t); }, [phase, PHASES.length]);
  const itemsLabel = tpl === 'diagnosis' ? 'The problems you fix (comma separated, these become the results)' : tpl === 'match' ? 'What you sell (comma separated, these become the results)' : '';
  const generate = async () => {
    setPhase(0);
    const ok = await run(async () => {
      const q = tpl === 'blank' ? blankQuiz(new Date(crm.now()).toISOString()) : await crm.quizzes.draft(tpl, brief);
      const id = await crm.quizzes.create(q);
      go(`/quizzes/${id}`);
    }, tpl === 'blank' ? 'Blank quiz created' : 'Draft ready. Review it, then publish.');
    if (!ok) setPhase(-1);
  };
  return (
    <div className="page">
      <header className="page-head"><button className="link" onClick={() => go('/quizzes')}>← Quizzes</button><h1>New quiz</h1></header>
      <div className="qzn-grid">
        <div className="stack">
          <Card title="1. Pick a format">
            <div className="qzn-tpls" role="radiogroup" aria-label="Quiz format">
              {TEMPLATES.map(t => (
                <button key={t.key} role="radio" aria-checked={tpl === t.key} className={`qzn-tpl ${tpl === t.key ? 'on' : ''}`} onClick={() => setTpl(t.key)}>
                  <strong>{t.title}</strong><span className="small">{t.blurb}</span><span className="small muted">{t.example}</span>
                </button>
              ))}
              <button role="radio" aria-checked={tpl === 'blank'} className={`qzn-tpl ${tpl === 'blank' ? 'on' : ''}`} onClick={() => setTpl('blank')}><strong>Start blank</strong><span className="small">Two questions, two results. Build the rest yourself.</span></button>
            </div>
          </Card>
          {tpl !== 'blank' && (
            <Card title="2. Brief it in a few words">
              <div className="stack">
                <div className="row gap-sm wrap">
                  <label className="fld grow">What's the offer?<input value={brief.offer} onChange={e => setBrief({ ...brief, offer: e.target.value })} placeholder="wedding cakes" /></label>
                  <label className="fld grow">Who is it for?<input value={brief.audience} onChange={e => setBrief({ ...brief, audience: e.target.value })} placeholder="engaged couples" /></label>
                </div>
                {itemsLabel && <label className="fld">{itemsLabel}<input value={brief.items} onChange={e => setBrief({ ...brief, items: e.target.value })} /></label>}
                <div className="row gap-sm wrap">
                  <label className="fld">The result page should get them to<select value={brief.goal} onChange={e => setBrief({ ...brief, goal: e.target.value as Brief['goal'] })}><option value="booking">Book a call or tasting</option><option value="dm">DM you on Instagram</option><option value="link">Buy or visit a link</option></select></label>
                  {brief.goal === 'link' && <label className="fld grow">Link<input value={brief.link} placeholder="https://" onChange={e => setBrief({ ...brief, link: e.target.value })} /></label>}
                  <label className="fld">Voice<select value={brief.tone} onChange={e => setBrief({ ...brief, tone: e.target.value as Brief['tone'] })}><option value="warm">Warm</option><option value="direct">Direct</option><option value="playful">Playful</option></select></label>
                </div>
              </div>
            </Card>
          )}
          <div className="row gap-sm">
            <Btn kind="primary" disabled={phase >= 0} onClick={() => void generate()}>{tpl === 'blank' ? 'Create blank quiz' : phase >= 0 ? 'Drafting…' : 'Draft my quiz'}</Btn>
            <span className="small muted">{tpl === 'blank' ? '' : 'You review everything before it goes live.'}</span>
          </div>
          {phase >= 0 && tpl !== 'blank' && (
            <ol className="qzn-phases" aria-live="polite">{PHASES.map((p, i) => <li key={p} className={i < phase ? 'done' : i === phase ? 'now' : ''}>{i < phase ? '✓' : i === phase ? '…' : '○'} {p}</li>)}</ol>
          )}
        </div>
        <CrmSignals ins={ins} />
      </div>
    </div>
  );
}

function CrmSignals({ ins }: { ins: CrmInsights | undefined }) {
  const TOPIC: Record<string, string> = { price: 'Price and quotes', dates: 'Dates and availability', dietary: 'Allergies and diets', delivery: 'Delivery and pick-up' };
  return (
    <Card title="What your CRM says">
      {!ins ? <div className="boot">Reading your CRM…</div> : (
        <div className="stack">
          <p className="small muted">The draft uses these, so the quiz asks what your customers already ask you. Nothing leaves your account.</p>
          <div>
            <span className="small strong">Questions people DM you most</span>
            <ul className="hbars qzs-bars">{ins.top_questions.slice(0, 4).map(t => <li key={t.topic}><span>{TOPIC[t.topic] ?? t.topic}</span><span className="bar"><span style={{ width: `${(100 * t.count) / Math.max(1, ins.top_questions[0].count)}%` }} /></span><span className="num">{t.count}</span></li>)}</ul>
            {ins.top_questions[0]?.example && <p className="small muted">e.g. “{ins.top_questions[0].example}”</p>}
          </div>
          <div>
            <span className="small strong">Where your leads come from</span>
            <ul className="list small">{ins.top_sources.map(s => <li key={s.source} className="row"><span className="grow">{s.source[0].toUpperCase() + s.source.slice(1)}</span><span className="muted">{s.count} contacts · {s.won} won</span></li>)}</ul>
          </div>
          <div className="row gap-md wrap small">
            {ins.avg_won_cents !== null && <span>Average won deal <strong>{money(ins.avg_won_cents)}</strong></span>}
            {ins.median_budget !== null && <span>Median budget <strong>${Math.round(ins.median_budget).toLocaleString()}</strong></span>}
          </div>
          {ins.best_hook && <p className="small">Best post hook: <em>“{ins.best_hook}”</em></p>}
        </div>
      )}
    </Card>
  );
}

// ---------- Builder + dashboard for one quiz
type Tab = 'questions' | 'results' | 'capture' | 'emails' | 'share' | 'stats' | 'leads';
const TABS: [Tab, string][] = [['questions', 'Landing & questions'], ['results', 'Results'], ['capture', 'Lead capture & CRM'], ['emails', 'Follow-up emails'], ['share', 'Share'], ['stats', 'Dashboard'], ['leads', 'Leads']];

function QuizDetail({ id, tab: initial }: { id: string; tab?: string }) {
  const saved = useQuery(() => crm.quizzes.get(id), [id]);
  const { me } = useBoot();
  const [draft, setDraft] = useState<Quiz | null>(null);
  const [jump, setJump] = useState<{ step: Step; n: number }>({ step: { kind: 'landing' }, n: 0 });
  const [issues, setIssues] = useState<string[]>([]);
  const tab = (TABS.some(t => t[0] === initial) ? initial : 'questions') as Tab;
  // Switching tabs points the preview at the screen that tab edits.
  const firstOutcome = saved?.outcomes[0]?.id;
  useEffect(() => {
    const step: Step | null = tab === 'questions' ? { kind: 'landing' } : tab === 'results' ? { kind: 'result', outcome_id: firstOutcome } : tab === 'capture' ? { kind: 'capture' } : null;
    if (step) setJump(j => ({ step, n: j.n + 1 }));
  }, [tab, firstOutcome]);
  if (saved === undefined) return <div className="page"><div className="boot">Loading…</div></div>;
  if (saved === null) return <div className="page"><Empty title="Quiz not found"><button className="link" onClick={() => go('/quizzes')}>Back to quizzes</button></Empty></div>;
  const q = draft ?? saved;
  const canEdit = me.role !== 'agent';
  const set = (patch: Partial<Quiz>) => setDraft({ ...q, ...patch });
  const show = (step: Step) => setJump(j => ({ step, n: j.n + 1 }));
  const save = async () => { if (await run(() => crm.quizzes.save(q), q.status === 'live' ? 'Saved. The live quiz is updated.' : 'Saved')) setDraft(null); };
  const publish = async () => {
    if (draft && !(await run(() => crm.quizzes.save({ ...q, status: saved.status })))) return;
    setDraft(null);
    const errs = await crm.quizzes.setStatus(id, 'live');
    setIssues(errs);
    if (errs.length) toast('Fix the items below to publish', 'err'); else toast(`Live at /q/${q.slug}`);
  };
  const building = !['stats', 'leads'].includes(tab);
  const local = validateQuiz(q);
  return (
    <div className="page qzd">
      <header className="page-head">
        <button className="link" onClick={() => go('/quizzes')}>← Quizzes</button>
        <h1 className="ellip">{q.name}</h1>
        <span className={`badge ${STATUS[saved.status][1]}`}>{STATUS[saved.status][0]}</span>
        <div className="grow" />
        {draft && <span className="badge warn">Unsaved changes</span>}
        {canEdit && draft && <Btn kind="ghost" onClick={() => { setDraft(null); setIssues([]); }}>Discard</Btn>}
        {canEdit && draft && <Btn onClick={() => void save()}>Save</Btn>}
        <Btn kind="ghost" onClick={() => go(`/q/${q.slug}/preview`)}>Full-screen preview</Btn>
        {canEdit && saved.status === 'live' && <Btn onClick={() => void run(() => crm.quizzes.setStatus(id, 'paused'), 'Paused. The link shows a "not live" page.')}>Pause</Btn>}
        {canEdit && saved.status !== 'live' && <Btn kind="primary" onClick={() => void publish()}>Publish</Btn>}
      </header>
      {q.generated_from && tab === 'questions' && <Generated q={q} onDismiss={() => set({ generated_from: null })} canEdit={canEdit} />}
      {canEdit && saved.status !== 'live' && (local.length > 0 || issues.length > 0) && (
        <div className="qz-issues qz-fixlist" role={issues.length ? 'alert' : undefined}>
          <strong>{local.length === 0 ? 'Ready. Press Publish to go live.' : `${local.length} thing${local.length > 1 ? 's' : ''} to fix before this can go live`}</strong>
          <ul>{local.map(i => {
            const fixed = autoFix(q, i);
            const where = issueTab(i);
            return (
              <li key={i} className="row gap-sm wrap">
                <span className="grow">{i}</span>
                {fixed && <Btn size="sm" kind="primary" onClick={() => { set(fixed); toast('Fixed. Check it, then save.'); }}>Fix it for me</Btn>}
                {tab !== where && <Btn size="sm" onClick={() => go(`/quizzes/${id}/${where}`)}>Go there</Btn>}
              </li>
            );
          })}</ul>
        </div>
      )}
      <div className="tabs" role="tablist" aria-label="Quiz sections">
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(`/quizzes/${id}/${k}`)}>{label}{k === 'questions' && local.length > 0 && saved.status !== 'live' ? <span className="cnt warn">{local.length}</span> : null}</button>)}
      </div>
      {building ? (
        <div className="qzb-grid">
          <div className="stack qzb-edit">
            {tab === 'questions' && <QuestionsTab q={q} set={set} show={show} ro={!canEdit} />}
            {tab === 'results' && <ResultsTab q={q} set={set} show={show} ro={!canEdit} />}
            {tab === 'capture' && <CaptureTab q={q} set={set} show={show} ro={!canEdit} />}
            {tab === 'emails' && <EmailsTab q={q} set={set} ro={!canEdit} />}
            {tab === 'share' && <ShareTab q={q} live={saved.status === 'live'} ro={!canEdit} />}
          </div>
          <aside className="qzb-preview" aria-label="Live preview">
            <div className="qzb-jump">
              <Chip on={jump.step.kind === 'landing'} onClick={() => show({ kind: 'landing' })}>Landing</Chip>
              {q.questions.map((_, i) => <Chip key={i} on={jump.step.kind === 'question' && jump.step.i === i} onClick={() => show({ kind: 'question', i })}>Q{i + 1}</Chip>)}
              <Chip on={jump.step.kind === 'capture'} onClick={() => show({ kind: 'capture' })}>Email</Chip>
              {q.outcomes.map(o => <Chip key={o.id} on={jump.step.kind === 'result' && jump.step.outcome_id === o.id} onClick={() => show({ kind: 'result', outcome_id: o.id })}>{o.title.length > 20 ? o.title.slice(0, 19) + '…' : o.title}</Chip>)}
            </div>
            <div className={`qzb-phone theme-${q.theme}`} style={{ ['--qa' as string]: q.accent }}>
              <QuizPlayer quiz={q} preview jump={jump} frame />
            </div>
            <p className="small muted center">Tap through it like a visitor. Nothing is saved from the preview.</p>
          </aside>
        </div>
      ) : tab === 'stats' ? <Dashboard q={saved} /> : <Leads q={saved} />}
    </div>
  );
}

function Generated({ q, onDismiss, canEdit }: { q: Quiz; onDismiss: () => void; canEdit: boolean }) {
  const g = q.generated_from!;
  return (
    <div className="qz-gen">
      <div className="row gap-sm"><strong className="grow">Drafted from your brief and CRM data</strong>{canEdit && <button className="link" onClick={onDismiss}>Hide</button>}</div>
      <ul>{g.reasons.map(r => <li key={r}>{r}</li>)}</ul>
      <span className="small muted">In this prototype the draft comes from a template; the live product writes it with Claude from the same brief and data.</span>
    </div>
  );
}

type EditProps = { q: Quiz; set: (p: Partial<Quiz>) => void; show: (s: Step) => void; ro: boolean };

function QuestionsTab({ q, set, show, ro }: EditProps) {
  const { fields } = useBoot();
  const [open, setOpen] = useState<string | null>(q.questions[0]?.id ?? null);
  const L = q.landing;
  const setL = (p: Partial<Quiz['landing']>) => { set({ landing: { ...L, ...p } }); show({ kind: 'landing' }); };
  const setQ = (i: number, p: Partial<QuizQuestion>) => { set({ questions: q.questions.map((x, j) => j === i ? { ...x, ...p } : x) }); show({ kind: 'question', i }); };
  const move = (i: number, d: number) => { const xs = [...q.questions]; const [x] = xs.splice(i, 1); xs.splice(i + d, 0, x); set({ questions: xs }); };
  const [adv, setAdv] = useState<Record<string, boolean>>({});
  const add = () => {
    const nq: QuizQuestion = { id: key('q'), text: 'New question', help: '', kind: 'single', field: null, options: [newOpt('Yes'), newOpt('No')] };
    set({ questions: [...q.questions, nq] }); setOpen(nq.id); show({ kind: 'question', i: q.questions.length });
  };
  return (
    <>
      <Card title="Landing page" action={<span className="small muted">The first thing they see</span>}>
        <div className="stack">
          <div className="row gap-sm wrap">
            <label className="fld grow">Quiz name (only you see this)<input value={q.name} readOnly={ro} onChange={e => set({ name: e.target.value })} /></label>
            <label className="fld">Link<span className="row"><span className="muted small">/q/</span><input aria-label="Quiz link" value={q.slug} readOnly={ro} onChange={e => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /></span></label>
          </div>
          <label className="fld">Eyebrow<input value={L.eyebrow} readOnly={ro} onChange={e => setL({ eyebrow: e.target.value })} /></label>
          <label className="fld">Headline<input value={L.headline} readOnly={ro} onChange={e => setL({ headline: e.target.value })} /></label>
          <label className="fld">Subheadline<textarea rows={2} value={L.sub} readOnly={ro} onChange={e => setL({ sub: e.target.value })} /></label>
          <label className="fld">What they get (one per line)<textarea rows={3} value={L.bullets.join('\n')} readOnly={ro} onChange={e => setL({ bullets: e.target.value.split('\n') })} /></label>
          <div className="row gap-sm wrap">
            <label className="fld grow">Button<input value={L.cta} readOnly={ro} onChange={e => setL({ cta: e.target.value })} /></label>
            <label className="fld grow">Small print under the button<input value={L.time_note} readOnly={ro} onChange={e => setL({ time_note: e.target.value })} /></label>
          </div>
          <div className="row gap-md wrap">
            <div className="fld">Theme<div className="chips">{THEMES.map(([k, l]) => <Chip key={k} on={q.theme === k} onClick={() => !ro && set({ theme: k })}>{l}</Chip>)}</div></div>
            <div className="fld">Accent<div className="row gap-sm">{ACCENTS.map(c => <button key={c} className={`qz-swatch ${q.accent === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Accent ${c}`} aria-pressed={q.accent === c} disabled={ro} onClick={() => set({ accent: c })} />)}</div></div>
          </div>
        </div>
      </Card>
      <Card title={`Questions (${q.questions.length})`} action={<span className="small muted">5 to 8 keeps most people to the end</span>}>
        <ol className="qzq">
          {q.questions.map((qu, i) => (
            <li key={qu.id} className={open === qu.id ? 'open' : ''}>
              <div className="row gap-sm">
                <span className="qzq-n">{i + 1}</span>
                <button className="link grow left ellip" onClick={() => { setOpen(open === qu.id ? null : qu.id); show({ kind: 'question', i }); }} aria-expanded={open === qu.id}>{qu.text || <em>Untitled</em>}<span className="small muted block">{qu.kind === 'multi' ? 'Pick several' : 'Pick one'} · {qu.options.length} answers{qu.field ? ` · saves to ${fields.find(f => f.key === qu.field)?.label ?? qu.field}` : ''}</span></button>
                {!ro && <>
                  <button className="icon-btn" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button className="icon-btn" aria-label={`Move question ${i + 1} down`} disabled={i === q.questions.length - 1} onClick={() => move(i, 1)}>↓</button>
                </>}
              </div>
              {open === qu.id && (
                <div className="qzq-body stack">
                  <label className="fld">Question<input value={qu.text} readOnly={ro} onChange={e => setQ(i, { text: e.target.value })} /></label>
                  <label className="fld">Helper text<input value={qu.help} readOnly={ro} onChange={e => setQ(i, { help: e.target.value })} /></label>
                  <div className="row gap-sm wrap">
                    <label className="fld">Type<select value={qu.kind} disabled={ro} onChange={e => setQ(i, { kind: e.target.value as QuizQuestion['kind'] })}><option value="single">Pick one (moves on by itself)</option><option value="multi">Pick several</option></select></label>
                    <label className="fld">Save answer to contact field<select value={qu.field ?? ''} disabled={ro} onChange={e => setQ(i, { field: e.target.value || null })}><option value="">Don't save</option>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                  </div>
                  {(() => { const sg = !qu.field && !ro ? suggestField(qu.text, fields) : null; const f = fields.find(x => x.key === sg); return f && (
                    <p className="small qz-suggest">This looks like their <strong>{f.label}</strong>. <button className="link small" onClick={() => setQ(i, { field: f.key })}>Save answers there</button></p>
                  ); })()}
                  {(() => {
                    const isAdv = adv[qu.id] ?? qu.options.some(o => pointsTo(o) === 'mixed');
                    return <>
                      <div className="row gap-sm qz-scoremode">
                        <span className="small muted grow">{isAdv ? 'Advanced: give each answer points toward one or more results. The result with the most points wins.' : 'Pick which result each answer points to. The result most answers point to wins.'}</span>
                        <button className="link small" onClick={() => setAdv(a => ({ ...a, [qu.id]: !isAdv }))}> {isAdv ? 'Simple scoring' : 'Advanced scoring'}</button>
                      </div>
                      {isAdv
                        ? <div className="qzo-head small muted"><span>Answer</span>{q.outcomes.map(o => <span key={o.id} title={`Points toward ${o.title}`} className="qzo-pt-h"><span className="qz-dot" style={{ background: o.color }} />{o.title.replace(/^the\s+/i, '').split(' ')[0]}</span>)}<span /></div>
                        : <div className="qzo-head small muted"><span>Answer</span><span className="qzo-to-h">Points to</span><span /></div>}
                      {qu.options.map((op, j) => <OptionRow key={op.id} q={q} op={op} ro={ro} simple={!isAdv} onChange={p => setQ(i, { options: qu.options.map(x => x.id === op.id ? { ...x, ...p } : x) })} onRemove={qu.options.length > 2 ? () => setQ(i, { options: qu.options.filter(x => x.id !== op.id) }) : undefined} first={j === 0} />)}
                    </>;
                  })()}
                  {!ro && <div className="row gap-sm">
                    <Btn size="sm" onClick={() => setQ(i, { options: [...qu.options, newOpt(`Answer ${qu.options.length + 1}`)] })} disabled={qu.options.length >= 8}>Add answer</Btn>
                    <div className="grow" />
                    <Btn size="sm" kind="danger" disabled={q.questions.length <= 1} onClick={() => { set({ questions: q.questions.filter(x => x.id !== qu.id) }); setOpen(null); }}>Delete question</Btn>
                  </div>}
                </div>
              )}
            </li>
          ))}
        </ol>
        {!ro && <Btn onClick={add} disabled={q.questions.length >= 12}>Add question</Btn>}
      </Card>
    </>
  );
}
const newOpt = (label: string): QuizOption => ({ id: key('a'), label, emoji: '', points: {}, insight: '' });
/** Which single result an answer points to: an outcome id, '' for none, or 'mixed' when points are spread. */
function pointsTo(op: QuizOption): string {
  const on = Object.entries(op.points).filter(([, v]) => v > 0);
  if (on.length === 0) return '';
  return on.length === 1 ? on[0][0] : 'mixed';
}

function OptionRow({ q, op, ro, onChange, onRemove, first, simple }: { q: Quiz; op: QuizOption; ro: boolean; onChange: (p: Partial<QuizOption>) => void; onRemove?: () => void; first: boolean; simple?: boolean }) {
  const [more, setMore] = useState(false);
  const to = pointsTo(op);
  return (
    <div className="qzo">
      <div className="qzo-row">
        <span className="row gap-sm">
          <input className="qzo-emoji" aria-label="Emoji" value={op.emoji} readOnly={ro} maxLength={4} onChange={e => onChange({ emoji: e.target.value })} placeholder="☺" />
          <input aria-label="Answer text" value={op.label} readOnly={ro} onChange={e => onChange({ label: e.target.value })} />
        </span>
        {simple
          ? <select className="qzo-to" aria-label={`${op.label} points to`} value={to} disabled={ro} style={{ borderColor: q.outcomes.find(o => o.id === to)?.color }}
              onChange={e => onChange({ points: e.target.value ? { [e.target.value]: 3 } : {} })}>
              <option value="">No result</option>
              {to === 'mixed' && <option value="mixed" disabled>Several results (see Advanced)</option>}
              {q.outcomes.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          : <>
              {q.outcomes.map(o => (
          <input key={o.id} className="qzo-pt" type="number" min={0} max={5} aria-label={`Points toward ${o.title}${first ? '' : ''}`} value={op.points[o.id] ?? 0} readOnly={ro}
            onChange={e => onChange({ points: { ...op.points, [o.id]: Math.max(0, Math.min(5, Number(e.target.value) || 0)) } })} style={{ borderColor: (op.points[o.id] ?? 0) > 0 ? o.color : undefined }} />
        ))}
            </>}
        <span className="row">
          <button className="icon-btn" aria-label="More options for this answer" aria-expanded={more} onClick={() => setMore(m => !m)}>⋯</button>
          {onRemove && !ro && <button className="icon-btn" aria-label={`Remove ${op.label}`} onClick={onRemove}>×</button>}
        </span>
      </div>
      {more && (
        <div className="qzo-more stack">
          <label className="fld">If they pick this, the result page says<textarea rows={2} value={op.insight} readOnly={ro} onChange={e => onChange({ insight: e.target.value })} placeholder="One sentence that explains what this answer means for them" /></label>
          <div className="row gap-sm wrap">
            <label className="fld">Value saved to the field<input value={op.value ?? ''} readOnly={ro} onChange={e => onChange({ value: e.target.value || undefined })} placeholder={op.label} /></label>
            <label className="fld">Also add tag<input value={op.tag ?? ''} readOnly={ro} onChange={e => onChange({ tag: e.target.value.toLowerCase().replace(/\s+/g, '-') || undefined })} placeholder="e.g. hot-date" /></label>
          </div>
        </div>
      )}
    </div>
  );
}

function ResultsTab({ q, set, show, ro }: EditProps) {
  const { stages } = useBoot();
  const setO = (id: string, p: Partial<QuizOutcome>) => { set({ outcomes: q.outcomes.map(o => o.id === id ? { ...o, ...p } : o) }); show({ kind: 'result', outcome_id: id }); };
  const add = () => {
    const id = key('o');
    set({ outcomes: [...q.outcomes, { id, title: 'New result', headline: '{first_name}, here is your result', summary: 'Explain what this result means for them.', next_steps: ['First step'], cta: { label: 'Book a call', kind: 'booking', url: '' }, tag: 'quiz-result', value_cents: 0, color: ACCENTS[q.outcomes.length % ACCENTS.length] }] });
    show({ kind: 'result', outcome_id: id });
  };
  return (
    <>
      <Card title="Personalization">
        <div className="stack">
          <div className="qz-sw"><label className="switch"><input type="checkbox" role="switch" checked={q.ai.personalize} disabled={ro} onChange={() => set({ ai: { ...q.ai, personalize: !q.ai.personalize } })} aria-label="Write each result for the person" /><span /></label><span><strong>Write each result for the person</strong><span className="small muted block">Opens with their name and quotes their answers back with what each one means. Uses the "result page says" line on each answer.</span></span></div>
          {q.ai.personalize && <label className="fld">Voice<select value={q.ai.tone} disabled={ro} onChange={e => set({ ai: { ...q.ai, tone: e.target.value as Quiz['ai']['tone'] } })}><option value="warm">Warm</option><option value="direct">Direct</option><option value="playful">Playful</option></select></label>}
          <p className="small muted">Use <code>{'{first_name}'}</code> in the headline, summary or steps.</p>
        </div>
      </Card>
      {q.outcomes.map(o => (
        <Card key={o.id} title={<span className="row gap-sm"><span className="qz-dot lg" style={{ background: o.color }} />{o.title || 'Untitled result'}</span>} action={<Btn size="sm" kind="ghost" onClick={() => show({ kind: 'result', outcome_id: o.id })}>Preview</Btn>}>
          <div className="stack">
            <div className="row gap-sm wrap">
              <label className="fld grow">Result name<input value={o.title} readOnly={ro} onChange={e => setO(o.id, { title: e.target.value })} /></label>
              <div className="fld">Colour<div className="row gap-sm">{ACCENTS.concat(['#2B8A3E', '#E67700']).slice(0, 7).map(c => <button key={c} className={`qz-swatch sm ${o.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={o.color === c} disabled={ro} onClick={() => setO(o.id, { color: c })} />)}</div></div>
            </div>
            <label className="fld">Headline<input value={o.headline} readOnly={ro} onChange={e => setO(o.id, { headline: e.target.value })} /></label>
            <label className="fld">Summary<textarea rows={3} value={o.summary} readOnly={ro} onChange={e => setO(o.id, { summary: e.target.value })} /></label>
            <label className="fld">Next steps (one per line)<textarea rows={3} value={o.next_steps.join('\n')} readOnly={ro} onChange={e => setO(o.id, { next_steps: e.target.value.split('\n') })} /></label>
            <div className="row gap-sm wrap">
              <label className="fld">Button does<select value={o.cta.kind} disabled={ro} onChange={e => setO(o.id, { cta: { ...o.cta, kind: e.target.value as QuizOutcome['cta']['kind'] } })}><option value="booking">Open booking (Calendly)</option><option value="dm">Open an Instagram DM</option><option value="link">Open a link</option></select></label>
              <label className="fld grow">Button text<input value={o.cta.label} readOnly={ro} onChange={e => setO(o.id, { cta: { ...o.cta, label: e.target.value } })} /></label>
              {o.cta.kind === 'link' && <label className="fld grow">Link<input value={o.cta.url} readOnly={ro} placeholder="https://" onChange={e => setO(o.id, { cta: { ...o.cta, url: e.target.value } })} /></label>}
            </div>
            <div className="row gap-sm wrap">
              <label className="fld">Tag the contact<input value={o.tag} readOnly={ro} onChange={e => setO(o.id, { tag: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /></label>
              <label className="fld">Deal value ($)<input type="number" min={0} value={o.value_cents / 100} readOnly={ro} onChange={e => setO(o.id, { value_cents: Math.max(0, Math.round(Number(e.target.value) * 100)) })} /></label>
              <span className="small muted qz-stagehint">Deal goes to {stages.find(s => s.id === q.crm.stage_id)?.name ?? 'no stage'} (set in Lead capture & CRM)</span>
            </div>
            {!ro && q.outcomes.length > 2 && <div><Btn size="sm" kind="danger" onClick={() => set({ outcomes: q.outcomes.filter(x => x.id !== o.id) })}>Delete result</Btn></div>}
          </div>
        </Card>
      ))}
      {!ro && <div><Btn onClick={add} disabled={q.outcomes.length >= 6}>Add result</Btn></div>}
    </>
  );
}

function CaptureTab({ q, set, show, ro }: EditProps) {
  const { stages, users } = useBoot();
  const ints = useQuery(() => crm.listIntegrations());
  const slack = ints?.find(i => i.provider === 'slack' && i.status === 'connected');
  const C = q.capture; const M = q.crm;
  const setC = (p: Partial<Quiz['capture']>) => { set({ capture: { ...C, ...p } }); show({ kind: 'capture' }); };
  const setM = (p: Partial<Quiz['crm']>) => set({ crm: { ...M, ...p } });
  const sw = (on: boolean, label: string, sub: string, flip: () => void) => (
    <div className="qz-sw"><label className="switch"><input type="checkbox" role="switch" checked={on} disabled={ro} onChange={flip} aria-label={label} /><span /></label><span><strong>{label}</strong>{sub && <span className="small muted block">{sub}</span>}</span></div>
  );
  return (
    <>
      <Card title="Email screen" action={<span className="small muted">Shown after the last question, before the result</span>}>
        <div className="stack">
          <label className="fld">Title<input value={C.title} readOnly={ro} onChange={e => setC({ title: e.target.value })} /></label>
          <label className="fld">Line under it<input value={C.sub} readOnly={ro} onChange={e => setC({ sub: e.target.value })} /></label>
          {sw(C.ask_name, 'Ask for first name', 'Used in the headline and emails', () => setC({ ask_name: !C.ask_name }))}
          {sw(C.ask_ig, 'Ask for Instagram username', 'Joins the quiz to their DMs and comments if they already talk to you', () => setC({ ask_ig: !C.ask_ig }))}
          {sw(C.ask_phone, 'Ask for phone', 'Optional field', () => setC({ ask_phone: !C.ask_phone }))}
          <label className="fld">Consent line (they must tick it)<input value={C.consent} readOnly={ro} onChange={e => setC({ consent: e.target.value })} /></label>
          <label className="fld">Button<input value={C.button} readOnly={ro} onChange={e => setC({ button: e.target.value })} /></label>
        </div>
      </Card>
      <SavedFields q={q} set={set} ro={ro} />
      <Card title="When someone finishes">
        <div className="stack">
          <p className="small muted">The contact is matched by Instagram username, then email or phone, so a quiz never creates a duplicate of someone already in your DMs.</p>
          <label className="fld">Tag everyone who finishes<input value={M.tag} readOnly={ro} onChange={e => setM({ tag: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /></label>
          {sw(M.create_deal, 'Create a deal', "Sized by the result's deal value, unless they already have an open deal", () => setM({ create_deal: !M.create_deal }))}
          {M.create_deal && <label className="fld">In stage<select value={M.stage_id ?? ''} disabled={ro} onChange={e => setM({ stage_id: e.target.value || null })}>{stages.filter(s => s.kind === 'open').map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
          {sw(M.assign === 'round_robin', 'Assign by round robin', `Uses your round robin settings (${users.filter(u => u.status === 'active').length} people)`, () => setM({ assign: M.assign === 'round_robin' ? 'none' : 'round_robin' }))}
          {sw(M.follow_up_task, 'Add a follow-up for the team', 'People who tick a "hot" answer get one due in 1 hour', () => setM({ follow_up_task: !M.follow_up_task }))}
          {M.follow_up_task && <label className="fld">Due in (hours)<input type="number" min={1} max={72} value={M.task_hours} readOnly={ro} onChange={e => setM({ task_hours: Math.max(1, Math.min(72, Number(e.target.value) || 1)) })} /></label>}
          {sw(M.notify_slack, 'Post new quiz leads to Slack', slack ? `To ${slack.settings.channel ?? 'your channel'}` : 'Slack isn\'t connected. Connect it in Integrations.', () => setM({ notify_slack: !M.notify_slack }))}
          <p className="small">Want more? Every finish fires <strong>Someone finishes a quiz</strong> in <a href="#/automations">Automations</a>, with a filter by result.</p>
        </div>
      </Card>
    </>
  );
}

/** Every question and the contact field its answer fills, in one list, with suggestions from the wording. */
function SavedFields({ q, set, ro }: { q: Quiz; set: (p: Partial<Quiz>) => void; ro: boolean }) {
  const { fields } = useBoot();
  const rows = q.questions.map(qu => ({ qu, sg: qu.field ? null : suggestField(qu.text, fields) }));
  const open = rows.filter(r => r.sg);
  const setField = (id: string, field: string | null) => set({ questions: q.questions.map(x => x.id === id ? { ...x, field } : x) });
  return (
    <Card title="What gets saved to the contact" action={!ro && open.length > 0 ? <Btn size="sm" kind="primary" onClick={() => set({ questions: q.questions.map(x => { const r = rows.find(y => y.qu.id === x.id); return r?.sg ? { ...x, field: r.sg } : x; }) })}>Use {open.length} suggestion{open.length > 1 ? 's' : ''}</Btn> : undefined}>
      <p className="small muted">Answers you save land on the contact, so your team sees them in the inbox and you can filter and message by them later. Everything else stays in the quiz results.</p>
      <ul className="list qz-fieldmap">
        {rows.map(({ qu, sg }, i) => (
          <li key={qu.id} className="row gap-sm wrap">
            <span className="grow"><span className="muted small">Q{i + 1}</span> {qu.text}</span>
            <select aria-label={`Save answers to question ${i + 1} to`} value={qu.field ?? ''} disabled={ro} onChange={e => setField(qu.id, e.target.value || null)}>
              <option value="">Don't save</option>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
            {sg && <span className="badge okay small">Suggested: {fields.find(f => f.key === sg)?.label}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function EmailsTab({ q, set, ro }: { q: Quiz; set: (p: Partial<Quiz>) => void; ro: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [prev, setPrev] = useState<{ id: string; subject: string; body: string; to: string } | null>(null);
  const setE = (id: string, p: Partial<QuizEmail>) => set({ emails: q.emails.map(e => e.id === id ? { ...e, ...p } : e) });
  const sorted = [...q.emails].sort((a, b) => a.delay_h - b.delay_h);
  const when = (h: number) => h === 0 ? 'Right away' : h < 24 ? `After ${h} hours` : `Day ${Math.round(h / 24)}`;
  const preview = async (id: string) => { try { const r = await crm.quizzes.previewEmail(q.id, id); setPrev({ id, ...r }); } catch (e) { toast((e as Error).message, 'err'); } };
  return (
    <Card title="Follow-up emails" action={<span className="small muted">Sent from your connected email. Stop when they book or reply.</span>}>
      <p className="small muted">Instagram only lets you message people who wrote to you in the last 24 hours, and most quiz takers haven't. Email is how the quiz keeps the conversation going. Placeholders: <code>{'{first_name}'}</code> <code>{'{result}'}</code> <code>{'{diagnosis}'}</code> <code>{'{cta}'}</code></p>
      <ol className="qze">
        {sorted.map(e => (
          <li key={e.id} className={e.enabled ? '' : 'off'}>
            <div className="row gap-sm">
              <span className="qze-when">{when(e.delay_h)}</span>
              <button className="link grow left ellip" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>{e.subject}<span className="small muted block">{e.outcome_id ? `Only for ${q.outcomes.find(o => o.id === e.outcome_id)?.title ?? 'a removed result'}` : 'Everyone'}</span></button>
              <Btn size="sm" kind="ghost" onClick={() => void preview(e.id)}>Preview</Btn>
              <label className="switch"><input type="checkbox" role="switch" checked={e.enabled} disabled={ro} onChange={() => setE(e.id, { enabled: !e.enabled })} aria-label={`Send "${e.subject}"`} /><span /></label>
            </div>
            {prev?.id === e.id && <div className="qze-prev"><div className="small muted">To {prev.to} · Subject: <strong>{prev.subject}</strong></div><pre>{prev.body}</pre><button className="link small" onClick={() => setPrev(null)}>Close preview</button></div>}
            {open === e.id && (
              <div className="stack qze-body">
                <div className="row gap-sm wrap">
                  <label className="fld">Send<select value={e.delay_h} disabled={ro} onChange={x => setE(e.id, { delay_h: Number(x.target.value) })}>{[0, 2, 24, 48, 72, 120, 168].map(h => <option key={h} value={h}>{when(h)}</option>)}</select></label>
                  <label className="fld grow">To<select value={e.outcome_id ?? ''} disabled={ro} onChange={x => setE(e.id, { outcome_id: x.target.value || null })}><option value="">Everyone who finishes</option>{q.outcomes.map(o => <option key={o.id} value={o.id}>Only {o.title}</option>)}</select></label>
                </div>
                <label className="fld">Subject<input value={e.subject} readOnly={ro} onChange={x => setE(e.id, { subject: x.target.value })} /></label>
                <label className="fld">Body<textarea rows={6} value={e.body} readOnly={ro} onChange={x => setE(e.id, { body: x.target.value })} /></label>
                {!ro && <div><Btn size="sm" kind="danger" onClick={() => set({ emails: q.emails.filter(x => x.id !== e.id) })}>Delete email</Btn></div>}
              </div>
            )}
          </li>
        ))}
      </ol>
      {!ro && <div><Btn onClick={() => { const id = key('e'); set({ emails: [...q.emails, { id, outcome_id: null, delay_h: 72, subject: 'Checking in, {first_name}', body: 'Hi {first_name},\n\n{cta}', enabled: true }] }); setOpen(id); }}>Add email</Btn></div>}
    </Card>
  );
}

function ShareTab({ q, live, ro }: { q: Quiz; live: boolean; ro: boolean }) {
  const [kw, setKw] = useState('QUIZ');
  const url = publicUrl(q);
  const copy = (t: string) => { void navigator.clipboard?.writeText(t).catch(() => {}); toast('Copied'); };
  const links: [string, string, string][] = [['Link in bio', 'bio', 'Best for always-on traffic'], ['Story link sticker', 'story', 'Post it 2 or 3 times a week'], ['Send in a DM', 'dm', 'Saved reply for "how much?" questions'], ['Ads', 'ad', 'Use as the ad destination']];
  return (
    <>
      {!live && <div className="qz-issues"><strong>This quiz isn't live yet.</strong> Links show a "not live" page until you publish.</div>}
      <Card title="Links by channel" action={<span className="small muted">Each one is tracked separately on the dashboard</span>}>
        <ul className="list">
          {links.map(([label, src, note]) => (
            <li key={src} className="row gap-sm wrap">
              <span className="grow"><strong>{label}</strong><span className="small muted block">{note}</span></span>
              <code className="qz-url">{url}?src={src}</code>
              <Btn size="sm" onClick={() => copy(`${url}?src=${src}`)}>Copy</Btn>
              <Btn size="sm" kind="ghost" onClick={() => go(`/q/${q.slug}/${src}`)}>Open</Btn>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="One-click setups">
        <div className="stack">
          <div className="row gap-sm wrap">
            <span className="grow"><strong>Add to your link in bio</strong><span className="small muted block">Puts "{q.landing.cta}" at the top of your bio page.</span></span>
            <Btn disabled={ro} onClick={() => void run(() => crm.quizzes.shareToBio(q.id), 'Added to your link in bio')}>Add button</Btn>
          </div>
          <div className="row gap-sm wrap">
            <span className="grow"><strong>Comment a keyword, get the quiz in DMs</strong><span className="small muted block">Creates a flow: someone comments the word on any post, they get a private reply with the quiz link.</span></span>
            <input aria-label="Keyword" className="qz-kw" value={kw} onChange={e => setKw(e.target.value.toUpperCase())} />
            <Btn disabled={ro} onClick={() => void (async () => { try { const id = await crm.quizzes.shareViaComment(q.id, kw); toast('Flow created and switched on'); go(`/automations/${id}`); } catch (e) { toast((e as Error).message, 'err'); } })()}>Create flow</Btn>
          </div>
        </div>
      </Card>
      <Card title="Embed on your website">
        <pre className="qz-embed">{`<iframe src="${url}?src=direct" width="100%" height="720" style="border:0" title="${q.name.replace(/"/g, '')}"></iframe>`}</pre>
        <div><Btn size="sm" onClick={() => copy(`<iframe src="${url}?src=direct" width="100%" height="720" style="border:0"></iframe>`)}>Copy embed code</Btn></div>
      </Card>
    </>
  );
}

// ---------- Dashboard
function Dashboard({ q }: { q: Quiz }) {
  const [days, setDays] = useState(14);
  const s = useQuery(() => crm.quizzes.dashboard(q.id, days), [q.id, days]);
  const [openQ, setOpenQ] = useState<string | null>(null);
  if (!s) return <div className="boot">Loading…</div>;
  const funnel: [string, number, string][] = [['Viewed', s.views, 'Opened the quiz page'], ['Started', s.starts, 'Tapped the button'], ['Answered everything', s.answered_all, 'Reached the email screen'], ['Gave email', s.captured, 'Saw their result'], ['Qualified or later', s.booked, 'Moved past New lead'], ['Won', s.won, money(s.won_cents)]];
  const worst = [...s.per_question].sort((a, b) => b.drop - a.drop)[0];
  const maxDay = Math.max(1, ...s.daily.map(d => d.views));
  return (
    <div className="stack">
      <div className="row gap-sm">
        {[7, 14, 30].map(d => <Chip key={d} on={days === d} onClick={() => setDays(d)}>{d} days</Chip>)}
        <div className="grow" />
        <span className="small muted">{s.cta_clicks} tapped the result button</span>
      </div>
      <div className="kpis">
        <Kpi label="Views" value={s.views.toLocaleString()} note={`${pct(s.views ? s.starts / s.views : null)} started`} />
        <Kpi label="Leads" value={String(s.captured)} note={`${pct(s.views ? s.captured / s.views : null, 1)} of views`} />
        <Kpi label="Qualified or later" value={String(s.booked)} note={`${pct(s.captured ? s.booked / s.captured : null)} of leads`} />
        <Kpi label="Won" value={money(s.won_cents)} note={`${s.won} deals`} />
      </div>
      <div className="qzs-grid">
        <Card title="Funnel">
          <ol className="qzs-funnel">
            {funnel.map(([label, n, note], i) => {
              const prev = i ? funnel[i - 1][1] : n;
              return (
                <li key={label}>
                  <span className="qzs-fl"><strong>{label}</strong><span className="small muted block">{note}</span></span>
                  <span className="qzs-fbar"><span style={{ width: `${s.views ? (100 * n) / s.views : 0}%` }} /></span>
                  <span className="num">{n.toLocaleString()}</span>
                  <span className="small muted qzs-step">{i ? pct(prev ? n / prev : null) : ''}</span>
                </li>
              );
            })}
          </ol>
        </Card>
        <Card title="Where people stop" action={worst && worst.drop > 0.05 ? <span className="badge warn">Q{s.per_question.indexOf(worst) + 1} loses the most</span> : undefined}>
          <ul className="hbars qzs-bars">
            {s.per_question.map((p, i) => <li key={p.id} title={p.text}><span className="ellip">Q{i + 1}. {p.text}</span><span className="bar warnbar"><span style={{ width: `${Math.min(100, p.drop * 400)}%` }} /></span><span className="num">{pct(p.drop)}</span></li>)}
          </ul>
          {worst && worst.drop > 0.05 && <p className="small muted">“{worst.text}” loses {pct(worst.drop)} of the people who reach it. Try fewer answers, friendlier wording, or moving it later.</p>}
        </Card>
        <Card title="Results people get">
          <ul className="qzs-out">
            {s.outcomes.map(o => (
              <li key={o.id}>
                <span className="row gap-sm"><span className="qz-dot" style={{ background: o.color }} /><strong className="grow ellip">{o.title}</strong><span className="num">{o.count}</span></span>
                <span className="bar"><span style={{ width: `${s.completes ? (100 * o.count) / s.completes : 0}%`, background: o.color }} /></span>
                <span className="small muted">{o.won} won · {money(o.won_cents)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="By channel">
          <div className="table-wrap"><table className="tbl qzs-tbl"><thead><tr><th>Channel</th><th>Views</th><th>Finished</th><th>Leads</th><th>Finish rate</th></tr></thead>
            <tbody>{s.sources.map(r => <tr key={r.source}><td>{SOURCE_LABEL[r.source]}</td><td className="num">{r.views}</td><td className="num">{r.completes}</td><td className="num">{r.leads}</td><td className="num">{pct(r.rate)}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Views and finishes per day">
          <div className="qzs-days" role="img" aria-label={`Daily views and finishes over ${days} days`}>
            {s.daily.map(d => <span key={d.day} className="qzs-day" title={`${d.day}: ${d.views} views, ${d.completes} finished`}><span className="v" style={{ height: `${(100 * d.views) / maxDay}%` }} /><span className="c" style={{ height: `${(100 * d.completes) / maxDay}%` }} /></span>)}
          </div>
          <div className="row gap-md small muted"><span><span className="qz-dot" style={{ background: '#C7D7F5' }} /> Views</span><span><span className="qz-dot" style={{ background: 'var(--accent)' }} /> Finished</span></div>
        </Card>
        <Card title="Follow-up emails">
          <div className="table-wrap"><table className="tbl qzs-tbl"><thead><tr><th>Email</th><th>Sent</th><th>Opened</th><th>Clicked</th><th>Queued</th></tr></thead>
            <tbody>{s.emails.map(e => <tr key={e.id}><td className="ellip" title={e.subject}>{e.subject}</td><td className="num">{e.sent}</td><td className="num">{pct(e.sent ? e.opened / e.sent : null)}</td><td className="num">{pct(e.sent ? e.clicked / e.sent : null)}</td><td className="num">{e.scheduled}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="How people answer" action={<span className="small muted">Your market research, for free</span>}>
          <ul className="qzs-ans">
            {s.answers.map((a, i) => {
              const tot = Math.max(1, a.options.reduce((x, o) => x + o.count, 0));
              return (
                <li key={a.id}>
                  <button className="link left" onClick={() => setOpenQ(openQ === a.id ? null : a.id)} aria-expanded={openQ === a.id}>Q{i + 1}. {a.text}</button>
                  {openQ === a.id && <ul className="hbars qzs-bars">{a.options.map(o => <li key={o.id}><span className="ellip">{o.label}</span><span className="bar"><span style={{ width: `${(100 * o.count) / tot}%` }} /></span><span className="num">{pct(o.count / tot)}</span></li>)}</ul>}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}
function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="kpi"><span className="small muted">{label}</span><strong>{value}</strong><span className="small muted">{note}</span></div>;
}

// ---------- Leads
function Leads({ q }: { q: Quiz }) {
  const rows = useQuery(() => crm.quizzes.responses(q.id), [q.id]);
  const { stages } = useBoot();
  const now = useNow();
  const [oc, setOc] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  if (!rows) return <div className="boot">Loading…</div>;
  const list = rows.filter(r => !oc || r.response.outcome_id === oc);
  const pick = list.find(r => r.response.id === sel) ?? null;
  const exportCsv = () => {
    const head = ['finished_at', 'name', 'email', 'instagram', 'result', 'source', ...q.questions.map(x => x.text)];
    const body = list.map(r => [r.response.completed_at ?? '', r.response.name, r.response.email, r.response.username, r.outcome?.title ?? '', r.response.source, ...q.questions.map(x => (r.response.answers[x.id] ?? []).map(id => x.options.find(o => o.id === id)?.label ?? '').join('; '))]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toCsv([head, ...body])], { type: 'text/csv' })); a.download = `${q.slug}-leads.csv`; a.click();
  };
  return (
    <div className="qzlead-grid">
      <div className="stack">
        <div className="row gap-sm wrap">
          <Chip on={!oc} onClick={() => setOc(null)} count={rows.length}>All</Chip>
          {q.outcomes.map(o => <Chip key={o.id} on={oc === o.id} onClick={() => setOc(o.id)} count={rows.filter(r => r.response.outcome_id === o.id).length}>{o.title}</Chip>)}
          <div className="grow" />
          <Btn size="sm" onClick={exportCsv}>Export CSV</Btn>
        </div>
        {!list.length ? <Empty title="No leads yet">Share the quiz, or use Simulate → "Someone takes the quiz".</Empty> : (
          <div className="table-wrap">
            <table className="tbl qzl-tbl">
              <thead><tr><th>Lead</th><th>Result</th><th>Channel</th><th>Stage</th><th>Emails</th><th>When</th></tr></thead>
              <tbody>
                {list.slice(0, 80).map(r => {
                  const sent = r.response.emails.filter(e => e.sent_at).length; const opened = r.response.emails.filter(e => e.opened_at).length;
                  return (
                    <tr key={r.response.id} className={sel === r.response.id ? 'on' : ''} onClick={() => setSel(r.response.id)}>
                      <td><button className="link left ellip" onClick={() => setSel(r.response.id)}>{r.response.name}</button><span className="small muted block ellip">{r.response.email}</span></td>
                      <td><span className="row gap-sm"><span className="qz-dot" style={{ background: r.outcome?.color }} /><span className="ellip">{r.outcome?.title}</span></span></td>
                      <td className="small">{SOURCE_LABEL[r.response.source]}</td>
                      <td>{r.stage_id ? <StageBadge stage={stages.find(s => s.id === r.stage_id)} /> : <span className="small muted">-</span>}</td>
                      <td className="small">{sent}/{r.response.emails.length} sent{opened ? ` · ${opened} opened` : ''}</td>
                      <td className="small muted">{ago(r.response.completed_at!, now)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {list.length > 80 && <p className="small muted center">Showing the newest 80 of {list.length}. Export for the rest.</p>}
          </div>
        )}
      </div>
      {pick && <LeadDetail q={q} r={pick} onClose={() => setSel(null)} />}
    </div>
  );
}

export function QuizAnswers({ q, r }: { q: Quiz; r: ResponseRow }) {
  return (
    <ol className="qz-ansl">
      {q.questions.map(x => <li key={x.id}><span className="small muted">{x.text}</span><strong>{(r.response.answers[x.id] ?? []).map(id => x.options.find(o => o.id === id)?.label).filter(Boolean).join(', ') || '-'}</strong></li>)}
    </ol>
  );
}

function LeadDetail({ q, r, onClose }: { q: Quiz; r: ResponseRow; onClose: () => void }) {
  const now = useNow();
  const res = r.response;
  const [prev, setPrev] = useState<{ subject: string; body: string } | null>(null);
  const emails = res.emails.map(e => ({ e, def: q.emails.find(x => x.id === e.email_id) }));
  return (
    <aside className="qzlead-panel card" aria-label="Quiz lead">
      <div className="row gap-sm"><strong className="grow">{res.name}</strong><button className="icon-btn" aria-label="Close" onClick={onClose}>×</button></div>
      <span className="small muted">{res.email}{res.username ? ` · @${res.username}` : ''} · {SOURCE_LABEL[res.source]} · {agoText(res.completed_at!, now)}</span>
      {r.contact ? <Btn size="sm" onClick={() => go(`/contacts/${r.contact!.id}`)}>Open contact</Btn> : <span className="small muted">Historical lead (before this prototype's data). New quiz leads link to a contact.</span>}
      <Section title="Result they saw">
        <div className="row gap-sm"><span className="qz-dot" style={{ background: r.outcome?.color }} /><strong>{r.outcome?.title}</strong></div>
        {res.result && <><p className="small"><strong>{res.result.headline}</strong></p><p className="small">{res.result.intro}</p><ul className="small qz-because-s">{res.result.because.map((b, i) => <li key={i}>{b.why}</li>)}</ul></>}
        {res.cta_clicked_at ? <span className="badge okay">Tapped "{r.outcome?.cta.label}"</span> : <span className="badge muted">Didn't tap the button yet</span>}
      </Section>
      <Section title="Answers"><QuizAnswers q={q} r={r} /></Section>
      <Section title="Emails">
        <ul className="list small">
          {emails.map(({ e, def }) => (
            <li key={e.email_id} className="row gap-sm">
              <span className="grow ellip">{def?.subject.replace('{result}', r.outcome?.title ?? '') ?? 'Removed email'}</span>
              <span className={`badge ${e.clicked_at ? 'okay' : e.opened_at ? 'stage-new' : e.sent_at ? 'muted' : 'warn'}`}>{e.clicked_at ? 'Clicked' : e.opened_at ? 'Opened' : e.sent_at ? 'Sent' : `Sends ${new Date(e.send_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`}</span>
              {def && <button className="link small" onClick={() => void crm.quizzes.previewEmail(q.id, def.id, res.id).then(p => setPrev(p))}>View</button>}
            </li>
          ))}
        </ul>
        {prev && <div className="qze-prev"><div className="small"><strong>{prev.subject}</strong></div><pre>{prev.body}</pre><button className="link small" onClick={() => setPrev(null)}>Close</button></div>}
      </Section>
    </aside>
  );
}
function Section({ title, children }: { title: string; children: ReactNode }) { return <section className="stack qz-sec"><h4>{title}</h4>{children}</section>; }
export type { QuizStats };

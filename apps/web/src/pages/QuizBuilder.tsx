import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, getWorkspaceId } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Field, Icon, PageState, initials } from '../ui';
import { w } from '../product';

interface Option { label: string; goto?: string; outcome?: string; priceMin?: number; priceMax?: number; bedsMin?: number }
interface Result { imageAssetId?: string | null; headline: string; body: string; showListings: boolean; ctaLabel: string; ctaUrl: string }
interface Outcome extends Result { id: string; name: string }
interface Question { id: string; label: string; title: string; type: 'single' | 'multi'; required: boolean; options: Option[] }
interface Content {
  headline: string; intro: string; cta: string; optIn: boolean; questions: Question[];
  capture: { placement: 'before' | 'after'; email: boolean; phone: boolean; instagram: boolean };
  result: Result; outcomes: Outcome[]; cover: 'auto' | 'none' | 'custom'; coverAssetId?: string | null;
  [k: string]: unknown;
}
interface Quiz { id: string; slug: string; kind: string; title: string; published: boolean; views: number; content: Content; cover: string | null; agent: string; tagline: string; handle: string | null }
type Step = 'welcome' | 'capture' | 'result' | string;
const FILTER = (q: Question) => (q.options.some((o) => o.priceMin !== undefined || o.priceMax !== undefined) ? 'price' : q.options.some((o) => o.bedsMin !== undefined) ? 'beds' : 'none');
const num = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(/[^0-9.]/g, '')) || 0);

const img = (assetId: string) => `/api/assets/${assetId}/image?ws=${getWorkspaceId()}`;

/** Choose, replace or remove one photo. The file is stored first; the page then points at it. */
function PhotoField({ pageId, label, hint, assetId, onChange }: { pageId: string; label: string; hint: string; assetId: string | null | undefined; onChange: (assetId: string | null) => void }) {
  const act = useAction();
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const pick = (file: File | undefined) => { if (!file) return; void act.run('up', async () => { const fd = new FormData(); fd.append('image', file, file.name); const r = await api<{ assetId: string }>(`/api/pages/${pageId}/image`, { method: 'POST', form: fd }); onChange(r.assetId); if (input.current) input.current.value = ''; }); };
  return (
    <div className="qz-photo">
      <span className="qz-photo-thumb">{assetId ? <img src={img(assetId)} alt="" /> : <Icon name="review" size={22} />}</span>
      <div className="qz-photo-main">
        <label htmlFor={id} className="field-label">{label}</label>
        <p className="muted small">{hint}</p>
        <div className="row wrap">
          <input id={id} ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
          <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => input.current?.click()}>{act.busy ? 'Uploading…' : assetId ? 'Replace photo' : 'Upload a photo'}</button>
          {assetId && <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => onChange(null)}>Remove</button>}
        </div>
        <ErrorNote error={act.error} />
      </div>
    </div>
  );
}

/** What a visitor sees for the step being edited. It follows the editor as you type. */
function Preview({ q, step, outcomeId }: { q: Quiz; step: Step; outcomeId: string | null }) {
  const c = q.content;
  const cover = c.cover === 'none' ? null : c.cover === 'custom' && c.coverAssetId ? img(c.coverAssetId) : q.cover;
  const r: Result = c.outcomes.find((o) => o.id === outcomeId) ?? c.result;
  const n = c.questions.findIndex((x) => x.id === step);
  const question = n >= 0 ? c.questions[n] : null;
  return (
    <div className="qz-phone">
      <div className="qz-who"><span className="avatar">{initials(q.agent || q.title)}</span><span><strong>{q.agent || q.title}</strong>{q.tagline && <span className="muted small">{q.tagline}</span>}</span></div>
      {cover && <img className="qz-cover" src={cover} alt="" />}
      <div className="qz-body">
        {step === 'welcome' && <><h3 className="qz-h">{c.headline || q.title}</h3>{c.intro && <p className="muted">{c.intro}</p>}<span className="qz-go">{c.cta || 'Start'}</span><p className="muted small">{c.questions.length} {c.questions.length === 1 ? 'question' : 'questions'} · About 1 minute</p></>}
        {question && (
          <>
            <p className="qz-meta"><span className="muted">Question {n + 1} of {c.questions.length}</span><span className="qz-bars">{c.questions.map((_, k) => <i key={k} className={k <= n ? 'on' : ''} />)}</span></p>
            <h3 className="qz-h">{question.label || 'Your question'}</h3>
            {question.type === 'multi' && <p className="muted small">Choose any that apply.</p>}
            {question.options.map((o, k) => <span key={k} className={`qz-opt ${k === 0 ? 'is-on' : ''}`}><span className={`qz-radio ${question.type === 'multi' ? 'is-box' : ''} ${k === 0 ? 'is-on' : ''}`} />{o.label || 'Answer'}</span>)}
            <span className="qz-go">Continue</span><span className="qz-back">Back</span>
          </>
        )}
        {step === 'capture' && (
          <>
            <h3 className="qz-h">{c.capture.placement === 'after' ? 'Want me to send these to you?' : 'Where should I send your matches?'}</h3>
            <span className="qz-field">First name</span>
            {c.capture.instagram && <span className="qz-field">Instagram handle</span>}
            {c.capture.email && <span className="qz-field">Email</span>}
            {c.capture.phone && <span className="qz-field">Phone</span>}
            <p className="small qz-check"><span className="qz-radio is-box" />{q.agent || 'The agent'} may contact me about my request.</p>
            {c.optIn && <p className="small qz-check"><span className="qz-radio is-box" />Send me homebuying tips, too.</p>}
            <span className="qz-go">{c.capture.placement === 'after' ? 'Send them to me' : 'See my matches'}</span>
          </>
        )}
        {step === 'result' && (
          <>
            {r.imageAssetId && <img className="qz-rimg" src={img(r.imageAssetId)} alt="" />}
            <h3 className="qz-h">{r.headline || 'Homes that may fit'}</h3>
            {r.body && <p className="muted">{r.body}</p>}
            {r.showListings && <p className="qz-card"><span className="qz-thumb" />{w('Your confirmed listings that fit the answers')}</p>}
            {r.ctaLabel && r.ctaUrl && <span className="qz-go">{r.ctaLabel}</span>}
          </>
        )}
      </div>
    </div>
  );
}

export function QuizBuilderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useQuery<Quiz>(`/api/pages/${id}`);
  const origin = useQuery<{ origin: string }>('/api/pages').data?.origin ?? '';
  const [p, setP] = useState<Quiz | null>(null);
  const [step, setStep] = useState<Step>('welcome');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<unknown>(null);
  const [routing, setRouting] = useState(false);
  const [outcomeId, setOutcomeId] = useState<string | null>(null);
  const dirty = useRef(false);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { name: useId(), type: useId(), filter: useId(), place: useId(), optin: useId() };
  useEffect(() => { if (q.data && (!p || p.id !== q.data.id)) { setP(q.data); dirty.current = false; } }, [q.data, p]);
  useEffect(() => {
    if (!p || !dirty.current) return;
    setState('saving');
    const t = setTimeout(async () => {
      try { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { title: p.title, content: p.content } }); dirty.current = false; setState('saved'); setError(null); }
      catch (e) { setState('error'); setError(e); }
    }, 700);
    return () => clearTimeout(t);
  }, [p]);

  if (!p) return <div className="page page-xl"><PageState q={q}>{() => null}</PageState></div>;
  if (p.kind !== 'quiz') return <div className="page"><p className="muted">This page is not a quiz. <Link to="/leads">{w('Back to lead capture')}</Link></p></div>;
  const c = p.content;
  const edit = (next: Partial<Content>) => { dirty.current = true; setP({ ...p, content: { ...c, ...next } }); };
  const n = c.questions.findIndex((x) => x.id === step);
  const question = n >= 0 ? c.questions[n] : null;
  const setQ = (patch: Partial<Question>) => edit({ questions: c.questions.map((x, k) => (k === n ? { ...x, ...patch } : x)) });
  const setOpt = (k: number, patch: Partial<Option>) => setQ({ options: question!.options.map((o, j) => (j === k ? { ...o, ...patch } : o)) });
  const move = <T,>(list: T[], from: number, to: number) => { const a = [...list]; const [x] = a.splice(from, 1); a.splice(to, 0, x); return a; };
  // Reordering can leave a "skip to" pointing backwards; those are cleared so the quiz can never loop.
  const tidy = (qs: Question[]) => qs.map((x, k) => ({ ...x, options: x.options.map((o) => (o.goto && o.goto !== 'end' && qs.findIndex((y) => y.id === o.goto) <= k ? { ...o, goto: undefined } : o)) }));
  const moveQ = (from: number, to: number) => edit({ questions: tidy(move(c.questions, from, to)) });
  const addQ = () => { const nid = `q${Date.now().toString(36)}`; edit({ questions: [...c.questions, { id: nid, label: 'Your question', title: `Question ${c.questions.length + 1}`, type: 'single', required: true, options: [{ label: 'First answer' }, { label: 'Second answer' }] }] }); setStep(nid); };
  const delQ = () => { if (!question || !window.confirm(`Delete the question "${question.title || question.label}"?`)) return; edit({ questions: tidy(c.questions.filter((_, k) => k !== n)).map((x) => ({ ...x, options: x.options.map((o) => (o.goto === question.id ? { ...o, goto: undefined } : o)) })) }); setStep('welcome'); };
  const setFilter = (kind: string) => setQ({ options: question!.options.map(({ priceMin, priceMax, bedsMin, ...o }) => (kind === 'price' ? { ...o, priceMin: priceMin ?? 0, priceMax } : kind === 'beds' ? { ...o, bedsMin: bedsMin ?? 1 } : o)) });
  const url = `${origin}/p/${p.slug}`;
  const flush = async () => { if (dirty.current) { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { title: p.title, content: p.content } }); dirty.current = false; setState('saved'); } };
  const publish = () => void act.run('pub', async () => { await flush(); const r = await api<Quiz>(`/api/pages/${p.id}`, { method: 'PATCH', body: { published: !p.published } }); setP({ ...p, published: r.published }); announce(r.published ? 'Your quiz is live.' : 'Your quiz is no longer public.'); });
  const preview = () => void act.run('prev', async () => { await flush(); window.open(`/api/pages/${p.id}/preview?ws=${getWorkspaceId()}`, '_blank', 'noopener'); });
  const remove = () => { if (window.confirm(`Delete the quiz "${p.title}"? Its link stops working. ${w('Leads it collected are kept.')}`)) void act.run('del', async () => { await api(`/api/pages/${p.id}`, { method: 'DELETE' }); navigate('/leads?tab=quizzes'); }); };
  // Results: the default one, plus any the agent adds. `cur` is the one being edited.
  const cur: Result = c.outcomes.find((o) => o.id === outcomeId) ?? c.result;
  const curOutcome = c.outcomes.find((o) => o.id === outcomeId) ?? null;
  const setR = (patch: Partial<Outcome>) => (curOutcome ? edit({ outcomes: c.outcomes.map((o) => (o.id === curOutcome.id ? { ...o, ...patch } : o)) }) : edit({ result: { ...c.result, ...patch } }));
  const addOutcome = () => { const oid = `r${Date.now().toString(36)}`; edit({ outcomes: [...c.outcomes, { id: oid, name: `Result ${c.outcomes.length + 1}`, headline: 'Your result', body: '', showListings: true, ctaLabel: c.result.ctaLabel, ctaUrl: c.result.ctaUrl, imageAssetId: null }] }); setOutcomeId(oid); };
  const delOutcome = () => { if (!curOutcome || !window.confirm(`Delete the result "${curOutcome.name}"? Answers that point at it will go to the standard result.`)) return;
    edit({ outcomes: c.outcomes.filter((o) => o.id !== curOutcome.id), questions: c.questions.map((x) => ({ ...x, options: x.options.map((o) => (o.outcome === curOutcome.id ? { ...o, outcome: undefined } : o)) })) }); setOutcomeId(null); };
  const pointing = (oid: string) => c.questions.reduce((sum, x) => sum + x.options.filter((o) => o.outcome === oid).length, 0);
  const filter = question ? FILTER(question) : 'none';
  const later = question ? c.questions.slice(n + 1) : [];
  const fields = [c.capture.instagram && 'Instagram handle', c.capture.email && 'email', c.capture.phone && 'phone'].filter(Boolean).join(', ');

  return (
    <div className="page page-xl">
      <header className="page-header">
        <div className="page-header-row qz-header">
          <h1>Quiz builder</h1>
          <span className="qz-name"><label htmlFor={ids.name} className="sr-only">Quiz name</label><input id={ids.name} type="text" maxLength={120} value={p.title} onChange={(e) => { dirty.current = true; setP({ ...p, title: e.target.value }); }} /><Icon name="drafts" size={18} /></span>
          <span className={`pill pill-l ${p.published ? 'pill-green' : ''}`}>{p.published ? 'Live' : 'Draft'}</span>
          <span className="push" />
          <span className={`pill pill-l ${state === 'saved' ? 'pill-green' : ''}`} role="status">{state === 'saving' ? 'Saving…' : state === 'error' ? 'Not saved' : <><Icon name="check" size={16} />Saved</>}</span>
          <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={preview}><Icon name="search" size={18} />Preview</button>
          <button type="button" className={`btn btn-large ${p.published ? '' : 'btn-primary'}`} disabled={!!act.busy} onClick={publish}>{p.published ? 'Unpublish' : 'Publish quiz'}</button>
        </div>
        <p className="handle"><Icon name="instagram" size={20} />{p.handle ? `@${p.handle}` : 'No Instagram connected'} <span aria-hidden="true">·</span> {p.published ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a> : 'Link in bio once published'}</p>
      </header>
      {state === 'error' && <ErrorNote error={error} />}
      <ErrorNote error={act.error} />
      {p.published && (
        <section className="card qz-share" aria-label="Share this quiz">
          <div><strong>Send people here from Instagram</strong><p className="muted small">Put the link in your bio or story, or tell people to comment a keyword on your post and have the link sent to them by DM.</p></div>
          <div className="row wrap"><button type="button" className="btn btn-small" onClick={() => void navigator.clipboard?.writeText(url).then(() => announce('Quiz link copied.'))}><Icon name="link" size={16} />Copy link</button><Link className="btn btn-small" to="/automations"><Icon name="bolt" size={16} />Send it when someone comments QUIZ</Link></div>
        </section>
      )}
      <div className="qz-grid">
        <section className="card qz-steps" aria-labelledby="steps-title">
          <h2 id="steps-title">Quiz steps</h2>
          <ul>
            <li><button type="button" className={`qz-step ${step === 'welcome' ? 'is-on' : ''}`} onClick={() => setStep('welcome')}><span className="qz-grip" aria-hidden="true" />Welcome</button></li>
            {c.questions.map((x, k) => (
              <li key={x.id} className="qz-step-row">
                <button type="button" className={`qz-step ${step === x.id ? 'is-on' : ''}`} onClick={() => { setStep(x.id); setRouting(false); }}><span className="qz-grip" aria-hidden="true" /><span className="qz-num">{k + 1}</span><span className="qz-step-name">{x.title || x.label}</span></button>
                <span className="qz-moves"><button type="button" className="icon-btn" disabled={k === 0} aria-label={`Move ${x.title || x.label} up`} onClick={() => moveQ(k, k - 1)}><Icon name="up" size={16} /></button><button type="button" className="icon-btn" disabled={k === c.questions.length - 1} aria-label={`Move ${x.title || x.label} down`} onClick={() => moveQ(k, k + 1)}><Icon name="down" size={16} /></button></span>
              </li>
            ))}
            <li className="qz-sep"><button type="button" className={`qz-step ${step === 'capture' ? 'is-on' : ''}`} onClick={() => setStep('capture')}><Icon name="capture" size={22} />{w('Lead capture')}</button></li>
            <li><button type="button" className={`qz-step ${step === 'result' ? 'is-on' : ''}`} onClick={() => setStep('result')}><Icon name="doc" size={22} />Results{c.outcomes.length ? ` (${c.outcomes.length + 1})` : ''}</button></li>
          </ul>
          <button type="button" className="btn btn-block" disabled={c.questions.length >= 12} onClick={addQ}><Icon name="plus" size={18} />Add question</button>
          <p className="muted small qz-count">{c.questions.length} {c.questions.length === 1 ? 'question' : 'questions'} · About {Math.max(1, Math.round(c.questions.length / 4))} minute{c.questions.length > 6 ? 's' : ''}</p>
        </section>

        <section className="card stack qz-edit" aria-label="Edit this step">
          {step === 'welcome' && (
            <>
              <h2>Welcome</h2>
              <Field label="Headline">{(i) => <input id={i} type="text" maxLength={120} value={c.headline} onChange={(e) => edit({ headline: e.target.value })} />}</Field>
              <Field label="Introduction">{(i) => <textarea id={i} rows={3} maxLength={600} value={c.intro} onChange={(e) => edit({ intro: e.target.value })} />}</Field>
              <Field label="Button label">{(i) => <input id={i} type="text" maxLength={40} value={c.cta} onChange={(e) => edit({ cta: e.target.value })} />}</Field>
              <hr className="rule" />
              <h3>Photo at the top</h3>
              <div className="segmented segmented-scroll" role="group" aria-label="Photo at the top of the quiz">
                <button type="button" aria-pressed={c.cover === 'auto'} onClick={() => edit({ cover: 'auto' })}>{w('Newest listing photo')}</button>
                <button type="button" aria-pressed={c.cover === 'custom'} onClick={() => edit({ cover: 'custom' })}>My own photo</button>
                <button type="button" aria-pressed={c.cover === 'none'} onClick={() => edit({ cover: 'none' })}>No photo</button>
              </div>
              {c.cover === 'auto' && <p className="muted small">{p.cover ? w('Uses the cover photo of your most recently confirmed listing, and changes when you confirm a new one.') : w('You have no confirmed listing with photos yet, so no photo shows.')}</p>}
              {c.cover === 'custom' && <PhotoField pageId={p.id} label="Your photo" hint="Shown wide across the top. JPEG, PNG or WebP." assetId={c.coverAssetId} onChange={(a) => edit({ coverAssetId: a })} />}
            </>
          )}
          {question && (
            <>
              <div className="card-title-row"><h2>{question.title || 'Question'}</h2><button type="button" className="btn btn-quiet btn-small" disabled={c.questions.length <= 1} onClick={delQ}>Delete question</button></div>
              <Field label="Question">{(i) => <input id={i} type="text" maxLength={120} value={question.label} onChange={(e) => setQ({ label: e.target.value })} />}</Field>
              <Field label="Step name" hint={w('Shown in your leads next to the answer.')}>{(i, h) => <input id={i} aria-describedby={h} type="text" maxLength={40} value={question.title} onChange={(e) => setQ({ title: e.target.value })} />}</Field>
              <div className="qz-type">
                <div className="field"><label htmlFor={ids.type}>Answer type</label><select id={ids.type} value={question.type} onChange={(e) => setQ({ type: e.target.value as 'single' | 'multi' })}><option value="single">Single choice</option><option value="multi">Multiple choice</option></select></div>
                <div className="field"><span id="req-label" className="field-label">Required</span><button type="button" role="switch" aria-checked={question.required} aria-labelledby="req-label" className="toggle toggle-warm" onClick={() => setQ({ required: !question.required })}><span /></button></div>
              </div>
              <h3>Answer options</h3>
              <ul className="qz-options">
                {question.options.map((o, k) => (
                  <li key={k}>
                    <span className="qz-moves"><button type="button" className="icon-btn" disabled={k === 0} aria-label={`Move answer ${k + 1} up`} onClick={() => setQ({ options: move(question.options, k, k - 1) })}><Icon name="up" size={16} /></button><button type="button" className="icon-btn" disabled={k === question.options.length - 1} aria-label={`Move answer ${k + 1} down`} onClick={() => setQ({ options: move(question.options, k, k + 1) })}><Icon name="down" size={16} /></button></span>
                    <span className={`qz-radio ${question.type === 'multi' ? 'is-box' : ''}`} aria-hidden="true" />
                    <input type="text" aria-label={`Answer ${k + 1}`} maxLength={60} value={o.label} onChange={(e) => setOpt(k, { label: e.target.value })} />
                    {filter === 'price' && <><input className="qz-n" type="text" inputMode="numeric" aria-label={`Answer ${k + 1} lowest price`} placeholder="From $" value={o.priceMin ?? ''} onChange={(e) => setOpt(k, { priceMin: num(e.target.value) })} /><input className="qz-n" type="text" inputMode="numeric" aria-label={`Answer ${k + 1} highest price`} placeholder="To $" value={o.priceMax ?? ''} onChange={(e) => setOpt(k, { priceMax: num(e.target.value) })} /></>}
                    {filter === 'beds' && <input className="qz-n" type="text" inputMode="numeric" aria-label={`Answer ${k + 1} minimum bedrooms`} placeholder="Min beds" value={o.bedsMin ?? ''} onChange={(e) => setOpt(k, { bedsMin: num(e.target.value) })} />}
                    <button type="button" className="icon-btn" disabled={question.options.length <= 2} aria-label={`Delete answer ${k + 1}`} onClick={() => setQ({ options: question.options.filter((_, j) => j !== k) })}><Icon name="close" size={18} /></button>
                  </li>
                ))}
              </ul>
              <div className="row"><button type="button" className="btn" disabled={question.options.length >= 8} onClick={() => setQ({ options: [...question.options, { label: `Answer ${question.options.length + 1}`, ...(filter === 'beds' ? { bedsMin: 1 } : filter === 'price' ? { priceMin: 0 } : {}) }] })}><Icon name="plus" size={18} />Add answer</button></div>
              <div className="field"><label htmlFor={ids.filter}>Use the answer to choose homes</label><select id={ids.filter} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="none">No, just record it</option><option value="price">Yes, by price range</option><option value="beds">Yes, by bedrooms</option></select></div>
              <div className="qz-routing">
                <button type="button" className="qz-routing-head" aria-expanded={routing} onClick={() => setRouting((r) => !r)}><Icon name="content" size={20} />Answer routing<span className={`chev ${routing ? 'is-open' : ''}`}><Icon name="right" size={18} /></span></button>
                {routing && (
                  <div className="stack">
                    <p className="muted small">Send people who pick an answer straight to a later step. Skipped questions are not asked.</p>
                    {question.options.map((o, k) => (
                      <div key={k} className="form-rows"><label htmlFor={`go-${k}`}>{o.label || `Answer ${k + 1}`}</label>
                        <select id={`go-${k}`} value={o.goto ?? ''} onChange={(e) => setOpt(k, { goto: e.target.value || undefined })}><option value="">Continue to the next step</option>{later.map((x) => <option key={x.id} value={x.id}>Skip to: {x.title || x.label}</option>)}<option value="end">Skip to the end</option></select></div>
                    ))}
                  </div>
                )}
              </div>
              {c.outcomes.length > 0 && (
                <div className="stack">
                  <h3>Which result each answer counts toward</h3>
                  <p className="muted small">The result with the most answers is the one a visitor sees. Answers left on "No result" do not count.</p>
                  {question.options.map((o, k) => (
                    <div key={k} className="form-rows"><label htmlFor={`out-${k}`}>{o.label || `Answer ${k + 1}`}</label>
                      <select id={`out-${k}`} value={o.outcome ?? ''} onChange={(e) => setOpt(k, { outcome: e.target.value || undefined })}><option value="">No result</option>{c.outcomes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
                  ))}
                </div>
              )}
              <hr className="rule" />
              <h3>{w('Lead capture')}</h3>
              <dl className="kv2"><div><dt>Placement</dt><dd>{c.capture.placement === 'before' ? 'Before results' : 'After results'}</dd></div><div><dt>Fields</dt><dd>First name, {fields}</dd></div><div><dt>Marketing opt-in</dt><dd>{c.optIn ? 'Optional' : 'Not shown'}</dd></div></dl>
              <p><button type="button" className="link-btn" onClick={() => setStep('capture')}>Edit capture settings</button></p>
            </>
          )}
          {step === 'capture' && (
            <>
              <h2>{w('Lead capture')}</h2>
              <p className="muted">People coming from Instagram would rather give a handle than an email, so the handle is asked for first.</p>
              <div className="form-rows">
                <label htmlFor={ids.place}>Placement</label>
                <select id={ids.place} value={c.capture.placement} onChange={(e) => edit({ capture: { ...c.capture, placement: e.target.value as 'before' | 'after' } })}><option value="before">Before results</option><option value="after">After results</option></select>
                <label htmlFor={ids.optin}>Marketing opt-in</label>
                <select id={ids.optin} value={c.optIn ? 'optional' : 'off'} onChange={(e) => edit({ optIn: e.target.value === 'optional' })}><option value="off">Not shown</option><option value="optional">Optional</option></select>
              </div>
              <h3>Fields</h3>
              <label className="check"><input type="checkbox" checked disabled readOnly /> First name</label>
              {(['instagram', 'email', 'phone'] as const).map((k) => {
                const only = (['instagram', 'email', 'phone'] as const).filter((x) => c.capture[x]).length === 1 && c.capture[k];
                return <label key={k} className="check"><input type="checkbox" checked={c.capture[k]} disabled={only} onChange={(e) => edit({ capture: { ...c.capture, [k]: e.target.checked } })} /> {k === 'instagram' ? 'Instagram handle' : k === 'email' ? 'Email' : 'Phone'}</label>;
              })}
              <p className="muted small">{w('A visitor must give at least one of the fields you ask for, and always ticks a box agreeing to be contacted. New leads land in Lead capture → Leads.')}</p>
            </>
          )}
          {step === 'result' && (
            <>
              <h2>Results</h2>
              <p className="muted small">Everyone sees the standard result unless their answers point at another one. Add results for the different kinds of visitor you want to speak to, then set which answers count toward each under every question.</p>
              <ul className="qz-results" aria-label="Results">
                <li><button type="button" className={`qz-result ${!curOutcome ? 'is-on' : ''}`} aria-pressed={!curOutcome} onClick={() => setOutcomeId(null)}><strong>Standard result</strong><span className="muted small">{c.outcomes.length ? 'Shown when no other result wins' : 'Shown to everyone'}</span></button></li>
                {c.outcomes.map((o) => <li key={o.id}><button type="button" className={`qz-result ${curOutcome?.id === o.id ? 'is-on' : ''}`} aria-pressed={curOutcome?.id === o.id} onClick={() => setOutcomeId(o.id)}><strong>{o.name || 'Result'}</strong><span className={`small ${pointing(o.id) ? 'muted' : 'qz-warn'}`}>{pointing(o.id) ? `${pointing(o.id)} ${pointing(o.id) === 1 ? 'answer points' : 'answers point'} here` : 'No answers point here yet'}</span></button></li>)}
              </ul>
              <div className="row"><button type="button" className="btn btn-small" disabled={c.outcomes.length >= 6} onClick={addOutcome}><Icon name="plus" size={16} />Add a result</button></div>
              <hr className="rule" />
              <div className="card-title-row"><h3>{curOutcome ? curOutcome.name || 'Result' : 'Standard result'}</h3>{curOutcome && <button type="button" className="btn btn-quiet btn-small" onClick={delOutcome}>Delete result</button>}</div>
              {curOutcome && <Field label="Name" hint={w('For you only. It is saved on each lead so you know which result they got.')}>{(i, h) => <input id={i} aria-describedby={h} type="text" maxLength={60} value={curOutcome.name} onChange={(e) => setR({ name: e.target.value })} />}</Field>}
              <Field label="Headline">{(i) => <input id={i} type="text" maxLength={120} value={cur.headline} onChange={(e) => setR({ headline: e.target.value })} />}</Field>
              <Field label="Message">{(i) => <textarea id={i} rows={3} maxLength={600} value={cur.body} onChange={(e) => setR({ body: e.target.value })} />}</Field>
              <PhotoField key={curOutcome?.id ?? 'standard'} pageId={p.id} label="Result photo (optional)" hint="Shown above the headline. JPEG, PNG or WebP." assetId={cur.imageAssetId} onChange={(a) => setR({ imageAssetId: a })} />
              <label className="check"><input type="checkbox" checked={cur.showListings} onChange={(e) => setR({ showListings: e.target.checked })} /> {w('Show my confirmed listings that fit their answers')}</label>
              <div className="lead-grid">
                <Field label="Button label (optional)">{(i) => <input id={i} type="text" maxLength={40} placeholder={w('Message me on Instagram')} value={cur.ctaLabel} onChange={(e) => setR({ ctaLabel: e.target.value })} />}</Field>
                <Field label="Button link">{(i) => <input id={i} type="url" maxLength={300} placeholder="https://" value={cur.ctaUrl} onChange={(e) => setR({ ctaUrl: e.target.value })} />}</Field>
              </div>
              {p.handle && !cur.ctaUrl && <div className="row"><button type="button" className="btn btn-small" onClick={() => setR({ ctaLabel: cur.ctaLabel || w('Message me on Instagram'), ctaUrl: `https://ig.me/m/${p.handle}` })}><Icon name="instagram" size={16} />Link the button to my Instagram messages</button></div>}
            </>
          )}
        </section>

        <section className="card qz-preview" aria-labelledby="pv-title">
          <h2 id="pv-title">Visitor preview</h2>
          <Preview q={p} step={step} outcomeId={outcomeId} />
        </section>
      </div>
      <div className="row"><button type="button" className="btn btn-danger-quiet btn-small" disabled={!!act.busy} onClick={remove}>Delete this quiz</button></div>
    </div>
  );
}

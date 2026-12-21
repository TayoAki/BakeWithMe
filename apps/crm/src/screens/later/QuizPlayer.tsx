// The public quiz: landing -> questions -> capture -> personalized results.
// The same component renders the live page (#/q/<slug>) and the builder's phone preview, where
// nothing is recorded and the result is computed locally.
import { useEffect, useRef, useState } from 'react';
import { crm } from '../api/http';
import { diagnose, score, type Diagnosis, type Quiz, type QuizOutcome, type QuizSource } from '../api/quiz';
import { useQuery } from '../lib/hooks';

export type Step = { kind: 'landing' } | { kind: 'question'; i: number } | { kind: 'capture' } | { kind: 'result'; outcome_id?: string };
type Res = { outcome: QuizOutcome; result: Diagnosis; scores: Record<string, number> };

export function QuizPublic({ slug, mode }: { slug: string; mode?: string }) {
  const preview = mode === 'preview';
  const source = (['bio', 'story', 'dm', 'ad', 'comment'].includes(mode ?? '') ? mode : 'direct') as QuizSource;
  const q = useQuery(() => crm.quizzes.bySlug(slug, preview), [slug, preview]);
  if (q === undefined) return <div className="qz-page"><div className="boot">Loading…</div></div>;
  if (q === null) return <div className="qz-page theme-clean"><div className="qz-card"><h1 className="qz-h1">This quiz isn't live right now</h1><p>Check back soon, or message us on Instagram.</p></div></div>;
  return (
    <div className={`qz-page theme-${q.theme}`} style={{ ['--qa' as string]: q.accent }}>
      {preview && <div className="qz-previewbar">Preview. Answers aren't saved. <a href={`#/quizzes/${q.id}`}>Back to the builder</a></div>}
      <QuizPlayer quiz={q} preview={preview} source={source} />
      <footer className="qz-foot">Made with igcrm</footer>
    </div>
  );
}

export function QuizPlayer({ quiz: q, preview, source = 'direct', jump, frame }: { quiz: Quiz; preview: boolean; source?: QuizSource; jump?: { step: Step; n: number }; frame?: boolean }) {
  const [step, setStep] = useState<Step>({ kind: 'landing' });
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [rid, setRid] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ name: '', email: '', username: '', phone: '', consent: false });
  const [ctaDone, setCtaDone] = useState(false);
  const viewed = useRef(false);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!preview && !viewed.current) { viewed.current = true; crm.quizzes.view(q.id, source); } }, [preview, q.id, source]);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, [step]);
  // Builder jumps straight to a screen; fill sample answers so results render.
  useEffect(() => {
    if (!jump) return;
    const s = jump.step;
    setErr('');
    if (s.kind === 'result') {
      const o = q.outcomes.find(x => x.id === s.outcome_id) ?? q.outcomes[0];
      if (!o) return;
      const sample: Record<string, string[]> = {};
      for (const qu of q.questions) { const best = [...qu.options].sort((a, b) => (b.points[o.id] ?? 0) - (a.points[o.id] ?? 0))[0]; if (best) sample[qu.id] = [best.id]; }
      setAnswers(sample);
      setRes({ outcome: o, result: diagnose(q, sample, form.name || 'Alex', o.id), scores: score(q, sample).scores });
    }
    setStep(s);
  }, [jump?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = q.questions.length;
  const begin = async () => {
    setErr('');
    if (!preview) { try { setRid(await crm.quizzes.start(q.id, source)); } catch (e) { setErr((e as Error).message); return; } }
    setStep(total ? { kind: 'question', i: 0 } : { kind: 'capture' });
  };
  const next = async (i: number, picked: string[]) => {
    setErr('');
    const qu = q.questions[i];
    if (!picked.length) { setErr('Pick an answer to continue.'); return; }
    setAnswers(a => ({ ...a, [qu.id]: picked }));
    if (!preview && rid) { try { await crm.quizzes.answer(rid, qu.id, picked); } catch (e) { setErr((e as Error).message); return; } }
    setStep(i + 1 < total ? { kind: 'question', i: i + 1 } : { kind: 'capture' });
  };
  const submit = async () => {
    setErr(''); setBusy(true);
    try {
      if (preview) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) throw new Error('Check your email address.');
        if (!form.consent) throw new Error('Tick the box so we can email your results.');
        const { scores, outcome_id } = score(q, answers);
        const o = q.outcomes.find(x => x.id === outcome_id)!;
        await new Promise(r => setTimeout(r, 500));
        setRes({ outcome: o, result: diagnose(q, answers, form.name || form.email.split('@')[0], o.id), scores });
      } else {
        const r = await crm.quizzes.complete(rid!, form);
        setRes({ outcome: r.outcome, result: r.result, scores: score(q, answers).scores });
      }
      setStep({ kind: 'result' });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const restart = () => { setStep({ kind: 'landing' }); setAnswers({}); setRes(null); setRid(null); setCtaDone(false); setErr(''); };

  return (
    <div className={`qz ${frame ? 'in-frame' : ''}`} ref={top}>
      {step.kind === 'landing' && (
        <section className="qz-card qz-landing">
          {q.landing.eyebrow && <span className="qz-eyebrow">{q.landing.eyebrow}</span>}
          <h1 className="qz-h1">{q.landing.headline}</h1>
          {q.landing.sub && <p className="qz-sub">{q.landing.sub}</p>}
          {q.landing.bullets.filter(Boolean).length > 0 && <ul className="qz-bullets">{q.landing.bullets.filter(Boolean).map((b, i) => <li key={i}>{b}</li>)}</ul>}
          <button className="qz-btn" onClick={() => void begin()}>{q.landing.cta || 'Start'}</button>
          {q.landing.time_note && <span className="qz-note">{q.landing.time_note}</span>}
          {err && <p className="qz-err" role="alert">{err}</p>}
        </section>
      )}
      {step.kind === 'question' && q.questions[step.i] && (
        <Question key={q.questions[step.i].id} q={q} i={step.i} initial={answers[q.questions[step.i].id] ?? []} onBack={() => setStep(step.i ? { kind: 'question', i: step.i - 1 } : { kind: 'landing' })} onNext={p => void next(step.i, p)} err={err} />
      )}
      {step.kind === 'capture' && (
        <section className="qz-card">
          <Progress i={total} total={total} />
          <h2 className="qz-h2">{q.capture.title}</h2>
          {q.capture.sub && <p className="qz-sub">{q.capture.sub}</p>}
          <form className="qz-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
            {q.capture.ask_name && <label>First name<input autoComplete="given-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>}
            <label>Email<input type="email" autoComplete="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required /></label>
            {q.capture.ask_ig && <label>Instagram username <span className="qz-opt">optional, so we can find your DMs</span><input value={form.username} placeholder="@yourname" onChange={e => setForm({ ...form, username: e.target.value })} /></label>}
            {q.capture.ask_phone && <label>Phone <span className="qz-opt">optional</span><input type="tel" autoComplete="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>}
            <label className="qz-consent"><input type="checkbox" checked={form.consent} onChange={e => setForm({ ...form, consent: e.target.checked })} /><span>{q.capture.consent}</span></label>
            {err && <p className="qz-err" role="alert">{err}</p>}
            <button className="qz-btn" type="submit" disabled={busy}>{busy ? (q.ai.personalize ? 'Writing your results…' : 'One moment…') : q.capture.button}</button>
          </form>
          <button className="qz-back" onClick={() => setStep({ kind: 'question', i: total - 1 })}>← Back</button>
        </section>
      )}
      {step.kind === 'result' && res && (
        <Result q={q} res={res} preview={preview} ctaDone={ctaDone} onCta={() => { setCtaDone(true); if (!preview && rid) crm.quizzes.ctaClick(rid); }} onRestart={restart} />
      )}
    </div>
  );
}

function Progress({ i, total }: { i: number; total: number }) {
  return <div className="qz-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={i} aria-label="Quiz progress"><span style={{ width: `${total ? (100 * i) / total : 0}%` }} /></div>;
}

function Question({ q, i, initial, onBack, onNext, err }: { q: Quiz; i: number; initial: string[]; onBack: () => void; onNext: (picked: string[]) => void; err: string }) {
  const qu = q.questions[i];
  const [picked, setPicked] = useState<string[]>(initial);
  const multi = qu.kind === 'multi';
  const toggle = (id: string) => {
    if (!multi) { setPicked([id]); onNext([id]); return; } // single choice moves on by itself
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  };
  return (
    <section className="qz-card">
      <Progress i={i} total={q.questions.length} />
      <span className="qz-count">Question {i + 1} of {q.questions.length}</span>
      <h2 className="qz-h2">{qu.text}</h2>
      {qu.help && <p className="qz-sub">{qu.help}</p>}
      <div className="qz-opts" role={multi ? 'group' : 'radiogroup'} aria-label={qu.text}>
        {qu.options.map(o => (
          <button key={o.id} role={multi ? 'checkbox' : 'radio'} aria-checked={picked.includes(o.id)} className={`qz-opt-btn ${picked.includes(o.id) ? 'on' : ''}`} onClick={() => toggle(o.id)}>
            {o.emoji && <span className="qz-emoji" aria-hidden>{o.emoji}</span>}<span>{o.label}</span>{multi && <span className="qz-check" aria-hidden>{picked.includes(o.id) ? '✓' : ''}</span>}
          </button>
        ))}
      </div>
      {err && <p className="qz-err" role="alert">{err}</p>}
      <div className="qz-nav">
        <button className="qz-back" onClick={onBack}>← Back</button>
        {multi && <button className="qz-btn sm" onClick={() => onNext(picked)} disabled={!picked.length}>Next</button>}
      </div>
    </section>
  );
}

function Result({ q, res, preview, ctaDone, onCta, onRestart }: { q: Quiz; res: Res; preview: boolean; ctaDone: boolean; onCta: () => void; onRestart: () => void }) {
  const { outcome: o, result: r, scores } = res;
  const max = Math.max(1, ...Object.values(scores));
  const ranked = q.outcomes.map(x => ({ x, s: scores[x.id] ?? 0 })).sort((a, b) => b.s - a.s);
  const runnerUp = ranked[1] && ranked[1].s > 0 ? ranked[1] : null;
  const second = ranked.find(x => x.x.id !== o.id)?.s ?? 0;
  const match = Math.round(Math.max(55, Math.min(98, 70 + (28 * ((scores[o.id] ?? 0) - second)) / max)));
  const ctaNote = o.cta.kind === 'booking' ? 'Opens our booking calendar.' : o.cta.kind === 'dm' ? 'Opens a chat with us on Instagram, with your result attached.' : '';
  return (
    <section className="qz-card qz-result">
      <span className="qz-eyebrow">Your result</span>
      <div className="qz-outcome" style={{ ['--oc' as string]: o.color }}><span className="qz-dot" aria-hidden />{o.title}<span className="qz-match">{match}% match</span></div>
      <h1 className="qz-h1">{r.headline}</h1>
      <p className="qz-lede">{r.intro}</p>
      {r.because.length > 0 && <>
        <h3 className="qz-h3">Why we picked this for you</h3>
        <ul className="qz-because">{r.because.map((b, i) => <li key={i}><span className="qz-said">You said “{b.a}”</span>{b.why}</li>)}</ul>
      </>}
      {r.next_steps.length > 0 && <>
        <h3 className="qz-h3">What to do next</h3>
        <ol className="qz-steps">{r.next_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      </>}
      <button className="qz-btn" onClick={onCta}>{o.cta.label}</button>
      {ctaNote && <span className="qz-note">{ctaDone ? (preview ? 'In the live quiz this opens your booking link or Instagram DM.' : 'Opening…') : ctaNote}</span>}
      {runnerUp && <p className="qz-runner">Close second: <strong>{runnerUp.x.title}</strong>. We'll mention it in your email too.</p>}
      <div className="qz-scores" aria-label="How your answers scored">
        {ranked.map(({ x, s }) => <div key={x.id} className="qz-srow"><span>{x.title}</span><span className="qz-sbar"><span style={{ width: `${(100 * s) / max}%`, background: x.color }} /></span></div>)}
      </div>
      {r.written_by === 'ai' && <p className="qz-ai">Written for you from your answers.</p>}
      <button className="qz-back" onClick={onRestart}>Take it again</button>
    </section>
  );
}

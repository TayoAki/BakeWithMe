// The brand setup: a short walk through how the brand sounds and what it promises. Every drafted reply follows it.
import { useEffect, useId, useState } from 'react';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Field } from '../ui';
import { isStore, w } from '../product';

interface Profile {
  about: string; audience: string;
  voice: { person: 'we' | 'i'; formality: 'relaxed' | 'balanced' | 'polished'; emoji: 'never' | 'sometimes' | 'often'; greeting: string; signoff: string; summary: string; phrases: string[]; avoid: string[]; samples: string[] };
  never: string[]; policies: Record<string, string>; completedAt?: string | null;
}
const NEVER: [string, string][] = [['salesy', 'Hype or hard sell'], ['corporate', 'Stiff and corporate'], ['slang', 'Slang and shorthand'], ['emoji_heavy', 'Lots of emoji'], ['pushy', 'Pressure and false urgency'], ['overfamiliar', 'Pet names ("hun", "babe")'], ['jokey', 'Jokes and sarcasm']];
const POLICIES: [string, string, string][] = isStore() ? [
  ['shipping', 'Shipping', 'Where you ship, how long it takes, and what it costs. For example: We ship worldwide. US orders arrive in 3 to 5 business days. Free over $200.'],
  ['returns', 'Returns and exchanges', 'For example: Exchanges within 14 days, unworn. Custom pieces cannot be returned.'],
  ['sizing', 'Sizing and fit help', 'For example: Made to measure. We can take your measurements by video call.'],
  ['payment', 'Payment', 'For example: Cards and Apple Pay at checkout. Deposits of 50% on custom orders.'],
  ['discounts', 'Discounts', 'For example: 10% off a first order with code WELCOME. No other discounts.'],
  ['locations', 'Where to find you', 'Showrooms, opening hours, appointments.'],
  ['contact', 'Order problems', 'Where to send someone with a problem. For example: Email orders@yourbrand.com with your order number.'],
  ['other', 'Anything else replies should know', w('Lead times, care, gift wrapping, wholesale.')],
] : [
  ['locations', 'Areas you serve', 'Neighbourhoods and cities you work in.'],
  ['contact', 'How to reach you', 'Phone, email, office hours.'],
  ['payment', w('How you work with clients'), 'For example: Buyer consultations are free. I work by appointment.'],
  ['other', 'Anything else replies should know', 'Brokerage, licence details, team members.'],
];
const STEPS = ['About', 'Voice', 'Never', 'Policies', 'Review'] as const;
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const Choice = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => {
  const id = useId();
  return <div className="field"><span id={id} className="field-label">{label}</span><div className="segmented" role="group" aria-labelledby={id}>{options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}</div></div>;
};

export function BrandSetup() {
  const q = useQuery<Profile>('/api/brand-profile');
  const act = useAction();
  const announce = useAnnounce();
  const [p, setP] = useState<Profile | null>(null);
  const [step, setStep] = useState(0);
  const [sample, setSample] = useState('');
  useEffect(() => { if (q.data && !p) setP(q.data); }, [q.data, p]);
  if (!p) return <section className="card"><span className="sk sk-block" /><ErrorNote error={q.error} /></section>;
  const v = p.voice;
  const voice = (patch: Partial<Profile['voice']>) => setP({ ...p, voice: { ...v, ...patch } });
  const save = (done: boolean, said: string) => act.run('save', async () => { const r = await api<Profile>('/api/brand-profile', { method: 'PUT', body: { ...p, done } }); setP(r); announce(said); });
  const go = (n: number) => { void save(false, 'Saved.').then(() => setStep(n)); };
  const addSample = () => { if (sample.trim()) { voice({ samples: [...v.samples, sample.trim()].slice(0, 12) }); setSample(''); } };
  const pull = () => void act.run('pull', async () => { const r = await api<{ samples: string[] }>('/api/brand-profile/samples'); if (!r.samples.length) throw new Error('No captions were found on your Instagram account yet. Paste a few things you have written instead.'); voice({ samples: [...new Set([...v.samples, ...r.samples])].slice(0, 12) }); });
  const read = () => void act.run('read', async () => { const r = await api<Pick<Profile['voice'], 'summary' | 'phrases' | 'avoid' | 'person' | 'formality' | 'emoji'>>('/api/brand-profile/voice', { body: { samples: v.samples } }); voice(r); announce('Voice read from your samples. Change anything that is not right.'); });
  const filled = POLICIES.filter(([k]) => p.policies[k]?.trim()).length;
  return (
    <section className="card stack" aria-labelledby="bs-title">
      <div><h2 id="bs-title">Brand voice and policies</h2><p className="muted">Five short steps. Replies are written the way you describe here, and may only state the policies you give. {p.completedAt ? 'You can change any of it at any time.' : 'Nothing here is required; fill in what you can.'}</p></div>
      <ol className="bs-steps" aria-label="Steps">{STEPS.map((s, n) => <li key={s}><button type="button" aria-current={step === n ? 'step' : undefined} className={step === n ? 'is-on' : ''} onClick={() => go(n)}><span>{n + 1}</span>{s}</button></li>)}</ol>

      {step === 0 && <div className="stack">
        <Field label="What do you sell, in a sentence or two?" hint={isStore() ? 'For example: Made-to-measure suits, tuxedos and shirts, cut and finished by hand.' : 'For example: I help first-time buyers in East Atlanta find and close on their first home.'}>{(id, hint) => <textarea id={id} rows={3} maxLength={600} aria-describedby={hint} value={p.about} onChange={(e) => setP({ ...p, about: e.target.value })} />}</Field>
        <Field label="Who is it for?" hint="The people who write to you: who they are and what they usually want to know.">{(id, hint) => <textarea id={id} rows={2} maxLength={400} aria-describedby={hint} value={p.audience} onChange={(e) => setP({ ...p, audience: e.target.value })} />}</Field>
      </div>}

      {step === 1 && <div className="stack">
        <div className="stack-s"><h3 className="rec-h">Show how you write</h3><p className="muted small">Add a few captions or replies you wrote yourself. Three or more gives a better read.</p>
          {v.samples.length > 0 && <ul className="bs-samples">{v.samples.map((s, n) => <li key={n}><span>{s}</span><button type="button" className="link-btn" onClick={() => voice({ samples: v.samples.filter((_, i) => i !== n) })}>Remove</button></li>)}</ul>}
          <label className="sr-only" htmlFor="bs-sample">A sample of your writing</label><textarea id="bs-sample" rows={2} maxLength={1200} placeholder="Paste something you wrote" value={sample} onChange={(e) => setSample(e.target.value)} />
          <div className="row wrap"><button type="button" className="btn btn-small" disabled={!sample.trim()} onClick={addSample}>Add sample</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={pull}>{act.busy === 'pull' ? 'Looking…' : 'Use my Instagram captions'}</button>
            <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy || v.samples.length < 2} onClick={read}>{act.busy === 'read' ? 'Reading…' : 'Read my voice from these'}</button></div></div>
        <Field label="How you write" hint="Written for you from your samples, or describe it yourself. This is what replies follow.">{(id, hint) => <textarea id={id} rows={4} maxLength={900} aria-describedby={hint} placeholder="For example: Short, confident sentences. Warm but never gushing. Names the product, then the detail that matters." value={v.summary} onChange={(e) => voice({ summary: e.target.value })} />}</Field>
        <div className="bs-row">
          <Choice label="Speak as" value={v.person} options={[['we', 'We'], ['i', 'I']]} onChange={(person) => voice({ person })} />
          <Choice label="Tone" value={v.formality} options={[['relaxed', 'Relaxed'], ['balanced', 'Balanced'], ['polished', 'Polished']]} onChange={(formality) => voice({ formality })} />
          <Choice label="Emoji" value={v.emoji} options={[['never', 'Never'], ['sometimes', 'Sometimes'], ['often', 'Often']]} onChange={(emoji) => voice({ emoji })} />
        </div>
        <div className="grid-3">
          <Field label="Greeting" hint="Optional. For example: Hi there">{(id, hint) => <input id={id} type="text" maxLength={60} aria-describedby={hint} value={v.greeting} onChange={(e) => voice({ greeting: e.target.value })} />}</Field>
          <Field label="Sign-off" hint="Optional. For example: The Nyoni team">{(id, hint) => <input id={id} type="text" maxLength={60} aria-describedby={hint} value={v.signoff} onChange={(e) => voice({ signoff: e.target.value })} />}</Field>
          <Field label="Phrases you use" hint="Separate with commas.">{(id, hint) => <input id={id} type="text" aria-describedby={hint} value={v.phrases.join(', ')} onChange={(e) => voice({ phrases: list(e.target.value).slice(0, 12) })} />}</Field>
        </div>
      </div>}

      {step === 2 && <div className="stack">
        <fieldset className="field"><legend>Your brand should never sound like</legend><div className="bs-checks">{NEVER.map(([k, l]) => <label key={k}><input type="checkbox" checked={p.never.includes(k)} onChange={(e) => setP({ ...p, never: e.target.checked ? [...p.never, k] : p.never.filter((x) => x !== k) })} /><span>{l}</span></label>)}</div></fieldset>
        <Field label="Words never to use" hint="Separate with commas. For example: cheap, deal, hurry">{(id, hint) => <input id={id} type="text" aria-describedby={hint} value={v.avoid.join(', ')} onChange={(e) => voice({ avoid: list(e.target.value).slice(0, 20) })} />}</Field>
      </div>}

      {step === 3 && <div className="stack">
        <p className="note"><span>A reply may only promise what is written here. Leave one empty and replies say "let me check" instead of guessing.</span></p>
        {POLICIES.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}>{(id, h) => <textarea id={id} rows={2} maxLength={600} aria-describedby={h} value={p.policies[k] ?? ''} onChange={(e) => setP({ ...p, policies: { ...p.policies, [k]: e.target.value } })} />}</Field>)}
      </div>}

      {step === 4 && <div className="stack">
        <dl className="bs-review">
          <dt>About</dt><dd>{p.about || <span className="muted">Not filled in</span>}</dd>
          <dt>Voice</dt><dd>{v.summary || <span className="muted">Not described yet</span>}<span className="muted small">Speaks as "{v.person === 'i' ? 'I' : 'we'}" · {v.formality} · emoji {v.emoji}{v.samples.length ? ` · ${v.samples.length} samples` : ''}</span></dd>
          <dt>Never</dt><dd>{[...NEVER.filter(([k]) => p.never.includes(k)).map(([, l]) => l), ...v.avoid.map((w) => `"${w}"`)].join(', ') || <span className="muted">Nothing ruled out</span>}</dd>
          <dt>Policies</dt><dd>{filled} of {POLICIES.length} filled in{filled < POLICIES.length && <span className="muted small">Replies will say "let me check" about the rest.</span>}</dd>
        </dl>
      </div>}

      <ErrorNote error={act.error} />
      <div className="row wrap">
        {step > 0 && <button type="button" className="btn" disabled={!!act.busy} onClick={() => go(step - 1)}>Back</button>}
        {step < STEPS.length - 1 ? <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => go(step + 1)}>{act.busy === 'save' ? 'Saving…' : 'Save and continue'}</button>
          : <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => void save(true, 'Brand setup saved. Replies will follow it from now on.')}>{act.busy === 'save' ? 'Saving…' : p.completedAt ? 'Save changes' : 'Finish setup'}</button>}
        {p.completedAt && <span className="muted small" role="status">Set up. Replies follow it.</span>}
      </div>
    </section>
  );
}

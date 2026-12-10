// The create studio: a carousel from an idea, and a short-video script with a shot list.
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ListingRow } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Empty, ErrorNote, Field, PageHeader, PageState, Tabs } from '../ui';
import { w } from '../product';

interface Named { id: string; name: string; about?: string; note?: string }
interface Options { formats: (Named & { body: [number, number] })[]; hooks: Named[]; closes: Named[]; videoFormats: Named[]; speakers: Named[] }
interface Concept { format: string; hookPattern: string; close: string; hook: string; arc: string; why: string; alternatives: string[] }
interface Slide { role: 'hook' | 'body' | 'close'; headline: string; text: string }
interface Issue { slide: number | null; message: string }
interface Segment { kind: string; say: string; show: string; onScreen: string; seconds: number }
interface Check { ok: boolean; label: string; note: string }
interface Plan { title: string; format: string; seconds: number; speaker: string; segments: Segment[]; caption: string; shots: string[]; checks: Check[] }
const ROLE: Record<Slide['role'], string> = { hook: 'Hook', body: 'Slide', close: 'Close' };

function ProductPick({ products, value, onChange }: { products: ListingRow[]; value: string; onChange: (id: string) => void }) {
  const id = useId();
  return <div className="field cr-pick"><label htmlFor={id}>{w('Listing')}</label><select id={id} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>;
}

function Carousel({ o, products, listingId, setListingId }: { o: Options; products: ListingRow[]; listingId: string; setListingId: (id: string) => void }) {
  const act = useAction();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const [angle, setAngle] = useState(() => new URLSearchParams(window.location.search).get('angle')?.slice(0, 200) ?? '');
  const [concepts, setConcepts] = useState<Concept[] | null>(null);
  const [picked, setPicked] = useState<Concept | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [caption, setCaption] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  useEffect(() => { setConcepts(null); setPicked(null); setSlides([]); }, [listingId]);
  const name = (list: Named[], id: string) => list.find((x) => x.id === id)?.name ?? id;
  const ideas = () => void act.run('ideas', async () => { const r = await api<{ concepts: Concept[] }>('/api/create/carousel/concepts', { body: { listingId, angle: angle || undefined } }); setConcepts(r.concepts); setPicked(null); setSlides([]); });
  const write = (c: Concept, hook = c.hook) => void act.run(`write-${c.hook}`, async () => { const r = await api<{ slides: Slide[]; caption: string; issues: Issue[] }>('/api/create/carousel/script', { body: { listingId, format: c.format, close: c.close, hook, arc: c.arc } }); setPicked({ ...c, hook }); setSlides(r.slides); setCaption(r.caption); setIssues(r.issues); });
  const lint = (next: Slide[]) => { if (!picked) return; void api<{ issues: Issue[] }>('/api/create/carousel/lint', { body: { listingId, format: picked.format, slides: next } }).then((r) => setIssues(r.issues), () => {}); };
  const edit = (i: number, patch: Partial<Slide>) => { const next = slides.map((s, n) => (n === i ? { ...s, ...patch } : s)); setSlides(next); };
  const move = (i: number, by: number) => { const j = i + by; if (j < 1 || j >= slides.length - 1) return; const next = [...slides]; [next[i], next[j]] = [next[j], next[i]]; setSlides(next); lint(next); };
  const add = () => { const next = [...slides.slice(0, -1), { role: 'body' as const, headline: '', text: '' }, slides[slides.length - 1]]; setSlides(next); };
  const drop = (i: number) => { const next = slides.filter((_, n) => n !== i); setSlides(next); lint(next); };
  const send = () => void act.run('send', async () => { const r = await api<{ runId: string }>('/api/create/carousel/review', { body: { listingId, format: picked!.format, slides, caption } }); announce('Carousel made. It is in review, ready to schedule.'); navigate(`/runs/${r.runId}/review`); });
  const at = (i: number | null) => issues.filter((x) => x.slide === i);
  return (
    <div className="stack">
      <section className="card stack">
        <div><h2>1. What is it about?</h2><p className="muted">Pick a confirmed {w('listing')}. Ideas and slides use only its confirmed details, and its own photos.</p></div>
        <div className="cr-row"><ProductPick products={products} value={listingId} onChange={setListingId} />
          <Field label="An angle, if you have one" hint="Optional. For example: for grooms, or how it is made." className="cr-grow">{(id, hint) => <input id={id} type="text" maxLength={200} aria-describedby={hint} value={angle} onChange={(e) => setAngle(e.target.value)} />}</Field></div>
        <div className="row"><button type="button" className="btn btn-primary" disabled={!listingId || !!act.busy} onClick={ideas}>{act.busy === 'ideas' ? 'Thinking…' : concepts ? 'Give me five more' : 'Give me five ideas'}</button></div>
      </section>

      {concepts && (
        <section className="card stack" aria-labelledby="cr-ideas">
          <div><h2 id="cr-ideas">2. Pick an idea</h2><p className="muted">Each is a first slide and a shape for the rest. Choose a hook, or one of its other wordings.</p></div>
          {concepts.length === 0 ? <p className="muted">No ideas passed the checks this time. Try again, or add an angle.</p> : (
            <ul className="cr-ideas">{concepts.map((c) => (
              <li key={c.hook} className={picked?.arc === c.arc ? 'is-on' : ''}>
                <p className="cr-tags"><span className="pill pill-warm">{name(o.formats, c.format)}</span><span className="pill">{name(o.hooks, c.hookPattern)}</span><span className="pill">{name(o.closes, c.close)}</span></p>
                <p className="cr-hook">{c.hook}</p>
                {c.arc && <p className="muted small">{c.arc}</p>}
                <div className="row wrap"><button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={() => write(c)}>{act.busy === `write-${c.hook}` ? 'Writing…' : 'Write the slides'}</button>
                  {c.alternatives.map((a) => <button key={a} type="button" className="reply-option cr-alt" disabled={!!act.busy} onClick={() => write(c, a)}>{a}</button>)}</div>
              </li>))}</ul>)}
        </section>)}

      {picked && slides.length > 0 && (
        <section className="card stack" aria-labelledby="cr-slides">
          <div><h2 id="cr-slides">3. Edit the slides</h2><p className="muted">{name(o.formats, picked.format)}. Keep each slide to one point. Notes on the right say what to fix.</p></div>
          {at(null).map((x) => <p key={x.message} className="note note-amber"><span>{x.message}</span></p>)}
          <ol className="cr-slides">{slides.map((s, i) => (
            <li key={i} className="cr-slide">
              <div className="cr-slide-head"><span className="pill">{ROLE[s.role]}{s.role === 'body' ? ` ${i}` : ''}</span>
                {s.role === 'body' && <span className="row"><button type="button" className="btn btn-small btn-quiet" aria-label={`Move slide ${i} up`} disabled={i <= 1} onClick={() => move(i, -1)}>Up</button><button type="button" className="btn btn-small btn-quiet" aria-label={`Move slide ${i} down`} disabled={i >= slides.length - 2} onClick={() => move(i, 1)}>Down</button><button type="button" className="btn btn-small btn-quiet" onClick={() => drop(i)}>Remove</button></span>}</div>
              <label className="sr-only" htmlFor={`cr-h-${i}`}>Headline, slide {i + 1}</label><input id={`cr-h-${i}`} type="text" maxLength={120} className="cr-headline" placeholder="Headline" value={s.headline} onChange={(e) => edit(i, { headline: e.target.value })} onBlur={() => lint(slides)} />
              <label className="sr-only" htmlFor={`cr-t-${i}`}>Text, slide {i + 1}</label><textarea id={`cr-t-${i}`} rows={2} maxLength={240} placeholder="One or two short sentences" value={s.text} onChange={(e) => edit(i, { text: e.target.value })} onBlur={() => lint(slides)} />
              {at(i).length > 0 && <ul className="cr-notes">{at(i).map((x) => <li key={x.message}>{x.message}</li>)}</ul>}
            </li>))}</ol>
          <div className="row"><button type="button" className="btn btn-small" disabled={slides.length >= 10} onClick={add}>Add a slide</button></div>
          <Field label="Caption" hint="Goes under the post.">{(id, hint) => <textarea id={id} rows={3} maxLength={2200} aria-describedby={hint} value={caption} onChange={(e) => setCaption(e.target.value)} />}</Field>
          <ErrorNote error={act.error} />
          <div className="row wrap"><button type="button" className="btn btn-primary" disabled={!!act.busy || caption.trim().length < 10} onClick={send}>{act.busy === 'send' ? 'Drawing the slides…' : 'Make the carousel'}</button>
            <span className="muted small">{issues.length ? `${issues.length} ${issues.length === 1 ? 'note' : 'notes'} to look at. ` : ''}It goes to review; nothing is posted until you schedule it.</span></div>
        </section>)}
      {!picked && <ErrorNote error={act.error} />}
    </div>
  );
}

function Video({ o, products, listingId, setListingId }: { o: Options; products: ListingRow[]; listingId: string; setListingId: (id: string) => void }) {
  const act = useAction();
  const announce = useAnnounce();
  const [format, setFormat] = useState(o.videoFormats[0].id);
  const [speaker, setSpeaker] = useState(o.speakers[0].id);
  const [seconds, setSeconds] = useState(15);
  const [angle, setAngle] = useState(() => new URLSearchParams(window.location.search).get('angle')?.slice(0, 200) ?? '');
  const [plan, setPlan] = useState<Plan | null>(null);
  const make = () => void act.run('plan', async () => { setPlan(await api<Plan>('/api/create/video/plan', { body: { listingId, format, speaker, seconds, angle: angle || undefined } })); });
  const recheck = (segments: Segment[]) => { if (!plan) return; void api<{ checks: Check[] }>('/api/create/video/check', { body: { listingId, speaker: plan.speaker, seconds: plan.seconds, segments } }).then((r) => setPlan((p) => (p ? { ...p, checks: r.checks } : p)), () => {}); };
  const edit = (i: number, patch: Partial<Segment>) => setPlan((p) => (p ? { ...p, segments: p.segments.map((s, n) => (n === i ? { ...s, ...patch } : s)) } : p));
  const text = () => !plan ? '' : [`${plan.title}: ${plan.format}, about ${plan.seconds} seconds`, '', ...plan.segments.map((s, i) => `${i + 1}. ${s.kind} (${s.seconds}s)\n   Show: ${s.show}${s.say ? `\n   Say: ${s.say}` : ''}${s.onScreen ? `\n   On screen: ${s.onScreen}` : ''}`), '', 'Also film:', ...plan.shots.map((s) => `- ${s}`), '', `Caption: ${plan.caption}`].join('\n');
  const copy = () => void navigator.clipboard?.writeText(text()).then(() => announce('Script copied.'), () => announce('Select the text and copy it.'));
  let t = 0;
  return (
    <div className="stack">
      <section className="card stack">
        <div><h2>1. What are you filming?</h2><p className="muted">A script, a shot list and a caption for a short vertical video, for you or a real person you work with to film on a phone.</p></div>
        <div className="cr-row"><ProductPick products={products} value={listingId} onChange={setListingId} />
          <Field label="An angle, if you have one" hint="Optional." className="cr-grow">{(id, hint) => <input id={id} type="text" maxLength={200} aria-describedby={hint} value={angle} onChange={(e) => setAngle(e.target.value)} />}</Field></div>
        <fieldset className="field auto-levels"><legend>Kind of video</legend>{o.videoFormats.map((f) => <label key={f.id} className={`auto-level${format === f.id ? ' is-on' : ''}`}><input type="radio" name="cr-vf" checked={format === f.id} onChange={() => setFormat(f.id)} /><span><strong>{f.name}</strong><span className="muted small">{f.about}</span></span></label>)}</fieldset>
        <fieldset className="field auto-levels"><legend>Who is on camera</legend>{o.speakers.map((s) => <label key={s.id} className={`auto-level${speaker === s.id ? ' is-on' : ''}`}><input type="radio" name="cr-sp" checked={speaker === s.id} onChange={() => setSpeaker(s.id)} /><span><strong>{s.name}</strong><span className="muted small">{s.note}</span></span></label>)}</fieldset>
        <div className="field"><span className="field-label" id="cr-len">Length</span><div className="segmented" role="group" aria-labelledby="cr-len">{[10, 15, 20, 25].map((n) => <button key={n} type="button" aria-pressed={seconds === n} onClick={() => setSeconds(n)}>{n} sec</button>)}</div></div>
        <ErrorNote error={act.error} />
        <div className="row"><button type="button" className="btn btn-primary" disabled={!listingId || !!act.busy} onClick={make}>{act.busy ? 'Writing…' : plan ? 'Write another' : 'Write the script'}</button></div>
      </section>
      {plan && (
        <section className="card stack" aria-labelledby="cr-plan">
          <div className="card-head"><h2 id="cr-plan">2. The script</h2><button type="button" className="btn btn-small" onClick={copy}>Copy script</button></div>
          <ol className="cr-segs">{plan.segments.map((s, i) => { const from = t; t += s.seconds; return (
            <li key={i} className="cr-seg">
              <div className="cr-seg-time"><span className="pill pill-warm">{s.kind === 'A-ROLL' ? 'On camera' : s.kind === 'TEXT' ? 'Text' : 'Product shot'}</span><span className="muted small">{from}–{t}s</span></div>
              <div className="cr-seg-body">
                <p className="muted small">Show: {s.show}</p>
                {s.kind !== 'B-ROLL' || s.say ? <><label className="sr-only" htmlFor={`cr-say-${i}`}>What is said, part {i + 1}</label><textarea id={`cr-say-${i}`} rows={2} maxLength={400} placeholder="What is said" value={s.say} onChange={(e) => edit(i, { say: e.target.value })} onBlur={() => recheck(plan.segments)} /></> : null}
                <label className="sr-only" htmlFor={`cr-os-${i}`}>Text on screen, part {i + 1}</label><input id={`cr-os-${i}`} type="text" maxLength={120} placeholder="Text on screen" value={s.onScreen} onChange={(e) => edit(i, { onScreen: e.target.value })} onBlur={() => recheck(plan.segments)} />
              </div>
            </li>); })}</ol>
          <div className="cr-two">
            <div><h3 className="rec-h">Before you film</h3><ul className="cr-checks">{plan.checks.map((c) => <li key={c.label} className={c.ok ? 'is-ok' : 'is-off'}><strong>{c.label}</strong><span>{c.note}</span></li>)}</ul></div>
            <div><h3 className="rec-h">Also film while the camera is out</h3><ul className="cr-shots">{plan.shots.map((s) => <li key={s}>{s}</li>)}</ul></div>
          </div>
          {plan.caption && <div><h3 className="rec-h">Caption</h3><p>{plan.caption}</p></div>}
          <p className="hint">This plans a video for real people to film. It does not generate footage, a presenter or a voice, and it never writes a customer's opinion for them: a creator's lines are prompts to answer in their own words. When the video is filmed, add it to the {w('listing')} as a Reel from its page.</p>
        </section>)}
    </div>
  );
}

export function CreatePage() {
  const o = useQuery<Options>('/api/create/options');
  const products = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'video' ? 'video' : 'carousel';
  const [listingId, setListingId] = useState(params.get('product') ?? '');
  const both = { data: o.data && products.data ? { o: o.data, p: products.data.filter((x) => x.status === 'verified') } : undefined, error: o.error ?? products.error, loading: o.loading || products.loading, reload: () => { void o.reload(); void products.reload(); } };
  return (
    <div className="page page-wide">
      <PageHeader title="Create"><p className="muted lead-line">Start from an idea, not a blank page. Everything is written from your confirmed details and checked before it reaches review.</p></PageHeader>
      <PageState q={both}>{({ o: opts, p }) => p.length === 0 ? (
        <Empty title={w('Confirm a listing first')}><p className="muted">Ideas, slides and scripts are written from a confirmed {w('listing')} and its photos.</p><Link className="btn btn-primary" to="/listings">{w('Open listings')}</Link></Empty>
      ) : (
        <>
          <Tabs label="What to create" value={tab} onChange={(t) => setParams(t === 'video' ? { tab: 'video' } : {}, { replace: true })} tabs={[{ id: 'carousel', label: 'Carousel' }, { id: 'video', label: 'Video script' }]} />
          {tab === 'carousel' ? <Carousel o={opts} products={p} listingId={listingId} setListingId={setListingId} /> : <Video o={opts} products={p} listingId={listingId} setListingId={setListingId} />}
        </>
      )}</PageState>
    </div>
  );
}

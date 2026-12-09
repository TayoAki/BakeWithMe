// Capturing details from Instagram: asking for an email, the coupon message, and which link a message carries.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Field } from '../ui';

interface Capture { askEmail: boolean; askText: string; link: 'shop' | 'page'; coupon: { enabled: boolean; code: string; text: string } }
const ASK = 'What is the best email to send the details to?';
const COUPON = 'Thank you! Here is your code for your first order: {code}';

export function CaptureCard({ owner }: { owner: boolean }) {
  const q = useQuery<Capture>('/api/capture');
  const act = useAction();
  const announce = useAnnounce();
  const [c, setC] = useState<Capture | null>(null);
  useEffect(() => { if (q.data && !c) setC(q.data); }, [q.data, c]);
  if (!c) return <section className="card"><span className="sk sk-block" /><ErrorNote error={q.error} /></section>;
  const save = () => void act.run('save', async () => { const r = await api<Capture & { pagesMade: number }>('/api/capture', { method: 'PUT', body: c }); setC(r); announce(r.pagesMade ? `Saved. ${r.pagesMade} product ${r.pagesMade === 1 ? 'page was' : 'pages were'} made.` : 'Saved.'); });
  const Switch = ({ id, on, set, label, hint }: { id: string; on: boolean; set: (v: boolean) => void; label: string; hint: string }) => (
    <div className="switch-row"><div><p className="switch-label" id={id}>{label}</p><p className="muted" id={`${id}-h`}>{hint}</p></div>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}-h`} className="switch" disabled={!owner} onClick={() => set(!on)}><span className="switch-knob" /><span className="switch-text">{on ? 'On' : 'Off'}</span></button></div>);
  const preview = (c.coupon.text || COUPON).replace(/\{code\}/g, c.coupon.code || 'YOURCODE');
  return (
    <section className="card stack" aria-labelledby="cap-title">
      <div><h2 id="cap-title">Capture details and send a coupon</h2><p className="muted">Turn "how much?" into a customer you can reach again. Instagram has no forms inside messages, so details are captured in the conversation or on a product page you link to.</p></div>
      {!owner && <p className="note"><span>Only the workspace owner can change this.</span></p>}
      <Switch id="cap-ask" on={c.askEmail} set={(askEmail) => setC({ ...c, askEmail })} label="Ask for an email when someone wants to buy" hint="Added to the private message, never under a post. Only asked of people whose email you do not have yet. When they answer, the email or phone number is saved on their record." />
      {c.askEmail && <Field label="How to ask" hint="Leave empty to use the line shown.">{(id, hint) => <input id={id} type="text" maxLength={160} placeholder={ASK} aria-describedby={hint} disabled={!owner} value={c.askText} onChange={(e) => setC({ ...c, askText: e.target.value })} />}</Field>}
      <Switch id="cap-coupon" on={c.coupon.enabled} set={(enabled) => setC({ ...c, coupon: { ...c.coupon, enabled } })} label="Thank them with a coupon code" hint="Sent once per person, when they share their email in a message or fill in a product page. It is your own message, word for word." />
      {c.coupon.enabled && <div className="grid-3">
        <Field label="Coupon code" hint="The code as your shop accepts it.">{(id, hint) => <input id={id} type="text" maxLength={40} placeholder="WELCOME10" aria-describedby={hint} disabled={!owner} value={c.coupon.code} onChange={(e) => setC({ ...c, coupon: { ...c.coupon, code: e.target.value } })} />}</Field>
        <Field className="span-2" label="Message" hint="Put {code} where the code goes. State the offer as your shop gives it.">{(id, hint) => <input id={id} type="text" maxLength={280} placeholder={COUPON} aria-describedby={hint} disabled={!owner} value={c.coupon.text} onChange={(e) => setC({ ...c, coupon: { ...c.coupon, text: e.target.value } })} />}</Field>
      </div>}
      {c.coupon.enabled && <div className="thread"><p className="bubble bubble-out">{preview}</p><p className="muted small bubble-meta">What they receive</p></div>}
      <fieldset className="field auto-levels" disabled={!owner}><legend>Link in private messages about a product</legend>
        {([['shop', 'Its page in my shop', 'People go straight to buy.'], ['page', 'A product page with a form', 'A page made here for each confirmed product: its photos, price and details, and a form for name and email. Filling it in adds them to your subscribers and shows your coupon.']] as const).map(([k, label, text]) => (
          <label key={k} className={`auto-level${c.link === k ? ' is-on' : ''}`}><input type="radio" name="cap-link" checked={c.link === k} onChange={() => setC({ ...c, link: k })} /><span><strong>{label}</strong><span className="muted small">{text}</span></span></label>))}
      </fieldset>
      <p className="hint">An email someone gives you to receive details is not permission for marketing emails. Ask before adding people to a newsletter.</p>
      <ErrorNote error={act.error} />
      {owner && <div className="row"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={save}>{act.busy ? 'Saving…' : 'Save'}</button></div>}
    </section>
  );
}

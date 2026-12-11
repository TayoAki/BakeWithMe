// Keyword flows: someone comments or messages a keyword and gets the owner's own words back. Under a post the
// answer goes as one private message with a short public note; when that cannot be sent, a public reply is used.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAction, useAnnounce } from '../hooks';
import { ErrorNote, Field } from '../ui';

export interface Flow { id: string; kind: string; name: string; keywords: string; reply: string; dmText?: string | null; publicOnly?: string | null; enabled: boolean; appliesTo: 'both' | 'dm' | 'comment' }
type Draft = { name: string; keywords: string; dmText: string; publicNote: string; publicOnly: string; appliesTo: 'both' | 'dm' | 'comment' };
const EMPTY: Draft = { name: '', keywords: '', dmText: '', publicNote: 'Sent. Check your messages for the details.', publicOnly: '', appliesTo: 'both' };
const from = (f: Flow): Draft => ({ name: f.name, keywords: f.keywords, dmText: f.dmText ?? '', publicNote: f.reply, publicOnly: f.publicOnly ?? '', appliesTo: f.appliesTo });

function Editor({ flow, onSaved, onClose }: { flow: Flow | null; onSaved: (a: unknown) => void; onClose: () => void }) {
  const [d, setD] = useState<Draft>(flow ? from(flow) : EMPTY);
  const act = useAction();
  const announce = useAnnounce();
  useEffect(() => { setD(flow ? from(flow) : EMPTY); }, [flow?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const ok = d.name.trim().length >= 2 && d.keywords.trim().length >= 3 && d.dmText.trim().length >= 5 && d.publicNote.trim().length >= 5 && d.publicOnly.trim().length >= 5;
  const save = () => void act.run('save', async () => { onSaved(flow ? await api(`/api/automations/flows/${flow.id}`, { method: 'PUT', body: d }) : await api('/api/automations/flows', { body: d })); announce(flow ? 'Flow saved.' : 'Flow added. It stays off until you tick it.'); onClose(); });
  const remove = () => { if (flow && window.confirm(`Remove the flow "${flow.name}"?`)) void act.run('remove', async () => { onSaved(await api(`/api/automations/flows/${flow.id}`, { method: 'DELETE' })); onClose(); }); };
  return (
    <div className="flow-edit stack-s">
      <div className="form-grid">
        <Field label="Name" hint="For your own list.">{(id, hint) => <input id={id} aria-describedby={hint} type="text" maxLength={60} value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="Book a fitting" />}</Field>
        <Field label="Keywords" hint="Separate with commas. Put the first one in your caption: “Comment FITTING”.">{(id, hint) => <input id={id} aria-describedby={hint} type="text" maxLength={300} value={d.keywords} onChange={(e) => set('keywords', e.target.value)} placeholder="FITTING, book a fitting" />}</Field>
      </div>
      <Field label="Private message" hint={`What they receive in their messages. Instagram allows one message until they answer, so end with a question. ${d.dmText.length} / 900`}>{(id, hint) => <textarea id={id} aria-describedby={hint} rows={4} maxLength={900} value={d.dmText} onChange={(e) => set('dmText', e.target.value)} />}</Field>
      <Field label="Public note under their comment" hint="Posted when the private message went out. Links cannot be tapped in comments.">{(id, hint) => <input id={id} aria-describedby={hint} type="text" maxLength={280} value={d.publicNote} onChange={(e) => set('publicNote', e.target.value)} />}</Field>
      <Field label="Public reply when a private message cannot be sent" hint="Used when Instagram will not allow the message. Ask them to message you.">{(id, hint) => <input id={id} aria-describedby={hint} type="text" maxLength={280} value={d.publicOnly} onChange={(e) => set('publicOnly', e.target.value)} />}</Field>
      <div className="segmented" role="group" aria-label="Where it listens">{([['both', 'Comments and DMs'], ['comment', 'Comments only'], ['dm', 'DMs only']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={d.appliesTo === k} onClick={() => set('appliesTo', k)}>{l}</button>)}</div>
      <div className="row wrap"><button type="button" className="btn btn-primary" disabled={!ok || !!act.busy} onClick={save}>{act.busy === 'save' ? 'Saving…' : flow ? 'Save flow' : 'Add flow'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button>{flow && <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={remove}>Remove</button>}</div>
      <ErrorNote error={act.error} />
    </div>
  );
}

export function Flows({ flows, busy, onToggle, onSaved }: { flows: Flow[]; busy: boolean; onToggle: (f: Flow) => void; onSaved: (a: unknown) => void }) {
  const [open, setOpen] = useState<string | 'new' | null>(null);
  return (
    <section className="card stack-s" aria-labelledby="flows-title">
      <div className="row-between wrap"><div><h2 id="flows-title">Keyword flows</h2><p className="muted">Someone comments a keyword under a post and gets your private message, with a short public note. Only fresh comments and messages set one off, never ones brought in from earlier.</p></div>
        {open !== 'new' && <button type="button" className="btn" onClick={() => setOpen('new')}>New flow</button>}</div>
      {open === 'new' && <Editor flow={null} onSaved={onSaved} onClose={() => setOpen(null)} />}
      {flows.length === 0 && open !== 'new' && <p className="muted">No flows yet.</p>}
      <ul className="flow-list">{flows.map((f) => (
        <li key={f.id} className={`flow ${f.enabled ? 'is-on' : ''}`}>
          <div className="flow-head">
            <input type="checkbox" checked={f.enabled} disabled={busy} aria-label={`Use the flow: ${f.name}`} onChange={() => onToggle(f)} />
            <button type="button" className="flow-main" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
              <span className="tpl-text"><strong>{f.name}</strong><span className="muted">When someone says {f.keywords.split(',').slice(0, 3).map((k) => k.trim().toUpperCase()).join(' or ')}</span></span>
              <span className={`pill ${f.enabled ? 'pill-green' : ''}`}>{f.enabled ? 'On' : 'Off'}</span>
            </button>
          </div>
          {open === f.id ? <Editor flow={f} onSaved={onSaved} onClose={() => setOpen(null)} /> : <p className="flow-dm">{f.dmText}</p>}
        </li>))}</ul>
    </section>
  );
}

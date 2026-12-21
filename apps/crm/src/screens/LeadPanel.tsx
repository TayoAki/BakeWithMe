import { useEffect, useState } from 'react';
import { crm } from '../api/http';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, agoText, clock, compact, due, money } from '../lib/format';
import type { CopilotSuggestion } from '../api/crm';
import { Avatar, Btn, Tag } from '../ui/kit';
// Quiz results are part of a screen that is not connected yet, so there are none to show.
const QuizAnswers = (_: { q: unknown; r: unknown }) => null;

export function LeadPanel({ contactId, threadId }: { contactId: string; threadId?: string }) {
  const d = useQuery(() => crm.getContact(contactId), [contactId]);
  const orders = useQuery(() => crm.listOrders(contactId), [contactId]);
  const meetings = useQuery(() => crm.listMeetings(contactId), [contactId]);
  const ints = useQuery(() => crm.listIntegrations());
  const attr = useQuery(() => crm.attribution(contactId), [contactId]);
  const quizzes = useQuery(() => crm.quizzes.forContact(contactId), [contactId]);
  const shopify = ints?.find(i => i.provider === 'shopify' && i.status === 'connected');
  const { stages, users, fields } = useBoot();
  const now = useNow();
  const [tag, setTag] = useState('');
  const [notes, setNotes] = useState('');
  const [value, setValue] = useState('');
  useEffect(() => { if (d) { setNotes(d.contact.custom_fields.notes ?? ''); setValue(d.deal ? String(d.deal.value_cents / 100) : ''); } }, [d?.contact.id, d?.deal?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <aside className="lead"><div className="boot">Loading…</div></aside>;
  const c = d.contact;
  const open = d.tasks.filter(t => !t.done_at);
  const addTag = () => {
    const t = tag.trim().toLowerCase().replace(/\s+/g, '-');
    if (t && !c.tags.includes(t)) void crm.updateContact(c.id, { tags: [...c.tags, t] });
    setTag('');
  };
  const remind = async (days: number, label: string) => {
    await crm.createTask({ title: `Follow up with ${c.display_name}`, due_at: new Date(now + days * 86400_000).toISOString(), contact_id: c.id, thread_id: threadId ?? d.thread?.id ?? null });
    toast(`Follow-up set for ${label}`);
  };
  return (
    <aside className="lead" aria-label="Lead details">
      <div className="lead-head">
        <Avatar c={c} size={72} ring />
        <strong>{c.display_name}</strong>
        <span className="muted">@{c.username} · {compact(c.followers)} followers</span>
        {c.follows_you !== undefined && <span className={`badge ${c.follows_you ? 'okay' : 'muted'}`}>{c.follows_you ? 'Follows you' : "Doesn't follow you"}</span>}
        {c.bio && <p className="bio">{c.bio}</p>}
        <Btn size="sm" onClick={() => go(`/contacts/${c.id}`)}>View profile</Btn>
      </div>
      <Copilot contactId={c.id} fieldLabel={k => k === 'display_name' ? 'Name' : fields.find(f => f.key === k)?.label ?? k} />
      <dl className="fields">
        {attr && <><dt>Came from</dt><dd className="small"><strong>{attr.label}</strong><span className="muted block">{attr.account}{attr.utm_campaign ? ` · campaign ${attr.utm_campaign}` : ''} · first seen {ago(attr.first_seen, now)} ago</span></dd></>}
        <dt>Stage</dt>
        <dd>
          <select aria-label="Stage" value={c.stage_id ?? ''} onChange={e => { void crm.setStage(c.id, e.target.value); toast(`Moved to ${stages.find(s => s.id === e.target.value)?.name}`); }}>
            {!c.stage_id && <option value="">Not a lead yet</option>}
            {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </dd>
        <dt>Deal value</dt>
        <dd>
          {d.deal
            ? <input aria-label="Deal value" inputMode="numeric" value={value} onChange={e => setValue(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={() => { const v = Number(value || 0) * 100; if (v !== d.deal!.value_cents) { void crm.updateDeal(d.deal!.id, { value_cents: v }); toast(`Deal set to ${money(v)}`); } }} />
            : <span className="muted">Pick a stage to start a deal</span>}
        </dd>
        <dt>Owner</dt>
        <dd>
          <select aria-label="Owner" value={c.owner_id ?? ''} onChange={e => { const v = e.target.value || null; if (d.thread) void crm.assignThread(d.thread.id, v); else void crm.updateContact(c.id, { owner_id: v }); }}>
            <option value="">Unassigned</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </dd>
        <dt>Tags</dt>
        <dd className="tags">
          {c.tags.map(t => <Tag key={t} onRemove={() => void crm.updateContact(c.id, { tags: c.tags.filter(x => x !== t) })}>{t}</Tag>)}
          <input className="tag-in" placeholder="Add tag" value={tag} onChange={e => setTag(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addTag(); }} aria-label="Add tag" />
        </dd>
        {fields.map(f => (
          <FieldRow key={c.id + f.id + (c.custom_fields[f.key] ?? '')} label={f.label} type={f.type} options={f.options} value={c.custom_fields[f.key] ?? ''}
            onSave={v => { if (v !== (c.custom_fields[f.key] ?? '')) { void crm.updateContact(c.id, { custom_fields: { ...c.custom_fields, [f.key]: v } }); toast(`${f.label} saved`); } }} />
        ))}
      </dl>
      {quizzes && quizzes.length > 0 && (
        <div className="lead-sec">
          <h4>Quiz</h4>
          {quizzes.map(({ quiz, row }) => (
            <details key={row.response.id} className="lead-quiz">
              <summary><span className="qz-dot" style={{ background: row.outcome?.color }} /><span className="grow"><strong>{row.outcome?.title}</strong><span className="small muted block">{quiz.name} · {agoText(row.response.completed_at!, now)}</span></span></summary>
              <QuizAnswers q={quiz} r={row} />
              <button className="link small" onClick={() => go(`/quizzes/${quiz.id}/leads`)}>See in quiz leads</button>
            </details>
          ))}
        </div>
      )}
      <div className="lead-sec">
        <h4>Follow-ups</h4>
        {open.length === 0 && <p className="muted small">No follow-ups yet.</p>}
        <ul className="mini-tasks">
          {open.map(t => (
            <li key={t.id}>
              <input type="checkbox" aria-label={`Done: ${t.title}`} onChange={() => { void crm.toggleTask(t.id); toast('Follow-up done'); }} />
              <span>{t.title}<em className={Date.parse(t.due_at) < now ? 'over' : ''}>{due(t.due_at, now)}</em></span>
            </li>
          ))}
        </ul>
        <div className="row gap-sm wrap">
          <Btn size="sm" onClick={() => void remind(1, 'tomorrow')}>Tomorrow</Btn>
          <Btn size="sm" onClick={() => void remind(3, 'in 3 days')}>In 3 days</Btn>
          <Btn size="sm" onClick={() => void remind(7, 'next week')}>Next week</Btn>
        </div>
      </div>
      {(meetings?.length ?? 0) > 0 && (
        <div className="lead-sec">
          <h4>Meetings <span className="src-pill">Calendly</span></h4>
          <ul className="mini-list">{meetings!.map(m => <li key={m.id}><span className="grow">{m.title}</span><span className={`badge ${m.status === 'booked' ? 'okay' : 'muted'}`}>{clock(m.starts_at)} UTC</span></li>)}</ul>
        </div>
      )}
      {shopify && (
        <div className="lead-sec">
          <h4>Orders <span className="src-pill">Shopify</span></h4>
          {orders && orders.length === 0 && <p className="muted small">No orders matched by {shopify.settings.match_by ?? 'email'} yet.</p>}
          {orders && orders.length > 0 && (
            <>
              <p className="small"><strong>{money(orders.filter(o => o.status !== 'refunded').reduce((s, o) => s + o.total_cents, 0))}</strong> <span className="muted">lifetime across {orders.length} order{orders.length > 1 ? 's' : ''}</span></p>
              <ul className="mini-list">{orders.map(o => <li key={o.id}><span className="grow">{o.number} · {o.items}</span><span className="muted small">{money(o.total_cents)} · {o.status}</span></li>)}</ul>
            </>
          )}
        </div>
      )}
      <div className="lead-sec">
        <h4>Notes</h4>
        <textarea aria-label="Notes" rows={3} value={notes} placeholder="Only your team sees this" onChange={e => setNotes(e.target.value)}
          onBlur={() => { if (notes !== (c.custom_fields.notes ?? '')) { void crm.updateContact(c.id, { custom_fields: { ...c.custom_fields, notes } }); toast('Note saved'); } }} />
      </div>
    </aside>
  );
}

function Copilot({ contactId, fieldLabel }: { contactId: string; fieldLabel: (k: string) => string }) {
  const [sugs, setSugs] = useState<CopilotSuggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState<Record<string, boolean>>({});
  useEffect(() => { setSugs(null); }, [contactId]);
  const run = async () => { setBusy(true); const r = await crm.copilotSuggest(contactId); setSugs(r); setOn(Object.fromEntries(r.map(x => [x.field, true]))); setBusy(false); };
  const apply = async () => {
    const picks = (sugs ?? []).filter(x => on[x.field]).map(x => ({ field: x.field, value: x.value }));
    await crm.copilotApply(contactId, picks); toast(`Filled ${picks.length} field${picks.length === 1 ? '' : 's'}`); setSugs(null);
  };
  return (
    <div className="copilot">
      {!sugs && <Btn size="sm" onClick={() => void run()} disabled={busy}>{busy ? 'Reading the chat…' : '✦ Fill from chat'}</Btn>}
      {sugs && sugs.length === 0 && <p className="small muted">Nothing new to fill in from this chat. <button className="link" onClick={() => setSugs(null)}>OK</button></p>}
      {sugs && sugs.length > 0 && (
        <div className="copilot-box" aria-label="Copilot suggestions">
          <p className="small"><strong>Found in the chat.</strong> Check what to save:</p>
          <ul>{sugs.map(x => (
            <li key={x.field}><label className="check"><input type="checkbox" checked={!!on[x.field]} onChange={() => setOn({ ...on, [x.field]: !on[x.field] })} />
              <span><strong>{fieldLabel(x.field)}:</strong> {x.value}<span className="muted small block">“{x.quote}”</span></span></label></li>
          ))}</ul>
          <div className="row gap-sm"><Btn size="sm" kind="primary" disabled={!Object.values(on).some(Boolean)} onClick={() => void apply()}>Save checked</Btn><Btn size="sm" kind="ghost" onClick={() => setSugs(null)}>Dismiss</Btn></div>
        </div>
      )}
    </div>
  );
}

function FieldRow({ label, type, options, value, onSave }: { label: string; type: string; options: string[]; value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const [err, setErr] = useState('');
  const check = (x: string) => {
    if (!x) return '';
    if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x)) return 'Not a valid email';
    if (type === 'phone' && !/^\+?[0-9 ()-]{7,}$/.test(x)) return 'Not a valid phone number';
    if (type === 'number' && isNaN(Number(x))) return 'Numbers only';
    return '';
  };
  const commit = (x: string) => { const e = check(x); setErr(e); if (!e) onSave(x); };
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {type === 'select'
          ? <select aria-label={label} value={v} onChange={e => { setV(e.target.value); commit(e.target.value); }}><option value="">-</option>{options.map(o => <option key={o}>{o}</option>)}</select>
          : <input aria-label={label} aria-invalid={!!err} type={type === 'date' ? 'date' : type === 'number' ? 'number' : 'text'} inputMode={type === 'phone' ? 'tel' : type === 'email' ? 'email' : undefined}
              value={v} placeholder={`Add ${label.toLowerCase()}`} onChange={e => setV(e.target.value)} onBlur={() => commit(v)} />}
        {err && <span className="field-err">{err}</span>}
      </dd>
    </>
  );
}

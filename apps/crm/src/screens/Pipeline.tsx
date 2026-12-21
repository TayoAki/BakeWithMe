import { useState } from 'react';
import { crm } from '../api/http';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, money } from '../lib/format';
import { Avatar, Btn } from '../ui/kit';
import { NewDeal, SOURCE_LABEL } from './Profile';
import type { NewLeadRow } from '../api/crm';

export function Pipeline() {
  const deals = useQuery(() => crm.listDeals());
  const { stages, me } = useBoot();
  const autos = useQuery(() => crm.listAutomations());
  const leads = useQuery(() => crm.listNewLeads());
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const open = (deals ?? []).filter(d => !d.closed_at);
  const move = (id: string, stageId: string) => {
    const d = deals?.find(x => x.id === id);
    if (!d || d.stage_id === stageId) return;
    void crm.moveDeal(id, stageId);
    toast(`${d.contact.display_name} moved to ${stages.find(s => s.id === stageId)?.name}`);
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1>Pipeline</h1>
        <span className="muted">{open.length} open deals · {money(open.reduce((s, d) => s + d.value_cents, 0))} in play</span>
        <div className="grow" />
        <Btn kind="primary" onClick={() => setAdding(a => !a)}>New deal</Btn>
      </header>
      {adding && <NewDeal onDone={() => setAdding(false)} />}
      <p className="muted small hint">Drag a card to another column, or use its stage menu.</p>
      <div className="board">
        <section className="col incoming" aria-label="New leads">
          <header><strong>New leads</strong><span className="muted small">{leads?.length ?? 0} to review</span></header>
          {!!leads?.length && <p className="small muted triage-hint"><strong>Accept</strong> adds them as a lead. <strong>Link</strong> joins them to a contact you already have, when it's the same person. <strong>Decline</strong> keeps them out of your pipeline.</p>}
          {leads?.map(r => <LeadCard key={r.contact.id} r={r} />)}
          {leads && leads.length === 0 && <p className="muted small drop">All caught up. New people who message, comment or tap your bio link land here first.</p>}
        </section>
        {stages.map(s => {
          const stageAutos = (autos ?? []).filter(a => a.trigger.type === 'stage.entered' && a.trigger.stage_id === s.id);
          const col = (deals ?? []).filter(d => d.stage_id === s.id);
          return (
            <section key={s.id} className={`col ${over === s.id ? 'over' : ''}`} aria-label={s.name}
              onDragOver={e => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)}
              onDrop={e => { e.preventDefault(); setOver(null); if (dragId) move(dragId, s.id); setDragId(null); }}>
              <header><strong>{s.name}</strong><span className="muted small">{col.length} · {money(col.reduce((a, d) => a + d.value_cents, 0))}</span></header>
              <div className="stage-autos">
                {stageAutos.map(a => <button key={a.id} className={`sa ${a.enabled ? '' : 'off'}`} onClick={() => go(`/automations/${a.id}`)} title={a.name}>⚡ {a.name.replace(/^Enters [^:]+:\s*/, '')}</button>)}
                {me.role !== 'agent' && <button className="sa add" onClick={() => go(`/automations/new/stage_${s.id}`)} aria-label={`Add automation for ${s.name}`}>+ Automation</button>}
              </div>
              {col.map(d => (
                <article key={d.id} className="deal" draggable onDragStart={() => setDragId(d.id)} onDragEnd={() => setDragId(null)}>
                  <button className="deal-open" onClick={() => go(`/contacts/${d.contact.id}`)}>
                    <Avatar c={d.contact} size={28} />
                    <span className="grow"><strong>{d.contact.display_name}</strong><span className="muted small block">{d.title}</span></span>
                  </button>
                  <div className="row gap-sm">
                    <span className="num">{money(d.value_cents)}</span>
                    <span className="muted small grow nowrap" title="Time in this stage">{ago(d.updated_at, now)}</span>
                    <select aria-label={`Move ${d.contact.display_name}`} value={d.stage_id} onChange={e => move(d.id, e.target.value)}>
                      {stages.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </div>
                  {s.kind === 'open' && now - Date.parse(d.updated_at) > 3 * 86400_000 && <span className="badge warn">No activity in 3+ days</span>}
                </article>
              ))}
              {col.length === 0 && <p className="muted small drop">Drop a deal here</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

const REASONS = ['Spam or a bot', 'Not a fit', 'Just a fan, not buying', 'Duplicate'];
function LeadCard({ r }: { r: NewLeadRow }) {
  const now = useNow();
  const contacts = useQuery(() => crm.listContacts());
  const [mode, setMode] = useState<'' | 'decline' | 'link'>('');
  const [reason, setReason] = useState(REASONS[0]);
  const [into, setInto] = useState(r.duplicates[0]?.id ?? '');
  const c = r.contact;
  const accept = async () => { const who = await crm.acceptLead(c.id); toast(`${c.display_name} accepted${who ? ` and assigned to ${who.name}` : ''}`); };
  return (
    <article className="deal lead-card">
      <button className="deal-open" onClick={() => r.thread ? go(`/inbox/${r.thread.id}`) : go(`/contacts/${c.id}`)}>
        <Avatar c={c} size={28} />
        <span className="grow"><strong>{c.display_name}</strong><span className="muted small block">@{c.username}</span></span>
      </button>
      {r.first.text && <p className="small lead-first">{r.first.text}</p>}
      <div className="row gap-sm wrap"><span className="badge src">{SOURCE_LABEL[c.source]}</span>{r.account && <span className="badge muted">@{r.account.username}</span>}<span className="muted small">{ago(r.first.at, now)} ago</span></div>
      {r.duplicates.length > 0 && mode !== 'link' && <p className="small note">Looks like {r.duplicates.map(d => `@${d.username}`).join(', ')}. Link them?</p>}
      {mode === '' && (
        <div className="row gap-sm">
          <Btn size="sm" kind="primary" onClick={() => void accept()}>Accept</Btn>
          <Btn size="sm" onClick={() => setMode('link')}>Link</Btn>
          <Btn size="sm" kind="ghost" onClick={() => setMode('decline')}>Decline</Btn>
        </div>
      )}

      {mode === 'decline' && (
        <div className="stack">
          <select aria-label={`Why decline ${c.display_name}`} value={reason} onChange={e => setReason(e.target.value)}>{REASONS.map(x => <option key={x}>{x}</option>)}</select>
          <div className="row gap-sm"><Btn size="sm" kind="danger" onClick={() => void crm.declineLead(c.id, reason).then(() => toast(`${c.display_name} declined`))}>Decline</Btn><Btn size="sm" kind="ghost" onClick={() => setMode('')}>Back</Btn></div>
        </div>
      )}
      {mode === 'link' && (
        <div className="stack">
          <select aria-label={`Link ${c.display_name} to`} value={into} onChange={e => setInto(e.target.value)}>
            <option value="">Pick an existing contact</option>
            {r.duplicates.length > 0 && <optgroup label="Looks like the same person">{r.duplicates.map(d => <option key={`d${d.id}`} value={d.id}>{d.display_name} (@{d.username})</option>)}</optgroup>}
            {(contacts ?? []).filter(x => x.contact.id !== c.id && x.contact.triage !== 'pending' && !r.duplicates.some(d => d.id === x.contact.id)).map(x => <option key={x.contact.id} value={x.contact.id}>{x.contact.display_name} (@{x.contact.username})</option>)}
          </select>
          <div className="row gap-sm"><Btn size="sm" kind="primary" disabled={!into} onClick={() => void crm.linkLead(c.id, into).then(() => toast(`Linked to ${contacts?.find(x => x.contact.id === into)?.contact.display_name}`))}>Link</Btn><Btn size="sm" kind="ghost" onClick={() => setMode('')}>Back</Btn></div>
        </div>
      )}
    </article>
  );
}

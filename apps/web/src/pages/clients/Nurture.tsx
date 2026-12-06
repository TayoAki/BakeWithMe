import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type ListingRow } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Avatar, Empty, ErrorNote, Field, Handle, Icon, PageHeader, PageState, Tabs, Thumb } from '../../ui';
import { isStore } from '../../product';
import { ClientNav, TouchPanel, dueLabel, shortDate, type Touch } from './shared';

export interface Contact {
  id: string; name: string; email: string | null; phone: string | null; igHandle: string | null; igKnown: boolean; dmOpen: boolean; dmOpenUntil: string | null; lastInbound: { kind: string; body: string; at: string; id: string } | null; stage: 'buyer_lead' | 'seller_lead' | 'past_client' | 'other'; address: string; notes: string; listingId: string | null; listingTitle: string | null;
  ownerId: string | null; ownerName: string | null; sequenceId: string | null; cover: string | null; next: Touch | null; last: { label: string; note: string | null; status: string; doneAt: string } | null;
}
interface Sequence { id: string; key: string; name: string; audience: string; steps: { days: number; label: string }[]; contacts: number }
interface Data { instagram: { handle: string | null; canMessage: boolean }; contacts: Contact[]; sequences: Sequence[]; owners: { id: string; name: string }[]; leads: { id: string; name: string; email: string | null; phone: string | null }[]; emailConfigured: boolean; canManage: boolean; meId: string }
const REALTOR_STAGE: Record<string, { label: string; cls: string }> = { buyer_lead: { label: 'Buyer lead', cls: 'pill-warm' }, seller_lead: { label: 'Seller lead', cls: 'pill-warm' }, past_client: { label: 'Past client', cls: 'pill-green' }, other: { label: 'Contact', cls: '' } };
const STORE_STAGE: Record<string, { label: string; cls: string }> = { follower: { label: 'Follower', cls: '' }, shopper: { label: 'Shopper', cls: 'pill-warm' }, customer: { label: 'Customer', cls: 'pill-green' }, vip: { label: 'VIP', cls: 'pill-green' }, other: { label: 'Contact', cls: '' } };
/** The stages this product offers. Module scope is safe: the product is known before any screen loads. */
export const STAGE: Record<string, { label: string; cls: string }> = isStore() ? STORE_STAGE : REALTOR_STAGE;
/** A stage's label and style, including one this product does not offer (an older record). */
export const stageOf = (k: string) => STAGE[k] ?? REALTOR_STAGE[k] ?? STORE_STAGE[k] ?? { label: 'Contact', cls: '' };
const EVENTS = ['contact.updated'] as const;

function AddContact({ d, onDone }: { d: Data; onDone: (id?: string) => Promise<void> }) {
  const listings = useQuery<ListingRow[]>('/api/listings');
  const [v, setV] = useState({ leadId: '', igHandle: '', name: '', email: '', phone: '', stage: 'buyer_lead', address: '', listingId: '', sequenceId: '' });
  const act = useAction();
  const fromLead = (id: string) => { const l = d.leads.find((x) => x.id === id); setV({ ...v, leadId: id, name: l?.name ?? v.name, email: l?.email ?? v.email, phone: l?.phone ?? v.phone }); };
  const fit = d.sequences.filter((s) => s.audience === v.stage);
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => {
    const r = await api<{ id: string }>('/api/contacts', { body: { ...v, leadId: v.leadId || null, listingId: v.listingId || null, sequenceId: v.sequenceId || null, ...(v.sequenceId ? {} : { nextLabel: 'First follow-up' }) } });
    await onDone(r.id);
  }); };
  return (
    <form className="card stack" onSubmit={save}>
      <h2>Add a contact</h2>
      <p className="muted">Start with their Instagram handle. Follow-ups are written as direct messages; email is used only when there is no handle.</p>
      {d.leads.length > 0 && <Field label="Start from a lead (optional)">{(i) => <select id={i} value={v.leadId} onChange={(e) => fromLead(e.target.value)}><option value="">A new person</option>{d.leads.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>}
      <div className="lead-grid">
        <Field label="Instagram handle">{(i) => <input id={i} type="text" maxLength={80} placeholder="@handle or profile link" autoCapitalize="none" spellCheck={false} value={v.igHandle} onChange={(e) => setV({ ...v, igHandle: e.target.value })} />}</Field>
        <Field label="Name">{(i) => <input id={i} type="text" required maxLength={100} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <Field label="Email (optional)">{(i) => <input id={i} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
        <Field label="Phone (optional)">{(i) => <input id={i} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />}</Field>
        <Field label="Stage">{(i) => <select id={i} value={v.stage} onChange={(e) => setV({ ...v, stage: e.target.value, sequenceId: '' })}>{Object.entries(STAGE).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select>}</Field>
        <Field label="Their address (optional)">{(i) => <input id={i} type="text" maxLength={200} value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} />}</Field>
        <Field label="Related listing (optional)">{(i) => <select id={i} value={v.listingId} onChange={(e) => setV({ ...v, listingId: e.target.value })}><option value="">None</option>{(listings.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>}</Field>
        <Field label="Follow-up sequence">{(i) => <select id={i} value={v.sequenceId} onChange={(e) => setV({ ...v, sequenceId: e.target.value })}><option value="">One follow-up today</option>{fit.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.steps.length} steps</option>)}</select>}</Field>
      </div>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Save contact'}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

function ContactPanel({ c, d, onChanged }: { c: Contact; d: Data; onChanged: () => Promise<void> }) {
  const [tab, setTab] = useState<'next' | 'activity'>('next');
  const activity = useQuery<{ touches: Touch[]; messages: { id: string; kind: string; body: string; at: string; reply: string | null; repliedAt: string | null }[] }>(tab === 'activity' ? `/api/contacts/${c.id}/activity` : null, EVENTS);
  const [label, setLabel] = useState('');
  const act = useAction();
  const id = useId();
  useEffect(() => { setTab('next'); }, [c.id]);
  const seq = d.sequences.find((s) => s.id === c.next?.sequenceId);
  const plan = () => void act.run('plan', async () => { await api(`/api/contacts/${c.id}`, { method: 'PATCH', body: { nextLabel: label || 'Check in' } }); setLabel(''); await onChanged(); });
  return (
    <section className="card stack" aria-label={c.name}>
      <header className="who-head"><Avatar name={c.name} size="l" /><div><h2>{c.name}</h2>{c.igHandle && c.name !== `@${c.igHandle}` && <p className="icon-line"><Icon name="instagram" size={18} /><a href={`https://instagram.com/${c.igHandle}`} target="_blank" rel="noreferrer">@{c.igHandle}</a></p>}<p className="muted">{stageOf(c.stage).label}{c.ownerName ? ` · Assigned to ${c.ownerName.split(' ')[0]}` : ''}</p></div></header>
      {c.lastInbound && tab === 'next' && <div className="thread"><p className="bubble">{c.lastInbound.body}</p><p className="muted small">Their last {c.lastInbound.kind === 'dm' ? 'message' : 'comment'} · {shortDate(c.lastInbound.at)} · <Link to={`/inbox?item=${c.lastInbound.id}`}>Open in inbox</Link></p></div>}
      <Tabs label="Contact sections" value={tab} onChange={setTab} tabs={[{ id: 'next', label: 'Next touch' }, { id: 'activity', label: 'Activity' }]} />
      {tab === 'activity' ? (
        !activity.data ? <span className="sk sk-block" /> : activity.data.touches.length + activity.data.messages.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="activity-list">{activity.data.messages.map((m) => <li key={m.id}><span className="dot" /><span><strong>{m.kind === 'dm' ? 'They messaged' : 'They commented'}: “{m.body.slice(0, 140)}”</strong><span className="muted small">{shortDate(m.at)}{m.reply ? ` · You replied: “${m.reply.slice(0, 100)}”` : ''}</span></span></li>)}{activity.data.touches.map((t) => <li key={t.id}><span className={`dot ${t.status === 'sent' || t.status === 'logged' ? 'dot-on' : ''}`} /><span><strong>{t.label}</strong><span className="muted small">{t.status === 'sent' ? `Sent ${shortDate(t.doneAt!)}` : t.status === 'logged' ? `Call logged ${shortDate(t.doneAt!)}` : t.status === 'skipped' ? 'Skipped' : `Due ${shortDate(t.dueAt)}`}{t.note ? ` · ${t.note}` : ''}</span></span></li>)}</ul>
        )
      ) : c.next ? (
        <>
          <div className="seq-card">{c.cover ? <img src={c.cover} alt="" /> : <span className="seq-ph" aria-hidden="true"><Icon name="leads" size={24} /></span>}
            <span><strong>{seq?.name ?? c.next.label}</strong><span className="muted">{seq ? `Step ${(c.next.step ?? 0) + 1} of ${seq.steps.length} · ` : ''}{c.next.label} · {c.next.channel === 'dm' ? 'Instagram DM' : 'Email'}</span></span></div>
          {d.canManage ? <TouchPanel touch={c.next} contact={c} emailConfigured={d.emailConfigured} canMessage={d.instagram.canMessage} onChanged={onChanged} extra="snooze" /> : <p className="muted">Your role cannot send follow-ups.</p>}
        </>
      ) : (
        <div className="stack">
          <p className="muted">Nothing is planned for {c.name.split(' ')[0]}.</p>
          {d.canManage && <div className="field"><label htmlFor={id}>Plan the next touch</label><div className="row"><input id={id} type="text" maxLength={80} placeholder="e.g. Send market update" value={label} onChange={(e) => setLabel(e.target.value)} /><button type="button" className="btn" disabled={!!act.busy} onClick={plan}>Add</button></div></div>}
          <ErrorNote error={act.error} />
        </div>
      )}
      {(c.email || c.phone) && <p className="muted small">Also: {[c.email, c.phone].filter(Boolean).join(' · ')}</p>}
    </section>
  );
}

export function NurturePage() {
  const q = useQuery<Data>('/api/contacts', EVENTS);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'follow' | 'contacts' | 'sequences'>('follow');
  const [text, setText] = useState('');
  const [owner, setOwner] = useState('');
  const [adding, setAdding] = useState(false);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { search: useId(), owner: useId() };
  const d = q.data;
  const rows = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (d?.contacts ?? []).filter((c) => (!owner || c.ownerId === owner) && words.every((w) => `${c.name} ${c.igHandle ?? ''} ${c.address} ${c.email ?? ''}`.toLowerCase().includes(w)));
  }, [d, text, owner]);
  const due = rows.filter((c) => c.next).sort((a, b) => a.next!.dueAt.localeCompare(b.next!.dueAt));
  const sel = params.get('contact');
  const current = (tab === 'follow' ? due : rows).find((c) => c.id === sel) ?? (tab === 'follow' ? due[0] : rows[0]) ?? null;
  const pick = (id: string) => setParams({ contact: id }, { replace: true });
  const remove = (c: Contact) => { if (window.confirm(`Delete ${c.name} and their follow-up history? This cannot be undone.`)) void act.run('del', async () => { await api(`/api/contacts/${c.id}`, { method: 'DELETE' }); announce(`${c.name} deleted.`); await q.reload(); }); };
  const setStage = (c: Contact, stage: string) => void act.run('stage', async () => { await api(`/api/contacts/${c.id}`, { method: 'PATCH', body: { stage } }); await q.reload(); });
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="CRM nurture" actions={d?.canManage && <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add contact</button>}>
        <p className="muted lead-line">Keep your next conversation moving.</p>
        <Handle handle={d?.instagram.handle} />
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(data) => (
        <>
          {adding && <AddContact d={data} onDone={async (id) => { setAdding(false); await q.reload(); if (id) pick(id); }} />}
          <Tabs label="CRM sections" value={tab} onChange={setTab} tabs={[{ id: 'follow', label: 'Follow-ups', count: due.length }, { id: 'contacts', label: 'Contacts', count: data.contacts.length }, { id: 'sequences', label: 'Sequences' }]} />
          {tab === 'sequences' ? (
            <div className="seq-grid">{data.sequences.map((s) => (
              <section key={s.id} className="card stack"><div><h2>{s.name}</h2><p className="muted">For {stageOf(s.audience).label.toLowerCase()}s · {s.contacts} {s.contacts === 1 ? 'contact' : 'contacts'}</p></div>
                <ol className="seq-steps">{s.steps.map((st, n) => <li key={n}><span className="seq-n">{n + 1}</span><span><strong>{st.label}</strong><span className="muted small">{st.days === 0 ? 'Right away' : `Day ${st.days}`} · Instagram DM you approve</span></span></li>)}</ol></section>
            ))}</div>
          ) : data.contacts.length === 0 ? (
            <Empty title="No contacts yet"><p className="muted">Add people by their Instagram handle, or add them straight from a conversation in the inbox. Each gets a next message, drafted for you and sent only when you approve it.</p></Empty>
          ) : (
            <div className="split split-drafts">
              <section className="card" aria-labelledby="due-title">
                <h2 id="due-title">{tab === 'follow' ? 'Due this week' : 'All contacts'}</h2>
                <div className="table-tools">
                  <div className="search-field search-block"><label htmlFor={ids.search} className="sr-only">Search contacts</label><Icon name="search" size={18} /><input id={ids.search} type="text" placeholder="Search contacts…" value={text} onChange={(e) => setText(e.target.value)} /></div>
                  {data.owners.length > 1 && <><label htmlFor={ids.owner} className="sr-only">Owner</label><select id={ids.owner} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">All owners</option>{data.owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></>}
                </div>
                {(tab === 'follow' ? due : rows).length === 0 ? <p className="muted">{tab === 'follow' ? 'No follow-ups are planned. Open Contacts to plan one.' : 'No contacts match.'}</p> : (
                  <table className="rows">
                    <thead><tr><th scope="col">Contact</th><th scope="col">Stage</th><th scope="col">{tab === 'follow' ? 'Next touch' : 'Owner'}</th><th scope="col">{tab === 'follow' ? 'Due' : ''}</th></tr></thead>
                    <tbody>
                      {(tab === 'follow' ? due : rows).map((c) => {
                        const due2 = c.next ? dueLabel(c.next.dueAt) : null;
                        return (
                          <tr key={c.id} className={current?.id === c.id ? 'is-on' : ''} onClick={() => pick(c.id)}>
                            <th scope="row"><button type="button" className="row-main" onClick={() => pick(c.id)}><Avatar name={c.name} /><span><strong>{c.name}</strong><span className="muted small">{c.igHandle ? `@${c.igHandle}` : c.address || c.email || c.phone}{c.dmOpen ? ' · can message now' : ''}</span></span>{c.cover && <Thumb src={c.cover} size="m" />}</button></th>
                            <td>{tab === 'contacts' && data.canManage ? <select aria-label={`Stage for ${c.name}`} value={c.stage} onClick={(e) => e.stopPropagation()} onChange={(e) => setStage(c, e.target.value)}>{Object.entries(STAGE).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</select> : <span className={`pill ${stageOf(c.stage).cls}`}>{stageOf(c.stage).label}</span>}</td>
                            <td>{tab === 'follow' ? c.next?.label : c.ownerName ?? 'Unassigned'}</td>
                            <td>{tab === 'follow' ? <span className={due2?.hot ? 'due-hot' : ''}>{due2?.text}</span> : data.canManage && <button type="button" className="btn btn-quiet btn-small" onClick={(e) => { e.stopPropagation(); remove(c); }}>Delete</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {current?.last && <p className="last-touch"><Icon name="comment" size={24} /><span><strong>Last touch with {current.name.split(' ')[0]}</strong><span className="muted">{shortDate(current.last.doneAt)} · {current.last.note && !/^(Sent|Opened)/.test(current.last.note) ? current.last.note : current.last.label}</span></span></p>}
              </section>
              {current && <ContactPanel c={current} d={data} onChanged={q.reload} />}
            </div>
          )}
        </>
      )}</PageState>
    </div>
  );
}

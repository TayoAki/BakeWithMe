import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Avatar, Empty, ErrorNote, Field, Icon, PageHeader, PageState, money } from '../../ui';
import { ClientNav } from './shared';
import { w } from '../../product';

interface Showing { id: string; listingId: string | null; address: string; place: string; price: number | null; beds: number | null; baths: number | null; startAt: string; minutes: number; status: 'requested' | 'confirmed' | 'completed' | 'cancelled'; host: string; access: string; notes: string; feedback: string; cover: string | null; time: string; gapMinutes: number | null }
interface Buyer { id: string; name: string; profile: { budget?: string; area?: string; mustHaves?: string; timing?: string }; upcoming: number }
interface Data { zone: string; zoneShort: string; buyers: Buyer[]; buyer: Buyer | null; dates: string[]; date: string; tour: Showing[]; shareToken: string | null; listings: { id: string; title: string }[]; canManage: boolean }
const STATUS: Record<Showing['status'], { label: string; cls: string }> = { requested: { label: 'Requested', cls: 'pill-warm' }, confirmed: { label: 'Confirmed', cls: 'pill-green' }, completed: { label: 'Visited', cls: '' }, cancelled: { label: 'Cancelled', cls: '' } };
const day = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts);
const facts = (s: Showing) => [s.beds && `${s.beds} beds`, s.baths && `${s.baths} baths`].filter(Boolean).join(' · ');

function Schedule({ d, onDone }: { d: Data; onDone: (r?: { contactId: string; date: string }) => Promise<void> }) {
  const [v, setV] = useState({ contactId: d.buyer?.id ?? '', name: '', igHandle: '', email: '', listingId: '', address: '', place: '', price: '', beds: '', baths: '', date: d.date, time: '10:00', minutes: 30, host: '', access: '' });
  const act = useAction();
  const num = (s: string) => (s.trim() ? Number(s.replace(/[^0-9.]/g, '')) : null);
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => {
    const r = await api<{ contactId: string; date: string }>('/api/showings', { body: { ...(v.contactId ? { contactId: v.contactId } : { buyer: { name: v.name, igHandle: v.igHandle, email: v.email } }), listingId: v.listingId || null,
      ...(v.listingId ? {} : { address: v.address, place: v.place, price: num(v.price), beds: num(v.beds), baths: num(v.baths) }), startLocal: `${v.date}T${v.time}`, minutes: v.minutes, host: v.host, access: v.access } });
    await onDone(r);
  }); };
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="card stack" onSubmit={save}>
      <h2>{w('Schedule a showing')}</h2>
      <div className="lead-grid">
        <Field label="Buyer">{(i) => <select id={i} value={v.contactId} onChange={set('contactId')}><option value="">A new buyer</option>{d.buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>
        {!v.contactId && <><Field label="Buyer name">{(i) => <input id={i} type="text" required maxLength={100} value={v.name} onChange={set('name')} />}</Field><Field label="Instagram handle">{(i) => <input id={i} type="text" maxLength={80} placeholder="@handle" autoCapitalize="none" value={v.igHandle} onChange={set('igHandle')} />}</Field><Field label="Email (optional)">{(i) => <input id={i} type="email" value={v.email} onChange={set('email')} />}</Field></>}
        <Field label="Property">{(i) => <select id={i} value={v.listingId} onChange={set('listingId')}><option value="">Another property</option>{d.listings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>}</Field>
        {!v.listingId && <>
          <Field label="Address">{(i) => <input id={i} type="text" required maxLength={200} value={v.address} onChange={set('address')} />}</Field>
          <Field label="City and state">{(i) => <input id={i} type="text" maxLength={120} value={v.place} onChange={set('place')} />}</Field>
          <Field label="Price">{(i) => <input id={i} type="text" inputMode="numeric" value={v.price} onChange={set('price')} />}</Field>
          <Field label="Beds">{(i) => <input id={i} type="text" inputMode="decimal" value={v.beds} onChange={set('beds')} />}</Field>
          <Field label="Baths">{(i) => <input id={i} type="text" inputMode="decimal" value={v.baths} onChange={set('baths')} />}</Field>
        </>}
        <Field label="Date">{(i) => <input id={i} type="date" required value={v.date} onChange={set('date')} />}</Field>
        <Field label={`Start time (${d.zoneShort})`}>{(i) => <input id={i} type="time" required step={300} value={v.time} onChange={set('time')} />}</Field>
        <Field label="Length">{(i) => <select id={i} value={v.minutes} onChange={(e) => setV({ ...v, minutes: Number(e.target.value) })}>{[15, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>}</Field>
        <Field label="Host">{(i) => <input id={i} type="text" maxLength={100} placeholder="Who opens the door" value={v.host} onChange={set('host')} />}</Field>
        <Field label="Access">{(i) => <input id={i} type="text" maxLength={200} placeholder="e.g. Agent to meet on site" value={v.access} onChange={set('access')} />}</Field>
      </div>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Schedule showing'}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

function Details({ s, token, canManage, onChanged }: { s: Showing; token: string | null; canManage: boolean; onChanged: () => Promise<void> }) {
  const [notes, setNotes] = useState(s.notes);
  const [feedback, setFeedback] = useState<string | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { notes: useId(), fb: useId(), st: useId() };
  useEffect(() => { setNotes(s.notes); setFeedback(null); }, [s.id, s.notes]);
  const patch = (key: string, body: Record<string, unknown>, said?: string) => void act.run(key, async () => { await api(`/api/showings/${s.id}`, { method: 'PATCH', body }); if (said) announce(said); await onChanged(); });
  const share = () => { if (token) void navigator.clipboard?.writeText(`${location.origin}/tour/${token}`).then(() => announce('Itinerary link copied. Send it to your buyer.')); };
  return (
    <section className="card stack" aria-labelledby="sd-title">
      <h2 id="sd-title">Showing details</h2>
      <div className="sd-home">{s.cover ? <img src={s.cover} alt="" /> : <span className="seq-ph" aria-hidden="true"><Icon name="listings" size={24} /></span>}<div><strong>{s.address}</strong><p className="muted">{[s.place, money(s.price)].filter(Boolean).join(' · ')}</p><p className="muted">{facts(s)}</p></div></div>
      <dl className="kv2"><div><dt>Time</dt><dd>{s.time}</dd></div><div><dt>Host</dt><dd>{s.host || 'Not set'}</dd></div><div><dt>Access</dt><dd>{s.access || 'Not set'}</dd></div></dl>
      {canManage && <div className="field"><label htmlFor={ids.st}>Status</label><select id={ids.st} value={s.status} disabled={!!act.busy} onChange={(e) => patch('status', { status: e.target.value })}><option value="requested">Requested</option><option value="confirmed">Confirmed</option><option value="completed">Visited</option><option value="cancelled">Cancelled</option></select></div>}
      <div className="field"><label htmlFor={ids.notes}>Tour notes</label><textarea id={ids.notes} rows={3} maxLength={2000} value={notes} readOnly={!canManage} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== s.notes) patch('notes', { notes }); }} placeholder="What to look for at this home" /></div>
      {s.feedback && feedback === null && <div><p className="form-label">Buyer feedback</p><p className="their-msg">{s.feedback}</p></div>}
      {feedback !== null && <div className="field"><label htmlFor={ids.fb}>Buyer feedback</label><textarea id={ids.fb} rows={3} maxLength={2000} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="What did they think?" /></div>}
      <ErrorNote error={act.error} />
      <div className="touch-actions">
        {feedback !== null ? <button type="button" className="btn btn-large" disabled={!!act.busy || !feedback.trim()} onClick={() => patch('fb', { feedback }, 'Feedback saved.')}>Save feedback</button>
          : <button type="button" className="btn btn-large" disabled={!canManage} onClick={() => setFeedback(s.feedback)}>{s.feedback ? 'Edit feedback' : 'Add feedback'}</button>}
        <button type="button" className="btn btn-primary btn-large" disabled={!token} onClick={share}>Share itinerary</button>
      </div>
    </section>
  );
}

export function ShowingsPage() {
  const [params, setParams] = useSearchParams();
  const buyer = params.get('buyer') ?? '', date = params.get('date') ?? '';
  const q = useQuery<Data>(`/api/showings?buyer=${buyer}&date=${date}`, ['showing.updated', 'contact.updated']);
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const ids = { buyer: useId(), date: useId() };
  const go = (b: string, dt?: string) => setParams(dt ? { buyer: b, date: dt } : { buyer: b }, { replace: true });
  const d = q.data;
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Buyer showings" actions={d?.canManage && <button type="button" className="btn btn-primary btn-large" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Schedule showing</button>}>
        <p className="muted lead-line">{d?.buyer ? `${d.buyer.name} · ${day(d.date, { weekday: 'long', month: 'short', day: 'numeric' })}` : 'Plan a tour, confirm each stop and share the itinerary.'}</p>
      </PageHeader>
      <PageState q={q}>{(data) => {
        const current = data.tour.find((s) => s.id === sel) ?? data.tour[0] ?? null;
        const confirmed = data.tour.filter((s) => s.status === 'confirmed' || s.status === 'completed').length, waiting = data.tour.filter((s) => s.status === 'requested').length;
        const dates = data.dates.includes(data.date) ? data.dates : [...data.dates, data.date].sort();
        const p = data.buyer?.profile ?? {};
        return (
          <>
            {adding && <Schedule d={data} onDone={async (r) => { setAdding(false); if (r) go(r.contactId, r.date); await q.reload(); }} />}
            {!data.buyer ? <Empty title="No buyers yet"><p className="muted">{w('Schedule a showing and the buyer is added to your contacts.')}</p></Empty> : (
              <div className="split split-drafts">
                <div className="stack-l">
                  <div className="row wrap pickers">
                    <label htmlFor={ids.buyer} className="sr-only">Buyer</label>
                    <select id={ids.buyer} value={data.buyer.id} onChange={(e) => go(e.target.value)}>{data.buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                    <label htmlFor={ids.date} className="sr-only">Tour date</label>
                    <select id={ids.date} value={data.date} onChange={(e) => go(data.buyer!.id, e.target.value)}>{dates.map((x) => <option key={x} value={x}>{day(x, { month: 'short', day: 'numeric', year: 'numeric' })}</option>)}</select>
                    <span className="pill pill-l">{data.zoneShort}</span>
                  </div>
                  <section className="card" aria-labelledby="tour-title">
                    <h2 id="tour-title">{day(data.date, { weekday: 'long' })} tour</h2>
                    <p className="muted">{data.tour.length} {data.tour.length === 1 ? 'property' : 'properties'}</p>
                    {data.tour.length === 0 ? <p className="muted">No showings on this day.</p> : (
                      <ul className="tour">
                        {data.tour.map((s) => (
                          <li key={s.id}>
                            {s.gapMinutes !== null && <p className={`tour-gap ${s.gapMinutes < 10 ? 'due-hot' : ''}`}><Icon name="clock" size={18} />{s.gapMinutes} min travel buffer{s.gapMinutes < 10 ? ' · tight' : ''}</p>}
                            <button type="button" className={`tour-stop ${current?.id === s.id ? 'is-on' : ''}`} onClick={() => setSel(s.id)}>
                              <strong className="tour-time">{s.time}</strong>
                              {s.cover ? <img src={s.cover} alt="" /> : <span className="tour-ph" aria-hidden="true"><Icon name="listings" size={28} /></span>}
                              <span className="tour-main"><strong>{s.address}</strong><span className="muted">{[s.place, money(s.price)].filter(Boolean).join(' · ')}</span><span className="muted">{facts(s)}</span></span>
                              <span className={`pill pill-l ${STATUS[s.status].cls}`}>{STATUS[s.status].label}</span><Icon name="right" size={18} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {data.tour.length > 0 && <p className="card-foot muted">{confirmed} confirmed{waiting ? ` · ${waiting} awaiting confirmation` : ''}</p>}
                  </section>
                </div>
                <div className="stack-l">
                  <Brief buyer={data.buyer} profile={p} canManage={data.canManage} onChanged={q.reload} />
                  {current && <Details s={current} token={data.shareToken} canManage={data.canManage} onChanged={q.reload} />}
                </div>
              </div>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

function Brief({ buyer, profile, canManage, onChanged }: { buyer: Buyer; profile: Buyer['profile']; canManage: boolean; onChanged: () => Promise<void> }) {
  const [edit, setEdit] = useState<Buyer['profile'] | null>(null);
  const act = useAction();
  useEffect(() => { setEdit(null); }, [buyer.id]);
  const rows: [keyof Buyer['profile'], string][] = [['budget', 'Budget'], ['area', 'Area'], ['mustHaves', 'Must-haves'], ['timing', 'Timing']];
  const save = () => void act.run('save', async () => { await api(`/api/contacts/${buyer.id}`, { method: 'PATCH', body: { profile: edit } }); setEdit(null); await onChanged(); });
  return (
    <section className="card stack" aria-labelledby="brief-title">
      <h2 id="brief-title">Buyer brief</h2>
      <header className="who-head"><Avatar name={buyer.name} /><strong className="who-name">{buyer.name}</strong></header>
      {edit ? <div className="stack">{rows.map(([k, l]) => <Field key={k} label={l}>{(i) => <input id={i} type="text" maxLength={k === 'mustHaves' ? 160 : 80} value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />}</Field>)}
        <ErrorNote error={act.error} /><div className="row"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={save}>Save brief</button><button type="button" className="btn btn-quiet" onClick={() => setEdit(null)}>Cancel</button></div></div>
        : <><dl className="kv2">{rows.map(([k, l]) => <div key={k}><dt>{l}</dt><dd>{profile[k] || 'Not set'}</dd></div>)}</dl>{canManage && <div className="row"><button type="button" className="btn btn-small" onClick={() => setEdit({ ...profile })}>Edit brief</button></div>}</>}
    </section>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, getWorkspaceId } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Empty, ErrorNote, Field, Icon, PageHeader, PageState, Tabs, Thumb, money, relTime } from '../../ui';
import { ClientNav } from './shared';
import { w } from '../../product';

interface Comp { id: string; address: string; status: string; price: number | null; beds: number | null; baths: number | null; sqft: number | null; selected: boolean; photo: string | null; source: string | null }
interface Pack {
  id: string; listingId: string; title: string; place: string; confirmed: boolean; cover: string | null; preparedFor: string; preparedBy: string; headline: string;
  facts: { price: number | null; beds: number | null; baths: number | null; sqft: number | null; propertyType: string | null; description: string };
  range: { low: number; high: number; manual: boolean; basis: number } | null; comps: Comp[]; plan: { title: string; body: string }[]; checklist: { text: string; done: boolean }[];
  documents: { id: string; name: string; size: number; createdAt: string }[]; contents: { label: string; done: boolean }[];
}
interface List { packs: { id: string; title: string; preparedFor: string; updatedAt: string; comps: number; cover: string | null }[]; listings: { id: string; title: string }[]; contacts: { id: string; name: string }[] }
const facts = (f: { beds: number | null; baths: number | null; sqft: number | null }) => [f.beds && `${f.beds} beds`, f.baths && `${f.baths} baths`, f.sqft && `${Number(f.sqft).toLocaleString('en-US')} sq ft`].filter(Boolean).join(' · ');
const num = (s: string) => (s.trim() ? Number(s.replace(/[^0-9.]/g, '')) : null);

export function PacksPage() {
  const q = useQuery<List>('/api/packs', ['pack.updated']);
  const [v, setV] = useState({ listingId: '', contactId: '', preparedFor: '' });
  const act = useAction();
  const navigate = useNavigate();
  const create = (e: React.FormEvent) => { e.preventDefault(); void act.run('new', async () => { const r = await api<{ id: string }>('/api/packs', { body: { listingId: v.listingId, contactId: v.contactId || null, preparedFor: v.preparedFor } }); navigate(`/clients/packs/${r.id}`); }); };
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Seller packs"><p className="muted lead-line">{w('A listing presentation for each seller: the home, your comparables, the marketing plan and a preparation checklist.')}</p></PageHeader>
      <PageState q={q}>{(d) => (
        <>
          {d.packs.length === 0 ? <Empty title="No seller packs yet"><p className="muted">{w('Start one from a listing below. You choose the comparables; the range is worked out from them.')}</p></Empty> : (
            <ul className="card list">{d.packs.map((p) => (
              <li key={p.id} className="tx-row"><Thumb src={p.cover} size="l" /><div className="tx-main"><Link to={`/clients/packs/${p.id}`} className="run-row-title">{p.title}</Link><p className="muted">{p.preparedFor ? `Prepared for ${p.preparedFor} · ` : ''}{p.comps} {p.comps === 1 ? 'comparable' : 'comparables'} · Updated {relTime(p.updatedAt)}</p></div><Link className="btn" to={`/clients/packs/${p.id}`}>Open pack</Link></li>
            ))}</ul>
          )}
          <form className="card stack" onSubmit={create}>
            <h2>Start a seller pack</h2>
            {d.listings.length === 0 ? <p className="muted">{w('Every listing already has a pack. ')}<Link to="/listings?add=1">{w('Add a listing')}</Link> to start another.</p> : (
              <>
                <div className="lead-grid">
                  <Field label={w('Listing')}>{(i) => <select id={i} required value={v.listingId} onChange={(e) => setV({ ...v, listingId: e.target.value })}><option value="">{w('Choose a listing')}</option>{d.listings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>}</Field>
                  {d.contacts.length > 0 && <Field label="Prepared for">{(i) => <select id={i} value={v.contactId} onChange={(e) => setV({ ...v, contactId: e.target.value })}><option value="">Type a name</option>{d.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>}
                  {!v.contactId && <Field label="Seller's name">{(i) => <input id={i} type="text" maxLength={100} value={v.preparedFor} onChange={(e) => setV({ ...v, preparedFor: e.target.value })} />}</Field>}
                </div>
                <ErrorNote error={act.error} />
                <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy || !v.listingId}>{act.busy ? 'Creating…' : 'Create pack'}</button></div>
              </>
            )}
          </form>
        </>
      )}</PageState>
    </div>
  );
}

function AddComp({ packId, onDone }: { packId: string; onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<'link' | 'manual'>('link');
  const [url, setUrl] = useState('');
  const [v, setV] = useState({ address: '', status: 'Sold', price: '', beds: '', baths: '', sqft: '' });
  const act = useAction();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => {
    await api(`/api/packs/${packId}/comps`, { body: mode === 'link' ? { url, status: v.status } : { address: v.address, status: v.status, price: num(v.price), beds: num(v.beds), baths: num(v.baths), sqft: num(v.sqft) } });
    await onDone();
  }); };
  return (
    <form className="comp-new stack" onSubmit={save}>
      <div className="chips" role="group" aria-label="How to add"><button type="button" className="fchip" aria-pressed={mode === 'link'} onClick={() => setMode('link')}>{w('From a listing link')}</button><button type="button" className="fchip" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Enter by hand</button></div>
      {mode === 'link' ? <Field label="Link to the comparable" hint="The address, price and size are read from the page. Check them before you rely on them.">{(i, h) => <input id={i} aria-describedby={h} type="url" required placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field> : (
        <div className="lead-grid">
          <Field label="Address">{(i) => <input id={i} type="text" required maxLength={200} value={v.address} onChange={set('address')} />}</Field>
          <Field label="Price">{(i) => <input id={i} type="text" required inputMode="numeric" value={v.price} onChange={set('price')} />}</Field>
          <Field label="Beds">{(i) => <input id={i} type="text" inputMode="decimal" value={v.beds} onChange={set('beds')} />}</Field>
          <Field label="Baths">{(i) => <input id={i} type="text" inputMode="decimal" value={v.baths} onChange={set('baths')} />}</Field>
          <Field label="Square feet">{(i) => <input id={i} type="text" inputMode="numeric" value={v.sqft} onChange={set('sqft')} />}</Field>
        </div>
      )}
      <Field label="Status">{(i) => <select id={i} value={v.status} onChange={set('status')}><option>Sold</option><option>Pending</option><option>Active</option></select>}</Field>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? (mode === 'link' ? 'Reading the page…' : 'Adding…') : 'Add comparable'}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

export function PackPage() {
  const { id } = useParams();
  const q = useQuery<Pack>(`/api/packs/${id}`, ['pack.updated', 'listing.updated'], (e) => !e.data.packId || e.data.packId === id);
  const [tab, setTab] = useState<'overview' | 'cma' | 'plan' | 'documents'>('cma');
  const [adding, setAdding] = useState(false);
  const [range, setRange] = useState<{ low: string; high: string } | null>(null);
  const [plan, setPlan] = useState<Pack['plan'] | null>(null);
  const [who, setWho] = useState('');
  const act = useAction();
  const announce = useAnnounce();
  const fileRef = useRef<HTMLInputElement>(null);
  const ids = { low: useId(), high: useId(), who: useId() };
  useEffect(() => { if (q.data) setWho(q.data.preparedFor); }, [q.data?.preparedFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (key: string, body: Record<string, unknown>, said?: string) => act.run(key, async () => { await api(`/api/packs/${id}`, { method: 'PATCH', body }); if (said) announce(said); await q.reload(); });
  const preview = `/api/packs/${id}/preview?ws=${getWorkspaceId()}`;
  const upload = (files: FileList | null) => { const f = files?.[0]; if (!f) return; const fd = new FormData(); fd.append('file', f, f.name); void act.run('upload', async () => { await api(`/api/packs/${id}/documents`, { method: 'POST', form: fd }); await q.reload(); }); if (fileRef.current) fileRef.current.value = ''; };
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageState q={q}>{(p) => (
        <>
          <PageHeader title="Seller pack" back={{ to: '/clients/packs', label: 'Seller packs' }} actions={<><a className="btn btn-large" href={preview} target="_blank" rel="noreferrer"><Icon name="search" size={18} />Preview pack</a><a className="btn btn-primary btn-large" href={`${preview}#print`} target="_blank" rel="noreferrer"><Icon name="download" size={18} />Export PDF</a></>}>
            <p className="muted lead-line icon-line"><Icon name="pin" size={20} />{[p.title, p.place].filter(Boolean).join(' · ')}</p>
          </PageHeader>
          <ErrorNote error={act.error} />
          <Tabs label="Pack sections" value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Overview' }, { id: 'cma', label: 'CMA' }, { id: 'plan', label: 'Marketing plan' }, { id: 'documents', label: 'Documents', count: p.documents.length || undefined }]} />
          <div className="split split-changes">
            <div className="stack-l">
              {(tab === 'overview' || tab === 'cma') && (
                <section className="card pack-subject">
                  <Thumb src={p.cover} size="cover" />
                  <div className="stack"><span className="pill pill-l">{tab === 'cma' ? 'Your comparables' : p.confirmed ? 'Facts confirmed' : 'Facts not confirmed'}</span><h2>{p.title}</h2><p className="muted lead-line">{facts(p.facts)}</p>{tab === 'overview' && <Link to={`/listings/${p.listingId}`} className="btn btn-small">{w('Open the listing')}</Link>}</div>
                </section>
              )}
              {tab === 'overview' && (
                <>
                  <section className="card stack"><h2>Cover</h2>
                    <div className="lead-grid"><Field label="Headline">{(i) => <input id={i} type="text" maxLength={120} defaultValue={p.headline} onBlur={(e) => { if (e.target.value !== p.headline) void patch('h', { headline: e.target.value }); }} />}</Field>
                      <div className="field"><label htmlFor={ids.who}>Prepared for</label><input id={ids.who} type="text" maxLength={100} value={who} onChange={(e) => setWho(e.target.value)} onBlur={() => { if (who !== p.preparedFor) void patch('w', { preparedFor: who }); }} /></div></div></section>
                  <section className="card stack"><h2>Seller preparation checklist</h2>
                    <ul className="check-list">{p.checklist.map((c, n) => <li key={n}><label className="check"><input type="checkbox" checked={c.done} disabled={!!act.busy} onChange={() => void patch('c', { checklist: p.checklist.map((x, k) => (k === n ? { ...x, done: !x.done } : x)) })} /> {c.text}</label></li>)}</ul></section>
                </>
              )}
              {tab === 'cma' && (
                <>
                  <section className="card range-card">
                    <div><p className="form-label">Estimated range</p>
                      {p.range ? <><p className="range-n">${p.range.low.toLocaleString('en-US')}–${p.range.high.toLocaleString('en-US')}</p><p className="muted">{p.range.manual ? 'Set by you' : `Based on ${p.range.basis} selected ${p.range.basis === 1 ? 'comparable' : 'comparables'}`}</p></> : <><p className="range-n muted">No range yet</p><p className="muted">Add and select comparables to work one out.</p></>}</div>
                    {range ? (
                      <div className="range-edit"><label htmlFor={ids.low} className="sr-only">Low</label><input id={ids.low} type="text" inputMode="numeric" placeholder="Low" value={range.low} onChange={(e) => setRange({ ...range, low: e.target.value })} /><label htmlFor={ids.high} className="sr-only">High</label><input id={ids.high} type="text" inputMode="numeric" placeholder="High" value={range.high} onChange={(e) => setRange({ ...range, high: e.target.value })} />
                        <button type="button" className="btn btn-primary" disabled={!!act.busy || !num(range.low) || !num(range.high)} onClick={() => void patch('r', { range: { low: num(range.low), high: num(range.high) } }).then((ok) => ok && setRange(null))}>Save</button>
                        {p.range?.manual && <button type="button" className="btn" disabled={!!act.busy} onClick={() => void patch('r', { range: null }).then(() => setRange(null))}>Use comparables</button>}
                        <button type="button" className="btn btn-quiet" onClick={() => setRange(null)}>Cancel</button></div>
                    ) : <button type="button" className="btn btn-large" onClick={() => setRange({ low: p.range ? String(p.range.low) : '', high: p.range ? String(p.range.high) : '' })}><Icon name="drafts" size={18} />Edit range</button>}
                  </section>
                  <section className="card" aria-labelledby="comps-title">
                    <header className="card-title-row"><h2 id="comps-title">Comparable properties</h2>{p.comps.length < 8 && <button type="button" className="link-btn icon-link" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add comparable</button>}</header>
                    {adding && <AddComp packId={p.id} onDone={async () => { setAdding(false); await q.reload(); }} />}
                    {p.comps.length === 0 && !adding ? <p className="muted">Add the sold or active homes you want to compare against. Nothing is looked up on its own: the comparables are yours.</p> : (
                      <ul className="comps">{p.comps.map((c) => (
                        <li key={c.id} className={`comp ${c.selected ? '' : 'is-off'}`}>
                          {c.photo ? <img src={c.photo} alt="" /> : <span className="comp-ph" aria-hidden="true"><Icon name="listings" size={30} /></span>}
                          <strong>{c.address}</strong><span className="pill">{c.status}</span><p className="comp-price">{money(c.price)}</p><p className="muted small">{facts(c)}</p>{c.source && <p className="muted small">From {c.source}</p>}
                          <div className="row wrap"><label className="check small"><input type="checkbox" checked={c.selected} disabled={!!act.busy} onChange={() => void patch('s', { comps: [{ id: c.id, selected: !c.selected }] })} /> Use in range</label>
                            <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} aria-label={`Remove ${c.address}`} onClick={() => void act.run('rm', async () => { await api(`/api/packs/${p.id}/comps/${c.id}`, { method: 'DELETE' }); await q.reload(); })}>Remove</button></div>
                        </li>
                      ))}</ul>
                    )}
                    <p className="muted small card-foot">The range is an estimate from the comparables you selected. It is not an appraisal.</p>
                  </section>
                </>
              )}
              {tab === 'plan' && (
                <section className="card stack" aria-labelledby="plan-title">
                  <header className="card-title-row"><h2 id="plan-title">Marketing plan</h2><span className="row">
                    {plan ? <><button type="button" className="btn btn-primary btn-small" disabled={!!act.busy} onClick={() => void patch('p', { plan }, 'Plan saved.').then((ok) => ok && setPlan(null))}>Save plan</button><button type="button" className="btn btn-quiet btn-small" onClick={() => setPlan(null)}>Cancel</button></>
                      : <><button type="button" className="btn btn-small" onClick={() => setPlan(p.plan)}>Edit</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => void act.run('write', async () => { const r = await api<{ written: boolean }>(`/api/packs/${p.id}/plan`, { body: {} }); announce(r.written ? 'Plan written for this home.' : 'The standard plan is in place.'); await q.reload(); })}><Icon name="sparkle" size={16} />{act.busy === 'write' ? 'Writing…' : 'Write for this home'}</button></>}</span></header>
                  {(plan ?? p.plan).map((s, n) => plan ? (
                    <div key={n} className="stack page-section"><input type="text" aria-label={`Section ${n + 1} title`} maxLength={120} value={s.title} onChange={(e) => setPlan(plan.map((x, k) => (k === n ? { ...x, title: e.target.value } : x)))} /><textarea aria-label={`Section ${n + 1} text`} rows={3} maxLength={1500} value={s.body} onChange={(e) => setPlan(plan.map((x, k) => (k === n ? { ...x, body: e.target.value } : x)))} /></div>
                  ) : <div key={n}><h3>{s.title}</h3><p>{s.body}</p></div>)}
                </section>
              )}
              {tab === 'documents' && (
                <section className="card" aria-labelledby="pd-title">
                  <header className="card-title-row"><h2 id="pd-title">Documents</h2><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => fileRef.current?.click()}><Icon name="plus" size={16} />{act.busy === 'upload' ? 'Uploading…' : 'Upload'}</button></header>
                  <input ref={fileRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.txt" onChange={(e) => upload(e.target.files)} />
                  {p.documents.length === 0 ? <p className="muted">{w('Keep the listing agreement, disclosures and anything else for this seller here.')}</p> : (
                    <ul className="doc-list">{p.documents.map((d) => <li key={d.id}><Icon name="doc" size={26} /><span><a href={`/api/documents/${d.id}?ws=${getWorkspaceId()}`}><strong>{d.name}</strong></a><span className="muted small">{Math.max(1, Math.round(d.size / 1024))} KB · {relTime(d.createdAt)}</span></span>
                      <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => void act.run('rm', async () => { await api(`/api/documents/${d.id}`, { method: 'DELETE' }); await q.reload(); })}>Remove</button></li>)}</ul>
                  )}
                </section>
              )}
            </div>
            <section className="card stack" aria-labelledby="contents-title">
              <h2 id="contents-title">Pack contents</h2>
              <ul className="contents">{p.contents.map((c, n) => {
                const t = (['overview', 'cma', 'plan', 'overview'] as const)[n];
                return <li key={c.label}><button type="button" className={`contents-row ${tab === t && n < 3 ? 'is-on' : ''}`} onClick={() => setTab(t)}><Icon name="doc" size={24} /><span>{c.label}</span><span className={`done-check ${c.done ? '' : 'is-empty'}`}>{c.done && <Icon name="check" size={16} />}</span></button></li>;
              })}</ul>
              <div className="pack-cover">{p.cover && <img src={p.cover} alt="" />}<p className="pack-headline">{p.headline}</p><p className="muted icon-line"><Icon name="pin" size={18} />{[p.title, p.place].filter(Boolean).join(' · ')}</p>
                <div className="pack-who"><div><p className="muted small">Prepared for</p><strong>{p.preparedFor || 'The homeowner'}</strong></div><div><p className="muted small">Prepared by</p><strong>{p.preparedBy}</strong></div></div></div>
            </section>
          </div>
        </>
      )}</PageState>
    </div>
  );
}

import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, getWorkspaceId, type ListingRow } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, Field, Icon, PageHeader, PageState, Tabs, relTime } from '../ui';
import { w, isStore } from '../product';

const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
interface Lead {
  id: string; source: string; name: string; email: string | null; phone: string | null; handle: string | null; message: string; answers: Record<string, string>;
  status: 'new' | 'contacted' | 'qualified' | 'won' | 'lost'; notes: string; followUpAt: string | null; followUpDraft: string | null; createdAt: string;
  listingId: string | null; listingTitle: string | null; pageTitle: string | null; inboxItemId: string | null; value: number | null; valueBasis: string | null; auto?: boolean;
}
interface Leads { leads: Lead[]; counts: { new: number; active: number; won: number; due: number; openValue: number; wonValue: number; valued: number } }
interface PagesData { pages: PageRow[]; origin: string; quizzes: { plan: string; planLabel: string; limit: number; used: number; guides: { limit: number; used: number } } }
interface PageRow { id: string; slug: string; kind: 'bio' | 'listing' | 'quiz' | 'guide'; title: string; published: boolean; views: number; leads: number; listingId: string | null; listingTitle: string | null; listingStatus: string | null }
interface Content { optIn: boolean; headline: string; intro: string; cta: string; links: { label: string; url: string }[]; showListings: boolean; questions: { id: string; label: string; options: string[] }[]; sections: { heading: string; body: string }[] }
interface PageFull extends PageRow { content: Content }

const STATUS: Record<Lead['status'], { label: string; tone: 'amber' | 'accent' | 'green' | 'neutral' }> = {
  new: { label: 'New', tone: 'amber' }, contacted: { label: 'Contacted', tone: 'accent' }, qualified: { label: 'Qualified', tone: 'accent' }, won: { label: 'Won', tone: 'green' }, lost: { label: 'Closed', tone: 'neutral' },
};
const SOURCE: Record<string, string> = { page: 'Buyer page', quiz: w('Buyer quiz'), guide: 'Guide', dm: 'Instagram message', comment: 'Instagram comment', manual: 'Added by you' };
const KIND: Record<PageRow['kind'], string> = { bio: 'Link in bio', listing: w('Listing page'), quiz: w('Buyer quiz'), guide: 'Guide' };
const QUESTION: Record<string, string> = { timeline: 'Timeline', budget: 'Budget', beds: 'Bedrooms', financing: 'Financing' };

function LeadCard({ lead, focus, onChanged }: { lead: Lead; focus: boolean; onChanged: () => Promise<void> }) {
  const [openState, setOpen] = useState(focus);
  const [notes, setNotes] = useState(lead.notes);
  const [draft, setDraft] = useState(lead.followUpDraft ?? '');
  const act = useAction();
  const announce = useAnnounce();
  const ref = useRef<HTMLLIElement>(null);
  const ids = { status: useId(), notes: useId(), draft: useId() };
  useEffect(() => { setDraft(lead.followUpDraft ?? ''); }, [lead.followUpDraft]);
  useEffect(() => { if (focus) ref.current?.scrollIntoView({ block: 'center' }); }, [focus]);
  const who = lead.name || lead.email || (lead.handle ? `@${lead.handle}` : 'Someone');
  const due = lead.followUpAt && new Date(lead.followUpAt) <= new Date() && !['won', 'lost'].includes(lead.status);
  const patch = (key: string, body: Record<string, unknown>, said?: string) => void act.run(key, async () => { await api(`/api/leads/${lead.id}`, { method: 'PATCH', body }); if (said) announce(said); await onChanged(); });
  const write = () => void act.run('draft', async () => { const r = await api<{ draft: string }>(`/api/leads/${lead.id}/follow-up`, { body: {} }); setDraft(r.draft); });
  const copy = () => void navigator.clipboard?.writeText(draft).then(() => announce('Follow-up copied.'));
  const remove = () => { if (window.confirm(`Delete ${who} and their details? This cannot be undone.`)) void act.run('delete', async () => { await api(`/api/leads/${lead.id}`, { method: 'DELETE' }); await onChanged(); }); };
  const answers = Object.entries(lead.answers ?? {});
  return (
    <li ref={ref} className={`card lead ${focus ? 'is-focus' : ''}`}>
      <button type="button" className="lead-head" aria-expanded={openState} onClick={() => setOpen((o) => !o)}>
        <span className="inbox-avatar" aria-hidden="true">{who.replace('@', '').slice(0, 1).toUpperCase()}</span>
        <span className="lead-who"><strong>{who}</strong><span className="muted small">{SOURCE[lead.source] ?? lead.source}{lead.listingTitle ? ` · ${lead.listingTitle}` : ''} · {relTime(lead.createdAt)}</span></span>
        {lead.value !== null && <span className="lead-value" title={lead.valueBasis ?? undefined}>{usd(lead.value)}</span>}
        {due && <Chip tone="red" label={lead.status === 'new' ? 'Contact today' : 'Follow up'} />}
        <Chip tone={STATUS[lead.status].tone} label={STATUS[lead.status].label} />
        <span className={`chev ${openState ? 'is-open' : ''}`}><Icon name="right" size={18} /></span>
      </button>
      {openState && (
        <div className="lead-body">
          {lead.value !== null && <p className="muted small">Could be worth {usd(lead.value)}. {lead.valueBasis}.{lead.auto ? ' Added by itself from a comment or message that showed buying interest.' : ''}</p>}
          <div className="row wrap">
            {lead.email && <a className="btn btn-small" href={`mailto:${lead.email}${draft ? `?body=${encodeURIComponent(draft)}` : ''}`}>Email {lead.email}</a>}
            {lead.phone && <a className="btn btn-small" href={`tel:${lead.phone.replace(/[^0-9+]/g, '')}`}>Call {lead.phone}</a>}
            {lead.inboxItemId && <Link className="btn btn-small" to={`/inbox?item=${lead.inboxItemId}`}>Open the conversation</Link>}
            {lead.listingId && <Link className="btn btn-small btn-quiet" to={`/listings/${lead.listingId}`}>{w('View the listing')}</Link>}
          </div>
          {lead.message && <p className="inbox-body">{lead.message}</p>}
          {answers.length > 0 && <dl className="lead-answers">{answers.map(([k, v]) => <div key={k}><dt>{QUESTION[k] ?? k}</dt><dd>{v}</dd></div>)}</dl>}
          <div className="lead-grid">
            <div className="field"><label htmlFor={ids.status}>Status</label>
              <select id={ids.status} value={lead.status} disabled={!!act.busy} onChange={(e) => patch('status', { status: e.target.value }, `${who} marked ${STATUS[e.target.value as Lead['status']].label.toLowerCase()}.`)}>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              {lead.followUpAt && !['won', 'lost'].includes(lead.status) && <p className="hint">Next follow-up {new Date(lead.followUpAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</p>}
            </div>
            <div className="field"><label htmlFor={ids.notes}>Notes</label>
              <textarea id={ids.notes} rows={2} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== lead.notes) patch('notes', { notes }); }} placeholder="Only you see these" />
            </div>
          </div>
          <div className="field"><label htmlFor={ids.draft}>Follow-up message</label>
            <textarea id={ids.draft} rows={4} maxLength={2000} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== (lead.followUpDraft ?? '')) patch('draftsave', { followUpDraft: draft }); }} placeholder="Ask Shebly to write one, or write your own. You send it yourself." />
          </div>
          <ErrorNote error={act.error} />
          <div className="row wrap">
            <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={write}>{act.busy === 'draft' ? 'Writing…' : draft ? 'Write another' : 'Write a follow-up'}</button>
            {draft && <button type="button" className="btn btn-small" onClick={copy}>Copy</button>}
            {lead.status === 'new' && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => patch('status', { status: 'contacted' }, `${who} marked contacted.`)}>Mark contacted</button>}
            <button type="button" className="btn btn-small btn-danger-quiet" disabled={!!act.busy} onClick={remove}>Delete</button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddLead({ onDone }: { onDone: () => Promise<void> }) {
  const [v, setV] = useState({ name: '', email: '', phone: '', message: '' });
  const act = useAction();
  const save = (e: React.FormEvent) => { e.preventDefault(); void act.run('add', async () => { await api('/api/leads', { body: v }); await onDone(); }); };
  const input = (label: string, k: keyof typeof v, type = 'text') => <Field label={label}>{(id) => <input id={id} type={type} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Field>;
  return (
    <form className="card stack" onSubmit={save}>
      <h2>{w('Add a lead')}</h2>
      <div className="lead-grid">{input('Name', 'name')}{input('Email', 'email', 'email')}{input('Phone', 'phone', 'tel')}{input('What they asked for', 'message')}</div>
      <ErrorNote error={act.error} />
      <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Saving…' : w('Save lead')}</button><button type="button" className="btn btn-quiet" onClick={() => void onDone()}>Cancel</button></div>
    </form>
  );
}

function LeadsTab({ focus }: { focus: string | null }) {
  const q = useQuery<Leads>('/api/leads', ['lead.created', 'lead.updated']);
  const [adding, setAdding] = useState(false);
  return (
    <PageState q={q}>{(d) => (
      <>
        <div className="kpis">
          <div className="kpi"><span className="kpi-n">{d.counts.due}</span><span className="muted small">to contact today</span></div>
          <div className="kpi"><span className="kpi-n">{d.counts.new}</span><span className="muted small">new</span></div>
          <div className="kpi"><span className="kpi-n">{d.counts.active}</span><span className="muted small">in progress</span></div>
          <div className="kpi"><span className="kpi-n">{d.counts.won}</span><span className="muted small">won{d.counts.wonValue > 0 ? ` · ${usd(d.counts.wonValue)}` : ''}</span></div>
          <div className="kpi"><span className="kpi-n">{usd(d.counts.openValue)}</span><span className="muted small">could be worth, across {d.counts.valued} open</span></div>
        </div>
        {adding ? <AddLead onDone={async () => { setAdding(false); await q.reload(); }} /> : <div className="row"><button type="button" className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={16} />{w('Add a lead')}</button></div>}
        {d.leads.length === 0 ? (
          <Empty title={w('No leads yet')}><p className="muted">{w('People who ask about a home through a buyer page, a message or a comment show up here with a follow-up ready to send.')}</p></Empty>
        ) : <ul className="inbox-list">{d.leads.map((l) => <LeadCard key={l.id} lead={l} focus={l.id === focus} onChanged={q.reload} />)}</ul>}
      </>
    )}</PageState>
  );
}

function PageEditor({ id, origin, onChanged }: { id: string; origin: string; onChanged: () => Promise<void> }) {
  const q = useQuery<PageFull>(`/api/pages/${id}`);
  const [p, setP] = useState<PageFull | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);
  const dirty = useRef(false);
  useEffect(() => { if (q.data && (!p || p.id !== q.data.id)) { setP(q.data); dirty.current = false; setState('idle'); } }, [q.data, p]);
  // Edits save themselves a moment after typing stops, then the preview reloads.
  useEffect(() => {
    if (!p || !dirty.current) return;
    setState('saving');
    const t = setTimeout(async () => {
      try { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { title: p.title, slug: p.slug, content: p.content } }); dirty.current = false; setState('saved'); setError(null); setVersion((v) => v + 1); await onChanged(); }
      catch (e) { setState('error'); setError(e); }
    }, 800);
    return () => clearTimeout(t);
  }, [p]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p || p.id !== id) return <div className="card"><ErrorNote error={q.error} /><span className="sk sk-block" /></div>;
  const c = p.content;
  const edit = (next: PageFull) => { dirty.current = true; setP(next); };
  const set = (patch: Partial<Content>) => edit({ ...p, content: { ...c, ...patch } });
  return (
    <div className="split split-even">
      <section className="card stack" aria-labelledby="setup-title">
        <h2 id="setup-title">Page setup</h2>
        <div className="form-rows form-rows-tight"><span className="form-label">Type</span><span className="pill pill-warm pill-l"><Icon name={p.kind === 'quiz' ? 'history' : p.kind === 'guide' ? 'book' : p.kind === 'listing' ? 'listings' : 'link'} size={18} />{KIND[p.kind]}</span></div>
        <Field label="Headline">{(i) => <input id={i} type="text" maxLength={120} value={c.headline} onChange={(e) => set({ headline: e.target.value })} />}</Field>
        <Field label={p.kind === 'listing' ? w('Description (leave empty to use the listing description)') : 'Description'}>{(i) => <textarea id={i} rows={3} maxLength={600} value={c.intro} onChange={(e) => set({ intro: e.target.value })} />}</Field>
        <div className="lead-grid">
          <Field label="Button label">{(i) => <input id={i} type="text" maxLength={40} value={c.cta} onChange={(e) => set({ cta: e.target.value })} />}</Field>
          <Field label="Link" hint={`${origin.replace(/^https?:\/\//, '')}/p/${p.slug}`}>{(i, h) => <input id={i} aria-describedby={h} type="text" maxLength={60} spellCheck={false} value={p.slug} onChange={(e) => edit({ ...p, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />}</Field>
        </div>
        {p.kind === 'bio' && (
          <>
            <label className="check"><input type="checkbox" checked={c.showListings} onChange={(e) => set({ showListings: e.target.checked })} /> {w('Show my confirmed listings')}</label>
            <h3>Extra links</h3>
            {c.links.map((l, n) => (
              <div key={n} className="page-link-row">
                <input type="text" aria-label={`Link ${n + 1} label`} placeholder="Label" maxLength={60} value={l.label} onChange={(e) => set({ links: c.links.map((x, k) => (k === n ? { ...x, label: e.target.value } : x)) })} />
                <input type="url" aria-label={`Link ${n + 1} address`} placeholder="https://" maxLength={300} value={l.url} onChange={(e) => set({ links: c.links.map((x, k) => (k === n ? { ...x, url: e.target.value } : x)) })} />
                <button type="button" className="icon-btn" aria-label={`Remove link ${n + 1}`} onClick={() => set({ links: c.links.filter((_, k) => k !== n) })}><Icon name="close" size={18} /></button>
              </div>
            ))}
            {c.links.length < 8 && <div className="row"><button type="button" className="btn btn-small" onClick={() => set({ links: [...c.links, { label: '', url: 'https://' }] })}><Icon name="plus" size={16} />Add a link</button></div>}
          </>
        )}
        {p.kind === 'guide' && (
          <details className="guide-sections"><summary>Guide text · {c.sections.length} sections</summary>
            {c.sections.map((sec, n) => (
              <div key={n} className="stack page-section">
                <Field label={`Section ${n + 1}${n === 0 ? ' (shown before the form)' : ''}`}>{(i) => <input id={i} type="text" maxLength={120} value={sec.heading} onChange={(e) => set({ sections: c.sections.map((x, k) => (k === n ? { ...x, heading: e.target.value } : x)) })} />}</Field>
                <textarea aria-label={`Section ${n + 1} text`} rows={4} maxLength={2500} value={sec.body} onChange={(e) => set({ sections: c.sections.map((x, k) => (k === n ? { ...x, body: e.target.value } : x)) })} />
              </div>
            ))}
          </details>
        )}
        {p.kind === 'quiz' && <p className="muted small">{w('The quiz asks about timeline, budget, bedrooms and financing, then shows your confirmed listings that fit.')}</p>}
        <hr className="rule" />
        <h3>{w('Lead capture')}</h3>
        <label className="check"><input type="checkbox" checked disabled readOnly /> Name</label>
        <label className="check"><input type="checkbox" checked disabled readOnly /> Email or phone</label>
        <div className="form-rows">
          <label htmlFor={`optin-${p.id}`}>Marketing opt-in</label>
          <select id={`optin-${p.id}`} value={c.optIn ? 'optional' : 'off'} onChange={(e) => set({ optIn: e.target.value === 'optional' })}><option value="off">Not shown</option><option value="optional">Optional checkbox</option></select>
          <span className="form-label">{w('Save new leads to')}</span>
          <span className="muted">{w('Leads · New')}</span>
        </div>
        <hr className="rule" />
        {state === 'error' ? <ErrorNote error={error} /> : <p className={`pill pill-l ${state === 'saved' ? 'pill-green' : ''}`} role="status">{state === 'saving' ? 'Saving…' : state === 'saved' ? <><Icon name="check" size={16} />Changes saved</> : 'Changes save as you type'}</p>}
      </section>
      <section className="card stack" aria-labelledby="preview-title">
        <h2 id="preview-title">Visitor preview</h2>
        <iframe key={`${p.id}-${version}`} className="page-preview" title={`Preview of ${p.title}`} src={`/api/pages/${p.id}/preview?ws=${getWorkspaceId()}&v=${version}`} />
      </section>
    </div>
  );
}

function NewPage({ pages, onCreated }: { pages: PageRow[]; onCreated: (id: string) => Promise<void> }) {
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const act = useAction();
  const [listingId, setListingId] = useState('');
  const ids = { listing: useId() };
  const has = (k: PageRow['kind']) => pages.some((p) => p.kind === k);
  const free = (listings.data ?? []).filter((l) => !pages.some((p) => p.kind === 'listing' && p.listingId === l.id));
  const create = (key: string, body: Record<string, unknown>) => void act.run(key, async () => { const r = await api<{ id: string }>('/api/pages', { body }); await onCreated(r.id); });
  return (
    <section className="card stack" aria-labelledby="new-page">
      <h2 id="new-page">Create a page</h2>
      <ErrorNote error={act.error} />
      <div className="page-new">
        {!has('bio') && <div><h3>Link in bio</h3><p className="muted small">{w('One link for your Instagram profile: your listings, your other pages and a contact form.')}</p><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => create('bio', { kind: 'bio' })}>Create</button></div>}
        <div><h3>Guide</h3><p className="muted small">A designed booklet with its own link for your bio. Shebly drafts the pages; you edit and publish.</p><Link className="btn btn-small" to="/leads?tab=guides">Open guides</Link></div>
        <div><h3>{w('Buyer quiz')}</h3><p className="muted small">Build a quiz one question at a time and send people to it from an Instagram post.</p><Link className="btn btn-small" to="/leads?tab=quizzes">Open quizzes</Link></div>
        <div><h3>{w('Listing page')}</h3><p className="muted small">{(isStore() ? 'Photos, details and a question form for one product.' : 'Photos, facts and a showing request form for one home.')}</p>
          <label htmlFor={ids.listing} className="sr-only">{w('Listing')}</label>
          <select id={ids.listing} value={listingId} onChange={(e) => setListingId(e.target.value)}><option value="">{w('Choose a listing')}</option>{free.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>
          <button type="button" className="btn btn-small" disabled={!!act.busy || !listingId} onClick={() => create('listing', { kind: 'listing', listingId })}>Create</button></div>
      </div>
    </section>
  );
}

function Quizzes({ d, quizzes, onOpen, guide = false }: { d: PagesData; quizzes: PageRow[]; onOpen: (id: string) => void; guide?: boolean }) {
  const one = guide ? 'guide' : 'quiz', many = guide ? 'guides' : 'quizzes';
  const [name, setName] = useState('');
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  const u = guide ? { ...d.quizzes.guides, planLabel: d.quizzes.planLabel } : d.quizzes, full = u.used >= u.limit;
  const create = (e: React.FormEvent) => { e.preventDefault(); void act.run('new', async () => { const r = await api<{ id: string }>('/api/pages', { body: { kind: one, topic: name } }); onOpen(r.id); }); };
  return (
    <>
      <section className="card stack" aria-labelledby="qz-title">
        <header className="card-title-row"><h2 id="qz-title">Your {many}</h2><span className={`pill pill-l ${full ? 'pill-warm' : ''}`}>{u.used} of {u.limit} on {u.planLabel}</span></header>
        {quizzes.length === 0 ? <p className="muted">{guide ? 'A guide is a short designed booklet with its own link for your Instagram bio. Visitors read the first pages, then leave their details for the rest.' : w('A quiz asks a few questions, collects an Instagram handle or email, and shows the homes that fit. Point an Instagram post at it and every answer becomes a lead.')}</p> : (
          <ul className="quiz-list">{quizzes.map((p) => {
            const url = `${d.origin}/p/${p.slug}`;
            return (
              <li key={p.id} className="page-row">
                <div className="page-row-main"><p><strong>{p.title}</strong></p><p className="muted small">{p.published ? url.replace(/^https?:\/\//, '') : 'Not public yet'} · {p.views} {p.views === 1 ? 'view' : 'views'} · {p.leads} {w(p.leads === 1 ? 'lead' : 'leads')}</p></div>
                <div className="row wrap"><span className={`pill ${p.published ? 'pill-green' : ''}`}>{p.published ? 'Live' : 'Draft'}</span>
                  {p.published && <button type="button" className="btn btn-small" onClick={() => void navigator.clipboard?.writeText(url).then(() => announce('Link copied.'))}>Copy link</button>}
                  <button type="button" className="btn btn-small btn-primary" onClick={() => onOpen(p.id)}>Open builder</button></div>
              </li>
            );
          })}</ul>
        )}
      </section>
      <form className="card stack" onSubmit={create}>
        <h2>New {one}</h2>
        {full ? <p className="note note-amber"><span>Your {u.planLabel} plan includes {u.limit} {u.limit === 1 ? one : many}. Delete one, or move to a larger plan.</span><Link className="btn btn-small" to="/settings#usage">See plans</Link></p> : (
          <>
            <div className="field"><label htmlFor={id}>{guide ? 'Topic' : 'Name'}</label><input id={id} type="text" maxLength={120} placeholder={guide ? 'e.g. Buying your first home in Atlanta' : 'e.g. Find your next home'} value={name} onChange={(e) => setName(e.target.value)} /><p className="hint">{guide ? 'Shebly writes a first draft of the pages on this topic. Leave it empty for a general home buyer\'s guide.' : 'It starts with four questions you can change: budget, timeline, area and bedrooms.'}</p></div>
            <ErrorNote error={act.error} />
            <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}><Icon name="plus" size={16} />{act.busy ? (guide ? 'Writing the pages…' : 'Creating…') : `Create ${one}`}</button></div>
          </>
        )}
      </form>
    </>
  );
}

const TITLE: Record<PageRow['kind'], string> = { bio: 'Link-in-bio page', listing: w('Listing page'), quiz: w('Buyer quiz page'), guide: 'Guide page' };

export function LeadsPage() {
  const [params, setParams] = useSearchParams();
  const q = useQuery<PagesData>('/api/pages', ['page.updated', 'lead.created']);
  const navigate = useNavigate();
  const counts = useQuery<Leads>('/api/leads', ['lead.created', 'lead.updated']).data?.counts;
  const act = useAction();
  const announce = useAnnounce();
  const tab = params.get('tab') === 'leads' || params.get('lead') ? 'leads' : params.get('tab') === 'quizzes' ? 'quizzes' : params.get('tab') === 'guides' ? 'guides' : 'editor';
  // Quizzes have their own builder, so the page editor lists everything else.
  const pages = (q.data?.pages ?? []).filter((p) => p.kind !== 'quiz' && p.kind !== 'guide');
  const guides = (q.data?.pages ?? []).filter((p) => p.kind === 'guide');
  const quizzes = (q.data?.pages ?? []).filter((p) => p.kind === 'quiz');
  const adding = params.get('page') === 'new' || (q.data !== undefined && pages.length === 0);
  const current = adding ? null : pages.find((p) => p.id === params.get('page')) ?? pages[0] ?? null;
  const go = (next: Record<string, string>) => setParams(next, { replace: true });
  const url = current && q.data ? `${q.data.origin}/p/${current.slug}` : '';
  const publish = () => current && void act.run('pub', async () => { await api(`/api/pages/${current.id}`, { method: 'PATCH', body: { published: !current.published } }); announce(current.published ? `${current.title} is no longer public.` : `${current.title} is live.`); await q.reload(); });
  const remove = () => { if (current && window.confirm(`Delete "${current.title}"? Its link stops working. ${w('Leads it collected are kept.')}`)) void act.run('del', async () => { await api(`/api/pages/${current.id}`, { method: 'DELETE' }); go({}); await q.reload(); }); };
  const showPageHeader = tab === 'editor' && current;
  return (
    <div className="page page-xl">
      <PageHeader title={showPageHeader ? <>{TITLE[current.kind]} <span className={`pill pill-l ${current.published ? 'pill-green' : ''}`}>{current.published ? 'Live' : 'Draft'}</span></> : w('Lead capture')}
        actions={showPageHeader ? <>
          <button type="button" className="btn btn-large" disabled={!current.published} title={current.published ? undefined : 'Publish the page to get a public link'} onClick={() => void navigator.clipboard?.writeText(url).then(() => announce('Link copied.'))}><Icon name="link" size={18} />Copy link</button>
          <button type="button" className={`btn btn-large ${current.published ? '' : 'btn-primary'}`} disabled={!!act.busy} onClick={publish}>{current.published ? 'Unpublish' : 'Publish page'}</button>
        </> : undefined}>
        {showPageHeader ? <p className="muted lead-line">{current.published ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a> : url.replace(/^https?:\/\//, '')} · {current.views} {current.views === 1 ? 'view' : 'views'} · {current.leads} {w(current.leads === 1 ? 'lead' : 'leads')}</p>
          : <p className="muted lead-line">{w('Public pages that turn your Instagram audience into leads, and everyone who has asked about a home.')}</p>}
        {showPageHeader && current.kind === 'listing' && current.listingStatus !== 'verified' && <p className="hint">{w('Confirm the listing facts before this page can go live.')}</p>}
      </PageHeader>
      <ErrorNote error={act.error} />
      <Tabs label={w('Lead capture sections')} value={tab} onChange={(t) => go(t === 'leads' ? { tab: 'leads' } : t === 'quizzes' ? { tab: 'quizzes' } : t === 'guides' ? { tab: 'guides' } : current ? { page: current.id } : {})} tabs={[{ id: 'editor', label: 'Page editor' }, { id: 'quizzes', label: 'Quizzes', count: q.data ? quizzes.length : undefined }, { id: 'guides', label: 'Guides', count: q.data ? guides.length : undefined }, { id: 'leads', label: w('Leads'), count: counts ? counts.new + counts.active : undefined }]} />
      {tab === 'leads' ? <LeadsTab focus={params.get('lead')} /> : tab === 'quizzes' ? <PageState q={q}>{(d) => <Quizzes d={d} quizzes={quizzes} onOpen={(id) => navigate(`/leads/quiz/${id}`)} />}</PageState>
        : tab === 'guides' ? <PageState q={q}>{(d) => <Quizzes d={d} quizzes={guides} guide onOpen={(id) => navigate(`/leads/guide/${id}`)} />}</PageState> : (
        <PageState q={q}>{(d) => (
          <>
            {pages.length > 0 && (
              <div className="chips" role="group" aria-label="Pages">
                {pages.map((p) => <button key={p.id} type="button" className="fchip" aria-pressed={current?.id === p.id} onClick={() => go({ page: p.id })}>{p.title}{p.published ? '' : ' · draft'}</button>)}
                <button type="button" className="fchip" aria-pressed={adding} onClick={() => go({ page: 'new' })}><Icon name="plus" size={16} />New page</button>
              </div>
            )}
            {adding || !current ? <NewPage pages={d.pages} onCreated={async (id) => { await q.reload(); go({ page: id }); }} /> : (
              <>
                <PageEditor key={current.id} id={current.id} origin={d.origin} onChanged={q.reload} />
                <div className="row"><button type="button" className="btn btn-danger-quiet btn-small" disabled={!!act.busy} onClick={remove}>Delete this page</button></div>
              </>
            )}
          </>
        )}</PageState>
      )}
    </div>
  );
}

import { useState } from 'react';
import { crm } from '../api/http';
import type { BioBlock, BioPage } from '../api/types';
import { go, toast, useQuery } from '../lib/hooks';
import { clock } from '../lib/format';
import { useBoot } from '../lib/boot';
import { Btn, Card } from '../ui/kit';

const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const KIND: Record<BioBlock['type'], string> = { dm: 'DM us button', form: 'Lead form', booking: 'Booking (Calendly)', shop: 'Shop link (Shopify)', link: 'Link' };
let n = 0;
const newBlock = (type: BioBlock['type']): BioBlock => {
  const id = `bb_new${Date.now().toString(36)}${++n}`;
  switch (type) {
    case 'dm': return { id, type, label: 'Message us', ref: 'bio_dm', enabled: true };
    case 'form': return { id, type, label: 'Get a quote', fields: ['email'], button: 'Send', tag: 'link-in-bio', stage_id: 'st_new', notify: true, enabled: true };
    case 'booking': return { id, type, label: 'Book a call', enabled: true };
    case 'shop': return { id, type, label: 'Shop', url: 'https://', enabled: true };
    case 'link': return { id, type, label: 'New link', url: 'https://', enabled: true };
  }
};

export function LinkInBio() {
  const page = useQuery(() => crm.getBioPage());
  const stats = useQuery(() => crm.bioStats(14));
  const { me } = useBoot();
  const [draft, setDraft] = useState<BioPage | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!page || !stats) return <div className="page"><div className="boot">Loading…</div></div>;
  const p = draft ?? page;
  const canEdit = me.role !== 'agent';
  const set = (patch: Partial<BioPage>) => setDraft({ ...p, ...patch });
  const setBlock = (b: BioBlock) => set({ blocks: p.blocks.map(x => x.id === b.id ? b : x) });
  const move = (i: number, d: number) => { const bs = [...p.blocks]; const [b] = bs.splice(i, 1); bs.splice(i + d, 0, b); set({ blocks: bs }); };
  const save = async () => {
    try { await crm.updateBioPage({ title: p.title, bio: p.bio, theme: p.theme, slug: p.slug, published: p.published, blocks: p.blocks }); setDraft(null); toast('Link in bio published'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  const rate = stats.views ? Math.round((100 * stats.taps) / stats.views) : 0;
  return (
    <div className="page">
      <header className="page-head">
        <h1>Link in bio</h1>
        <span className="muted">Put <code>igcrm.example/{page.slug}</code> in your Instagram bio. Every tap and form lands in the CRM.</span>
        <div className="grow" />
        {draft && <span className="badge warn">Unpublished changes</span>}
        {canEdit && draft && <Btn kind="ghost" onClick={() => setDraft(null)}>Discard</Btn>}
        {canEdit && <Btn kind="primary" disabled={!draft} onClick={() => void save()}>Publish</Btn>}
      </header>
      <div className="kpis" aria-label="Last 14 days">
        <div className="kpi"><span className="small muted">Page views</span><strong>{stats.views.toLocaleString()}</strong><span className="small muted">last 14 days</span></div>
        <div className="kpi"><span className="small muted">Button taps</span><strong>{stats.taps.toLocaleString()}</strong><span className="small muted">{rate}% of views</span></div>
        <div className="kpi"><span className="small muted">Form leads</span><strong>{stats.submits}</strong><span className="small muted">new or updated contacts</span></div>
        <div className="kpi"><span className="small muted">DMs started</span><strong>{stats.dms}</strong><span className="small muted">from the DM us button</span></div>
      </div>
      <div className="bio-grid">
        <div className="stack">
          <Card title="Profile">
            <div className="stack">
              <label className="fld">Title<input value={p.title} readOnly={!canEdit} onChange={e => set({ title: e.target.value })} /></label>
              <label className="fld">Bio<textarea rows={2} value={p.bio} readOnly={!canEdit} onChange={e => set({ bio: e.target.value })} /></label>
              <div className="row gap-sm wrap">
                <label className="fld grow">Page address<span className="row"><span className="muted small">igcrm.example/</span><input aria-label="Page address" value={p.slug} readOnly={!canEdit} onChange={e => set({ slug: e.target.value.toLowerCase() })} /></span></label>
                <label className="fld">Theme<select value={p.theme} disabled={!canEdit} onChange={e => set({ theme: e.target.value as BioPage['theme'] })}><option value="cream">Cream</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
              </div>
            </div>
          </Card>
          <Card title="Buttons">
            <ol className="bio-blocks">
              {p.blocks.map((b, i) => (
                <li key={b.id} className={b.enabled ? '' : 'off'}>
                  <div className="row gap-sm">
                    <span className={`bk bk-${b.type}`} aria-hidden />
                    <button className="link grow left" onClick={() => setOpenId(openId === b.id ? null : b.id)} aria-expanded={openId === b.id}><strong>{b.label}</strong><span className="small muted block">{KIND[b.type]} · {stats.clicks[b.id] ?? 0} taps</span></button>
                    {canEdit && <>
                      <button className="icon-btn" aria-label={`Move ${b.label} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                      <button className="icon-btn" aria-label={`Move ${b.label} down`} disabled={i === p.blocks.length - 1} onClick={() => move(i, 1)}>↓</button>
                      <label className="switch"><input type="checkbox" role="switch" checked={b.enabled} onChange={() => setBlock({ ...b, enabled: !b.enabled })} aria-label={`Show ${b.label}`} /><span /></label>
                    </>}
                  </div>
                  {openId === b.id && <BlockEditor b={b} set={setBlock} remove={() => { set({ blocks: p.blocks.filter(x => x.id !== b.id) }); setOpenId(null); }} readOnly={!canEdit} />}
                </li>
              ))}
            </ol>
            {canEdit && <div className="row gap-sm wrap"><span className="small muted">Add</span>{(['form', 'dm', 'booking', 'shop', 'link'] as const).map(t => <Btn key={t} size="sm" onClick={() => { const nb = newBlock(t); set({ blocks: [...p.blocks, nb] }); setOpenId(nb.id); }}>{KIND[t]}</Btn>)}</div>}
          </Card>
          <Website page={page} />
        </div>
        <PublicPreview page={p} dirty={!!draft} />
      </div>
    </div>
  );
}

/** Connect Calendly or Shopify right here, so a booking or shop button works without a trip to Integrations. */
function InlineConnect({ provider }: { provider: 'calendly' | 'shopify' }) {
  const cal = provider === 'calendly';
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = cal ? /calendly\.com\/./i.test(v) : /\.myshopify\.com|^https?:\/\/./i.test(v);
  return (
    <form className="inline-connect" onSubmit={async e => { e.preventDefault(); if (!ok) return; setBusy(true); try { await crm.connectIntegration(provider, v.trim().replace(/^https?:\/\//, '')); toast(`${cal ? 'Calendly' : 'Shopify'} connected`); } catch (err) { toast((err as Error).message, 'err'); } setBusy(false); }}>
      <span className="small"><strong>{cal ? 'Connect Calendly so this button can take bookings' : 'Connect Shopify to match buyers to contacts'}</strong></span>
      <div className="row gap-sm">
        <input className="grow" aria-label={cal ? 'Your Calendly link' : 'Your Shopify store'} placeholder={cal ? 'calendly.com/yourbrand/tasting' : 'yourbrand.myshopify.com'} value={v} onChange={e => setV(e.target.value)} />
        <Btn size="sm" kind="primary" type="submit" disabled={!ok || busy}>{busy ? 'Connecting…' : 'Connect'}</Btn>
      </div>
      <span className="small muted">{cal ? 'Paste the link people use to book you. Bookings then land on the contact with a follow-up.' : "Paste your store address. Orders then show on the contact who bought."}</span>
    </form>
  );
}

function BlockEditor({ b, set, remove, readOnly }: { b: BioBlock; set: (b: BioBlock) => void; remove: () => void; readOnly: boolean }) {
  const { fields, stages } = useBoot();
  const ints = useQuery(() => crm.listIntegrations());
  const connected = (p: string) => ints?.some(i => i.provider === p && i.status === 'connected');
  return (
    <div className="stack block-ed">
      <label className="fld">Button text<input value={b.label} readOnly={readOnly} onChange={e => set({ ...b, label: e.target.value })} /></label>
      {(b.type === 'link' || b.type === 'shop') && <label className="fld">Goes to<input value={b.url} readOnly={readOnly} onChange={e => set({ ...b, url: e.target.value })} /></label>}
      {b.type === 'shop' && !connected('shopify') && !readOnly && <InlineConnect provider="shopify" />}
      {b.type === 'booking' && (connected('calendly') ? <p className="small muted">Opens your Calendly page. Bookings attach to the contact and create a follow-up.</p> : !readOnly && <InlineConnect provider="calendly" />)}
      {b.type === 'dm' && (
        <>
          <label className="fld">Ref code<input value={b.ref} readOnly={readOnly} onChange={e => set({ ...b, ref: e.target.value.replace(/[^a-z0-9_]/gi, '') })} /></label>
          <p className="small muted">Opens a DM with you through an ig.me link that carries this ref. Because they write first, the 24h window opens and flows with the "Link in bio DM" trigger can answer right away.</p>
        </>
      )}
      {b.type === 'form' && (
        <>
          <span className="small">Fields to ask for (Instagram username is always asked)</span>
          <div className="chips">{fields.map(f => <label key={f.key} className="check"><input type="checkbox" disabled={readOnly} checked={b.fields.includes(f.key)} onChange={() => set({ ...b, fields: b.fields.includes(f.key) ? b.fields.filter(x => x !== f.key) : [...b.fields, f.key] })} /> {f.label}</label>)}</div>
          <label className="fld">Submit button<input value={b.button} readOnly={readOnly} onChange={e => set({ ...b, button: e.target.value })} /></label>
          <div className="row gap-sm wrap">
            <label className="fld">Tag them<input value={b.tag} readOnly={readOnly} onChange={e => set({ ...b, tag: e.target.value.toLowerCase().replace(/\s+/g, '-') })} /></label>
            <label className="fld">Start a deal in<select value={b.stage_id ?? ''} disabled={readOnly} onChange={e => set({ ...b, stage_id: e.target.value || null })}><option value="">Don't create a deal</option>{stages.filter(s => s.kind === 'open').map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          </div>
          <label className="check"><input type="checkbox" disabled={readOnly} checked={b.notify} onChange={() => set({ ...b, notify: !b.notify })} /> Post new requests to Slack{connected('slack') ? '' : ' (Slack not connected)'}</label>
          <p className="small muted">A form can't start a DM: Instagram doesn't allow messaging someone who hasn't written to you. Each request creates a follow-up to reply by email or phone.</p>
        </>
      )}
      {!readOnly && <Btn size="sm" kind="danger" onClick={remove}>Remove button</Btn>}
    </div>
  );
}

function PublicPreview({ page, dirty }: { page: BioPage; dirty: boolean }) {
  const { fields } = useBoot();
  const [formId, setFormId] = useState<string | null>(null);
  const [user, setUser] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<{ contact_id: string; created: boolean } | null>(null);
  const [newThread, setNewThread] = useState<string | null>(null);
  const [bookOpen, setBookOpen] = useState(false);
  const [booked, setBooked] = useState<string | null>(null);
  const tap = (b: BioBlock) => {
    if (dirty) { toast('Publish your changes to try them in the preview', 'err'); return; }
    if (b.type === 'form') { crm.bioTap(b.id); setFormId(formId === b.id ? null : b.id); setSent(null); return; }
    if (b.type === 'dm') { const t = crm.bioDM(); setNewThread(t); toast('A visitor tapped "DM us" and wrote to you'); return; }
    if (b.type === 'booking') { setBookOpen(o => !o); setBooked(null); return; }
    crm.bioTap(b.id);
    toast(`Opens ${b.url} (simulated)`);
  };
  const submit = async (b: Extract<BioBlock, { type: 'form' }>) => {
    try { setSent(await crm.submitBioForm(b.id, { username: user, values: vals })); setUser(''); setVals({}); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div className="stack">
      <div className={`bio-phone theme-${page.theme}`} aria-label="Public page preview">
        <div className="bio-top"><span className="bio-av" style={{ background: page.avatar_color }} aria-hidden>{page.title[0]}</span><strong>{page.title}</strong><span className="small">{page.bio}</span></div>
        {!page.published && <p className="small">This page is hidden.</p>}
        {page.blocks.filter(b => b.enabled).map(b => (
          <div key={b.id} className="bio-btn-wrap">
            <button className={`bio-btn ${b.type === 'dm' ? 'primary' : ''}`} onClick={() => tap(b)}>{b.label}</button>
            {b.type === 'form' && formId === b.id && (
              sent ? <p className="bio-thanks">Thanks! We'll get back to you within a day.</p> : (
                <form className="bio-form" onSubmit={e => { e.preventDefault(); void submit(b); }}>
                  <input aria-label="Instagram username" placeholder="Your Instagram @" value={user} onChange={e => setUser(e.target.value)} />
                  {b.fields.map(k => { const f = fields.find(x => x.key === k); if (!f) return null; return f.type === 'select'
                    ? <select key={k} aria-label={f.label} value={vals[k] ?? ''} onChange={e => setVals({ ...vals, [k]: e.target.value })}><option value="">{f.label}</option>{f.options.map(o => <option key={o}>{o}</option>)}</select>
                    : <input key={k} aria-label={f.label} placeholder={f.label} type={f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : 'text'} value={vals[k] ?? ''} onChange={e => setVals({ ...vals, [k]: e.target.value })} />; })}
                  <button type="submit" className="bio-btn primary">{b.button}</button>
                </form>
              )
            )}
            {b.type === 'booking' && bookOpen && (booked
              ? <p className="bio-thanks">You're booked! A confirmation is on its way.</p>
              : <BookingPicker via="bio" onDone={id => { setBooked(id); }} />)}
          </div>
        ))}
        <span className="bio-foot small">igcrm.example/{page.slug}</span>
      </div>
      <p className="small muted center">This preview is live: taps and forms here go into the CRM like a real visitor's.</p>
      {sent && <p className="note small">{sent.created ? 'New contact created' : 'Existing contact updated'} with a deal and a follow-up. <button className="link" onClick={() => go(`/contacts/${sent.contact_id}`)}>Open contact</button></p>}
      {booked && <p className="note small">Booked: a contact, a deal in New lead, the meeting and a prep follow-up were created. <button className="link" onClick={() => go(`/contacts/${booked}`)}>Open contact</button></p>}
      {newThread && <p className="note small">A new conversation started from the DM button. <button className="link" onClick={() => go(`/inbox/${newThread}`)}>Open it in the inbox</button></p>}
    </div>
  );
}

function BookingPicker({ via, onDone }: { via: 'bio' | 'website'; onDone: (contactId: string) => void }) {
  const slots = useQuery(() => crm.bookingSlots());
  const [slot, setSlot] = useState('');
  const [user, setUser] = useState('');
  const [email, setEmail] = useState('');
  const days = [...new Set((slots ?? []).map(s => s.slice(0, 10)))];
  const submit = async () => {
    try { const r = await crm.createBooking({ username: user, email, slot }, via); onDone(r.contact_id); toast('Booked. The lead, meeting and follow-up are in the CRM.'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <form className="bio-form book" aria-label="Pick a time" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!slots && <span className="small">Loading times…</span>}
      {days.map(d => (
        <div key={d} className="slot-day">
          <span className="small">{new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
          <div className="slots">{slots!.filter(s => s.startsWith(d)).map(s => <button type="button" key={s} className={`slot ${slot === s ? 'on' : ''}`} aria-pressed={slot === s} onClick={() => setSlot(s)}>{hm(s)}</button>)}</div>
        </div>
      ))}
      {slot && <>
        <input aria-label="Instagram username" placeholder="Your Instagram @" value={user} onChange={e => setUser(e.target.value)} />
        <input aria-label="Email" type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
        <button type="submit" className="bio-btn primary">Book {clock(slot)}</button>
      </>}
    </form>
  );
}

function Website({ page }: { page: BioPage }) {
  const form = page.blocks.find(b => b.type === 'form') as Extract<BioBlock, { type: 'form' }> | undefined;
  const { fields } = useBoot();
  const [user, setUser] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [res, setRes] = useState<{ contact_id: string; created: boolean; linked: boolean } | null>(null);
  const [chat, setChat] = useState<string | null>(null);
  const [booked, setBooked] = useState<string | null>(null);
  const [tab, setTab] = useState<'form' | 'book'>('form');
  const snippet = `<script src="https://igcrm.example/embed.js" data-page="${page.slug}" data-chat="instagram"></script>`;
  const copy = async () => { try { await navigator.clipboard.writeText(snippet); toast('Snippet copied'); } catch { toast('Copy was blocked. Select the text and copy it.', 'err'); } };
  const submit = async () => {
    if (!form) return;
    try { setRes(await crm.submitBioForm(form.id, { username: user, values: vals }, 'website')); setUser(''); setVals({}); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card title="Use on your website">
      <p className="small">Paste one line on your site. It adds your lead form, a booking picker and an Instagram chat button. Leads are marked Website so you can see which channel works.</p>
      <div className="row gap-sm"><code className="snippet grow" aria-label="Embed snippet">{snippet}</code><Btn size="sm" onClick={() => void copy()}>Copy</Btn></div>
      <div className="site-mock" aria-label="Your website preview">
        <div className="site-bar"><span /><span /><span /><em>{page.slug}.com</em></div>
        <div className="site-body">
          <strong>{page.title}</strong>
          <div className="chips"><button className={`chip ${tab === 'form' ? 'on' : ''}`} onClick={() => setTab('form')}>Get a quote</button><button className={`chip ${tab === 'book' ? 'on' : ''}`} onClick={() => setTab('book')}>Book a tasting</button></div>
          {tab === 'form' && form && (res
            ? <p className="small">Thanks! <span className="muted">({res.linked ? 'joined an existing contact by email or phone' : res.created ? 'new contact' : 'existing contact updated'})</span></p>
            : <form className="site-form" aria-label="Website form" onSubmit={e => { e.preventDefault(); void submit(); }}>
                <input aria-label="Website Instagram username" placeholder="Your Instagram @" value={user} onChange={e => setUser(e.target.value)} />
                {form.fields.map(k => { const f = fields.find(x => x.key === k); if (!f || f.type === 'select') return null; return <input key={k} aria-label={`Website ${f.label}`} placeholder={f.label} type={f.type === 'date' ? 'date' : 'text'} value={vals[k] ?? ''} onChange={e => setVals({ ...vals, [k]: e.target.value })} />; })}
                <Btn kind="primary" size="sm" type="submit">{form.button}</Btn>
              </form>)}
          {tab === 'book' && (booked ? <p className="small">Booked. <button className="link" onClick={() => go(`/contacts/${booked}`)}>Open contact</button></p> : <BookingPicker via="website" onDone={setBooked} />)}
        </div>
        <button className="site-chat" aria-label="Chat with us on Instagram" onClick={() => { const t = crm.websiteChat(); setChat(t); toast('A website visitor opened the chat and wrote to you'); }}>Chat on Instagram</button>
      </div>
      {res && <p className="note small">Website lead saved. <button className="link" onClick={() => go(`/contacts/${res.contact_id}`)}>Open contact</button></p>}
      {chat && <p className="note small">The chat button opened an Instagram DM. <button className="link" onClick={() => go(`/inbox/${chat}`)}>Open it in the inbox</button></p>}
    </Card>
  );
}

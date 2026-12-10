import { useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError, getWorkspaceId, type ListingRow } from '../api';
import { FormeEditor, renderDesignPreview } from '../FormeEditor';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, PageState } from '../ui';
import { w } from '../product';

interface Pair { a: string; b: string; aMax: number; bMax: number; rows: number; aHint: string; bHint: string }
interface TField { key: string; label: string; kind: 'text' | 'long' | 'date' | 'time' | 'choice' | 'stats'; required?: boolean; options?: string[]; hint?: string; max?: number; pair?: Pair }
interface Size { id: string; label: string; width: number; height: number }
interface SocialInfo { id: string; group: string; name: string; about: string; layout: string; fields: TField[]; minPhotos: number; writes: 'facts' | 'model' | 'agent'; sizes: Size[] }
interface PieceInfo { id: string; category: string; name: string; about: string; fields: TField[]; listing: 'required' | 'optional' | 'none'; minPhotos: number; sizes: Size[] }
interface Catalogue { templates: SocialInfo[]; pieces: PieceInfo[] }
interface Saved { id: string; title: string; template: string; size: string; sizeLabel: string; pages: number; updatedAt: string; listingTitle: string | null; cover: Record<string, any> }
/** One thing that can be made, whether it becomes a post or a design to download. */
interface Item { id: string; social: boolean; tab: string; section: string; name: string; about: string; sketch: string; fields: TField[]; sizes: Size[]; listing: 'required' | 'optional' | 'none'; note: string }

const WRITES = { facts: w('Filled from the listing'), model: 'Written by Shebly', agent: 'Uses your words' } as const;
const SOCIAL = 'Social posts', MINE = 'Your designs';
const SECTION: Record<string, string> = { Listing: w('About the listing'), Teach: 'Teach something', Engage: 'Start a conversation' };
const ORDER = ['Checklists', 'Postcards', 'Newsletters', 'Door hangers', 'Store', 'Business branding', 'Flyers and forms', 'Presentations', 'Guides'];
const SKETCH: Record<string, string> = { Checklists: 'list', Postcards: 'wide', Newsletters: 'stats', 'Door hangers': 'tall', 'Business branding': 'card', 'Flyers and forms': 'list', Presentations: 'wide', Guides: 'photo', Facebook: 'wide', number: 'card', quote: 'card' };

/** A small drawing of the layout, so a template can be recognised before it is made. */
function LayoutSketch({ layout }: { layout: string }) {
  return (
    <span className={`tpl-sketch sk-${layout}`} aria-hidden="true">
      {layout === 'collage' ? <><i /><i /><i /><i /></> : layout === 'choice' ? <><b /><i>A</i><i>B</i></> : layout === 'stats' ? <><u /><b /><i /><i /><i /><i /></> : layout === 'list' ? <><u /><b /><s /><s /><s /><s /></> : layout === 'card' ? <em><b /><s /><s /></em> : <><b /><s /></>}
    </span>
  );
}

/** Fetches a file from the API with the session and saves it under the name the server gives it. */
async function download(path: string) {
  const res = await fetch(path, { headers: { 'x-workspace-id': getWorkspaceId() ?? '' }, credentials: 'include' });
  if (!res.ok) { const data = await res.json().catch(() => null); throw new ApiError(res.status, typeof data?.error === 'string' ? data.error : `The download failed (${res.status}).`); }
  const url = URL.createObjectURL(await res.blob()), a = document.createElement('a');
  a.href = url; a.download = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'design';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function SavedCard({ d, reload }: { d: Saved; reload: () => Promise<void> }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const act = useAction();
  const announce = useAnnounce();
  useEffect(() => { let alive = true; renderDesignPreview(d.cover).then((src) => { if (alive) setPreview(src); }, () => {}); return () => { alive = false; }; }, [d.id, d.updatedAt]);
  const get = (as: 'pdf' | 'png') => void act.run(as, async () => { await download(`/api/designs/${d.id}/file?as=${as}`); announce(`${d.title} downloaded.`); });
  const remove = () => { if (window.confirm(`Delete “${d.title}”? This cannot be undone.`)) void act.run('del', async () => { await api(`/api/designs/${d.id}`, { method: 'DELETE' }); announce('Design deleted.'); await reload(); }); };
  return (
    <li className="dz-card">
      <div className="dz-thumb">{preview ? <img src={preview} alt="" /> : <span className="muted small">Drawing…</span>}</div>
      <div className="stack-s">
        <h3 className="dz-title">{d.title}</h3>
        <p className="muted small">{d.sizeLabel}{d.pages > 1 ? ` · ${d.pages} pages` : ''}</p>
        <div className="row dz-actions">
          <button type="button" className="btn" onClick={() => setEditing(true)}>Edit</button>
          <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => get('pdf')}>{act.busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
          {d.pages === 1 && <button type="button" className="btn" disabled={!!act.busy} onClick={() => get('png')}>{act.busy === 'png' ? 'Preparing…' : 'Download PNG'}</button>}
          <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={remove}>Delete</button>
        </div>
        <ErrorNote error={act.error} />
      </div>
      {editing && <FormeEditor designId={d.id} title={d.title} onClose={() => setEditing(false)} onSaved={reload} />}
    </li>
  );
}

/** Templates: pick what to make, give it what it needs, and it is drawn in your style. Posts and stories go to Review; everything else is kept here to edit and download. */
export function Templates() {
  const listings = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const catalogue = useQuery<Catalogue>('/api/templates');
  const saved = useQuery<{ designs: Saved[] }>('/api/designs');
  const settings = useQuery<{ workspace?: { brand?: Record<string, string | undefined> } }>('/api/workspace');
  const navigate = useNavigate();
  const act = useAction();
  const announce = useAnnounce();
  const [tab, setTab] = useState(SOCIAL);
  const [picked, setPicked] = useState<string | null>(null);
  const [listingId, setListingId] = useState('');
  const [sizeId, setSizeId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<{ value: string; label: string }[]>([]);
  const uid = useId();

  const items: Item[] = [
    ...(catalogue.data?.templates ?? []).map((t): Item => ({ id: t.id, social: true, tab: SOCIAL, section: w(SECTION[t.group] ?? t.group), name: t.name, about: t.about, sketch: SKETCH[t.layout] ?? t.layout, fields: t.fields, sizes: t.sizes, listing: 'required', note: w(WRITES[t.writes]) })),
    ...(catalogue.data?.pieces ?? []).map((p): Item => ({ id: p.id, social: false, tab: p.category === 'Facebook' ? SOCIAL : p.category, section: p.category === 'Facebook' ? 'Your Facebook page' : '', name: p.name, about: p.about, sketch: SKETCH[p.category] ?? 'list', fields: p.fields, sizes: p.sizes, listing: p.listing, note: p.listing === 'required' ? w('Filled from the listing') : 'Uses your details' })),
  ];
  const ready = (listings.data ?? []).filter((l) => l.status === 'verified');
  const t = items.find((x) => x.id === picked) ?? null;
  const size = t ? t.sizes.find((s) => s.id === sizeId) ?? t.sizes[0] : null;
  const chosen = !t || t.listing === 'none' ? '' : listingId === 'none' && t.listing === 'optional' ? '' : (listingId && listingId !== 'none' ? listingId : t.listing === 'required' ? ready[0]?.id ?? '' : '');
  const toReview = Boolean(t?.social && size && size.id !== 'facebook');
  const pair = t?.fields.find((f) => f.kind === 'stats')?.pair;
  const filled = rows.filter((r) => r.value.trim() && r.label.trim());
  const missing = !t || t.fields.some((f) => f.required && (f.kind === 'stats' ? filled.length === 0 : !(values[f.key] ?? '').trim())) || (t.listing === 'required' && !chosen);
  const brand = settings.data?.workspace?.brand;
  const noContact = Boolean(brand) && !brand!.phone && !brand!.email;
  const pick = (x: Item) => { setPicked(x.id); setValues({}); setSizeId(''); setRows(Array.from({ length: Math.min(3, x.fields.find((f) => f.kind === 'stats')?.pair?.rows ?? 0) }, () => ({ value: '', label: '' }))); act.setError(null); };
  const make = () => void act.run('make', async () => {
    const inputs: Record<string, unknown> = { ...values };
    const many = t!.fields.find((f) => f.kind === 'stats');
    if (many) inputs[many.key] = filled.map((r) => ({ value: r.value.trim(), label: r.label.trim() }));
    if (toReview) {
      const r = await api<{ runId: string; postId: string }>(`/api/listings/${chosen}/templates/${t!.id}`, { method: 'POST', body: { inputs, size: size!.id } });
      announce(`${t!.name} made. Check it before you schedule it.`);
      navigate(`/runs/${r.runId}/review?post=${r.postId}`);
    } else {
      await api('/api/designs', { method: 'POST', body: { template: t!.id, listingId: chosen || null, size: size!.id, inputs } });
      announce(`${t!.name} made. It is under Your designs.`);
      await saved.reload(); setPicked(null); setTab(MINE);
    }
  });
  const mine = saved.data?.designs ?? [];
  const shown = items.filter((x) => x.tab === tab), sections = [...new Set(shown.map((x) => x.section))];

  return (
    <PageState q={catalogue}>{() => (
      <div className="stack">
        <div className="tpl-tabs" role="group" aria-label="Kinds of template">
          {[SOCIAL, ...ORDER.filter((c) => items.some((i) => i.tab === c))].map((x) => <button key={x} type="button" className="tpl-tab" aria-pressed={tab === x} onClick={() => { setTab(x); setPicked(null); }}>{x}</button>)}
          <button type="button" className="tpl-tab tpl-tab-mine" aria-pressed={tab === MINE} onClick={() => { setTab(MINE); setPicked(null); }}>{MINE}{mine.length > 0 && <span className="tab-count">{mine.length}</span>}</button>
        </div>
        {tab === MINE ? (
          mine.length === 0 ? <Empty title="Nothing made yet"><p className="muted">Designs you make to download, such as a postcard, a flyer or a Facebook image, are kept here. Posts and stories go to Review instead.</p></Empty>
            : <ul className="dz-list">{mine.map((d) => <SavedCard key={d.id} d={d} reload={saved.reload} />)}</ul>
        ) : (
          <div className="split split-media">
            <div className="stack">
              {tab !== SOCIAL && noContact && <p className="note note-amber"><span>Your phone and email are not set, so they will be missing from these pieces. <Link to="/settings">Add them in Settings</Link>.</span></p>}
              {sections.map((sec) => (
                <section key={sec || tab} className="stack-s" aria-label={sec || tab}>
                  {sec && <h2 className="tpl-group">{sec}</h2>}
                  <div className="tpl-grid">
                    {shown.filter((x) => x.section === sec).map((x) => (
                      <button key={x.id} type="button" className={`tpl-pick${picked === x.id ? ' is-on' : ''}`} aria-pressed={picked === x.id} onClick={() => pick(x)}>
                        <LayoutSketch layout={x.sketch} />
                        <span className="tpl-name">{x.name}</span>
                        <span className="tpl-about">{x.about}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <section className="card stack tpl-form" aria-labelledby={`${uid}-t`}>
              {!t ? <><h2 id={`${uid}-t`}>Pick a template</h2><p className="muted">{tab === SOCIAL ? w('Each one is drawn in your style with your listing\'s photos and facts, as an Instagram post, a story or a Facebook image. You can change every word on the canvas before it goes out.') : 'Each one is drawn in your style with your name and contact details. You can edit it on the canvas, then download it as a PDF to print or send.'}</p></> : <>
                <div className="row tpl-head"><h2 id={`${uid}-t`}>{t.name}</h2><Chip tone="neutral" label={t.note} /></div>
                <p className="muted">{t.about}</p>
                {t.sizes.length > 1 && <div className="field"><label htmlFor={`${uid}-s`}>Size</label><select id={`${uid}-s`} value={size!.id} onChange={(e) => setSizeId(e.target.value)}>{t.sizes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
                  {t.social && <p className="hint">{toReview ? 'Goes to Review, where you check the caption and pick a time.' : 'Facebook images are kept under Your designs to download. This app publishes to Instagram only.'}</p>}</div>}
                {t.listing !== 'none' && (ready.length === 0 && t.listing === 'required'
                  ? <p className="note"><span>{w('This one is filled in from a listing whose facts you have confirmed.')} <Link to="/listings">{w('Open listings')}</Link>.</span></p>
                  : <div className="field"><label htmlFor={`${uid}-l`}>{w('Listing')}{t.listing === 'optional' ? ' (optional)' : ''}</label><select id={`${uid}-l`} value={chosen || (t.listing === 'optional' ? 'none' : '')} onChange={(e) => setListingId(e.target.value)}>{t.listing === 'optional' && <option value="none">{w('No listing')}</option>}{ready.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select></div>)}
                {t.fields.map((f) => f.kind === 'stats' && pair ? (
                  <fieldset key={f.key} className="field tpl-nums"><legend>{f.label}</legend>
                    {rows.map((r, i) => (
                      <div key={i} className={`tpl-stat${pair.aMax > 14 ? ' tpl-stat-wide' : ''}`}>
                        <input aria-label={`${pair.a} ${i + 1}`} placeholder={pair.aHint} maxLength={pair.aMax} value={r.value} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
                        <input aria-label={`${pair.b} ${i + 1}`} placeholder={pair.bHint} maxLength={pair.bMax} value={r.label} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
                      </div>
                    ))}
                    <div className="row">{rows.length < pair.rows && <button type="button" className="btn btn-quiet" onClick={() => setRows([...rows, { value: '', label: '' }])}>Add another</button>}</div>
                    {f.hint && <p className="hint">{f.hint}</p>}
                  </fieldset>
                ) : (
                  <div key={f.key} className="field"><label htmlFor={`${uid}-${f.key}`}>{f.label}</label>
                    {f.kind === 'choice' ? <select id={`${uid}-${f.key}`} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}><option value="">{f.required ? 'Choose' : 'This month'}</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                      : f.kind === 'long' ? <textarea id={`${uid}-${f.key}`} rows={3} maxLength={f.max} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                      : <input id={`${uid}-${f.key}`} type={f.kind === 'date' ? 'date' : f.kind === 'time' ? 'time' : 'text'} maxLength={f.max} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
                    {f.hint && <p className="hint">{f.hint}</p>}</div>
                ))}
                {t.note === w(WRITES.model) && <p className="note"><span>Shebly writes this one without numbers or promises. Read it before you schedule it; you know your market.</span></p>}
                <ErrorNote error={act.error} />
                <div className="row"><button type="button" className="btn btn-primary btn-large" disabled={missing || !!act.busy} onClick={make}>{act.busy ? 'Making it…' : toReview ? 'Make this post' : 'Make this design'}</button></div>
              </>}
            </section>
          </div>
        )}
      </div>
    )}</PageState>
  );
}

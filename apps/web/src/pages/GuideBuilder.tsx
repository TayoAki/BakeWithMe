import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, getWorkspaceId } from '../api';
import { renderDesignPreview } from '../FormeEditor';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Field, Icon, PageState, Tabs } from '../ui';

interface GPage { id: string; title: string; body: string; layout: 'cover' | 'image_top' | 'image_bottom' | 'text'; imageAssetId?: string | null; docId?: string | null; docLabel: string }
interface Branding { kicker: string; accent: string; paper: string; ink: string; headingFont: string; bodyFont: string }
interface Guide { pages: GPage[]; branding: Branding; gate: 'open' | 'gated'; freePages: number }
interface Data {
  id: string; slug: string; kind: string; title: string; published: boolean; views: number; content: { optIn: boolean; guide: Guide; [k: string]: unknown };
  docs: { id: string; name: string; size: number }[]; live: { publishedAt: string; pages: number; designed: boolean; stale: boolean } | null; handle: string | null;
}
const FONTS = ['Cormorant Garamond', 'DM Serif Text', 'Georgia', 'DM Sans', 'Bricolage Grotesque'];
const LAYOUT: Record<GPage['layout'], string> = { cover: 'Cover', image_top: 'Image above the text', image_bottom: 'Text above the image', text: 'Text only' };
const pid = () => `p${Math.random().toString(36).slice(2, 10)}`;
const img = (assetId: string) => `/api/assets/${assetId}/image?ws=${getWorkspaceId()}`;

/** The selected page as Forme draws it. Redrawn a moment after typing stops. */
function PagePreview({ id, title, guide, index, onIndex }: { id: string; title: string; guide: Guide; index: number; onIndex: (n: number) => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify([title, guide.pages[index], guide.branding, index, guide.pages.length]);
  useEffect(() => {
    let alive = true;
    setBusy(true); setFailed(false);
    const t = setTimeout(() => {
      api<{ design: Record<string, any> }>(`/api/guides/${id}/design`, { body: { title, guide, index } })
        .then((r) => renderDesignPreview(r.design))
        .then((url) => { if (alive) { setSrc(url); setBusy(false); } }, () => { if (alive) { setFailed(true); setBusy(false); } });
    }, 450);
    return () => { alive = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className={`gd-sheet ${busy ? 'is-busy' : ''}`}>
        {src ? <img src={src} alt={`Page ${index + 1}: ${guide.pages[index]?.title ?? ''}`} /> : failed ? <p className="muted">The preview could not be drawn. Your changes are still saved.</p> : <span className="sk gd-sk" role="status" aria-label="Drawing the page" />}
      </div>
      <div className="gd-pager"><button type="button" className="icon-btn" disabled={index === 0} aria-label="Previous page" onClick={() => onIndex(index - 1)}><Icon name="left" size={18} /></button><span>Page {index + 1} of {guide.pages.length}</span><button type="button" className="icon-btn" disabled={index >= guide.pages.length - 1} aria-label="Next page" onClick={() => onIndex(index + 1)}><Icon name="right" size={18} /></button></div>
    </>
  );
}

export function GuideBuilderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useQuery<Data>(`/api/pages/${id}`);
  const origin = useQuery<{ origin: string }>('/api/pages').data?.origin ?? '';
  const [p, setP] = useState<Data | null>(null);
  const [tab, setTab] = useState<'pages' | 'branding' | 'capture'>('pages');
  const [index, setIndex] = useState(0);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<unknown>(null);
  const dirty = useRef(false);
  const act = useAction();
  const announce = useAnnounce();
  const imgRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const ids = { name: useId(), layout: useId(), gate: useId(), free: useId(), optin: useId(), hf: useId(), bf: useId() };
  useEffect(() => { if (q.data && (!p || p.id !== q.data.id)) { setP(q.data); dirty.current = false; } }, [q.data, p]);
  useEffect(() => {
    if (!p || !dirty.current) return;
    setState('saving');
    const t = setTimeout(async () => {
      try { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { title: p.title, content: p.content } }); dirty.current = false; setState('saved'); setError(null); setP((cur) => (cur && cur.live ? { ...cur, live: { ...cur.live, stale: true } } : cur)); }
      catch (e) { setState('error'); setError(e); }
    }, 700);
    return () => clearTimeout(t);
  }, [p?.content, p?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <div className="page page-xl"><PageState q={q}>{() => null}</PageState></div>;
  if (p.kind !== 'guide') return <div className="page"><p className="muted">This page is not a guide. <Link to="/leads">Back to lead capture</Link></p></div>;
  const g = p.content.guide;
  const n = Math.min(index, g.pages.length - 1);
  const page = g.pages[n];
  const edit = (next: Partial<Guide>, more: Partial<Data['content']> = {}) => { dirty.current = true; setP({ ...p, content: { ...p.content, ...more, guide: { ...g, ...next } } }); };
  const setPage = (patch: Partial<GPage>) => edit({ pages: g.pages.map((x, k) => (k === n ? { ...x, ...patch } : x)) });
  const move = (from: number, to: number) => { const a = [...g.pages]; const [x] = a.splice(from, 1); a.splice(to, 0, x); edit({ pages: a }); setIndex(to); };
  const add = () => { edit({ pages: [...g.pages, { id: pid(), title: 'New page', body: '', layout: 'text', docLabel: '' }] }); setIndex(g.pages.length); };
  const dup = () => { const a = [...g.pages]; a.splice(n + 1, 0, { ...page, id: pid(), title: `${page.title} (copy)`.slice(0, 80) }); edit({ pages: a }); setIndex(n + 1); };
  const del = () => { if (g.pages.length > 1 && window.confirm(`Delete page ${n + 1}, "${page.title}"?`)) { edit({ pages: g.pages.filter((_, k) => k !== n) }); setIndex(Math.max(0, n - 1)); } };
  const flush = async () => { if (dirty.current) { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { title: p.title, content: p.content } }); dirty.current = false; setState('saved'); } };
  const upload = (kind: 'image' | 'document', files: FileList | null, ref: React.RefObject<HTMLInputElement>) => {
    const f = files?.[0]; if (!f) return;
    const fd = new FormData(); fd.append('file', f, f.name);
    void act.run(kind, async () => {
      if (kind === 'image') { const r = await api<{ assetId: string }>(`/api/guides/${p.id}/image`, { method: 'POST', form: fd }); setPage({ imageAssetId: r.assetId, ...(page.layout === 'text' ? { layout: 'image_top' as const } : {}) }); }
      else { const r = await api<{ id: string; name: string }>(`/api/guides/${p.id}/document`, { method: 'POST', form: fd }); dirty.current = true; setP((cur) => cur && ({ ...cur, docs: [...cur.docs, { id: r.id, name: r.name, size: f.size }], content: { ...cur.content, guide: { ...cur.content.guide, pages: cur.content.guide.pages.map((x, k) => (k === n ? { ...x, docId: r.id, docLabel: x.docLabel || f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ') } : x)) } } })); }
    });
    if (ref.current) ref.current.value = '';
  };
  // Lists are written as plain lines: the page is drawn from text, so a bullet is a real character.
  const prefix = (mark: (k: number) => string) => {
    const el = bodyRef.current; if (!el) return;
    const start = page.body.lastIndexOf('\n', el.selectionStart - 1) + 1, end = el.selectionEnd;
    const lines = page.body.slice(start, Math.max(end, start)).split('\n');
    const out = lines.map((l, k) => (l.trim() ? `${mark(k)}${l.replace(/^(•|\d+\.)\s+/, '')}` : l)).join('\n');
    setPage({ body: (page.body.slice(0, start) + out + page.body.slice(Math.max(end, start))).slice(0, 700) });
  };
  const url = `${origin}/p/${p.slug}`;
  const publish = () => void act.run('pub', async () => {
    await flush();
    const r = await api<{ designed: boolean; page: Data }>(`/api/guides/${p.id}/publish`, { body: {} });
    setP(r.page); dirty.current = false;
    announce(r.designed ? 'Your guide is live.' : 'Your guide is live in a simple layout: the page designer is not available on this server.');
  });
  const unpublish = () => void act.run('unpub', async () => { await api(`/api/pages/${p.id}`, { method: 'PATCH', body: { published: false } }); setP({ ...p, published: false }); announce('Your guide is no longer public.'); });
  const exportPdf = () => void act.run('pdf', async () => { await flush(); window.open(`/api/pages/${p.id}/preview?ws=${getWorkspaceId()}#print`, '_blank', 'noopener'); });
  const remove = () => { if (window.confirm(`Delete the guide "${p.title}"? Its link stops working. Leads it collected are kept.`)) void act.run('del', async () => { await api(`/api/pages/${p.id}`, { method: 'DELETE' }); navigate('/leads?tab=guides'); }); };
  const doc = p.docs.find((d) => d.id === page.docId);
  const needsUpdate = p.published && p.live?.stale;

  return (
    <div className="page page-xl">
      <input ref={imgRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" accept="image/jpeg,image/png,image/webp" onChange={(e) => upload('image', e.target.files, imgRef)} />
      <input ref={docRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" accept=".pdf,.docx,.txt,.jpg,.jpeg,.png" onChange={(e) => upload('document', e.target.files, docRef)} />
      <header className="page-header">
        <p className="crumbs"><Link to="/leads">Lead capture</Link> / <Link to="/leads?tab=guides">Guides</Link></p>
        <div className="page-header-row qz-header">
          <h1>Guide builder</h1>
          <span className="qz-name"><label htmlFor={ids.name} className="sr-only">Guide name</label><input id={ids.name} type="text" maxLength={120} value={p.title} onChange={(e) => { dirty.current = true; setP({ ...p, title: e.target.value }); }} /><Icon name="drafts" size={18} /></span>
          <span className={`pill pill-l ${p.published ? 'pill-green' : ''}`}>{p.published ? 'Live' : 'Draft'}</span>
          <span className="push" />
          <span className={`pill pill-l ${state === 'saved' ? 'pill-green' : ''}`} role="status">{state === 'saving' ? 'Saving…' : state === 'error' ? 'Not saved' : <><Icon name="check" size={16} />Saved</>}</span>
          <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={exportPdf}><Icon name="download" size={18} />Export PDF</button>
          <button type="button" className={`btn btn-large ${!p.published || needsUpdate ? 'btn-primary' : ''}`} disabled={!!act.busy} onClick={!p.published || needsUpdate ? publish : unpublish}>{act.busy === 'pub' ? 'Drawing the pages…' : !p.published ? 'Publish guide' : needsUpdate ? 'Update live guide' : 'Unpublish'}</button>
        </div>
        <p className="handle"><Icon name="instagram" size={20} />{p.handle ? `@${p.handle}` : 'No Instagram connected'} <span aria-hidden="true">·</span> {p.published ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a> : 'Gets its own link for your bio once published'}</p>
      </header>
      {state === 'error' && <ErrorNote error={error} />}
      <ErrorNote error={act.error} />
      {needsUpdate && <p className="note note-amber"><span>You have changes that are not live yet. Visitors still see the guide as it was last published.</span></p>}
      {p.published && !needsUpdate && (
        <section className="card qz-share" aria-label="Share this guide">
          <div><strong>This guide has its own link</strong><p className="muted small">Add it to your Instagram bio, a story, or have it sent by DM when someone messages GUIDE.{p.live && !p.live.designed ? ' The designed pages could not be drawn on this server, so visitors see a simple layout.' : ''}</p></div>
          <div className="row wrap"><button type="button" className="btn btn-small" onClick={() => void navigator.clipboard?.writeText(url).then(() => announce('Guide link copied.'))}><Icon name="link" size={16} />Copy link</button><Link className="btn btn-small" to="/automations"><Icon name="bolt" size={16} />Send it when someone messages GUIDE</Link></div>
        </section>
      )}
      <Tabs label="Guide sections" value={tab} onChange={setTab} tabs={[{ id: 'pages', label: 'Pages' }, { id: 'branding', label: 'Branding' }, { id: 'capture', label: 'Lead capture' }]} />
      <div className="qz-grid">
        {tab === 'pages' ? (
          <>
            <section className="card qz-steps" aria-labelledby="gp-title">
              <header className="card-title-row"><h2 id="gp-title">Guide pages</h2><span className="muted small">{g.pages.length} {g.pages.length === 1 ? 'page' : 'pages'}</span></header>
              <ul>
                {g.pages.map((x, k) => (
                  <li key={x.id} className="qz-step-row">
                    <button type="button" className={`qz-step ${k === n ? 'is-on' : ''}`} onClick={() => setIndex(k)}>
                      <span className="qz-grip" aria-hidden="true" />
                      <span className="gd-thumb" aria-hidden="true">{x.imageAssetId ? <img src={img(x.imageAssetId)} alt="" /> : <Icon name="doc" size={18} />}</span>
                      <span className="qz-num">{k + 1}</span><span className="qz-step-name">{x.title || 'Untitled page'}</span>
                    </button>
                    <span className="qz-moves"><button type="button" className="icon-btn" disabled={k === 0} aria-label={`Move page ${k + 1} up`} onClick={() => move(k, k - 1)}><Icon name="up" size={16} /></button><button type="button" className="icon-btn" disabled={k === g.pages.length - 1} aria-label={`Move page ${k + 1} down`} onClick={() => move(k, k + 1)}><Icon name="down" size={16} /></button></span>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn-block" disabled={g.pages.length >= 20} onClick={add}><Icon name="plus" size={18} />Add page</button>
              <p className="gd-side"><button type="button" className="link-btn icon-link" disabled={g.pages.length >= 20} onClick={dup}><Icon name="doc" size={18} />Duplicate page</button></p>
            </section>
            <section className="card stack qz-edit" aria-label={`Edit page ${n + 1}`}>
              <div className="card-title-row"><h2>{page.title || 'Untitled page'}</h2><span className="pill pill-l">Page {n + 1}</span></div>
              <Field label="Page title">{(i) => <input id={i} type="text" maxLength={80} value={page.title} onChange={(e) => setPage({ title: e.target.value })} />}</Field>
              <div className="field">
                <label htmlFor={`body-${page.id}`}>Body text</label>
                <div className="gd-editor">
                  <div className="gd-tools" role="toolbar" aria-label="Lists"><button type="button" className="icon-btn" aria-label="Bulleted list" title="Bulleted list" onClick={() => prefix(() => '• ')}><Icon name="history" size={20} /></button><button type="button" className="icon-btn" aria-label="Numbered list" title="Numbered list" onClick={() => prefix((k) => `${k + 1}. `)}><span className="gd-num">1.</span></button></div>
                  <textarea id={`body-${page.id}`} ref={bodyRef} rows={7} maxLength={700} value={page.body} onChange={(e) => setPage({ body: e.target.value })} />
                </div>
                <p className={`hint ${page.body.length > 620 ? 'due-hot' : ''}`}>{page.body.length} / 700 · a page holds about this much at a readable size</p>
              </div>
              <div className="field"><label htmlFor={ids.layout}>Layout</label><select id={ids.layout} value={page.layout} onChange={(e) => setPage({ layout: e.target.value as GPage['layout'] })}>{Object.entries(LAYOUT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              <div><p className="form-label">Page image</p>
                <div className="gd-file">{page.imageAssetId ? <img src={img(page.imageAssetId)} alt="" /> : <span className="gd-file-ph" aria-hidden="true"><Icon name="review" size={24} /></span>}
                  <div className="row wrap"><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => imgRef.current?.click()}>{act.busy === 'image' ? 'Uploading…' : page.imageAssetId ? 'Replace image' : 'Upload an image'}</button>{page.imageAssetId && <button type="button" className="btn btn-quiet btn-small" onClick={() => setPage({ imageAssetId: null })}>Remove</button>}</div></div>
                <p className="hint">Use photos you have the right to publish.</p></div>
              <div><p className="form-label">Attached document</p>
                <div className="gd-file"><span className="gd-file-ph" aria-hidden="true"><Icon name="doc" size={24} /></span>
                  <div className="gd-doc">{doc ? <strong>{doc.name}</strong> : <span className="muted">Nothing attached</span>}
                    <div className="row wrap"><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => docRef.current?.click()}>{act.busy === 'document' ? 'Uploading…' : doc ? 'Replace file' : 'Attach a file'}</button>{doc && <button type="button" className="btn btn-quiet btn-small" onClick={() => setPage({ docId: null, docLabel: '' })}>Remove</button>}</div></div></div>
                {doc && <Field label="Name shown to visitors">{(i) => <input id={i} type="text" maxLength={60} value={page.docLabel} onChange={(e) => setPage({ docLabel: e.target.value })} />}</Field>}</div>
              <div className="row"><button type="button" className="btn btn-quiet btn-small" disabled={g.pages.length <= 1} onClick={del}>Delete this page</button></div>
            </section>
          </>
        ) : tab === 'branding' ? (
          <section className="card stack gd-wide" aria-labelledby="br-title">
            <h2 id="br-title">Branding</h2>
            <p className="muted">These apply to every page of this guide.</p>
            <Field label="Small heading at the top of each page" hint="Leave empty to use the guide's name.">{(i, h) => <input id={i} aria-describedby={h} type="text" maxLength={60} value={g.branding.kicker} placeholder={p.title} onChange={(e) => edit({ branding: { ...g.branding, kicker: e.target.value } })} />}</Field>
            <div className="lead-grid">
              <div className="field"><label htmlFor={ids.hf}>Heading font</label><select id={ids.hf} value={g.branding.headingFont} onChange={(e) => edit({ branding: { ...g.branding, headingFont: e.target.value } })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></div>
              <div className="field"><label htmlFor={ids.bf}>Text font</label><select id={ids.bf} value={g.branding.bodyFont} onChange={(e) => edit({ branding: { ...g.branding, bodyFont: e.target.value } })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></div>
              {(['accent', 'paper', 'ink'] as const).map((k) => <Field key={k} label={k === 'accent' ? 'Accent colour' : k === 'paper' ? 'Page colour' : 'Text colour'}>{(i) => <input id={i} type="color" value={g.branding[k]} onChange={(e) => edit({ branding: { ...g.branding, [k]: e.target.value } })} />}</Field>)}
            </div>
          </section>
        ) : (
          <section className="card stack gd-wide" aria-labelledby="lc-title">
            <h2 id="lc-title">Lead capture</h2>
            <div className="form-rows">
              <label htmlFor={ids.gate}>Who can read it</label>
              <select id={ids.gate} value={g.gate} onChange={(e) => edit({ gate: e.target.value as 'open' | 'gated' })}><option value="gated">The first pages are free, the rest after leaving details</option><option value="open">Everyone, no form</option></select>
              {g.gate === 'gated' && <><label htmlFor={ids.free}>Free pages</label><select id={ids.free} value={g.freePages} onChange={(e) => edit({ freePages: Number(e.target.value) })}>{Array.from({ length: Math.max(1, Math.min(10, g.pages.length - 1)) }, (_, k) => <option key={k + 1} value={k + 1}>{k + 1}</option>)}</select></>}
              <label htmlFor={ids.optin}>Marketing opt-in</label>
              <select id={ids.optin} value={p.content.optIn ? 'optional' : 'off'} onChange={(e) => edit({}, { optIn: e.target.value === 'optional' })}><option value="off">Not shown</option><option value="optional">Optional</option></select>
            </div>
            <p className="muted small">{g.gate === 'gated' ? 'The form asks for a first name and an Instagram handle or email, with a box agreeing to be contacted. Attached files on later pages unlock with it.' : 'Nobody is asked for their details, so this guide collects no leads.'} New leads land in Lead capture → Leads.</p>
          </section>
        )}
        <section className="card qz-preview" aria-labelledby="pp-title">
          <h2 id="pp-title">Page preview</h2>
          <PagePreview id={p.id} title={p.title} guide={g} index={n} onIndex={setIndex} />
        </section>
      </div>
      <div className="row"><button type="button" className="btn btn-danger-quiet btn-small" disabled={!!act.busy} onClick={remove}>Delete this guide</button></div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { renderDesignPreview } from '../FormeEditor';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, ErrorNote, Field, Icon } from '../ui';

interface Params {
  headlineFont: string; bodyFont: string; headlineSize: number; headlineWeight: number; uppercaseHeadline: boolean;
  textColor: string; accent: string; tagTextColor: string; tagStyle: string; position: string; align: string;
  fade: string; fadeColor: string; fadeOpacity: number; showFooter: boolean; frame: number;
}
interface Preset { id: string; name: string; description: string; builtin: boolean; params: Params; referenceUrl?: string | null }
const FONTS = ['Cormorant Garamond', 'DM Serif Text', 'Georgia', 'DM Sans', 'Bricolage Grotesque'];

/** A small rendered sample of a style, drawn by the design editor's own code. */
function Sample({ params, name }: { params: Params; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify(params);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    const t = setTimeout(() => {
      api<{ design: Record<string, any> }>('/api/presets/sample', { body: { params, name } })
        .then((r) => renderDesignPreview(r.design))
        .then((url) => { if (alive) setSrc(url); }, () => { if (alive) setFailed(true); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (failed) return <div className="style-sample style-sample-empty muted small">Preview unavailable</div>;
  return src ? <img className="style-sample" src={src} alt={`Sample post in the ${name} style`} /> : <span className="style-sample sk" role="status" aria-label="Drawing the sample" />;
}

function Editor({ preset, onDone }: { preset: Preset; onDone: () => Promise<void> }) {
  const [name, setName] = useState(preset.builtin ? `${preset.name} (mine)` : preset.name);
  const [p, setP] = useState<Params>(preset.params);
  const act = useAction();
  const announce = useAnnounce();
  const set = <K extends keyof Params>(k: K, v: Params[K]) => setP((cur) => ({ ...cur, [k]: v }));
  const select = (label: string, k: keyof Params, options: [string, string][]) => (
    <Field label={label}>{(id) => <select id={id} value={String(p[k])} onChange={(e) => set(k, (typeof p[k] === 'number' ? Number(e.target.value) : e.target.value) as never)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
  );
  const color = (label: string, k: 'textColor' | 'accent' | 'tagTextColor' | 'fadeColor') => (
    <Field label={label}>{(id) => <input id={id} type="color" value={p[k]} onChange={(e) => set(k, e.target.value)} />}</Field>
  );
  const save = () => void act.run('save', async () => {
    if (preset.builtin) await api('/api/presets', { body: { name, params: p } });
    else await api(`/api/presets/${preset.id}`, { method: 'PATCH', body: { name, params: p } });
    announce(`Style ${name} saved.`);
    await onDone();
  });
  return (
    <div className="style-editor">
      <Sample params={p} name={name} />
      <div className="style-fields">
        <Field label="Style name">{(id) => <input id={id} type="text" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="style-grid">
          {select('Headline font', 'headlineFont', FONTS.map((f) => [f, f]))}
          {select('Details font', 'bodyFont', FONTS.map((f) => [f, f]))}
          {select('Headline weight', 'headlineWeight', [['400', 'Regular'], ['700', 'Bold'], ['800', 'Extra bold']])}
          <Field label={`Headline size: ${p.headlineSize}`}>{(id) => <input id={id} type="range" min={48} max={120} value={p.headlineSize} onChange={(e) => set('headlineSize', Number(e.target.value))} />}</Field>
          {select('Text position', 'position', [['bottom', 'Bottom'], ['top', 'Top'], ['center', 'Middle']])}
          {select('Alignment', 'align', [['left', 'Left'], ['center', 'Centred']])}
          {select('Tag', 'tagStyle', [['pill', 'Rounded'], ['square', 'Square'], ['outline', 'Outline'], ['none', 'No tag']])}
          {select('Shade behind text', 'fade', [['bottom', 'From the bottom'], ['top', 'From the top'], ['full', 'Whole photo'], ['none', 'None']])}
          <Field label={`Shade strength: ${Math.round(p.fadeOpacity * 100)}%`}>{(id) => <input id={id} type="range" min={0} max={100} value={Math.round(p.fadeOpacity * 100)} onChange={(e) => set('fadeOpacity', Number(e.target.value) / 100)} />}</Field>
          <Field label={`Frame: ${p.frame ? `${p.frame}px` : 'none'}`}>{(id) => <input id={id} type="range" min={0} max={48} step={4} value={p.frame} onChange={(e) => set('frame', Number(e.target.value))} />}</Field>
          {color('Text colour', 'textColor')}{color('Tag colour', 'accent')}{color('Tag text colour', 'tagTextColor')}{color('Shade colour', 'fadeColor')}
        </div>
        <label className="check"><input type="checkbox" checked={p.uppercaseHeadline} onChange={(e) => set('uppercaseHeadline', e.target.checked)} /> Uppercase headline</label>
        <label className="check"><input type="checkbox" checked={p.showFooter} onChange={(e) => set('showFooter', e.target.checked)} /> Show your name and the details line at the bottom</label>
        <ErrorNote error={act.error} />
        <div className="row wrap">
          <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={save}>{act.busy ? 'Saving…' : preset.builtin ? 'Save as my style' : 'Save style'}</button>
          <button type="button" className="btn btn-quiet" disabled={!!act.busy} onClick={() => void onDone()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export function StyleCard() {
  const q = useQuery<{ presets: Preset[]; activeId: string }>('/api/presets');
  const act = useAction();
  const announce = useAnnounce();
  const fileRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const done = async () => { setEditing(null); await q.reload(); };
  const use = (p: Preset) => void act.run(`use-${p.id}`, async () => { await api('/api/presets/active', { method: 'PUT', body: { presetId: p.id } }); announce(`New posts will use the ${p.name} style.`); await q.reload(); });
  const remove = (p: Preset) => { if (window.confirm(`Delete the style "${p.name}"? Posts already drafted keep their look.`)) void act.run(`del-${p.id}`, async () => { await api(`/api/presets/${p.id}`, { method: 'DELETE' }); await q.reload(); }); };
  const onReference = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('reference', f, f.name);
    void act.run('reference', async () => {
      const p = await api<Preset>('/api/presets/from-reference', { method: 'POST', form: fd });
      announce(`Style ${p.name} was made from your reference.`);
      await q.reload();
      setEditing(p.id);
    });
    if (fileRef.current) fileRef.current.value = '';
  };
  const current = q.data?.presets.find((p) => p.id === editing);

  return (
    <section className="card stack" aria-labelledby="style-title">
      <div className="widget-head">
        <div>
          <h2 id="style-title">Content style</h2>
          <p className="muted">Shebly designs every new post in the style you choose here. You can still change any single post in the design editor. Posts already drafted keep their look.</p>
        </div>
      </div>
      <ErrorNote error={act.error} />
      {current ? <Editor key={current.id} preset={current} onDone={done} /> : (
        <>
          {q.data === undefined ? <span className="sk sk-block" /> : (
            <ul className="style-list">
              {q.data.presets.map((p) => {
                const active = p.id === q.data!.activeId;
                return (
                  <li key={p.id} className={`style-item ${active ? 'is-active' : ''}`}>
                    <Sample params={p.params} name={p.name} />
                    <div className="style-meta">
                      <p className="style-name">{p.name} {active && <Chip tone="green" label="In use" />}</p>
                      <p className="muted small">{p.description}</p>
                      <div className="row wrap">
                        {!active && <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={() => use(p)}>Use this style</button>}
                        <button type="button" className="btn btn-small" onClick={() => setEditing(p.id)}>{p.builtin ? 'Customise' : 'Edit'}</button>
                        {!p.builtin && <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => remove(p)}>Delete</button>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="style-ref">
            <div>
              <h3>Start from a reference</h3>
              <p className="muted small">Upload a post or flyer whose look you like. Shebly reads its type, colours and layout into a new style you can adjust. Only the style is copied, never the words or photos.</p>
            </div>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="style-ref-file" onChange={(e) => onReference(e.target.files)} />
            <button type="button" className="btn" disabled={!!act.busy} onClick={() => fileRef.current?.click()}><Icon name="plus" size={16} />{act.busy === 'reference' ? 'Reading your reference…' : 'Upload a reference'}</button>
          </div>
        </>
      )}
    </section>
  );
}

import React, { useContext, useEffect, useRef, useState } from 'react';
import { ImagePlus, Lasso, Send, Sparkles, X } from 'lucide-react';
import { preparePage, textHeight } from './design.js';
import { applyChatEdits, draftCopyLines, draftFormats, fillReferenceSlots, localDraft, localEdits, matchReferenceCopy,
  maxArtworkNotesLength, maxCopyLength, maxCopyLines, maxDraftPhotoLength, maxDraftPhotos, maxGeneratedReferenceAssets,
  referenceArtworkAspect, referenceArtworkJobs, referenceLayout, referenceSlots, validDraft } from './design-chat.js';
import { prepareGeneratedDraft } from './generated-layout.js';
import { layoutIssues } from './post-draft.js';
import { Preview } from './ui.jsx';
import { AccountContext } from './account.jsx';
import { designImageTypes as imageTypes, generatedPhoto, readDesignImage, readDesignPhoto, resizeDesignImage } from './image-upload.js';

function labelOf(layer) {
  return layer.label ?? (layer.type === 'text' ? layer.text.trim().split('\n')[0] || 'Text' : layer.kind ?? 'Photo');
}

async function readChatImage(file, isReference) {
  if (!isReference) return readDesignPhoto(file, maxDraftPhotoLength);
  const canvas = resizeDesignImage(await readDesignImage(file), 1100, '#ffffff');
  const ctx = canvas.getContext('2d');
  const src = canvas.toDataURL('image/jpeg', 0.8);
  const colors = new Map();
  let dark = 0;
  let gold = 0;
  for (let y = 0.025; y < 1; y += 0.05) {
    for (let x = 0.025; x < 1; x += 0.05) {
      const rgb = ctx.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data;
      const [r, g, b] = rgb;
      if (Math.max(r, g, b) < 84) dark++;
      if (r > 132 && r > g + 12 && g > b + 14 && r - g < 65) gold++;
      const bin = [r, g, b].map((value) => Math.min(255, Math.round(value / 32) * 32));
      const color = '#' + bin.map((value) => value.toString(16).padStart(2, '0')).join('');
      colors.set(color, (colors.get(color) ?? 0) + 1);
    }
  }
  const ranked = [...colors].sort((a, b) => b[1] - a[1]).map(([color]) => color);
  const background = ranked[0];
  const light = parseInt(background.slice(1, 3), 16) * 0.21 + parseInt(background.slice(3, 5), 16) * 0.72 +
    parseInt(background.slice(5), 16) * 0.07 > 130;
  const realEstate = /real.?estate|realtor/i.test(file.name) || (dark >= 118 && gold >= 20);
  return { name: file.name || 'Pasted reference', src, canvas, realEstate,
    palette: [background, light ? '#161416' : '#fff5e9', ranked.find((color) => {
      const channels = color.match(/[a-f\d]{2}/gi).map((channel) => parseInt(channel, 16));
      return color !== background && Math.max(...channels) - Math.min(...channels) > 40;
    }) ?? (light ? '#92543a' : '#c99761')] };
}

const initialDraft = 'Create a black-and-gold real estate flyer';
const copyLimit = maxCopyLines * (maxCopyLength + 1);
const invalidCopy = (lines) => lines.length > maxCopyLines || lines.some((line) => line.length > maxCopyLength);
const copyError = `Use up to ${maxCopyLines} lines of copy, with up to ${maxCopyLength} characters each.`;

function cropReference(source, region, maximum = Infinity) {
  if (!region) return undefined;
  const { left, top, right, bottom } = region;
  const width = (right - left) * source.width;
  const height = (bottom - top) * source.height;
  const crop = document.createElement('canvas');
  const scale = Math.min(1, maximum / Math.max(width, height));
  crop.width = Math.max(1, Math.round(width * scale));
  crop.height = Math.max(1, Math.round(height * scale));
  crop.getContext('2d').drawImage(source, left * source.width, top * source.height, width, height, 0, 0, crop.width, crop.height);
  for (const quality of [0.88, 0.72]) {
    const src = crop.toDataURL('image/jpeg', quality);
    if (src.length <= maxDraftPhotoLength) return src;
  }
}

function ArtworkReview({ frames, choices, pending, editInputs, updateChoice, submit }) {
  const count = frames.filter(({ index }) => choices[index]?.selected).length;
  return <form className="chat-artwork-review" onSubmit={submit}>
    <header className="chat-artwork-header">
      <div><h3>Review artwork</h3>
        {frames.some(({ artwork }) => !artwork.uploaded) && <p className="chat-hint">
          Choose up to {maxGeneratedReferenceAssets} images. Each selected image uses one AI request. Other frames keep a reference crop or placeholder.</p>}</div>
      <button className="outline" type="button" disabled={pending} onClick={editInputs}>Edit inputs</button>
    </header>
    {frames.length ? <div className="chat-artwork-grid">
      {frames.map(({ index, label, artwork, src, original }) => {
        const choice = choices[index];
        const selected = !!choice?.selected;
        const uploaded = artwork.uploaded;
        return <article className="chat-artwork-card" key={index}>
          <div className="chat-artwork-thumbnail">{src ?
            <img src={src} alt={uploaded ? 'Your upload' : original ? 'Reference crop' : 'Stock placeholder'} /> :
            <ImagePlus size={26} aria-hidden="true" />}</div>
          <h4>{label}</h4>
          {!uploaded && <details><summary>Artwork instructions</summary><p>{artwork.prompt}</p></details>}
          {uploaded ? <p className="chat-hint">Use your uploaded photo</p> : <>
            <label className="chat-artwork-select">
              <input type="checkbox" checked={selected} aria-label={`Recreate ${label}`}
                disabled={pending || (!selected && count >= maxGeneratedReferenceAssets)}
                onChange={(event) => updateChoice(index, { selected: event.target.checked })} />
              Recreate with OpenAI
            </label>
            {selected && <label className="chat-artwork-notes">Changes for this image
              <textarea value={choice.notes ?? ''} aria-label={`Changes for ${label}`} rows={2} maxLength={maxArtworkNotesLength}
                disabled={pending} placeholder="e.g. Use warmer lighting" onChange={(event) => updateChoice(index, { notes: event.target.value })} />
            </label>}
          </>}
        </article>;
      })}
    </div> : <p>No artwork frames were detected in this reference.</p>}
    <div className="chat-actions">
      <span className="chat-hint" aria-live="polite">{count} of {maxGeneratedReferenceAssets} selected</span>
      <button className="primary" type="submit" disabled={pending}><Sparkles size={16} /> Create concept</button>
    </div>
  </form>;
}

export function ChatPanel({ page, design, selected = [], circle, toggleCircle, chooseLayer, create, apply,
  referenceWorkflow = false, initialPrompt = '', conversation = [], onReferenceConcept, openReference }) {
  const { account, openAccount } = useContext(AccountContext);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [format, setFormat] = useState('');
  const [copy, setCopy] = useState('');
  const [reference, setReference] = useState(null);
  const [draftPhotos, setDraftPhotos] = useState([]);
  const [referencePlan, setReferencePlan] = useState(null);
  const [artworkChoices, setArtworkChoices] = useState({});
  const [attaching, setAttaching] = useState(false);
  const [mode, setMode] = useState(null);
  const [available, setAvailable] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [usage, setUsage] = useState(null);
  const [answer, setAnswer] = useState(null);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [turns, setTurns] = useState([]);
  const referenceInput = useRef(null);
  const photosInput = useRef(null);
  const copyInput = useRef(null);
  const request = useRef(null);
  const reconstruction = useRef(null);
  const targetIds = selected.map((item) => item.id);
  const edit = !!targetIds.length;
  const blocked = edit && (page?.locked || page?.hidden || selected.every((item) => item.locked));
  const latest = useRef(page);
  latest.current = page;
  useEffect(() => {
    const controller = new AbortController();
    const headers = account ? { 'X-Forme-Account': account.id } : {};
    fetch('/api/design-chat', { headers, signal: controller.signal }).then((response) => response.json()).then((status) => {
      setAvailable(status.available === true);
      setSignInRequired(status.signInRequired === true);
      setUsage(status.usage ?? null);
      setMode(status.available === true ? 'ai' : 'local');
    }).catch(() => { if (!controller.signal.aborted) setMode('local'); });
    return () => { controller.abort(); request.current?.abort(); };
  }, [account]);

  async function attach(file) {
    if (!file || attaching || pending) return;
    setAttaching(true);
    setError('');
    try { setReference(await readChatImage(file, true)); }
    catch (err) { setError(err.message || 'The reference could not be opened.'); }
    finally { setAttaching(false); }
  }

  async function attachPhotos(files) {
    if (!files.length || attaching || pending) return;
    if (files.length + draftPhotos.length > maxDraftPhotos) {
      setError(`Choose up to ${maxDraftPhotos} photos for this draft.`);
      return;
    }
    setAttaching(true);
    setError('');
    try {
      const loaded = [];
      for (const file of files) {
        const photo = await readChatImage(file, false);
        loaded.push({ ...photo, id: crypto.randomUUID(), role: '' });
      }
      setDraftPhotos((previous) => [...previous, ...loaded]);
    } catch (err) { setError(err.message || 'A photo could not be opened.'); }
    finally { setAttaching(false); }
  }

  async function loadCopy(file) {
    if (!file || attaching || pending) return;
    setAttaching(true);
    setError('');
    try {
      if (!/\.txt$/i.test(file.name)) throw new Error('Choose a plain text (.txt) file.');
      if (file.size > copyLimit * 4) throw new Error(copyError);
      const contents = (await file.text()).replace(/\r\n?/g, '\n');
      if (contents.includes('\uFFFD') || contents.includes('\0')) throw new Error('Save the .txt file as UTF-8 and try again.');
      if (contents.length > copyLimit || invalidCopy(draftCopyLines(contents))) throw new Error(copyError);
      setCopy(contents);
    } catch (err) { setError(err.message || 'The text file could not be opened.'); }
    finally { setAttaching(false); }
  }

  function paste(event) {
    if (!referenceWorkflow || referencePlan || event.target.closest('.chat-copy')) return;
    const file = [...event.clipboardData.files].find(({ type }) => type.startsWith('image/'));
    if (file) { event.preventDefault(); attach(file); }
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
    setPending(false);
  }

  async function askAI(input, signal) {
    const response = await fetch('/api/design-chat', { method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'X-Forme-Account': account.id }, body: JSON.stringify(input) });
    const data = await response.json();
    if (signal.aborted) throw signal.reason;
    if (data.usage) setUsage(data.usage);
    if (!response.ok) throw new Error(data.error || 'AI generation failed.');
    return data;
  }

  async function resolveReferenceArtwork(draft, jobs, signal) {
    const elements = [];
    const ungenerated = [];
    const missingArtwork = [];
    const crop = { x: 0, y: 0, zoom: 1 };
    for (const [index, { artwork, ...item }] of draft.elements.entries()) {
      const job = jobs.find((job) => job.index === index);
      const referenceCrop = (job || artwork?.isolated) ? cropReference(reference.canvas, artwork?.region) : undefined;
      if (job) {
        setProgress(`Generating ${item.label}…`);
        try {
          const aspect = referenceArtworkAspect(item.w, item.h);
          const { src } = await askAI({ mode: 'artwork', prompt: job.prompt, changeNotes: job.notes, aspect, referenceCrop }, signal);
          const photo = await generatedPhoto(src, item.label, maxDraftPhotoLength);
          if (signal.aborted) throw signal.reason;
          elements.push({ ...item, src: photo.src, crop });
          continue;
        } catch {
          if (signal.aborted) throw signal.reason;
          ungenerated.push(item.label);
        }
      }
      if (artwork?.custom && !(referenceCrop && artwork.isolated)) missingArtwork.push(item.label);
      elements.push(referenceCrop && artwork.isolated ? { ...item, src: referenceCrop, crop } : item);
    }
    return { draft: { ...draft, elements }, ungenerated, missingArtwork };
  }

  async function reviewReference(instruction, exactCopy, uploads, signal) {
    let cached = reconstruction.current;
    if (!cached || cached.reference !== reference || cached.format !== format) {
      setProgress('Rebuilding the reference layout…');
      const raw = await askAI({ mode: 'reconstruct', prompt: 'Rebuild the visible front artwork exactly as an editable layout.',
        reference: reference.src, format: format || undefined }, signal);
      const layout = referenceLayout(raw, format, [reference.canvas.width, reference.canvas.height]);
      if (!layout) throw new Error('The AI couldn’t rebuild this reference. Try a clear, straight-on image of the design.');
      cached = { reference, format, layout };
      reconstruction.current = cached;
    }
    const { layout } = cached;
    const slots = referenceSlots(layout);
    if (exactCopy.length > slots.filter(({ type }) => type === 'text').length) {
      throw new Error('The rebuilt layout has fewer text boxes than your copy has lines. Combine lines or use a reference with more text boxes.');
    }
    if (uploads.length > slots.filter(({ type }) => type === 'image').length) {
      throw new Error('The rebuilt layout has fewer photo frames than your uploads. Remove an upload or use a reference with more photo frames.');
    }
    let mapping = {};
    if (prompt.trim() || conversation.length || exactCopy.length || uploads.length) {
      setProgress('Fitting your copy and photos into the layout…');
      const pinnedText = matchReferenceCopy(layout, exactCopy);
      const context = { conversation: conversation.slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 1000) })) };
      const mappingInstruction = !prompt.trim() && conversation.length
        ? 'Apply the agreed design changes from the Ideate conversation to the rebuilt reference.' : instruction;
      mapping = await askAI({ mode: 'map', prompt: mappingInstruction, slots, pinnedText, uploads, exactCopy, generatePhotos: true, context }, signal);
    }
    const draft = fillReferenceSlots(layout, mapping, { exactCopy, uploads });
    if (!draft) throw new Error('The AI couldn’t place every line and photo. Name the photo roles or describe which sections should hold the copy, then try again.');
    const frames = draft.elements.flatMap((item, index) => {
      if (item.type !== 'image') return [];
      const { artwork, label } = item;
      const original = cropReference(reference.canvas, artwork.region, 360);
      return [{ index, label, artwork, original, src: original || ((!artwork.custom || artwork.uploaded) ? item.src : undefined) }];
    });
    signal.throwIfAborted();
    setArtworkChoices({});
    setReferencePlan({ draft, frames, instruction, conversation });
  }

  async function runRequest(initialProgress, run) {
    if (request.current) return;
    setError('');
    setPending(true);
    setProgress(initialProgress);
    const controller = new AbortController();
    request.current = controller;
    try {
      await run(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'The request failed. Try again.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function createReferenceConcept(event) {
    event.preventDefault();
    if (pending || !referencePlan) return;
    const { draft, instruction } = referencePlan;
    const jobs = referenceArtworkJobs(draft, artworkChoices);
    runRequest('Preparing your concept…', async (signal) => {
      const { draft: filled, ungenerated, missingArtwork } = await resolveReferenceArtwork(draft, jobs, signal);
      const result = await prepareGeneratedDraft(filled, true, { preserveFrames: true });
      signal.throwIfAborted();
      onReferenceConcept({ ...result, ungenerated, missingArtwork }, { instruction, referenceName: reference.name, artwork: jobs });
    });
  }

  function submit(event) {
    event.preventDefault();
    if (pending || blocked || attaching || !mode || (referenceWorkflow && !reference)) return;
    const exactCopy = edit ? [] : draftCopyLines(copy);
    if (!edit && (copy.length > copyLimit || invalidCopy(exactCopy))) {
      setError(copyError);
      return;
    }
    const instruction = prompt.trim() || (!edit && (reference ? 'Recreate this reference as an editable design.' :
      exactCopy.length || draftPhotos.length ? 'Create an editable design using my supplied content.' : ''));
    if (!instruction) return;
    setAnswer(null);
    const targets = selected.filter((item) => !item.locked);
    const uploads = edit ? [] : draftPhotos.map(({ name, role, src }) => ({ label: role.trim() || name, src }));
    runRequest(edit ? 'Preparing an edit…' : 'Preparing a draft…', async (signal) => {
      if (mode === 'ai' && reference && !edit) {
        await reviewReference(instruction, exactCopy, uploads, signal);
        return;
      }
      let result;
      let source;
      if (mode === 'ai') {
        result = await askAI({ mode: edit ? 'edit' : 'create',
          prompt: instruction, selection: edit ? targets.map(({ src, ...item }) => ({ ...item,
            ...(src?.startsWith('/art/') ? { asset: src.slice(5, -5) } : {}) })) : undefined,
          context: edit ? { width: design.width, height: design.height, background: page.background } : undefined,
          format: !edit && format ? format : undefined, exactCopy: exactCopy.length ? exactCopy : undefined,
          reference: reference?.src, uploads: uploads.length ? uploads : undefined }, signal);
      }
      if (edit) {
        if (latest.current !== page) throw new Error('The page changed while this was running. Send your instruction again.');
        const { page: revised, changes } = applyChatEdits(page, targets.map(({ id }) => id),
          mode === 'ai' ? result.operations : localEdits(instruction, targets));
        if (!changes.length) throw new Error(mode === 'ai' ? 'No supported change was returned for those layers.' :
          'No local edit matched. Try “wider crop”, “brushed gold”, or “use Pinyon Script” on the matching layer.');
        await preparePage(revised);
        if (latest.current !== page) throw new Error('The page changed while this was running. Send your instruction again.');
        source = { revision: revised, base: page, layers: targets.filter(({ id }) => changes.includes(id)),
          issues: layoutIssues(revised, design).filter(({ id }) => changes.includes(id)) };
      } else {
        const options = { format, exactCopy, uploads };
        const draft = mode === 'ai' ? validDraft(result, reference, options) : localDraft(instruction, reference, options);
        if (!draft) throw new Error(exactCopy.length || uploads.length ? 'The AI didn’t return a usable draft with all your supplied copy and photos. Try again or choose Local drafting.' :
          'The AI didn’t return a usable editable draft. Try again with a shorter prompt.');
        source = await prepareGeneratedDraft(draft, mode === 'ai');
      }
      signal.throwIfAborted();
      if (referenceWorkflow) {
        onReferenceConcept(source, { instruction, referenceName: reference.name, artwork: [] });
      } else {
        setAnswer({ ...source, instruction });
        setPrompt('');
      }
    });
  }

  const stale = answer?.base && (answer.base !== page || answer.layers.some(({ id }) => !targetIds.includes(id)));
  return <div className="design-chat" onPaste={paste}>
    <div className="chat-mode">
      <label>Mode <select aria-label="Design chat mode" value={mode ?? ''} disabled={pending || !available || !!referencePlan}
        onChange={(event) => setMode(event.target.value)}>
        {!mode && <option value="">Connecting…</option>}
        {available && <option value="ai">AI design</option>}<option value="local">Local drafting</option>
      </select></label>
      {toggleCircle && <button className="outline" type="button" aria-pressed={circle} onClick={toggleCircle}><Lasso size={16} />
        {circle ? 'Stop circling' : 'Circle layers'}</button>}
    </div>
    {mode === 'local' && <p className="chat-hint">Local drafting uses layouts, reference colors, and built-in edits.</p>}
    {signInRequired && !account && openAccount && <button className="outline" type="button" onClick={openAccount}>Sign in to use AI design</button>}
    {signInRequired && account && <p className="chat-hint">Reload Forme to reconnect your account for AI design.</p>}
    {mode === 'ai' && <>
      <p className="chat-hint">Instructions, copy, and attached images are sent to the configured AI provider.</p>
      {usage && <p className="chat-hint">{usage.used} of {usage.limit} daily AI requests used. Resets at midnight UTC.</p>}
    </>}
    {toggleCircle && circle && <p role="status" className="chat-hint">Draw a loop on the canvas, then review the selected layers here.</p>}
    {!!selected.length && <fieldset className="chat-targets">
      <legend>Selected layers</legend>
      {selected.map((item) => <button key={item.id} type="button" className="outline" disabled={pending} title={item.locked ? 'Locked' : 'Remove from targets'}
        aria-label={`Remove ${labelOf(item)} from targets`} onClick={() => chooseLayer(item.id)}>
        <span>{labelOf(item)}{item.locked ? ' (locked)' : ''}</span><X size={13} /></button>)}
    </fieldset>}
    {!referenceWorkflow && !edit && openReference && <button className="outline chat-example" onClick={openReference}>
      Plan from a reference in Ideate</button>}
    {!referenceWorkflow && !turns.length && !answer && !edit && <button className="outline chat-example" onClick={() => setPrompt(initialDraft)}>{initialDraft}</button>}
    {!!turns.length && <ol className="chat-turns" aria-label="Accepted chat requests">
      {turns.map((turn, index) => <li key={index}><strong>{turn.edit ? 'Edit applied' : 'Design opened'}</strong><span>{turn.instruction}</span></li>)}
    </ol>}
    {pending && <div className="chat-progress" role="status">{progress}
      <button className="outline" onClick={cancel}>Cancel</button></div>}
    {error && <p className="chat-error" role="alert">{error}</p>}
    {referencePlan && referencePlan.conversation !== conversation && <p className="chat-hint">
      The conversation has new messages. Use Edit inputs and review again to include them in the plan.</p>}
    {answer && <section className="chat-result" aria-label="Proposed design">
      <p className="chat-brief">{answer.instruction}</p>
      <div className="chat-preview"><Preview design={answer.preview ?? design} page={answer.revision ?? answer.preview.pages[0]} /></div>
      {answer.layers && <p>Changes to {answer.layers.map(labelOf).join(', ')}.</p>}
      {!!answer.issues?.length && <p className="chat-warning">{answer.issues.length} {answer.issues.length === 1 ? 'layer needs' : 'layers need'} a text layout review.</p>}
      {!!answer.contrast?.length && <p className="chat-warning">Low contrast detected on {answer.contrast.length} text {answer.contrast.length === 1 ? 'layer' : 'layers'}.</p>}
      {!!answer.ungenerated?.length && <p className="chat-warning">Couldn’t generate {answer.ungenerated.join(', ')}. Those frames use reference crops or placeholders.</p>}
      {!!answer.missingArtwork?.length && <p className="chat-warning">Add or replace artwork in these empty frames: {answer.missingArtwork.join(', ')}.</p>}
      {stale && <p role="status">The page or selection changed. Run the instruction again.</p>}
      <div className="chat-result-actions">
        <button className="outline" onClick={() => { setPrompt(answer.instruction); setAnswer(null); }}>Discard</button>
        <button className="primary" disabled={!!stale} onClick={() => {
          const isEdit = !!answer.revision;
          if (isEdit) apply(answer.revision);
          else create(answer.preview);
          setTurns((previous) => [...previous.slice(-7), { instruction: answer.instruction, edit: isEdit }]);
          setAnswer(null);
        }}>{answer.revision ? 'Apply edit' : 'Open editable design'}</button>
      </div>
    </section>}
    {referencePlan ? <ArtworkReview frames={referencePlan.frames} choices={artworkChoices} pending={pending}
      editInputs={() => { setReferencePlan(null); setError(''); }}
      updateChoice={(index, patch) => setArtworkChoices((previous) => ({ ...previous, [index]: { ...previous[index], ...patch } }))}
      submit={createReferenceConcept} /> : <form className="chat-composer" onSubmit={submit}>
      {!edit && <label className="chat-format">Format <select value={format} onChange={(event) => setFormat(event.target.value)} disabled={pending}>
        <option value="">Auto</option>
        {Object.keys(draftFormats).map((name) => <option key={name}>{name}</option>)}
      </select></label>}
      {referenceWorkflow && <div className="chat-input-group">
        <input ref={referenceInput} hidden type="file" accept={imageTypes} onChange={(event) => {
          const file = event.currentTarget.files[0];
          event.currentTarget.value = '';
          attach(file);
        }} />
        <button type="button" className="outline chat-attach" disabled={attaching || pending} onClick={() => referenceInput.current?.click()}>
          <ImagePlus size={16} /> {reference ? 'Change reference' : 'Upload reference'}</button>
        {reference && <div className="chat-reference"><img alt="" src={reference.src} /><span title={reference.name}>{reference.name}</span>
          <button type="button" className="icon-button" disabled={pending || attaching} aria-label="Remove reference" onClick={() => setReference(null)}><X size={16} /></button></div>}
      </div>}
      {!edit && <div className="chat-input-group">
        <input ref={photosInput} hidden type="file" multiple accept={imageTypes} onChange={(event) => {
          const files = [...event.currentTarget.files];
          event.currentTarget.value = '';
          attachPhotos(files);
        }} />
        <button type="button" className="outline chat-attach" disabled={attaching || pending || draftPhotos.length >= maxDraftPhotos}
          onClick={() => photosInput.current?.click()}><ImagePlus size={16} /> Add your photos</button>
        {draftPhotos.map((photo, index) => <div className="chat-reference" key={photo.id}>
          <img alt="" src={photo.src} />
          <label className="chat-photo-role"><span title={photo.name}>{photo.name}</span>
            <input aria-label={`Placement for photo ${index + 1}`} value={photo.role} maxLength={100}
              placeholder="e.g. Agent portrait" disabled={pending || attaching} onChange={(event) => {
                const role = event.target.value;
                setDraftPhotos((previous) => previous.map((item) => item.id === photo.id ? { ...item, role } : item));
              }} />
          </label>
          <button type="button" className="icon-button" disabled={pending || attaching} aria-label={`Remove photo ${index + 1}`}
            onClick={() => setDraftPhotos((previous) => previous.filter((item) => item.id !== photo.id))}><X size={16} /></button>
        </div>)}
      </div>}
      {referenceWorkflow && <label htmlFor="reference-instruction">Instructions for the draft <span className="muted">Optional</span></label>}
      <textarea aria-label="Design instruction" value={prompt} onChange={(event) => setPrompt(event.target.value)}
        id={referenceWorkflow ? 'reference-instruction' : undefined}
        placeholder={edit ? 'Describe the change to the selected layers' : 'Describe the design or tell us where to use your photos'}
        disabled={pending} maxLength={1200} rows={3} />
      {!edit && <div className="chat-copy">
        <label>Your copy <span className="muted">One line per text layer</span>
          <textarea value={copy} onChange={(event) => setCopy(event.target.value)} disabled={pending}
            rows={3} placeholder={'Headline\nPrice or date\nContact details'} />
        </label>
        <input ref={copyInput} hidden type="file" accept=".txt,text/plain" onChange={(event) => {
          const file = event.currentTarget.files[0];
          event.currentTarget.value = '';
          loadCopy(file);
        }} />
        <button type="button" className="outline" disabled={attaching || pending} onClick={() => copyInput.current?.click()}>Load copy from .txt</button>
      </div>}
      <div className="chat-actions">
        {attaching && <span role="status">Reading upload…</span>}
        <button className="primary" type="submit" disabled={pending || attaching || blocked || !mode || (referenceWorkflow && !reference) ||
          (!prompt.trim() && (edit || (!reference && !copy.trim() && !draftPhotos.length)))}>
          {edit ? <Send size={16} /> : <Sparkles size={16} />} {edit ? 'Preview edit' :
            referenceWorkflow ? mode === 'ai' ? 'Review artwork' : 'Create concept' : 'Generate design'}</button>
      </div>
    </form>}
  </div>;
}

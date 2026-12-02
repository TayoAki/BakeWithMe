import React, { useContext, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, House, Image, ImagePlus, LayoutPanelTop, MessageSquare, PanelLeft, Plus,
  Sparkles, Square, UserRound, X } from 'lucide-react';
import { AccountContext } from './account.jsx';
import { ChatPanel } from './chat.jsx';
import { templates, uid } from './design.js';
import { draftPhotoKey, validDraft } from './design-chat.js';
import { prepareGeneratedDraft } from './generated-layout.js';
import { generatedPhoto } from './image-upload.js';
import { Brand, Preview } from './ui.jsx';

const examples = [
  { template: 'market-flyer', label: 'Event flyer', prompt: 'Help me brainstorm a flyer for a neighborhood summer market.' },
  { template: 'desert', label: 'Social post', prompt: 'Help me develop a square social post for a desert music festival.' },
  { template: 'northline', label: 'Presentation', prompt: 'Help me create a visual direction for an interior design studio’s presentation.' },
].map((example) => ({ ...example, design: templates.find(({ id }) => id === example.template) }));

const noTurns = [];
const requestText = 'Generate an editable concept from this conversation.';

async function ask(account, input, signal) {
  const response = await fetch('/api/design-chat', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'X-Forme-Account': account.id }, body: JSON.stringify(input) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed. Try again.');
  return data;
}

async function visualConcept(result, account, signal, onPhoto) {
  let draft = validDraft(result.concept, null, { allowImageOnly: true });
  if (!draft) return { note: 'This response did not produce a usable design. Try Generate concept again.' };
  let note;
  if (result.photo) {
    const { layer, prompt } = result.photo;
    const frame = result.concept.elements[layer];
    try {
      if (!Number.isInteger(layer) || frame?.type !== 'image' || typeof prompt !== 'string' || !prompt.trim()) {
        throw new Error('The proposed image frame is unavailable.');
      }
      onPhoto();
      const ratio = frame.w / frame.h;
      const aspect = ratio < 0.82 ? '2:3' : ratio > 1.22 ? '3:2' : '1:1';
      const { src } = await ask(account, { mode: 'image', prompt: prompt.slice(0, 1200), aspect }, signal);
      const generated = await generatedPhoto(src, frame.label || 'Generated image', 420_000);
      signal.throwIfAborted();
      const withImage = { ...result.concept, elements: result.concept.elements.map((element, index) =>
        index === layer ? { ...element, asset: draftPhotoKey(0) } : element) };
      const filled = validDraft(withImage, null, { uploads: [{ label: frame.label || 'Generated image', src: generated.src }] });
      if (!filled) throw new Error('The proposed image frame is unavailable.');
      draft = filled;
    } catch {
      signal.throwIfAborted();
      note = 'The custom image couldn’t be created. This concept uses a stock image you can replace in the editor.';
    }
  }
  const { preview } = await prepareGeneratedDraft(draft, true);
  return { concept: preview, ...(note && { note }) };
}

export function Studio({ mode, chat, chats, addTurn, open, goHome, openConcept, referenceOpen, projects, design, renderHome, children }) {
  const { account, openAccount } = useContext(AccountContext);
  const [availability, setAvailability] = useState(account ? 'loading' : 'guest');
  const [historyOpen, setHistoryOpen] = useState(undefined);
  const [chatOpen, setChatOpen] = useState(true);
  const [referenceMobile, setReferenceMobile] = useState(true);
  const [newReferenceChat, setNewReferenceChat] = useState(null);
  const [status, setStatus] = useState({});
  const [previews, setPreviews] = useState({});
  const [composer, setComposer] = useState({});
  const running = useRef(new Map());
  const lastEditors = useRef(new Map());
  const lastEditor = useRef(null);
  const transcript = useRef(null);
  const input = useRef(null);
  const chatId = chat?.id;
  const turns = chat?.turns ?? noTurns;
  const concepts = turns.filter((turn) => turn.concept);
  const concept = (concepts.find((turn) => turn.concept.id === previews[chatId]) ?? concepts.at(-1))?.concept;
  const key = chatId ?? 'new';
  const current = status[key];
  const text = composer[key] ?? '';
  const pending = !!current?.phase;
  const editing = mode === 'edit';

  useEffect(() => {
    if (!account) return undefined;
    const controller = new AbortController();
    fetch('/api/design-chat', { signal: controller.signal, headers: { 'X-Forme-Account': account.id } })
      .then((response) => response.json())
      .then(({ available }) => setAvailability(available ? 'ready' : 'offline'))
      .catch(() => { if (!controller.signal.aborted) setAvailability('offline'); });
    return () => {
      controller.abort();
      for (const request of running.current.values()) request.abort();
      running.current.clear();
    };
  }, [account]);

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [key, turns, current, mode]);

  useEffect(() => {
    if (!referenceOpen) setReferenceMobile(true);
  }, [referenceOpen]);

  useEffect(() => {
    if (design) {
      lastEditors.current.set(chatId, design.id);
      lastEditor.current = design.id;
    }
  }, [chatId, design]);

  function editComposer(value) {
    setComposer((previous) => ({ ...previous, [key]: value }));
  }

  function setRequestStatus(id, state) {
    setStatus((previous) => ({ ...previous, [id]: state }));
  }

  async function reply(id, messages, renderRequested, planOnly = false) {
    if (running.current.has(id)) return;
    const controller = new AbortController();
    const { signal } = controller;
    running.current.set(id, controller);
    setRequestStatus(id, { phase: renderRequested ? 'Designing your concept…' : 'Thinking…' });
    try {
      const result = await ask(account, { mode: 'ideate', renderRequested, planOnly,
        turns: messages.slice(-16).map(({ role, text: content }) => ({ role, text: content })) }, signal);
      const visual = !planOnly && (result.concept || renderRequested) ? await visualConcept(result, account, signal,
        () => setRequestStatus(id, { phase: 'Creating the image…' })) : {};
      signal.throwIfAborted();
      addTurn(id, { id: uid(), role: 'assistant', text: result.message, ...visual });
      if (visual.concept) setPreviews((previous) => ({ ...previous, [id]: visual.concept.id }));
      setRequestStatus(id, null);
    } catch (error) {
      if (running.current.get(id) === controller) {
        setRequestStatus(id, { error: signal.aborted ? 'Response stopped.' : error.message || 'The request failed. Try again.',
          renderRequested, planOnly });
      }
    } finally {
      if (running.current.get(id) === controller) running.current.delete(id);
    }
  }

  function send(renderRequested) {
    if (availability !== 'ready' || pending || (!text.trim() && (!renderRequested || !turns.length))) return;
    const id = chatId ?? uid();
    const message = { id: uid(), role: 'user', text: text.trim() || requestText };
    addTurn(id, message);
    editComposer('');
    if (!chatId) {
      if (referenceOpen) {
        setNewReferenceChat(id);
        open(`ideate/${id}/reference`);
      } else {
        open(editing ? `edit/${id}/${design?.id ?? ''}` : `${mode}/${id}`);
      }
    }
    reply(id, [...turns, message], renderRequested, referenceOpen);
  }

  function showChat(id = '') {
    open('ideate/' + id);
    setChatOpen(true);
    setHistoryOpen(undefined);
  }

  function showReference() {
    setReferenceMobile(true);
    setChatOpen(true);
    setHistoryOpen(undefined);
    open(`ideate/${chatId ?? ''}/reference`);
  }

  function saveReferenceConcept(draft, { instruction, referenceName, artwork }) {
    const id = chatId ?? uid();
    const lines = artwork.map(({ label, notes }) => notes ? `${label}: ${notes}` : label);
    const brief = [`Reference: ${referenceName}`, instruction, ...lines].filter(Boolean).join('\n').slice(0, 2000);
    addTurn(id, { id: uid(), role: 'user', text: brief });
    const notes = [];
    if (draft.ungenerated?.length) notes.push(`Couldn’t generate ${draft.ungenerated.join(', ')}. Those frames use reference crops or placeholders.`);
    if (draft.missingArtwork?.length) notes.push(`Empty artwork frames: ${draft.missingArtwork.join(', ')}.`);
    if (draft.issues?.length) notes.push(`${draft.issues.length} text layout ${draft.issues.length === 1 ? 'issue' : 'issues'} to review.`);
    if (draft.contrast?.length) notes.push(`Low contrast on ${draft.contrast.length} text ${draft.contrast.length === 1 ? 'layer' : 'layers'}.`);
    addTurn(id, { id: uid(), role: 'assistant', text: 'Here’s your editable reference concept.',
      concept: draft.preview, ...(notes.length && { note: notes.join(' ').slice(0, 300) }) });
    setPreviews((previous) => ({ ...previous, [id]: draft.preview.id }));
    showChat(id);
  }

  function showHome() {
    goHome();
    setHistoryOpen(undefined);
  }

  function showEditor() {
    const conceptIds = new Set(concepts.map(({ concept: draft }) => draft.id));
    const activeProjects = projects.filter((item) => !item.trashed);
    const project = design ?? activeProjects.find((item) => item.id === lastEditors.current.get(chatId))
      ?? activeProjects.find((item) => conceptIds.has(item.conceptId ?? item.id))
      ?? activeProjects.find((item) => item.id === lastEditor.current);
    open(`edit/${chatId ?? ''}/${project?.id ?? ''}`);
    setHistoryOpen(undefined);
  }

  function selectConcept(draft) {
    setPreviews((previous) => ({ ...previous, [chatId]: draft.id }));
    if (mode !== 'ideate') showChat(chatId);
  }

  function editConcept(draft) {
    setPreviews((previous) => ({ ...previous, [chatId]: draft.id }));
    openConcept(chatId, draft);
  }

  function startExample(prompt) {
    if (availability === 'guest') {
      openAccount?.();
      return;
    }
    editComposer(prompt);
    requestAnimationFrame(() => input.current?.focus());
  }

  const intro = !turns.length;
  return <div className="studio-shell" data-mode={mode}
    data-history={historyOpen} data-chat-open={!editing || chatOpen} data-reference-mobile={referenceOpen && referenceMobile}>
    <nav className="studio-nav" aria-label="Studio navigation">
      <button className="studio-logo" aria-label="Forme home" title="Forme home" onClick={showHome}><Brand /></button>
      <button aria-label="Chat history" title="Chat history" aria-controls="studio-history" aria-expanded={editing && !chatOpen ? false : historyOpen}
        onClick={() => {
          const shown = !!document.getElementById('studio-history')?.getClientRects().length;
          setChatOpen(true);
          setHistoryOpen(!shown);
        }}><PanelLeft size={19} /></button>
      <button aria-label="Ideate" title="Ideate" aria-current={mode === 'ideate' ? 'page' : undefined}
        onClick={() => showChat(chatId)}><Sparkles size={19} /><span>Ideate</span></button>
      <button aria-label="Editor" title="Editor" aria-current={editing ? 'page' : undefined}
        onClick={showEditor}><LayoutPanelTop size={19} /><span>Editor</span></button>
      <button aria-label="Home" title="Home" aria-current={mode === 'home' ? 'page' : undefined}
        onClick={showHome}><House size={19} /><span>Home</span></button>
      {openAccount && <button className="studio-account" aria-label={account ? 'Your account' : 'Sign in'}
        title={account ? 'Your account' : 'Sign in'} onClick={openAccount}>
        {account ? <span className="studio-avatar">{account.email[0].toUpperCase()}</span> : <UserRound size={19} />}</button>}
    </nav>
    <aside className="studio-history" id="studio-history" aria-label="Chat history">
      <header><strong>Chats</strong>
        <button className="icon-button studio-close-history" type="button" aria-label="Close chat history"
          onClick={() => setHistoryOpen(false)}><X size={17} /></button></header>
      <button className="studio-new-chat" onClick={() => { setComposer((previous) => ({ ...previous, new: '' })); showChat(); }}>
        <Plus size={17} /> New chat</button>
      <div className="studio-thread-list">
        {!chats.length && <p>No past chats yet</p>}
        {chats.map((item) => <button key={item.id} aria-current={item.id === chatId ? 'true' : undefined}
          title={item.title} onClick={() => showChat(item.id)}><MessageSquare size={15} /><span>{item.title}</span></button>)}
      </div>
    </aside>
    <section className="studio-chat" aria-label="Ideate conversation">
      <header className="studio-chat-header"><div><Sparkles size={16} /><h1>Ideate</h1></div>
        <span className="studio-chat-actions">
          <button className="icon-button" aria-label="Use a layout reference" title="Use a layout reference"
            onClick={showReference}><ImagePlus size={17} /></button>
          {editing && <button className="icon-button" aria-label="Hide conversation" title="Hide conversation"
            onClick={() => setChatOpen(false)}><PanelLeft size={17} /></button>}
        </span></header>
      <div className="studio-transcript" role="log" aria-label="Messages" ref={transcript}>
        {intro && <div className="studio-intro">
          <span className="studio-intro-icon"><Sparkles size={23} /></span>
          <h2>What are we making?</h2>
          <p>Bring a rough idea, work through it in chat, and open a concept in the editor when it’s ready.</p>
          <div className="studio-small-examples">{examples.map(({ label, prompt }) =>
            <button key={label} onClick={() => startExample(prompt)}>{label}<ArrowRight size={13} /></button>)}</div>
        </div>}
        {turns.map((turn) => <article key={turn.id} className="studio-message" data-role={turn.role}>
          {turn.role === 'assistant' && <strong><Sparkles size={13} /> Forme</strong>}
          <p>{turn.text}</p>
          {turn.concept && <div className="studio-card">
            <button className="studio-card-art" title="Preview concept"
              aria-label={'Preview ' + turn.concept.title} onClick={() => selectConcept(turn.concept)}>
              <Preview design={turn.concept} /></button>
            <span>{turn.concept.title}</span>
            <button className="studio-open-button" onClick={() => editConcept(turn.concept)}>
              Open in editor <ArrowRight size={15} /></button>
          </div>}
          {turn.note && <p className="studio-note">{turn.note}</p>}
        </article>)}
        {pending && <div className="studio-progress" role="status"><Sparkles size={15} />{current.phase}</div>}
        {current?.error && <div className="studio-request-error" role="alert">{current.error}
          <button className="outline" onClick={() => reply(chatId, turns, current.renderRequested, current.planOnly)}>Retry</button></div>}
      </div>
      <div className="studio-composer-area">
        {availability === 'ready' ? <form className="studio-composer" onSubmit={(event) => { event.preventDefault(); send(false); }}>
          <textarea ref={input} rows={2} aria-label="Message Forme" placeholder="Message Forme…" maxLength={2000}
            value={text} onChange={(event) => editComposer(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send(false);
              }
            }} />
          <div className="studio-composer-actions">
            {!referenceOpen && <button type="button" className="studio-generate" disabled={pending || (!turns.length && !text.trim())} onClick={() => send(true)}>
              <Image size={15} /> Generate concept</button>}
            {pending ? <button className="studio-send" type="button" aria-label="Stop response" onClick={() => running.current.get(chatId)?.abort()}><Square size={14} /></button>
              : <button className="studio-send" type="submit" aria-label="Send message" disabled={!text.trim()}><ArrowUp size={19} /></button>}
          </div>
        </form> : <div className="studio-sign-in">
          {availability === 'loading' ? <p role="status">Connecting…</p> : availability === 'guest' && openAccount
            ? <><p>Sign in to chat, generate concepts, and save your conversations.</p><button className="primary" onClick={openAccount}>Sign in</button></>
            : <p>AI chat is currently unavailable. You can still work in the editor.</p>}
        </div>}
      </div>
    </section>
    <section className="studio-workarea" aria-label={mode === 'home' ? 'Home and design library' :
      editing ? 'Design editor' : referenceOpen ? 'Reference plan' : 'Concept preview'}>
      <div className="studio-home" hidden={mode !== 'home'}>{renderHome(showReference)}</div>
      {mode === 'home' ? null : editing ? <>
        {!chatOpen && <button className="studio-restore-chat outline" onClick={() => { setChatOpen(true); setHistoryOpen(undefined); }}>
          <MessageSquare size={16} /> Show conversation</button>}
        {children || <div className="studio-workspace-empty">
          <LayoutPanelTop size={27} /><h2>Open a design</h2>
          {concept && <button className="primary" onClick={() => editConcept(concept)}>Open in editor <ArrowRight size={16} /></button>}
          <button className="outline" onClick={showHome}>Browse designs <ArrowRight size={16} /></button>
        </div>}
      </> : referenceOpen ? <section className="studio-reference-plan">
        <header className="studio-reference-header">
          <h2>Design from a reference</h2>
          <button className="outline studio-reference-conversation" type="button" onClick={() => setReferenceMobile(false)}>
            <MessageSquare size={15} /> Conversation</button>
          <button className="icon-button" type="button" aria-label="Close reference plan" onClick={() => showChat(chatId)}><X size={18} /></button>
        </header>
        <ChatPanel key={chatId === newReferenceChat ? 'new' : key} referenceWorkflow initialPrompt={text.slice(0, 1200)}
          conversation={turns} onReferenceConcept={saveReferenceConcept} />
      </section> : concept ? <div className="studio-preview">
        <header><div><strong>{concept.title}</strong><p>{concept.format} · {concept.width} × {concept.height}</p></div>
          <button className="primary" onClick={() => editConcept(concept)}>Open in editor <ArrowRight size={16} /></button></header>
        <div className="studio-preview-art"><Preview design={concept} /></div>
      </div> : <div className="studio-start">
        <header><span className="studio-start-icon"><Image size={20} /></span><h2>Concept preview</h2>
          <p>Your concepts will appear here. Start with an idea of your own or try one below.</p></header>
        <div className="studio-examples">{examples.map(({ label, design: example, prompt }) =>
          <button key={label} onClick={() => startExample(prompt)}>
            <span className="studio-example-art"><Preview design={example} /></span>
            <span>{label}<ArrowRight size={15} /></span>
          </button>)}</div>
      </div>}
    </section>
  </div>;
}

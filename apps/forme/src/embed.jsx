// Embedded mode for a host app. The host owns storage and accounts; this page only edits and renders designs.
//
// Editor (default): the host frames /forme/embed.html and talks to it with postMessage on the same origin.
//   host -> forme   { type: 'forme:load', design }            open a design
//                   { type: 'forme:export', format, quality } ask for one image per visible page
//   forme -> host   { type: 'forme:ready' }
//                   { type: 'forme:change', design }          after each committed edit (debounced)
//                   { type: 'forme:exported', design, pages: [{ id, blob }] }
//                   { type: 'forme:error', message }
//                   { type: 'forme:close' }
// Render (?render=1): no editor is shown. A headless browser calls window.formeRender(design) and gets
// one base64 image per visible page back.
import './embed-flag.js';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { prepareFonts, textHeight } from './design.js';
import { Editor } from './editor.jsx';
import { exportSelection } from './export.js';
import './style.css';
import './workspace.css';
import './editor.css';
import './studio.css';
import './embed.css';

const origin = location.origin;
const post = (message) => parent.postMessage(message, origin);

/** Server-made designs only estimate text heights; measure them once the real fonts are loaded. */
async function settle(design) {
  for (const page of design.pages) {
    await prepareFonts(page);
    for (const item of page.elements) if (item.type === 'text') item.h = textHeight(item);
    // Designs made by the host and not yet hand-edited carry a text block to stack against an anchor.
    const block = design.ros?.auto && page.ros?.anchor ? page.elements.filter((e) => Number.isInteger(e.ros?.stack)).sort((a, b) => a.ros.stack - b.ros.stack) : [];
    if (block.length) {
      const { edge, y: anchorY } = page.ros.anchor;
      const total = block.reduce((sum, b, i) => sum + b.h + (i < block.length - 1 ? b.ros.gapAfter ?? 0 : 0), 0);
      let y = edge === 'bottom' ? anchorY - total : edge === 'top' ? anchorY : anchorY - total / 2;
      for (const b of block) { b.y = Math.round(y); y += b.h + (b.ros.gapAfter ?? 0); }
    }
  }
  return design;
}

async function renderPages(design, format = 'jpg', quality = 0.92) {
  const pages = [];
  for (const page of design.pages.filter((p) => !p.hidden)) {
    const { blob } = await exportSelection(design, [page.id], format, { quality });
    pages.push({ id: page.id, blob });
  }
  return pages;
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

function Embedded() {
  const [design, setDesign] = useState(null);
  const latest = useRef(null);
  const timer = useRef(0);
  latest.current = design;

  useEffect(() => {
    const onMessage = async (event) => {
      if (event.origin !== origin || !event.data || typeof event.data.type !== 'string') return;
      try {
        if (event.data.type === 'forme:load') setDesign(await settle(structuredClone(event.data.design)));
        if (event.data.type === 'forme:export') {
          const current = latest.current;
          if (!current) throw new Error('No design is open.');
          post({ type: 'forme:exported', design: current, pages: await renderPages(current, event.data.format, event.data.quality) });
        }
      } catch (error) {
        post({ type: 'forme:error', message: error?.message || 'The design could not be exported.' });
      }
    };
    window.addEventListener('message', onMessage);
    post({ type: 'forme:ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const save = (input) => {
    const next = input.ros?.auto ? { ...input, ros: { ...input.ros, auto: false } } : input;
    setDesign(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => post({ type: 'forme:change', design: next }), 250);
  };

  if (!design) return <p className="embed-wait" role="status">Opening the design…</p>;
  return <Editor key={design.id} design={design} save={save} goHome={() => post({ type: 'forme:close' })} storageError={false} saveStatus="Changes are kept in this window until you save" />;
}

if (new URLSearchParams(location.search).has('render')) {
  window.formeRender = async (design, format = 'jpg', quality = 0.92) => {
    const settled = await settle(design);
    const pages = await renderPages(settled, format, quality);
    return Promise.all(pages.map(async (p) => ({ id: p.id, base64: await toBase64(p.blob) })));
  };
  document.documentElement.dataset.formeRender = 'ready';
} else {
  createRoot(document.getElementById('root')).render(<Embedded />);
}

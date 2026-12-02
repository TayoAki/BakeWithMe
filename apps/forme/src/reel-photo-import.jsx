import React, { useState } from 'react';
import { copyPage } from './design.js';
import { maxDraftPhotoLength } from './design-chat.js';
import { designImageTypes, readDesignPhoto } from './image-upload.js';
import { Modal } from './ui.jsx';

export function ReelPhotoImport({ design, close, add }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function importFiles(event) {
    const files = [...event.currentTarget.files];
    event.currentTarget.value = '';
    if (!files.length) return;
    setBusy(true);
    setError('');
    const pages = [];
    for (const file of files) {
      try {
        const { name, src } = await readDesignPhoto(file, maxDraftPhotoLength, design.height);
        pages.push(copyPage({
          title: name.replace(/\.[^.]+$/, '') || name, background: '#ffffff',
          elements: [{ type: 'image', label: name, src, x: 0, y: 0, w: design.width, h: design.height }],
        }));
      } catch (failure) {
        setError(`${file.name}: ${failure.message || 'Could not open this photo.'}`);
        setBusy(false);
        return;
      }
    }
    add(pages);
  }

  return <Modal title="Add photo slides" close={() => { if (!busy) close(); }}>
    <p className="muted">Choose photos to add one editable slide per image.</p>
    <input className="reel-photo-picker" type="file" aria-label="Choose photos" multiple accept={designImageTypes} onChange={importFiles} disabled={busy} />
    {busy && <p role="status">Preparing photos…</p>}
    {error && <p className="export-error" role="alert">{error}</p>}
  </Modal>;
}

import React, { useEffect, useRef } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { paint, preparePage } from './design.js';

export function Brand() {
  return <span className="brand"><span className="brand-symbol"><i /><i /><i /></span><span>forme<span className="brand-dot">.</span></span></span>;
}

export function Preview({ design, page = design.pages?.[0] }) {
  const canvas = useRef(null);
  useEffect(() => {
    let current = true;
    const frame = page || design;
    preparePage(frame).then((images) => {
      if (current) paint(canvas.current, design, frame, images, Math.min(1, 480 / Math.max(design.width, design.height)));
    });
    return () => { current = false; };
  }, [design, page]);
  return <canvas ref={canvas} aria-hidden="true" style={{ aspectRatio: `${design.width}/${design.height}` }} />;
}

export function Modal({ title, children, close, back, className = '' }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  return (
    <dialog ref={dialog} aria-label={title} className={`modal ${className}`} onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="modal-content">
        <div className="modal-heading">
          {back && <button className="icon-button" onClick={back} aria-label="Back"><ArrowLeft size={20} /></button>}
          <h2>{title}</h2>
          <button className="icon-button" onClick={close} aria-label="Close"><X size={20} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

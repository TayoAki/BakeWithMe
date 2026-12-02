import React from 'react';
import { Crop, Image, Maximize, RectangleHorizontal, Square, X } from 'lucide-react';
import { cropFrame } from './design.js';

export const centeredCrop = { zoom: 1, x: 0, y: 0 };
const ratios = [
  { value: 'free', label: 'Freeform', Icon: Maximize },
  { value: 'original', label: 'Original', Icon: Image },
  { value: 1, label: '1:1', Icon: Square },
  { value: 4 / 3, label: '4:3', Icon: RectangleHorizontal },
  { value: 16 / 9, label: '16:9', Icon: RectangleHorizontal },
];

export function CropPanel({ draft, update, image, apply, close }) {
  const { crop, item, aspect } = draft;
  return <>
    <div className="panel-heading"><h2><Crop size={17} /> Crop</h2>
      <button className="icon-button" onClick={close} aria-label="Close crop"><X size={18} /></button></div>
    <div className="crop-body">
      <h3>Aspect ratio</h3>
      <div className="crop-ratios">{ratios.map(({ value, label, Icon }) =>
        <button key={value} disabled={value === 'original' && !image} aria-pressed={value === aspect} onClick={() => {
          const ratio = value === 'original' ? image.naturalWidth / image.naturalHeight : Number(value);
          update({ ...cropFrame(item, ratio), aspect: value });
        }}><Icon size={21} />{label}</button>)}</div>
      <p>Drag the image to reposition it.</p>
      <div className="crop-settings">
        <div className="focal-presets" aria-label="Photo focal point">
          {[-1, 0, 1].map((y, index) => <button className="outline" key={y} aria-pressed={crop.y === y && crop.x === 0}
            onClick={() => update({ crop: { ...crop, x: 0, y } })}>{['Top', 'Center', 'Bottom'][index]}</button>)}
        </div>
        <label><span>Rotate <output>{crop.angle ?? 0}°</output></span>
          <input type="range" min="-45" max="45" step="1" value={crop.angle ?? 0} onChange={(event) =>
            update({ crop: { ...crop, angle: event.target.valueAsNumber } })} />
        </label>
        {[
          ['zoom', 'Zoom', 1, 4], ['x', 'Horizontal focal point', -1, 1], ['y', 'Vertical focal point', -1, 1],
        ].map(([key, label, min, max]) => <label key={key}>
          <span>{label} <output>{Math.round(crop[key] * 100)}{key === 'zoom' && '%'}</output></span>
          <input type="range" min={min} max={max} step="0.01" value={crop[key]} onChange={(event) =>
            update({ crop: { ...crop, [key]: event.target.valueAsNumber } })} />
        </label>)}
        <button className="outline" onClick={() => update({ ...cropFrame(item, 0), aspect: 'free', crop: centeredCrop })}>Reset crop</button>
      </div>
    </div>
    <div className="panel-actions"><button className="outline" onClick={close}>Cancel</button><button className="primary" onClick={apply}>Done</button></div>
  </>;
}

import React, { useState } from 'react';
import { imageMask, photoFade } from './design.js';

export const defaultGradient = { from: '#886134', to: '#b2874f', angle: 22, fromOpacity: 1, toOpacity: 1,
  middle: { color: '#f6dfa9', position: 0.46, opacity: 1 } };
export const defaultShadow = { color: '#17110d', opacity: 0.35, blur: 18, x: 0, y: 8 };
export const maskKinds = ['Rectangle', 'Rounded', 'Ellipse', 'Sweep'];

function Slider({ label, value, min, max, step = 1, change }) {
  return <label><span>{label}<output>{value}</output></span><input type="range" min={min} max={max} step={step}
    value={value} onChange={(event) => change(event.target.valueAsNumber)} /></label>;
}

export function EffectsPanel({ item, apply, close }) {
  const [mask, setMask] = useState(() => imageMask(item));
  const [gradient, setGradient] = useState(item.gradient ?? null);
  const [shadow, setShadow] = useState(item.shadow ?? null);
  const [last, setLast] = useState(item.gradient ?? defaultGradient);
  const photo = item.type === 'image';
  return <form className="effect-settings" onSubmit={(event) => {
    event.preventDefault();
    apply(photo ? { mask } : { gradient, shadow });
  }}>
    {photo ? <>
      <label>Frame shape
        <select value={mask.kind} onChange={(event) => setMask({ ...mask, kind: event.target.value })}>
          {maskKinds.map((kind) => <option key={kind}>{kind}</option>)}
        </select>
      </label>
      {mask.kind === 'Sweep' && <Slider label="Sweep depth" min={0.1} max={0.75} step={0.01} value={mask.curve ?? 0.43}
        change={(curve) => setMask({ ...mask, curve })} />}
      {mask.kind === 'Rounded' && <Slider label="Corner radius" min={0} max={150} value={mask.radius ?? 24}
        change={(radius) => setMask({ ...mask, radius })} />}
      {mask.kind !== 'Rectangle' && <>
        <label className="effect-color">Edge color<input type="color" value={mask.color ?? '#d7b47e'}
          onChange={(event) => setMask({ ...mask, color: event.target.value })} /></label>
        <Slider label="Edge width" min={0} max={24} value={mask.width ?? 0}
          change={(width) => setMask({ ...mask, width, color: mask.color ?? '#d7b47e' })} />
      </>}
    </> : <>
      <label className="effect-check"><input type="checkbox" checked={!!gradient}
        onChange={(event) => { if (gradient) setLast(gradient); setGradient(event.target.checked ? last : null); }} /> Gradient fill</label>
      {gradient && <>
        {['from', 'to'].map((key, index) => <label className="effect-color" key={key}>
          {index ? 'End color' : 'Start color'}<input type="color" value={gradient[key]}
            onChange={(event) => setGradient({ ...gradient, [key]: event.target.value })} /></label>)}
        <Slider label="Direction" min={0} max={360} value={gradient.angle} change={(angle) => setGradient({ ...gradient, angle })} />
        <Slider label="Start opacity" min={0} max={1} step={0.01} value={gradient.fromOpacity}
          change={(fromOpacity) => setGradient({ ...gradient, fromOpacity })} />
        <Slider label="End opacity" min={0} max={1} step={0.01} value={gradient.toOpacity}
          change={(toOpacity) => setGradient({ ...gradient, toOpacity })} />
        <label className="effect-check"><input type="checkbox" checked={!!gradient.middle} onChange={(event) =>
          setGradient({ ...gradient, middle: event.target.checked ? defaultGradient.middle : null })} /> Middle stop</label>
        {gradient.middle && <>
          <label className="effect-color">Middle color<input type="color" value={gradient.middle.color}
            onChange={(event) => setGradient({ ...gradient, middle: { ...gradient.middle, color: event.target.value } })} /></label>
          <Slider label="Middle position" min={0.01} max={0.99} step={0.01} value={gradient.middle.position}
            change={(position) => setGradient({ ...gradient, middle: { ...gradient.middle, position } })} />
          <Slider label="Middle opacity" min={0} max={1} step={0.01} value={gradient.middle.opacity}
            change={(opacity) => setGradient({ ...gradient, middle: { ...gradient.middle, opacity } })} />
        </>}
        <div className="effect-swatches">
          <button type="button" className="outline" onClick={() => setGradient(defaultGradient)}>Metallic gold</button>
          <button type="button" className="outline" onClick={() => setGradient(photoFade)}>Photo fade</button>
        </div>
      </>}
      <label className="effect-check"><input type="checkbox" checked={!!shadow}
        onChange={(event) => setShadow(event.target.checked ? defaultShadow : null)} /> Drop shadow</label>
      {shadow && <>
        <label className="effect-color">Shadow color<input type="color" value={shadow.color}
          onChange={(event) => setShadow({ ...shadow, color: event.target.value })} /></label>
        <Slider label="Shadow opacity" min={0} max={1} step={0.01} value={shadow.opacity}
          change={(opacity) => setShadow({ ...shadow, opacity })} />
        <Slider label="Shadow blur" min={0} max={80} value={shadow.blur} change={(blur) => setShadow({ ...shadow, blur })} />
        <Slider label="Horizontal offset" min={-80} max={80} value={shadow.x} change={(x) => setShadow({ ...shadow, x })} />
        <Slider label="Vertical offset" min={-80} max={80} value={shadow.y} change={(y) => setShadow({ ...shadow, y })} />
      </>}
    </>}
    <div className="panel-actions"><button type="button" className="outline" onClick={close}>Cancel</button>
      <button className="primary" type="submit">Apply</button></div>
  </form>;
}

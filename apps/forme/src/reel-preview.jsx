import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { Modal } from './ui.jsx';
import { prepareReelCanvas } from './reel-canvas.js';
import { reelFps } from './slideshow.js';

export function ReelPreview({ design, timeline, close }) {
  const canvas = useRef(null);
  const renderer = useRef(null);
  const position = useRef(0);
  const [frame, setFrame] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const lastFrame = timeline.frameCount - 1;

  useEffect(() => {
    let active = true;
    prepareReelCanvas(canvas.current, design, timeline, 1 / 3).then((output) => {
      if (!active) { output.dispose(); return; }
      renderer.current = output;
      output.draw(0);
      setReady(true);
    }, (failure) => {
      if (active) setError(failure.message || 'Could not prepare the preview.');
    });
    return () => {
      active = false;
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [design, timeline]);

  function show(next) {
    position.current = next;
    renderer.current?.draw(next);
    setFrame(next);
  }

  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - position.current * 1000 / reelFps;
    const stop = lastFrame + 1;
    let request;
    function tick(now) {
      const next = Math.floor((now - start) * reelFps / 1000);
      if (next >= stop) {
        show(lastFrame);
        setPlaying(false);
      } else {
        if (next !== position.current) show(next);
        request = requestAnimationFrame(tick);
      }
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, lastFrame]);

  return <Modal title="Reel preview" className="reel-preview" close={close}>
    <canvas ref={canvas} role="img" aria-label="Reel playback" />
    {error ? <p className="export-error" role="alert">{error}</p> : !ready && <p role="status">Preparing slides…</p>}
    <div className="reel-preview-controls">
      <button className="icon-button" type="button" aria-label={playing ? 'Pause' : 'Play'} disabled={!ready} onClick={() => {
        if (!playing && position.current === lastFrame) show(0);
        setPlaying(!playing);
      }}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
      <input type="range" aria-label="Reel playback position" min={0} max={lastFrame} value={frame} disabled={!ready}
        onChange={(event) => { setPlaying(false); show(event.target.valueAsNumber); }} />
      <output>{((frame === lastFrame ? timeline.frameCount : frame) / reelFps).toFixed(1)} / {(timeline.frameCount / reelFps).toFixed(1)} s</output>
    </div>
  </Modal>;
}

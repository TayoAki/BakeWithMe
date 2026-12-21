import { useEffect, useState } from 'react';
import type { Attachment } from '../api/types';
import { useNow } from '../lib/hooks';
import { due } from '../lib/format';

// Fixture media use "mock:" URLs; real ones come from the provider's CDN (stored by the backend,
// since Instagram media links expire).
const MOCK_COLORS: Record<string, [string, string]> = { 'mock:cake-inspo': ['#F7E7DA', '#C9A27E'] };

export function MediaView({ a, mine }: { a: Attachment; mine: boolean }) {
  if (a.type === 'image') {
    const ratio = Math.min(1.4, Math.max(0.6, a.height / a.width));
    if (a.url.startsWith('mock:')) {
      const [c1, c2] = MOCK_COLORS[a.url] ?? ['#EFEFEF', '#C7C7C7'];
      return <div className="m-img mock" role="img" aria-label={a.alt} style={{ aspectRatio: `1 / ${ratio}`, background: `linear-gradient(160deg, ${c1}, ${c2})` }}><span>{a.alt}</span></div>;
    }
    return <img className="m-img" src={a.url} alt={a.alt} style={{ aspectRatio: `1 / ${ratio}` }} />;
  }
  if (a.type === 'audio') return <Voice seconds={a.duration_s} mine={mine} />;
  if (a.type === 'share') {
    return (
      <div className="m-share">
        <div className="m-share-head"><span className="av" style={{ width: 24, height: 24, ['--c' as string]: a.color, fontSize: 10 }}><span>{a.author[0].toUpperCase()}</span></span><strong>{a.author}</strong></div>
        <div className="m-share-img" style={{ background: a.color }} />
        <p className="small">{a.caption}</p>
      </div>
    );
  }
  return <StoryMention color={a.color} expires={a.expires_at} />;
}

function StoryMention({ color, expires }: { color: string; expires: string }) {
  const now = useNow();
  const gone = Date.parse(expires) < now;
  return (
    <div className="m-story">
      <span className="small muted">Mentioned you in their story</span>
      <div className="m-story-img" style={{ background: gone ? 'var(--surface-2)' : `linear-gradient(180deg, ${color}, #0C0C0D)` }}>
        {gone ? <span className="small muted">Story expired. The backend should save a copy when it arrives.</span> : <span className="small">@yourbrand</span>}
      </div>
      {!gone && <span className="small muted">Story expires {due(expires, now)}</span>}
    </div>
  );
}

const BARS = [4, 9, 14, 8, 16, 11, 6, 13, 17, 10, 5, 12, 15, 7, 9, 14, 6, 11, 8, 4];
function Voice({ seconds, mine }: { seconds: number; mine: boolean }) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT(x => { if (x + 0.25 >= seconds) { setPlaying(false); return 0; } return x + 0.25; }), 250);
    return () => clearInterval(id);
  }, [playing, seconds]);
  const pct = t / seconds;
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div className={`m-voice ${mine ? 'mine' : ''}`}>
      <button onClick={() => setPlaying(p => !p)} aria-label={playing ? 'Pause voice message' : 'Play voice message'}>{playing ? '❚❚' : '▶'}</button>
      <span className="wave" aria-hidden>{BARS.map((h, i) => <i key={i} style={{ height: h, opacity: i / BARS.length < pct ? 1 : 0.35 }} />)}</span>
      <span className="small">{fmt(playing ? t : seconds)}</span>
      <span className="sr-only">Voice message, {seconds} seconds. Playback is simulated.</span>
    </div>
  );
}

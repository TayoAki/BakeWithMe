// RealtorOS hero film. Every frame is a pure function of the frame number: no timers, no randomness, no network.
// The surfaces are recreations of the real product, with made-up people and homes. See STORYBOARD.md.
import React from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { B, FONT, SERIF } from './brand';

// ---------- time helpers ----------
const io = Easing.bezier(0.45, 0, 0.2, 1), out = Easing.bezier(0.16, 1, 0.3, 1);
const tween = (t: number, a: number, b: number, from = 0, to = 1, e = io) => interpolate(t, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: e });
/** 0 before `at`, easing to 1 over `d` seconds: how an element arrives. */
const arrive = (t: number, at: number, d = 0.28) => tween(t, at, at + d, 0, 1, out);
const rise = (t: number, at: number, px = 26, d = 0.3): React.CSSProperties => { const k = arrive(t, at, d); return { opacity: k, transform: `translateY(${(1 - k) * px}px)` }; };

interface Key { t: number; d?: number; x: number; y: number; s: number }
/** One camera: holds at each keyframe, and eases into the next one so it has settled by that key's time. */
function camera(t: number, keys: Key[]) {
  let cur = keys[0];
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i], d = k.d ?? 0.8;
    if (t >= k.t) { cur = k; continue; }
    if (t > k.t - d) { const p = tween(t, k.t - d, k.t); return { x: cur.x + (k.x - cur.x) * p, y: cur.y + (k.y - cur.y) * p, s: cur.s + (k.s - cur.s) * p }; }
    break;
  }
  return { x: cur.x, y: cur.y, s: cur.s };
}
const Stage: React.FC<{ cam: { x: number; y: number; s: number }; children: React.ReactNode; bg?: string }> = ({ cam, children, bg = B.paper }) => (
  <AbsoluteFill style={{ background: bg, overflow: 'hidden' }}>
    <div style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 1080, transformOrigin: '0 0', transform: `translate(${960 - cam.x * cam.s}px, ${540 - cam.y * cam.s}px) scale(${cam.s})` }}>{children}</div>
  </AbsoluteFill>
);

interface Move { t0: number; t1: number; from: [number, number]; to: [number, number]; bow?: number }
/** The cursor in world space: quadratic arcs between points, parked at the last point in between. */
function cursorAt(t: number, moves: Move[]): [number, number] | null {
  if (!moves.length || t < moves[0].t0) return null;
  let pos = moves[0].from;
  for (const m of moves) {
    if (t < m.t0) break;
    const p = tween(t, m.t0, m.t1);
    const [ax, ay] = m.from, [bx, by] = m.to, dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1, bow = m.bow ?? 40;
    const cx = (ax + bx) / 2 - (dy / len) * bow, cy = (ay + by) / 2 + (dx / len) * bow;
    pos = [(1 - p) * (1 - p) * ax + 2 * (1 - p) * p * cx + p * p * bx, (1 - p) * (1 - p) * ay + 2 * (1 - p) * p * cy + p * p * by];
  }
  return pos;
}
const Cursor: React.FC<{ t: number; moves: Move[]; clicks: number[]; cam: { x: number; y: number; s: number } }> = ({ t, moves, clicks, cam }) => {
  const p = cursorAt(t, moves); if (!p) return null;
  const x = 960 + (p[0] - cam.x) * cam.s, y = 540 + (p[1] - cam.y) * cam.s;
  const pressed = clicks.some((c) => t >= c && t < c + 0.1);
  const ring = clicks.map((c) => tween(t, c, c + 0.45, 0, 1, out)).find((k) => k > 0 && k < 1);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {ring !== undefined && <div style={{ position: 'absolute', left: x - 30, top: y - 30, width: 60, height: 60, borderRadius: 30, border: `3px solid ${B.accent}`, opacity: 1 - ring, transform: `scale(${0.4 + ring})` }} />}
      <svg width="34" height="42" viewBox="0 0 34 42" style={{ position: 'absolute', left: x - 4, top: y - 3, transform: `scale(${pressed ? 0.88 : 1})`, transformOrigin: '4px 3px', filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.3))' }}>
        <path d="M4 3 L4 31 L11.500 24.500 L16.500 36.500 L21.500 34.300 L16.600 22.600 L26.500 22.600 Z" fill="#111" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
      </svg>
    </AbsoluteFill>
  );
};

// ---------- small UI parts, in the product's own shapes ----------
const card: React.CSSProperties = { background: '#fff', border: `1px solid ${B.line}`, borderRadius: 26, boxShadow: '0 30px 70px -40px rgba(60,40,10,0.35)' };
const Chip: React.FC<{ on: boolean; onText?: string; offText?: string }> = ({ on, onText = 'Scheduled', offText = 'Draft' }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 13px', borderRadius: 999, fontSize: 17, fontWeight: 650, background: on ? '#e3f3ea' : '#f1ede5', color: on ? '#1d6b47' : B.muted }}>
    <i style={{ width: 9, height: 9, borderRadius: 5, background: on ? '#2f9e6b' : '#b9b3a6' }} />{on ? onText : offText}
  </span>
);
const Avatar: React.FC<{ text: string; size?: number; tone?: string }> = ({ text, size = 52, tone = '#fbe3c1' }) => <span style={{ flex: 'none', width: size, height: size, borderRadius: size, background: tone, color: '#8f4a12', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: size * 0.36 }}>{text}</span>;
const Spark = () => <span style={{ flex: 'none', width: 44, height: 44, borderRadius: 13, background: `linear-gradient(140deg, ${B.accent2}, ${B.accent})`, display: 'grid', placeItems: 'center' }}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.500l1.900 5.100 5.100 1.900-5.100 1.900L12 17.500l-1.900-5.100L5 10.500l5.100-1.900z" /></svg></span>;

/** A words-only beat. Text never sits over playing UI; it gets its own moment. */
const Type: React.FC<{ t: number; len: number; a: string; b: string }> = ({ t, len, a, b }) => {
  const gone = tween(t, len - 0.16, len, 0, 1, Easing.in(Easing.cubic));
  return (
    <AbsoluteFill style={{ background: B.paper, alignItems: 'center', justifyContent: 'center', opacity: 1 - gone }}>
      <div style={{ fontFamily: FONT, fontSize: 128, fontWeight: 600, letterSpacing: -5.5, color: B.ink, lineHeight: 1 }}>
        <span style={{ display: 'inline-block', ...rise(t, 0.02, 40) }}>{a}</span>{' '}
        <span style={{ display: 'inline-block', fontFamily: SERIF, fontStyle: 'italic', fontWeight: 400, letterSpacing: -2, fontSize: 140, color: B.accent, ...rise(t, 0.2, 40) }}>{b}</span>
      </div>
    </AbsoluteFill>
  );
};

// ---------- beat 0: the outcome first ----------
const POSTS = [{ img: 'post2.jpg', when: 'Fri · 12:30 PM' }, { img: 'post1.jpg', when: 'Thu · 9:00 AM' }, { img: 'post3.jpg', when: 'Sat · 6:00 PM' }];
const Hook: React.FC<{ t: number }> = ({ t }) => {
  const place = [{ x: 470, r: -6, y: 60, z: 1 }, { x: 790, r: 0, y: 0, z: 3 }, { x: 1110, r: 6, y: 60, z: 2 }];
  return (
    <AbsoluteFill style={{ background: `radial-gradient(90% 60% at 82% 8%, rgba(242,165,74,0.5), transparent 60%), radial-gradient(70% 55% at 8% 30%, rgba(40,110,86,0.75), transparent 62%), linear-gradient(160deg, #173a30 0%, #0d221c 55%, #1b1a12 100%)` }}>
      <div style={{ position: 'absolute', inset: 0, transformOrigin: '960px 600px', transform: 'scale(1.3)' }}>
      {POSTS.map((p, i) => {
        // already in motion on frame 0: the cards are mid-flight and settle into the fan
        const k = tween(t, -0.5 + i * 0.12, 0.75 + i * 0.12, 0, 1, out), pl = place[i];
        return (
          <div key={p.img} style={{ position: 'absolute', left: pl.x, top: 250 + pl.y + (1 - k) * 420, width: 340, zIndex: pl.z, transform: `rotate(${pl.r * k}deg)`, borderRadius: 24, overflow: 'hidden', boxShadow: '0 40px 90px rgba(0,0,0,0.5)' }}>
            <Img src={staticFile(`img/${p.img}`)} style={{ width: 340, height: 425, display: 'block' }} />
            <div style={{ position: 'absolute', left: 14, top: 14, opacity: arrive(t, 1.0 + i * 0.16), transform: `scale(${0.8 + 0.2 * arrive(t, 1.0 + i * 0.16)})`, transformOrigin: 'left center' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 13px', borderRadius: 999, background: 'rgba(255,255,255,0.95)', color: B.ink, fontFamily: FONT, fontSize: 18, fontWeight: 650 }}><i style={{ width: 9, height: 9, borderRadius: 5, background: '#2f9e6b' }} />{p.when}</span></div>
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: 330, top: 600, zIndex: 5, ...rise(t, 1.7, 30), display: 'flex', gap: 16, alignItems: 'center', padding: '16px 22px 16px 16px', borderRadius: 22, background: '#fff', fontFamily: FONT, boxShadow: '0 26px 60px rgba(0,0,0,0.4)' }}>
        <Avatar text="MK" /><div><div style={{ fontSize: 22, fontWeight: 700, color: B.ink }}>New lead · Maya</div><div style={{ fontSize: 18, color: B.muted }}>Took your quiz · First-time buyer</div></div>
      </div>
      <div style={{ position: 'absolute', left: 1250, top: 380, zIndex: 5, ...rise(t, 2.2, 30), display: 'flex', gap: 16, alignItems: 'center', padding: '16px 22px 16px 16px', borderRadius: 22, background: '#fff', fontFamily: FONT, boxShadow: '0 26px 60px rgba(0,0,0,0.4)' }}>
        <span style={{ width: 52, height: 52, borderRadius: 26, background: '#e3f3ea', display: 'grid', placeItems: 'center' }}><i style={{ width: 18, height: 18, borderRadius: 9, background: '#2f9e6b' }} /></span>
        <div><div style={{ fontSize: 22, fontWeight: 700, color: B.ink }}>Reply drafted</div><div style={{ fontSize: 18, color: B.muted }}>“Is there a garage?” · ready to send</div></div>
      </div>
      </div>
    </AbsoluteFill>
  );
};

// ---------- beat 2: paste a listing ----------
const URL_TEXT = 'harborlinehomes.com/listing/2418-juniper-lane';
const Paste: React.FC<{ t: number }> = ({ t }) => {
  const typed = 'Launch '.slice(0, Math.max(0, Math.floor((t - 0.95) * 16)));
  const pasted = t >= 1.55, sent = t >= 2.5, confirmed = t >= 6.05;
  const cam = camera(t, [{ t: 0, x: 960, y: 760, s: 1.5 }, { t: 3.9, d: 1.0, x: 960, y: 460, s: 1.36 }, { t: 5.7, d: 0.7, x: 1010, y: 560, s: 1.62 }, { t: 7.4, d: 0.8, x: 960, y: 500, s: 1.3 }]);
  const moves: Move[] = [
    { t0: 0.1, t1: 0.8, from: [1980, 1000], to: [640, 872], bow: -60 },
    { t0: 1.8, t1: 2.3, from: [640, 872], to: [1432, 872], bow: 30 },
    { t0: 2.75, t1: 3.2, from: [1432, 872], to: [1560, 760], bow: 30 },
    { t0: 5.0, t1: 5.8, from: [1560, 760], to: [1085, 664], bow: -50 },
    { t0: 6.3, t1: 6.9, from: [1085, 664], to: [1500, 820], bow: 40 },
  ];
  const focus = t >= 0.85 && !sent;
  return (
    <>
      <Stage cam={cam}>
        <div style={{ ...card, position: 'absolute', left: 400, top: 120, width: 1120, height: 840, fontFamily: FONT, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '22px 30px', borderBottom: `1px solid ${B.line}`, fontSize: 24, fontWeight: 700, color: B.ink }}><Spark />Shebly</div>
          <div style={{ position: 'absolute', left: 30, right: 30, top: 108, display: 'grid', gap: 20 }}>
            {sent && <div style={{ justifySelf: 'end', maxWidth: 760, padding: '14px 22px', borderRadius: '24px 24px 6px 24px', background: B.ink, color: '#fff', fontSize: 23, ...rise(t, 2.5, 18, 0.24) }}>Launch {URL_TEXT}</div>}
            {t >= 3.1 && t < 4.05 && <div style={{ display: 'flex', gap: 14, alignItems: 'center', color: B.muted, fontSize: 22, opacity: arrive(t, 3.1) }}><Spark />Reading the listing page and collecting the photos{'.'.repeat(1 + (Math.floor((t - 3.1) * 4) % 3))}</div>}
            {t >= 4.05 && (
              <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', ...rise(t, 4.05, 22) }}>
                <Spark />
                <div style={{ display: 'grid', gap: 14 }}>
                  <div style={{ fontSize: 23, color: B.text, maxWidth: 800, lineHeight: 1.4 }}>Imported <b>2418 Juniper Lane</b> with 6 photos. Check the facts and confirm you can use the photos, and I'll draft the posts.</div>
                  <div style={{ display: 'flex', gap: 20, padding: 16, border: `1px solid ${B.line}`, borderRadius: 20, width: 800, alignItems: 'center', background: '#fff' }}>
                    <Img src={staticFile('img/house.jpg')} style={{ width: 210, height: 150, borderRadius: 14, objectFit: 'cover' }} />
                    <div style={{ display: 'grid', gap: 6, flex: 1 }}>
                      <div style={{ fontSize: 26, fontWeight: 700, color: B.ink }}>2418 Juniper Lane</div>
                      <div style={{ fontSize: 20, color: B.muted }}>Atlanta, GA · $1,285,000</div>
                      <div style={{ fontSize: 20, color: B.muted }}>4 bed · 3 bath · 3,240 sq ft</div>
                      <div style={{ marginTop: 6 }}>
                        {confirmed ? <Chip on onText="Facts confirmed" /> : <span style={{ display: 'inline-block', padding: '10px 20px', borderRadius: 999, background: B.ink, color: '#fff', fontSize: 19, fontWeight: 650, transform: `scale(${t >= 5.95 && t < 6.05 ? 0.96 : 1})` }}>Confirm facts and photo rights</span>}
                      </div>
                    </div>
                  </div>
                  {t >= 6.3 && <div style={{ fontSize: 23, color: B.text, ...rise(t, 6.3, 16) }}>Drafting three posts and a story for your review.</div>}
                </div>
              </div>
            )}
          </div>
          <div style={{ position: 'absolute', left: 30, right: 30, bottom: 30, height: 96, borderRadius: 26, border: `2px solid ${focus ? B.ink : B.line}`, background: '#fff', display: 'flex', alignItems: 'center', padding: '0 110px 0 26px', fontSize: 24, color: B.ink }}>
            {!sent && (typed || pasted ? <span>{typed}{pasted && <span style={{ background: t < 1.75 ? '#fde3bf' : 'transparent', borderRadius: 6 }}>{URL_TEXT}</span>}<i style={{ display: 'inline-block', width: 2, height: 30, background: B.ink, marginLeft: 3, verticalAlign: 'middle', opacity: Math.floor(t * 2) % 2 ? 1 : 0.15 }} /></span> : <span style={{ color: '#a9a498' }}>Ask Shebly to launch a listing</span>)}
            {sent && <span style={{ color: '#a9a498' }}>Ask Shebly to launch a listing</span>}
            <span style={{ position: 'absolute', right: 20, top: 20, width: 56, height: 56, borderRadius: 28, background: pasted && !sent ? B.ink : '#e9e5dc', display: 'grid', placeItems: 'center', transform: `scale(${t >= 2.4 && t < 2.5 ? 0.9 : 1})` }}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={pasted && !sent ? '#fff' : '#9a958a'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg></span>
          </div>
        </div>
      </Stage>
      <Cursor t={t} moves={moves} clicks={[0.85, 2.4, 5.95]} cam={cam} />
    </>
  );
};

// ---------- beat 4: approve once ----------
const ROWS = [{ img: 'post1.jpg', title: 'Just listed', kind: 'Single photo', when: 'Thu, Dec 3 · 9:00 AM' }, { img: 'post2.jpg', title: 'Inside the home', kind: 'Single photo', when: 'Fri, Dec 4 · 12:30 PM' }, { img: 'post3.jpg', title: 'Home tour', kind: 'Carousel', when: 'Sat, Dec 5 · 6:00 PM' }, { img: 'story.jpg', title: 'Story', kind: 'Up for 24 hours', when: 'Thu, Dec 3 · 9:30 AM' }];
const Review: React.FC<{ t: number }> = ({ t }) => {
  const click = 2.35;
  const cam = camera(t, [{ t: 0, x: 960, y: 540, s: 1.1 }, { t: 2.0, d: 0.9, x: 1370, y: 640, s: 1.42 }, { t: 4.4, d: 0.9, x: 960, y: 540, s: 1.1 }]);
  const moves: Move[] = [{ t0: 1.0, t1: 2.0, from: [1990, 480], to: [1370, 884], bow: 70 }, { t0: 2.6, t1: 3.2, from: [1370, 884], to: [1700, 760], bow: 30 }];
  return (
    <>
      <Stage cam={cam}>
        <div style={{ position: 'absolute', left: 150, top: 96, fontFamily: FONT, fontSize: 44, fontWeight: 700, letterSpacing: -1.4, color: B.ink }}>Review posts <span style={{ fontSize: 24, fontWeight: 500, color: B.muted, letterSpacing: 0, marginLeft: 14 }}>2418 Juniper Lane · Atlanta, GA</span></div>
        <div style={{ ...card, position: 'absolute', left: 150, top: 180, width: 860, height: 780, fontFamily: FONT, padding: 30 }}>
          <div style={{ fontSize: 28, fontWeight: 700, color: B.ink, paddingBottom: 20, borderBottom: `1px solid ${B.line}` }}>Post 1 of 3 <span style={{ fontSize: 20, fontWeight: 500, color: B.muted, marginLeft: 12 }}>Single photo</span></div>
          <div style={{ display: 'flex', gap: 28, marginTop: 26 }}>
            <Img src={staticFile('img/post1.jpg')} style={{ width: 400, height: 500, borderRadius: 20, display: 'block' }} />
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', paddingBottom: 18, borderBottom: `1px solid ${B.line}` }}><Avatar text="D" tone={B.accent2} /><b style={{ fontSize: 22, color: B.ink }}>dana.rivera.homes</b></div>
              <div style={{ fontSize: 21, fontWeight: 700, color: B.ink, margin: '18px 0 10px' }}>Caption</div>
              <div style={{ fontSize: 21, lineHeight: 1.45, color: B.text }}>New Listing: 2418 Juniper Lane. This 4-bedroom, 3-bathroom home offers 3,240 sq ft of living space. Priced at $1,285,000. Contact Dana Rivera for details.</div>
            </div>
          </div>
          <div style={{ marginTop: 26, padding: '18px 22px', border: `1px solid ${B.line}`, borderRadius: 18, display: 'flex', justifyContent: 'space-between', fontSize: 21, color: B.ink, fontWeight: 650 }}>Publish time<span style={{ fontWeight: 500, color: B.muted }}>Thu, Dec 3 · 9:00 AM EST</span></div>
        </div>
        <div style={{ ...card, position: 'absolute', left: 1050, top: 180, width: 720, height: 780, fontFamily: FONT, padding: 30 }}>
          <div style={{ fontSize: 28, fontWeight: 700, color: B.ink }}>Publishing schedule</div>
          <div style={{ fontSize: 20, color: B.muted, marginTop: 6 }}>@dana.rivera.homes · America/New_York (EST)</div>
          <div style={{ display: 'grid', gap: 12, marginTop: 22 }}>
            {ROWS.map((r, i) => {
              const on = t >= click + 0.12 + i * 0.16;
              return (
                <div key={r.title} style={{ display: 'flex', gap: 18, alignItems: 'center', padding: 12, border: `1px solid ${on ? '#bfe2cf' : B.line}`, borderRadius: 18, background: on ? '#f6fbf8' : '#fff' }}>
                  <Img src={staticFile(`img/${r.img}`)} style={{ width: 92, height: 92, borderRadius: 12, objectFit: 'cover', objectPosition: 'center 70%' }} />
                  <div style={{ flex: 1, display: 'grid', gap: 2 }}><b style={{ fontSize: 22, color: B.ink }}>{r.title}</b><span style={{ fontSize: 18, color: B.muted }}>{r.kind}</span><span style={{ fontSize: 19, color: B.text }}>{r.when}</span></div>
                  <span style={{ transform: `scale(${on ? 0.86 + 0.14 * arrive(t, click + 0.12 + i * 0.16, 0.2) : 1})` }}><Chip on={on} /></span>
                </div>
              );
            })}
          </div>
          <div style={{ position: 'absolute', left: 30, right: 30, bottom: 30, height: 78, borderRadius: 39, background: t >= click + 0.1 ? '#1d6b47' : B.ink, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 24, fontWeight: 700, transform: `scale(${t >= click && t < click + 0.1 ? 0.97 : 1})` }}>{t >= click + 0.1 ? 'Approved · 4 posts scheduled' : 'Approve and schedule 4 posts'}</div>
        </div>
      </Stage>
      <Cursor t={t} moves={moves} clicks={[click]} cam={cam} />
    </>
  );
};

// ---------- beat 6: a lead magnet in the bio ----------
const LEADS = [{ i: 'MK', n: 'Maya', h: '@maya.keller', r: 'First-time buyer' }, { i: 'JE', n: 'Jordan', h: '@jordan.ellis', r: 'Move-up buyer' }, { i: 'PN', n: 'Priya', h: '@priya.nair', r: 'First-time buyer' }, { i: 'SO', n: 'Sam', h: '@sam.okafor', r: 'Move-up buyer' }];
const Magnet: React.FC<{ t: number }> = ({ t }) => {
  // bio -> (tap the quiz) -> welcome -> (tap Start) -> first question -> later, the result
  const tap = 1.5, tap2 = 2.8, done = 3.9;
  const at = [0, tap + 0.1, tap2 + 0.1, done];
  const cam = camera(t, [{ t: 0, x: 640, y: 540, s: 1.2 }, { t: 5.0, d: 1.0, x: 1020, y: 540, s: 1.04 }]);
  const moves: Move[] = [{ t0: 0.5, t1: 1.4, from: [300, 1140], to: [620, 397], bow: -60 }, { t0: 1.9, t1: 2.7, from: [620, 397], to: [620, 605], bow: 40 }, { t0: 3.05, t1: 3.6, from: [620, 605], to: [880, 1010], bow: 30 }];
  const shots = ['phone-bio.jpg', 'phone-quiz-1.jpg', 'phone-quiz-2.jpg', 'phone-quiz-result.jpg'];
  return (
    <>
      <Stage cam={cam}>
        <div style={{ position: 'absolute', left: 420, top: 100, width: 400, height: 866, borderRadius: 54, background: B.ink, padding: 12, boxShadow: '0 50px 100px -40px rgba(20,19,15,0.6)' }}>
          <div style={{ position: 'relative', width: 376, height: 842, borderRadius: 44, overflow: 'hidden', background: '#fff' }}>
            {shots.map((s, i) => { const k = i === 0 ? 1 : arrive(t, at[i], 0.32); return <Img key={s} src={staticFile(`img/${s}`)} style={{ position: 'absolute', left: (1 - k) * 376, top: 0, width: 376, display: k > 0 ? 'block' : 'none' }} />; })}
          </div>
        </div>
        <div style={{ position: 'absolute', left: 420, top: 52, width: 400, textAlign: 'center', fontFamily: FONT, fontSize: 21, fontWeight: 600, color: B.muted }}>{t < done ? 'A follower taps the link in your bio' : 'They finish the quiz and see their result'}</div>
        <div style={{ ...card, position: 'absolute', left: 930, top: 190, width: 720, height: 700, padding: 30, fontFamily: FONT, opacity: arrive(t, 4.8, 0.5) }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><div style={{ fontSize: 30, fontWeight: 700, color: B.ink }}>Leads</div><div style={{ fontSize: 20, color: B.muted }}>From “What kind of buyer are you?”</div></div>
          <div style={{ display: 'grid', gap: 14, marginTop: 24 }}>
            {LEADS.map((l, i) => (
              <div key={l.n} style={{ display: 'flex', gap: 18, alignItems: 'center', padding: 16, border: `1px solid ${B.line}`, borderRadius: 18, ...rise(t, 5.44 + i * 0.32, 26) }}>
                <Avatar text={l.i} size={58} />
                <div style={{ flex: 1, display: 'grid', gap: 2 }}><b style={{ fontSize: 23, color: B.ink }}>{l.n}</b><span style={{ fontSize: 19, color: B.muted }}>{l.h} · Buyer quiz</span></div>
                <span style={{ padding: '7px 14px', borderRadius: 999, background: B.warm, color: '#8f4a12', fontSize: 18, fontWeight: 650 }}>{l.r}</span>
              </div>
            ))}
          </div>
        </div>
      </Stage>
      <Cursor t={t} moves={moves} clicks={[tap, tap2]} cam={cam} />
    </>
  );
};

// ---------- beat 8: answer every lead, then the payoff ----------
const Replies: React.FC<{ t: number }> = ({ t }) => {
  const click = 2.3, sentAt = click + 0.1, board = 4.2;
  const cam = camera(t, [{ t: 0, x: 960, y: 540, s: 1.06 }, { t: 2.0, d: 0.8, x: 1010, y: 640, s: 1.34 }, { t: 3.4, d: 0.7, x: 960, y: 540, s: 1.06 }]);
  const moves: Move[] = [{ t0: 1.0, t1: 2.0, from: [1990, 900], to: [1148, 790], bow: 50 }, { t0: 2.6, t1: 3.2, from: [1148, 790], to: [1500, 940], bow: 30 }];
  const swap = tween(t, board - 0.4, board - 0.05);
  const tiles = [{ k: '4', l: 'posts scheduled', s: 'Three posts and a story, at the times you approved' }, { k: '4', l: 'new leads', s: 'Each with their answers and the result they got' }, { k: '1', l: 'reply sent', s: 'Drafted from the listing facts, sent on your yes' }];
  return (
    <>
      <Stage cam={cam}>
        <div style={{ opacity: 1 - swap, transform: `translateY(${-30 * swap}px)` }}>
          <div style={{ position: 'absolute', left: 330, top: 110, fontFamily: FONT, fontSize: 44, fontWeight: 700, letterSpacing: -1.4, color: B.ink }}>Reply drafts</div>
          <div style={{ ...card, position: 'absolute', left: 330, top: 190, width: 920, height: 700, padding: 32, fontFamily: FONT }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}><Avatar text="DO" size={60} /><div style={{ flex: 1 }}><div style={{ fontSize: 26, fontWeight: 700, color: B.ink }}>@d.okafor</div><div style={{ fontSize: 19, color: B.muted }}>Instagram DM · Question</div></div><Chip on={t >= sentAt} onText="Sent" offText="Needs review" /></div>
            <div style={{ fontSize: 20, fontWeight: 700, color: B.ink, margin: '26px 0 10px' }}>Their message</div>
            <div style={{ padding: '16px 20px', borderRadius: 14, background: B.warm, fontSize: 22, color: B.text }}>How many bedrooms does it have, and is there a garage?</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: B.ink, margin: '26px 0 10px' }}>Your reply <span style={{ fontWeight: 500, color: B.muted }}>· drafted by Shebly from the listing</span></div>
            <div style={{ padding: '18px 20px', borderRadius: 14, border: `1px solid ${B.line}`, fontSize: 22, lineHeight: 1.45, color: B.text, minHeight: 130 }}>Hi there! The home at 2418 Juniper Lane has 4 bedrooms and a two-car garage. Let me know if you'd like to see it!</div>
            <div style={{ position: 'absolute', left: 32, right: 32, bottom: 30, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 10 }}>{['Shorter', 'Warmer', 'Regenerate'].map((x) => <span key={x} style={{ padding: '10px 18px', borderRadius: 999, border: `1px solid ${B.line}`, fontSize: 19, color: B.text }}>{x}</span>)}</div>
              <span style={{ padding: '16px 30px', borderRadius: 999, background: t >= sentAt ? '#1d6b47' : B.ink, color: '#fff', fontSize: 22, fontWeight: 700, transform: `scale(${t >= click && t < sentAt ? 0.96 : 1})` }}>{t >= sentAt ? 'Sent' : 'Approve & send'}</span>
            </div>
          </div>
          <div style={{ ...card, position: 'absolute', left: 1290, top: 190, width: 310, padding: 22, fontFamily: FONT }}>
            <div style={{ fontSize: 21, fontWeight: 700, color: B.ink }}>About</div>
            <Img src={staticFile('img/house.jpg')} style={{ width: 266, height: 170, objectFit: 'cover', borderRadius: 14, marginTop: 14 }} />
            <div style={{ fontSize: 21, fontWeight: 700, color: B.ink, marginTop: 14 }}>2418 Juniper Lane</div><div style={{ fontSize: 18, color: B.muted }}>4 bed · 3 bath · two-car garage</div>
          </div>
        </div>
        {t >= board - 0.05 && (
          <div style={{ position: 'absolute', left: 190, top: 250, width: 1540, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 28, fontFamily: FONT }}>
            {tiles.map((x, i) => (
              <div key={x.l} style={{ ...card, padding: 36, height: 470, ...rise(t, board + i * 0.16, 40, 0.4) }}>
                <div style={{ fontSize: 150, fontWeight: 600, letterSpacing: -7, color: B.ink, lineHeight: 1 }}>{x.k}</div>
                <div style={{ fontSize: 40, fontWeight: 650, letterSpacing: -1.2, color: B.ink, marginTop: 8 }}>{x.l}</div>
                <div style={{ fontSize: 23, color: B.muted, marginTop: 14, lineHeight: 1.4 }}>{x.s}</div>
                <div style={{ display: 'flex', gap: 10, marginTop: 26 }}>
                  {i === 0 && ['post1.jpg', 'post2.jpg', 'post3.jpg', 'story.jpg'].map((p) => <Img key={p} src={staticFile(`img/${p}`)} style={{ width: 70, height: 88, borderRadius: 10, objectFit: 'cover' }} />)}
                  {i === 1 && LEADS.map((l) => <Avatar key={l.i} text={l.i} size={64} />)}
                  {i === 2 && <Chip on onText="Sent to @d.okafor" />}
                </div>
              </div>
            ))}
          </div>
        )}
      </Stage>
      {t < board && <Cursor t={t} moves={moves} clicks={[click]} cam={cam} />}
    </>
  );
};

// ---------- close ----------
const Close: React.FC<{ t: number }> = ({ t }) => (
  <AbsoluteFill style={{ background: `radial-gradient(80% 70% at 50% 112%, rgba(242,165,74,0.55), transparent 60%), linear-gradient(170deg, #173a30, #0d221c)`, alignItems: 'center', justifyContent: 'center', fontFamily: FONT, color: '#fff' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 46, fontWeight: 700, letterSpacing: -1.4, ...rise(t, 0.05, 24) }}><span style={{ width: 72, height: 72, borderRadius: 20, background: '#fff', color: B.ink, display: 'grid', placeItems: 'center', fontSize: 38 }}>R</span>RealtorOS</div>
    <div style={{ fontSize: 100, fontWeight: 600, letterSpacing: -4.4, lineHeight: 1.02, textAlign: 'center', marginTop: 44, ...rise(t, 0.3, 34) }}>Every listing, <span style={{ fontFamily: SERIF, fontStyle: 'italic', fontWeight: 400, color: '#ffd9a8', letterSpacing: -1.5 }}>posted.</span><br />Every lead, <span style={{ fontFamily: SERIF, fontStyle: 'italic', fontWeight: 400, color: '#ffd9a8', letterSpacing: -1.5 }}>answered.</span></div>
    <div style={{ marginTop: 56, padding: '22px 44px', borderRadius: 999, background: '#fff', color: B.ink, fontSize: 32, fontWeight: 700, ...rise(t, 0.9, 20) }}>Start free</div>
  </AbsoluteFill>
);

// ---------- the timeline ----------
export const BEATS = [
  // Cut to the music's measured bass hits (see STORYBOARD.md): each words beat, the imported listing, the approval,
  // the first lead, the recap board and the logo land on one.
  { id: 'hook', len: 3.85 }, { id: 't1', len: 2.35 }, { id: 'paste', len: 8.33 }, { id: 't2', len: 2.54 }, { id: 'review', len: 6.2 },
  { id: 't3', len: 2.0 }, { id: 'magnet', len: 7.88 }, { id: 't4', len: 1.56 }, { id: 'replies', len: 8.17 }, { id: 'close', len: 4.2 },
] as const;
export const TOTAL = BEATS.reduce((n, b) => n + b.len, 0);
export const startOf = (id: string) => { let s = 0; for (const b of BEATS) { if (b.id === id) return s; s += b.len; } return 0; };

export const ProductFilm: React.FC<{ music?: boolean }> = ({ music = true }) => {
  const frame = useCurrentFrame(), { fps } = useVideoConfig();
  const T = frame / fps;
  let s = 0, beat: (typeof BEATS)[number] = BEATS[0];
  for (const b of BEATS) { if (T < s + b.len || b === BEATS[BEATS.length - 1]) { beat = b; break; } s += b.len; }
  const t = T - s;
  // a short dip between beats, only at beat changes
  const edge = Math.min(tween(t, 0, 0.2, 0, 1, out), beat.id === 'close' ? 1 : tween(t, beat.len - 0.16, beat.len, 1, 0));
  const scene = beat.id === 'hook' ? <Hook t={t} /> : beat.id === 't1' ? <Type t={t} len={beat.len} a="Paste a" b="listing." /> : beat.id === 'paste' ? <Paste t={t} />
    : beat.id === 't2' ? <Type t={t} len={beat.len} a="Approve" b="once." /> : beat.id === 'review' ? <Review t={t} />
    : beat.id === 't3' ? <Type t={t} len={beat.len} a="Turn followers" b="into leads." /> : beat.id === 'magnet' ? <Magnet t={t} />
    : beat.id === 't4' ? <Type t={t} len={beat.len} a="Answer" b="every one." /> : beat.id === 'replies' ? <Replies t={t} /> : <Close t={t} />;
  // The bed: in quickly at the top, out under the final hold.
  const volume = (f: number) => { const at = f / fps; return 0.9 * Math.min(1, at / 0.12) * Math.max(0, Math.min(1, (TOTAL - 0.2 - at) / 1.6)); };
  return <AbsoluteFill style={{ background: B.paper }}><AbsoluteFill style={{ opacity: beat.id === 'hook' && t < 0.2 ? 1 : edge }}>{scene}</AbsoluteFill>{music && <Audio src={staticFile('audio/music.wav')} volume={volume} />}</AbsoluteFill>;
};

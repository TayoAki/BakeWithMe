import { useEffect, useMemo, useState } from 'react';
import { crm } from '../api/http';
import type { StudioOverview } from '../api/studioMock';
import {
  EMPTY_FILTER, KINDS, MODES, SHOTS, batchItems, checkPost, defaultMode, parseHooks, searchMedia, spread,
  type BatchSpec, type Format, type MediaFilter, type MediaItem, type Slide, type StudioPost, type ThemeRow,
} from '../api/studio';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { Btn, Card, Chip, Empty } from '../ui/kit';
import { ChannelDots, PDot, Phone, Thumb, big, fmtDay, fmtHour, fmtWhen } from '../ui/studio';

type Tab = 'planner' | 'library' | 'batch' | 'ideas';
const TABS: [Tab, string][] = [['planner', 'Planner'], ['library', 'Media library'], ['batch', 'Batch trial reels'], ['ideas', 'Ideas from your DMs']];
const FORMAT_LABEL: Record<Format, string> = { post: 'Post', carousel: 'Carousel', reel: 'Reel', story: 'Story' };
const run = async <T,>(fn: () => Promise<T>, ok?: string) => { try { const v = await fn(); if (ok) toast(ok); return v; } catch (e) { toast((e as Error).message, 'err'); return undefined; } };

// A draft handed from one tab to the composer (an idea, a carousel, a photo from the library).
let handoff: Partial<StudioPost> | null = null;
export function openComposer(seed: Partial<StudioPost>) { handoff = seed; go('/content/compose/new'); }

export function Content({ tab: initial, arg }: { tab?: string; arg?: string }) {
  const o = useQuery(() => crm.studio.overview());
  if (!o) return <div className="page"><div className="boot">Loading…</div></div>;
  if (initial === 'compose') return <Composer o={o} id={arg ?? 'new'} key={arg ?? 'new'} />;
  const tab = (TABS.some(t => t[0] === initial) ? initial : 'planner') as Tab;
  return (
    <div className="page studio">
      <header className="page-head">
        <h1>Content</h1>
        <span className="muted">Plan, batch and post to every account from one place</span>
        <span className="grow" />
        <Btn kind="primary" onClick={() => openComposer({})}>New post</Btn>
      </header>
      <div className="tabs" role="tablist" aria-label="Content sections">
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(`/content/${k}`)}>{label}{k === 'library' && o.tagging > 0 ? <span className="cnt">{o.tagging}</span> : null}</button>)}
      </div>
      {tab === 'planner' && <Planner o={o} />}
      {tab === 'library' && <Library o={o} />}
      {tab === 'batch' && <Batch o={o} />}
      {tab === 'ideas' && <Ideas o={o} />}
    </div>
  );
}

// ---------------- Planner
function Planner({ o }: { o: StudioOverview }) {
  const now = useNow();
  const [week, setWeek] = useState(0);
  const [ch, setCh] = useState('');
  const [sort, setSort] = useState<'new' | 'views'>('new');
  const start = new Date(now); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() + week * 7);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86400_000).toISOString().slice(0, 10));
  const media = (id: string) => o.media.find(m => m.id === id);
  const show = (p: StudioPost) => !ch || p.targets.some(t => t.channel_id === ch);
  const upcoming = o.posts.filter(p => p.status === 'scheduled' && show(p));
  const drafts = o.posts.filter(p => p.status === 'draft');
  const done = o.posts.filter(p => (p.status === 'published' || p.status === 'sent_to_inbox') && show(p)).sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''));
  const byViews = [...done].sort((a, b) => (b.stats?.views ?? 0) - (a.stats?.views ?? 0));
  const top = byViews[0];
  const rows = sort === 'views' ? byViews : done;
  const today = days[0];
  const todayCount = o.posts.filter(p => p.status === 'scheduled' && p.scheduled_at?.slice(0, 10) === new Date(now).toISOString().slice(0, 10)).length;
  const trial = upcoming.filter(p => p.targets.some(t => t.mode === 'trial_reel' || t.mode === 'reel_and_trial')).length;
  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="small muted">Going out today</span><strong>{todayCount}</strong><span className="small muted">{upcoming.length} scheduled in total</span></div>
        <div className="kpi"><span className="small muted">Trial reels queued</span><strong>{trial}</strong><span className="small muted">Shown to non-followers first</span></div>
        <div className="kpi"><span className="small muted">Views, last 30 days</span><strong>{big(done.filter(p => now - Date.parse(p.published_at!) < 30 * 86400_000).reduce((a, p) => a + (p.stats?.views ?? 0), 0))}</strong><span className="small muted">{done.length} posts published</span></div>
        <div className="kpi"><span className="small muted">Leads from posts</span><strong>{done.reduce((a, p) => a + (p.stats?.leads ?? 0), 0)}</strong><span className="small muted">People who DMed or commented a keyword</span></div>
      </div>
      <div className="toolbar">
        <div className="row gap-sm">
          <Btn size="sm" onClick={() => setWeek(w => w - 1)} aria-label="Previous week">‹</Btn>
          <strong>{fmtDay(days[0])} to {fmtDay(days[6])}</strong>
          <Btn size="sm" onClick={() => setWeek(w => w + 1)} aria-label="Next week">›</Btn>
          {week !== 0 && <Btn size="sm" kind="ghost" onClick={() => setWeek(0)}>This week</Btn>}
        </div>
        <span className="grow" />
        <select aria-label="Account" value={ch} onChange={e => setCh(e.target.value)}>
          <option value="">All accounts</option>
          {o.channels.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </div>
      <div className="cal" role="grid" aria-label="Week plan">
        {days.map(d => {
          const ps = o.posts.filter(p => (p.status === 'scheduled' ? p.scheduled_at : p.published_at)?.slice(0, 10) === d && p.status !== 'draft' && show(p)).sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? ''));
          return (
            <div key={d} className={`cal-day ${d === today && week === 0 ? 'is-today' : ''}`} role="gridcell">
              <header><strong>{fmtDay(d + 'T12:00:00Z').split(',')[0]}</strong> <span className="muted small">{fmtDay(d + 'T12:00:00Z').split(', ')[1]}</span>{ps.length > 0 && <span className="cnt">{ps.length}</span>}</header>
              <ul>
                {ps.slice(0, 6).map(p => (
                  <li key={p.id}>
                    <button className={`cal-post st-${p.status}`} onClick={() => go(`/content/compose/${p.id}`)} title={p.caption}>
                      <Thumb m={media(p.media_ids[0])} size="sm" />
                      <span className="grow">
                        <span className="small num">{fmtHour((p.scheduled_at ?? p.published_at)!)}</span>
                        <span className="small ellip block">{p.overlay ? p.overlay[0] : p.caption || 'No caption'}</span>
                        <ChannelDots ids={p.targets.map(t => t.channel_id)} channels={o.channels} />
                      </span>
                    </button>
                  </li>
                ))}
                {ps.length > 6 && <li className="small muted">+{ps.length - 6} more</li>}
              </ul>
            </div>
          );
        })}
      </div>
      {drafts.length > 0 && (
        <Card title={`Drafts · ${drafts.length}`}>
          <ul className="list">{drafts.map(p => <li key={p.id} className="row gap-sm"><Thumb m={media(p.media_ids[0])} size="sm" fit="1:1" /><span className="grow ellip">{p.caption || `${FORMAT_LABEL[p.format]} draft`}</span><Btn size="sm" onClick={() => go(`/content/compose/${p.id}`)}>Open</Btn></li>)}</ul>
        </Card>
      )}
      <Card title="How your posts did" action={<div className="chips"><Chip on={sort === 'new'} onClick={() => setSort('new')}>Newest</Chip><Chip on={sort === 'views'} onClick={() => setSort('views')}>Most views</Chip></div>}>
        {done.length === 0 ? <Empty title="Nothing published yet" /> : (
          <div className="table-wrap">
            <table className="t mini perf">
              <thead><tr><th>Post</th><th>Where</th><th>Published</th><th className="num">Views</th><th className="num">Shares</th><th className="num">Follows</th><th className="num">Leads</th></tr></thead>
              <tbody>
                {rows.slice(0, 12).map(p => (
                  <tr key={p.id} className={p === top ? 'on' : ''}>
                    <td><span className="row gap-sm"><Thumb m={media(p.media_ids[0])} size="sm" fit="1:1" />{p === top && <span className="badge okay">Top</span>}<span className="ellip" style={{ maxWidth: 320 }}>{p.caption}</span>{p.targets.some(t => t.mode === 'trial_reel') && <span className="badge muted">Trial</span>}</span></td>
                    <td><ChannelDots ids={p.targets.map(t => t.channel_id)} channels={o.channels} />{p.status === 'sent_to_inbox' && <span className="small muted block">In TikTok inbox</span>}</td>
                    <td className="small">{fmtWhen(p.published_at!)}</td>
                    <td className="num">{p.stats ? big(p.stats.views) : '-'}</td>
                    <td className="num">{p.stats ? big(p.stats.shares) : '-'}</td>
                    <td className="num">{p.stats ? big(p.stats.follows) : '-'}</td>
                    <td className="num">{p.stats?.leads ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

// ---------------- Media library
function Library({ o, pick, onPick, only }: { o: StudioOverview; pick?: string[]; onPick?: (m: MediaItem) => void; only?: 'video' }) {
  const [f, setF] = useState<MediaFilter>({ ...EMPTY_FILTER, type: only ?? '' });
  const [sel, setSel] = useState<string | null>(null);
  const items = searchMedia(o.media, f);
  const m = o.media.find(x => x.id === sel);
  const set = (k: keyof MediaFilter, v: string) => setF(x => ({ ...x, [k]: v }));
  return (
    <div className={onPick ? 'lib picker' : 'lib'}>
      <div className="toolbar lib-filters">
        <input className="search" aria-label="Search media" placeholder='Try "vertical croissant b-roll" or "selfie unused"' value={f.q} onChange={e => set('q', e.target.value)} />
        <select aria-label="Photo or video" value={f.type} onChange={e => set('type', e.target.value)} disabled={!!only}><option value="">Photo or video</option><option value="photo">Photos</option><option value="video">Videos</option></select>
        <select aria-label="Shot type" value={f.shot} onChange={e => set('shot', e.target.value)}><option value="">Any shot</option>{SHOTS.map(s => <option key={s}>{s}</option>)}</select>
        <select aria-label="Content type" value={f.kind} onChange={e => set('kind', e.target.value)}><option value="">Any content</option>{KINDS.map(s => <option key={s}>{s}</option>)}</select>
        <select aria-label="Orientation" value={f.orientation} onChange={e => set('orientation', e.target.value)}><option value="">Any shape</option><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option><option value="square">Square</option></select>
        <select aria-label="Who's in it" value={f.person} onChange={e => set('person', e.target.value)}><option value="">Anyone</option>{o.people.map(s => <option key={s}>{s}</option>)}</select>
        <select aria-label="Location" value={f.location} onChange={e => set('location', e.target.value)}><option value="">Anywhere</option>{o.locations.map(s => <option key={s}>{s}</option>)}</select>
        <div className="chips">
          <Chip on={f.used === 'unused'} onClick={() => set('used', f.used === 'unused' ? '' : 'unused')}>Not used yet</Chip>
          <Chip on={f.used === 'used'} onClick={() => set('used', f.used === 'used' ? '' : 'used')}>Used</Chip>
        </div>
        {!onPick && <><span className="grow" /><Btn onClick={() => run(() => crm.studio.importFolder(), 'Found 4 new files in iCloud Drive/Content/Inbox. Tagging them now.')}>Check the inbox folder</Btn></>}
      </div>
      <p className="small muted">{items.length} of {o.media.length} files{f.q || Object.values(f).some(Boolean) ? <> · <button className="link" onClick={() => setF({ ...EMPTY_FILTER, type: only ?? '' })}>Clear</button></> : null}. Every new file is tagged for activity, shot type, people, place and shape.</p>
      <div className={m && !onPick ? 'lib-split' : ''}>
        {items.length === 0 ? <Empty title="No files match">Try fewer words or clear a filter.</Empty> : (
          <ul className="mgrid">
            {items.map(x => (
              <li key={x.id}>
                <button className={`mcard ${sel === x.id || pick?.includes(x.id) ? 'on' : ''}`} aria-pressed={pick ? pick.includes(x.id) : sel === x.id} onClick={() => onPick ? onPick(x) : setSel(sel === x.id ? null : x.id)}>
                  <Thumb m={x} />
                  <span className="mcap">
                    <span className="small ellip block"><strong>{x.tags?.activity ?? x.name}</strong></span>
                    <span className="small muted">{x.tags ? `${x.tags.shot} · ${x.orientation}` : 'Looking at it…'}{x.used_in.length ? ' · used' : ''}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {m && !onPick && <MediaDetail m={m} o={o} onClose={() => setSel(null)} />}
      </div>
    </div>
  );
}

function MediaDetail({ m, o, onClose }: { m: MediaItem; o: StudioOverview; onClose: () => void }) {
  const t = m.tags;
  const posts = o.posts.filter(p => m.used_in.includes(p.id));
  return (
    <aside className="card mdetail" aria-label="File details">
      <header><h3 className="ellip">{t?.activity ?? m.name}</h3><button className="icon-btn" aria-label="Close" onClick={onClose}>×</button></header>
      <Thumb m={m} size="lg" />
      {!t ? <p className="muted">Still tagging this file…</p> : (
        <>
          <p className="small">{t.description}</p>
          <dl className="kv">
            <dt>Activity</dt><dd><input aria-label="Activity" defaultValue={t.activity} onBlur={e => e.target.value !== t.activity && run(() => crm.studio.retag(m.id, { activity: e.target.value }), 'Saved')} /></dd>
            <dt>Shot</dt><dd><select aria-label="Shot" value={t.shot} onChange={e => run(() => crm.studio.retag(m.id, { shot: e.target.value as typeof t.shot }))}>{SHOTS.map(s => <option key={s}>{s}</option>)}</select></dd>
            <dt>Content</dt><dd><select aria-label="Content" value={t.kind} onChange={e => run(() => crm.studio.retag(m.id, { kind: e.target.value as typeof t.kind }))}>{KINDS.map(s => <option key={s}>{s}</option>)}</select></dd>
            <dt>Who</dt><dd>{t.people.join(', ') || 'Nobody'}</dd>
            <dt>Where</dt><dd>{t.location}</dd>
            <dt>Type</dt><dd>{m.type === 'video' ? `Video, ${m.duration_s}s` : 'Photo'}, {m.orientation}</dd>
            <dt>File</dt><dd className="small mono ellip" title={`${m.folder}/${m.name}`}>{m.folder}/{m.name}</dd>
            <dt>Tags by</dt><dd>{t.by === 'ai' ? 'AI (you can change any of them)' : 'You'}</dd>
          </dl>
        </>
      )}
      <div>
        <h4>Used in</h4>
        {posts.length ? <ul className="mini-list">{posts.slice(0, 4).map(p => <li key={p.id}><button className="link" onClick={() => go(`/content/compose/${p.id}`)}>{p.caption.slice(0, 40) || 'Post'}</button> <span className="small muted">{p.status}</span></li>)}</ul> : <p className="small muted">Not used yet</p>}
      </div>
      <div className="row gap-sm">
        <Btn kind="primary" disabled={!t} onClick={() => openComposer({ media_ids: [m.id], format: m.type === 'video' ? 'reel' : 'post' })}>Use in a post</Btn>
        <Btn kind="ghost" onClick={() => run(() => crm.studio.removeMedia(m.id), 'Removed from the library').then(onClose)}>Remove</Btn>
      </div>
    </aside>
  );
}

// ---------------- Composer
function Composer({ o, id }: { o: StudioOverview; id: string }) {
  const now = useNow();
  const { me } = useBoot();
  const existing = o.posts.find(p => p.id === id);
  const [p, setP] = useState<StudioPost>(() => {
    const blank: StudioPost = { id: '', created_at: '', status: 'draft', format: 'post', media_ids: [], caption: '', hashtags: [], hashtags_in_comment: false, first_comment: '', extra_comments: [], collaborators: [], user_tags: [], yt_title: '', targets: [{ channel_id: o.channels[0]?.id ?? '', mode: 'feed' }], scheduled_at: null, best_time: true, published_at: null, batch_id: null, overlay: null, slides: null, idea_id: null, error: null, stats: null };
    const seed = handoff; handoff = null;
    if (existing) return structuredClone(existing);
    const base = { ...blank, ...seed };
    return seed?.targets ? base : { ...base, targets: [{ channel_id: o.channels[0]?.id ?? '', mode: defaultMode('instagram', base.format) }] };
  });
  const [tags, setTags] = useState<string[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [customModes, setCustomModes] = useState(false);
  const [best, setBest] = useState<string | null>(null);
  const [when, setWhen] = useState<'best' | 'pick'>(p.best_time ? 'best' : 'pick');
  const [busy, setBusy] = useState(false);
  const ids = p.targets.map(t => t.channel_id).join(',');
  useEffect(() => { crm.studio.bestTime(ids ? ids.split(',') : []).then(setBest); }, [ids]);
  const locked = existing && existing.status !== 'draft' && existing.status !== 'scheduled';
  const chk = checkPost({ ...p, status: 'scheduled', best_time: when === 'best' }, o.channels, o.media, o.keywords.map(k => k.keyword));
  const up = (patch: Partial<StudioPost>) => setP(x => ({ ...x, ...patch }));
  const media = p.media_ids.map(i => o.media.find(m => m.id === i)).filter(Boolean) as MediaItem[];
  const toggleTarget = (cid: string, on: boolean) => {
    const c = o.channels.find(x => x.id === cid)!;
    up({ targets: on ? [...p.targets, { channel_id: cid, mode: defaultMode(c.platform, p.format) }] : p.targets.filter(t => t.channel_id !== cid) });
  };
  const setFormat = (f: Format) => setP(x => ({ ...x, format: f, targets: x.targets.map(t => ({ ...t, mode: defaultMode(o.channels.find(c => c.id === t.channel_id)!.platform, f) })) }));
  const save = async (action: 'draft' | 'schedule' | 'now') => {
    setBusy(true);
    const nid = await run(() => crm.studio.savePost({ ...p, best_time: when === 'best' }, action), action === 'draft' ? 'Draft saved' : action === 'now' ? 'Posting now' : 'Scheduled');
    setBusy(false);
    if (nid) go('/content/planner');
  };
  const kwRules = chk.keywords.map(k => ({ k, rule: o.keywords.find(r => r.keyword === k.toLowerCase()) }));
  const allTags = p.hashtags.map(h => '#' + h).join(' ');
  const first = o.channels.find(c => c.id === p.targets[0]?.channel_id);
  if (me.role === 'agent') return <div className="page narrow-page"><p className="note">Only owners and admins can create posts.</p></div>;
  return (
    <div className="page compose">
      <header className="page-head">
        <button className="link" onClick={() => go('/content/planner')}>‹ Content</button>
        <h1>{existing ? (locked ? 'Published post' : 'Edit post') : 'New post'}</h1>
        {p.batch_id && <span className="badge muted">From a trial reel batch</span>}
      </header>
      <div className="compose-grid">
        <div className="stack">
          <Card title="Format">
            <div className="chips" role="radiogroup" aria-label="Format">{(Object.keys(FORMAT_LABEL) as Format[]).map(f => <Chip key={f} on={p.format === f} onClick={() => !locked && setFormat(f)}>{FORMAT_LABEL[f]}</Chip>)}</div>
            <div className="row gap-sm wrap">
              {media.map(m => <span key={m.id} className="mpick"><Thumb m={m} size="sm" />{!locked && <button className="icon-btn" aria-label="Remove file" onClick={() => up({ media_ids: p.media_ids.filter(x => x !== m.id) })}>×</button>}</span>)}
              {!locked && <Btn size="sm" onClick={() => setPicking(v => !v)}>{picking ? 'Done picking' : media.length ? 'Add or change files' : 'Pick from the library'}</Btn>}
            </div>
            {picking && <Library o={o} pick={p.media_ids} only={p.format === 'reel' ? 'video' : undefined} onPick={m => up({ media_ids: p.media_ids.includes(m.id) ? p.media_ids.filter(x => x !== m.id) : p.format === 'carousel' ? [...p.media_ids, m.id] : [m.id] })} />}
          </Card>
          <Card title="Where it goes">
            <ul className="list targets">
              {o.channels.map(c => {
                const t = p.targets.find(x => x.channel_id === c.id);
                return (
                  <li key={c.id} className="row gap-sm wrap">
                    <label className="check grow"><input type="checkbox" disabled={!c.connected || !!locked} checked={!!t} onChange={e => toggleTarget(c.id, e.target.checked)} /><PDot p={c.platform} /> {c.label}{!c.connected && <span className="badge muted">Not connected</span>}</label>
                    {t && !customModes && <span className="small muted">{MODES[c.platform].find(m => m.mode === t.mode)?.label}</span>}
                    {t && customModes && (
                      <select aria-label={`How to post to ${c.label}`} value={t.mode} disabled={!!locked} onChange={e => up({ targets: p.targets.map(x => x.channel_id === c.id ? { ...x, mode: e.target.value as typeof t.mode } : x) })}>
                        {MODES[c.platform].map(m => <option key={m.mode} value={m.mode}>{m.label}</option>)}
                      </select>
                    )}
                    {(t || !c.connected) && c.note && <p className="small muted span-all">{c.note}</p>}
                    {t && (t.mode === 'trial_reel' || t.mode === 'reel_and_trial') && <p className="small muted span-all">Trial reels go to people who don't follow you first. If one does well, Instagram can share it with your followers too.</p>}
                  </li>
                );
              })}
            </ul>
            {!locked && p.targets.length > 0 && <p className="small muted">{customModes ? 'Pick how it posts on each one.' : `We picked the usual way to post a ${FORMAT_LABEL[p.format].toLowerCase()} on each.`} <button className="link small" onClick={() => { if (customModes) setFormat(p.format); setCustomModes(c => !c); }} aria-expanded={customModes}>{customModes ? 'Use the usual way' : 'Change how it posts'}</button></p>}
            {p.targets.some(t => t.channel_id === 'ch_yt') && <label>YouTube title<input value={p.yt_title} maxLength={100} onChange={e => up({ yt_title: e.target.value })} placeholder="Short and searchable" /></label>}
          </Card>
          <Card title="Caption" action={<span className="small muted">{p.caption.length} / 2,200</span>}>
            <textarea aria-label="Caption" rows={5} value={p.caption} disabled={!!locked} onChange={e => up({ caption: e.target.value })} placeholder="Write the caption. Put the call to action in the first line." />
            <div className="row gap-sm wrap">
              <Btn size="sm" disabled={!p.caption.trim() || !!locked} onClick={async () => setTags(await crm.studio.hashtags(p.caption, p.hashtags))}>Suggest hashtags</Btn>
              <label className="check small"><input type="checkbox" checked={p.hashtags_in_comment} disabled={!!locked} onChange={e => up({ hashtags_in_comment: e.target.checked })} /> Put the hashtags in a comment instead</label>
            </div>
            {tags && <div className="chips" aria-label="Suggested hashtags">{tags.map(h => <Chip key={h} onClick={() => { up({ hashtags: [...p.hashtags, h] }); setTags(tags.filter(x => x !== h)); }}>+ #{h}</Chip>)}{tags.length > 1 && <Btn size="sm" kind="ghost" onClick={() => { up({ hashtags: [...p.hashtags, ...tags] }); setTags([]); }}>Add all</Btn>}</div>}
            {p.hashtags.length > 0 && <div className="tags">{p.hashtags.map(h => <span className="tag" key={h}>#{h}<button aria-label={`Remove #${h}`} onClick={() => up({ hashtags: p.hashtags.filter(x => x !== h) })}>×</button></span>)}</div>}
          </Card>
          <Card title="Comments you post on it">
            <label>First comment<input value={p.first_comment} disabled={!!locked} onChange={e => up({ first_comment: e.target.value })} placeholder={'e.g. Comment MENU and we\'ll DM you prices'} /></label>
            {kwRules.map(({ k, rule }) => rule
              ? <p key={k} className="issue ok small">"{k}" comments get answered by <button className="link" onClick={() => go(`/automations/${rule.automation_id}`)}>{rule.name}</button>. It will watch this post as soon as it goes live.</p>
              : <p key={k} className="issue warning small">Nobody answers "{k}" automatically yet. <button className="link" onClick={() => go('/automations/new/comment')}>Make a comment to DM flow</button></p>)}
            {p.extra_comments.map((c, i) => (
              <div key={i} className="row gap-sm">
                <input className="grow" aria-label={`Comment ${i + 2}`} value={c.text} onChange={e => up({ extra_comments: p.extra_comments.map((x, j) => j === i ? { ...x, text: e.target.value } : x) })} placeholder="e.g. 📸 by @photographer" />
                <select aria-label={`When to post comment ${i + 2}`} value={c.delay_min} onChange={e => up({ extra_comments: p.extra_comments.map((x, j) => j === i ? { ...x, delay_min: Number(e.target.value) } : x) })}>
                  {[2, 5, 10, 30, 60].map(m => <option key={m} value={m}>{m} min later</option>)}
                </select>
                <button className="icon-btn" aria-label="Remove comment" onClick={() => up({ extra_comments: p.extra_comments.filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            {p.extra_comments.length < 2 && !locked && <div><Btn size="sm" onClick={() => up({ extra_comments: [...p.extra_comments, { text: '', delay_min: 10 }] })}>Add another comment</Btn></div>}
            <div className="gform">
              <label>Tag people in the photo<input value={p.user_tags.join(', ')} onChange={e => up({ user_tags: e.target.value.split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean) })} placeholder="@lena.bakes" /></label>
              <label>Invite collaborators<input value={p.collaborators.join(', ')} onChange={e => up({ collaborators: e.target.value.split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean).slice(0, 3) })} placeholder="Up to 3 accounts" /></label>
            </div>
          </Card>
          {!locked && (
            <Card title="When">
              <label className="check"><input type="radio" name="when" checked={when === 'best'} onChange={() => setWhen('best')} /> Best time for this account{best && <strong>: {fmtWhen(best)}</strong>}</label>
              <p className="small muted" style={{ marginLeft: 26 }}>Picked from when your past posts on {first?.label ?? 'this account'} got the most views.</p>
              <label className="check"><input type="radio" name="when" checked={when === 'pick'} onChange={() => setWhen('pick')} /> Pick a time (UTC)</label>
              {when === 'pick' && <input type="datetime-local" aria-label="Post time" value={p.scheduled_at ? p.scheduled_at.slice(0, 16) : ''} min={new Date(now).toISOString().slice(0, 16)} onChange={e => up({ scheduled_at: e.target.value ? new Date(e.target.value + ':00Z').toISOString() : null })} />}
            </Card>
          )}
          {(chk.errors.length > 0 || chk.warnings.length > 0) && !locked && (
            <ul className="mini-list">{chk.errors.map(e => <li key={e} className="issue error small">{e}</li>)}{chk.warnings.map(e => <li key={e} className="issue warning small">{e}</li>)}</ul>
          )}
          {!locked ? (
            <div className="row gap-sm sticky-actions">
              <Btn kind="primary" disabled={busy || chk.errors.filter(e => !e.startsWith('Pick a time')).length > 0 || (when === 'pick' && !p.scheduled_at)} onClick={() => save('schedule')}>Schedule</Btn>
              <Btn disabled={busy || chk.errors.filter(e => !e.startsWith('Pick a time')).length > 0} onClick={() => save('now')}>Post now</Btn>
              <Btn kind="ghost" disabled={busy} onClick={() => save('draft')}>Save draft</Btn>
              <span className="grow" />
              {existing && <Btn kind="danger" onClick={() => run(() => crm.studio.deletePost(existing.id), 'Deleted').then(() => go('/content/planner'))}>Delete</Btn>}
            </div>
          ) : existing?.stats && (
            <Card title="Results"><div className="kpis">{(['views', 'likes', 'shares', 'saves', 'follows', 'leads'] as const).map(k => <div key={k} className="kpi"><span className="small muted">{k[0].toUpperCase() + k.slice(1)}</span><strong>{big(existing.stats![k])}</strong></div>)}</div></Card>
          )}
        </div>
        <div className="compose-preview">
          <Phone label="Preview" title={first ? <><PDot p={first.platform} /> Preview on {first.label}</> : 'Preview'}>
            <div className="igp-head"><span className="av" style={{ ['--c' as string]: '#E07B00', width: 28, height: 28, fontSize: 11 }}><span>YB</span></span><strong className="small">{first?.handle ?? 'yourbrand'}</strong>{p.collaborators.length > 0 && <span className="small"> and {p.collaborators.map(c => '@' + c).join(', ')}</span>}</div>
            {p.format === 'carousel' && p.slides ? <SlideView s={p.slides[0]} m={o.media.find(x => x.id === p.slides![0].media_id)} /> : <Thumb m={media[0]} overlay={p.overlay} size="lg" fit={p.format === 'reel' || p.format === 'story' ? '9:16' : '4:5'} />}
            {p.format === 'carousel' && media.length > 1 && <div className="dots" aria-hidden>{media.map((m, i) => <i key={m.id} className={i === 0 ? 'on' : ''} />)}</div>}
            <p className="small igp-cap"><strong>{first?.handle ?? 'yourbrand'}</strong> {p.caption || <span className="muted">Your caption shows here</span>}{!p.hashtags_in_comment && allTags && <span className="igp-tags"> {allTags}</span>}</p>
            {(p.first_comment || (p.hashtags_in_comment && allTags) || p.extra_comments.length > 0) && (
              <ul className="igp-cmts small">
                {p.first_comment && <li><strong>{first?.handle ?? 'yourbrand'}</strong> {p.first_comment}</li>}
                {p.hashtags_in_comment && allTags && <li><strong>{first?.handle ?? 'yourbrand'}</strong> <span className="igp-tags">{allTags}</span></li>}
                {p.extra_comments.filter(c => c.text).map((c, i) => <li key={i}><strong>{first?.handle ?? 'yourbrand'}</strong> {c.text} <span className="muted">· {c.delay_min}m later</span></li>)}
              </ul>
            )}
          </Phone>
        </div>
      </div>
    </div>
  );
}

// ---------------- Batch trial reels
function Batch({ o }: { o: StudioOverview }) {
  const now = useNow();
  const clips = o.media.filter(m => m.type === 'video' && m.tags);
  const igs = o.channels.filter(c => c.platform === 'instagram' && c.connected);
  const tomorrow = new Date(now + 86400_000).toISOString().slice(0, 10);
  const [picked, setPicked] = useState<string[]>(() => clips.filter(c => c.orientation === 'vertical' && c.tags?.shot === 'B-roll').slice(0, 5).map(c => c.id));
  const [hooks, setHooks] = useState("You asked if we deliver | yes, all of Brooklyn\nPOV: it's 4am at a bakery | and the croissants are ready\nGluten free that doesn't taste it | come try it Friday\nThe holiday box sells out every year | order by Dec 20");
  const [spec, setSpec] = useState({ pairing: 'every' as BatchSpec['pairing'], caption: '{hook}. Prices and the full menu in the comments', first_comment: "Comment MENU and we'll DM you prices", per_day: o.trial_per_day, start_day: tomorrow, channel_ids: igs.slice(0, 1).map(c => c.id), also_tiktok: false });
  const [filter, setFilter] = useState('');
  const full: BatchSpec = { ...spec, clip_ids: picked, hooks: parseHooks(hooks) };
  const items = batchItems(full);
  const plan = spread(items, spec.per_day, spec.start_day);
  const media = (id: string) => o.media.find(m => m.id === id);
  const shown = clips.filter(c => !filter || (c.tags?.activity ?? '').toLowerCase().includes(filter.toLowerCase()));
  const queued = o.posts.filter(p => p.batch_id && p.status === 'scheduled').length;
  return (
    <div className="batch-grid">
      <div className="stack">
        <div className="note"><strong>What's a trial reel?</strong> An Instagram reel shown to people who don't follow you yet, instead of your followers. It's a safe way to test many openings ("hooks") for the same message: post several, see which one new people watch, then use the winner. Pick clips, write hooks, and we spread them out over the next days.</div>
        <Card title={`1. Clips · ${picked.length} picked`} action={<input className="search" style={{ width: 180 }} aria-label="Filter clips" placeholder="Filter clips" value={filter} onChange={e => setFilter(e.target.value)} />}>
          <ul className="mgrid sm">
            {shown.map(c => (
              <li key={c.id}><button className={`mcard ${picked.includes(c.id) ? 'on' : ''}`} aria-pressed={picked.includes(c.id)} onClick={() => setPicked(x => x.includes(c.id) ? x.filter(y => y !== c.id) : [...x, c.id])}>
                <Thumb m={c} size="sm" /><span className="mcap small ellip">{c.tags?.activity}</span>
              </button></li>
            ))}
          </ul>
          {picked.some(id => media(id)?.orientation === 'horizontal') && <p className="issue warning small">Some clips are horizontal. They'll be cropped to 9:16.</p>}
        </Card>
        <Card title={`2. Hooks · ${full.hooks.length}`}>
          <textarea aria-label="Hooks" rows={6} value={hooks} onChange={e => setHooks(e.target.value)} />
          <p className="small muted">One hook per line. Text after | shows up 3 seconds in.</p>
          <div className="chips" role="radiogroup" aria-label="Pairing">
            <Chip on={spec.pairing === 'every'} onClick={() => setSpec({ ...spec, pairing: 'every' })}>Every hook on every clip ({full.hooks.length * picked.length})</Chip>
            <Chip on={spec.pairing === 'rotate'} onClick={() => setSpec({ ...spec, pairing: 'rotate' })}>One clip per hook ({Math.max(full.hooks.length, picked.length)})</Chip>
          </div>
          <p className="small muted">{spec.pairing === 'every' ? 'Best for finding the winning hook: each hook is tested on every clip.' : 'Best when you have lots of clips: each hook goes out once, on its own clip.'}</p>
        </Card>
        <Card title="3. Caption and schedule">
          <label>Caption<textarea rows={2} value={spec.caption} onChange={e => setSpec({ ...spec, caption: e.target.value })} /></label>
          <p className="small muted">{'{hook}'} is replaced with the hook text.</p>
          <label>First comment<input value={spec.first_comment} onChange={e => setSpec({ ...spec, first_comment: e.target.value })} /></label>
          <div className="gform">
            <label>Reels a day<input type="number" min={1} max={50} value={spec.per_day} onChange={e => setSpec({ ...spec, per_day: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} /></label>
            <label>Start on<input type="date" value={spec.start_day} min={new Date(now).toISOString().slice(0, 10)} onChange={e => setSpec({ ...spec, start_day: e.target.value })} /></label>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            {igs.map(c => <label key={c.id} className="check"><input type="checkbox" checked={spec.channel_ids.includes(c.id)} onChange={e => setSpec({ ...spec, channel_ids: e.target.checked ? [...spec.channel_ids, c.id] : spec.channel_ids.filter(x => x !== c.id) })} /><PDot p="instagram" /> {c.label} as trial reels</label>)}
            <label className="check"><input type="checkbox" checked={spec.also_tiktok} onChange={e => setSpec({ ...spec, also_tiktok: e.target.checked })} /><PDot p="tiktok" /> Also send each one to the TikTok inbox</label>
          </div>
          {spec.per_day > 12 && <p className="issue warning small">More than 12 a day from one account can look like spam to Instagram. Start lower and raise it once reach holds up.</p>}
        </Card>
      </div>
      <div className="stack batch-side">
        <Card title={`${plan.length} reels over ${plan.length ? Math.ceil(plan.length / spec.per_day) : 0} days`} action={queued ? <span className="small muted">{queued} already queued</span> : null}>
          {plan.length ? <p className="small muted">First {fmtWhen(plan[0].at)}, last {fmtWhen(plan[plan.length - 1].at)}. Times are spread from 9 AM to 9 PM UTC and the same hook never posts twice in one day.</p> : <p className="small muted">Pick clips and write at least one hook.</p>}
          <ul className="reelgrid">
            {plan.slice(0, 12).map((it, i) => <li key={i}><Thumb m={media(it.clip_id)} overlay={it.hook} size="md" fit="9:16" /><span className="small muted">{fmtDay(it.at).split(', ')[0]} {fmtHour(it.at)}</span></li>)}
          </ul>
          {plan.length > 12 && <p className="small muted">and {plan.length - 12} more</p>}
          <Btn kind="primary" disabled={!plan.length || !spec.channel_ids.length || plan.length > 300} onClick={async () => {
            const r = await run(() => crm.studio.scheduleBatch(full));
            if (r) { toast(`${r.count} trial reels scheduled, ${fmtDay(r.first)} to ${fmtDay(r.last)}`); go('/content/planner'); }
          }}>Schedule {plan.length} trial reels</Btn>
          {plan.length > 300 && <p className="issue error small">Keep a batch to 300 or fewer.</p>}
        </Card>
      </div>
    </div>
  );
}

// ---------------- Ideas from DMs + carousel maker
function Ideas({ o }: { o: StudioOverview }) {
  const [days, setDays] = useState(7);
  const rows = useQuery(() => crm.studio.research(days), [days]);
  const [car, setCar] = useState<{ title: string; slides: Slide[]; theme: string } | null>(null);
  const ORIGIN: Record<string, string> = { instagram_dm: 'IG DMs', instagram_comment: 'IG comments', facebook_dm: 'FB Messenger', facebook_comment: 'FB comments', tiktok_comment: 'TikTok comments' };
  const photos = (theme: ThemeRow | string) => {
    const words = (typeof theme === 'string' ? theme : theme.label).toLowerCase();
    const pool = o.media.filter(m => m.tags && m.type === 'photo');
    const scored = pool.map(m => ({ m, s: words.split(/\W+/).filter(w => w.length > 3 && (m.tags!.activity + ' ' + m.tags!.kind).toLowerCase().includes(w.slice(0, 5))).length + (m.used_in.length ? 0 : 0.5) })).sort((a, b) => b.s - a.s);
    return scored.map(x => x.m.id);
  };
  if (!rows) return <div className="boot">Loading…</div>;
  return (
    <>
      <div className="toolbar">
        <span>What people asked in your DMs and comments in the last</span>
        <div className="chips">{[7, 30].map(d => <Chip key={d} on={days === d} onClick={() => setDays(d)}>{d} days</Chip>)}</div>
        <span className="small muted">Instagram and Facebook messages and comments from the inbox, plus TikTok comments.</span>
      </div>
      {car && <CarouselMaker o={o} init={car} onClose={() => setCar(null)} />}
      {rows.length === 0 ? <Empty title="No questions yet" /> : (
        <div className="themes">
          {rows.map(t => {
            const trend = t.prev ? Math.round(((t.count - t.prev) / t.prev) * 100) : null;
            return (
              <Card key={t.key} title={<>{t.label} <span className="muted">· asked {t.count} times</span></>} action={trend !== null ? <span className={`badge ${trend > 0 ? 'okay' : 'muted'}`}>{trend > 0 ? '▲' : '▼'} {Math.abs(trend)}% vs the {days} days before</span> : <span className="badge okay">New</span>}>
                <div className="chips small">{Object.entries(t.by_origin).map(([k, n]) => <span key={k} className="badge muted">{ORIGIN[k]} {n}</span>)}</div>
                <ul className="quotes">{t.quotes.map((q, i) => <li key={i}><q>{q.text}</q> <span className="small muted">@{q.contact}</span></li>)}</ul>
                <h4>Make content that answers it</h4>
                <ul className="list">
                  {t.ideas.map(i => (
                    <li key={i.id} className="row gap-sm">
                      <span className="badge stage-qual">{FORMAT_LABEL[i.format]}</span>
                      <span className="grow"><strong className="small block">{i.title}</strong><span className="small muted">{i.hook}</span></span>
                      {i.slides
                        ? <Btn size="sm" onClick={() => { const ps = photos(t); setCar({ title: i.title, theme: t.label, slides: i.slides!.map((h, n) => ({ headline: h, body: '', media_id: ps[n % ps.length] ?? null })) }); scrollTo({ top: 0, behavior: 'smooth' }); }}>Make the carousel</Btn>
                        : <Btn size="sm" onClick={() => openComposer({ format: i.format, caption: i.hook.replace(' | ', '. '), overlay: i.format === 'reel' ? (i.hook.split(' | ').concat('').slice(0, 2) as [string, string]) : null, media_ids: o.media.filter(m => m.tags && (i.format === 'reel' ? m.type === 'video' && m.orientation === 'vertical' : true)).slice(0, 1).map(m => m.id), idea_id: i.id })}>Write it</Btn>}
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

function SlideView({ s, m, n, of }: { s: Slide; m: MediaItem | undefined; n?: number; of?: number }) {
  return (
    <div className="slide" style={m ? { background: `linear-gradient(160deg, ${m.colors[0]}, ${m.colors[1]})` } : undefined}>
      <div className="slide-txt"><strong>{s.headline}</strong>{s.body && <span>{s.body}</span>}</div>
      {n !== undefined && <span className="slide-n">{n}/{of}</span>}
    </div>
  );
}

function CarouselMaker({ o, init, onClose }: { o: StudioOverview; init: { title: string; slides: Slide[]; theme: string }; onClose: () => void }) {
  const [slides, setSlides] = useState<Slide[]>(init.slides);
  const [caption, setCaption] = useState(`${init.title}. Save this for later and send it to a friend who asked.`);
  const [pickFor, setPickFor] = useState<number | null>(null);
  const photos = useMemo(() => o.media.filter(m => m.tags && m.type === 'photo'), [o.media]);
  const edit = (i: number, patch: Partial<Slide>) => setSlides(s => s.map((x, j) => j === i ? { ...x, ...patch } : x));
  const move = (i: number, d: number) => setSlides(s => { const c = [...s]; const [x] = c.splice(i, 1); c.splice(Math.max(0, Math.min(c.length, i + d)), 0, x); return c; });
  return (
    <Card title={<>Carousel maker · <span className="muted">{init.title}</span></>} action={<button className="icon-btn" aria-label="Close carousel maker" onClick={onClose}>×</button>}>
      <ul className="slides-strip" aria-label="Slides">
        {slides.map((s, i) => (
          <li key={i}>
            <SlideView s={s} m={o.media.find(m => m.id === s.media_id)} n={i + 1} of={slides.length} />
            <input aria-label={`Slide ${i + 1} headline`} value={s.headline} onChange={e => edit(i, { headline: e.target.value })} />
            <input aria-label={`Slide ${i + 1} text`} placeholder="Smaller text (optional)" value={s.body} onChange={e => edit(i, { body: e.target.value })} />
            <div className="row gap-sm">
              <Btn size="sm" onClick={() => setPickFor(pickFor === i ? null : i)}>Photo</Btn>
              <button className="icon-btn" aria-label={`Move slide ${i + 1} left`} disabled={i === 0} onClick={() => move(i, -1)}>‹</button>
              <button className="icon-btn" aria-label={`Move slide ${i + 1} right`} disabled={i === slides.length - 1} onClick={() => move(i, 1)}>›</button>
              <button className="icon-btn" aria-label={`Delete slide ${i + 1}`} disabled={slides.length <= 2} onClick={() => setSlides(s => s.filter((_, j) => j !== i))}>×</button>
            </div>
          </li>
        ))}
        {slides.length < 20 && <li><button className="slide add" onClick={() => setSlides(s => [...s, { headline: 'New slide', body: '', media_id: photos[s.length % photos.length]?.id ?? null }])}>+ Slide</button></li>}
      </ul>
      {pickFor !== null && (
        <ul className="mgrid sm" aria-label="Pick a photo">
          {photos.map(m => <li key={m.id}><button className={`mcard ${slides[pickFor]?.media_id === m.id ? 'on' : ''}`} onClick={() => { edit(pickFor, { media_id: m.id }); setPickFor(null); }}><Thumb m={m} size="sm" /><span className="mcap small ellip">{m.tags?.activity}</span></button></li>)}
        </ul>
      )}
      <label>Caption<textarea rows={2} value={caption} onChange={e => setCaption(e.target.value)} /></label>
      <div className="row gap-sm">
        <Btn kind="primary" onClick={() => openComposer({ format: 'carousel', caption, slides, media_ids: [...new Set(slides.map(s => s.media_id).filter(Boolean) as string[])], targets: [{ channel_id: o.channels[0].id, mode: 'feed' }] })}>Continue to posting</Btn>
        <span className="small muted">Slides are 4:5. The text is rendered onto each photo when it posts.</span>
      </div>
    </Card>
  );
}



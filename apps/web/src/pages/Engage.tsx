// Engage: other people's posts worth a comment from the brand today. The person reads the post and posts the
// comment themselves in Instagram; the app finds, explains and drafts.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Icon, PageHeader, PageState, relTime } from '../ui';

interface Item { id: string; source: 'community' | 'account' | 'topic'; sourceLabel: string; handle: string; url: string; caption: string; postedAt: string | null; likes: number | null; comments: number | null; fit: number; reason: string; draft: string; alt: string; status: string; said: string | null; actedAt: string | null }
interface Data { plan: { topics: string[]; accounts: string[]; community: boolean; refreshedAt: string | null }; available: boolean; daily: number; doneToday: number; queue: Item[]; week: { done: number; skipped: number; accounts: number }; recent: Item[]; seen: { handle: string; n: number; fit: number }[] }
const SOURCE: Record<Item['source'], string> = { community: 'Wrote to you', account: 'You follow', topic: 'Your topic' };

function Card({ item, onChanged }: { item: Item; onChanged: () => Promise<unknown> }) {
  const [text, setText] = useState(item.draft);
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  const mark = (status: 'done' | 'skipped') => void act.run(status, async () => { await api(`/api/engage/${item.id}`, { body: { status, said: status === 'done' ? text : undefined } }); await onChanged(); });
  const copy = () => void navigator.clipboard?.writeText(text).then(() => announce('Comment copied. Paste it under the post in Instagram.'), () => announce('Select the text and copy it.'));
  return (
    <li className="eg-card">
      <div className="eg-head"><div><strong>@{item.handle}</strong><span className="muted small"> · {item.postedAt ? relTime(item.postedAt) : 'recent'}{item.comments !== null ? ` · ${item.comments} ${item.comments === 1 ? 'comment' : 'comments'}` : ''}</span></div>
        <span className={`pill${item.source === 'community' ? ' pill-green' : ''}`}>{SOURCE[item.source]}{item.source !== 'community' ? ` · ${item.sourceLabel}` : ''}</span></div>
      <p className="eg-caption">{item.caption.length > 280 ? `${item.caption.slice(0, 280).trimEnd()}…` : item.caption}</p>
      {item.reason && <p className="muted small eg-why">{item.reason}</p>}
      <label htmlFor={id} className="sr-only">Your comment for @{item.handle}</label>
      <textarea id={id} rows={2} maxLength={600} placeholder="Read the post, then write what you would say" value={text} onChange={(e) => setText(e.target.value)} />
      {item.alt && item.alt !== text && <button type="button" className="reply-option" onClick={() => setText(item.alt)}>{item.alt}</button>}
      <div className="row wrap">
        <a className="btn btn-small btn-primary" href={item.url} target="_blank" rel="noreferrer" onClick={() => { if (text.trim()) void navigator.clipboard?.writeText(text).catch(() => {}); }}>Open post and copy comment<Icon name="external" size={15} /></a>
        <button type="button" className="btn btn-small" disabled={!text.trim()} onClick={copy}>Copy</button>
        <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => mark('done')}>I commented</button>
        <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => mark('skipped')}>Skip</button>
      </div>
      <ErrorNote error={act.error} />
    </li>
  );
}

function Setup({ d, reload }: { d: Data; reload: () => Promise<unknown> }) {
  const [topics, setTopics] = useState(d.plan.topics);
  const [accounts, setAccounts] = useState(d.plan.accounts);
  const [community, setCommunity] = useState(d.plan.community);
  const [topic, setTopic] = useState('');
  const [account, setAccount] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);
  const act = useAction();
  const announce = useAnnounce();
  useEffect(() => { setTopics(d.plan.topics); setAccounts(d.plan.accounts); setCommunity(d.plan.community); }, [d.plan.topics.join(), d.plan.accounts.join(), d.plan.community]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (next: { topics?: string[]; accounts?: string[]; community?: boolean }) => act.run('save', async () => { await api('/api/engage/plan', { method: 'PUT', body: { topics, accounts, community, ...next } }); await reload(); });
  const addTopic = (e: FormEvent) => { e.preventDefault(); const t = topic.trim().replace(/^#/, '').replace(/\s+/g, ''); if (t) void save({ topics: [...new Set([...topics, t])].slice(0, 8) }).then(() => setTopic('')); };
  const addAccount = (e: FormEvent) => { e.preventDefault(); const a = account.trim().replace(/^@/, ''); if (a) void save({ accounts: [...new Set([...accounts, a])].slice(0, 15) }).then(() => setAccount('')); };
  const suggest = () => void act.run('suggest', async () => { const r = await api<{ topics: string[]; kinds: string[] }>('/api/engage/suggest', { method: 'POST' }); setKinds(r.kinds); const merged = [...new Set([...topics, ...r.topics])].slice(0, 8); await api('/api/engage/plan', { method: 'PUT', body: { topics: merged, accounts, community } }); announce('Topics suggested from your brand. Remove any that do not fit.'); await reload(); });
  return (
    <section className="card stack" aria-labelledby="eg-setup">
      <div><h2 id="eg-setup">Where to look</h2><p className="muted">Three places, in this order: people who already wrote to you, accounts you choose, and topics your brand belongs in.</p></div>
      <label className="sa-attest"><input type="checkbox" checked={community} onChange={(e) => { setCommunity(e.target.checked); void save({ community: e.target.checked }); }} /><span><strong>People who wrote to me</strong><span className="muted small sa-sub">The latest post from people who commented or messaged in the last 30 days. Returning the attention is the engagement with the best support.</span></span></label>
      <div className="stack-s"><h3 className="rec-h">Accounts to follow</h3><p className="muted small">Makers, stylists, venues, creators and neighbouring brands you would be glad to be seen beside. Their newest posts are checked.</p>
        <ul className="eg-chips">{accounts.map((a) => <li key={a}>@{a}<button type="button" aria-label={`Remove @${a}`} onClick={() => void save({ accounts: accounts.filter((x) => x !== a) })}><Icon name="close" size={14} /></button></li>)}</ul>
        <form className="row" onSubmit={addAccount}><label className="sr-only" htmlFor="eg-acc">Instagram handle</label><input id="eg-acc" type="text" maxLength={60} placeholder="@handle" value={account} onChange={(e) => setAccount(e.target.value)} /><button type="submit" className="btn btn-small" disabled={!!act.busy || accounts.length >= 15}>Add</button></form>
        {d.seen.length > 0 && <p className="muted small">Seen under your topics: {d.seen.map((s) => <button key={s.handle} type="button" className="link-btn eg-seen" onClick={() => void save({ accounts: [...new Set([...accounts, s.handle])].slice(0, 15) })}>@{s.handle}</button>)}</p>}
        {kinds.length > 0 && <p className="muted small">Kinds of account worth looking for: {kinds.join('; ')}.</p>}</div>
      <div className="stack-s"><h3 className="rec-h">Topics</h3><p className="muted small">Hashtags your brand genuinely belongs under. Smaller, specific ones find better conversations than huge ones.</p>
        <ul className="eg-chips">{topics.map((t) => <li key={t}>#{t}<button type="button" aria-label={`Remove #${t}`} onClick={() => void save({ topics: topics.filter((x) => x !== t) })}><Icon name="close" size={14} /></button></li>)}</ul>
        <div className="row wrap"><form className="row" onSubmit={addTopic}><label className="sr-only" htmlFor="eg-top">Hashtag</label><input id="eg-top" type="text" maxLength={41} placeholder="#hashtag" value={topic} onChange={(e) => setTopic(e.target.value)} /><button type="submit" className="btn btn-small" disabled={!!act.busy || topics.length >= 8}>Add</button></form>
          <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={suggest}>{act.busy === 'suggest' ? 'Thinking…' : 'Suggest from my brand'}</button></div></div>
      <ErrorNote error={act.error} />
    </section>
  );
}

export function EngagePage() {
  const q = useQuery<Data>('/api/engage');
  const act = useAction();
  const announce = useAnnounce();
  const find = () => void act.run('find', async () => { const r = await api<{ added: number; looked: number; failed: string[] }>('/api/engage/refresh', { method: 'POST' }); announce(r.added ? `${r.added} ${r.added === 1 ? 'post' : 'posts'} added from ${r.looked} looked at.` : `Looked at ${r.looked} posts; none were worth adding.`); await q.reload(); });
  return (
    <div className="page page-wide">
      <PageHeader title="Engage" actions={q.data?.available ? <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={find}><Icon name="refresh" size={18} />{act.busy ? 'Looking…' : 'Find posts'}</button> : undefined}>
        <p className="muted lead-line">Where your brand should be taking part today. You read the post and comment in Instagram yourself; this finds the posts, says why, and drafts a start.</p>
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(d) => (
        <div className="stack">
          {!d.available && <p className="note note-amber"><span>Finding posts is not set up on this server yet, so the list stays empty. You can still choose your topics and accounts below.</span></p>}
          <div className="ins-tiles">
            <div className="ins-tile"><p className="ins-tile-label">Today</p><p className="ins-tile-value">{d.doneToday} <span className="eg-of">of {d.daily}</span></p><p className="muted small">A person's pace. More than this starts to look automated.</p></div>
            <div className="ins-tile"><p className="ins-tile-label">This week</p><p className="ins-tile-value">{d.week.done}</p><p className="muted small">comments on {d.week.accounts} {d.week.accounts === 1 ? 'account' : 'accounts'} · {d.week.skipped} skipped</p></div>
            <div className="ins-tile"><p className="ins-tile-label">Is it working?</p><p className="muted small">Watch profile visits and new followers in Instagram's own insights over four to eight weeks. If they do not move, spend the time on posts and replies instead. <Link to="/insights">Your community numbers</Link></p></div>
          </div>
          <section className="card stack" aria-labelledby="eg-list">
            <div><h2 id="eg-list">Today's list</h2><p className="muted">{d.queue.length ? 'Your own community first, then accounts you follow, then your topics.' : d.doneToday >= d.daily ? 'That is today done. Come back tomorrow.' : d.plan.refreshedAt ? `Nothing waiting. Last looked ${relTime(d.plan.refreshedAt)}.` : 'Choose where to look below, then press Find posts.'}</p></div>
            {d.queue.length > 0 && <ul className="eg-list">{d.queue.map((i) => <Card key={i.id} item={i} onChanged={q.reload} />)}</ul>}
          </section>
          <Setup d={d} reload={q.reload} />
          {d.recent.length > 0 && <section className="card stack-s" aria-labelledby="eg-done"><h2 id="eg-done">What you said</h2>
            <ul className="eg-done">{d.recent.map((i) => <li key={i.id}><a href={i.url} target="_blank" rel="noreferrer">@{i.handle}</a><span>{i.said || 'Commented'}</span><span className="muted small">{i.actedAt ? relTime(i.actedAt) : ''}</span></li>)}</ul></section>}
          <p className="hint">Why you post the comment yourself: Instagram gives apps no way to comment on other people's posts, and tools that do it by logging in as you are what gets accounts restricted. Comments here never sell, link or mention your products; they are about the other person's post.</p>
        </div>
      )}</PageState>
    </div>
  );
}

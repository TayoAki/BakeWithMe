import { useMemo, useState } from 'react';
import { crm, getPost } from '../api/http';
import { privateReply } from '../api/rules';
import type { CommentRow } from '../api/crm';
import { go, toast, useMedia, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago } from '../lib/format';
import { Avatar, Btn, Chip, Empty, StageBadge } from '../ui/kit';

type F = 'all' | 'todo' | 'leads';

export function Comments() {
  const { posts } = useBoot();
  const [post, setPost] = useState<string>('');
  const [f, setF] = useState<F>('todo');
  const rows = useQuery(() => crm.listComments(post || undefined), [post]);
  const narrow = useMedia('(max-width: 760px)');
  const list = useMemo(() => (rows ?? []).filter(r => {
    if (f === 'todo') return !r.comment.handled_by_rule && !r.comment.private_reply_sent_at && !r.comment.public_reply;
    if (f === 'leads') return !!r.deal;
    return true;
  }), [rows, f]);
  return (
    <div className="page comments">
      <header className="page-head"><h1>Comments</h1><span className="muted">Turn comments into conversations and leads</span></header>
      <p className="note small"><strong>Send DM + add as lead</strong> sends them one private message about their comment and starts a conversation. <strong>Add as lead only</strong> tracks them without messaging. Instagram allows one private message per comment, within 7 days of it. After that, wait for them to reply.</p>
      <div className="split">
        <nav className={`posts ${narrow ? 'row-scroll' : ''}`} aria-label="Posts">
          <button className={`post ${post === '' ? 'on' : ''}`} onClick={() => setPost('')}><span className="thumb all">All</span><span className="muted small">All posts</span></button>
          {posts.map(p => (
            <button key={p.id} className={`post ${post === p.id ? 'on' : ''}`} onClick={() => setPost(p.id)}>
              {p.thumb_url ? <img className="thumb" src={p.thumb_url} alt="" loading="lazy" /> : <span className="thumb" style={{ background: p.media_color }} />}
              <span className="post-text"><span className="small clamp2">{p.caption || 'A post with no caption'}</span>{p.comments !== undefined && <span className="small muted">{p.comments} {p.comments === 1 ? 'comment' : 'comments'}{p.waiting ? ` · ${p.waiting} waiting` : ''}</span>}</span>
            </button>
          ))}
        </nav>
        <div className="grow">
          {post && <PostHeader id={post} key={post} />}
          <div className="chips">
            <Chip on={f === 'todo'} onClick={() => setF('todo')}>Needs action</Chip>
            <Chip on={f === 'all'} onClick={() => setF('all')}>All</Chip>
            <Chip on={f === 'leads'} onClick={() => setF('leads')}>Became leads</Chip>
          </div>
          <ul className="cmts">
            {list.map(r => <CommentItem key={r.comment.id} r={r} />)}
          </ul>
          {rows && list.length === 0 && <Empty title="All caught up">Every comment here has a reply or was handled by an automation.</Empty>}
        </div>
      </div>
    </div>
  );
}

/** The post itself, above its comments: something to play or look at, its words, when it went up and where it lives. */
function PostHeader({ id }: { id: string }) {
  const p = useQuery(() => getPost(id), [id]);
  const [broken, setBroken] = useState(false);
  const [more, setMore] = useState(false);
  if (!p) return <section className="post-full"><div className="post-full-media empty"><span className="small muted">Loading the post…</span></div></section>;
  const long = p.caption.length > 260;
  // Instagram's own embed of the post: it plays there and never expires, unlike the media link the API gives.
  const embed = p.permalink && /^https:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(p.permalink) ? `${p.permalink.replace(/\/?$/, '/')}embed/` : null;
  return (
    <section className="post-full" aria-label="The post these comments are on">
      <div className="post-full-media">
        {embed ? <iframe className="post-embed" src={embed} title="The post on Instagram" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
          : p.media_url && !broken ? (p.video
          ? <video src={p.media_url} poster={p.thumb_url ?? undefined} controls playsInline preload="metadata" onError={() => setBroken(true)} />
          : <img src={p.media_url} alt="The post" referrerPolicy="no-referrer" onError={() => setBroken(true)} />)
          : p.thumb_url ? <img src={p.thumb_url} alt="The post" />
          : <div className="empty"><span className="small muted">Instagram did not hand over this post's picture. Open it on Instagram to see it.</span></div>}
      </div>
      <div className="post-full-body">
        <p className="small muted">{p.posted_at ? `Posted ${new Date(p.posted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Your post'}{p.product ? ` · about ${p.product}` : ''}</p>
        <p className="post-full-caption">{long && !more ? `${p.caption.slice(0, 260).trimEnd()}…` : p.caption || 'This post has no caption.'} {long && <button className="link small" onClick={() => setMore(m => !m)}>{more ? 'Less' : 'More'}</button>}</p>
        <p className="post-full-stats"><span><strong>{p.comments}</strong> {p.comments === 1 ? 'comment' : 'comments'}</span><span><strong>{p.waiting}</strong> waiting for a reply</span><span><strong>{p.buyers}</strong> want to buy</span></p>
        <div className="row gap-sm">
          {p.permalink && <a className="btn secondary sm" href={p.permalink} target="_blank" rel="noreferrer">Open on Instagram</a>}
          <a className="btn ghost sm" href={`/insights/post/${encodeURIComponent(p.id)}`}>What this post is worth</a>
        </div>
      </div>
    </section>
  );
}

function CommentItem({ r }: { r: CommentRow }) {
  const now = useNow();
  const { stages, posts } = useBoot();
  const [mode, setMode] = useState<'none' | 'public' | 'dm'>('none');
  const [text, setText] = useState('');
  const pr = privateReply(r.comment, now);
  const rule = r.comment.handled_by_rule;
  const post = posts.find(p => p.id === r.comment.post_id);
  const submit = async () => {
    if (!text.trim()) return;
    try {
      if (mode === 'public') { await crm.replyPublicly(r.comment.id, text.trim()); toast('Reply posted under the comment'); }
      if (mode === 'dm') {
        const tid = await crm.replyPrivately(r.comment.id, text.trim());
        await crm.addCommentAsLead(r.comment.id);
        toast('DM sent and added as a lead');
        go(`/inbox/${tid}`);
      }
      setMode('none'); setText('');
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <li className="cmt">
      <Avatar c={r.contact} size={36} />
      <div className="grow">
        <div className="row gap-sm wrap">
          <strong>{r.contact.username}</strong><span>{r.comment.text}</span>
        </div>
        <div className="muted small row gap-sm wrap">
          <span>{ago(r.comment.created_at, now)}</span>
          <span>on "{post?.caption.slice(0, 30)}…"</span>
          {r.deal && <StageBadge stage={stages.find(s => s.id === r.deal!.stage_id)} />}
          {rule && <span className="badge okay">Handled by automation</span>}
          {r.comment.private_reply_sent_at && !rule && <span className="badge okay">DM sent</span>}
        </div>
        {r.comment.public_reply && <p className="pub-reply"><strong>yourbrand</strong> {r.comment.public_reply}</p>}
        <div className="row gap-sm wrap actions">
          {!r.comment.public_reply && <Btn size="sm" onClick={() => setMode(mode === 'public' ? 'none' : 'public')}>Reply</Btn>}
          {pr.ok
            ? <Btn size="sm" kind="primary" onClick={() => { setMode(mode === 'dm' ? 'none' : 'dm'); setText(`Hi ${r.contact.display_name.split(' ')[0]}! Thanks for your comment. `); }}>Send DM + add as lead</Btn>
            : pr.reason === 'expired' ? <span className="muted small">Too old to DM (over 7 days)</span> : null}
          {r.thread && <Btn size="sm" kind="ghost" onClick={() => go(`/inbox/${r.thread!.id}`)}>Open conversation</Btn>}
          {!r.deal && <Btn size="sm" kind="ghost" onClick={() => { void crm.addCommentAsLead(r.comment.id); toast('Added as a lead in New lead'); }}>Add as lead only</Btn>}
        </div>
        {mode !== 'none' && (
          <form className="reply-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
            {mode === 'dm' && <p className="muted small">Instagram allows one private reply per comment, within 7 days ({Math.floor((pr.ok ? pr.hoursLeft : 0) / 24)}d left). It opens a DM thread with them.</p>}
            <textarea aria-label={mode === 'dm' ? 'Private reply' : 'Public reply'} rows={2} value={text} onChange={e => setText(e.target.value)} autoFocus placeholder={mode === 'dm' ? 'Write the DM…' : 'Reply publicly…'} />
            <div className="row gap-sm"><Btn kind="primary" size="sm" type="submit" disabled={!text.trim()}>{mode === 'dm' ? 'Send DM' : 'Post reply'}</Btn><Btn kind="ghost" size="sm" type="button" onClick={() => setMode('none')}>Cancel</Btn></div>
          </form>
        )}
      </div>
    </li>
  );
}

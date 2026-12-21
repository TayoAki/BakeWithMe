import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { crm, syncThread } from '../api/http';
import { replyWindow } from '../api/rules';
import type { ThreadDetail, ThreadRow } from '../api/crm';
import type { Activity, Attachment, Message, SavedReply } from '../api/types';
import { go, toast, useMedia, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, clock } from '../lib/format';
import { Avatar, Btn, Chip, Empty, WindowBadge } from '../ui/kit';
import { MediaView } from '../ui/media';
import { LeadPanel } from './LeadPanel';

type Tab = 'all' | 'unread' | 'closing' | 'mine' | 'done';
type Src = '' | 'dm' | 'comment' | 'story_mention' | 'ad' | 'link_in_bio';
const VIA_LABEL: Record<string, string> = { comment: 'Comment', story_mention: 'Story mention', ad: 'Ad', link_in_bio: 'Bio link' };

export function Inbox({ threadId }: { threadId?: string }) {
  const { accounts, me } = useBoot();
  const [acct, setAcct] = useState('');
  const rows = useQuery(() => crm.listThreads(acct || undefined), [acct]);
  const now = useNow();
  const narrow = useMedia('(max-width: 760px)');
  const wide = useMedia('(min-width: 1320px)');
  const [tab, setTab] = useState<Tab>('all');
  const [src, setSrc] = useState<Src>('');
  const [q, setQ] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const connected = accounts.filter(a => a.status === 'connected');

  const filtered = useMemo(() => (rows ?? []).filter(r => {
    const w = replyWindow(r.thread, now);
    if (q && !`${r.contact.display_name} ${r.contact.username} ${r.last?.body ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (src && r.thread.opened_via !== src) return false;
    if (tab === 'done') return r.thread.status === 'done';
    if (r.thread.status === 'done') return false;
    if (tab === 'unread') return r.thread.unread_count > 0;
    if (tab === 'closing') return w.kind === 'open' && w.hoursLeft < 6 && r.last?.direction === 'in';
    if (tab === 'mine') return r.thread.assignee_id === me.id;
    return true;
  }), [rows, tab, q, now, src, me.id]);

  const counts = useMemo(() => {
    const open = (rows ?? []).filter(r => r.thread.status === 'open');
    return {
      unread: open.filter(r => r.thread.unread_count > 0).length,
      closing: open.filter(r => { const w = replyWindow(r.thread, now); return w.kind === 'open' && w.hoursLeft < 6 && r.last?.direction === 'in'; }).length,
    };
  }, [rows, now]);

  useEffect(() => {
    if (!threadId && !narrow && filtered.length) go(`/inbox/${filtered[0].thread.id}`);
  }, [threadId, narrow, filtered]);

  const hot = (rows ?? []).filter(r => r.thread.status === 'open' && (r.thread.unread_count > 0 || r.contact.tags.includes('hot'))).slice(0, 8);
  const showList = !narrow || !threadId;

  return (
    <div className="inbox">
      {showList && (
        <aside className="convlist" aria-label="Conversations">
          <div className="convlist-head">
            <select className="acct" aria-label="Instagram account" value={acct} onChange={e => setAcct(e.target.value)}>
              <option value="">{connected.length > 1 ? 'All accounts' : connected[0]?.username ?? 'No account'}</option>
              {connected.length > 1 && connected.map(a => <option key={a.id} value={a.id}>{a.username}</option>)}
            </select>
            <div className="row gap-sm">
              <input className="search grow" placeholder="Search" value={q} onChange={e => setQ(e.target.value)} aria-label="Search conversations" />
              <select aria-label="Where it started" value={src} onChange={e => setSrc(e.target.value as Src)} className="src-filter">
                <option value="">Any source</option><option value="dm">DMs</option><option value="comment">Comments</option><option value="story_mention">Story mentions</option><option value="ad">Ads</option><option value="link_in_bio">Link in bio</option>
              </select>
            </div>
          </div>
          {hot.length > 0 && (
            <div className="stories" aria-label="Hot leads">
              {hot.map(r => (
                <button key={r.thread.id} className="story" onClick={() => go(`/inbox/${r.thread.id}`)}>
                  <Avatar c={r.contact} size={56} ring />
                  <span>{r.contact.username}</span>
                </button>
              ))}
            </div>
          )}
          <div className="tabs" role="tablist">
            {([['all', 'All'], ['unread', 'Unread'], ['closing', 'Closing'], ['mine', 'Mine'], ['done', 'Done']] as [Tab, string][]).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {l}{k === 'unread' && counts.unread > 0 && <span className="cnt">{counts.unread}</span>}{k === 'closing' && counts.closing > 0 && <span className="cnt warn">{counts.closing}</span>}
              </button>
            ))}
          </div>
          <ul className="rows">
            {filtered.map(r => <ConvRow key={r.thread.id} r={r} now={now} on={r.thread.id === threadId} showAcct={!acct && connected.length > 1} />)}
            {rows && filtered.length === 0 && <Empty title="Nothing here">{tab === 'closing' ? 'No reply windows are about to close.' : 'Try another tab or clear the filters.'}</Empty>}
          </ul>
        </aside>
      )}
      {threadId && <ThreadView id={threadId} narrow={narrow} onDetails={() => setShowDetails(s => !s)} showDetailsBtn={!wide} />}
      {!threadId && !narrow && <div className="thread"><Empty title="Pick a conversation" /></div>}
      {threadId && (wide || showDetails) && <LeadPanelFor threadId={threadId} overlay={!wide} onClose={() => setShowDetails(false)} />}
    </div>
  );
}

function preview(m: Message | undefined) {
  if (!m) return '';
  const a = m.attachments[0];
  const body = m.body || (a?.type === 'image' ? 'Sent a photo' : a?.type === 'audio' ? 'Sent a voice message' : a?.type === 'video' ? 'Sent a video' : a?.type === 'share' ? 'Shared a post' : a?.type === 'story' ? (a.mention ? 'Mentioned you in their story' : 'Replied to your story') : a ? 'Sent an attachment' : '');
  return m.direction === 'out' ? `${m.source === 'ai' ? 'AI' : m.source === 'automation' ? 'Auto' : 'You'}: ${body}` : body;
}

function ConvRow({ r, now, on, showAcct }: { r: ThreadRow; now: number; on: boolean; showAcct: boolean }) {
  const w = replyWindow(r.thread, now);
  const unread = r.thread.unread_count > 0;
  return (
    <li>
      <button className={`conv ${on ? 'on' : ''} ${unread ? 'unread' : ''}`} onClick={() => go(`/inbox/${r.thread.id}`)}>
        <Avatar c={r.contact} size={52} ring={unread} />
        <span className="conv-main">
          <span className="conv-name">{r.contact.display_name}</span>
          <span className="conv-prev"><span className="ellip">{preview(r.last)}</span><span className="dot">·</span>{r.last && ago(r.last.created_at, now)}</span>
          <span className="row gap-xs wrap">
            {r.thread.status === 'open' && r.last?.direction === 'in' && <WindowBadge w={w} compact />}
            {VIA_LABEL[r.thread.opened_via] && <span className="badge src">{VIA_LABEL[r.thread.opened_via]}</span>}
            {showAcct && r.account && <span className="badge muted">@{r.account.username}</span>}
          </span>
        </span>
        {unread && <span className="udot" aria-label={`${r.thread.unread_count} unread`} />}
      </button>
    </li>
  );
}

function LeadPanelFor({ threadId, overlay, onClose }: { threadId: string; overlay: boolean; onClose: () => void }) {
  const d = useQuery(() => crm.getThread(threadId), [threadId]);
  if (!d) return null;
  return (
    <div className={overlay ? 'panel-overlay' : 'panel-dock'}>
      {overlay && <Btn kind="ghost" size="sm" className="panel-close" onClick={onClose}>Close</Btn>}
      <LeadPanel contactId={d.contact.id} threadId={threadId} />
    </div>
  );
}

function ThreadView({ id, narrow, onDetails, showDetailsBtn }: { id: string; narrow: boolean; onDetails: () => void; showDetailsBtn: boolean }) {
  const d = useQuery(() => crm.getThread(id), [id]);
  const ai = useQuery(() => crm.getAiSettings());
  const acts = useQuery(async () => { const t = await crm.getThread(id); return t ? crm.contactActivity(t.contact.id) : []; }, [id]);
  const now = useNow();
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { if (d?.thread.unread_count) void crm.markRead(id); }, [d?.thread.unread_count, id]);
  // Opening a conversation reads it from Instagram again, so replies sent from the Instagram app and any photos are there.
  useEffect(() => { syncThread(id).catch(() => {}); }, [id]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [d?.messages.length, id]);
  if (d === undefined) return <div className="thread"><div className="boot">Loading…</div></div>;
  if (d === null) return <div className="thread"><Empty title="Conversation not found">It may be assigned to someone else.</Empty></div>;
  const w = replyWindow(d.thread, now);
  const step = d.flow ? d.flow.automation.graph.nodes.find(n => n.id === d.flow!.node_id) : undefined;
  return (
    <section className="thread" aria-label={`Conversation with ${d.contact.display_name}`}>
      <header className="thread-head">
        {narrow && <Btn kind="ghost" size="sm" onClick={() => go('/inbox')} aria-label="Back">‹</Btn>}
        <Avatar c={d.contact} size={40} />
        <div className="who">
          <strong>{d.contact.display_name}</strong>
          <span className="muted">@{d.contact.username}{d.account ? ` · to @${d.account.username}` : ''}</span>
        </div>
        <WindowBadge w={w} compact={narrow} />
        <div className="grow" />
        {ai?.agent_enabled && (
          <button className={`ai-toggle ${d.thread.ai_paused ? '' : 'on'}`} onClick={() => { void crm.setAiPaused(id, !d.thread.ai_paused); toast(d.thread.ai_paused ? 'AI agent will answer here again' : 'AI agent paused in this conversation'); }}
            title="The AI agent answers common questions and hands off to your team">
            {d.thread.ai_paused ? 'AI paused' : 'AI on'}
          </button>
        )}
        {!narrow && <Btn size="sm" onClick={() => go(`/contacts/${d.contact.id}`)}>Profile</Btn>}
        {d.thread.status === 'open'
          ? <Btn size="sm" onClick={() => { void crm.setThreadStatus(id, 'done'); toast('Marked done'); }}>Done</Btn>
          : <Btn size="sm" onClick={() => void crm.setThreadStatus(id, 'open')}>Reopen</Btn>}
        {showDetailsBtn && <Btn size="sm" onClick={onDetails}>Details</Btn>}
      </header>
      {d.flow && (
        <div className="flowbar">
          <span><strong>Automation running:</strong> {d.flow.automation.name}{step?.type === 'ask' ? `. Waiting for their ${step.save_to.replace('_', ' ')}.` : step?.type === 'wait' && d.flow.wake_at ? `. Waiting until ${new Date(d.flow.wake_at).toUTCString().slice(5, 22)} UTC.` : '.'}</span>
          <Btn size="sm" kind="ghost" onClick={() => go(`/automations/${d.flow!.automation_id}`)}>View flow</Btn>
        </div>
      )}
      <div className="msgs">
        {d.thread.opened_via === 'comment' && <div className="sysnote">This conversation started from a comment reply</div>}
        {d.thread.opened_via === 'ad' && <div className="sysnote">Started from a click-to-message ad{d.thread.ad_ref ? ` (${d.thread.ad_ref})` : ''}</div>}
        {d.thread.opened_via === 'story_mention' && <div className="sysnote">Started when they mentioned you in their story</div>}
        {d.thread.opened_via === 'link_in_bio' && <div className="sysnote">Started from the "DM us" button on your link in bio</div>}
        {d.thread.opened_via === 'website' && <div className="sysnote">Started from the chat button on your website</div>}
        {d.messages.map((m, i) => {
          const from = i === 0 ? Date.parse(m.created_at) - 3600_000 : Date.parse(d.messages[i - 1].created_at);
          const notes = (acts ?? []).filter(a => { const t = Date.parse(a.at); return t >= from && t < Date.parse(m.created_at); }).reverse();
          return <Fragment key={m.id}>{notes.map(a => <ActNote key={a.id} a={a} />)}<Bubble m={m} prev={d.messages[i - 1]} contact={d.contact} last={i === d.messages.length - 1} /></Fragment>;
        })}
        {(acts ?? []).filter(a => d.messages.length && Date.parse(a.at) >= Date.parse(d.messages[d.messages.length - 1].created_at)).reverse().map(a => <ActNote key={a.id} a={a} />)}
        <div ref={bottom} />
      </div>
      <Composer d={d} />
    </section>
  );
}

function ActNote({ a }: { a: Activity }) {
  return <div className={`sysnote act k-${a.actor_kind}`}><strong>{a.actor_kind === 'ai' ? 'AI' : a.actor_kind === 'automation' ? 'Automation' : 'CRM'}</strong> {a.text}</div>;
}

function Bubble({ m, prev, contact, last }: { m: Message; prev?: Message; contact: ThreadDetail['contact']; last: boolean }) {
  const { users } = useBoot();
  const gap = !prev || Date.parse(m.created_at) - Date.parse(prev.created_at) > 3 * 3600_000;
  const mine = m.direction === 'out';
  const who = m.sent_by ? users.find(u => u.id === m.sent_by)?.name : null;
  const label = m.source === 'native_app' ? 'Sent from the Instagram app' : m.source === 'automation' ? 'Sent by an automation' : m.source === 'ai' ? 'Sent by the AI agent' : m.source === 'broadcast' ? 'Sent by a broadcast' : m.tag === 'HUMAN_AGENT' ? `${who ?? 'You'}, with human agent tag` : null;
  const tone = m.source === 'crm' ? 'sent' : m.source === 'ai' ? 'sent ai' : 'sent alt';
  return (
    <>
      {gap && <div className="when">{clock(m.created_at)}</div>}
      <div className={`brow ${mine ? 'out' : 'in'}`}>
        {!mine && <Avatar c={contact} size={28} />}
        <div className="bcol">
          {m.kind === 'story_reply' && !m.attachments.some(a => a.type === 'story') && <span className="story-ref">Replied to your story</span>}
          {m.attachments.map((a, i) => <MediaView key={i} a={a} mine={mine} />)}
          {m.body && m.kind !== 'story_mention' && <div className={`bubble ${mine ? tone : 'recv'} ${m.status === 'failed' ? 'failed' : ''}`}>{m.body.replace(/^Replied to your story: /, '')}</div>}
          {mine && (label || m.status === 'failed' || m.status === 'sending' || last) && (
            <span className="meta">
              {label}
              {m.status === 'sending' && 'Sending…'}
              {m.status === 'failed' && <>Not sent. <button className="link" onClick={() => void crm.retryMessage(m.id)}>Retry</button></>}
              {last && !label && m.status === 'sent' && `Sent${who ? ` by ${who}` : ''}`}
              {last && !label && m.status === 'read' && 'Seen'}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

const MAX_IMG = 2 * 1024 * 1024;

function Composer({ d }: { d: ThreadDetail }) {
  const now = useNow();
  const replies = useQuery(() => crm.listSavedReplies());
  const ai = useQuery(() => crm.getAiSettings());
  const ints = useQuery(() => crm.listIntegrations());
  const cal = ints?.find(i => i.provider === 'calendly' && i.status === 'connected');
  const [text, setText] = useState('');
  const [agentTag, setAgentTag] = useState(false);
  const [img, setImg] = useState<Attachment | null>(null);
  const [sugg, setSugg] = useState<string[] | null>(null);
  const [thinking, setThinking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const w = replyWindow(d.thread, now);
  const [lastThread, setLastThread] = useState(d.thread.id);
  if (lastThread !== d.thread.id) { setLastThread(d.thread.id); setText(''); setAgentTag(false); setImg(null); setSugg(null); }

  const slash = text.startsWith('/') ? text.slice(1).toLowerCase() : null;
  const matches: SavedReply[] = slash !== null ? (replies ?? []).filter(r => r.shortcut.startsWith(slash) || r.title.toLowerCase().includes(slash)).slice(0, 5) : [];

  if (d.thread.opened_via === 'comment' && !d.messages.some(m => m.direction === 'in')) {
    return <div className="composer closed"><p><strong>Waiting for @{d.contact.username} to reply.</strong> You sent the one private reply Instagram allows for their comment. Once they answer, you can keep chatting for 24 hours.</p></div>;
  }
  if (w.kind === 'closed') {
    return (
      <div className="composer closed">
        <p><strong>You can't message @{d.contact.username} right now.</strong> It's been over 7 days since they last wrote. Instagram only lets you reply after they message you again.</p>
        <Btn size="sm" onClick={async () => {
          await crm.createTask({ title: `Check if @${d.contact.username} wrote back`, due_at: new Date(now + 3 * 86400_000).toISOString(), contact_id: d.contact.id, thread_id: d.thread.id });
          toast('Reminder set for 3 days from now');
        }}>Remind me in 3 days</Btn>
      </div>
    );
  }
  const needsTag = w.kind === 'human_agent';
  const canSend = (text.trim() || img) && (!needsTag || agentTag) && slash === null;
  const send = async () => {
    if (!canSend) return;
    try {
      await crm.sendMessage(d.thread.id, text.trim(), { ...(needsTag ? { tag: 'HUMAN_AGENT' as const } : {}), ...(img ? { attachments: [img] } : {}) });
      setText(''); setImg(null); setSugg(null);
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  const pick = (body: string) => { setText(body); setSugg(null); taRef.current?.focus(); };
  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|gif|webp)$/.test(f.type)) { toast('Send a JPG, PNG, GIF or WebP image', 'err'); return; }
    if (f.size > MAX_IMG) { toast('Images up to 2 MB in this prototype', 'err'); return; }
    const r = new FileReader();
    r.onload = () => { const url = String(r.result); const im = new Image(); im.onload = () => setImg({ type: 'image', url, width: im.width, height: im.height, alt: f.name }); im.src = url; };
    r.readAsDataURL(f);
  };
  const suggest = async () => { setThinking(true); try { setSugg(await crm.suggestReplies(d.thread.id)); } finally { setThinking(false); } };
  return (
    <div className="composer">
      {needsTag && (
        <label className="agent">
          <input type="checkbox" checked={agentTag} onChange={e => setAgentTag(e.target.checked)} />
          <span>It's been over 24 hours. Send as a person on your team (human agent tag). Use this for real support replies, not promotions.</span>
        </label>
      )}
      {sugg && (
        <div className="sugg" aria-label="AI suggestions">
          <div className="row"><span className="small muted grow">AI suggestions, simulated here. Pick one to edit before sending.</span><button className="link small" onClick={() => setSugg(null)}>Hide</button></div>
          {sugg.map(s => <button key={s} className="sugg-item" onClick={() => pick(s)}>{s}</button>)}
        </div>
      )}
      {matches.length > 0 && (
        <ul className="slash" role="listbox" aria-label="Saved replies">
          {matches.map(r => <li key={r.id}><button role="option" aria-selected="false" onClick={() => pick(r.body)}><strong>/{r.shortcut}</strong> <span className="muted">{r.title}</span><span className="small muted block ellip">{r.body}</span></button></li>)}
        </ul>
      )}
      {slash !== null && matches.length === 0 && replies && <p className="small muted">No saved reply matches /{slash}. Add them in Settings.</p>}
      <div className="row gap-sm tools">
        {ai?.suggestions_enabled && <Chip onClick={() => void suggest()}>{thinking ? 'Thinking…' : 'Suggest replies'}</Chip>}
        <Chip onClick={() => { setText('/'); taRef.current?.focus(); }}>Saved replies</Chip>
        <Chip onClick={() => fileRef.current?.click()}>Photo</Chip>
        {cal && <Chip onClick={() => pick(`Here's a link to book a time with us: https://${cal.account_label}`)}>Booking link</Chip>}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} aria-label="Attach a photo" />
      </div>
      {img && img.type === 'image' && (
        <div className="att-prev"><img src={img.url} alt={img.alt} /><button className="link small" onClick={() => setImg(null)}>Remove</button></div>
      )}
      <div className="pill">
        <textarea ref={taRef} rows={1} placeholder="Message… (type / for saved replies)" value={text} onChange={e => setText(e.target.value)} aria-label="Message"
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (matches.length) pick(matches[0].body); else void send(); }
            if (e.key === 'Escape' && slash !== null) setText('');
          }} />
        <button className="send" disabled={!canSend} onClick={() => void send()}>Send</button>
      </div>
    </div>
  );
}

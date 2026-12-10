import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { isStore, w } from '../product';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Avatar, Chip, Empty, ErrorNote, Handle, Icon, PageHeader, PageState, Tabs, money, relTime } from '../ui';

export interface InboxItem {
  id: string; kind: 'dm' | 'comment'; from: string; body: string; context: string | null; receivedAt: string; intent: string; priority: number; simple: boolean; reason: string | null;
  status: 'new' | 'drafted' | 'sending' | 'replied' | 'dismissed' | 'failed'; draftReply: string | null; options?: string[]; tags?: string[]; sentiment?: string | null; hiddenAt?: string | null; hiddenAuto?: boolean; draftDm?: string | null; postRef?: string | null; postListingId?: string | null; postMadeHere?: boolean; replyText: string | null; repliedAt: string | null; autoReplied: boolean;
  lastError: string | null; leadId: string | null; contactId: string | null; templateKind: string | null; replyVia?: 'public' | 'dm' | null; hasAuthor?: boolean;
  listing: { id: string; title: string; price: number | null; place: string; cover: string | null } | null;
}
export interface Inbox { items: InboxItem[]; counts: { open: number; drafts: number; replied: number }; replyMode: 'off' | 'draft'; autoSend: boolean; connection: { handle: string; simulated: boolean; canInbox: boolean; canPrivateReply?: boolean } | null }
export const INTENT: Record<string, { label: string; long: string; tone: 'red' | 'amber' | 'accent' | 'neutral' | 'green' }> = {
  showing: { label: 'Showing interest', long: 'Potential showing request', tone: 'amber' }, price: { label: 'Price question', long: 'Asked about the price', tone: 'amber' },
  details: { label: 'Question', long: w('Asked about the home'), tone: 'amber' }, availability: { label: 'Availability', long: 'Asked if it is still available', tone: 'amber' },
  praise: { label: 'Kind words', long: 'A kind comment', tone: 'green' }, spam: { label: 'Spam', long: 'Looks like spam', tone: 'neutral' }, other: { label: 'General', long: 'General message', tone: 'neutral' },
};
const STORE_INTENT: typeof INTENT = { showing: { label: 'Wants to buy', long: 'Wants to buy or book a fitting', tone: 'amber' }, details: { label: 'Question', long: 'Asked about the product', tone: 'amber' } };
export const intentOf = (i: InboxItem) => (i.templateKind === 'guide' ? { label: 'Guide request', long: 'Asked for your guide', tone: 'amber' as const } : (isStore() ? STORE_INTENT[i.intent] : undefined) ?? INTENT[i.intent] ?? INTENT.other);
export const TAG_LABEL: Record<string, string> = { buying_interest: 'Wants to buy', price: 'Price', sizing: 'Sizing', shipping: 'Shipping', order_issue: 'Order problem', complaint: 'Complaint', feedback: 'Feedback', praise: 'Kind words', question: 'Question', contest: 'Contest', collab: 'Collaboration', emoji_only: 'Emoji only', spam: 'Spam' };
const wantsToBuy = (i: InboxItem) => !!i.tags?.includes('buying_interest');
const ASKS = ['question', 'price', 'sizing', 'shipping'], PRAISE = ['praise', 'emoji_only'];
const hasTag = (i: InboxItem, tags: string[]) => !!i.tags?.some((t) => tags.includes(t));
// A problem is a complaint, an order gone wrong, or anything said in an unhappy tone. Feedback that is kind is not a problem.
const isProblem = (i: InboxItem) => hasTag(i, ['complaint', 'order_issue']) || i.sentiment === 'negative';
/** What a message is, for sorting through many at once. The first that fits names it. */
export const CATEGORIES: { id: 'buy' | 'ask' | 'problem' | 'praise'; label: string; is: (i: InboxItem) => boolean }[] = [
  { id: 'buy', label: 'Wants to buy', is: (i) => wantsToBuy(i) }, { id: 'problem', label: 'Problems', is: (i) => isProblem(i) }, { id: 'ask', label: 'Questions', is: (i) => hasTag(i, ASKS) }, { id: 'praise', label: 'Praise only', is: (i) => isPraise(i) },
];
export const categoryOf = (i: InboxItem) => CATEGORIES.find((c) => c.is(i))?.label ?? 'Other';
const isPraise = (i: InboxItem) => !isProblem(i) && !hasTag(i, [...ASKS, 'buying_interest']) && (hasTag(i, PRAISE) || i.sentiment === 'positive');
export const isOpen = (i: InboxItem) => ['new', 'drafted', 'failed', 'sending'].includes(i.status);
export const INBOX_EVENTS = ['inbox.updated', 'lead.created'] as const;
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function ListingMini({ listing }: { listing: NonNullable<InboxItem['listing']> }) {
  return (
    <Link to={`/listings/${listing.id}`} className="listing-mini">
      {listing.cover ? <img src={listing.cover} alt="" /> : <span className="listing-mini-ph" aria-hidden="true"><Icon name="listings" size={24} /></span>}
      <span className="listing-mini-main"><strong>{listing.title}</strong><span className="muted">{[money(listing.price), listing.place].filter(Boolean).join(' · ')}</span></span>
      <Icon name="right" size={18} />
    </Link>
  );
}

/** A post that was not made here can be tied to a product, so comments on it are answered about that product. */
/** The post the comment was left on: its picture or video, its words and a way to open it on Instagram. */
/** Brings in posts from before the account was connected, with their comments. A deliberate step: the publishing service charges for each post it imports. */
function ImportOlder({ onDone }: { onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(90);
  const act = useAction();
  const announce = useAnnounce();
  const run = () => void act.run('import', async () => {
    const r = await api<{ imported: { imported: number } | null; comments: number; added: number; postsRead: number }>('/api/inbox/import-history', { body: { days, posts: days > 90 ? 100 : 50 } });
    announce(`${r.imported?.imported ?? 0} posts imported, ${r.postsRead} read, ${r.added} new comments that still need a reply.`); setOpen(false); await onDone();
  });
  return (
    <div className="imp-older">
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen((x) => !x)}><Icon name="plan" size={18} />Earlier posts</button>
      {open && <div className="imp-pop card stack-s" role="group" aria-label="Import earlier posts">
        <p className="small"><strong>Bring in earlier posts and their comments.</strong> Only comments you have not answered are added. Each post imported is charged by the publishing service, so choose how far back you need.</p>
        <div className="row wrap"><label htmlFor="imp-days" className="sr-only">How far back</label>
          <select id="imp-days" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 6 months</option><option value={365}>Last 12 months</option><option value={730}>Last 2 years</option></select>
          <button type="button" className="btn btn-primary btn-small" disabled={!!act.busy} onClick={run}>{act.busy ? 'Importing… this can take a few minutes' : 'Import'}</button></div>
        <p className="muted small">Up to {days > 90 ? 100 : 50} posts per run, newest first.</p>
        <ErrorNote error={act.error} />
      </div>}
    </div>
  );
}

export function OriginalPost({ postRef, fallback }: { postRef: string; fallback: string | null }) {
  const q = useQuery<{ caption: string | null; mediaUrl: string | null; video: boolean; permalink: string | null; publishedAt: string | null; product: string | null }>(`/api/inbox/posts/${encodeURIComponent(postRef)}/preview`);
  const [broken, setBroken] = useState(false);
  const p = q.data, caption = p?.caption ?? fallback;
  return (
    <figure className="og-post" aria-label="The post this comment is on">
      {p?.mediaUrl && !broken ? (p.video
        ? <video className="og-media" src={p.mediaUrl} controls muted playsInline preload="metadata" onError={() => setBroken(true)} />
        : <img className="og-media" src={p.mediaUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />)
        : <div className="og-media og-empty" aria-hidden="true"><Icon name="instagram" size={24} /></div>}
      <figcaption>
        <p className="og-label"><Link to={`/insights/post/${encodeURIComponent(postRef)}`}>Your post</Link>{p?.publishedAt ? ` · ${relTime(p.publishedAt)}` : ''}{p?.product ? ` · about ${p.product}` : ''}</p>
        <p className="og-caption">{caption ?? (q.loading ? 'Loading the post…' : 'This post has no caption.')}</p>
        {p?.permalink && <a className="btn btn-small" href={p.permalink} target="_blank" rel="noreferrer">Open on Instagram<Icon name="external" size={15} /></a>}
      </figcaption>
    </figure>
  );
}

function PostProduct({ item, onChanged }: { item: InboxItem; onChanged: () => Promise<void> }) {
  const products = useQuery<{ id: string; title: string; status: string }[]>('/api/listings', ['listing.updated']);
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  const confirmed = (products.data ?? []).filter((p) => p.status === 'verified');
  const set = (listingId: string) => void act.run('link', async () => {
    const r = await api<{ redrafted: number }>(`/api/inbox/posts/${encodeURIComponent(item.postRef!)}/product`, { method: 'PUT', body: { listingId: listingId || null } });
    announce(listingId ? `Saved. ${r.redrafted} waiting ${r.redrafted === 1 ? 'reply was' : 'replies were'} redrafted about it.` : 'This post is no longer tied to a product.'); await onChanged();
  });
  return (
    <div className="post-product">
      <label htmlFor={id}>This post is about</label>
      <select id={id} value={item.postListingId ?? ''} disabled={!!act.busy || !products.data} onChange={(e) => set(e.target.value)}>
        <option value="">No product chosen</option>
        {confirmed.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <span className="muted small">{act.busy ? 'Saving…' : item.postListingId ? 'Comments on it are answered about this product.' : 'Choose one and comments on it are answered about that product.'}</span>
      <ErrorNote error={act.error} />
    </div>
  );
}

/** Until the brand setup is done, replies are written in a generic voice and can promise nothing. */
function BrandNudge() {
  const q = useQuery<{ completedAt?: string | null }>('/api/brand-profile');
  if (!q.data || q.data.completedAt) return null;
  return <p className="note"><span>Replies are written in a general voice until you describe yours. Add your voice and your shipping, returns and sizing policies, and replies can answer those questions too.</span><Link className="btn btn-small" to="/settings#brand">Set up brand voice</Link></p>;
}

function Conversation({ item, canDm, onBack, onChanged }: { item: InboxItem; canDm?: boolean; onBack: () => void; onChanged: () => Promise<void> }) {
  const [text, setText] = useState('');
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  useEffect(() => { setText(''); act.setError(null); /* a new conversation starts with an empty box */ }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [via, setVia] = useState<'public' | 'dm'>('public');
  const dmOk = item.kind === 'comment' && !!canDm && !!item.hasAuthor;
  // A private message arrives with nothing around it, so its wording names the comment and carries the link.
  // Switching only swaps the text while it is still the untouched draft.
  const swap = (to: 'public' | 'dm') => { setVia(to); setText((cur) => (to === 'dm' && item.draftDm && cur === item.draftReply ? item.draftDm : to === 'public' && item.draftReply && cur === item.draftDm ? item.draftReply : cur)); };
  const limit = item.kind === 'comment' && via === 'public' ? 300 : 1000;
  const open = ['new', 'drafted', 'failed'].includes(item.status);
  const intent = intentOf(item);
  const send = () => void act.run('send', async () => { await api(`/api/inbox/${item.id}/reply`, { body: { text, via: dmOk ? via : 'public' } }); announce(`Reply sent to ${item.from}.`); setText(''); await onChanged(); });
  const draft = () => void act.run('draft', async () => {
    if (item.draftReply) { setText(via === 'dm' && dmOk && item.draftDm ? item.draftDm : item.draftReply); return; }
    const r = await api<{ draft_reply: string | null }>(`/api/inbox/${item.id}/draft`, { body: {} });
    setText(r.draft_reply ?? ''); await onChanged();
  });
  const resolve = () => void act.run('resolve', async () => { await api(`/api/inbox/${item.id}/dismiss`, { body: {} }); announce('Marked resolved.'); await onChanged(); });
  const hide = (hidden: boolean) => { if (hidden && !window.confirm('Hide this comment on Instagram? Other people will no longer see it. The person who wrote it is not told.')) return; void act.run('hide', async () => { await api(`/api/inbox/${item.id}/hide`, { body: { hidden } }); announce(hidden ? 'Comment hidden on Instagram.' : 'Comment is visible on Instagram again.'); await onChanged(); }); };
  const addContact = () => void act.run('crm', async () => { const r = await api<{ id: string }>(`/api/inbox/${item.id}/contact`, { body: {} }); announce(`@${item.from} added to your CRM.`); await onChanged(); void r; });
  const addLead = () => void act.run('lead', async () => { await api(`/api/inbox/${item.id}/lead`, { body: {} }); announce(`${item.from} ${w('added to your leads.')}`); await onChanged(); });
  return (
    <section className="card convo" aria-label={`Conversation with ${item.from}`}>
      <header className="convo-head">
        <button type="button" className="icon-btn convo-back" aria-label="Back to conversations" onClick={onBack}><Icon name="left" /></button>
        <Avatar name={item.from} size="l" />
        <div className="convo-who"><h2>@{item.from || 'unknown'}</h2><p className="muted icon-line"><Icon name="instagram" size={18} />{item.kind === 'dm' ? 'Instagram DM' : 'Instagram comment'} · {new Date(item.receivedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></div>
        {open ? <button type="button" className="btn" disabled={!!act.busy} onClick={resolve}><Icon name="check" size={18} />Resolve</button> : <Chip tone={item.status === 'replied' ? 'green' : 'neutral'} label={item.status === 'replied' ? (item.autoReplied ? 'Auto-sent' : 'Replied') : 'Resolved'} />}
      </header>
      {item.listing && <ListingMini listing={item.listing} />}
      {item.kind === 'comment' && item.postRef ? <OriginalPost key={item.postRef} postRef={item.postRef} fallback={item.context} /> : item.context && <p className="muted small quote-line">On your post: {item.context}</p>}
      {item.kind === 'comment' && item.postRef && !item.postMadeHere && <PostProduct item={item} onChanged={onChanged} />}
      <div className="thread">
        <p className={`bubble${item.hiddenAt ? ' is-hidden' : ''}`}>{item.body}</p>
        {item.hiddenAt && <p className="muted small">Hidden on Instagram{item.hiddenAuto ? ' automatically, as spam' : ''}. <button type="button" className="link-btn" disabled={!!act.busy} onClick={() => hide(false)}>Show it again</button></p>}
        {!!item.tags?.length && <p className="tag-line">{item.tags.map((t) => <span key={t} className={`pill${t === 'buying_interest' ? ' pill-green' : t === 'complaint' || t === 'order_issue' ? ' pill-red' : ''}`}>{TAG_LABEL[t] ?? t}</span>)}</p>}
        <p className="muted small">{clock(item.receivedAt)} · {relTime(item.receivedAt)}</p>
        {item.intent !== 'other' && <p className="hint-pill"><Icon name="plan" size={16} /><em>{intent.long}</em></p>}
        {item.status === 'replied' && <><p className="bubble bubble-out">{item.replyText}</p><p className="muted small bubble-meta">{item.autoReplied ? 'Sent automatically' : 'You replied'}{item.repliedAt ? ` · ${relTime(item.repliedAt)}` : ''}</p></>}
      </div>
      {item.status === 'sending' && <p className="muted" role="status">Sending your reply…</p>}
      {open && (
        <div className="reply-box">
          <label htmlFor={id} className="reply-label">{item.kind === 'dm' ? 'Reply in DM' : via === 'dm' && dmOk ? 'Message the commenter' : 'Reply to comment'}</label>
          {dmOk && (
        <div className="via">
          <div className="segmented" role="group" aria-label="Where to reply">
            <button type="button" aria-pressed={via === 'public'} onClick={() => swap('public')}>Reply under the post</button>
            <button type="button" aria-pressed={via === 'dm'} onClick={() => swap('dm')}>Send as a DM</button>
          </div>
          {via === 'dm' && <p className="muted small">Instagram allows one private message per comment, within 7 days of it. If they answer, the conversation continues in your inbox.</p>}
        </div>
      )}
          <div className="reply-field">
            <textarea id={id} rows={3} maxLength={limit} value={text} placeholder="Write a reply…" onChange={(e) => setText(e.target.value)} />
            <div className="reply-actions">
              <span className="muted small">{text.length} / {limit}</span>
              <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={draft}><Icon name="sparkle" size={16} />{act.busy === 'draft' ? 'Writing…' : 'Draft reply'}</button>
              <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy || !text.trim()} onClick={send}>{act.busy === 'send' ? 'Sending…' : 'Send reply'}</button>
            </div>
          </div>
          {!!item.options?.length && via !== 'dm' && (
            <div className="reply-options" role="group" aria-label="Other ways to answer">
              <p className="muted small">Other ways to answer</p>
              {[item.draftReply, ...item.options].filter((o): o is string => !!o && o !== text).slice(0, 3).map((o) => <button key={o} type="button" className="reply-option" onClick={() => setText(o)}>{o}</button>)}
            </div>)}
          {item.lastError && <p className="note note-red" role="alert">{item.lastError}</p>}
        </div>
      )}
      <ErrorNote error={act.error} />
      <div className="row wrap">
        {item.contactId ? <Link className="btn btn-small" to={`/clients/nurture?contact=${item.contactId}`}><Icon name="leads" size={16} />Open in CRM</Link> : item.from && <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={addContact}><Icon name="leads" size={16} />Add to CRM</button>}
        {item.leadId ? <Link className="btn btn-small" to={`/leads?tab=leads&lead=${item.leadId}`}><Icon name="capture" size={16} />{w('Open in leads')}</Link> : <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={addLead}><Icon name="capture" size={16} />{w('Add to leads')}</button>}
        {item.kind === 'comment' && !item.hiddenAt && <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => hide(true)}>{act.busy === 'hide' ? 'Hiding…' : 'Hide on Instagram'}</button>}
        {open && item.draftReply && <Link className="btn btn-small btn-quiet" to={`/drafts?item=${item.id}`}>Open the draft</Link>}
      </div>
    </section>
  );
}

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('item');
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [kind, setKind] = useState<'all' | 'dm' | 'comment' | 'buy' | 'ask' | 'problem' | 'praise'>('all');
  const [text, setText] = useState('');
  const q = useQuery<Inbox>('/api/inbox?filter=all', INBOX_EVENTS);
  const act = useAction();
  const announce = useAnnounce();
  const [notice, setNotice] = useState<string | null>(null);
  const searchId = useId();
  const sync = (path: string) => void act.run(path, async () => {
    const r = await api<{ added: number; available: boolean; reason?: string }>(path, { body: {} });
    setNotice(r.available ? null : r.reason ?? null);
    announce(r.added ? `${r.added} new ${r.added === 1 ? 'message' : 'messages'}.` : 'Nothing new.');
    await q.reload();
  });
  const items = q.data?.items;
  const shown = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? []).filter((i) => (tab === 'open' ? isOpen(i) : !isOpen(i)) && (kind === 'all' || (kind === 'buy' ? wantsToBuy(i) : kind === 'ask' ? hasTag(i, ASKS) : kind === 'problem' ? isProblem(i) : kind === 'praise' ? isPraise(i) : i.kind === kind)) && words.every((w) => `${i.from} ${i.body} ${i.listing?.title ?? ''}`.toLowerCase().includes(w)));
  }, [items, tab, kind, text]);
  const countOf = (k: 'buy' | 'ask' | 'problem' | 'praise') => (items ?? []).filter((i) => (tab === 'open' ? isOpen(i) : !isOpen(i)) && (k === 'buy' ? wantsToBuy(i) : k === 'ask' ? hasTag(i, ASKS) : k === 'problem' ? isProblem(i) : isPraise(i))).length;
  const current = (items ?? []).find((i) => i.id === selected) ?? null;
  const select = (id: string | null) => setParams(id ? { item: id } : {}, { replace: true });
  return (
    <div className="page page-xl">
      <BrandNudge />
      <PageHeader title="Instagram inbox" actions={<><ImportOlder onDone={q.reload} /><Link className="btn" to="/engage"><Icon name="comment" size={18} />Engage</Link><Link className="btn" to="/insights"><Icon name="reports" size={18} />Insights</Link><button type="button" className="btn" disabled={!!act.busy} onClick={() => sync('/api/inbox/sync')}><Icon name="refresh" size={18} />{act.busy === '/api/inbox/sync' ? 'Checking…' : 'Check for new'}</button></>}>
        <Handle handle={q.data?.connection?.handle} />
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(d) => (
        <>
          {d.connection && (notice || !d.connection.canInbox) && <p className="note note-amber"><span>{notice ?? 'Instagram has not granted this connection access to messages and comments yet.'} Publishing is not affected.</span><Link className="btn btn-small" to="/settings#instagram">Turn on inbox access</Link></p>}
          {d.replyMode === 'off' && <p className="note">The inbox is off, so new messages are not brought in. <Link to="/automations">Change this in Automations</Link></p>}
          <Tabs label="Inbox sections" value={tab} onChange={(t) => { setTab(t); select(null); }} tabs={[{ id: 'open', label: 'Needs reply', count: d.counts.open }, { id: 'done', label: 'Resolved' }]} />
          <div className={`split split-inbox ${current ? 'has-sel' : ''}`}>
            <section className="card convo-list" aria-label="Conversations">
              <div className="search-field search-block">
                <label htmlFor={searchId} className="sr-only">Search conversations</label>
                <Icon name="search" size={18} />
                <input id={searchId} type="text" inputMode="search" autoComplete="off" placeholder="Search conversations" value={text} onChange={(e) => setText(e.target.value)} />
              </div>
              <div className="chips" role="group" aria-label="Filter by channel">
                {([['all', 'All'], ['buy', 'Wants to buy'], ['ask', 'Questions'], ['problem', 'Problems'], ['praise', 'Praise only'], ['dm', 'DMs'], ['comment', 'Comments']] as const).map(([k, l]) => <button key={k} type="button" className="fchip" aria-pressed={kind === k} onClick={() => setKind(k)}>{l}{k !== 'all' && k !== 'dm' && k !== 'comment' ? ` ${countOf(k)}` : ''}</button>)}
              </div>
              {shown.length === 0 ? (
                <div className="convo-empty">
                  <p className="muted">{tab === 'open' ? 'Nothing needs a reply. New messages and comments are checked every few minutes.' : 'Conversations you answer or resolve are kept here.'}</p>
                  {d.connection?.simulated && tab === 'open' && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => sync('/api/inbox/simulate')}><Icon name="plus" size={16} />Add sample messages</button>}
                </div>
              ) : (
                <ul className="convo-rows">
                  {shown.map((i) => {
                    const intent = intentOf(i);
                    return (
                      <li key={i.id}>
                        <button type="button" className={`convo-row ${i.id === selected ? 'is-on' : ''}`} aria-current={i.id === selected ? 'true' : undefined} onClick={() => select(i.id)}>
                          <Avatar name={i.from} />
                          <span className="convo-row-main">
                            <span className="convo-row-top"><strong>@{i.from || 'unknown'}</strong><span className="muted small">{relTime(i.receivedAt)}</span></span>
                            <span className="muted icon-line small"><Icon name={i.kind === 'dm' ? 'dm' : 'comment'} size={16} />{i.kind === 'dm' ? 'DM' : 'Comment'}</span>
                            <span className="convo-snippet">{i.body}</span>
                            {i.status === 'replied' ? <span className="pill pill-green">{i.autoReplied ? 'Auto-sent' : 'Replied'}</span> : i.status === 'dismissed' ? <span className="pill">{i.hiddenAt ? 'Hidden' : 'Resolved'}</span> : <span className="pill pill-warm">{intent.label}</span>}
                            {wantsToBuy(i) && i.status !== 'dismissed' && <span className="pill pill-green">Wants to buy</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {d.connection?.simulated && shown.length > 0 && tab === 'open' && <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => sync('/api/inbox/simulate')}>Add sample messages</button>}
            </section>
            {current ? <Conversation item={current} canDm={d.connection?.canPrivateReply} onBack={() => select(null)} onChanged={q.reload} /> : (
              <section className="card convo convo-none"><Empty title="Choose a conversation"><p className="muted">Pick a message or comment on the left to read it and reply.</p></Empty></section>
            )}
          </div>
        </>
      )}</PageState>
    </div>
  );
}

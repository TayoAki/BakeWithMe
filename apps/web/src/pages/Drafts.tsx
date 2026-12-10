import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Avatar, Empty, ErrorNote, Icon, PageHeader, PageState, Tabs, relTime } from '../ui';
import { CATEGORIES, INBOX_EVENTS, OriginalPost, TAG_LABEL, categoryOf, type Inbox, type InboxItem } from './Inbox';
import { w } from '../product';


function DraftCard({ item, canDm, onChanged, onNext }: { item: InboxItem; canDm?: boolean; onChanged: () => Promise<void>; onNext: () => void }) {
  const [text, setText] = useState(item.draftReply ?? '');
  const [why, setWhy] = useState(false);
  const [saved, setSaved] = useState(false);
  const act = useAction();
  const announce = useAnnounce();
  const id = useId();
  useEffect(() => { setText(item.draftReply ?? ''); setSaved(false); }, [item.id, item.draftReply]);
  const [via, setVia] = useState<'public' | 'dm'>('public');
  const dmOk = item.kind === 'comment' && !!canDm && !!item.hasAuthor;
  const limit = item.kind === 'comment' && via === 'public' ? 300 : 1000;
  const dirty = text !== (item.draftReply ?? '');
  const tone = (t: 'shorter' | 'warmer') => void act.run(t, async () => { const r = await api<{ reply: string }>(`/api/inbox/${item.id}/draft`, { body: { tone: t, text } }); setText(r.reply); await onChanged(); });
  const regenerate = () => void act.run('regen', async () => { const r = await api<{ draft_reply: string | null }>(`/api/inbox/${item.id}/draft`, { body: {} }); setText(r.draft_reply ?? ''); await onChanged(); });
  const save = () => void act.run('save', async () => { await api(`/api/inbox/${item.id}`, { method: 'PATCH', body: { draftReply: text } }); setSaved(true); await onChanged(); });
  const send = () => void act.run('send', async () => { await api(`/api/inbox/${item.id}/reply`, { body: { text, via: dmOk ? via : 'public' } }); announce(`Reply sent to ${item.from}.`); onNext(); await onChanged(); });
  const discard = () => void act.run('discard', async () => { await api(`/api/inbox/${item.id}/dismiss`, { body: {} }); announce('Draft discarded. The conversation is marked resolved.'); onNext(); await onChanged(); });
  return (
    <section className="card draft" aria-label={`Reply draft for ${item.from}`}>
      <header className="draft-head">
        <Avatar name={item.from} size="l" />
        <div className="convo-who"><h2>@{item.from || 'unknown'}</h2><p className="muted">{item.kind === 'dm' ? 'Instagram DM' : 'Instagram comment'} · {categoryOf(item)}</p></div>
        <span className="pill pill-warm pill-l">Needs review</span>
      </header>
      {item.kind === 'comment' && item.postRef && <div className="draft-part"><h3>The post they commented on</h3><OriginalPost key={item.postRef} postRef={item.postRef} fallback={item.context} /></div>}
      <div className="draft-part"><h3>Their message</h3><p className="their-msg">{item.body}</p><p className="muted small">{new Date(item.receivedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></div>
      <div className="draft-part">
        <label htmlFor={id} className="h3-label">Your reply</label>
        <textarea id={id} rows={5} maxLength={limit} value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} placeholder="Write a reply, or ask for a new suggestion." />
        <div className="row wrap">
          <button type="button" className="btn btn-small" disabled={!!act.busy || !text.trim()} onClick={() => tone('shorter')}><Icon name="settings" size={16} />{act.busy === 'shorter' ? 'Shortening…' : 'Shorter'}</button>
          <button type="button" className="btn btn-small" disabled={!!act.busy || !text.trim()} onClick={() => tone('warmer')}><Icon name="heart" size={16} />{act.busy === 'warmer' ? 'Warming…' : 'Warmer'}</button>
          <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={regenerate}><Icon name="refresh" size={16} />{act.busy === 'regen' ? 'Writing…' : 'Regenerate'}</button>
          <span className="muted small push">{text.length} / {limit}</span>
        </div>
      </div>
      <div className="why">
        <button type="button" className="why-head" aria-expanded={why} onClick={() => setWhy((w) => !w)}><span className={`chev ${why ? 'is-open' : ''}`}><Icon name="down" size={16} /></span>Why this reply?</button>
        {why && <p className="muted">{item.reason ?? w('Shebly wrote this from the message and your confirmed listing facts. It never states a price or availability that is not on the listing.')}</p>}
      </div>
      {dmOk && (
        <div className="via">
          <div className="segmented" role="group" aria-label="Where to reply">
            <button type="button" aria-pressed={via === 'public'} onClick={() => setVia('public')}>Reply under the post</button>
            <button type="button" aria-pressed={via === 'dm'} onClick={() => setVia('dm')}>Send as a DM</button>
          </div>
          {via === 'dm' && <p className="muted small">Instagram allows one private message per comment, within 7 days of it. If they answer, the conversation continues in your inbox.</p>}
        </div>
      )}
      {item.lastError && <p className="note note-red" role="alert">{item.lastError}</p>}
      <ErrorNote error={act.error} />
      <footer className="draft-foot">
        <button type="button" className="link-btn" disabled={!!act.busy} onClick={discard}>Discard</button>
        <span className="push" />
        {saved && !dirty && <span className="muted small" role="status">Saved</span>}
        <button type="button" className="btn" disabled={!!act.busy || !dirty} onClick={save}>{act.busy === 'save' ? 'Saving…' : 'Save draft'}</button>
        <button type="button" className="btn btn-primary" disabled={!!act.busy || !text.trim()} onClick={send}>{act.busy === 'send' ? 'Sending…' : 'Approve & send'}</button>
      </footer>
    </section>
  );
}

export function DraftsPage() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'review' | 'sent'>('review');
  const [cat, setCat] = useState<'all' | 'buy' | 'ask' | 'problem' | 'praise' | 'other'>('all');
  const q = useQuery<Inbox>('/api/inbox?filter=all', INBOX_EVENTS);
  return (
    <div className="page page-xl">
      <PageHeader title="Reply drafts"><p className="muted lead-line">Review responses before sending.</p></PageHeader>
      <PageState q={q}>{(d) => {
        const waiting = d.items.filter((i) => ['new', 'drafted', 'failed'].includes(i.status));
        const inCat = (i: InboxItem, c: typeof cat) => c === 'all' || (c === 'other' ? !CATEGORIES.some((x) => x.is(i)) : CATEGORIES.find((x) => x.id === c)!.is(i));
        const drafts = waiting.filter((i) => inCat(i, cat));
        const sent = d.items.filter((i) => i.status === 'replied');
        const current = drafts.find((i) => i.id === params.get('item')) ?? drafts[0];
        const pick = (id: string | null) => setParams(id ? { item: id } : {}, { replace: true });
        return (
          <>
            <Tabs label="Draft sections" value={tab} onChange={setTab} tabs={[{ id: 'review', label: 'Needs review', count: waiting.length }, { id: 'sent', label: 'Sent' }]} />
            {tab === 'review' && waiting.length > 0 && <div className="chips draft-cats" role="group" aria-label="Filter drafts by what the message is">
              {([['all', 'All'], ...CATEGORIES.map((c) => [c.id, c.label]), ['other', 'Other']] as [typeof cat, string][]).map(([k, l]) => <button key={k} type="button" className="fchip" aria-pressed={cat === k} onClick={() => { setCat(k); pick(null); }}>{l} {waiting.filter((i) => inCat(i, k)).length}</button>)}
            </div>}
            {tab === 'sent' ? (
              sent.length === 0 ? <Empty title="Nothing sent yet"><p className="muted">Replies you approve, and replies sent by your auto-send templates, are listed here.</p></Empty> : (
                <ul className="card list">
                  {sent.map((i) => (
                    <li key={i.id} className="sent-row">
                      <Avatar name={i.from} />
                      <div className="sent-main"><p><strong>@{i.from}</strong> <span className="muted small">· {i.kind === 'dm' ? 'DM' : 'Comment'} · {i.repliedAt ? relTime(i.repliedAt) : ''}</span></p><p className="muted">{i.body}</p><p>{i.replyText}</p></div>
                      <span className={`pill ${i.autoReplied ? 'pill-warm' : 'pill-green'}`}>{i.autoReplied ? 'Auto-sent' : 'Approved'}</span>
                    </li>
                  ))}
                </ul>
              )
            ) : !current ? (
              <Empty title={cat === 'all' ? 'No drafts to review' : 'Nothing in this group'}><p className="muted">{cat === 'all' ? 'When a message or comment comes in, Shebly drafts a reply and it waits here for you.' : 'No waiting drafts fit this filter. Choose another group above.'}</p><div className="row center"><Link className="btn" to="/inbox">Open the inbox</Link></div></Empty>
            ) : (
              <div className="split split-drafts">
                <DraftCard key={current.id} item={current} canDm={d.connection?.canPrivateReply} onChanged={q.reload} onNext={() => pick(null)} />
                <div className="stack-l">
                  <section className="card" aria-labelledby="ctx-title">
                    <h2 id="ctx-title">Conversation context</h2>
                    {current.listing && <Link to={`/listings/${current.listing.id}`} className="ctx-listing">{current.listing.cover ? <img src={current.listing.cover} alt="" /> : <span className="listing-mini-ph" aria-hidden="true"><Icon name="listings" size={24} /></span>}<strong>{current.listing.title}</strong></Link>}
                    <dl className="kv2">
                      <div><dt>Category</dt><dd>{categoryOf(current)}</dd></div>
                      {!!current.tags?.length && <div><dt>About</dt><dd>{current.tags.filter((t) => t !== 'emoji_only').map((t) => TAG_LABEL[t] ?? t).join(', ') || 'Emoji only'}</dd></div>}
                      <div><dt>Channel</dt><dd>{current.kind === 'dm' ? 'Instagram DM' : 'Instagram comment'}</dd></div>
                      <div><dt>Received</dt><dd>{relTime(current.receivedAt)}</dd></div>
                      {current.leadId && <div><dt>{w('Lead')}</dt><dd><Link to={`/leads?tab=leads&lead=${current.leadId}`}>{w('Open in leads')}</Link></dd></div>}
                    </dl>
                  </section>
                  <section className="card" aria-labelledby="rel-title">
                    <h2 id="rel-title">Other drafts</h2>
                    {drafts.length <= 1 ? <p className="muted">This is the only draft waiting.</p> : (
                      <ul className="rel-list rel-scroll">{drafts.filter((i) => i.id !== current.id).slice(0, 60).map((i) => (
                        <li key={i.id}><button type="button" className="rel-row" onClick={() => pick(i.id)}><Avatar name={i.from} /><span className="rel-main"><strong>@{i.from}</strong><span className="muted small rel-snip">{i.body}</span></span><span className={`pill${categoryOf(i) === 'Wants to buy' ? ' pill-green' : categoryOf(i) === 'Problems' ? ' pill-hot' : ''}`}>{categoryOf(i)}</span><Icon name="right" size={18} /></button></li>
                      ))}</ul>
                    )}
                  </section>
                </div>
              </div>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

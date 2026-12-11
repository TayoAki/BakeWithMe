// One Instagram post, opened up: the post itself, the product it shows, what it could be worth, and every comment on it.
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, Icon, PageHeader, PageState, relTime } from '../ui';
import { TAG_LABEL } from './Inbox';

interface Comment { id: string; from: string; body: string; receivedAt: string; status: string; tags: string[] | null; sentiment: string | null; replyText: string | null; repliedAt: string | null; leadId: string | null; leadValue: number | null }
interface Detail {
  kind: { name: string; average: number; n: number } | null;
  ref: string; caption: string | null; product: { listingId: string; title: string; price: number | null; matchedBy: 'post' | 'auto' | 'you' } | null;
  suggestion: { listingId: string | null; product: string | null; confidence: number; reason: string; saw: string } | null;
  numbers: { comments: number; people: number; interested: number; waiting: number; rate: number; potential: number | null; estimate: number | null; leads: number; leadValue: number; sold: number; orders: number };
  byTag: { tag: string; n: number }[]; comments: Comment[];
}
interface Preview { caption: string | null; mediaUrl: string | null; video: boolean; permalink: string | null; publishedAt: string | null }
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const OPEN = ['new', 'drafted', 'failed', 'sending'];

function Media({ postRef }: { postRef: string }) {
  const q = useQuery<Preview>(`/api/inbox/posts/${encodeURIComponent(postRef)}/preview`);
  const [broken, setBroken] = useState(false);
  const p = q.data;
  return (
    <div className="pd-media">
      {p?.mediaUrl && !broken ? (p.video
        ? <video src={p.mediaUrl} controls playsInline preload="metadata" onError={() => setBroken(true)} />
        : <img src={p.mediaUrl} alt="The post" referrerPolicy="no-referrer" onError={() => setBroken(true)} />)
        : <div className="pd-media-empty"><Icon name="instagram" size={32} /><p className="muted small">{q.loading ? 'Loading the post…' : 'Instagram did not hand over this post\'s picture. Open it on Instagram to see it.'}</p></div>}
      <p className="muted small">{p?.publishedAt ? `Posted ${new Date(p.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</p>
      {p?.permalink && <a className="btn" href={p.permalink} target="_blank" rel="noreferrer">Open on Instagram<Icon name="external" size={16} /></a>}
    </div>
  );
}

function ProductMatch({ d, reload }: { d: Detail; reload: () => Promise<unknown> }) {
  const act = useAction();
  const announce = useAnnounce();
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState('');
  const products = useQuery<{ id: string; title: string; facts?: { price?: number | string } }[]>(picking ? '/api/listings' : null);
  const found = useMemo(() => { const w = text.trim().toLowerCase().split(/\s+/).filter(Boolean); return (products.data ?? []).filter((p) => w.every((x) => p.title.toLowerCase().includes(x))).slice(0, 8); }, [products.data, text]);
  const ref = encodeURIComponent(d.ref);
  const tie = (listingId: string | null) => void act.run('tie', async () => { await api(`/api/inbox/posts/${ref}/product`, { method: 'PUT', body: { listingId } }); setPicking(false); setText(''); await reload(); });
  const look = () => void act.run('look', async () => { const r = await api<{ status: string; product: string | null; reason: string; sawPicture?: boolean }>(`/api/inbox/posts/${ref}/match`, { method: 'POST' }); announce(r.status === 'tied' ? `Matched to ${r.product}.` : r.status === 'suggested' ? `Possibly ${r.product}.` : r.reason || 'No product fits this post.'); await reload(); });
  const answer = (accept: boolean) => void act.run('answer', async () => { await api(`/api/inbox/posts/${ref}/suggestion`, { body: { accept } }); await reload(); });
  return (
    <section className="card stack-s" aria-labelledby="pd-prod">
      <h2 className="ins-h" id="pd-prod">Product in this post</h2>
      {d.product ? <p className="pd-product"><Link to={`/listings/${d.product.listingId}`}><strong>{d.product.title}</strong></Link><span className="muted"> · {d.product.price !== null ? usd(d.product.price) : 'No price'}</span><span className="muted small pv-sub">{d.product.matchedBy === 'post' ? 'This post was made here for this product.' : d.product.matchedBy === 'auto' ? 'Matched from the post by itself. Change it if it is wrong.' : 'Chosen by you.'}</span></p>
        : d.suggestion?.listingId ? <p className="pd-product">Possibly <strong>{d.suggestion.product}</strong><span className="muted small pv-sub">{d.suggestion.reason}</span></p>
        : d.kind ? <p className="pd-product">A custom {d.kind.name}, not in your catalogue.<span className="muted small pv-sub">Valued at {usd(d.kind.average)}, the average of your {d.kind.n} {d.kind.name} prices. Choose a product if one fits better.</span></p>
        : <p className="muted">{d.suggestion ? `No product was matched.${d.suggestion.reason ? ` ${d.suggestion.reason}` : ''}` : 'Not matched to a product yet.'}</p>}
      {d.suggestion?.saw && <p className="muted small">What the post shows: {d.suggestion.saw}.</p>}
      <div className="row wrap">
        {!d.product && d.suggestion?.listingId && <><button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={() => answer(true)}>Yes, that one</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => answer(false)}>No</button></>}
        {d.product?.matchedBy !== 'post' && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => setPicking((x) => !x)}>{d.product ? 'Change product' : 'Choose the product'}</button>}
        {d.product?.matchedBy !== 'post' && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={look}>{act.busy === 'look' ? 'Looking at the post…' : 'Look again'}</button>}
        {d.product && d.product.matchedBy !== 'post' && <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => tie(null)}>Remove</button>}
      </div>
      {picking && <div className="stack-s"><label className="sr-only" htmlFor="pd-find">Find a product</label><input id="pd-find" type="text" autoFocus placeholder="Type part of the product's name" value={text} onChange={(e) => setText(e.target.value)} />
        {products.loading ? <p className="muted small">Loading your catalogue…</p> : <ul className="pd-pick">{found.map((p) => <li key={p.id}><button type="button" disabled={!!act.busy} onClick={() => tie(p.id)}><span>{p.title}</span>{p.facts?.price ? <span className="muted">{usd(Number(p.facts.price))}</span> : null}</button></li>)}{found.length === 0 && <li className="muted small">Nothing in your catalogue matches that.</li>}</ul>}</div>}
      <ErrorNote error={act.error} />
    </section>
  );
}

export function PostDetailPage() {
  const { ref = '' } = useParams();
  const q = useQuery<Detail>(`/api/community/posts/${encodeURIComponent(ref)}`, ['inbox.updated']);
  const [show, setShow] = useState<'all' | 'open' | 'interested'>('all');
  return (
    <div className="page page-wide">
      <PageHeader title="Post" back={{ to: '/insights', label: 'Insights' }} />
      <PageState q={q}>{(d) => {
        const n = d.numbers, list = d.comments.filter((c) => show === 'all' || (show === 'open' ? OPEN.includes(c.status) : (c.tags ?? []).some((t) => ['buying_interest', 'price', 'sizing'].includes(t))));
        return (
          <div className="pd-grid">
            <div className="stack"><Media postRef={d.ref} /><section className="card"><h2 className="ins-h">Caption</h2><p className="pd-caption">{d.caption ?? 'No caption.'}</p></section></div>
            <div className="stack">
              <div className="ins-tiles">
                <div className="ins-tile"><p className="ins-tile-label">Comments</p><p className="ins-tile-value">{n.comments}</p><p className="muted small">from {n.people} {n.people === 1 ? 'person' : 'people'} · {n.waiting} waiting for a reply</p></div>
                <div className="ins-tile"><p className="ins-tile-label">Interested</p><p className="ins-tile-value">{n.interested}</p><p className="muted small">asked about price, size or buying · {n.leads} open {n.leads === 1 ? 'lead' : 'leads'}{n.leadValue ? ` worth ${usd(n.leadValue)}` : ''}</p></div>
                <div className="ins-tile"><p className="ins-tile-label">Could be worth</p><p className="ins-tile-value">{n.estimate !== null ? usd(n.estimate) : '—'}</p><p className="muted small">{n.estimate !== null ? `If ${n.rate}% of interested people buy. Up to ${usd(n.potential ?? 0)}.${d.kind ? ` Based on the average of your ${d.kind.n} ${d.kind.name} prices (${usd(d.kind.average)}).` : ''}` : 'Tie this post to a product to work this out.'}</p></div>
                <div className="ins-tile"><p className="ins-tile-label">Sold</p><p className="ins-tile-value">{n.orders ? usd(n.sold) : '—'}</p><p className="muted small">{n.orders ? `${n.orders} ${n.orders === 1 ? 'order' : 'orders'} from links in replies` : 'No orders traced to this post yet.'}</p></div>
              </div>
              <ProductMatch d={d} reload={q.reload} />
              <section className="card stack-s" aria-labelledby="pd-c">
                <div className="row-between wrap"><h2 className="ins-h" id="pd-c">Comments</h2>
                  <div className="chips" role="group" aria-label="Show">{([['all', `All ${d.comments.length}`], ['open', `Needs reply ${n.waiting}`], ['interested', `Interested ${d.comments.filter((c) => (c.tags ?? []).some((t) => ['buying_interest', 'price', 'sizing'].includes(t))).length}`]] as const).map(([k, l]) => <button key={k} type="button" className="fchip" aria-pressed={show === k} onClick={() => setShow(k)}>{l}</button>)}</div></div>
                {d.byTag.length > 0 && <p className="muted small">What they wrote about: {d.byTag.slice(0, 6).map((t) => `${TAG_LABEL[t.tag] ?? t.tag} ${t.n}`).join(' · ')}</p>}
                <ul className="pd-comments">{list.map((c) => (
                  <li key={c.id}>
                    <div className="pd-c-head"><strong>@{c.from}</strong><span className="muted small">{relTime(c.receivedAt)}</span>
                      {(c.tags ?? []).filter((t) => t !== 'emoji_only').slice(0, 3).map((t) => <span key={t} className={`pill${t === 'buying_interest' ? ' pill-green' : t === 'complaint' || t === 'order_issue' ? ' pill-hot' : ''}`}>{TAG_LABEL[t] ?? t}</span>)}
                      {c.leadId && <Link className="pill pill-green" to="/leads?tab=leads">Lead{c.leadValue ? ` · ${usd(c.leadValue)}` : ''}</Link>}</div>
                    <p className="pd-c-body">{c.body}</p>
                    {c.replyText ? <p className="pd-c-reply"><span className="muted small">You replied{c.repliedAt ? ` ${relTime(c.repliedAt)}` : ''}:</span> {c.replyText}</p>
                      : OPEN.includes(c.status) ? <Link className="btn btn-small" to={`/inbox?item=${c.id}`}>Reply</Link> : <span className="muted small">Resolved without a reply</span>}
                  </li>))}{list.length === 0 && <li className="muted">None.</li>}</ul>
              </section>
            </div>
          </div>
        );
      }}</PageState>
    </div>
  );
}

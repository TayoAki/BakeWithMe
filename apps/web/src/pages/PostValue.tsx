// What each post is worth: who showed interest under it, an estimate of sales, and real orders from the store.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, relTime } from '../ui';

interface Suggestion { listingId: string | null; product: string | null; confidence: number; reason: string; saw: string }
interface Post { priceBasis: 'product' | 'kind' | null; kind: { name: string; average: number; n: number } | null; matchedBy: 'auto' | 'you' | 'post' | null; suggestion: Suggestion | null; ref: string; caption: string | null; listingId: string | null; product: string | null; price: number | null; comments: number; people: number; interested: number; ready: number; waiting: number; potential: number | null; estimate: number | null; sold: number; orders: number }
interface Value { pipeline: { open: number; leads: number; won: number }; days: number; rate: number; currency: string; store: { platform: string; orders: boolean; syncedAt: string | null } | null; totals: { estimate: number; potential: number; sold: number; orders: number; byLink: number; byCoupon: number; otherInstagram: number; unmatched: number }; posts: Post[] }

export function PostValue({ days }: { days: number }) {
  const q = useQuery<Value>(`/api/community/post-value?days=${days}`, ['inbox.updated']);
  const act = useAction();
  const announce = useAnnounce();
  const [rate, setRate] = useState<string | null>(null);
  const d = q.data;
  if (!d) return null;
  const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: d.currency || 'USD', maximumFractionDigits: 0 }).format(n);
  const saveRate = () => { const n = Number(rate); if (rate === null || !Number.isFinite(n) || n < 0 || n > 100) return; void act.run('rate', async () => { await api('/api/community/sale-rate', { method: 'PUT', body: { rate: n } }); setRate(null); await q.reload(); }); };
  const sync = () => void act.run('sync', async () => { const r = await api<{ read: number; kept: number; failed: string[] }>('/api/community/orders/sync', { method: 'POST' }); announce(r.failed.length ? r.failed[0] : `${r.read} ${r.read === 1 ? 'order' : 'orders'} read, ${r.kept} from Instagram.`); await q.reload(); });
  const match = (ref: string) => void act.run(`m:${ref}`, async () => { const r = await api<{ status: string; product: string | null; reason: string }>(`/api/inbox/posts/${encodeURIComponent(ref)}/match`, { method: 'POST' }); announce(r.status === 'tied' ? `Matched to ${r.product}.` : r.status === 'suggested' ? `Possibly ${r.product}. Check it and accept.` : r.reason || 'No product fits this post.'); await q.reload(); });
  const answer = (ref: string, accept: boolean) => void act.run(`a:${ref}`, async () => { await api(`/api/inbox/posts/${encodeURIComponent(ref)}/suggestion`, { body: { accept } }); await q.reload(); });
  return (
    <section className="card stack" aria-labelledby="pv-h">
      <div><h2 className="ins-h" id="pv-h">What each post is worth</h2>
        <p className="muted small">Estimate: people who asked about price, size or buying under a post, times the price of the product it is about, times the share you expect to buy. Sold: real orders from your store that came from a link sent in a reply to that post.</p></div>
      <div className="ins-tiles">
        <div className="ins-tile"><p className="ins-tile-label">Estimated sales</p><p className="ins-tile-value">{money(d.totals.estimate)}</p><p className="muted small">If {d.rate}% of interested people buy. If all did: {money(d.totals.potential)}.</p></div>
        <div className="ins-tile"><p className="ins-tile-label">Open leads from Instagram</p><p className="ins-tile-value">{money(d.pipeline.open)}</p><p className="muted small">{d.pipeline.leads} {d.pipeline.leads === 1 ? 'person' : 'people'} who asked to buy, each valued at the product's price or the average for what they named. <Link to="/leads?tab=leads">See them</Link></p></div>
        <div className="ins-tile"><p className="ins-tile-label">Sold from Instagram</p><p className="ins-tile-value">{d.store?.orders ? money(d.totals.sold) : 'Not connected'}</p>
          <p className="muted small">{d.store?.orders ? `${d.totals.orders} ${d.totals.orders === 1 ? 'order' : 'orders'}: ${money(d.totals.byLink)} by reply links, ${money(d.totals.byCoupon)} by your coupon, ${money(d.totals.otherInstagram)} other Instagram visits.` : d.store ? 'Orders are read from WooCommerce stores only for now.' : 'Connect your store to see real orders.'}</p></div>
        <div className="ins-tile"><p className="ins-tile-label">Share who buy</p>
          <div className="row"><label className="sr-only" htmlFor="pv-rate">Percent of interested people you expect to buy</label><input id="pv-rate" className="pv-rate" type="number" min={0} max={100} step={0.5} value={rate ?? String(d.rate)} onChange={(e) => setRate(e.target.value)} /><span>%</span>{rate !== null && rate !== String(d.rate) && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={saveRate}>Save</button>}</div>
          <p className="muted small">Your own assumption. Replace it with what you see once real orders come in.</p></div>
      </div>
      {d.posts.length === 0 ? <p className="muted small">No comments on posts in this period.</p> : (
        <div className="pv-scroll"><table className="rows pv-table"><thead><tr><th scope="col">Post (open one for its comments)</th><th scope="col">Product</th><th scope="col">Interested</th><th scope="col">Estimate</th><th scope="col">Sold</th></tr></thead>
          <tbody>{d.posts.map((p) => (
            <tr key={p.ref}>
              <th scope="row"><Link className="ins-post pv-open" to={`/insights/post/${encodeURIComponent(p.ref)}`}>{p.caption ? p.caption.slice(0, 70) : 'A post'}</Link><span className="muted small pv-sub">{p.comments} {p.comments === 1 ? 'comment' : 'comments'} from {p.people} {p.people === 1 ? 'person' : 'people'}</span></th>
              <td>{p.product ? <><Link to={`/listings/${p.listingId}`}>{p.product}</Link><span className="muted small pv-sub">{p.price !== null ? money(p.price) : 'No price'}{p.matchedBy === 'auto' ? ' · matched from the post' : ''}</span>{p.matchedBy === 'auto' && <button type="button" className="link-btn small" disabled={!!act.busy} onClick={() => answer(p.ref, false)}>Not this product</button>}</>
                : p.suggestion?.listingId ? <><span>Possibly {p.suggestion.product}</span><span className="muted small pv-sub">{p.suggestion.reason}</span><span className="row"><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => answer(p.ref, true)}>Yes, that one</button><button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => answer(p.ref, false)}>No</button></span></>
                : <><span>{p.kind ? `A custom ${p.kind.name}` : <span className="muted">{p.suggestion ? 'No product fits' : 'Not matched yet'}</span>}</span>{p.kind && <span className="muted small pv-sub">Not in your catalogue. Valued at {money(p.kind.average)}, the average of your {p.kind.n} {p.kind.name} prices.</span>}{p.suggestion?.saw ? <span className="muted small pv-sub">Shows: {p.suggestion.saw}</span> : null}<button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => match(p.ref)}>{act.busy === `m:${p.ref}` ? 'Looking…' : p.suggestion ? 'Look again' : 'Find the product'}</button></>}</td>
              <td>{p.interested}{p.waiting > 0 && <span className="pill pill-hot pv-wait">{p.waiting} waiting</span>}<span className="muted small pv-sub">{p.ready} ready to buy</span></td>
              <td>{p.estimate !== null ? money(p.estimate) : '—'}{p.potential ? <span className="muted small pv-sub">up to {money(p.potential)}</span> : null}</td>
              <td>{p.orders > 0 ? <><strong>{money(p.sold)}</strong><span className="muted small pv-sub">{p.orders} {p.orders === 1 ? 'order' : 'orders'}</span></> : '—'}</td>
            </tr>))}</tbody></table></div>)}
      {d.totals.unmatched > 0 && <p className="muted small">{d.totals.unmatched} {d.totals.unmatched === 1 ? 'post is' : 'posts are'} not matched to a product, and {d.totals.unmatched === 1 ? 'is' : 'are'} valued by the kind of piece shown, where that can be told. New posts are looked at automatically.</p>}
      <div className="row wrap">{d.store?.orders && <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={sync}>{act.busy === 'sync' ? 'Reading orders…' : 'Read orders now'}</button>}
        <span className="muted small">{d.store?.orders ? (d.store.syncedAt ? `Orders last read ${relTime(d.store.syncedAt)}. No customer names or emails are kept.` : 'Orders have not been read yet.') : ''}</span></div>
      <ErrorNote error={act.error} />
    </section>
  );
}

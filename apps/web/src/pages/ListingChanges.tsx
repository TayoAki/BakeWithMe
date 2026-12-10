import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Empty, ErrorNote, Handle, Icon, PageHeader, PageState, Tabs, Thumb, relTime } from '../ui';
import { w } from '../product';

interface ChangeRow { field: string; label: string; from: unknown; to: unknown }
interface Change {
  id: string; status: 'new' | 'applied' | 'dismissed'; changes: ChangeRow[]; detectedAt: string; resolvedAt: string | null; source: string | null;
  listing: { id: string; title: string; place: string; cover: string | null };
  affected?: { id: string; runId: string; slot: number; kind: string; scheduledAt: string | null; where: string; image: string | null }[];
}
interface Data { handle: string | null; lastCheckedAt: string | null; review: Change[]; history: Change[]; watching: { id: string; title: string; monitor: boolean; lastCheckedAt: string | null; cover: string | null; changeId: string | null; state: string }[] }
const NAME: Record<string, string> = { price: 'price', listingStatus: 'status', beds: 'bedrooms', baths: 'bathrooms', sqft: 'size' };
const TITLE: Record<string, string> = { price: 'Price changed', listingStatus: 'Status changed', beds: 'Bedrooms changed', baths: 'Bathrooms changed', sqft: 'Size changed' };
const show = (field: string, v: unknown) => (v === null || v === undefined ? 'Not set' : field === 'price' && typeof v === 'number' ? `$${v.toLocaleString('en-US')}` : field === 'sqft' ? `${Number(v).toLocaleString('en-US')} sq ft` : String(v));
const clock = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ChangeCard({ c, onChanged }: { c: Change; onChanged: () => Promise<void> }) {
  const act = useAction();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const redraft = () => void act.run('redraft', async () => {
    const r = await api<{ runId: string | null; needsConfirm: boolean; listingId: string }>(`/api/listing-changes/${c.id}/redraft`, { body: {} });
    announce(r.needsConfirm ? w('Facts updated. Confirm the listing to start new drafts.') : 'Facts updated. New drafts are on the way.');
    navigate(r.runId ? `/runs/${r.runId}` : `/listings/${r.listingId}`);
  });
  const dismiss = () => void act.run('dismiss', async () => { await api(`/api/listing-changes/${c.id}/dismiss`, { body: {} }); announce('Change dismissed.'); await onChanged(); });
  const affected = c.affected ?? [];
  return (
    <section className="card stack" aria-label={`Change to ${c.listing.title}`}>
      <div className="change-head">
        <Thumb src={c.listing.cover} size="cover" />
        <div className="change-who">
          <h2><Link to={`/listings/${c.listing.id}`}>{c.listing.title}</Link></h2>
          {c.listing.place && <p className="muted icon-line"><Icon name="pin" size={18} />{c.listing.place}</p>}
          <p><span className="pill pill-warm pill-l">{c.changes.length === 1 ? TITLE[c.changes[0].field] ?? 'Changed' : `${c.changes.length} changes`}</span></p>
          <p className="muted small">Detected {clock(c.detectedAt)}{c.source ? ` · ${c.source}` : ''}</p>
        </div>
      </div>
      {c.changes.map((x) => {
        const diff = x.field === 'price' && typeof x.from === 'number' && typeof x.to === 'number' ? x.to - x.from : null;
        return (
          <div key={x.field} className="chg">
            <div className="chg-row">
              <div className="chg-box"><span className="muted">Previous {NAME[x.field] ?? x.field}</span><strong>{show(x.field, x.from)}</strong></div>
              <Icon name="right" size={22} />
              <div className="chg-box chg-new"><span className="warm-text">New {NAME[x.field] ?? x.field}</span><strong>{show(x.field, x.to)}</strong></div>
            </div>
            {diff !== null && diff !== 0 && <p className="chg-note"><span className={`pill pill-l ${diff < 0 ? 'pill-green' : 'pill-warm'}`}>${Math.abs(diff).toLocaleString('en-US')} {diff < 0 ? 'decrease' : 'increase'}</span></p>}
          </div>
        );
      })}
      <div>
        <h3>Affected content</h3>
        {affected.length === 0 ? <p className="muted">No drafts or scheduled posts mention the old value.</p> : (
          <ul className="affected">
            {affected.map((a) => (
              <li key={a.id}><Link to={`/runs/${a.runId}/review`} className="affected-row">
                <Thumb src={a.image} size="m" />
                <span className="affected-main"><strong>Post {a.slot} · {a.kind === 'carousel' ? 'Carousel' : 'Photo'}</strong><span className="muted">{a.scheduledAt ? `Scheduled ${clock(a.scheduledAt)}` : 'Draft'} · Old value appears in {a.where}</span></span>
                <span className="pill pill-warm">Needs update</span><Icon name="right" size={18} />
              </Link></li>
            ))}
          </ul>
        )}
      </div>
      <p className="muted small">Creating updated drafts accepts the new facts, withdraws unpublished posts made with the old ones and drafts a fresh set for your review. Published posts are not touched.</p>
      <ErrorNote error={act.error} />
      <div className="row wrap">
        <button type="button" className="btn btn-primary btn-large" disabled={!!act.busy} onClick={redraft}><Icon name="doc" size={18} />{act.busy === 'redraft' ? 'Updating…' : 'Create updated drafts'}</button>
        <button type="button" className="btn btn-large" disabled={!!act.busy} onClick={dismiss}>Dismiss change</button>
      </div>
    </section>
  );
}

export function ListingChangesPage() {
  const q = useQuery<Data>('/api/listing-changes', ['listing.updated']);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'review' | 'watching' | 'history'>('review');
  const act = useAction();
  const announce = useAnnounce();
  const check = () => void act.run('check', async () => {
    const r = await api<{ checked: number; changed: number; failed: number }>('/api/listing-changes/check', { body: {} });
    announce(r.checked === 0 ? w('No listings are being watched.') : r.changed ? `${r.changed} ${r.changed === 1 ? w('listing has') : w('listings have')} changed.` : `Checked ${r.checked}. Everything matches.`);
    await q.reload();
  });
  const monitor = (id: string, on: boolean) => void act.run(`m-${id}`, async () => { await api(`/api/listings/${id}/monitor`, { method: 'PUT', body: { monitor: on } }); await q.reload(); });
  return (
    <div className="page page-xl">
      <PageHeader title={w('Listing changes')} back={{ to: '/listings', label: w('Listings') }}
        actions={<><button type="button" className="btn" disabled={!!act.busy} onClick={check}><Icon name="refresh" size={18} />{act.busy === 'check' ? 'Checking…' : 'Check now'}</button>{q.data?.lastCheckedAt && <span className="muted small header-note">Last checked {relTime(q.data.lastCheckedAt)}</span>}</>}>
        <Handle handle={q.data?.handle} />
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{(d) => {
        const current = d.review.find((c) => c.id === params.get('change')) ?? d.review[0];
        const watched = d.watching.filter((w) => w.monitor).length;
        return (
          <>
            <Tabs label={w('Listing change sections')} value={tab} onChange={setTab} tabs={[{ id: 'review', label: 'Needs review', count: d.review.length }, { id: 'watching', label: 'Watching', count: watched }, { id: 'history', label: 'History' }]} />
            {tab === 'history' ? (
              d.history.length === 0 ? <Empty title="No past changes"><p className="muted">Changes you accept or dismiss are kept here.</p></Empty> : (
                <ul className="card list">{d.history.map((c) => (
                  <li key={c.id} className="sent-row"><Thumb src={c.listing.cover} size="m" /><div className="sent-main"><p><strong>{c.listing.title}</strong></p><p className="muted">{c.changes.map((x) => x.label).join(' · ')}</p><p className="muted small">Detected {clock(c.detectedAt)}</p></div><span className={`pill ${c.status === 'applied' ? 'pill-green' : ''}`}>{c.status === 'applied' ? 'Updated' : 'Dismissed'}</span></li>
                ))}</ul>
              )
            ) : tab === 'watching' ? (
              d.watching.length === 0 ? <Empty title="Nothing to watch yet"><p className="muted">{w('Listings you import from a link can be watched for price, status and size changes.')}</p><div className="row center"><Link className="btn btn-primary" to="/listings?add=1">{w('Import a listing')}</Link></div></Empty> : (
                <ul className="card list">{d.watching.map((w) => (
                  <li key={w.id} className="sent-row"><Thumb src={w.cover} size="m" /><div className="sent-main"><p><Link to={`/listings/${w.id}`}><strong>{w.title}</strong></Link></p><p className="muted small">{w.lastCheckedAt ? `Last checked ${relTime(w.lastCheckedAt)}` : 'Not checked yet'}</p></div>
                    <button type="button" role="switch" aria-checked={w.monitor} aria-label={`Watch ${w.title}`} className="switch" disabled={!!act.busy} onClick={() => monitor(w.id, !w.monitor)}><span className="switch-knob" /><span className="switch-text">{w.monitor ? 'On' : 'Off'}</span></button></li>
                ))}</ul>
              )
            ) : (
              <div className="split split-changes">
                {current ? <ChangeCard key={current.id} c={current} onChanged={q.reload} /> : (
                  <section className="card"><Empty title="Nothing has changed"><p className="muted">{w('Each watched listing is compared with its source page once a day. A new price, status or size shows up here before anything is updated.')}</p></Empty></section>
                )}
                <div className="stack-l">
                  <section className="card" aria-labelledby="watch-title">
                    <h2 id="watch-title">Watching</h2>
                    {d.watching.length === 0 ? <p className="muted">{w('No listings were imported from a link yet.')}</p> : (
                      <ul className="watch-list">{d.watching.slice(0, 6).map((w) => {
                        const on = current && w.changeId === current.id;
                        const inner = <><Thumb src={w.cover} size="m" /><span className="watch-main"><strong>{w.title}</strong><span className={`pill ${w.state === 'Up to date' ? 'pill-green' : w.state === 'Not watched' ? '' : 'pill-warm'}`}>{w.state}</span></span><Icon name="right" size={18} /></>;
                        return <li key={w.id}>{w.changeId ? <button type="button" className={`watch-row ${on ? 'is-on' : ''}`} onClick={() => setParams({ change: w.changeId! })}>{inner}</button> : <Link to={`/listings/${w.id}`} className="watch-row">{inner}</Link>}</li>;
                      })}</ul>
                    )}
                    <Link to="/listings?add=1" className="btn btn-block"><Icon name="plus" size={18} />{w('Watch a listing')}</Link>
                  </section>
                  <section className="card" aria-labelledby="mon-title">
                    <h2 id="mon-title">Monitor settings</h2>
                    <dl className="kv2">
                      <div><dt><Icon name="content" size={20} />Source</dt><dd>{w('Original listing page')}</dd></div>
                      <div><dt><Icon name="drafts" size={20} />Check for</dt><dd>Price, status, size</dd></div>
                      <div><dt><Icon name="clock" size={20} />How often</dt><dd>Once a day</dd></div>
                      <div><dt><Icon name="bell" size={20} />Notifications</dt><dd>In-app</dd></div>
                    </dl>
                    <p className="card-foot"><button type="button" className="link-btn icon-link" onClick={() => setTab('watching')}><Icon name="drafts" size={18} />{w('Choose which listings to watch')}</button></p>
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

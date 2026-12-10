import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorText } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, Field, Icon } from '../ui';
import { w } from '../product';

interface Auto { onPick: 'confirm' | 'draft'; newProducts: boolean; backInStock: boolean; priceDrops: boolean }
interface Store { id: string; platform: 'woocommerce' | 'square'; label: string; name: string; url: string | null; state: string; currency: string | null; lastError: string | null; attested: boolean; settings: Auto; lastCheckedAt: string | null }
interface Check { checked: number; drafted: string[]; baseline: boolean; skipped: number }
interface Stores { stores: Store[]; platforms: { id: string; label: string; ready: boolean }[] }
interface StoreItem { externalId: string; name: string; price?: number; compareAt?: number; currency?: string | null; availability?: string; sizes?: string; image: string | null; listingId: string | null; listingStatus: string | null }
interface Page { products: StoreItem[]; next: string | null }

const price = (n: number | undefined, currency?: string | null) => (n === undefined ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n));

const WATCH: { key: keyof Auto; label: string; hint: string }[] = [
  { key: 'onPick', label: 'Draft posts as soon as I pick a product', hint: 'Picking a product confirms it and drafts its posts in one step, instead of stopping for you to confirm the details first.' },
  { key: 'newProducts', label: 'Draft a drop for each new product', hint: w('When a product appears in your store, its launch posts are drafted for you.') },
  { key: 'backInStock', label: 'Draft a post when something is back in stock', hint: 'When a sold-out product can be bought again.' },
  { key: 'priceDrops', label: 'Draft a post when a price drops', hint: 'The post shows the new price and the earlier one.' },
];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null);

/** What the app may do with one store without asking each time. Every switch needs the owner's statement first. */
function StoreAutomation({ store, owner, reload }: { store: Store; owner: boolean; reload: () => Promise<unknown> }) {
  const act = useAction();
  const announce = useAnnounce();
  const [result, setResult] = useState<string | null>(null);
  const save = (body: Partial<Auto> & { attest?: boolean }, said: string) => void act.run('save', async () => { await api(`/api/stores/${store.id}/automation`, { method: 'PUT', body }); announce(said); await reload(); });
  const check = () => void act.run('check', async () => {
    const r = await api<Check>(`/api/stores/${store.id}/sync`, { method: 'POST' });
    setResult(r.baseline ? `Read ${r.checked} products. From now on, changes in your store are noticed.` : r.drafted.length ? `Drafted ${r.drafted.length} from what changed. They are in Review.` : `Checked ${r.checked} products. Nothing new to draft.`);
    await reload();
  });
  const on = (k: keyof Auto) => (k === 'onPick' ? store.settings.onPick === 'draft' : store.settings[k]);
  const id = `sa-${store.id}`;
  return (
    <div className="sa stack-s">
      <label className="sa-attest"><input type="checkbox" checked={store.attested} disabled={!!act.busy || !owner}
        onChange={(e) => { if (e.target.checked || window.confirm('Take this back? The automatic options below switch off with it.')) save({ attest: e.target.checked }, e.target.checked ? 'Saved. You can now switch on the automatic options.' : 'Automatic options are off for this store.'); }} />
        <span><strong>The product details in this store are accurate, and its photos are mine to use.</strong><span className="muted small sa-sub">Needed before anything is drafted without you confirming each product first.</span></span></label>
      {WATCH.map((x) => (
        <div className="switch-row" key={x.key}>
          <div><p className="switch-label" id={`${id}-${x.key}`}>{x.label}</p><p className="muted small" id={`${id}-${x.key}-hint`}>{x.hint}</p></div>
          <button type="button" role="switch" aria-checked={on(x.key)} aria-labelledby={`${id}-${x.key}`} aria-describedby={`${id}-${x.key}-hint`} className="switch" disabled={!!act.busy || !owner || !store.attested}
            onClick={() => save(x.key === 'onPick' ? { onPick: on('onPick') ? 'confirm' : 'draft' } : { [x.key]: !on(x.key) }, `${x.label}: ${on(x.key) ? 'off' : 'on'}.`)}><span className="switch-knob" /><span className="switch-text">{on(x.key) ? 'On' : 'Off'}</span></button>
        </div>))}
      <p className="muted small">Drafts wait in Review for you. With <Link to="/settings#publishing">auto mode for posts</Link> on, they are scheduled without waiting. Your store is checked every 30 minutes, and at most 5 are drafted per check.{!owner ? ' Only the workspace owner can change these.' : ''}</p>
      <div className="row"><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={check}>{act.busy === 'check' ? 'Checking…' : 'Check my store now'}</button>
        <span className="muted small" role="status">{result ?? (when(store.lastCheckedAt) ? `Last checked ${when(store.lastCheckedAt)}` : 'Not checked yet')}</span></div>
      <ErrorNote error={act.error} />
    </div>
  );
}

/** Settings: connect the store the brand already runs, so products can be picked instead of typed in. */
export function StoreCard({ owner = true }: { owner?: boolean }) {
  const q = useQuery<Stores>('/api/stores', ['store.updated']);
  const [params, setParams] = useSearchParams();
  const act = useAction();
  const announce = useAnnounce();
  const [storeUrl, setStoreUrl] = useState('');
  const [keys, setKeys] = useState(false);
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const back = params.get('store'), ok = params.get('connected') === '1' || params.get('success') === '1', denied = params.get('success') === '0', problem = params.get('error');
  const clear = () => setParams({}, { replace: true });
  const square = q.data?.platforms.find((p) => p.id === 'square');
  const startWoo = (e: FormEvent) => { e.preventDefault(); void act.run('woo', async () => {
    try { const r = await api<{ url: string }>('/api/stores/woocommerce/start', { body: { storeUrl } }); window.location.assign(r.url); }
    // Approving from the store needs a secure address on our side; where that is missing, keys still work.
    catch (err) { setKeys(true); throw err; }
  }); };
  const saveKeys = (e: FormEvent) => { e.preventDefault(); void act.run('keys', async () => { await api('/api/stores/woocommerce/keys', { body: { storeUrl, key, secret } }); setKey(''); setSecret(''); setKeys(false); announce('WooCommerce connected.'); await q.reload(); }); };
  const startSquare = () => void act.run('square', async () => { const r = await api<{ url: string }>('/api/stores/square/start', { method: 'POST' }); window.location.assign(r.url); });
  const drop = (s: Store) => { if (window.confirm(`Disconnect ${s.name}? Products you already brought in stay; you will not be able to pick new ones until you connect again.`)) void act.run(s.id, async () => { await api(`/api/stores/${s.id}`, { method: 'DELETE' }); announce('Store disconnected.'); await q.reload(); }); };
  const stores = q.data?.stores ?? [];
  return (
    <section className="card stack" aria-labelledby="store-title">
      <div><h2 id="store-title">Your store</h2><p className="muted">Connect the store you already run and pick products straight from it. Access is read-only: nothing is ever changed in your store.</p></div>
      {back && ok && <p className="note note-green" role="status"><span>Your store is connected.</span><button type="button" className="btn btn-small" onClick={clear}>Dismiss</button></p>}
      {back && (denied || problem) && <p className="note note-red" role="alert"><span>{problem ?? 'The connection was not approved in your store.'}</span><button type="button" className="btn btn-small" onClick={clear}>Dismiss</button></p>}
      {stores.length > 0 && (
        <ul className="st-list">{stores.map((s) => (
          <li key={s.id}><div><strong>{s.name}</strong><p className="muted small">{s.label}{s.currency ? ` · ${s.currency}` : ''}{s.state !== 'active' && s.lastError ? ` · ${s.lastError}` : ''}</p></div>
            <Chip tone={s.state === 'active' ? 'green' : 'amber'} label={s.state === 'active' ? 'Connected' : 'Connect again'} />
            {s.state === 'active' && <Link className="btn btn-small" to="/listings?pick=1">Pick products</Link>}
            <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => drop(s)}>Disconnect</button>
            {s.state === 'active' && <StoreAutomation store={s} owner={owner} reload={q.reload} />}</li>))}</ul>
      )}
      <div className="st-connect">
        <form className="stack-s" onSubmit={keys ? saveKeys : startWoo}>
          <h3>WooCommerce</h3>
          <Field label="Store address" hint="The address of your WordPress site, for example https://shop.yourbrand.com">{(id, hint) => <input id={id} type="text" required inputMode="url" placeholder="https://" aria-describedby={hint} value={storeUrl} onChange={(e) => setStoreUrl(e.target.value)} />}</Field>
          {keys && <>
            <p className="hint">In WordPress, open WooCommerce, Settings, Advanced, REST API, and add a key with <strong>Read</strong> permission. Paste the two values here.</p>
            <Field label="Consumer key">{(id) => <input id={id} type="text" required autoComplete="off" placeholder="ck_…" value={key} onChange={(e) => setKey(e.target.value)} />}</Field>
            <Field label="Consumer secret">{(id) => <input id={id} type="password" required autoComplete="off" placeholder="cs_…" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
          </>}
          <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy === 'woo' || act.busy === 'keys' ? 'Connecting…' : keys ? 'Connect with keys' : 'Connect WooCommerce'}</button>
            <button type="button" className="btn btn-quiet" onClick={() => { setKeys(!keys); act.setError(null); }}>{keys ? 'Approve from my store instead' : 'Paste read-only keys instead'}</button></div>
        </form>
        <div className="stack-s">
          <h3>Square</h3>
          <p className="muted small">Sign in with Square and approve read access to your items and stock.</p>
          {square && !square.ready && <p className="note"><span>Square is not set up on this server yet.</span></p>}
          <div className="row"><button type="button" className="btn btn-primary" disabled={!!act.busy || !square?.ready} onClick={startSquare}>{act.busy === 'square' ? 'Opening Square…' : 'Connect Square'}</button></div>
        </div>
      </div>
      <ErrorNote error={act.error} />
    </section>
  );
}

/** Products page: the store's own products, to pick from. Picking one brings it in and opens it to confirm. */
export function StorePicker({ onClose }: { onClose: () => void }) {
  const stores = useQuery<Stores>('/api/stores', ['store.updated']);
  const navigate = useNavigate();
  const act = useAction();
  const [storeId, setStoreId] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<StoreItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = (stores.data?.stores ?? []).filter((s) => s.state === 'active');
  const chosen = active.find((s) => s.id === storeId) ?? active[0];
  const load = (id: string, term: string, cursor: string | null) => {
    setLoading(true); setError(null);
    api<Page>(`/api/stores/${id}/products?${new URLSearchParams({ ...(term ? { search: term } : {}), ...(cursor ? { cursor } : {}) })}`)
      .then((p) => { setItems((cur) => (cursor ? [...cur, ...p.products] : p.products)); setNext(p.next); }, (e) => setError(errorText(e))).finally(() => setLoading(false));
  };
  useEffect(() => { if (chosen) load(chosen.id, search, null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [chosen?.id, search]);
  const use = (p: StoreItem) => { if (p.listingId) return navigate(`/listings/${p.listingId}`); void act.run(p.externalId, async () => { const r = await api<{ listingId: string; runId: string | null }>(`/api/stores/${chosen!.id}/use`, { body: { externalId: p.externalId } }); navigate(r.runId ? `/runs/${r.runId}` : `/listings/${r.listingId}`); }); };
  const oneStep = !!chosen?.attested && chosen.settings.onPick === 'draft';
  if (stores.data && active.length === 0) {
    return <section className="card"><Empty title="Connect your store to pick products"><p className="muted">Connect WooCommerce or Square once, then choose any product from it. Its details and photos come in for you to confirm.</p>
      <div className="row center"><Link className="btn btn-primary" to="/settings#store">Connect your store</Link><button type="button" className="btn" onClick={onClose}>Not now</button></div></Empty></section>;
  }
  return (
    <section className="card stack" aria-labelledby="pick-title">
      <div className="card-head"><h2 id="pick-title">Pick a product from your store</h2><button type="button" className="icon-btn" aria-label="Close the store picker" onClick={onClose}><Icon name="close" size={18} /></button></div>
      <form className="row sp-search" onSubmit={(e) => { e.preventDefault(); setSearch(typed.trim()); }}>
        {active.length > 1 && <select aria-label="Store" value={chosen?.id ?? ''} onChange={(e) => setStoreId(e.target.value)}>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <input type="search" aria-label="Search your store" placeholder={chosen ? `Search ${chosen.name}` : 'Search'} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button type="submit" className="btn" disabled={loading}>Search</button>
      </form>
      {error && <p className="note note-red" role="alert"><span>{error}</span>{/connect/i.test(error) && <Link className="btn btn-small" to="/settings#store">Open Settings</Link>}</p>}
      <ErrorNote error={act.error} />
      <p className="muted small">{oneStep ? 'Picking a product drafts its posts straight away.' : <>Picking a product brings it in for you to confirm. <Link to="/settings#store">Draft in one step instead</Link></>}</p>
      {!loading && !error && items.length === 0 && <p className="muted">{search ? `Nothing in your store matches "${search}".` : 'Your store has no published products yet.'}</p>}
      <ul className="sp-grid">{items.map((p) => (
        <li key={p.externalId} className="sp-item">
          <div className="sp-img">{p.image ? <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="muted small">No photo</span>}</div>
          <div className="sp-body"><strong className="sp-name">{p.name}</strong>
            <p className="muted small">{[price(p.price, p.currency), p.compareAt ? `was ${price(p.compareAt, p.currency)}` : '', p.availability].filter(Boolean).join(' · ') || 'No price in the store'}</p>
            <button type="button" className={`btn btn-small${p.listingId ? '' : ' btn-primary'}`} disabled={!!act.busy} onClick={() => use(p)}>{act.busy === p.externalId ? (oneStep ? 'Drafting posts…' : 'Bringing it in…') : p.listingId ? (p.listingStatus === 'verified' ? 'Open: already confirmed' : 'Open: already added') : oneStep ? 'Draft posts' : 'Use this product'}</button></div>
        </li>))}</ul>
      {loading && <p className="muted" role="status">Reading your store…</p>}
      {next && !loading && <div className="row center"><button type="button" className="btn" onClick={() => load(chosen!.id, search, next)}>Show more</button></div>}
    </section>
  );
}

import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ListingRow } from '../api';
import { useAction, useQuery } from '../hooks';
import { ListingCard } from './ListingCard';
import { Empty, ErrorNote, Field, Icon, PageHeader, PageState } from '../ui';
import { isStore, w } from '../product';
import { StorePicker } from './Store';

function AddListing({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'url' | 'manual' | 'latest'>('url');
  const [done, setDone] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [f, setF] = useState({ address: '', city: '', state: '', zip: '', price: '', name: '' });
  const act = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('add', async () => {
      if (mode === 'latest') {
        const r = await api<{ products: { created: boolean }[]; failed: string[] }>('/api/listings/import-latest', { body: { url: url.trim(), count: 6 } });
        const n = r.products.filter((x) => x.created).length;
        setDone(n ? `Brought in ${n} ${n === 1 ? 'product' : 'products'}. Open one below to confirm its details.` : 'Everything on that page is already here.');
        return;
      }
      const r = await api<{ listingId: string }>('/api/listings', { body: mode === 'url' ? { url: url.trim() } : isStore() ? { name: f.name, price: f.price } : { address: f.address, city: f.city, state: f.state, zip: f.zip, price: f.price } });
      navigate(`/listings/${r.listingId}`);
    });
  };
  return (
    <section className="card add-listing" aria-labelledby="add-title">
      <div className="card-head">
        <h2 id="add-title">{w('Add a listing')}</h2>
        <button type="button" className="icon-btn" aria-label={w('Close add listing')} onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <div className="segmented" role="group" aria-label={w('How to add the listing')}>
        <button type="button" aria-pressed={mode === 'url'} onClick={() => setMode('url')}>Paste a link</button>
        {isStore() && <button type="button" aria-pressed={mode === 'latest'} onClick={() => setMode('latest')}>Latest from my site</button>}
        <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>{isStore() ? 'Enter details' : 'Enter facts'}</button>
      </div>
      <form onSubmit={submit} className="stack">
        {mode === 'latest' ? (
          <Field label="Your shop's address" hint="Shebly reads your shop page and brings in your six newest products with their photos. You confirm each before anything is drafted.">
            {(id, hint) => <input id={id} type="text" inputMode="url" required placeholder="https://yourbrand.com" aria-describedby={hint} value={url} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
        ) : mode === 'url' ? (
          <Field label={w('Listing page link')} hint={isStore() ? 'Shebly reads your store\'s public product page for details and photos. You confirm everything before anything is drafted.' : 'Shebly reads the public page for facts and photos. You confirm everything before anything is drafted.'}>
            {(id, hint) => <input id={id} type="url" required placeholder="https://" aria-describedby={hint} value={url} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
        ) : isStore() ? (
          <>
            <Field label="Product name">{(id) => <input id={id} type="text" required maxLength={120} autoComplete="off" value={f.name} onChange={set('name')} />}</Field>
            <Field label="Price (USD)" hint="You can add sizes, colors, materials and photos on the next screen.">{(id, hint) => <input id={id} type="text" inputMode="decimal" placeholder="148" aria-describedby={hint} value={f.price} onChange={set('price')} />}</Field>
          </>
        ) : (
          <>
            <Field label="Street address">{(id) => <input id={id} type="text" required maxLength={200} autoComplete="off" value={f.address} onChange={set('address')} />}</Field>
            <div className="grid-3">
              <Field label="City">{(id) => <input id={id} type="text" value={f.city} onChange={set('city')} />}</Field>
              <Field label="State">{(id) => <input id={id} type="text" value={f.state} onChange={set('state')} />}</Field>
              <Field label="ZIP">{(id) => <input id={id} type="text" inputMode="numeric" value={f.zip} onChange={set('zip')} />}</Field>
            </div>
            <Field label="Price (USD)" hint="You can add beds, baths, photos and the rest on the next screen.">{(id, hint) => <input id={id} type="text" inputMode="numeric" placeholder="650000" aria-describedby={hint} value={f.price} onChange={set('price')} />}</Field>
          </>
        )}
        <ErrorNote error={act.error} />
        {done && mode === 'latest' && <p className="note note-green" role="status"><span>{done}</span></p>}
        <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? (mode === 'manual' ? 'Adding…' : mode === 'latest' ? 'Reading your shop…' : 'Reading the page…') : mode === 'latest' ? 'Bring in my latest products' : w(mode === 'url' ? 'Import listing' : 'Add listing')}</button></div>
      </form>
    </section>
  );
}

export function ListingsPage() {
  const q = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1', picking = isStore() && params.get('pick') === '1';
  const setAdding = (v: boolean) => setParams(v ? { add: '1' } : {}, { replace: true });
  return (
    <div className="page page-wide">
      <PageHeader title={w('Listings')} actions={!adding && <><Link className="btn" to="/listings/changes"><Icon name="refresh" size={16} />{w('Listing changes')}</Link><button type="button" className={isStore() ? 'btn' : 'btn btn-primary'} onClick={() => setAdding(true)}><Icon name="plus" size={16} />{w('Add listing')}</button>{isStore() && !picking && <button type="button" className="btn btn-primary" onClick={() => setParams({ pick: '1' }, { replace: true })}>Pick from your store</button>}</>} />
      {picking && <StorePicker onClose={() => setParams({}, { replace: true })} />}
      {adding && <AddListing onClose={() => setAdding(false)} />}
      <PageState q={q}>{(rows) => rows.length === 0 ? (
        !adding ? (
          <Empty title={w('No listings yet')}>
            <p className="muted">{w('Paste a listing link or enter the facts yourself. Once a listing is confirmed, Shebly can draft its posts and story.')}</p>
            <div className="row center"><button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>{w('Add your first listing')}</button></div>
          </Empty>
        ) : null
      ) : (
        <ul className="listing-cards">
          {rows.map((l, i) => <ListingCard key={l.id} l={l} defaultOpen={l.id === (rows.find((r) => r.status === 'verified') ?? rows[0]).id} />)}
        </ul>
      )}</PageState>
    </div>
  );
}

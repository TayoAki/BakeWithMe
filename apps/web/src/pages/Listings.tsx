import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ListingRow } from '../api';
import { useAction, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, Field, Icon, PageHeader, PageState, money, Thumb } from '../ui';

function AddListing({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'url' | 'manual'>('url');
  const [url, setUrl] = useState('');
  const [f, setF] = useState({ address: '', city: '', state: '', zip: '', price: '' });
  const act = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('add', async () => {
      const r = await api<{ listingId: string }>('/api/listings', { body: mode === 'url' ? { url: url.trim() } : f });
      navigate(`/listings/${r.listingId}`);
    });
  };
  return (
    <section className="card add-listing" aria-labelledby="add-title">
      <div className="card-head">
        <h2 id="add-title">Add a listing</h2>
        <button type="button" className="icon-btn" aria-label="Close add listing" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <div className="segmented" role="group" aria-label="How to add the listing">
        <button type="button" aria-pressed={mode === 'url'} onClick={() => setMode('url')}>Paste a link</button>
        <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Enter facts</button>
      </div>
      <form onSubmit={submit} className="stack">
        {mode === 'url' ? (
          <Field label="Listing page link" hint="Shebly reads the public page for facts and photos. You confirm everything before anything is drafted.">
            {(id, hint) => <input id={id} type="url" required placeholder="https://" aria-describedby={hint} value={url} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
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
        <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? (mode === 'url' ? 'Reading the page…' : 'Adding…') : mode === 'url' ? 'Import listing' : 'Add listing'}</button></div>
      </form>
    </section>
  );
}

export function ListingsPage() {
  const q = useQuery<ListingRow[]>('/api/listings', ['listing.updated']);
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1';
  const setAdding = (v: boolean) => setParams(v ? { add: '1' } : {}, { replace: true });
  return (
    <div className="page">
      <PageHeader title="Listings" actions={!adding && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add listing</button>} />
      {adding && <AddListing onClose={() => setAdding(false)} />}
      <PageState q={q}>{(rows) => rows.length === 0 ? (
        !adding ? (
          <Empty title="No listings yet">
            <p className="muted">Paste a listing link or enter the facts yourself. Once a listing is confirmed, Shebly can draft its three posts.</p>
            <div className="row center"><button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>Add your first listing</button></div>
          </Empty>
        ) : null
      ) : (
        <ul className="card list">
          {rows.map((l) => (
            <li key={l.id} className="run-row">
              <Thumb src={l.cover} size="m" />
              <div className="run-row-main">
                <Link to={`/listings/${l.id}`} className="run-row-title">{l.title}</Link>
                <p className="muted">{[[l.facts.city, l.facts.state].filter(Boolean).join(', '), money(l.facts.price), l.facts.beds && `${l.facts.beds} bed`, l.facts.baths && `${l.facts.baths} bath`, `${l.photos} ${l.photos === 1 ? 'photo' : 'photos'}`].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="run-row-side"><Chip status={l.status} /></div>
            </li>
          ))}
        </ul>
      )}</PageState>
    </div>
  );
}

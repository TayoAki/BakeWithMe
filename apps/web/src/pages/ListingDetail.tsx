import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, type Listing } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, ErrorNote, Field, PageHeader, PageState } from '../ui';

const FIELDS: { key: string; label: string; numeric?: boolean; wide?: boolean }[] = [
  { key: 'address', label: 'Street address', wide: true },
  { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'zip', label: 'ZIP' },
  { key: 'price', label: 'Price (USD)', numeric: true }, { key: 'beds', label: 'Beds', numeric: true }, { key: 'baths', label: 'Baths', numeric: true },
  { key: 'sqft', label: 'Square feet', numeric: true }, { key: 'propertyType', label: 'Property type' },
];
const toForm = (l: Listing) => Object.fromEntries([...FIELDS.map((f) => f.key), 'description'].map((k) => [k, (l.facts as any)[k] === undefined ? '' : String((l.facts as any)[k])])) as Record<string, string>;
const sourceText = (s?: string) => (s ? `Source: ${s}` : 'Source: not provided');

function Detail({ listing, reload }: { listing: Listing; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [form, setForm] = useState(() => toForm(listing));
  const [rights, setRights] = useState(!!listing.rights_confirmed && listing.status === 'verified');
  const save = useAction(), upload = useAction(), confirm = useAction(), launch = useAction();
  const fileRef = useRef<HTMLInputElement>(null);
  const saved = toForm(listing);
  const dirtyKeys = Object.keys(form).filter((k) => form[k].trim() !== saved[k]);
  const dirty = dirtyKeys.length > 0;
  const verified = listing.status === 'verified';
  // New facts from the server (another window, an import) replace the form only when nothing is being edited.
  const version = useRef(listing.version);
  useEffect(() => { if (version.current !== listing.version) { version.current = listing.version; setForm(toForm(listing)); } }, [listing]);
  useEffect(() => { if (!verified) setRights(false); }, [verified]);

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    void save.run('save', async () => {
      await api(`/api/listings/${listing.id}`, { method: 'PATCH', body: { expectedVersion: listing.version, facts: Object.fromEntries(dirtyKeys.map((k) => [k, form[k].trim()])) } });
      announce('Facts saved. The listing needs to be confirmed again.');
      await reload();
    });
  };
  const onFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append('photos', f, f.name));
    void upload.run('upload', async () => {
      const r = await api<{ added: number }>(`/api/listings/${listing.id}/photos`, { method: 'POST', form: fd });
      announce(`${r.added} ${r.added === 1 ? 'photo' : 'photos'} added.`);
      if (fileRef.current) fileRef.current.value = '';
      await reload();
    });
  };
  const onConfirm = () => void confirm.run('confirm', async () => {
    await api(`/api/listings/${listing.id}/verify`, { body: { rightsConfirmed: rights } });
    announce('Listing confirmed.');
    await reload();
  });
  const onLaunch = () => void launch.run('launch', async () => {
    const r = await api<{ runId: string }>('/api/runs', { body: { listingId: listing.id } });
    navigate(`/runs/${r.runId}`);
  });

  return (
    <>
      <PageHeader title={listing.title} back={{ to: '/listings', label: 'Listings' }} actions={<Chip status={listing.status} />}>
        {listing.source_url && <p className="muted meta-line">Imported from <a href={listing.source_url} target="_blank" rel="noreferrer">{new URL(listing.source_url).hostname}</a></p>}
      </PageHeader>

      <section className="card" aria-labelledby="facts-title">
        <h2 id="facts-title">Facts</h2>
        <p className="muted">Shebly writes captions only from these facts. Each one shows where it came from.</p>
        <form onSubmit={onSave} className="stack">
          <div className="facts-grid">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={sourceText(listing.provenance[f.key])} className={f.wide ? 'span-all' : ''}>
                {(id, hint) => <input id={id} type="text" inputMode={f.numeric ? 'decimal' : undefined} aria-describedby={hint} value={form[f.key]} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} />}
              </Field>
            ))}
            <Field label="Description" hint={sourceText(listing.provenance.description)} className="span-all">
              {(id, hint) => <textarea id={id} rows={4} maxLength={2000} aria-describedby={hint} value={form.description} onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))} />}
            </Field>
          </div>
          {dirty && <p className="note note-amber">{verified ? 'Saving changes un-confirms this listing. You will need to confirm it again, and posts drafted from the old facts cannot be approved.' : 'You have unsaved changes.'}</p>}
          <ErrorNote error={save.error} onReload={() => void reload().then(() => save.setError(null))} />
          <div className="row">
            <button type="submit" className="btn" disabled={!dirty || !!save.busy}>{save.busy ? 'Saving…' : 'Save facts'}</button>
            {dirty && <button type="button" className="btn btn-quiet" onClick={() => setForm(saved)}>Discard changes</button>}
          </div>
        </form>
      </section>

      <section className="card" aria-labelledby="photos-title">
        <div className="card-head">
          <h2 id="photos-title">Photos <span className="count">{listing.photos.length}</span></h2>
          <label className={`btn ${upload.busy ? 'is-disabled' : ''}`}>
            {upload.busy ? 'Uploading…' : 'Upload photos'}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={!!upload.busy} onChange={(e) => onFiles(e.target.files)} />
          </label>
        </div>
        <p className="muted">The first photos are used for the three posts. JPEG, PNG or WebP, up to 15 MB each, up to 10 at a time.</p>
        <ErrorNote error={upload.error} />
        {listing.photos.length === 0
          ? <p className="photo-empty">No photos yet. Posts without photos use a plain branded card.</p>
          : <ul className="photo-grid">{listing.photos.map((p, i) => <li key={p.id}><img src={p.url} alt={p.altText ?? `Listing photo ${i + 1}`} loading="lazy" /></li>)}</ul>}
      </section>

      <section className="card confirm-card" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{verified ? 'Confirmed' : 'Confirm the listing'}</h2>
        {verified ? (
          <>
            <p>The facts and photo rights are confirmed. Launching drafts three Instagram posts for you to review. Nothing is published until you approve.</p>
            <ErrorNote error={launch.error} />
            <div className="row"><button type="button" className="btn btn-primary" disabled={!!launch.busy || dirty} onClick={onLaunch}>{launch.busy ? 'Starting…' : 'Launch on Instagram'}</button></div>
          </>
        ) : (
          <>
            <p>Confirming tells Shebly these facts are correct and the photos can be used in your posts.</p>
            <label className="check">
              <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />
              <span>I have the right to use these photos</span>
            </label>
            {dirty && <p className="hint">Save the facts before confirming.</p>}
            <ErrorNote error={confirm.error} />
            <div className="row"><button type="button" className="btn btn-primary" disabled={!!confirm.busy || dirty} onClick={onConfirm}>{confirm.busy ? 'Confirming…' : 'Confirm listing'}</button></div>
          </>
        )}
      </section>
    </>
  );
}

export function ListingDetailPage() {
  const { id } = useParams();
  const q = useQuery<Listing>(`/api/listings/${id}`, ['listing.updated'], (e) => !e.data.listingId || e.data.listingId === id);
  return <div className="page"><PageState q={q}>{(l) => <Detail key={l.id} listing={l} reload={q.reload} />}</PageState></div>;
}

import { AutomationCard } from './Automation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText, type Listing, type ListingPhoto } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, ErrorNote, Field, Icon, PageHeader, PageState, fmtInstant, money } from '../ui';
import { Lightbox } from '../Lightbox';

const FIELDS: { key: string; label: string; numeric?: boolean; wide?: boolean }[] = [
  { key: 'address', label: 'Street address', wide: true },
  { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'zip', label: 'ZIP' },
  { key: 'price', label: 'Price (USD)', numeric: true }, { key: 'beds', label: 'Beds', numeric: true }, { key: 'baths', label: 'Baths', numeric: true },
  { key: 'sqft', label: 'Square feet', numeric: true }, { key: 'propertyType', label: 'Property type' },
  { key: 'listingStatus', label: 'Listing status' }, { key: 'mlsNumber', label: 'MLS number' }, { key: 'listedBy', label: 'Listed by' },
];
const toForm = (l: Listing) => Object.fromEntries([...FIELDS.map((f) => f.key), 'description'].map((k) => [k, (l.facts as any)[k] === undefined ? '' : String((l.facts as any)[k])])) as Record<string, string>;
const sourceText = (s?: string) => (s ? `Source: ${s}` : 'Source: not provided');

const photoAlt = (p: ListingPhoto, i: number) => p.altText || `Listing photo ${i + 1}`;
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

/** Cover photo with the next few beside it. Every tile opens the viewer at that photo. */
function Gallery({ photos, onOpen }: { photos: ListingPhoto[]; onOpen: (i: number) => void }) {
  if (!photos.length) return null;
  const side = photos.slice(1, 5);
  const more = photos.length - 5;
  return (
    <section className={`gallery ${side.length === 0 ? 'gallery-solo' : ''}`} aria-label={`Photos, ${photos.length} in total`}>
      <button type="button" className="gallery-tile gallery-cover" onClick={() => onOpen(0)} aria-label={`Open cover photo, 1 of ${photos.length}`}>
        <img src={photos[0].url} alt={photoAlt(photos[0], 0)} />
        <span className="gallery-badge">Cover</span>
      </button>
      {side.length > 0 && (
        <div className="gallery-side" data-n={side.length}>
          {side.map((p, k) => {
            const last = k === side.length - 1 && more > 0;
            return (
              <button key={p.id} type="button" className="gallery-tile" onClick={() => onOpen(k + 1)} aria-label={last ? `Open photo ${k + 2} of ${photos.length}. ${more} more after it.` : `Open photo ${k + 2} of ${photos.length}`}>
                <img src={p.url} alt={photoAlt(p, k + 1)} loading="lazy" />
                {last && <span className="gallery-more" aria-hidden="true">+{more} more</span>}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function FactSummary({ listing }: { listing: Listing }) {
  const f = listing.facts;
  const items: [string, React.ReactNode][] = [];
  const add = (k: string, v: React.ReactNode) => { if (v !== undefined && v !== null && v !== '' && v !== 0) items.push([k, v]); };
  add('Price', money(f.price));
  add('Beds', f.beds);
  add('Baths', f.baths);
  add('Sq ft', f.sqft ? Number(f.sqft).toLocaleString('en-US') : '');
  add('Property type', f.propertyType);
  add('Status', f.listingStatus);
  add('MLS #', f.mlsNumber);
  add('Listed by', f.listedBy);
  if (listing.source_url) add('Source', <a href={listing.source_url} target="_blank" rel="noreferrer">{hostOf(listing.source_url)}<span className="sr-only"> (opens in a new tab)</span></a>);
  if (!items.length) return null;
  return <dl className="fact-summary">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function PhotoTile({ photo, index, total, busy, onOpen, onMove, onCover, onRemoved, onSaved }: {
  photo: ListingPhoto; index: number; total: number; busy: boolean;
  onOpen: () => void; onMove: (by: -1 | 1) => void; onCover: () => void; onRemoved: () => Promise<void>; onSaved: () => Promise<void>;
}) {
  const announce = useAnnounce();
  const id = useId();
  const [alt, setAlt] = useState(photo.altText ?? '');
  const [altState, setAltState] = useState<'idle' | 'saving' | 'saved' | string>('idle');
  const [confirming, setConfirming] = useState(false);
  const remove = useAction();
  const focused = useRef(false);
  // A newer value from the server replaces the field unless it is being typed in.
  useEffect(() => { if (!focused.current) setAlt(photo.altText ?? ''); }, [photo.altText]);
  const saveAlt = async () => {
    focused.current = false;
    const next = alt.trim();
    if (next === (photo.altText ?? '')) return;
    setAltState('saving');
    try {
      await api(`/api/photos/${photo.id}`, { method: 'PATCH', body: { altText: next } });
      setAltState('saved'); announce(next ? `Alt text saved for photo ${index + 1}.` : `Alt text cleared for photo ${index + 1}.`);
      void onSaved();
    } catch (e) { setAltState(errorText(e)); }
  };
  const onRemove = () => void remove.run('remove', async () => {
    await api(`/api/photos/${photo.id}`, { method: 'DELETE' });
    announce(`Photo ${index + 1} removed.`);
    await onRemoved();
  });
  const n = index + 1;
  return (
    <li className="pm" data-photo={photo.id}>
      <button type="button" className="pm-img" onClick={onOpen} aria-label={`Open photo ${n} of ${total}`}>
        <img src={photo.url} alt={photoAlt(photo, index)} loading="lazy" />
        <span className="gallery-badge">{index === 0 ? 'Cover' : n}</span>
      </button>
      <div className="pm-body">
        <div className="pm-actions">
          <button type="button" className="icon-btn" data-act="earlier" aria-label={`Move photo ${n} earlier`} title="Move earlier" disabled={busy || index === 0} onClick={() => onMove(-1)}><Icon name="left" size={18} /></button>
          <button type="button" className="icon-btn" data-act="later" aria-label={`Move photo ${n} later`} title="Move later" disabled={busy || index === total - 1} onClick={() => onMove(1)}><Icon name="right" size={18} /></button>
          {index > 0 && <button type="button" className="btn btn-small" data-act="cover" disabled={busy} onClick={onCover} aria-label={`Make photo ${n} the cover`}>Make cover</button>}
          {!confirming && <button type="button" className="btn btn-small btn-quiet pm-remove" onClick={() => { setConfirming(true); remove.setError(null); }} aria-label={`Remove photo ${n}`}>Remove</button>}
        </div>
        {confirming && (
          <div className="pm-confirm" role="group" aria-label={`Confirm removing photo ${n}`}>
            <p className="small">Remove this photo from the listing?</p>
            <div className="row wrap">
              <button type="button" className="btn btn-small btn-danger" disabled={!!remove.busy} onClick={onRemove}>{remove.busy ? 'Removing…' : 'Yes, remove photo'}</button>
              <button type="button" className="btn btn-small" onClick={() => { setConfirming(false); remove.setError(null); }}>Keep it</button>
            </div>
          </div>
        )}
        {!!remove.error && <p className="note note-red" role="alert">{errorText(remove.error)}</p>}
        <div className="field">
          <label htmlFor={id}>Alt text <span className="sr-only">for photo {n}</span></label>
          <textarea id={id} rows={2} maxLength={400} placeholder="Describe the photo for people who cannot see it" aria-describedby={`${id}-s`} value={alt}
            onFocus={() => { focused.current = true; }} onChange={(e) => { setAlt(e.target.value); if (altState !== 'idle') setAltState('idle'); }} onBlur={() => void saveAlt()} />
          <p className={`hint pm-status ${altState === 'saved' ? 'is-saved' : ''} ${!['idle', 'saving', 'saved'].includes(altState) ? 'error-text' : ''}`} id={`${id}-s`}>
            {altState === 'saving' ? 'Saving…' : altState === 'saved' ? <><Icon name="check" size={14} />Saved</> : altState === 'idle' ? (alt.trim() ? 'Saves when you leave the field.' : 'Missing. Saves when you leave the field.') : altState}
          </p>
        </div>
      </div>
    </li>
  );
}

function PhotoManager({ listing, reload, onOpen, head }: { listing: Listing; reload: () => Promise<void>; onOpen: (i: number) => void; head: React.ReactNode }) {
  const announce = useAnnounce();
  const order = useAction();
  const gridRef = useRef<HTMLUListElement>(null);
  const refocus = useRef<{ id: string; act: string } | null>(null);
  const photos = listing.photos;
  const missing = photos.filter((p) => !p.altText?.trim()).length;
  // After a move the tile is in a new place; put focus back on the button that was used.
  useEffect(() => {
    const f = refocus.current;
    if (!f) return;
    refocus.current = null;
    const tile = gridRef.current?.querySelector(`[data-photo="${f.id}"]`);
    const pick = (a: string) => tile?.querySelector<HTMLButtonElement>(`[data-act="${a}"]:not(:disabled)`);
    (pick(f.act) ?? pick('later') ?? pick('earlier') ?? tile?.querySelector<HTMLButtonElement>('button'))?.focus();
  }, [photos]);
  const send = (ids: string[], focus: { id: string; act: string }, done: string) => void order.run('order', async () => {
    await api(`/api/listings/${listing.id}/photos/order`, { body: { ids } });
    refocus.current = focus;
    announce(done);
    await reload();
  });
  const move = (i: number, by: -1 | 1) => {
    const ids = photos.map((p) => p.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    send(ids, { id: photos[i].id, act: by < 0 ? 'earlier' : 'later' }, `Photo moved to position ${j + 1} of ${ids.length}.${j === 0 ? ' It is now the cover.' : ''}`);
  };
  const cover = (i: number) => {
    const id = photos[i].id;
    send([id, ...photos.filter((p) => p.id !== id).map((p) => p.id)], { id, act: 'later' }, 'Cover photo changed.');
  };
  return (
    <section className="card" aria-labelledby="photos-title">
      {head}
      <p className="muted">The first photos are used for the posts and the story, and the first one is the cover. JPEG, PNG or WebP, up to 15 MB each, up to 10 at a time.</p>
      {photos.length > 0 && (
        <p className="pm-missing" role="status">
          {missing > 0
            ? <><Chip tone="amber" label={`${missing} of ${photos.length} missing alt text`} /><span className="muted small">Alt text is read aloud to people who use a screen reader.</span></>
            : <Chip tone="green" label="Every photo has alt text" />}
        </p>
      )}
      <ErrorNote error={order.error} onReload={() => void reload().then(() => order.setError(null))} />
      {photos.length === 0
        ? <p className="photo-empty">No photos yet. Posts without photos use a plain branded card.</p>
        : (
          <ul className="pm-grid" ref={gridRef}>
            {photos.map((p, i) => (
              <PhotoTile key={p.id} photo={p} index={i} total={photos.length} busy={!!order.busy} onOpen={() => onOpen(i)} onMove={(by) => move(i, by)} onCover={() => cover(i)} onRemoved={reload} onSaved={reload} />
            ))}
          </ul>
        )}
    </section>
  );
}

function Launches({ listing }: { listing: Listing }) {
  const { workspace } = useSession();
  const runs = listing.runs ?? [];
  return (
    <section className="card" aria-labelledby="launches-title">
      <h2 id="launches-title">Launches <span className="count">{runs.length}</span></h2>
      {runs.length === 0 ? <p className="muted">This listing has not been launched yet. Launching drafts three Instagram posts for you to review.</p> : (
        <ul className="launches">
          {runs.map((r) => (
            <li key={r.id}>
              <span className="icon-tile" aria-hidden="true"><Icon name="review" size={18} /></span>
              <div className="launches-main">
                <Link to={`/runs/${r.id}`} className="run-row-title">Instagram launch, started {fmtInstant(r.created_at, workspace.timezone)}</Link>
                <p className="muted small">Last updated {fmtInstant(r.updated_at, workspace.timezone)}</p>
              </div>
              <Chip status={r.paused && !['completed', 'cancelled'].includes(r.status) ? 'paused' : r.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Detail({ listing, reload }: { listing: Listing; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [form, setForm] = useState(() => toForm(listing));
  const [rights, setRights] = useState(!!listing.rights_confirmed && listing.status === 'verified');
  const save = useAction(), upload = useAction(), confirm = useAction(), launch = useAction();
  const fileRef = useRef<HTMLInputElement>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const saved = toForm(listing);
  const dirtyKeys = Object.keys(form).filter((k) => form[k].trim() !== saved[k]);
  const dirty = dirtyKeys.length > 0;
  const verified = listing.status === 'verified';
  // A newer saved version (this save, another window) replaces what is in the form.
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
        <FactSummary listing={listing} />
      </PageHeader>

      <Gallery photos={listing.photos} onOpen={setViewer} />
      {viewer !== null && listing.photos.length > 0 && (
        <Lightbox label={`Photos of ${listing.title}`} items={listing.photos.map((p) => ({ src: p.url, alt: p.altText }))} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />
      )}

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
          {dirty && <p className="note note-amber">{verified ? 'Saving changes un-confirms this listing and withdraws any posts already scheduled from the old facts. You will need to confirm it again.' : 'You have unsaved changes.'}</p>}
          <ErrorNote error={save.error} onReload={() => void reload().then(() => save.setError(null))} />
          <div className="row">
            <button type="submit" className="btn" disabled={!dirty || !!save.busy}>{save.busy ? 'Saving…' : 'Save facts'}</button>
            {dirty && <button type="button" className="btn btn-quiet" onClick={() => setForm(saved)}>Discard changes</button>}
          </div>
        </form>
      </section>

      <PhotoManager listing={listing} reload={reload} onOpen={setViewer} head={(
        <>
          <div className="card-head">
            <h2 id="photos-title">Photos <span className="count">{listing.photos.length}</span></h2>
            <label className={`btn ${upload.busy ? 'is-disabled' : ''}`}>
              {upload.busy ? 'Uploading…' : 'Upload photos'}
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={!!upload.busy} onChange={(e) => onFiles(e.target.files)} />
            </label>
          </div>
          <ErrorNote error={upload.error} />
        </>
      )} />

      <Launches listing={listing} />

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
      <AutomationCard listingId={listing.id} onChanged={reload} />
    </>
  );
}

export function ListingDetailPage() {
  const { id } = useParams();
  const q = useQuery<Listing>(`/api/listings/${id}`, ['listing.updated'], (e) => !e.data.listingId || e.data.listingId === id);
  return <div className="page page-wide"><PageState q={q}>{(l) => <Detail key={l.id} listing={l} reload={q.reload} />}</PageState></div>;
}

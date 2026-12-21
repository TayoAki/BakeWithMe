import { useState } from 'react';
import { crm } from '../api/http';
import type { Audience, Broadcast, LeadSource } from '../api/types';
import { toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, clock } from '../lib/format';
import { Avatar, Btn, Card, Chip, Empty } from '../ui/kit';
import { SOURCE_LABEL } from './Profile';

const STATUS: Record<Broadcast['status'], string> = { draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', cancelled: 'Cancelled' };
const REASON: Record<string, string> = { ok: 'Will get it', window: 'Window closed', no_thread: 'Never messaged you', unsubscribed: 'Unsubscribed' };
const toggle = <T,>(xs: T[], x: T) => xs.includes(x) ? xs.filter(y => y !== x) : [...xs, x];

export function Broadcasts() {
  const list = useQuery(() => crm.listBroadcasts());
  const { me } = useBoot();
  const now = useNow();
  const [editing, setEditing] = useState<Broadcast | 'new' | null>(null);
  const [startAud, setStartAud] = useState<Audience | null>(null);
  const segs = useQuery(() => crm.listSegments());
  const canEdit = me.role !== 'agent';
  return (
    <div className="page narrow-page">
      <header className="page-head"><h1>Broadcasts</h1><span className="muted">One message to many contacts, inside Instagram's rules</span><div className="grow" />{canEdit && !editing && <Btn kind="primary" onClick={() => setEditing('new')}>New broadcast</Btn>}</header>
      <p className="note"><strong>Who can get a broadcast:</strong> only people who messaged you in the last 24 hours. That's Instagram's rule, not ours. You'll see the exact number before you write anything. Anyone who replies STOP is unsubscribed automatically.</p>
      {editing && <Composer key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} startAudience={startAud} onDone={() => { setEditing(null); setStartAud(null); }} />}
      {!editing && (
        <Card title="Segments">
          <p className="small muted">Saved audiences. Counts update as contacts change. "Now" is who you could message right now.</p>
          <ul className="list">
            {segs?.map(r => (
              <li key={r.segment.id} className="row gap-sm">
                <span className="grow"><strong>{r.segment.name}</strong><span className="small muted block">{r.matched} contacts · {r.eligible} reachable now</span></span>
                {canEdit && <Btn size="sm" onClick={() => { setStartAud(r.segment.audience); setEditing('new'); }}>Broadcast</Btn>}
                {canEdit && <Btn size="sm" kind="ghost" aria-label={`Delete segment ${r.segment.name}`} onClick={() => { void crm.deleteSegment(r.segment.id); toast('Segment deleted'); }}>Delete</Btn>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {list && list.length === 0 && <Empty title="No broadcasts yet">Send your first one to everyone who messaged you today.</Empty>}
      <ul className="bcasts">
        {list?.map(b => {
          const s = b.stats; const done = b.status === 'sent' || b.status === 'sending';
          return (
            <li key={b.id}>
              <div className="row gap-sm">
                <strong className="grow">{b.name}</strong>
                <span className={`badge ${b.status === 'sent' ? 'okay' : b.status === 'scheduled' ? 'warn' : b.status === 'sending' ? 'qual' : 'muted'}`}>{STATUS[b.status]}</span>
              </div>
              <p className="small bc-body">{b.body}</p>
              {b.status === 'scheduled' && b.scheduled_at && <p className="small muted">Sends {clock(b.scheduled_at)} UTC, to whoever is inside their reply window then.</p>}
              {b.status === 'sending' && (
                <div className="progress" role="progressbar" aria-label={`Sending ${b.name}`} aria-valuemin={0} aria-valuemax={s.eligible} aria-valuenow={s.sent}><span style={{ width: `${s.eligible ? (100 * s.sent) / s.eligible : 0}%` }} /></div>
              )}
              {done && (
                <dl className="bc-stats">
                  <div><dt>Sent</dt><dd>{s.sent}</dd></div>
                  <div><dt>Replied</dt><dd>{s.replied}{s.sent ? <span className="muted small"> ({Math.round((100 * s.replied) / s.sent)}%)</span> : null}</dd></div>
                  <div><dt>Window closed</dt><dd>{s.skipped_window}</dd></div>
                  <div><dt>Unsubscribed</dt><dd>{s.skipped_unsubscribed}</dd></div>
                  {s.failed > 0 && <div><dt>Failed</dt><dd>{s.failed}</dd></div>}
                </dl>
              )}
              <div className="row gap-sm">
                <span className="muted small grow">{b.sent_at ? `Sent ${ago(b.sent_at, now)} ago` : `Created ${ago(b.created_at, now)} ago`}</span>
                {canEdit && (b.status === 'draft' || b.status === 'scheduled') && <Btn size="sm" onClick={() => setEditing(b)}>Edit</Btn>}
                {canEdit && b.status === 'scheduled' && <Btn size="sm" kind="ghost" onClick={() => { void crm.cancelBroadcast(b.id); toast('Broadcast cancelled'); }}>Cancel</Btn>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Composer({ initial, startAudience, onDone }: { initial: Broadcast | null; startAudience: Audience | null; onDone: () => void }) {
  const { accounts, stages } = useBoot();
  const contacts = useQuery(() => crm.listContacts());
  const now = useNow();
  const [name, setName] = useState(initial?.name ?? '');
  const [body, setBody] = useState(initial?.body ?? 'Hi {first_name}! ');
  const [aud, setAud] = useState<Audience>(initial?.audience ?? startAudience ?? { tags: [], stage_ids: [], sources: [], account_id: null });
  const segs = useQuery(() => crm.listSegments());
  const [segName, setSegName] = useState('');
  const [when, setWhen] = useState<'now' | 'later' | 'draft'>(initial?.status === 'scheduled' ? 'later' : 'now');
  const [at, setAt] = useState(initial?.scheduled_at?.slice(0, 16) ?? new Date(now + 86400_000).toISOString().slice(0, 13) + ':00');
  const preview = useQuery(() => crm.previewAudience(aud), [aud]);
  const tags = [...new Set((contacts ?? []).flatMap(r => r.contact.tags))].sort();
  const sources: LeadSource[] = ['dm', 'comment', 'story_reply', 'story_mention', 'ad', 'link_in_bio'];
  const submit = async () => {
    try {
      await crm.saveBroadcast({ id: initial?.id, name, body, audience: aud, when: when === 'now' ? 'now' : when === 'draft' ? 'draft' : new Date(at + ':00Z').toISOString() });
      toast(when === 'now' ? 'Broadcast sending' : when === 'draft' ? 'Draft saved' : 'Broadcast scheduled');
      onDone();
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card title={initial ? 'Edit broadcast' : 'New broadcast'}>
      <div className="bc-grid">
        <div className="stack">
          <h4>1. Who gets it</h4>
          <label className="fld">Start from a segment<select value="" onChange={e => { const sg = segs?.find(x => x.segment.id === e.target.value); if (sg) setAud(sg.segment.audience); }}><option value="">Choose a saved segment…</option>{segs?.map(r => <option key={r.segment.id} value={r.segment.id}>{r.segment.name} ({r.matched})</option>)}</select></label>
          <label className="fld">Account<select value={aud.account_id ?? ''} onChange={e => setAud({ ...aud, account_id: e.target.value || null })}><option value="">All accounts</option>{accounts.map(a => <option key={a.id} value={a.id}>@{a.username}</option>)}</select></label>
          <span className="small">Has any of these tags</span>
          <div className="chips">{tags.map(t => <Chip key={t} on={aud.tags.includes(t)} onClick={() => setAud({ ...aud, tags: toggle(aud.tags, t) })}>{t}</Chip>)}</div>
          <span className="small">In stage</span>
          <div className="chips">{stages.map(s => <Chip key={s.id} on={aud.stage_ids.includes(s.id)} onClick={() => setAud({ ...aud, stage_ids: toggle(aud.stage_ids, s.id) })}>{s.name}</Chip>)}</div>
          <span className="small">Came from</span>
          <div className="chips">{sources.map(s => <Chip key={s} on={aud.sources.includes(s)} onClick={() => setAud({ ...aud, sources: toggle(aud.sources, s) })}>{SOURCE_LABEL[s]}</Chip>)}</div>
          <div className="row gap-sm">
            <input className="grow" aria-label="Segment name" placeholder="Save these filters as a segment" value={segName} onChange={e => setSegName(e.target.value)} />
            <Btn size="sm" disabled={!segName.trim()} onClick={() => void crm.saveSegment(segName, aud).then(() => { toast(`Segment "${segName}" saved`); setSegName(''); }, e => toast(e.message, 'err'))}>Save segment</Btn>
          </div>
          <div className="bc-reach" aria-live="polite">
            <strong className="big">{preview?.eligible ?? '…'} <span className="bc-of">of {preview?.matched ?? '…'}</span></strong>
            <span>can get this right now</span>
            {preview && preview.eligible < preview.matched && (
              <span className="small bc-why"><strong>Why not everyone?</strong> Instagram only lets businesses message people who wrote to them in the last 24 hours.
                {preview.skipped_window > 0 && <> {preview.skipped_window} haven't written in the last day{when === 'later' ? '. They get it if they write before it sends.' : '. Schedule it and anyone who writes before then is included.'}</>}
                {preview.skipped_unsubscribed > 0 && <> {preview.skipped_unsubscribed} unsubscribed by replying STOP.</>}
                {(preview.matched - preview.eligible - preview.skipped_window - preview.skipped_unsubscribed) > 0 && <> {preview.matched - preview.eligible - preview.skipped_window - preview.skipped_unsubscribed} never messaged you.</>}
              </span>
            )}
          </div>
        </div>
        <div className="stack">
          <h4>2. What it says</h4>
          <label className="fld">Name (only your team sees it)<input value={name} onChange={e => setName(e.target.value)} placeholder="Saturday tasting reminder" /></label>
          <label className="fld">Message<textarea rows={4} value={body} onChange={e => setBody(e.target.value)} maxLength={1000} /></label>
          <span className="small muted">{body.length}/1000. {'{first_name}'} becomes each person's first name.</span>
          <span className="small muted">Who's in this audience:</span>
          <ul className="bc-sample">
            {preview?.sample.map(r => <li key={r.contact.id}><Avatar c={r.contact} size={24} /><span className="grow">@{r.contact.username}</span><span className={`badge ${r.reason === 'ok' ? 'okay' : 'muted'}`}>{REASON[r.reason]}</span></li>)}
          </ul>
          <div className="bubble-prev"><span className="small muted">Preview</span><div className="bubble out">{body.replace(/\{first_name\}/g, 'Mia') || '…'}</div></div>
          <fieldset className="when">
            <legend className="small">When</legend>
            <label><input type="radio" name="when" checked={when === 'now'} onChange={() => setWhen('now')} /> Send now</label>
            <label><input type="radio" name="when" checked={when === 'later'} onChange={() => setWhen('later')} /> Schedule (UTC)</label>
            {when === 'later' && <input type="datetime-local" aria-label="Send at" value={at} onChange={e => setAt(e.target.value)} />}
            <label><input type="radio" name="when" checked={when === 'draft'} onChange={() => setWhen('draft')} /> Save as draft</label>
          </fieldset>
          {when === 'later' && <p className="small muted">The audience is checked again when it sends, so the count can change.</p>}
          <div className="row gap-sm">
            <Btn kind="primary" onClick={() => void submit()} disabled={when === 'now' && !preview?.eligible}>{when === 'now' ? `Send to ${preview?.eligible ?? 0}` : when === 'later' ? 'Schedule' : 'Save draft'}</Btn>
            <Btn kind="ghost" onClick={onDone}>Cancel</Btn>
          </div>
        </div>
      </div>
    </Card>
  );
}

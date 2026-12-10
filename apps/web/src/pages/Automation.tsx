import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, hourLabel } from '../ui';
import { w } from '../product';

interface Plan { cadence: 'weekly' | 'biweekly' | 'monthly'; weekday: number; hour: number; active: boolean; nextRunAt: string; lastRunAt: string | null; lastRunId: string | null }
interface Change { id: string; changes: { field: string; label: string }[]; detectedAt: string }
interface Automation { recurring: Plan | null; change: Change | null; monitor: boolean; lastCheckedAt: string | null; sourceUrl: string | null }
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What Shebly keeps doing for one listing: watching its source page and drafting fresh posts on a schedule. */
export function AutomationCard({ listingId, onChanged }: { listingId: string; onChanged: () => void | Promise<void> }) {
  const q = useQuery<Automation>(`/api/listings/${listingId}/automation`, ['listing.updated'], (e) => !e.data.listingId || e.data.listingId === listingId);
  const act = useAction();
  const announce = useAnnounce();
  const [plan, setPlan] = useState({ cadence: 'weekly', weekday: 1, hour: 9, active: false });
  const [result, setResult] = useState<string | null>(null);
  const ids = { cadence: useId(), day: useId(), hour: useId() };
  useEffect(() => { const r = q.data?.recurring; if (r) setPlan({ cadence: r.cadence, weekday: r.weekday, hour: r.hour, active: r.active }); }, [q.data?.recurring]);
  const d = q.data;
  if (!d) return <section className="card"><ErrorNote error={q.error} /><span className="sk sk-block" /></section>;
  const save = (next: typeof plan) => { setPlan(next); void act.run('plan', async () => { await api(`/api/listings/${listingId}/recurring`, { method: 'PUT', body: next }); announce(next.active ? 'Recurring content is on.' : 'Recurring content is off.'); await q.reload(); }); };
  const resolve = (action: 'apply' | 'dismiss') => void act.run(action, async () => { await api(`/api/listing-changes/${d.change!.id}/${action}`, { body: {} }); announce(action === 'apply' ? w('Facts updated. Confirm the listing again.') : 'Change dismissed.'); await q.reload(); await onChanged(); });
  const check = () => void act.run('check', async () => { const r = await api<{ changed: boolean }>(`/api/listings/${listingId}/check`, { body: {} }); setResult(r.changed ? null : 'The source page matches the facts on file.'); await q.reload(); });
  const monitor = () => void act.run('monitor', async () => { await api(`/api/listings/${listingId}/monitor`, { method: 'PUT', body: { monitor: !d.monitor } }); await q.reload(); });
  return (
    <section className="card stack" aria-labelledby="auto-title">
      <h2 id="auto-title">Keeps running</h2>
      {d.change && (
        <div className="note note-amber change-note" role="status">
          <div><strong>The source page changed.</strong><ul>{d.change.changes.map((c) => <li key={c.field}>{c.label}</li>)}</ul>
            <p className="small">{w('Updating the facts stops posts approved with the old ones until you confirm the listing again.')}</p></div>
          <div className="row wrap"><button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={() => resolve('apply')}>Update the facts</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => resolve('dismiss')}>Ignore</button></div>
        </div>
      )}
      <div className="switch-row">
        <div>
          <p className="switch-label" id="rec-label">Recurring content</p>
          <p className="muted" id="rec-hint">{plan.active && d.recurring ? `Next set of drafts ${when(d.recurring.nextRunAt)}. They always wait for your review.` : w('Shebly drafts a fresh set of posts for this listing on a schedule. Nothing publishes without your approval.')}</p>
        </div>
        <button type="button" role="switch" aria-checked={plan.active} aria-labelledby="rec-label" aria-describedby="rec-hint" className="switch" disabled={!!act.busy} onClick={() => save({ ...plan, active: !plan.active })}><span className="switch-knob" /><span className="switch-text">{plan.active ? 'On' : 'Off'}</span></button>
      </div>
      {plan.active && (
        <div className="auto-grid">
          <div className="field"><label htmlFor={ids.cadence}>How often</label><select id={ids.cadence} value={plan.cadence} disabled={!!act.busy} onChange={(e) => save({ ...plan, cadence: e.target.value })}><option value="weekly">Every week</option><option value="biweekly">Every two weeks</option><option value="monthly">Every four weeks</option></select></div>
          <div className="field"><label htmlFor={ids.day}>Day</label><select id={ids.day} value={plan.weekday} disabled={!!act.busy} onChange={(e) => save({ ...plan, weekday: Number(e.target.value) })}>{DAYS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select></div>
          <div className="field"><label htmlFor={ids.hour}>Time</label><select id={ids.hour} value={plan.hour} disabled={!!act.busy} onChange={(e) => save({ ...plan, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></div>
        </div>
      )}
      {d.recurring?.lastRunId && <p className="muted small">Last set started {when(d.recurring.lastRunAt!)}. <Link to={`/runs/${d.recurring.lastRunId}`}>Open it</Link></p>}
      {d.sourceUrl ? (
        <div className="switch-row">
          <div>
            <p className="switch-label" id="mon-label">Watch the source page</p>
            <p className="muted" id="mon-hint">{w('Checks the original listing page once a day for a new price, status or size and tells you before anything is changed. ')}{d.lastCheckedAt ? `Last checked ${when(d.lastCheckedAt)}.` : 'Not checked yet.'} {result}</p>
            <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={check}>{act.busy === 'check' ? 'Checking…' : 'Check now'}</button>
          </div>
          <button type="button" role="switch" aria-checked={d.monitor} aria-labelledby="mon-label" aria-describedby="mon-hint" className="switch" disabled={!!act.busy} onClick={monitor}><span className="switch-knob" /><span className="switch-text">{d.monitor ? 'On' : 'Off'}</span></button>
        </div>
      ) : <p className="muted small">{w('This listing was entered by hand, so there is no source page to watch.')}</p>}
      <ErrorNote error={act.error} />
    </section>
  );
}

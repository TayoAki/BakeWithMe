// The operator's admin area. It is generic on purpose: what is counted, the funnel steps and the product name all
// come from the server (apps/api/src/admin/vertical.ts), so this screen works unchanged for another product.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Chip, Empty, ErrorNote, PageState } from '../ui';
import './admin.css';

interface Totals { users: number; usersDisabled: number; signups7: number; usersActive7: number; workspaces: number; workspacesSuspended: number; workspacesActive7: number; workspacesActive30: number; cost30: number; cost7: number; costAll: number; costPerActive30: number; bugsOpen: number }
interface Overview { product: string; signupMode: string; totals: Totals; weekly: { week: string; signups: number }[]; funnel: { key: string; label: string; n: number }[]; daily: { day: string; cost: number }[]; top: { id: string; name: string; cost: number; calls: number }[]; costKinds: { kind: string; label: string; calls: number; cost: number }[]; counters: { key: string; label: string }[] }
interface WorkspaceRow { id: string; name: string; region: string; timezone: string; createdAt: string; suspendedAt: string | null; publishingPaused: boolean; note: string | null; displayName: string | null; company: string | null; members: number; owner: string | null; lastActiveAt: string | null; cost30: number; costAll: number; connection: string | null; counts: Record<string, number> }
interface UserRow { id: string; email: string; name: string; createdAt: string; lastSeenAt: string | null; disabledAt: string | null; inviteCode: string | null; workspaces: { id: string; name: string; role: string }[] }
interface Invite { code: string; note: string; maxUses: number; uses: number; expiresAt: string | null; disabled: boolean; createdAt: string; usable: boolean; usedBy: { email: string; at: string }[] }
interface Bug { id: string; message: string; page: string | null; status: string; note: string | null; createdAt: string; workspaceId: string; workspace: string; reporter: string | null }
interface Detail { workspace: WorkspaceRow; members: { id: string; email: string; name: string; role: string; lastSeenAt: string | null; disabledAt: string | null }[]; cost: { kind: string; stage: string; label: string; calls: number; units: number; cost: number }[]; daily: { day: string; cost: number }[]; recent: { action: string; actorType: string; at: string }[]; bugs: Bug[]; counters: { key: string; label: string; n: number }[] }

const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never');
const ago = (s: string | null) => { if (!s) return 'Never'; const d = Math.floor((Date.now() - new Date(s).getTime()) / 86400000); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d < 30 ? `${d} days ago` : day(s); };
const TABS = [['overview', 'Overview'], ['workspaces', 'Workspaces'], ['users', 'People'], ['signup', 'Sign-up'], ['bugs', 'Bug reports']] as const;

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return <div className="ad-tile"><p className="ad-tile-label">{label}</p><p className="ad-tile-value">{value}</p>{sub && <p className="ad-tile-sub">{sub}</p>}</div>;
}
/** One series over time as thin columns; each column says its own value on hover and to screen readers. */
function Columns({ points, format, label }: { points: { x: string; y: number }[]; format: (n: number) => string; label: string }) {
  const max = Math.max(...points.map((p) => p.y), 0);
  if (max === 0) return <p className="muted small">Nothing recorded in this period.</p>;
  return (
    <div className="ad-cols" role="img" aria-label={`${label}. Highest: ${format(max)}.`}>
      {points.map((p) => <span key={p.x} className="ad-col" title={`${p.x}: ${format(p.y)}`}><i style={{ height: `${Math.max(p.y > 0 ? 3 : 0, (p.y / max) * 100)}%` }} /></span>)}
      <span className="ad-cols-axis"><span>{points[0].x}</span><span>{format(max)} at peak</span><span>{points[points.length - 1].x}</span></span>
    </div>
  );
}

function OverviewTab() {
  const q = useQuery<Overview>('/api/admin/overview');
  return (
    <PageState q={q}>{(o) => {
      const t = o.totals, first = o.funnel[0]?.n || 0;
      return (
        <div className="stack">
          <div className="ad-tiles">
            <Tile label="People" value={t.users} sub={`${t.signups7} joined in the last 7 days`} />
            <Tile label="Workspaces" value={t.workspaces} sub={t.workspacesSuspended ? `${t.workspacesSuspended} suspended` : 'None suspended'} />
            <Tile label="Active this week" value={t.workspacesActive7} sub={`${t.workspacesActive30} active in 30 days`} />
            <Tile label="Cost, last 30 days" value={usd(t.cost30)} sub={`${usd(t.cost7)} in the last 7 days`} />
            <Tile label="Cost per active workspace" value={usd(t.costPerActive30)} sub="Last 30 days" />
            <Tile label="Open bug reports" value={t.bugsOpen} sub={`Sign-up is ${o.signupMode === 'invite' ? 'by invite code' : o.signupMode}`} />
          </div>
          <section className="card stack" aria-labelledby="ad-funnel">
            <h2 id="ad-funnel">From sign-up to value</h2>
            <p className="muted small">How many workspaces have reached each step. The biggest drop between two steps is where people stall.</p>
            <ol className="ad-funnel">
              {o.funnel.map((s, i) => { const prev = i ? o.funnel[i - 1].n : s.n, lost = prev - s.n; return (
                <li key={s.key}><span className="ad-funnel-label">{s.label}</span><span className="ad-bar"><i style={{ width: `${first ? Math.max(s.n ? 1.5 : 0, (s.n / first) * 100) : 0}%` }} /></span>
                  <span className="ad-funnel-n"><strong>{s.n}</strong> {first ? `· ${Math.round((s.n / first) * 100)}%` : ''}</span><span className="ad-funnel-drop">{i > 0 && lost > 0 ? `${lost} stopped before this` : ''}</span></li>); })}
            </ol>
          </section>
          <div className="ad-two">
            <section className="card stack" aria-labelledby="ad-cost"><h2 id="ad-cost">Cost by day</h2><p className="muted small">Metered cost recorded over the last 30 days.</p>
              <Columns label="Cost by day, last 30 days" points={o.daily.map((d) => ({ x: d.day.slice(5), y: d.cost }))} format={usd} /></section>
            <section className="card stack" aria-labelledby="ad-sign"><h2 id="ad-sign">Sign-ups by week</h2><p className="muted small">New accounts in each of the last 8 weeks.</p>
              <Columns label="Sign-ups by week" points={o.weekly.map((w) => ({ x: w.week.slice(5), y: w.signups }))} format={(n) => String(n)} /></section>
          </div>
          <div className="ad-two">
            <section className="card stack" aria-labelledby="ad-kinds"><h2 id="ad-kinds">What the money goes on</h2>
              {o.costKinds.length === 0 ? <p className="muted">No cost recorded in the last 30 days.</p> : <table className="ad-table"><thead><tr><th>Kind</th><th className="num">Calls</th><th className="num">Cost</th><th className="num">Share</th></tr></thead>
                <tbody>{o.costKinds.map((k) => <tr key={k.kind}><td>{k.label}</td><td className="num">{k.calls.toLocaleString('en-US')}</td><td className="num">{usd(k.cost)}</td><td className="num">{t.cost30 ? `${Math.round((k.cost / t.cost30) * 100)}%` : ''}</td></tr>)}</tbody></table>}
              <p className="muted small">Only metered costs are counted: AI, image rendering and imports. Fixed bills such as hosting and the Instagram service are not included.</p></section>
            <section className="card stack" aria-labelledby="ad-top"><h2 id="ad-top">Most expensive workspaces</h2>
              {o.top.length === 0 ? <p className="muted">No cost recorded in the last 30 days.</p> : <table className="ad-table"><thead><tr><th>Workspace</th><th className="num">Calls</th><th className="num">Cost, 30 days</th></tr></thead>
                <tbody>{o.top.map((w) => <tr key={w.id}><td><Link to={`/admin?tab=workspaces&id=${w.id}`}>{w.name}</Link></td><td className="num">{w.calls.toLocaleString('en-US')}</td><td className="num">{usd(w.cost)}</td></tr>)}</tbody></table>}</section>
          </div>
        </div>
      );
    }}</PageState>
  );
}

function WorkspaceDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useQuery<Detail>(`/api/admin/workspaces/${id}`);
  const act = useAction();
  const announce = useAnnounce();
  const [note, setNote] = useState('');
  return (
    <PageState q={q}>{(d) => {
      const w = d.workspace, total = d.cost.reduce((n, c) => n + c.cost, 0);
      const suspend = (suspended: boolean) => { if (!suspended || window.confirm(`Suspend ${w.name}? Its people are locked out and its scheduled posts stop until you lift it.`)) void act.run('s', async () => { await api(`/api/admin/workspaces/${id}/suspend`, { body: { suspended, note: note || undefined } }); announce(suspended ? 'Workspace suspended.' : 'Suspension lifted.'); await q.reload(); }); };
      return (
        <div className="stack">
          <div className="row ad-head"><button type="button" className="btn" onClick={onBack}>Back to workspaces</button><h2>{w.name}</h2>{w.suspendedAt ? <Chip tone="red" label="Suspended" /> : <Chip tone="green" label="Active" />}</div>
          <div className="ad-tiles">
            <Tile label="Owner" value={<span className="ad-small">{w.owner ?? 'None'}</span>} sub={`Created ${day(w.createdAt)}`} />
            <Tile label="Connected account" value={<span className="ad-small">{w.connection ?? 'Not connected'}</span>} sub={[w.displayName, w.company].filter(Boolean).join(' · ') || w.timezone} />
            <Tile label="Last active" value={ago(w.lastActiveAt)} sub={`${w.members} ${w.members === 1 ? 'person' : 'people'}`} />
            <Tile label="Cost, last 30 days" value={usd(w.cost30)} sub={`${usd(w.costAll)} in total`} />
          </div>
          <div className="ad-two">
            <section className="card stack"><h3>What they have done</h3><table className="ad-table"><tbody>{d.counters.map((c) => <tr key={c.key}><td>{c.label}</td><td className="num">{c.n.toLocaleString('en-US')}</td></tr>)}</tbody></table></section>
            <section className="card stack"><h3>What they cost</h3>
              {d.cost.length === 0 ? <p className="muted">No metered cost yet.</p> : <table className="ad-table"><thead><tr><th>Kind</th><th>For</th><th className="num">Calls</th><th className="num">Cost</th></tr></thead>
                <tbody>{d.cost.map((c) => <tr key={c.kind + c.stage}><td>{c.label}</td><td>{c.stage.replace(/_/g, ' ')}</td><td className="num">{c.calls}</td><td className="num">{usd(c.cost)}</td></tr>)}<tr><td colSpan={3}><strong>All time</strong></td><td className="num"><strong>{usd(total)}</strong></td></tr></tbody></table>}
              <Columns label="This workspace's cost by day" points={d.daily.map((x) => ({ x: x.day.slice(5), y: x.cost }))} format={usd} /></section>
          </div>
          <div className="ad-two">
            <section className="card stack"><h3>People</h3><table className="ad-table"><thead><tr><th>Email</th><th>Role</th><th>Last seen</th></tr></thead>
              <tbody>{d.members.map((m) => <tr key={m.id}><td>{m.email}{m.disabledAt && <> <Chip tone="red" label="Disabled" /></>}</td><td>{m.role}</td><td>{ago(m.lastSeenAt)}</td></tr>)}</tbody></table></section>
            <section className="card stack"><h3>Recent activity</h3>
              {d.recent.length === 0 ? <p className="muted">Nothing yet.</p> : <ul className="ad-log">{d.recent.map((r, i) => <li key={i}><span>{r.action.replace(/[._]/g, ' ')}</span><span className="muted small">{r.actorType} · {ago(r.at)}</span></li>)}</ul>}</section>
          </div>
          <section className="card stack"><h3>{w.suspendedAt ? 'Lift the suspension' : 'Suspend this workspace'}</h3>
            <p className="muted small">{w.suspendedAt ? `Suspended ${day(w.suspendedAt)}.${w.note ? ` Note: ${w.note}` : ''} Lifting it lets people back in and resumes publishing.` : 'Locks everyone out of this workspace and stops its scheduled posts. Nothing is deleted, and you can lift it at any time.'}</p>
            {!w.suspendedAt && <div className="field"><label htmlFor="ad-note">Reason (kept for your records)</label><input id="ad-note" type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>}
            <ErrorNote error={act.error} />
            <div className="row"><button type="button" className={`btn ${w.suspendedAt ? 'btn-primary' : ''}`} disabled={!!act.busy} onClick={() => suspend(!w.suspendedAt)}>{w.suspendedAt ? 'Lift suspension' : 'Suspend workspace'}</button></div></section>
        </div>
      );
    }}</PageState>
  );
}

function WorkspacesTab() {
  const [params, setParams] = useSearchParams();
  const q = useQuery<{ workspaces: WorkspaceRow[]; counters: { key: string; label: string }[] }>('/api/admin/workspaces');
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<'new' | 'cost' | 'active'>('new');
  const open = params.get('id');
  if (open) return <WorkspaceDetail id={open} onBack={() => setParams({ tab: 'workspaces' })} />;
  return (
    <PageState q={q}>{(d) => {
      const shown = d.workspaces.filter((w) => !find || `${w.name} ${w.owner} ${w.connection} ${w.company}`.toLowerCase().includes(find.toLowerCase()))
        .sort((a, b) => sort === 'cost' ? b.cost30 - a.cost30 : sort === 'active' ? (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? '') : b.createdAt.localeCompare(a.createdAt));
      const cols = d.counters.filter((c) => ['listings', 'published', 'leads'].includes(c.key)).concat(d.counters.filter((c) => !['listings', 'published', 'leads'].includes(c.key)).slice(0, 0));
      const show = cols.length ? cols : d.counters.slice(0, 3);
      return (
        <div className="stack">
          <div className="row ad-filters"><input type="search" aria-label="Find a workspace" placeholder="Find by name, owner or account" value={find} onChange={(e) => setFind(e.target.value)} />
            <label className="ad-sort">Sort by <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="new">Newest</option><option value="active">Last active</option><option value="cost">Cost, 30 days</option></select></label>
            <span className="muted small">{shown.length} of {d.workspaces.length}</span></div>
          {shown.length === 0 ? <Empty title="No workspaces match"><p className="muted">Try a different search.</p></Empty> : (
            <div className="ad-scroll"><table className="ad-table ad-table-rows"><thead><tr><th>Workspace</th><th>Owner</th><th>Connected account</th><th>Created</th><th>Last active</th>{show.map((c) => <th key={c.key} className="num">{c.label}</th>)}<th className="num">Cost, 30 days</th><th className="num">Cost, all time</th></tr></thead>
              <tbody>{shown.map((w) => <tr key={w.id}><td><Link to={`/admin?tab=workspaces&id=${w.id}`}>{w.name}</Link>{w.suspendedAt && <> <Chip tone="red" label="Suspended" /></>}</td><td>{w.owner ?? ''}</td><td>{w.connection ?? <span className="muted">Not connected</span>}</td><td>{day(w.createdAt)}</td><td>{ago(w.lastActiveAt)}</td>
                {show.map((c) => <td key={c.key} className="num">{w.counts[c.key]}</td>)}<td className="num">{usd(w.cost30)}</td><td className="num">{usd(w.costAll)}</td></tr>)}</tbody></table></div>)}
        </div>
      );
    }}</PageState>
  );
}

function UsersTab() {
  const q = useQuery<{ users: UserRow[] }>('/api/admin/users');
  const act = useAction();
  const announce = useAnnounce();
  const [find, setFind] = useState('');
  const [link, setLink] = useState<{ email: string; link: string } | null>(null);
  const disable = (u: UserRow) => { const off = !u.disabledAt; if (!off || window.confirm(`Disable ${u.email}? They are signed out and cannot sign in until you enable them again.`)) void act.run(u.id, async () => { await api(`/api/admin/users/${u.id}/disable`, { body: { disabled: off } }); announce(off ? 'Account disabled.' : 'Account enabled.'); await q.reload(); }); };
  const reset = (u: UserRow) => void act.run(u.id, async () => { const r = await api<{ link: string; email: string }>(`/api/admin/users/${u.id}/reset-link`, { method: 'POST' }); setLink(r); });
  return (
    <PageState q={q}>{(d) => {
      const shown = d.users.filter((u) => !find || `${u.email} ${u.name} ${u.workspaces.map((w) => w.name).join(' ')}`.toLowerCase().includes(find.toLowerCase()));
      return (
        <div className="stack">
          <div className="row ad-filters"><input type="search" aria-label="Find a person" placeholder="Find by email, name or workspace" value={find} onChange={(e) => setFind(e.target.value)} /><span className="muted small">{shown.length} of {d.users.length}</span></div>
          {link && <div className="note note-green" role="status"><span>Reset link for {link.email}, valid for 24 hours and usable once. Send it to them yourself: <code className="ad-code">{link.link}</code></span>
            <button type="button" className="btn btn-small" onClick={() => { void navigator.clipboard?.writeText(link.link); announce('Link copied.'); }}>Copy</button><button type="button" className="btn btn-small" onClick={() => setLink(null)}>Dismiss</button></div>}
          <ErrorNote error={act.error} />
          <div className="ad-scroll"><table className="ad-table ad-table-rows"><thead><tr><th>Email</th><th>Name</th><th>Workspaces</th><th>Joined</th><th>Last seen</th><th>Invite code</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{shown.map((u) => <tr key={u.id}><td>{u.email}{u.disabledAt && <> <Chip tone="red" label="Disabled" /></>}</td><td>{u.name}</td>
              <td>{u.workspaces.length === 0 ? <span className="muted">None yet</span> : u.workspaces.map((w, i) => <span key={w.id}>{i > 0 && ', '}<Link to={`/admin?tab=workspaces&id=${w.id}`}>{w.name}</Link></span>)}</td>
              <td>{day(u.createdAt)}</td><td>{ago(u.lastSeenAt)}</td><td>{u.inviteCode ?? ''}</td>
              <td className="ad-actions"><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => reset(u)}>Reset link</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => disable(u)}>{u.disabledAt ? 'Enable' : 'Disable'}</button></td></tr>)}</tbody></table></div>
        </div>
      );
    }}</PageState>
  );
}

function SignupTab() {
  const q = useQuery<{ mode: 'open' | 'invite' | 'closed'; invites: Invite[] }>('/api/admin/invites');
  const act = useAction();
  const announce = useAnnounce();
  const [note, setNote] = useState('');
  const [maxUses, setMaxUses] = useState('1');
  const [days, setDays] = useState('');
  const setMode = (mode: string) => void act.run('mode', async () => { await api('/api/admin/signup-mode', { method: 'PUT', body: { mode } }); announce('Sign-up setting saved.'); await q.reload(); });
  const create = (e: FormEvent) => { e.preventDefault(); void act.run('new', async () => { const r = await api<{ code: string }>('/api/admin/invites', { body: { note, maxUses: Number(maxUses) || 1, expiresInDays: days ? Number(days) : null } }); announce(`Code ${r.code} created.`); setNote(''); await q.reload(); }); };
  const toggle = (i: Invite) => void act.run(i.code, async () => { await api(`/api/admin/invites/${i.code}/disable`, { body: { disabled: !i.disabled } }); await q.reload(); });
  return (
    <PageState q={q}>{(d) => (
      <div className="stack">
        <section className="card stack"><h2>Who can create an account</h2>
          <div className="ad-modes" role="radiogroup" aria-label="Who can create an account">
            {([['open', 'Anyone', 'Anyone with the link can sign up.'], ['invite', 'Invite code only', 'A valid code is needed to create an account.'], ['closed', 'Nobody', 'New sign-ups are turned off. People who already have an account can still sign in.']] as const).map(([id, label, text]) => (
              <label key={id} className={`ad-mode${d.mode === id ? ' is-on' : ''}`}><input type="radio" name="mode" checked={d.mode === id} disabled={!!act.busy} onChange={() => setMode(id)} /><span><strong>{label}</strong><span className="muted small">{text}</span></span></label>))}
          </div></section>
        <section className="card stack"><h2>New invite code</h2>
          <form onSubmit={create} className="ad-form"><div className="field"><label htmlFor="iv-note">Who it is for</label><input id="iv-note" type="text" maxLength={120} placeholder="For example: Atlanta brokers, December" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            <div className="field"><label htmlFor="iv-max">How many people can use it</label><input id="iv-max" type="number" min={1} max={10000} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} /></div>
            <div className="field"><label htmlFor="iv-days">Expires after (days, optional)</label><input id="iv-days" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} /></div>
            <button type="submit" className="btn btn-primary" disabled={!!act.busy}>Create code</button></form>
          <ErrorNote error={act.error} />
          {d.mode !== 'invite' && <p className="note"><span>Codes are only checked while sign-up is set to "Invite code only".</span></p>}</section>
        <section className="card stack"><h2>Invite codes</h2>
          {d.invites.length === 0 ? <p className="muted">No codes yet.</p> : <div className="ad-scroll"><table className="ad-table ad-table-rows"><thead><tr><th>Code</th><th>For</th><th className="num">Used</th><th>Expires</th><th>Used by</th><th>State</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{d.invites.map((i) => <tr key={i.code}><td><code className="ad-code">{i.code}</code></td><td>{i.note}</td><td className="num">{i.uses} of {i.maxUses}</td><td>{i.expiresAt ? day(i.expiresAt) : 'Never'}</td><td>{i.usedBy.map((u) => u.email).join(', ')}</td>
              <td><Chip tone={i.usable ? 'green' : 'neutral'} label={i.disabled ? 'Turned off' : i.usable ? 'Usable' : 'Used up or expired'} /></td>
              <td className="ad-actions"><button type="button" className="btn btn-small" onClick={() => { void navigator.clipboard?.writeText(i.code); announce('Code copied.'); }}>Copy</button><button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => toggle(i)}>{i.disabled ? 'Turn on' : 'Turn off'}</button></td></tr>)}</tbody></table></div>}</section>
      </div>
    )}</PageState>
  );
}

function BugsTab() {
  const [all, setAll] = useState(false);
  const q = useQuery<{ bugs: Bug[] }>(`/api/admin/bugs${all ? '?all=1' : ''}`);
  const act = useAction();
  const set = (b: Bug, status: string) => void act.run(b.id, async () => { await api(`/api/admin/bugs/${b.id}`, { body: { status } }); await q.reload(); });
  return (
    <PageState q={q}>{(d) => (
      <div className="stack">
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /><span>Show fixed and closed reports too</span></label>
        <ErrorNote error={act.error} />
        {d.bugs.length === 0 ? <Empty title="No open reports"><p className="muted">Reports people send with "Report a problem" appear here.</p></Empty> : (
          <ul className="ad-bugs">{d.bugs.map((b) => <li key={b.id} className="card stack-s">
            <div className="row ad-head"><Chip tone={b.status === 'new' ? 'amber' : b.status === 'fixed' ? 'green' : 'neutral'} label={b.status[0].toUpperCase() + b.status.slice(1)} /><span className="muted small">{day(b.createdAt)} · <Link to={`/admin?tab=workspaces&id=${b.workspaceId}`}>{b.workspace}</Link>{b.reporter ? ` · ${b.reporter}` : ''}{b.page ? ` · on ${b.page}` : ''}</span></div>
            <p className="ad-bug-text">{b.message}</p>{b.note && <p className="muted small">Your note: {b.note}</p>}
            <div className="row">{['seen', 'fixed', 'closed'].filter((s) => s !== b.status).map((s) => <button key={s} type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => set(b, s)}>Mark {s}</button>)}</div></li>)}</ul>)}
      </div>
    )}</PageState>
  );
}

export function AdminApp() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(([id]) => id === params.get('tab'))?.[0] ?? 'overview';
  return (
    <div className="ad">
      <header className="ad-top"><div><p className="ad-kicker">Admin</p><h1>Who uses the product, and what it costs</h1></div><Link className="btn" to="/">Back to the app</Link></header>
      <nav className="ad-tabs" aria-label="Admin sections">{TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} className="ad-tab" onClick={() => setParams(id === 'overview' ? {} : { tab: id })}>{label}</button>)}</nav>
      <main className="ad-main">{tab === 'workspaces' ? <WorkspacesTab /> : tab === 'users' ? <UsersTab /> : tab === 'signup' ? <SignupTab /> : tab === 'bugs' ? <BugsTab /> : <OverviewTab />}</main>
    </div>
  );
}

import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type ActivityRow } from '../../api';
import { useAction, useAnnounce, useQuery } from '../../hooks';
import { Avatar, ErrorNote, Field, Icon, PageHeader, PageState, Tabs, relTime } from '../../ui';
import { ClientNav } from './shared';

interface Member { id: string; name: string; email: string | null; owner: boolean; title: string; titleLabel: string; access: 'all' | 'assigned'; status: 'active' | 'suspended'; perms: Record<string, boolean>; joinedAt: string }
interface Team {
  me: { id: string; canManage: boolean }; titles: { id: string; label: string; defaults: Record<string, boolean> }[]; perms: { id: string; label: string }[]; members: Member[];
  invites: { id: string; email: string; title: string; access: string; expiresAt: string }[]; emailConfigured: boolean;
}
const ACCESS: Record<string, string> = { all: 'All workspace', assigned: 'Assigned records' };

function Invite({ team, onDone }: { team: Team; onDone: () => Promise<void> }) {
  const [v, setV] = useState({ email: '', title: 'agent', access: 'all' });
  const [link, setLink] = useState<{ url: string; emailed: boolean } | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const send = (e: React.FormEvent) => { e.preventDefault(); void act.run('inv', async () => { const r = await api<{ link: string; emailed: boolean }>('/api/team/invites', { body: v }); setLink({ url: r.link, emailed: r.emailed }); await onDone(); }); };
  return (
    <form className="card stack" onSubmit={send}>
      <h2>Invite a team member</h2>
      {link ? (
        <>
          <p className={`note ${link.emailed ? 'note-green' : 'note-amber'}`}>{link.emailed ? `An invitation was emailed to ${v.email}.` : `Email is not set up on this server, so send this link to ${v.email} yourself. It works for 7 days and only for an account with that email address.`}</p>
          <div className="row"><input type="text" readOnly aria-label="Invitation link" value={link.url} onFocus={(e) => e.target.select()} /><button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(link.url).then(() => announce('Invitation link copied.'))}>Copy link</button></div>
          <div className="row"><button type="button" className="btn btn-quiet" onClick={() => { setLink(null); setV({ ...v, email: '' }); }}>Invite another</button></div>
        </>
      ) : (
        <>
          <div className="lead-grid">
            <Field label="Email">{(i) => <input id={i} type="email" required value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
            <Field label="Role">{(i) => <select id={i} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })}>{team.titles.filter((t) => t.id !== 'broker_admin').map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>}</Field>
            <Field label="Record access">{(i) => <select id={i} value={v.access} onChange={(e) => setV({ ...v, access: e.target.value })}><option value="all">All workspace</option><option value="assigned">Assigned records only</option></select>}</Field>
          </div>
          <ErrorNote error={act.error} />
          <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Creating…' : 'Create invitation'}</button></div>
        </>
      )}
    </form>
  );
}

function MemberPanel({ m, team, onSaved }: { m: Member; team: Team; onSaved: (t: Team) => void }) {
  const [v, setV] = useState({ title: m.title, access: m.access, perms: m.perms });
  const act = useAction();
  const announce = useAnnounce();
  const ids = { role: useId(), access: useId() };
  useEffect(() => { setV({ title: m.title, access: m.access, perms: m.perms }); }, [m.id, m.title, m.access, m.perms]);
  const locked = !team.me.canManage || m.owner || m.id === team.me.id;
  const dirty = v.title !== m.title || v.access !== m.access || team.perms.some((p) => v.perms[p.id] !== m.perms[p.id]);
  const setTitle = (title: string) => setV({ title, access: v.access, perms: team.titles.find((t) => t.id === title)!.defaults });
  const save = () => void act.run('save', async () => { onSaved(await api<Team>(`/api/team/members/${m.id}`, { method: 'PATCH', body: { title: v.title, access: v.access, permissions: v.perms } })); announce(`${m.name} updated.`); });
  const suspend = () => { const next = m.status === 'active' ? 'suspended' : 'active'; if (next === 'active' || window.confirm(`Suspend ${m.name}? They lose access to this workspace until you restore it.`)) void act.run('sus', async () => { onSaved(await api<Team>(`/api/team/members/${m.id}`, { method: 'PATCH', body: { status: next } })); }); };
  return (
    <section className="card stack" aria-label={m.name}>
      <header className="who-head"><Avatar name={m.name} size="l" /><h2>{m.name}</h2><span className={`pill pill-l ${m.status === 'active' ? 'pill-green' : ''}`}>{m.status === 'active' ? 'Active' : 'Suspended'}</span></header>
      {m.email && <p className="muted">{m.email}</p>}
      <div className="field"><label htmlFor={ids.role}>Role</label><select id={ids.role} value={v.title} disabled={locked} onChange={(e) => setTitle(e.target.value)}>{team.titles.filter((t) => m.owner || t.id !== 'broker_admin').map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
      <div className="field"><label htmlFor={ids.access}>Record access</label><select id={ids.access} value={v.access} disabled={locked} onChange={(e) => setV({ ...v, access: e.target.value as 'all' | 'assigned' })}><option value="all">All workspace</option><option value="assigned">Assigned records only</option></select>
        <p className="hint">Assigned records limits contacts to the ones they own and transactions to the ones they coordinate or opened.</p></div>
      <div><h3 className="sub-h">Permissions</h3>
        <ul className="perm-list">{team.perms.map((p) => (
          <li key={p.id}><span id={`perm-${p.id}`}>{p.label}</span><button type="button" role="switch" aria-checked={!!v.perms[p.id]} aria-labelledby={`perm-${p.id}`} className="toggle" disabled={locked} onClick={() => setV({ ...v, perms: { ...v.perms, [p.id]: !v.perms[p.id] } })}><span /></button></li>
        ))}</ul></div>
      {locked && <p className="muted small">{m.owner ? 'The workspace owner always has full access.' : m.id === team.me.id ? 'You cannot change your own role. Ask another admin.' : 'Only members who can manage the team can change this.'}</p>}
      <ErrorNote error={act.error} />
      {!locked && <div className="touch-actions"><button type="button" className="btn btn-large" disabled={!dirty || !!act.busy} onClick={() => setV({ title: m.title, access: m.access, perms: m.perms })}>Cancel</button><button type="button" className="btn btn-primary btn-large" disabled={!dirty || !!act.busy} onClick={save}>{act.busy === 'save' ? 'Saving…' : 'Save changes'}</button></div>}
      {!locked && <p className="touch-more"><button type="button" className="link-btn muted" disabled={!!act.busy} onClick={suspend}>{m.status === 'active' ? 'Suspend this member' : 'Restore access'}</button></p>}
    </section>
  );
}

export function TeamPage() {
  const q = useQuery<Team>('/api/team');
  const [local, setLocal] = useState<Team | null>(null);
  const [tab, setTab] = useState<'members' | 'roles' | 'activity'>('members');
  const [sel, setSel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [inviting, setInviting] = useState(false);
  const activity = useQuery<ActivityRow[]>(tab === 'activity' ? '/api/activity' : null);
  const act = useAction();
  const searchId = useId();
  useEffect(() => { setLocal(null); }, [q.data]);
  const team = local ?? q.data;
  const shown = useMemo(() => (team?.members ?? []).filter((m) => m.name.toLowerCase().includes(text.trim().toLowerCase())), [team, text]);
  return (
    <div className="page page-xl">
      <ClientNav />
      <PageHeader title="Team & roles" actions={team?.me.canManage && <button type="button" className="btn btn-primary btn-large" onClick={() => setInviting(true)}><Icon name="plus" size={18} />Invite member</button>}>
        <p className="muted lead-line">Manage who can access your workspace.</p>
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{() => {
        if (!team) return null;
        const current = team.members.find((m) => m.id === sel) ?? null;
        return (
          <>
            {inviting && <Invite team={team} onDone={q.reload} />}
            <Tabs label="Team sections" value={tab} onChange={setTab} tabs={[{ id: 'members', label: 'Members' }, { id: 'roles', label: 'Roles' }, { id: 'activity', label: 'Activity' }]} />
            {tab === 'roles' ? (
              <section className="card" aria-labelledby="roles-title"><h2 id="roles-title">What each role can do by default</h2>
                <div className="table-scroll"><table className="rows roles-table"><thead><tr><th scope="col">Permission</th>{team.titles.map((t) => <th key={t.id} scope="col">{t.label}</th>)}</tr></thead>
                  <tbody>{team.perms.map((p) => <tr key={p.id}><th scope="row">{p.label}</th>{team.titles.map((t) => <td key={t.id}>{t.defaults[p.id] ? <span className="done-check" aria-label="Yes"><Icon name="check" size={16} /></span> : <span className="muted" aria-label="No">–</span>}</td>)}</tr>)}</tbody></table></div>
                <p className="muted small card-foot">Any switch can be changed for one member on the Members tab.</p></section>
            ) : tab === 'activity' ? (
              <section className="card" aria-labelledby="ta-title"><h2 id="ta-title">Workspace activity</h2>
                {!activity.data ? <span className="sk sk-block" /> : <ul className="activity-list">{activity.data.slice(0, 40).map((a) => <li key={a.id}><span className="dot dot-on" /><span><strong>{a.actor_name ?? (a.actor_type === 'system' ? 'Shebly' : 'Someone')} · {a.action.replace(/[._]/g, ' ')}</strong><span className="muted small">{relTime(a.created_at)}</span></span></li>)}</ul>}
                <p className="card-foot"><Link to="/settings#activity">See the full activity log</Link></p></section>
            ) : (
              <div className="split split-drafts">
                <section className="card" aria-labelledby="tm-title">
                  <header className="card-title-row"><h2 id="tm-title">Team members</h2><span className="muted push-left">{team.members.length} {team.members.length === 1 ? 'member' : 'members'}</span></header>
                  <div className="search-field search-block"><label htmlFor={searchId} className="sr-only">Search team members</label><Icon name="search" size={18} /><input id={searchId} type="text" placeholder="Search team members…" value={text} onChange={(e) => setText(e.target.value)} /></div>
                  <table className="rows"><thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col">Access</th></tr></thead>
                    <tbody>{shown.map((m) => (
                      <tr key={m.id} className={current?.id === m.id ? 'is-on is-bar' : ''} onClick={() => setSel(m.id)}>
                        <th scope="row"><button type="button" className="row-main" onClick={() => setSel(m.id)}><Avatar name={m.name} /><strong>{m.name}{m.id === team.me.id ? ' (you)' : ''}</strong></button></th>
                        <td>{m.titleLabel}{m.status === 'suspended' ? ' · suspended' : ''}</td><td>{ACCESS[m.access]}</td>
                      </tr>
                    ))}</tbody></table>
                  {team.invites.length > 0 && <><h3 className="sub-h">Pending invitations</h3>
                    <ul className="doc-list">{team.invites.map((i) => <li key={i.id}><Icon name="inbox" size={24} /><span><strong>{i.email}</strong><span className="muted small">{team.titles.find((t) => t.id === i.title)?.label} · expires {new Date(i.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></span>
                      <button type="button" className="btn btn-quiet btn-small" disabled={!!act.busy} onClick={() => void act.run('ci', async () => { await api(`/api/team/invites/${i.id}`, { method: 'DELETE' }); await q.reload(); })}>Cancel</button></li>)}</ul></>}
                  {!current && <p className="info-line"><Icon name="alert" size={22} />Select a member to review their role and access.</p>}
                </section>
                {current && <MemberPanel m={current} team={team} onSaved={setLocal} />}
              </div>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

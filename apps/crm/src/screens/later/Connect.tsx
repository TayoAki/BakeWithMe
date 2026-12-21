import { useState } from 'react';
import { crm } from '../api/http';
import type { AiDo, AiRule, AiWhen, CustomFieldDef, Role, SavedReply } from '../api/types';
import { toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, compact } from '../lib/format';
import { Btn, Card, Chip, Tag } from '../ui/kit';

const PERMS = [
  ['Read and send messages', 'So your team can reply to DMs from here. We only reply to people who wrote to you first.'],
  ['Read and reply to comments', 'So comments show up here and you can turn them into DMs.'],
  ['See basic profile info', 'Username, name and follower count of people who contact you.'],
];
type Sec = 'accounts' | 'team' | 'ai' | 'replies' | 'fields' | 'rules' | 'activity';
const err = (e: unknown) => toast((e as Error).message, 'err');

export function Connect({ section }: { section?: string } = {}) {
  const { org, me } = useBoot();
  const admin = me.role !== 'agent';
  const secs: [Sec, string][] = admin
    ? [['accounts', 'Instagram accounts'], ['team', 'Team'], ['ai', 'AI'], ['replies', 'Saved replies'], ['fields', 'Contact fields'], ['rules', 'Rules and events'], ['activity', 'Activity log']]
    : [['replies', 'Saved replies'], ['rules', 'Rules and events']];
  const fromRoute = secs.find(([k]) => k === section)?.[0];
  const [sec, setSec] = useState<Sec>(fromRoute ?? (admin ? 'accounts' : 'replies'));
  return (
    <div className="page narrow-page">
      <header className="page-head"><h1>Settings</h1><span className="muted">{org.name} · {org.plan} plan · you are {me.name} ({me.role})</span></header>
      <div className="chips">{secs.map(([k, l]) => <Chip key={k} on={sec === k} onClick={() => setSec(k)}>{l}</Chip>)}</div>
      {!admin && <p className="note">Agents can manage saved replies. Ask an owner or admin for anything else.</p>}
      {sec === 'accounts' && <Accounts />}
      {sec === 'team' && <><Team /><RoundRobin /></>}
      {sec === 'ai' && <AiSettingsCard />}
      {sec === 'replies' && <Replies />}
      {sec === 'fields' && <Fields />}
      {sec === 'rules' && <Rules />}
      {sec === 'activity' && <ActivityLog />}
    </div>
  );
}

function Accounts() {
  const { accounts } = useBoot();
  const now = useNow();
  const [flow, setFlow] = useState<{ step: number; replace?: string } | null>(null);
  const [username, setUsername] = useState('');
  const [importing, setImporting] = useState(0);
  const runImport = () => {
    setFlow(f => f && { ...f, step: 3 }); setImporting(0);
    let p = 0;
    const t = setInterval(() => { p += 20; setImporting(p); if (p >= 100) { clearInterval(t); crm.connectAccount(username, flow?.replace).then(() => setFlow(f => f && { ...f, step: 4 }), err); } }, 300);
  };
  return (
    <>
      <Card title="Instagram accounts" action={<Btn kind="primary" size="sm" onClick={() => { setUsername(''); setFlow({ step: 1 }); }}>Connect another account</Btn>}>
        <ul className="list">
          {accounts.map(a => (
            <li key={a.id} className="row gap-md wrap">
              <span className={`av ${a.status === 'connected' ? 'ring' : ''}`} style={{ width: 44, height: 44, ['--c' as string]: '#0C0C0D', fontSize: 15 }}><span>{a.username.slice(0, 2).toUpperCase()}</span></span>
              <div className="grow"><strong>@{a.username}</strong><p className="muted small">{a.display_name} · {compact(a.followers)} followers{a.connected_at ? ` · connected ${ago(a.connected_at, now)} ago` : ''} through {a.provider}</p></div>
              {a.status === 'connected' ? <span className="badge okay">Connected</span> : <span className="badge closed">Disconnected</span>}
              {a.status === 'connected'
                ? <Btn kind="danger" size="sm" onClick={() => crm.disconnectAccount(a.id).then(() => toast(`@${a.username} disconnected. Its messages stop arriving.`), err)}>Disconnect</Btn>
                : <Btn size="sm" onClick={() => { setUsername(a.username); setFlow({ step: 1, replace: a.id }); }}>Reconnect</Btn>}
            </li>
          ))}
        </ul>
        <p className="small muted">Each account's DMs and comments land in the same inbox. Filter by account at the top of the inbox.</p>
      </Card>
      {flow && (
        <Card title={`Connect Instagram · step ${Math.min(flow.step, 3)} of 3`}>
          <ol className="stepper">{['Account', 'Permissions', 'Import'].map((s, i) => <li key={s} className={flow.step > i + 1 ? 'done' : flow.step === i + 1 ? 'on' : ''}>{s}</li>)}</ol>
          {flow.step === 1 && (
            <div className="stack">
              <p>Your account needs to be an Instagram <strong>Business or Creator</strong> account. Personal accounts can't use messaging tools.</p>
              <label>Instagram username<input value={username} onChange={e => setUsername(e.target.value.replace(/[^a-z0-9._]/gi, '').toLowerCase())} placeholder="yourbrand" /></label>
              <div className="row gap-sm"><Btn kind="primary" disabled={!username} onClick={() => setFlow({ ...flow, step: 2 })}>Continue</Btn><Btn kind="ghost" onClick={() => setFlow(null)}>Cancel</Btn></div>
            </div>
          )}
          {flow.step === 2 && (
            <div className="stack">
              <div className="consent">
                <p className="muted small">Simulated permission screen. The real one is shown by Instagram during sign-in.</p>
                <strong>igcrm wants to:</strong>
                <ul>{PERMS.map(([t, d]) => <li key={t}><strong>{t}</strong><span className="muted small block">{d}</span></li>)}</ul>
              </div>
              <div className="row gap-sm"><Btn kind="primary" onClick={runImport}>Allow</Btn><Btn kind="ghost" onClick={() => setFlow({ ...flow, step: 1 })}>Back</Btn></div>
            </div>
          )}
          {flow.step === 3 && <div className="stack"><p>Importing conversations from the last 30 days…</p><div className="bar"><span style={{ width: `${importing}%` }} /></div></div>}
          {flow.step === 4 && (
            <div className="stack">
              <p><strong>@{username} is connected.</strong> New DMs and comments will show up in the inbox as they arrive.</p>
              <div className="row gap-sm"><Btn kind="primary" onClick={() => { location.hash = '/inbox'; }}>Go to inbox</Btn><Btn kind="ghost" onClick={() => setFlow(null)}>Close</Btn></div>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

const ROLE_HELP: Record<Role, string> = { owner: 'Everything, including billing', admin: 'Everything except billing', agent: 'Their own and unassigned conversations, contacts, pipeline, saved replies' };
function Team() {
  const { users, me } = useBoot();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('agent');
  return (
    <Card title="Team">
      <ul className="list">
        {users.map(u => (
          <li key={u.id} className="row gap-md wrap">
            <span className="av" style={{ width: 36, height: 36, ['--c' as string]: '#6B6B6B', fontSize: 13 }}><span>{u.name[0].toUpperCase()}</span></span>
            <div className="grow"><strong>{u.name}{u.id === me.id ? ' (you)' : ''}</strong><span className="muted small block">{u.email}{u.status === 'invited' ? ' · invite sent' : ''}</span></div>
            {u.role === 'owner' ? <span className="badge muted">Owner</span> : (
              <select aria-label={`Role for ${u.name}`} value={u.role} onChange={e => crm.setRole(u.id, e.target.value as Role).then(() => toast(`${u.name} is now ${e.target.value}`), err)}>
                <option value="admin">Admin</option><option value="agent">Agent</option>
              </select>
            )}
            {u.role !== 'owner' && u.id !== me.id && <Btn size="sm" kind="ghost" onClick={() => crm.removeUser(u.id).then(() => toast(`${u.name} removed. Their conversations are unassigned.`), err)}>Remove</Btn>}
          </li>
        ))}
      </ul>
      <form className="row gap-sm wrap" onSubmit={e => { e.preventDefault(); crm.inviteUser(email.trim(), role).then(() => { toast(`Invite sent to ${email}`); setEmail(''); }, err); }}>
        <input className="grow" aria-label="Invite by email" type="email" placeholder="teammate@yourbrand.example" value={email} onChange={e => setEmail(e.target.value)} />
        <select aria-label="Invite role" value={role} onChange={e => setRole(e.target.value as Role)}><option value="agent">Agent: answers chats</option><option value="admin">Admin: runs the account</option></select>
        <Btn kind="primary" type="submit" disabled={!email}>Invite</Btn>
      </form>
      <dl className="kv small">{(['owner', 'admin', 'agent'] as Role[]).flatMap(r => [<dt key={r}>{r[0].toUpperCase() + r.slice(1)}</dt>, <dd key={r + 'd'}>{ROLE_HELP[r]}</dd>])}</dl>
      <p className="small muted">Invites are simulated here; no email is sent. Try Simulate, then View as Maya, to see the agent view.</p>
    </Card>
  );
}

function RoundRobin() {
  const s = useQuery(() => crm.getAssignSettings());
  const { users } = useBoot();
  const [more, setMore] = useState(false);
  if (!s) return null;
  const up = (patch: Parameters<typeof crm.updateAssignSettings>[0], msg: string) => crm.updateAssignSettings(patch).then(() => toast(msg), err);
  const pool = users.filter(u => u.status === 'active');
  const next = users.find(u => u.id === s.next_user_id);
  const inRota = pool.filter(u => s.user_ids.includes(u.id));
  const names = (xs: { name: string }[]) => xs.length <= 1 ? xs.map(x => x.name).join('') : `${xs.slice(0, -1).map(x => x.name).join(', ')} and ${xs[xs.length - 1].name}`;
  const weighted = inRota.some(u => (s.weights?.[u.id] ?? 1) > 1);
  return (
    <Card title="Share new leads" action={<label className="switch"><input type="checkbox" role="switch" checked={s.enabled} onChange={() => void up({ enabled: !s.enabled }, s.enabled ? 'Round robin off' : 'Round robin on')} aria-label="Round robin on or off" /><span /></label>}>
      {s.enabled ? (
        <p className="rr-summary">New leads go to <strong>{names(inRota) || 'nobody yet'}</strong> in turn{weighted ? ', some with a bigger share' : ''}{s.on === 'accept' ? ', once you accept them' : ', as soon as they write'}. {next ? <>Next up: <strong>{next.name}</strong>.</> : 'Nobody in the rotation is available, so new leads stay unassigned.'}</p>
      ) : (
        <div className="rr-summary">
          <p>Off. New leads wait in the inbox until someone picks them up.</p>
          <Btn kind="primary" onClick={() => void up({ enabled: true, user_ids: pool.map(u => u.id) }, `New leads are now split between ${pool.length} people`)}>Split new leads evenly between everyone</Btn>
        </div>
      )}
      <p className="small muted">Round robin hands each new lead to the next person in turn, so nobody gets buried and nothing sits unowned. Tick who takes part.</p>
      <ul className="list">
        {pool.map(u => (
          <li key={u.id} className="row gap-sm">
            <label className="check grow"><input type="checkbox" checked={s.user_ids.includes(u.id)} onChange={() => void up({ user_ids: s.user_ids.includes(u.id) ? s.user_ids.filter(x => x !== u.id) : [...s.user_ids, u.id] }, 'Saved')} /> {u.name} <span className="muted small">({u.role})</span></label>
            {more && s.user_ids.includes(u.id) && <select aria-label={`Share for ${u.name}`} value={s.weights?.[u.id] ?? 1} onChange={e => void up({ weights: { ...s.weights, [u.id]: Number(e.target.value) } }, `${u.name} gets ${e.target.value === '1' ? 'a normal share' : `${e.target.value}x leads`}`)}>
              <option value={1}>Normal share</option><option value={2}>Double share</option><option value={3}>Triple share</option></select>}
            {u.away ? <span className="badge warn">Away</span> : <span className="badge okay">Available</span>}
            <Btn size="sm" kind="ghost" onClick={() => void crm.setAway(u.id, !u.away).then(() => toast(`${u.name} is ${u.away ? 'available' : 'away'}`), err)}>{u.away ? 'Mark available' : 'Mark away'}</Btn>
          </li>
        ))}
      </ul>
      <button className="link small" aria-expanded={more} onClick={() => setMore(m => !m)}>{more ? 'Fewer options' : 'More options: when to assign, bigger shares, away'}</button>
      {more && (
        <div className="stack rr-more">
          <label className="fld">Assign when<select value={s.on} onChange={e => void up({ on: e.target.value as 'accept' }, 'Saved')}><option value="accept">A lead is accepted from New leads</option><option value="arrive">A new conversation arrives</option></select></label>
          <p className="small muted">{s.on === 'accept' ? 'You look at each new lead first. Only the ones you accept get an owner. Good when you get spam or tyre-kickers.' : 'Every new conversation gets an owner right away. Good when speed matters more than screening.'}</p>
          <p className="small muted">A double share gets two leads for every one the others get. Use it for a senior closer or someone with an empty week.</p>
          <label className="check"><input type="checkbox" checked={s.skip_away} onChange={() => void up({ skip_away: !s.skip_away }, 'Saved')} /> Skip people marked away</label>
        </div>
      )}
    </Card>
  );
}

function AiSettingsCard() {
  const ai = useQuery(() => crm.getAiSettings());
  const [q, setQ] = useState(''); const [a, setA] = useState(''); const [kw, setKw] = useState('');
  if (!ai) return null;
  const up = (patch: Parameters<typeof crm.updateAiSettings>[0], msg: string) => crm.updateAiSettings(patch).then(() => toast(msg), err);
  return (
    <>
      <Card title="AI agent" action={<label className="switch"><input type="checkbox" role="switch" checked={ai.agent_enabled} onChange={() => void up({ agent_enabled: !ai.agent_enabled }, ai.agent_enabled ? 'AI agent off' : 'AI agent on')} aria-label="AI agent on or off" /><span /></label>}>
        <p className="small">Answers common questions from the answers below, only inside the 24 hour window. When it isn't sure, or hears a handoff word, it tells the person a teammate will help, pauses itself in that conversation and creates a follow-up. It never replies after a teammate has.</p>
        <p className="small muted">In this prototype the agent matches keywords. The real one will call Claude with these answers and the conversation.</p>
        <div className="row gap-sm wrap"><span className="small">Hand off when they say:</span>
          {ai.handoff_keywords.map(k => <Tag key={k} onRemove={() => void up({ handoff_keywords: ai.handoff_keywords.filter(x => x !== k) }, 'Removed')}>{k}</Tag>)}
          <input aria-label="Add handoff word" className="tag-in" placeholder="Add word" value={kw} onChange={e => setKw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && kw.trim()) { void up({ handoff_keywords: [...ai.handoff_keywords, kw.trim().toLowerCase()] }, 'Handoff word added'); setKw(''); } }} />
        </div>
      </Card>
      <AiRules rules={ai.rules ?? []} save={(rules, msg) => void up({ rules }, msg)} />
      <Card title={`What the AI knows (${ai.knowledge.length} answers)`}>
        <ul className="list">
          {ai.knowledge.map((k, i) => (
            <li key={i} className="row gap-sm"><div className="grow"><span className="small muted">When they ask about: {k.q}</span><p>{k.a}</p></div>
              <Btn size="sm" kind="ghost" onClick={() => void up({ knowledge: ai.knowledge.filter((_, j) => j !== i) }, 'Answer removed')}>Remove</Btn></li>
          ))}
        </ul>
        <form className="stack" onSubmit={e => { e.preventDefault(); if (!q.trim() || !a.trim()) return; void up({ knowledge: [...ai.knowledge, { q: q.trim().toLowerCase(), a: a.trim() }] }, 'Answer added'); setQ(''); setA(''); }}>
          <input aria-label="Topic words" placeholder="Topic words, e.g. parking park car" value={q} onChange={e => setQ(e.target.value)} />
          <textarea aria-label="Answer" rows={2} placeholder="The answer the AI should give" value={a} onChange={e => setA(e.target.value)} />
          <Btn kind="primary" size="sm" type="submit" disabled={!q.trim() || !a.trim()}>Add answer</Btn>
        </form>
      </Card>
      <Card title="Reply suggestions" action={<label className="switch"><input type="checkbox" role="switch" checked={ai.suggestions_enabled} onChange={() => void up({ suggestions_enabled: !ai.suggestions_enabled }, 'Saved')} aria-label="Reply suggestions on or off" /><span /></label>}>
        <p className="small">Shows a Suggest replies button in every conversation. Your teammate picks one and edits it before sending.</p>
      </Card>
    </>
  );
}

function Replies() {
  const list = useQuery(() => crm.listSavedReplies());
  const [edit, setEdit] = useState<Partial<SavedReply> | null>(null);
  return (
    <Card title="Saved replies" action={<Btn size="sm" kind="primary" onClick={() => setEdit({ shortcut: '', title: '', body: '' })}>New saved reply</Btn>}>
      <p className="small muted">Type / in any conversation to use one.</p>
      {edit && (
        <form className="stack" onSubmit={e => { e.preventDefault(); crm.saveReply({ id: edit.id, shortcut: edit.shortcut ?? '', title: edit.title ?? '', body: edit.body ?? '' }).then(() => { toast('Saved reply saved'); setEdit(null); }, err); }}>
          <div className="row gap-sm"><input aria-label="Shortcut" placeholder="shortcut" value={edit.shortcut} onChange={e => setEdit({ ...edit, shortcut: e.target.value })} /><input className="grow" aria-label="Title" placeholder="Title" value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} /></div>
          <textarea aria-label="Reply text" rows={3} placeholder="Text" value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} />
          <div className="row gap-sm"><Btn kind="primary" size="sm" type="submit">Save</Btn><Btn kind="ghost" size="sm" type="button" onClick={() => setEdit(null)}>Cancel</Btn></div>
        </form>
      )}
      <ul className="list">
        {list?.map(r => (
          <li key={r.id} className="row gap-sm">
            <div className="grow"><strong>/{r.shortcut}</strong> <span className="muted">{r.title}</span><p className="small">{r.body}</p></div>
            <Btn size="sm" kind="ghost" onClick={() => setEdit(r)}>Edit</Btn>
            <Btn size="sm" kind="ghost" onClick={() => crm.deleteReply(r.id).then(() => toast('Deleted'), err)}>Delete</Btn>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Fields() {
  const { fields } = useBoot();
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CustomFieldDef['type']>('text');
  const [opts, setOpts] = useState('');
  return (
    <Card title="Contact fields">
      <p className="small muted">These show on every contact, can be filled by automation questions, and are included in CSV import and export.</p>
      <ul className="list">
        {fields.map(f => (
          <li key={f.id} className="row gap-sm"><span className="grow"><strong>{f.label}</strong> <span className="muted small">{f.type}{f.options.length ? `: ${f.options.join(', ')}` : ''} · key {f.key}</span></span>
            <Btn size="sm" kind="ghost" onClick={() => crm.deleteField(f.id).then(() => toast(`${f.label} removed. Saved values are kept.`), err)}>Remove</Btn></li>
        ))}
      </ul>
      <form className="row gap-sm wrap" onSubmit={e => { e.preventDefault(); crm.createField({ label: label.trim(), type, options: type === 'select' ? opts.split(',').map(s => s.trim()).filter(Boolean) : [] }).then(() => { toast(`${label} added`); setLabel(''); setOpts(''); }, err); }}>
        <input aria-label="Field name" placeholder="Field name, e.g. Allergies" value={label} onChange={e => setLabel(e.target.value)} />
        <select aria-label="Field type" value={type} onChange={e => setType(e.target.value as CustomFieldDef['type'])}>
          <option value="text">Text</option><option value="email">Email</option><option value="phone">Phone</option><option value="number">Number</option><option value="date">Date</option><option value="select">Pick from list</option>
        </select>
        {type === 'select' && <input aria-label="Options" placeholder="Options, comma separated" value={opts} onChange={e => setOpts(e.target.value)} />}
        <Btn kind="primary" type="submit" disabled={!label.trim()}>Add field</Btn>
      </form>
    </Card>
  );
}

function Rules() {
  const events = useQuery(() => crm.listEvents());
  const now = useNow();
  return (
    <>
      <Card title="Instagram rules we follow for you">
        <ul className="rules">
          <li><strong>No cold DMs.</strong> A conversation opens only when someone messages you, mentions you in a story, messages you from an ad, or when you privately reply once to their comment within 7 days.</li>
          <li><strong>24-hour window.</strong> You, the AI agent and automations can reply freely for 24 hours after their last message.</li>
          <li><strong>Human agent tag.</strong> From 24 hours to 7 days, only a person on your team can reply, with the human agent tag. Automations and the AI agent stay quiet.</li>
          <li><strong>Story media expires.</strong> Story mentions disappear after 24 hours, so the backend saves a copy when the mention arrives.</li>
        </ul>
      </Card>
      <Card title="Event log (simulated webhooks)">
        {events && events.length ? <ul className="list mono small">{events.slice(0, 15).map((e, i) => <li key={i}>{e.type} · {'thread_id' in e ? e.thread_id : 'comment_id' in e ? e.comment_id : 'deal_id' in e ? e.deal_id : e.contact_id} · {ago(e.at, now)} ago</li>)}</ul>
          : <p className="muted small">Nothing yet. Use Simulate (bottom right) to send a DM, comment, story mention or ad click.</p>}
      </Card>
    </>
  );
}

export const AI_WHEN: Record<AiWhen, string> = {
  gives_email: 'They share an email address', gives_phone: 'They share a phone number', mentions_wedding: 'They mention a wedding',
  asks_price: 'They ask about price', wants_booking: 'They want to book', is_upset: 'They sound upset',
};
export const AI_DO: Record<AiDo, string> = { set_field: 'Fill in a field', tag: 'Add a tag', move_stage: 'Move the deal to', book: 'Send the booking link', handoff: 'Hand off to a person' };

function ValueIn({ d, v, on, label }: { d: AiDo; v: string; on: (v: string) => void; label: string }) {
  const { stages, fields } = useBoot();
  const [t, setT] = useState(v);
  if (d === 'set_field') return <select aria-label={label} value={v} onChange={e => on(e.target.value)}>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>;
  if (d === 'move_stage') return <select aria-label={label} value={v} onChange={e => on(e.target.value)}>{stages.map(st => <option key={st.id} value={st.id}>{st.name}</option>)}</select>;
  if (d === 'tag') return <input aria-label={label} className="tag-in" value={t} placeholder="tag" onChange={e => setT(e.target.value.toLowerCase().replace(/\s+/g, '-'))} onBlur={() => { if (t !== v) on(t); }} />;
  return null;
}

function AiRules({ rules, save }: { rules: AiRule[]; save: (r: AiRule[], msg: string) => void }) {
  const { stages, fields } = useBoot();
  const [when, setWhen] = useState<AiWhen>('gives_phone');
  const [act, setAct] = useState<AiDo>('set_field');
  const [val, setVal] = useState('phone');
  const set = (id: string, patch: Partial<AiRule>, msg: string) => save(rules.map(r => r.id === id ? { ...r, ...patch } : r), msg);
  const defVal = (d: AiDo) => d === 'set_field' ? (fields[0]?.key ?? '') : d === 'move_stage' ? stages[1]?.id ?? '' : d === 'tag' ? 'hot' : '';
  return (
    <Card title={`What the AI does in the CRM (${rules.filter(r => r.enabled).length} on)`}>
      <p className="small">While it chats, the agent also updates the lead. Each rule is When they say something, Do something. Everything it changes shows up in the conversation and in the Activity log, marked AI.</p>
      <ul className="list ai-rules">
        {rules.map(r => (
          <li key={r.id} className="row gap-sm wrap">
            <label className="switch"><input type="checkbox" role="switch" checked={r.enabled} aria-label={`Rule on: ${AI_WHEN[r.when]}`} onChange={() => set(r.id, { enabled: !r.enabled }, r.enabled ? 'Rule off' : 'Rule on')} /><span /></label>
            <span className="rule-when">When <strong>{AI_WHEN[r.when].toLowerCase()}</strong></span>
            <span className="rule-arrow" aria-hidden>then</span>
            <select aria-label={`Action for: ${AI_WHEN[r.when]}`} value={r.do} onChange={e => { const d = e.target.value as AiDo; set(r.id, { do: d, value: defVal(d) }, 'Rule saved'); }}>
              {(Object.keys(AI_DO) as AiDo[]).map(k => <option key={k} value={k}>{AI_DO[k]}</option>)}
            </select>
            <ValueIn key={r.id + r.do} d={r.do} v={r.value} label={`Value for: ${AI_WHEN[r.when]}`} on={v => set(r.id, { value: v }, 'Rule saved')} />
            <span className="grow" />
            <Btn size="sm" kind="ghost" onClick={() => save(rules.filter(x => x.id !== r.id), 'Rule removed')}>Remove</Btn>
          </li>
        ))}
      </ul>
      {(() => {
        type Sugg = { when: AiWhen; do: AiDo; value: string; label: string };
        const all: Sugg[] = [
          { when: 'gives_email', do: 'set_field', value: 'email', label: 'Shares an email → fill in Email' },
          { when: 'gives_phone', do: 'set_field', value: 'phone', label: 'Shares a phone number → fill in Phone' },
          { when: 'wants_booking', do: 'book', value: '', label: 'Wants to book → send the booking link' },
          { when: 'is_upset', do: 'handoff', value: '', label: 'Sounds upset → hand off to a person' },
        ];
        const sugg = all.filter(x => (x.do !== 'set_field' || fields.some(f => f.key === x.value)) && !rules.some(r => r.when === x.when && r.do === x.do));
        return sugg.length > 0 && (
          <div className="row gap-sm wrap ai-sugg">
            <span className="small muted">Popular rules, one tap to add:</span>
            {sugg.map(x => <Btn key={x.when + x.do} size="sm" onClick={() => save([...rules, { id: 'air_' + Date.now().toString(36), when: x.when, do: x.do, value: x.value, enabled: true }], 'Rule added')}>+ {x.label}</Btn>)}
          </div>
        );
      })()}
      <div className="row gap-sm wrap">
        <span className="small">Or build your own: when</span>
        <select aria-label="New rule when" value={when} onChange={e => setWhen(e.target.value as AiWhen)}>{(Object.keys(AI_WHEN) as AiWhen[]).map(k => <option key={k} value={k}>{AI_WHEN[k].toLowerCase()}</option>)}</select>
        <select aria-label="New rule do" value={act} onChange={e => { const d = e.target.value as AiDo; setAct(d); setVal(defVal(d)); }}>{(Object.keys(AI_DO) as AiDo[]).map(k => <option key={k} value={k}>{AI_DO[k]}</option>)}</select>
        <ValueIn d={act} v={val} label="New rule value" on={setVal} />
        <Btn size="sm" kind="primary" onClick={() => save([...rules, { id: 'air_' + Date.now().toString(36), when, do: act, value: val, enabled: true }], 'Rule added')}>Add rule</Btn>
      </div>
    </Card>
  );
}

const KIND_LABEL = { user: '', automation: 'Automation', ai: 'AI', system: 'System' } as const;
function ActivityLog() {
  const { users } = useBoot();
  const [who, setWho] = useState('');
  const now = useNow();
  const rows = useQuery(() => crm.listActivity(who === 'auto' || who === 'ai' ? {} : who ? { userId: who } : {}), [who]);
  const list = (rows ?? []).filter(a => who === 'auto' ? a.actor_kind === 'automation' : who === 'ai' ? a.actor_kind === 'ai' : true);
  return (
    <Card title="Activity log" action={
      <select aria-label="Filter activity" value={who} onChange={e => setWho(e.target.value)}>
        <option value="">Everyone</option>
        {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        <option value="auto">Automations</option><option value="ai">AI agent</option>
      </select>}>
      <p className="small muted">Who changed what, newest first. Owners and admins see it.</p>
      {list.length === 0 && <p className="muted small">Nothing yet.</p>}
      <ul className="list activity">
        {list.map(a => {
          const u = users.find(x => x.id === a.actor_id);
          return (
            <li key={a.id} className="row gap-sm">
              <span className={`act-dot k-${a.actor_kind}`} aria-hidden />
              <span className="grow"><strong>{a.actor_kind === 'user' ? (u?.name ?? 'Someone') : KIND_LABEL[a.actor_kind]}</strong> {a.text}
                {a.contact_id && <> · <a href={`#/contacts/${a.contact_id}`}>open contact</a></>}</span>
              <span className="muted small">{ago(a.at, now)} ago</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

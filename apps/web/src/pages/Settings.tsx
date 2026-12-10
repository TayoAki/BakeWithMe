import { useState, type FormEvent } from 'react';
import { StyleCard } from './StyleCard';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type ActivityRow, type Connection, type PrivacyRequest, type Usage, type WorkspaceSettings } from '../api';
import { useAction, useAnnounce, useQuery, useSession } from '../hooks';
import { Chip, ErrorNote, Field, Loading, PageHeader, PageState, ZoneSelect, fmtInstant, hourLabel, usd, zoneLabel } from '../ui';
import { DEFAULT_COLOR } from './Welcome';
import { isStore, w } from '../product';
import { StoreCard } from './Store';
import { BrandSetup } from './BrandSetup';
import { AssistantsCard } from './AssistantsCard';
import { CaptureCard } from './CaptureCard';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const KIND_LABEL: Record<string, string> = { render: 'Image renders', source_fetch: w('Listing page imports'), model_fast: 'Writing (fast model)', model_smart: 'Writing (larger model)' };
const kindLabel = (k: string) => KIND_LABEL[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function WorkspaceCard({ s, reload }: { s: WorkspaceSettings; reload: () => Promise<void> }) {
  const session = useSession();
  const announce = useAnnounce();
  const w = s.workspace;
  const [name, setName] = useState(w.name);
  const [timezone, setTimezone] = useState(w.timezone);
  const [displayName, setDisplayName] = useState(w.brand?.displayName ?? '');
  const [color, setColor] = useState(w.brand?.color ?? DEFAULT_COLOR);
  const [tagline, setTagline] = useState(w.brand?.tagline ?? '');
  const CONTACT = ([['phone', 'Phone', 30], ['email', 'Email on your marketing', 120], ['website', 'Website', 120], ['brokerage', 'Brokerage', 80], ['license', 'License number', 40]] as const).filter(([k]) => !isStore() || (k !== 'brokerage' && k !== 'license'));
  const [contact, setContact] = useState<Record<string, string>>(Object.fromEntries(CONTACT.map(([k]) => [k, (w.brand as Record<string, string | undefined>)?.[k] ?? ''])));
  const [kept, setKept] = useState(0);
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('save', async () => {
      const brand: Record<string, string> = { color };
      if (displayName.trim()) brand.displayName = displayName.trim();
      if (tagline.trim()) brand.tagline = tagline.trim();
      for (const [k] of CONTACT) if (contact[k].trim()) brand[k] = contact[k].trim();
      const r = await api<{ scheduledPostsKeepApprovedTime: number }>('/api/workspace', { method: 'PATCH', body: { name: name.trim(), timezone, brand } });
      setKept(r.scheduledPostsKeepApprovedTime ?? 0);
      announce('Workspace saved.');
      await Promise.all([reload(), session.reload()]);
    });
  };
  return (
    <section className="card" aria-labelledby="ws-title">
      <h2 id="ws-title">Workspace and brand</h2>
      <form onSubmit={submit} className="stack">
        <div className="grid-2">
          <Field label="Workspace name">{(id) => <input id={id} type="text" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Time zone" hint={timezone !== w.timezone ? 'Posts that are already scheduled keep the exact moment you approved.' : undefined}>{(id) => <ZoneSelect id={id} value={timezone} onChange={setTimezone} />}</Field>
          <Field label="Name shown on your posts">{(id) => <input id={id} type="text" maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}</Field>
          <Field label="Tagline">{(id) => <input id={id} type="text" maxLength={120} value={tagline} onChange={(e) => setTagline(e.target.value)} />}</Field>
          <Field label="Brand color" hint="Used on the rendered post images.">{(id, hint) => <div className="color-row"><input id={id} type="color" aria-describedby={hint} value={color} onChange={(e) => setColor(e.target.value)} /><span className="mono">{color}</span></div>}</Field>
        </div>
        <h3 className="set-sub">Contact details for print pieces</h3>
        <p className="muted small">Shown on postcards, flyers, business cards and guides you make from templates. Leave any of them empty to leave it off.</p>
        <div className="grid-2">
          {CONTACT.map(([k, label, max]) => <Field key={k} label={label}>{(id) => <input id={id} type="text" maxLength={max} value={contact[k]} onChange={(e) => setContact({ ...contact, [k]: e.target.value })} />}</Field>)}
        </div>
        {kept > 0 && <p className="note note-amber">{kept} scheduled {kept === 1 ? 'post keeps' : 'posts keep'} the exact moment you approved. Open the run to reschedule if you want the new time zone to apply.</p>}
        <ErrorNote error={act.error} />
        <div className="row"><button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Save workspace'}</button></div>
      </form>
    </section>
  );
}

const yesNo = (ok: boolean) => <Chip tone={ok ? 'green' : 'red'} label={ok ? 'Yes' : 'No'} />;

function ConnectionCard() {
  const { me, workspace } = useSession();
  const announce = useAnnounce();
  const q = useQuery<Connection[]>('/api/connections');
  const [params, setParams] = useSearchParams();
  const [handle, setHandle] = useState('');
  const [confirmDrop, setConfirmDrop] = useState<string | null>(null);
  const act = useAction();
  const sandbox = me.providerMode === 'sandbox';
  const connectError = params.get('connect_error');
  const connected = params.get('connected');
  const clearParams = () => setParams({}, { replace: true });

  const connectSandbox = (e: FormEvent) => {
    e.preventDefault();
    void act.run('connect', async () => {
      const c = await api<Connection>('/api/connections/sandbox', { body: { handle: handle.trim().replace(/^@/, '') } });
      setHandle(''); announce(`Connected simulated account @${c.handle}.`); await q.reload();
    });
  };
  const connectLive = () => void act.run('live', async () => { const r = await api<{ url: string }>('/api/connections/instagram/start'); window.location.assign(r.url); });
  // Reconnects through Instagram asking for messages and comments as well as publishing.
  const connectInbox = () => void act.run('inbox', async () => { const r = await api<{ url: string }>('/api/connections/instagram/start?inbox=1'); window.location.assign(r.url); });
  const verify = (c: Connection) => void act.run(`verify-${c.id}`, async () => { const v = await api<Connection>(`/api/connections/${c.id}/verify`, { method: 'POST' }); announce(v.canPublish ? `@${v.handle} can publish.` : `@${v.handle} cannot publish. Reconnect it.`); await q.reload(); });
  const drop = (c: Connection) => void act.run(`drop-${c.id}`, async () => { await api(`/api/connections/${c.id}`, { method: 'DELETE' }); setConfirmDrop(null); announce(`Disconnected @${c.handle}.`); await q.reload(); });

  return (
    <section className="card" aria-labelledby="ig-title">
      <h2 id="ig-title">Instagram connection</h2>
      {connected && <p className="note note-green" role="status"><span>Instagram is connected.</span><button type="button" className="btn btn-small" onClick={clearParams}>Dismiss</button></p>}
      {connectError && <p className="note note-red" role="alert"><span>{connectError}</span><button type="button" className="btn btn-small" onClick={clearParams}>Dismiss</button></p>}
      {q.data === undefined && !q.error && <Loading />}
      <ErrorNote error={q.error} />
      {q.data?.length === 0 && <p className="muted">No account is connected. Posts cannot be scheduled until an account that can publish is connected.</p>}
      <ul className="conn-list">
        {q.data?.map((c) => (
          <li key={c.id} className="conn">
            <div className="conn-main">
              <p className="conn-handle">@{c.handle} {c.provider === 'sandbox' && <Chip tone="neutral" label="Simulated account" />} {c.state !== 'active' && <Chip tone="red" label="Needs reconnect" />}</p>
              <dl className="conn-caps">
                <div><dt>Can read</dt><dd>{yesNo(c.canRead)}</dd></div>
                <div><dt>Can publish</dt><dd>{yesNo(c.canPublish)}</dd></div>
                <div><dt>Inbox</dt><dd>{yesNo(!!c.canInbox)}</dd></div>
                <div><dt>Insights</dt><dd>{yesNo(!!c.canInsights)}</dd></div>
              </dl>
              <p className="muted small">{c.lastVerifiedAt ? `Last checked ${fmtInstant(c.lastVerifiedAt, workspace.timezone)}` : 'Not checked yet'}{c.expiresAt ? ` · Access expires ${fmtInstant(c.expiresAt, workspace.timezone)}` : ''}</p>
            </div>
            <div className="row wrap">
              <button type="button" className="btn btn-small" disabled={!!act.busy} onClick={() => verify(c)}>{act.busy === `verify-${c.id}` ? 'Checking…' : 'Verify'}</button>
              {c.provider === 'composio' && !c.canInbox && <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={connectInbox}>{act.busy === 'inbox' ? 'Opening Instagram…' : 'Turn on inbox access'}</button>}
              {confirmDrop === c.id
                ? <><button type="button" className="btn btn-small btn-danger" disabled={!!act.busy} onClick={() => drop(c)}>Yes, disconnect</button><button type="button" className="btn btn-small" onClick={() => setConfirmDrop(null)}>Keep</button></>
                : <button type="button" className="btn btn-small" onClick={() => setConfirmDrop(c.id)}>Disconnect</button>}
            </div>
            {confirmDrop === c.id && <p className="hint conn-warn">Scheduled posts for this account will stop and ask you to reconnect. Published posts stay up.</p>}
          </li>
        ))}
      </ul>
      <ErrorNote error={act.error} />
      {sandbox ? (
        <form onSubmit={connectSandbox} className="connect-form">
          <Field label="Connect a simulated account" hint="This server runs in sandbox mode. Nothing is sent to Instagram; posts publish to a simulated account so you can try the full flow.">
            {(id, hint) => <input id={id} type="text" required maxLength={30} pattern="@?[a-zA-Z0-9._]+" title="Letters, numbers, dots and underscores only" placeholder="your_handle" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby={hint} value={handle} onChange={(e) => setHandle(e.target.value)} />}
          </Field>
          <button type="submit" className="btn" disabled={!!act.busy || !handle.trim()}>{act.busy === 'connect' ? 'Connecting…' : 'Connect simulated account'}</button>
        </form>
      ) : (
        <div className="row"><button type="button" className="btn" disabled={!!act.busy} onClick={connectLive}>{act.busy === 'live' ? 'Opening Instagram…' : q.data?.length ? 'Connect another account' : 'Connect Instagram'}</button></div>
      )}
    </section>
  );
}

function WorkflowCard({ s, reload }: { s: WorkspaceSettings; reload: () => Promise<void> }) {
  const announce = useAnnounce();
  const act = useAction();
  const paused = !!s.policy?.paused;
  const toggle = () => void act.run('pause', async () => {
    await api('/api/workspace/policy', { method: 'PATCH', body: { paused: !paused } });
    announce(paused ? 'Publishing resumed.' : 'All publishing paused.');
    await reload();
  });
  return (
    <section className="card" aria-labelledby="wf-title">
      <h2 id="wf-title">Publishing workflow</h2>
      {s.workspace.kill_switch && <p className="note note-red">{w('Publishing is stopped for this workspace by the RealtorOS team. Scheduled posts are on hold.')}</p>}
      {s.policy && s.policy.mode !== 'approve' && <p className="note note-amber">{w('Publishing is turned off for listing launches (mode: ')}{s.policy.mode}). Posts cannot be approved until it is turned back on.</p>}
      <div className="switch-row">
        <div>
          <p className="switch-label" id="pause-label">Pause all publishing</p>
          <p className="muted" id="pause-hint">{paused ? 'Paused. Scheduled posts are held and nothing publishes until you turn this off. Posts held too long ask for a new time.' : 'Holds every scheduled post in this workspace. Published posts stay up.'}</p>
        </div>
        <button type="button" role="switch" aria-checked={paused} aria-labelledby="pause-label" aria-describedby="pause-hint" className="switch" disabled={!!act.busy} onClick={toggle}><span className="switch-knob" /><span className="switch-text">{paused ? 'On' : 'Off'}</span></button>
      </div>
      <ErrorNote error={act.error} />
    </section>
  );
}

/** Auto mode: the owner's standing approval, so drafted posts and replies go out without waiting for a person. */
function AutoModeCard({ s, reload }: { s: WorkspaceSettings; reload: () => Promise<void> }) {
  const announce = useAnnounce();
  const act = useAction();
  const posts = !!s.policy?.auto, replies = s.workspace.auto_reply ?? 'off', owner = s.member.role === 'owner', byDm = !!(s.workspace as { auto_reply_dm?: boolean }).auto_reply_dm, hideSpam = !!(s.workspace as { auto_hide_spam?: boolean }).auto_hide_spam;
  const save = (body: { posts?: boolean; replies?: string; replyByDm?: boolean; hideSpam?: boolean }, said: string, ask?: string) => { if (!ask || window.confirm(ask)) void act.run('auto', async () => { await api('/api/workspace/auto-mode', { method: 'PUT', body }); announce(said); await reload(); }); };
  const LEVELS = [['off', 'Off', 'Every reply waits for you in Reply drafts.'], ['simple', 'Routine answers', w('Thank-yous and answers taken straight from a listing\'s facts are sent. Showing requests and anything else still wait for you.')],
    ['all', 'Everything Shebly drafts', 'Every drafted reply is sent, including answers to showing requests. You read them afterwards.']] as const;
  return (
    <section className="card stack" aria-labelledby="auto-title">
      <h2 id="auto-title">Auto mode</h2>
      <p className="muted">Normally nothing goes out until you approve it. Auto mode is your approval in advance: Shebly acts in your name and tells you afterwards. You can turn it off at any time, and pausing publishing above still stops everything.</p>
      {!owner && <p className="note"><span>Only the workspace owner can change auto mode.</span></p>}
      <div className="switch-row">
        <div>
          <p className="switch-label" id="auto-posts">Schedule posts without my review</p>
          <p className="muted" id="auto-posts-hint">{posts ? w('On. When a launch is drafted, its posts and story are scheduled from the next morning. You get a notice and can change or cancel them before they go out.') : w('When a launch is drafted, its posts and story are scheduled for you, starting the next morning.')} {w('You still confirm each listing\'s facts and photo rights yourself. A launch waits for you if a caption has a warning or more than one Instagram account is connected.')}</p>
        </div>
        <button type="button" role="switch" aria-checked={posts} aria-labelledby="auto-posts" aria-describedby="auto-posts-hint" className="switch" disabled={!!act.busy || !owner}
          onClick={() => save({ posts: !posts }, posts ? 'Posts wait for your review again.' : 'Posts will be scheduled without your review.', posts ? undefined : 'Turn on auto mode for posts? Drafted posts will be scheduled and published to Instagram without you reading them first.')}><span className="switch-knob" /><span className="switch-text">{posts ? 'On' : 'Off'}</span></button>
      </div>
      <fieldset className="field auto-levels" disabled={!!act.busy || !owner}><legend>Send replies without my review</legend>
        {LEVELS.map(([id, label, text]) => (
          <label key={id} className={`auto-level${replies === id ? ' is-on' : ''}`}><input type="radio" name="auto-replies" checked={replies === id}
            onChange={() => save({ replies: id }, id === 'off' ? 'Replies wait for your review again.' : 'Reply setting saved.', id === 'all' ? 'Send every drafted reply without your review? Shebly will answer buyers and commenters in your name, and you will only see the replies afterwards.' : undefined)} />
            <span><strong>{label}</strong><span className="muted small">{text}</span></span></label>))}
        <p className="hint">At most 500 automatic replies go out in a day on any one post, and 500 a day across direct messages. Auto-send templates in Automations work separately from this.</p>
      </fieldset>
      <div className="switch-row">
        <div>
          <p className="switch-label" id="auto-dm">Answer product questions on comments by private message</p>
          <p className="muted" id="auto-dm-hint">When someone asks about a product in a comment (price, sizes, availability), the answer and the product's link are sent to them as a private message, with a short note under the post. Instagram allows one such message per comment. Needs automatic replies switched on above.</p>
        </div>
        <button type="button" role="switch" aria-checked={byDm} aria-labelledby="auto-dm" aria-describedby="auto-dm-hint" className="switch" disabled={!!act.busy || !owner || replies === 'off'}
          onClick={() => save({ replyByDm: !byDm }, byDm ? 'Product questions on comments are answered under the post again.' : 'Product questions on comments will be answered by private message with the link.')}><span className="switch-knob" /><span className="switch-text">{byDm ? 'On' : 'Off'}</span></button>
      </div>
      <div className="switch-row">
        <div>
          <p className="switch-label" id="auto-spam">Hide spam comments on Instagram</p>
          <p className="muted" id="auto-spam-hint">A comment that is clearly spam (follower schemes, link bait) is hidden under your post without asking you. The commenter is not told, and you can show any comment again from the inbox.</p>
        </div>
        <button type="button" role="switch" aria-checked={hideSpam} aria-labelledby="auto-spam" aria-describedby="auto-spam-hint" className="switch" disabled={!!act.busy || !owner}
          onClick={() => save({ hideSpam: !hideSpam }, hideSpam ? 'Spam comments are no longer hidden automatically.' : 'Spam comments will be hidden on Instagram.')}><span className="switch-knob" /><span className="switch-text">{hideSpam ? 'On' : 'Off'}</span></button>
      </div>
      {(posts || replies === 'all') && <p className="note note-amber"><span>You remain responsible for what is posted and sent in your name, including {isStore() ? 'advertising and consumer rules (prices, claims, stock)' : 'fair housing and advertising rules'}. Check the first few results.</span></p>}
      <ErrorNote error={act.error} />
    </section>
  );
}

function NotificationsCard({ s, reload }: { s: WorkspaceSettings; reload: () => Promise<void> }) {
  const announce = useAnnounce();
  const [optIn, setOptIn] = useState(s.member.digest_opt_in);
  const [hour, setHour] = useState(s.member.digest_hour);
  const [qs, setQs] = useState(s.member.quiet_start);
  const [qe, setQe] = useState(s.member.quiet_end);
  const act = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run('save', async () => {
      await api('/api/workspace/notifications', { method: 'PATCH', body: { digestOptIn: optIn, digestHour: hour, quietStart: qs, quietEnd: qe } });
      announce('Notification settings saved.'); await reload();
    });
  };
  const hours = (id: string, v: number, set: (n: number) => void, disabled = false) => <select id={id} value={v} disabled={disabled} onChange={(e) => set(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>;
  return (
    <section className="card" aria-labelledby="nt-title">
      <h2 id="nt-title">Notifications</h2>
      <form onSubmit={submit} className="stack">
        <label className="check"><input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} /><span>Send me a daily email digest of what needs me</span></label>
        <div className="grid-3">
          <Field label="Digest time">{(id) => hours(id, hour, setHour, !optIn)}</Field>
          <Field label="Quiet hours start">{(id) => hours(id, qs, setQs)}</Field>
          <Field label="Quiet hours end">{(id) => hours(id, qe, setQe)}</Field>
        </div>
        <p className="hint">Times are in the workspace time zone. The digest is never sent during quiet hours. Notifications still appear in the bell.</p>
        <ErrorNote error={act.error} />
        <div className="row"><button type="submit" className="btn" disabled={!!act.busy}>{act.busy ? 'Saving…' : 'Save notification settings'}</button></div>
      </form>
    </section>
  );
}

interface PlanData { quizzes: { plan: string; planLabel: string; limit: number; used: number; guides: { limit: number; used: number } }; plans: { id: string; label: string; quizzes: number; guides: number }[] }
function PlanCard() {
  const q = useQuery<PlanData>('/api/pages');
  const { workspace } = useSession();
  const act = useAction();
  const announce = useAnnounce();
  const d = q.data;
  if (!d) return null;
  const pick = (plan: string) => void act.run(plan, async () => { await api('/api/plan', { method: 'PUT', body: { plan } }); announce('Plan changed.'); await q.reload(); });
  return (
    <section className="card stack" aria-labelledby="plan-title">
      <div><h2 id="plan-title">Plan</h2><p className="muted">Your plan sets how many quizzes and guides this workspace can have. You are using {d.quizzes.used} of {d.quizzes.limit} quizzes and {d.quizzes.guides.used} of {d.quizzes.guides.limit} guides. Billing is not set up yet, so changing plan costs nothing for now.</p></div>
      <ul className="plan-list">{d.plans.map((p) => {
        const on = p.id === d.quizzes.plan;
        return <li key={p.id} className={`plan ${on ? 'is-on' : ''}`}><div><strong>{p.label}</strong><p className="muted small">{p.quizzes} {p.quizzes === 1 ? 'quiz' : 'quizzes'} · {p.guides} {p.guides === 1 ? 'guide' : 'guides'}</p></div>{on ? <Chip tone="green" label="Current plan" /> : <button type="button" className="btn btn-small" disabled={!!act.busy || workspace.role !== 'owner'} onClick={() => pick(p.id)}>Switch</button>}</li>;
      })}</ul>
      {workspace.role !== 'owner' && <p className="muted small">Only the workspace owner can change the plan.</p>}
      <ErrorNote error={act.error} />
    </section>
  );
}

function UsageCard() {
  const q = useQuery<Usage>('/api/usage', ['delivery.updated', 'campaign.drafted']);
  return (
    <section className="card" aria-labelledby="us-title">
      <h2 id="us-title">Usage this month</h2>
      <PageState q={q}>{(u) => (
        <>
          <dl className="stats">
            <div><dt>Month</dt><dd>{new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${u.month}-01T00:00:00Z`))}</dd></div>
            <div><dt>Total</dt><dd>{usd(u.totalUsd)}</dd></div>
            <div><dt>Posts published</dt><dd>{u.postsPublished}</dd></div>
          </dl>
          {u.byKind.length === 0 ? <p className="muted">No usage yet this month.</p> : (
            <table className="table">
              <thead><tr><th scope="col">Kind</th><th scope="col" className="num">Units</th><th scope="col" className="num">Cost</th></tr></thead>
              <tbody>{u.byKind.map((k) => <tr key={k.kind}><th scope="row">{kindLabel(k.kind)}</th><td className="num">{k.units.toLocaleString('en-US')}</td><td className="num">{usd(k.cost)}</td></tr>)}</tbody>
            </table>
          )}
        </>
      )}</PageState>
    </section>
  );
}

function PrivacyCard() {
  const { workspace } = useSession();
  const announce = useAnnounce();
  const q = useQuery<PrivacyRequest[]>('/api/privacy/requests');
  const [confirming, setConfirming] = useState<'export' | 'delete' | null>(null);
  const act = useAction();
  const request = (kind: 'export' | 'delete') => void act.run(kind, async () => {
    await api('/api/privacy/requests', { body: { kind } });
    setConfirming(null); announce(kind === 'export' ? 'Export requested.' : 'Deletion requested.'); await q.reload();
  });
  return (
    <section className="card" aria-labelledby="pv-title">
      <h2 id="pv-title">Privacy</h2>
      <p className="muted">{w('Ask for a copy of this workspace\'s data, or for it to be deleted. The RealtorOS team completes these by hand, and the status updates here.')}</p>
      {confirming ? (
        <div className="confirm-box" role="group" aria-label="Confirm privacy request">
          <p>{confirming === 'export'
            ? <><strong>Request an export?</strong> {w('The team prepares a copy of your listings, posts and history.')}</>
            : <><strong>Request deletion of this workspace?</strong> {w('The team removes your listings, photos, drafts and history. Posts already on Instagram are not removed. This cannot be undone once it is completed.')}</>}</p>
          <div className="row wrap">
            <button type="button" className={`btn ${confirming === 'delete' ? 'btn-danger' : 'btn-primary'}`} disabled={!!act.busy} onClick={() => request(confirming)}>{act.busy ? 'Sending…' : confirming === 'export' ? 'Yes, request export' : 'Yes, request deletion'}</button>
            <button type="button" className="btn" onClick={() => { setConfirming(null); act.setError(null); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => setConfirming('export')}>Request export</button>
          <button type="button" className="btn btn-danger-quiet" onClick={() => setConfirming('delete')}>Request deletion</button>
        </div>
      )}
      <ErrorNote error={act.error} />
      {q.data && q.data.length > 0 && (
        <table className="table">
          <thead><tr><th scope="col">Request</th><th scope="col">Requested</th><th scope="col">Status</th></tr></thead>
          <tbody>{q.data.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.kind === 'export' ? 'Export' : 'Deletion'}</th>
              <td>{fmtInstant(r.created_at, workspace.timezone)}</td>
              <td><Chip tone={r.status === 'completed' ? 'green' : 'amber'} label={r.status === 'completed' ? `Completed${r.completed_at ? ` ${fmtInstant(r.completed_at, workspace.timezone)}` : ''}` : r.status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}

const ACTIONS: Record<string, string> = {
  'campaign.approved': 'approved the posts and scheduled them',
  'connection.connected': 'connected an Instagram account',
  'connection.revoked': 'disconnected an Instagram account',
  'delivery.cancelled': 'cancelled a scheduled post',
  'delivery.confirmed': 'published a post to Instagram',
  'delivery.marked_published': 'marked a post as published',
  'delivery.reconcile_requested': 'asked for a check on whether a post was published',
  'delivery.retried': 'retried publishing a post',
  'kill_switch.on': 'stopped all publishing for this workspace',
  'kill_switch.off': 'allowed publishing again for this workspace',
  'listing.created': w('added a listing'),
  'listing.imported': w('imported a listing from a link'),
  'listing.facts_changed': w('changed the facts of a listing'),
  'listing.verified': w('confirmed a listing and its photo rights'),
  'migration.imported': 'imported existing data into the workspace',
  'migration.cutover': 'switched the workspace over to the imported data',
  'migration.rolled_back': 'rolled back a data import',
  'photo.removed': w('removed a listing photo'),
  'policy.updated': 'changed the publishing settings',
  'post.edited': 'edited a post',
  'privacy.export_requested': 'requested an export of the workspace data',
  'privacy.delete_requested': 'requested deletion of the workspace',
  'privacy.export_completed': 'completed the data export',
  'privacy.delete_completed': 'completed the deletion request',
  'run.created': w('started an Instagram launch'),
  'run.paused': 'paused a run',
  'run.resumed': 'resumed a run',
  'run.retried': 'retried a failed step in a run',
  'run.cancelled': 'cancelled a run',
  'workspace.created': 'created the workspace',
  'workspace.updated': 'updated the workspace settings',
};
/** "delivery.window_missed" becomes "did: delivery, window missed". */
const actionText = (code: string) => ACTIONS[code] ?? `did: ${code.replace(/\./g, ', ').replace(/_/g, ' ')}`;
const actorName = (a: ActivityRow) => (a.actor_type === 'system' ? 'Shebly' : a.actor_type === 'operator' ? w('RealtorOS team') : a.actor_name ?? 'A workspace member');

function ActivityCard() {
  const { workspace } = useSession();
  const q = useQuery<ActivityRow[]>('/api/activity', ['run.updated', 'delivery.updated', 'listing.updated', 'post.updated']);
  return (
    <section className="card" aria-labelledby="av-title">
      <h2 id="av-title">Activity</h2>
      <p className="muted">The record of what was done in this workspace and who did it. It cannot be edited. Newest first, times in {zoneLabel(workspace.timezone)}.</p>
      <PageState q={q}>{(rows) => rows.length === 0 ? <p className="muted">Nothing has been recorded yet.</p> : (
        <>
          <ol className="timeline activity">
            {rows.map((a) => (
              <li key={a.id} className={a.action === 'kill_switch.on' ? 'tl-red' : a.action === 'delivery.confirmed' ? 'tl-green' : ''}>
                <time dateTime={a.created_at}>{fmtInstant(a.created_at, workspace.timezone)}</time>
                <div><span className="tl-title"><strong>{actorName(a)}</strong> {actionText(a.action)}</span></div>
              </li>
            ))}
          </ol>
          {rows.length >= 100 && <p className="hint">Showing the latest 100 entries.</p>}
        </>
      )}</PageState>
    </section>
  );
}

function AccountCard() {
  const { me, reload } = useSession();
  const navigate = useNavigate();
  const act = useAction();
  const logout = () => void act.run('out', async () => { await api('/api/auth/logout', { method: 'POST' }); navigate('/login'); await reload(); });
  return (
    <section className="card" aria-labelledby="ac-title">
      <h2 id="ac-title">Account</h2>
      <p>{me.user.name} <span className="muted">· {me.user.email}</span></p>
      <ErrorNote error={act.error} />
      <div className="row"><button type="button" className="btn" disabled={!!act.busy} onClick={logout}>Sign out</button></div>
    </section>
  );
}

interface MailboxInfo { available: boolean; fallback: boolean; mailbox: { provider: 'gmail' | 'outlook'; address: string; state: string } | null }
/** The signed-in member's own mailbox. Follow-ups and invitations they approve are sent from it. */
function EmailCard() {
  const q = useQuery<MailboxInfo>('/api/mailbox');
  const [params, setParams] = useSearchParams();
  const act = useAction();
  const announce = useAnnounce();
  const connect = (provider: string) => void act.run(provider, async () => { const r = await api<{ url: string }>(`/api/mailbox/start?provider=${provider}`); window.location.assign(r.url); });
  const drop = () => { if (window.confirm('Disconnect your email? Follow-ups will open in your mail app instead.')) void act.run('drop', async () => { await api('/api/mailbox', { method: 'DELETE' }); announce('Email disconnected.'); await q.reload(); }); };
  const d = q.data, box = d?.mailbox;
  return (
    <section className="card stack" aria-labelledby="email-title">
      <div><h2 id="email-title">Your email</h2><p className="muted">Connect your own mailbox and the follow-ups and invitations you approve are sent from your address. Replies come straight back to you and each message is in your Sent folder. Nothing is sent without your approval, and your inbox is not read.</p></div>
      {params.get('email_connected') && <p className="note note-green" role="status"><span>Your email is connected.</span><button type="button" className="btn btn-small" onClick={() => setParams({})}>Dismiss</button></p>}
      {params.get('email_error') && <p className="note note-red" role="alert"><span>{params.get('email_error')}</span><button type="button" className="btn btn-small" onClick={() => setParams({})}>Dismiss</button></p>}
      {!d ? <span className="sk sk-block" /> : box ? (
        <div className="conn"><div className="conn-main"><p className="conn-handle">{box.address} <Chip tone={box.state === 'active' ? 'green' : 'red'} label={box.state === 'active' ? 'Connected' : 'Needs reconnect'} /></p><p className="muted small">{box.provider === 'gmail' ? 'Gmail' : 'Outlook'} · used only by you</p></div>
          <div className="row wrap">{box.state !== 'active' && <button type="button" className="btn btn-small btn-primary" disabled={!!act.busy} onClick={() => connect(box.provider)}>Reconnect</button>}<button type="button" className="btn btn-small" disabled={!!act.busy} onClick={drop}>Disconnect</button></div></div>
      ) : !d.available ? <p className="note note-amber">Email connections are not set up on this server yet. Approved messages open in your own mail app.</p> : (
        <>
          <p className="muted">{d.fallback ? 'Until you connect one, messages are sent from the workspace address with replies directed to you.' : 'Until you connect one, approved messages open in your own mail app for you to send.'}</p>
          <div className="row wrap"><button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={() => connect('gmail')}>{act.busy === 'gmail' ? 'Opening Google…' : 'Connect Gmail'}</button><button type="button" className="btn" disabled={!!act.busy} onClick={() => connect('outlook')}>{act.busy === 'outlook' ? 'Opening Microsoft…' : 'Connect Outlook'}</button></div>
        </>
      )}
      <ErrorNote error={act.error} />
    </section>
  );
}

const SECTIONS = [
  { id: 'workspace', label: 'Workspace' }, { id: 'brand', label: 'Brand voice' }, { id: 'capture', label: 'Capture' }, { id: 'assistants', label: 'Assistants' }, { id: 'instagram', label: 'Instagram' }, ...(isStore() ? [{ id: 'store', label: 'Store' }] : []), { id: 'email', label: 'Email' }, { id: 'publishing', label: 'Publishing' },
  { id: 'notifications', label: 'Notifications' }, { id: 'usage', label: 'Usage' }, { id: 'privacy', label: 'Privacy' }, { id: 'style', label: 'Content style' }, { id: 'activity', label: 'Activity' }, { id: 'account', label: 'Account' },
];

export function SettingsPage() {
  const q = useQuery<WorkspaceSettings>('/api/workspace');
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const section = SECTIONS.find((x) => x.id === hash.slice(1))?.id ?? (/email_/.test(search) ? 'email' : /connect_error|connected/.test(search) ? 'instagram' : 'workspace');
  return (
    <div className="page">
      <PageHeader title="Settings" />
      <PageState q={q}>{(s) => (
        <div className="stack-l">
          <div className="segmented segmented-scroll" role="group" aria-label="Settings sections">
            {SECTIONS.map((x) => <button key={x.id} type="button" aria-pressed={section === x.id} onClick={() => navigate({ search, hash: x.id }, { replace: true })}>{x.label}</button>)}
          </div>
          {section === 'workspace' && <WorkspaceCard key={`ws-${s.workspace.id}`} s={s} reload={q.reload} />}
          {section === 'assistants' && <AssistantsCard owner={s.member.role === 'owner'} />}
          {section === 'brand' && <BrandSetup />}
          {section === 'capture' && <CaptureCard owner={s.member.role === 'owner'} />}
          {section === 'instagram' && <ConnectionCard />}
          {section === 'store' && <StoreCard owner={s.member.role === 'owner'} />}
          {section === 'publishing' && <><WorkflowCard s={s} reload={q.reload} /><AutoModeCard s={s} reload={q.reload} /></>}
          {section === 'notifications' && <NotificationsCard s={s} reload={q.reload} />}
          {section === 'usage' && <><PlanCard /><UsageCard /></>}
          {section === 'privacy' && <PrivacyCard />}
          {section === 'email' && <EmailCard />}
          {section === 'style' && <StyleCard />}
          {section === 'activity' && <ActivityCard />}
          {section === 'account' && <AccountCard />}
        </div>
      )}</PageState>
    </div>
  );
}

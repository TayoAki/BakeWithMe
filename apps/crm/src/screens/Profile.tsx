import { useState } from 'react';
import { crm } from '../api/http';
import { replyWindow } from '../api/rules';
import { go, toast, useNow, useQuery } from '../lib/hooks';
// Quiz results are part of a screen that is not connected yet, so there are none to show.
const QuizAnswers = (_: { q: unknown; r: unknown }) => null;
import { useBoot } from '../lib/boot';
import { ago, agoText, compact, due, money } from '../lib/format';
import { Avatar, Btn, Card, Empty, StageBadge, Tag, WindowBadge } from '../ui/kit';

type Tab = 'activity' | 'deals' | 'tasks';
export const SOURCE_LABEL: Record<string, string> = { dm: 'Direct message', comment: 'Comment', story_reply: 'Story reply', story_mention: 'Story mention', ad: 'Click-to-message ad', link_in_bio: 'Link in bio', website: 'Website', quiz: 'Quiz' };

export function Profile({ id }: { id: string }) {
  const d = useQuery(() => crm.getContact(id), [id]);
  const attr = useQuery(() => crm.attribution(id), [id]);
  const quizzes = useQuery(() => crm.quizzes.forContact(id), [id]);
  const { stages, users, fields } = useBoot();
  const now = useNow();
  const [tab, setTab] = useState<Tab>('activity');
  const [adding, setAdding] = useState(false);
  if (d === undefined) return <div className="boot">Loading…</div>;
  if (d === null) return <Empty title="Contact not found" />;
  const c = d.contact;
  const w = d.thread ? replyWindow(d.thread, now) : null;
  const canDM = !!d.thread && w?.kind !== 'closed';
  const pipelineValue = d.deals.filter(x => !x.closed_at).reduce((s, x) => s + x.value_cents, 0);
  return (
    <div className="page profile">
      <Btn kind="ghost" size="sm" onClick={() => history.back()}>‹ Back</Btn>
      <header className="ig-head">
        <Avatar c={c} size={150} ring />
        <div className="ig-info">
          <div className="row gap-md wrap">
            <h1>{c.username}</h1>
            <Btn kind="primary" disabled={!canDM} title={canDM ? '' : 'Instagram only allows DMs after they message you or comment'} onClick={() => d.thread && go(`/inbox/${d.thread.id}`)}>Message</Btn>
            <Btn onClick={() => setAdding(a => !a)}>Add deal</Btn>
            <Btn onClick={async () => { await crm.createTask({ title: `Follow up with ${c.display_name}`, due_at: new Date(now + 86400_000).toISOString(), contact_id: c.id, thread_id: d.thread?.id ?? null }); toast('Reminder set for tomorrow'); }}>Remind me</Btn>
          </div>
          <ul className="ig-stats">
            <li><strong>{d.stats.dms}</strong> DMs</li>
            <li><strong>{d.stats.comments}</strong> comments</li>
            <li><strong>{d.stats.storyReplies}</strong> story replies</li>
            <li><strong>{compact(c.followers)}</strong> followers</li>
          </ul>
          <div><strong>{c.display_name}</strong>{c.bio && <p className="bio">{c.bio}</p>}</div>
          <div className="row gap-sm wrap">
            <StageBadge stage={stages.find(s => s.id === c.stage_id)} />
            {w ? <WindowBadge w={w} /> : <span className="badge muted">No DM yet. They need to message you or comment first.</span>}
            {c.tags.map(t => <Tag key={t}>{t}</Tag>)}
          </div>
        </div>
      </header>
      {adding && <NewDeal contactId={c.id} onDone={() => setAdding(false)} />}
      <div className="ig-tabs" role="tablist">
        {(['activity', 'deals', 'tasks'] as Tab[]).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'activity' ? 'Activity' : t === 'deals' ? `Deals (${d.deals.length})` : `Follow-ups (${d.tasks.filter(x => !x.done_at).length})`}</button>)}
      </div>
      <div className="profile-grid">
        <div>
          {tab === 'activity' && (
            <ol className="timeline">
              {d.timeline.map((it, i) => (
                <li key={i} className={`tl-${it.kind}`}>
                  <span className="tl-dot" />
                  <div>
                    {it.kind === 'message' && <><span className="muted small">{it.message.direction === 'in' ? (it.message.kind === 'story_reply' ? 'Story reply' : it.message.kind === 'story_mention' ? 'Story mention' : 'DM from them') : it.message.source === 'native_app' ? 'You, from the Instagram app' : it.message.source === 'automation' ? 'Automation' : it.message.source === 'ai' ? 'AI agent' : 'You'} · {ago(it.at, now)}</span><p>{it.message.body || (it.message.attachments[0]?.type === 'image' ? 'Photo' : it.message.attachments[0]?.type === 'audio' ? 'Voice message' : 'Shared a post')}</p></>}
                    {it.kind === 'comment' && <><span className="muted small">Commented on "{it.post.caption.slice(0, 36)}…" · {ago(it.at, now)}</span><p>{it.comment.text}</p></>}
                    {it.kind === 'deal' && <><span className="muted small">Deal · {ago(it.at, now)}</span><p>{it.text}: {it.deal.title}</p></>}
                    {it.kind === 'task' && <><span className="muted small">Follow-up · {it.task.done_at ? 'done' : due(it.task.due_at, now)}</span><p>{it.task.title}</p></>}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {tab === 'deals' && (d.deals.length ? (
            <ul className="list">{d.deals.map(x => <li key={x.id} className="row gap-sm"><span className="grow"><strong>{x.title}</strong><span className="muted small block">Opened {ago(x.created_at, now)} ago</span></span><StageBadge stage={stages.find(s => s.id === x.stage_id)} /><span className="num">{money(x.value_cents)}</span></li>)}</ul>
          ) : <Empty title="No deals yet">Use Add deal to start one.</Empty>)}
          {tab === 'tasks' && (d.tasks.length ? (
            <ul className="list">{d.tasks.map(t => <li key={t.id} className="row gap-sm"><input type="checkbox" checked={!!t.done_at} onChange={() => void crm.toggleTask(t.id)} aria-label={t.title} /><span className={`grow ${t.done_at ? 'strike' : ''}`}>{t.title}</span><span className="muted small">{t.done_at ? 'Done' : due(t.due_at, now)}</span></li>)}</ul>
          ) : <Empty title="No follow-ups" />)}
        </div>
        <div className="stack">
          <Card title="Open pipeline"><p className="big">{money(pipelineValue)}</p><p className="muted small">{d.deals.filter(x => !x.closed_at).length} open deal(s)</p></Card>
          {quizzes?.map(({ quiz, row }) => (
            <Card key={row.response.id} title="Quiz result" action={<button className="link small" onClick={() => go(`/quizzes/${quiz.id}/leads`)}>Open quiz</button>}>
              <div className="row gap-sm"><span className="qz-dot" style={{ background: row.outcome?.color }} /><strong>{row.outcome?.title}</strong></div>
              <span className="small muted">{quiz.name} · {agoText(row.response.completed_at!, now)}</span>
              {row.response.result && <p className="small">{row.response.result.intro}</p>}
              <QuizAnswers q={quiz} r={row} />
            </Card>
          ))}
          <Card title="Details">
            <dl className="kv">
              <dt>Owner</dt><dd>{users.find(u => u.id === c.owner_id)?.name ?? 'Unassigned'}</dd>
              {fields.map(f => [<dt key={f.id}>{f.label}</dt>, <dd key={f.id + 'v'}>{c.custom_fields[f.key] || <span className="muted">-</span>}</dd>])}
              <dt>Came from</dt><dd>{attr ? <>{attr.label}<span className="muted small block">{attr.account}{attr.utm_campaign ? ` · campaign ${attr.utm_campaign}` : ''}</span></> : SOURCE_LABEL[c.source]}</dd>
              <dt>First seen</dt><dd>{ago(c.created_at, now)} ago</dd>
              <dt>Instagram ID</dt><dd className="mono">{c.ig_scoped_id || 'Unknown until they message you'}</dd>
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function NewDeal({ contactId, onDone }: { contactId?: string; onDone: () => void }) {
  const { stages } = useBoot();
  const contacts = useQuery(() => crm.listContacts());
  const [cid, setCid] = useState(contactId ?? '');
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [stage, setStage] = useState('st_new');
  const save = async () => {
    if (!cid || !title.trim()) { toast('Pick a contact and add a title', 'err'); return; }
    await crm.createDeal({ contact_id: cid, title: title.trim(), value_cents: Number(value || 0) * 100, stage_id: stage });
    toast('Deal added'); onDone();
  };
  return (
    <form className="inline-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      {!contactId && (
        <select aria-label="Contact" value={cid} onChange={e => setCid(e.target.value)}>
          <option value="">Pick a contact</option>
          {contacts?.map(r => <option key={r.contact.id} value={r.contact.id}>{r.contact.display_name} (@{r.contact.username})</option>)}
        </select>
      )}
      <input aria-label="Deal title" placeholder="What are they buying?" value={title} onChange={e => setTitle(e.target.value)} autoFocus />
      <input aria-label="Value" placeholder="Value ($)" inputMode="numeric" value={value} onChange={e => setValue(e.target.value.replace(/[^0-9]/g, ''))} />
      <select aria-label="Stage" value={stage} onChange={e => setStage(e.target.value)}>{stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <Btn kind="primary" type="submit">Save deal</Btn>
      <Btn kind="ghost" type="button" onClick={onDone}>Cancel</Btn>
    </form>
  );
}

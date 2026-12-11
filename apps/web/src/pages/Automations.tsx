import { useEffect, useId, useState } from 'react';
import { Flows, type Flow } from './Flows';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { Avatar, Empty, ErrorNote, Handle, Icon, PageHeader, PageState, Tabs, relTime } from '../ui';

interface Template { dmText?: string | null; publicOnly?: string | null; id: string; kind: 'guide' | 'quiz' | 'hours' | 'thanks' | 'flow'; name: string; keywords: string; reply: string; pageId: string | null; enabled: boolean; appliesTo: 'both' | 'dm' | 'comment'; preview: string | null; ready: boolean; when: string; link: string | null }
interface Auto {
  enabled: boolean; matching: 'exact' | 'contains'; frequency: 'once' | 'always'; draftOthers: boolean;
  connection: { handle: string; canInbox: boolean } | null; guides: { id: string; title: string; slug: string; published: boolean; kind: string }[];
  log: { id: string; from: string; kind: string; body: string; reply: string; sentAt: string; template: string | null }[]; templates: Template[];
}
const ICON: Record<Template['kind'], string> = { guide: 'book', quiz: 'history', hours: 'clock', thanks: 'heart', flow: 'comment' };

function Preview({ t, auto, onSaved }: { t: Template; auto: Auto; onSaved: (a: Auto) => void }) {
  const [keywords, setKeywords] = useState(t.keywords);
  const [reply, setReply] = useState(t.reply);
  const [pageId, setPageId] = useState(t.pageId ?? '');
  const [appliesTo, setAppliesTo] = useState(t.appliesTo ?? 'both');
  const [editing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sample, setSample] = useState('');
  const [result, setResult] = useState<{ matched: boolean; reply: string | null } | null>(null);
  const act = useAction();
  const ids = { trigger: useId(), reply: useId(), page: useId(), sample: useId() };
  const first = keywords.split(',')[0]?.trim() || '…';
  useEffect(() => { setKeywords(t.keywords); setReply(t.reply); setPageId(t.pageId ?? ''); setAppliesTo(t.appliesTo ?? 'both'); setEditing(false); setTesting(false); setResult(null); setSample(t.keywords.split(',')[0]?.trim() ?? ''); }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = keywords !== t.keywords || reply !== t.reply || pageId !== (t.pageId ?? '') || appliesTo !== (t.appliesTo ?? 'both');
  const save = () => void act.run('save', async () => { onSaved(await api<Auto>(`/api/automations/templates/${t.id}`, { method: 'PATCH', body: { keywords, reply, pageId: pageId || null, appliesTo } })); setEditing(false); setResult(null); });
  const test = () => void act.run('test', async () => { setResult(await api(`/api/automations/templates/${t.id}/test`, { body: { message: sample } })); });
  const [before, after] = (t.preview ?? t.reply).split(t.link ?? '\u0000');
  return (
    <section className="card stack" aria-labelledby="tp-title">
      <div><h2 id="tp-title">Template preview</h2><p className="muted icon-line"><Icon name="instagram" size={18} />{appliesTo === 'dm' ? 'Instagram DMs only' : appliesTo === 'comment' ? 'Instagram comments only' : 'Instagram DM or comment'}</p></div>
      <div className="trigger-row">
        <label htmlFor={ids.trigger}>Trigger</label>
        <input id={ids.trigger} type="text" maxLength={300} value={keywords} onChange={(e) => setKeywords(e.target.value)} aria-describedby={`${ids.trigger}-h`} />
      </div>
      <p className="hint" id={`${ids.trigger}-h`}>Separate several words or phrases with commas.</p>
      <div className="trigger-row">
        <span id={`${ids.trigger}-w`}>Listen in</span>
        <div className="segmented" role="group" aria-labelledby={`${ids.trigger}-w`}>
          {([['both', 'DMs and comments'], ['dm', 'DMs only'], ['comment', 'Comments only']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={appliesTo === k} onClick={() => setAppliesTo(k)}>{l}</button>)}
        </div>
      </div>
      <div className="thread">
        <p className="bubble">{first}</p>
        <p className="muted small">Incoming message</p>
        <div className="bubble bubble-out bubble-wide">
          {t.link ? <>{before}<span className="link-card"><Icon name="link" size={18} /><span><strong>{auto.guides.find((g) => t.link?.endsWith(`/p/${g.slug}`))?.title ?? (t.kind === 'quiz' ? 'Your quiz' : 'Your guide')}</strong><span className="muted small">{t.link.replace(/^https?:\/\//, '')}</span></span></span>{after}</> : t.preview ?? t.reply}
        </div>
        <p className="muted small bubble-meta">Approved reply</p>
      </div>
      {t.kind === 'guide' && !t.ready && <p className="note note-amber"><span>This template sends a link to your guide page. Publish a guide first.</span><Link className="btn btn-small" to="/leads">Create a guide</Link></p>}
      {t.kind === 'quiz' && !t.ready && <p className="note note-amber"><span>This template sends a link to your quiz. Publish a quiz first.</span><Link className="btn btn-small" to="/leads?tab=quizzes">Open quizzes</Link></p>}
      {editing && (
        <div className="stack">
          <div className="field"><label htmlFor={ids.reply}>Reply</label><textarea id={ids.reply} rows={3} maxLength={280} value={reply} onChange={(e) => setReply(e.target.value)} /><p className="hint">{t.kind === 'guide' || t.kind === 'quiz' ? 'Keep {link} where the guide link should go. ' : ''}{reply.length} / 280</p></div>
          {(t.kind === 'guide' || t.kind === 'quiz') && auto.guides.some((g) => g.kind === t.kind) && <div className="field"><label htmlFor={ids.page}>{t.kind === 'quiz' ? 'Quiz to send' : 'Guide to send'}</label><select id={ids.page} value={pageId} onChange={(e) => setPageId(e.target.value)}><option value="">First published guide</option>{auto.guides.filter((g) => g.kind === t.kind).map((g) => <option key={g.id} value={g.id}>{g.title}{g.published ? '' : ' (not published)'}</option>)}</select></div>}
        </div>
      )}
      {testing && (
        <div className="field"><label htmlFor={ids.sample}>Sample message</label>
          <div className="row"><input id={ids.sample} type="text" maxLength={500} value={sample} onChange={(e) => { setSample(e.target.value); setResult(null); }} /><button type="button" className="btn" disabled={!!act.busy || !sample.trim()} onClick={test}>{act.busy === 'test' ? 'Testing…' : 'Run test'}</button></div>
        </div>
      )}
      <ErrorNote error={act.error} />
      <div className="row wrap">
        {dirty ? <button type="button" className="btn btn-primary" disabled={!!act.busy} onClick={save}>{act.busy === 'save' ? 'Saving…' : 'Save template'}</button> : <button type="button" className="btn" onClick={() => setEditing((e) => !e)}><Icon name="drafts" size={18} />{editing ? 'Done editing' : 'Edit template'}</button>}
        <button type="button" className="btn" onClick={() => setTesting((s) => !s)}><Icon name="play" size={18} />Test with sample</button>
      </div>
      {result && <p className={`pill pill-l ${result.matched ? 'pill-green' : ''}`} role="status"><Icon name={result.matched ? 'check' : 'close'} size={16} />{result.matched ? (result.reply ? 'Test matched · This template would send' : 'Test matched · but there is no guide link to send yet') : 'No match · This message would get a reply draft instead'}</p>}
      <p className="status-line"><span className={`dot ${auto.enabled && t.enabled ? 'dot-on' : ''}`} />{!auto.enabled ? 'Auto-send is off' : t.enabled ? 'This template is live' : 'This template is not selected'}</p>
    </section>
  );
}

export function AutomationsPage() {
  const q = useQuery<Auto>('/api/automations', ['inbox.updated', 'page.updated']);
  const [local, setLocal] = useState<Auto | null>(null);
  const [tab, setTab] = useState<'templates' | 'log'>('templates');
  const [sel, setSel] = useState<string | null>(null);
  const act = useAction();
  const announce = useAnnounce();
  const ids = { matching: useId(), frequency: useId(), others: useId() };
  useEffect(() => { setLocal(null); }, [q.data]);
  const d = local ?? q.data;
  const put = (key: string, body: Record<string, unknown>, said?: string) => void act.run(key, async () => { setLocal(await api<Auto>('/api/automations', { method: 'PUT', body })); if (said) announce(said); });
  const toggle = (t: Template) => void act.run(`t-${t.id}`, async () => { setLocal(await api<Auto>(`/api/automations/templates/${t.id}`, { method: 'PATCH', body: { enabled: !t.enabled } })); });
  return (
    <div className="page page-xl">
      <PageHeader title={<>Auto-send {d && <span className={`pill pill-l ${d.enabled ? 'pill-green' : ''}`}>{d.enabled ? 'On' : 'Off'}</span>}</>}
        actions={d && <button type="button" className={`btn btn-large ${d.enabled ? '' : 'btn-primary'}`} disabled={!!act.busy} onClick={() => put('enable', { enabled: !d.enabled }, d.enabled ? 'Auto-send is off.' : 'Auto-send is on.')}>{d.enabled ? 'Turn off auto-send' : 'Enable auto-send'}</button>}>
        <p className="muted lead-line">Send selected templates when a matching message arrives.</p>
        <Handle handle={d?.connection?.handle} />
      </PageHeader>
      <ErrorNote error={act.error} />
      <PageState q={q}>{() => {
        if (!d) return null;
        const flows = d.templates.filter((t) => t.kind === 'flow'), plain = d.templates.filter((t) => t.kind !== 'flow');
        const current = plain.find((t) => t.id === sel) ?? plain.find((t) => t.enabled) ?? plain[0];
        const n = plain.filter((t) => t.enabled).length;
        const toggleFlow = (f: Flow) => void act.run(`f-${f.id}`, async () => { setLocal(await api<Auto>(`/api/automations/flows/${f.id}`, { method: 'PUT', body: { name: f.name, keywords: f.keywords, dmText: f.dmText ?? '', publicNote: f.reply, publicOnly: f.publicOnly ?? f.reply, appliesTo: f.appliesTo, enabled: !f.enabled } })); });
        return (
          <>
            {d.connection && !d.connection.canInbox && <p className="note note-amber"><span>Instagram has not granted this connection access to messages and comments, so nothing can be sent yet.</span><Link className="btn btn-small" to="/settings#instagram">Turn on inbox access</Link></p>}
            <Tabs label="Auto-send sections" value={tab} onChange={setTab} tabs={[{ id: 'templates', label: 'Templates' }, { id: 'log', label: 'Send log', count: d.log.length || undefined }]} />
            {tab === 'log' ? (
              d.log.length === 0 ? <Empty title="Nothing sent automatically yet"><p className="muted">Every reply a template sends is recorded here with the message that set it off.</p></Empty> : (
                <ul className="card list">{d.log.map((l) => (
                  <li key={l.id} className="sent-row"><Avatar name={l.from} /><div className="sent-main"><p><strong>@{l.from}</strong> <span className="muted small">· {l.kind === 'dm' ? 'DM' : 'Comment'} · {relTime(l.sentAt)}</span></p><p className="muted">{l.body}</p><p>{l.reply}</p></div><span className="pill pill-warm">{l.template ?? 'Template'}</span></li>
                ))}</ul>
              )
            ) : (
              <><Flows flows={flows as Flow[]} busy={!!act.busy} onToggle={toggleFlow} onSaved={(a) => setLocal(a as Auto)} />
              <div className="split split-even">
                <div className="stack-l">
                  <section className="card" aria-labelledby="choose-title">
                    <h2 id="choose-title">Choose templates</h2>
                    <ul className="tpl-list">
                      {plain.map((t) => (
                        <li key={t.id} className={`tpl ${t.enabled ? 'is-on' : ''} ${current?.id === t.id ? 'is-current' : ''}`}>
                          <input type="checkbox" checked={t.enabled} disabled={!!act.busy} aria-label={`Use the template: ${t.name}`} onChange={() => toggle(t)} />
                          <button type="button" className="tpl-main" onClick={() => setSel(t.id)}>
                            <Icon name={ICON[t.kind]} size={26} />
                            <span className="tpl-text"><strong>{t.name}</strong><span className="muted">{t.when}</span></span>
                            {t.enabled && <span className="pill pill-warm">Selected</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="muted card-foot">{n} {n === 1 ? 'template' : 'templates'} selected</p>
                  </section>
                  <section className="card" aria-labelledby="behave-title">
                    <h2 id="behave-title">Reply behavior</h2>
                    <div className="form-rows">
                      <label htmlFor={ids.matching}>Matching</label>
                      <select id={ids.matching} value={d.matching} disabled={!!act.busy} onChange={(e) => put('m', { matching: e.target.value })}><option value="exact">Exact keyword</option><option value="contains">Message contains the keyword</option></select>
                      <label htmlFor={ids.frequency}>Frequency</label>
                      <select id={ids.frequency} value={d.frequency} disabled={!!act.busy} onChange={(e) => put('f', { frequency: e.target.value })}><option value="once">Once per conversation</option><option value="always">Every matching message</option></select>
                      <label htmlFor={ids.others}>Other messages</label>
                      <select id={ids.others} value={d.draftOthers ? 'draft' : 'none'} disabled={!!act.busy} onChange={(e) => put('o', { draftOthers: e.target.value === 'draft' })}><option value="draft">Create reply drafts</option><option value="none">Leave them for me</option></select>
                    </div>
                  </section>
                </div>
                {current && <Preview t={current} auto={d} onSaved={setLocal} />}
              </div></>
            )}
          </>
        );
      }}</PageState>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { crm } from '../api/http';
import { replyWindow } from '../api/rules';
import { go, useMedia, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago, money } from '../lib/format';
import { Avatar, Btn, Chip, Empty, StageBadge, Tag, WindowBadge } from '../ui/kit';
import { LeadPanel } from './LeadPanel';
import { SOURCE_LABEL } from './Profile';
import type { DuplicatePair, ImportResult } from '../api/crm';
import { toast } from '../lib/hooks';

type View = 'all' | 'leads' | 'needs' | 'unassigned' | 'won';

export function Contacts() {
  const rows = useQuery(() => crm.listContacts());
  const { stages, users, me } = useBoot();
  const [csvOpen, setCsvOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const dups = useQuery(() => crm.findDuplicates());
  const now = useNow();
  const narrow = useMedia('(max-width: 760px)');
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [sel, setSel] = useState<string | null>(null);

  const list = useMemo(() => (rows ?? []).filter(r => {
    if (q && !`${r.contact.display_name} ${r.contact.username} ${r.contact.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (stage && r.contact.stage_id !== stage) return false;
    if (view === 'leads') return !!r.contact.stage_id && !['st_won', 'st_lost'].includes(r.contact.stage_id);
    if (view === 'needs') return !!r.thread && r.thread.status === 'open' && replyWindow(r.thread, now).kind === 'open' && r.thread.unread_count > 0;
    if (view === 'unassigned') return !r.contact.owner_id;
    if (view === 'won') return r.contact.stage_id === 'st_won';
    return true;
  }), [rows, q, stage, view, now]);

  const views: [View, string][] = [['all', 'All'], ['leads', 'Open leads'], ['needs', 'Needs reply'], ['unassigned', 'Unassigned'], ['won', 'Won']];
  return (
    <div className="page with-side">
      <div className="page-main">
        <header className="page-head">
          <h1>Contacts</h1>
          <span className="muted">{rows?.length ?? 0} people who DM'd, commented, mentioned you or clicked an ad</span>
          <div className="grow" />
          {me.role !== 'agent' && <Btn size="sm" onClick={() => setDupOpen(o => !o)}>Duplicates{dups?.length ? ` (${dups.length})` : ''}</Btn>}
          {me.role !== 'agent' && <Btn size="sm" onClick={() => setCsvOpen(o => !o)}>Import / export CSV</Btn>}
        </header>
        {dupOpen && <DupPanel pairs={dups ?? []} onClose={() => setDupOpen(false)} />}
        {csvOpen && <CsvPanel onClose={() => setCsvOpen(false)} />}
        <div className="toolbar">
          <div className="chips">{views.map(([k, l]) => <Chip key={k} on={view === k} onClick={() => setView(k)}>{l}</Chip>)}</div>
          <input className="search" placeholder="Search name, @username or tag" value={q} onChange={e => setQ(e.target.value)} aria-label="Search contacts" />
          <select aria-label="Filter by stage" value={stage} onChange={e => setStage(e.target.value)}>
            <option value="">Any stage</option>
            {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {narrow ? (
          <ul className="clist">
            {list.map(r => (
              <li key={r.contact.id}><button onClick={() => go(`/contacts/${r.contact.id}`)}>
                <Avatar c={r.contact} size={44} />
                <span className="grow"><strong>{r.contact.display_name}</strong><span className="muted small">@{r.contact.username} · {ago(r.contact.last_activity_at, now)}</span></span>
                <StageBadge stage={stages.find(s => s.id === r.contact.stage_id)} />
              </button></li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Name</th><th>Stage</th><th>Deal</th><th>Reply window</th><th>Source</th><th>Tags</th><th>Owner</th><th>Last activity</th></tr></thead>
              <tbody>
                {list.map(r => (
                  <tr key={r.contact.id} className={sel === r.contact.id ? 'on' : ''} onClick={() => setSel(r.contact.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setSel(r.contact.id); }}>
                    <td><span className="row gap-sm"><Avatar c={r.contact} size={32} /><span><strong>{r.contact.display_name}</strong><span className="muted small block">@{r.contact.username}</span></span></span></td>
                    <td><StageBadge stage={stages.find(s => s.id === r.contact.stage_id)} /></td>
                    <td className="num">{r.deal ? money(r.deal.value_cents) : <span className="muted">-</span>}</td>
                    <td>{r.thread ? <WindowBadge w={replyWindow(r.thread, now)} compact /> : <span className="muted small">No DM yet</span>}</td>
                    <td className="muted small">{SOURCE_LABEL[r.contact.source]}</td>
                    <td><span className="tags">{r.contact.tags.slice(0, 2).map(t => <Tag key={t}>{t}</Tag>)}{r.contact.tags.length > 2 && <span className="muted small">+{r.contact.tags.length - 2}</span>}</span></td>
                    <td>{users.find(u => u.id === r.contact.owner_id)?.name ?? <span className="muted">-</span>}</td>
                    <td className="muted">{ago(r.contact.last_activity_at, now)} ago</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows && list.length === 0 && <Empty title="No contacts match">Clear the search or pick another view.</Empty>}
          </div>
        )}
      </div>
      {!narrow && (
        <div className="side">
          {sel ? <><div className="side-actions"><Btn kind="ghost" size="sm" onClick={() => setSel(null)}>Close</Btn></div><LeadPanel contactId={sel} /></> : <Empty title="Pick a contact">Their stage, deal, tags and follow-ups show here, so you can update them without leaving the list.</Empty>}
        </div>
      )}
    </div>
  );
}

const SAMPLE = 'username,display_name,stage,tags,email,event_type\nmaya.cakes,Maya Cruz,New lead,wedding;vip,maya@example.com,Wedding\nbad user!,Oops,,,,\nmia.bakes,,Proposal,vip,,';

function CsvPanel({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<ImportResult | null>(null);
  const [exported, setExported] = useState('');
  const doExport = async () => {
    const csv = await crm.exportContactsCsv();
    setExported(csv);
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'contacts.csv'; a.click();
    } catch { /* downloads can be blocked; the Copy button still works */ }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(exported); toast('CSV copied'); } catch { toast('Copy was blocked. Select the text and copy it.', 'err'); } };
  const onFile = (f: File | undefined) => { if (!f) return; if (f.size > 1_000_000) { toast('Up to 1 MB in this prototype', 'err'); return; } f.text().then(setText); };
  const run = async () => { try { setRes(await crm.importContactsCsv(text)); } catch (e) { toast((e as Error).message, 'err'); } };
  return (
    <section className="card csv">
      <header className="row"><h3 className="grow">Import or export contacts</h3><Btn kind="ghost" size="sm" onClick={onClose}>Close</Btn></header>
      <div className="row gap-sm wrap"><Btn size="sm" onClick={() => void doExport()}>Export all contacts</Btn>{exported && <Btn size="sm" onClick={() => void copy()}>Copy CSV</Btn>}</div>
      {exported && <textarea aria-label="Exported CSV" readOnly rows={4} value={exported} className="mono small" />}
      <div className="stack">
        <p className="small">Import: pick a .csv file or paste rows. Matches existing contacts by username and fills in fields, tags and stage. New people are added, but you can only DM them once they message you.</p>
        <div className="row gap-sm wrap">
          <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={e => onFile(e.target.files?.[0])} />
          <button className="link small" onClick={() => setText(SAMPLE)}>Use a sample</button>
        </div>
        <textarea aria-label="CSV to import" rows={4} className="mono small" value={text} onChange={e => setText(e.target.value)} placeholder="username,display_name,stage,tags,email" />
        <div><Btn kind="primary" size="sm" disabled={!text.trim()} onClick={() => void run()}>Import</Btn></div>
        {res && <div className="note"><strong>{res.created} added, {res.updated} updated{res.skipped.length ? `, ${res.skipped.length} skipped` : ''}.</strong>{res.skipped.map(s => <span key={s.line} className="block small">Line {s.line}: {s.reason}</span>)}</div>}
      </div>
    </section>
  );
}

function DupPanel({ pairs, onClose }: { pairs: DuplicatePair[]; onClose: () => void }) {
  const settings = useQuery(() => crm.getCrmSettings());
  const { fields } = useBoot();
  const [i, setI] = useState(0);
  const [picks, setPicks] = useState<Record<string, 'keep' | 'drop'>>({});
  const p = pairs[Math.min(i, pairs.length - 1)];
  const rows: { key: string; label: string; a: string; b: string }[] = p ? [
    { key: 'display_name', label: 'Name', a: p.keep.display_name, b: p.drop.display_name },
    ...fields.filter(f => f.key !== 'notes').map(f => ({ key: f.key, label: f.label, a: p.keep.custom_fields[f.key] ?? '', b: p.drop.custom_fields[f.key] ?? '' })).filter(r => r.a || r.b),
  ] : [];
  const merge = async () => {
    try { await crm.mergeContacts(p.keep.id, p.drop.id, picks); toast(`Merged into ${p.keep.display_name}. Conversations, deals and tags moved over.`); setPicks({}); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <section className="card dups" aria-label="Duplicates">
      <header className="row gap-sm"><h3 className="grow">Possible duplicates</h3><Btn kind="ghost" size="sm" onClick={onClose}>Close</Btn></header>
      <label className="check"><input type="checkbox" checked={!!settings?.auto_link_duplicates} onChange={() => crm.setAutoLink(!settings?.auto_link_duplicates).then(() => toast(settings?.auto_link_duplicates ? 'Auto-link off' : 'Auto-link on: a form or booking with a known email or phone joins the existing contact'), e => toast((e as Error).message, 'err'))} />
        Link automatically when a new lead has the same email or phone as someone you already have</label>
      {!p && <Empty title="No duplicates found">We match people by email, phone number and similar names.</Empty>}
      {p && (
        <>
          <p className="small"><strong>{pairs.length} possible match{pairs.length > 1 ? 'es' : ''}.</strong> Showing {Math.min(i, pairs.length - 1) + 1}: {p.reasons.join(', ').toLowerCase()}.</p>
          <div className="dup-grid">
            <div className="dup-head"><span /><span className="row gap-sm"><Avatar c={p.keep} size={32} /><span><strong>@{p.keep.username}</strong><span className="muted small block">Keep this one</span></span></span><span className="row gap-sm"><Avatar c={p.drop} size={32} /><span><strong>@{p.drop.username}</strong><span className="muted small block">Merge into it</span></span></span></div>
            {rows.map(r => {
              const pick = picks[r.key] ?? (r.a ? 'keep' : 'drop');
              const same = r.a === r.b;
              return (
                <div key={r.key} className={`dup-row ${same ? 'same' : ''}`} role="radiogroup" aria-label={r.label}>
                  <span className="muted small">{r.label}</span>
                  <label className={`dup-cell ${pick === 'keep' ? 'on' : ''}`}><input type="radio" name={`dup-${r.key}`} disabled={same || !r.a} checked={pick === 'keep'} onChange={() => setPicks({ ...picks, [r.key]: 'keep' })} />{r.a || <span className="muted">empty</span>}</label>
                  <label className={`dup-cell ${pick === 'drop' ? 'on' : ''}`}><input type="radio" name={`dup-${r.key}`} disabled={same || !r.b} checked={pick === 'drop'} onChange={() => setPicks({ ...picks, [r.key]: 'drop' })} />{r.b || <span className="muted">empty</span>}</label>
                </div>
              );
            })}
          </div>
          <p className="small muted">Merging moves every conversation, comment, deal, task and tag to @{p.keep.username}. Instagram still sees two accounts, so replies go to whichever one wrote last.</p>
          <div className="row gap-sm wrap">
            <Btn kind="primary" size="sm" onClick={() => void merge()}>Merge</Btn>
            <Btn size="sm" onClick={() => crm.dismissDuplicate(p.keep.id, p.drop.id).then(() => toast('Marked as different people'))}>Not the same person</Btn>
            {pairs.length > 1 && <Btn size="sm" kind="ghost" onClick={() => { setI((i + 1) % pairs.length); setPicks({}); }}>Next match</Btn>}
          </div>
        </>
      )}
    </section>
  );
}

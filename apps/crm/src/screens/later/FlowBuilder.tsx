import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';
import { crm } from '../api/http';
import { NODE_LABEL, PORTS, PORT_LABEL, afterPrivateReply, describeNode, dryRun, isSendStep, validate } from '../api/flow';
import type { DryRun } from '../api/flow';
import type { Automation, FlowEdge, FlowGraph, FlowNode, ID, Port, Trigger } from '../api/types';
import { go, toast, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { Btn } from '../ui/kit';

const W = 232, H = 92;
let seq = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}`;

export const TRIGGER_LABEL: Record<Trigger['type'], string> = {
  'comment.received': 'Comment on a post', 'message.received': 'DM received', 'story.mention': 'Story mention',
  'ad.click': 'Click-to-message ad', 'bio.dm': 'Link in bio "DM us" tap', 'window.closing': 'Reply window closing (they wrote last)',
  'stage.entered': 'Lead enters a pipeline stage', no_reply: 'No reply from them in X hours', 'date.field': 'Before or after a date field',
  'quiz.completed': 'Someone finishes a quiz',
};
// Quiz and result names for trigger descriptions; filled by useQuizNames().
const quizNames: Record<string, string> = {};
export function useQuizNames() {
  const l = useQuery(() => crm.quizzes.list());
  for (const r of l ?? []) { quizNames[r.quiz.id] = r.quiz.name; for (const o of r.quiz.outcomes) quizNames[o.id] = o.title; }
  return l;
}
export function describeTrigger(t: Trigger, posts: { id: string; caption: string }[], stages: { id: string; name: string }[] = []) {
  const kw = t.keywords.length ? ` with "${t.keywords.join('" or "')}"` : '';
  switch (t.type) {
    case 'comment.received': return `Someone comments${kw} on ${t.post_id ? `"${posts.find(p => p.id === t.post_id)?.caption.slice(0, 26)}…"` : 'any post'}`;
    case 'message.received': return t.kind === 'story_reply' ? `Someone replies to your story${kw}` : `A DM arrives${kw}`;
    case 'story.mention': return 'Someone mentions you in their story';
    case 'ad.click': return `Someone messages you from ${t.ad_id ? `the ad ${t.ad_id}` : 'any click-to-message ad'}${kw}`;
    case 'bio.dm': return `Someone taps "DM us" on your link in bio${t.ref ? ` (${t.ref})` : ''}`;
    case 'window.closing': return `They wrote last and the reply window has under ${t.hours_left}h left`;
    case 'stage.entered': return `A lead enters ${t.stage_id ? stages.find(s => s.id === t.stage_id)?.name ?? 'a stage' : 'any stage'}`;
    case 'no_reply': return `You wrote last and they haven't replied in ${t.hours}h (window still open)`;
    case 'quiz.completed': return `Someone finishes ${t.quiz_id ? `"${quizNames[t.quiz_id] ?? 'a quiz'}"` : 'any quiz'}${t.outcome_id ? ` and gets "${quizNames[t.outcome_id] ?? 'a result'}"` : ''}`;
    case 'date.field': { const d = Math.abs(t.offset_h) >= 24 ? `${Math.round(Math.abs(t.offset_h) / 24)} days` : `${Math.abs(t.offset_h)}h`; return `${d} ${t.offset_h < 0 ? 'before' : 'after'} their ${t.field.replace('_', ' ')}`; }
  }
}
function blankTrigger(type: Trigger['type']): Trigger {
  switch (type) {
    case 'comment.received': return { type, post_id: null, keywords: [] };
    case 'message.received': return { type, keywords: [] };
    case 'story.mention': return { type, keywords: [] };
    case 'ad.click': return { type, ad_id: null, keywords: [] };
    case 'bio.dm': return { type, ref: 'bio_tasting', keywords: [] };
    case 'window.closing': return { type, hours_left: 4, keywords: [] };
    case 'stage.entered': return { type, stage_id: 'st_qual', keywords: [] };
    case 'no_reply': return { type, hours: 20, keywords: [] };
    case 'date.field': return { type, field: 'event_date', offset_h: -72, keywords: [] };
    case 'quiz.completed': return { type, quiz_id: null, outcome_id: null, keywords: [] };
  }
}
function blankNode(type: FlowNode['type'], x: number, y: number, stage: ID): FlowNode {
  const id = uid('n'); const at = { id, x, y };
  switch (type) {
    case 'trigger': return { ...at, type };
    case 'message': return { ...at, type, text: '' };
    case 'private_reply': return { ...at, type, text: '' };
    case 'ask': return { ...at, type, question: '', save_to: 'email', validate: 'email', retry_text: "That doesn't look right. Could you check it?", timeout_h: 24 };
    case 'condition': return { ...at, type, subject: 'answer', field: '', op: 'contains', value: 'yes' };
    case 'tag': return { ...at, type, tag: '' };
    case 'deal': return { ...at, type, stage_id: stage, title: 'New deal' };
    case 'task': return { ...at, type, title: 'Follow up', in_hours: 24 };
    case 'wait': return { ...at, type, hours: 24 };
    case 'handoff': return { ...at, type, text: 'Needs a person' };
    case 'booking_link': return { ...at, type, text: 'Pick a time that suits you' };
    case 'integration': return { ...at, type, target: 'slack', note: 'New lead' };
    case 'assign': return { ...at, type, mode: 'round_robin', user_id: null };
    case 'set_field': return { ...at, type, field: 'event_type', value: '' };
  }
}

// Starting points for new flows.
type Tpl = { name: string; trigger: Trigger; graph: FlowGraph };
const T = (id: string, x: number, y: number) => ({ id, x, y });
export const TEMPLATES: Record<string, Tpl> = {
  blank: { name: 'Untitled flow', trigger: { type: 'message.received', keywords: [] }, graph: { nodes: [{ ...T('t', 300, 40), type: 'trigger' }], edges: [] } },
  comment: {
    name: 'Comment keyword: DM the link', trigger: { type: 'comment.received', post_id: null, keywords: ['link'] },
    graph: {
      nodes: [{ ...T('t', 300, 40), type: 'trigger' }, { ...T('n1', 300, 170), type: 'private_reply', text: 'Here you go! Reply here if you have any questions.' }, { ...T('n2', 300, 300), type: 'tag', tag: 'comment-lead' }, { ...T('n3', 300, 430), type: 'deal', stage_id: 'st_new', title: 'Comment lead' }],
      edges: [{ id: 'e1', from: 't', port: 'next', to: 'n1' }, { id: 'e2', from: 'n1', port: 'next', to: 'n2' }, { id: 'e3', from: 'n2', port: 'next', to: 'n3' }],
    },
  },
  qualify: {
    name: 'Price DM: qualify by budget', trigger: { type: 'message.received', keywords: ['price', 'cost', 'how much'] },
    graph: {
      nodes: [{ ...T('t', 300, 40), type: 'trigger' },
        { ...T('n1', 300, 170), type: 'ask', question: "Happy to help! What's your budget roughly, in dollars?", save_to: 'budget', validate: 'any', retry_text: '', timeout_h: 12 },
        { ...T('n2', 300, 300), type: 'condition', subject: 'field', field: 'budget', op: 'gt', value: '800' },
        { ...T('n3', 120, 430), type: 'deal', stage_id: 'st_qual', title: 'Qualified from price DM' },
        { ...T('n4', 120, 560), type: 'handoff', text: 'High budget lead, reply today' },
        { ...T('n5', 480, 430), type: 'message', text: 'Thanks! Our menu with prices is here: yourbrand.example/menu' },
        { ...T('n6', 620, 300), type: 'task', title: 'No budget answer, follow up', in_hours: 2 }],
      edges: [{ id: 'e1', from: 't', port: 'next', to: 'n1' }, { id: 'e2', from: 'n1', port: 'answered', to: 'n2' }, { id: 'e3', from: 'n2', port: 'yes', to: 'n3' }, { id: 'e4', from: 'n3', port: 'next', to: 'n4' }, { id: 'e5', from: 'n2', port: 'no', to: 'n5' }, { id: 'e6', from: 'n1', port: 'timeout', to: 'n6' }],
    },
  },
};
function fromTemplate(key: string): Tpl {
  const stage = key.startsWith('stage_') ? key.slice(6) : null;
  const t: Tpl = stage ? {
    name: 'When a lead enters this stage', trigger: { type: 'stage.entered', stage_id: stage, keywords: [] },
    graph: { nodes: [{ ...T('t', 300, 40), type: 'trigger' }, { ...T('n1', 300, 170), type: 'message', text: '' }, { ...T('n2', 300, 300), type: 'task', title: 'Check in on this lead', in_hours: 24 }],
      edges: [{ id: 'e1', from: 't', port: 'next', to: 'n1' }, { id: 'e2', from: 'n1', port: 'next', to: 'n2' }] },
  } : TEMPLATES[key] ?? TEMPLATES.blank;
  const map = new Map<string, string>();
  const nodes = t.graph.nodes.map(n => { const id = n.type === 'trigger' ? uid('t') : uid('n'); map.set(n.id, id); return { ...n, id }; });
  return { name: t.name, trigger: { ...t.trigger }, graph: { nodes, edges: t.graph.edges.map(e => ({ ...e, id: uid('e'), from: map.get(e.from)!, to: map.get(e.to)! })) } };
}

const portXY = (n: FlowNode, p: Port) => { const ps = PORTS[n.type]; const i = ps.indexOf(p); return { x: n.x + (W * (i + 1)) / (ps.length + 1), y: n.y + H }; };
const curve = (sx: number, sy: number, tx: number, ty: number) => { const dy = Math.max(40, Math.abs(ty - sy) / 2); return `M${sx},${sy} C${sx},${sy + dy} ${tx},${ty - dy} ${tx},${ty}`; };

export function FlowBuilder({ id, template }: { id: string; template?: string }) {
  const existing = useQuery(() => id === 'new' ? Promise.resolve(null) : crm.getAutomation(id), [id]);
  const runs = useQuery(() => crm.listFlowRuns());
  const ints = useQuery(() => crm.listIntegrations());
  const { me } = useBoot();
  const readOnly = me.role === 'agent';
  const [draft, setDraft] = useState<(Tpl & { enabled?: boolean }) | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loadedFor, setLoadedFor] = useState('');
  const [sel, setSel] = useState<ID | null>(null);
  const [test, setTest] = useState<DryRun | null>(null);
  const [showTest, setShowTest] = useState(false);
  const key = `${id}:${template ?? ''}`;
  if (loadedFor !== key && (id === 'new' || existing !== undefined)) {
    setLoadedFor(key); setDirty(false); setSel(null); setTest(null);
    if (id === 'new') { const t = fromTemplate(template ?? 'blank'); setDraft(t); if (!template || template === 'blank') setSel(t.graph.nodes.find(n => n.type === 'trigger')?.id ?? null); }
    else if (existing) setDraft({ name: existing.name, trigger: existing.trigger, graph: existing.graph, enabled: existing.enabled });
    else setDraft(null);
  }
  const issues = useMemo(() => draft ? validate(draft.graph, draft.trigger, ints ?? []) : [], [draft, ints]);
  if (id !== 'new' && existing === null) return <div className="page"><p>That flow doesn't exist. <a href="#/automations">Back to automations</a></p></div>;
  if (!draft) return <div className="page"><div className="boot">Loading…</div></div>;

  const g = draft.graph;
  const update = (fn: (d: Tpl) => Tpl) => { if (readOnly) return; setDraft(d => d && fn(d)); setDirty(true); setTest(null); };
  const setGraph = (fn: (g: FlowGraph) => FlowGraph) => update(d => ({ ...d, graph: fn(d.graph) }));
  const setNode = (n: FlowNode) => setGraph(gr => ({ ...gr, nodes: gr.nodes.map(x => x.id === n.id ? n : x) }));
  const connect = (from: ID, port: Port, to: ID | null) => setGraph(gr => ({
    ...gr, edges: [...gr.edges.filter(e => !(e.from === from && e.port === port)), ...(to ? [{ id: uid('e'), from, port, to }] : [])],
  }));
  const remove = (nid: ID) => { setGraph(gr => ({ nodes: gr.nodes.filter(n => n.id !== nid), edges: gr.edges.filter(e => e.from !== nid && e.to !== nid) })); setSel(null); };
  const add = (type: FlowNode['type'], at?: { from: ID; port: Port }) => {
    const base = g.nodes.find(n => n.id === (at?.from ?? sel)) ?? [...g.nodes].sort((a, b) => b.y - a.y)[0];
    if (!base) return;
    const freePort = at && !g.edges.some(e => e.from === base.id && e.port === at.port) ? at.port : PORTS[base.type].find(p => !g.edges.some(e => e.from === base.id && e.port === p));
    if (freePort) {
      // Hang the new step off the first free output.
      let x = base.x + (PORTS[base.type].indexOf(freePort) > 0 ? 300 : 0); let y = base.y + 130;
      while (g.nodes.some(n => Math.abs(n.x - x) < W && Math.abs(n.y - y) < H)) y += 130;
      x = Math.max(20, x);
      const n = blankNode(type, x, y, 'st_new');
      setGraph(gr => ({ nodes: [...gr.nodes, n], edges: [...gr.edges, { id: uid('e'), from: base.id, port: freePort, to: n.id }] }));
      setSel(n.id); return;
    }
    // Every output is taken: insert the step between this one and the next, pushing the rest down.
    const port = PORTS[base.type][0];
    const old = g.edges.find(e => e.from === base.id && e.port === port)!;
    const n = blankNode(type, base.x, base.y + 130, 'st_new');
    const outPort = PORTS[n.type][0];
    setGraph(gr => ({
      nodes: [...gr.nodes.map(x => x.y > base.y ? { ...x, y: x.y + 130 } : x), n],
      edges: [...gr.edges.filter(e => e.id !== old.id), { id: uid('e'), from: base.id, port, to: n.id }, { id: uid('e'), from: n.id, port: outPort, to: old.to }],
    }));
    setSel(n.id);
  };
  const errors = issues.filter(i => i.level === 'error');
  const save = async () => {
    if (errors.length) { toast(errors[0].text, 'err'); return; }
    try {
      if (id === 'new') { const nid = await crm.createAutomation({ name: draft.name, trigger: draft.trigger, graph: draft.graph }); setDirty(false); toast('Flow saved and switched on'); go(`/automations/${nid}`); }
      else { await crm.updateAutomation(id, { name: draft.name, trigger: draft.trigger, graph: draft.graph }); setDirty(false); toast('Flow saved'); }
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  const waitingAt = new Map<ID, number>();
  for (const r of runs ?? []) if (r.automation_id === id && r.status === 'waiting' && r.node_id) waitingAt.set(r.node_id, (waitingAt.get(r.node_id) ?? 0) + 1);
  const selected = g.nodes.find(n => n.id === sel);
  const paletteBase = selected ?? [...g.nodes].sort((a, b) => b.y - a.y)[0];
  const blockSends = !!paletteBase && afterPrivateReply(g, draft.trigger, paletteBase.id);

  return (
    <div className="builder">
      <header className="b-head">
        <Btn size="sm" kind="ghost" onClick={() => go('/automations')} aria-label="Back to automations">‹ Automations</Btn>
        <input className="b-name" aria-label="Flow name" value={draft.name} readOnly={readOnly} onChange={e => update(d => ({ ...d, name: e.target.value }))} />
        {dirty && <span className="badge warn">Unsaved</span>}
        <div className="grow" />
        <button className={`b-issues ${errors.length ? 'bad' : issues.length ? 'warn' : 'ok'}`} onClick={() => setSel(null)} aria-label="Show checks">
          {errors.length ? `${errors.length} to fix` : issues.length ? `${issues.length} warning${issues.length > 1 ? 's' : ''}` : 'Ready'}
        </button>
        <Btn size="sm" onClick={() => { setShowTest(s => !s); setTest(null); }} aria-pressed={showTest}>Test run</Btn>
        {!readOnly && <Btn size="sm" kind="primary" onClick={() => void save()} disabled={!dirty && id !== 'new'}>Save</Btn>}
      </header>
      <div className="b-body">
        {!readOnly && (
          <aside className="b-palette" aria-label="Add a step">
            <span className="small muted">Add a step{selected ? ' after the selected one' : ''}</span>
            {STEP_TYPES.map(t => (
              <button key={t} className={`pal pal-${t}`} onClick={() => add(t)} disabled={blockSends && isSendStep(t)} title={blockSends && isSendStep(t) ? SEND_BLOCKED : undefined}><span className="dot" />{NODE_LABEL[t]}</button>
            ))}
            {blockSends && <p className="small muted pal-note">{SEND_BLOCKED}</p>}
          </aside>
        )}
        <Canvas g={g} trigger={draft.trigger} sel={sel} setSel={setSel} setNode={setNode} connect={connect} readOnly={readOnly} test={test} waitingAt={waitingAt} issues={issues} addAt={(type, from, port) => add(type, { from, port })} />
        <aside className="b-side">
          {showTest ? <TestPanel g={g} onRun={setTest} result={test} /> : selected
            ? <Inspector key={selected.id} n={selected} g={g} trigger={draft.trigger} readOnly={readOnly}
                setNode={setNode} setTrigger={t => update(d => ({ ...d, trigger: t }))} connect={connect} remove={remove}
                issues={issues.filter(i => i.node_id === selected.id)} />
            : <Checks issues={issues} g={g} onPick={setSel} onRemove={readOnly ? undefined : remove} />}
        </aside>
      </div>
    </div>
  );
}

type CondNode = Extract<FlowNode, { type: 'condition' }>;
const CONDITION_PICKS: { label: string; needs?: string; c: Pick<CondNode, 'subject' | 'field' | 'op' | 'value'> }[] = [
  { label: 'They said yes', c: { subject: 'answer', field: '', op: 'contains', value: 'yes' } },
  { label: 'They said no', c: { subject: 'answer', field: '', op: 'contains', value: 'no' } },
  { label: 'Budget over $800', needs: 'budget', c: { subject: 'field', field: 'budget', op: 'gt', value: '800' } },
  { label: 'No email yet', needs: 'email', c: { subject: 'field', field: 'email', op: 'is_empty', value: '' } },
  { label: 'Follows you', c: { subject: 'follower', field: '', op: 'contains', value: '' } },
  { label: 'Tagged "hot"', c: { subject: 'tag', field: '', op: 'contains', value: 'hot' } },
];
function conditionSentence(n: CondNode, fields: { key: string; label: string }[]): string {
  if (n.subject === 'follower') return 'they follow your account';
  if (n.subject === 'tag') return n.value ? `they have the tag "${n.value}"` : 'they have the tag you type below';
  const what = n.subject === 'answer' ? 'their last answer' : `their ${fields.find(f => f.key === n.field)?.label ?? 'field (pick one below)'}`;
  if (n.op === 'is_empty') return `${what} is empty`;
  if (n.op === 'gt') return `${what} is more than ${n.value || '…'}`;
  return `${what} ${n.op === 'equals' ? 'is exactly' : 'contains'} "${n.value || '…'}"`;
}

const STEP_TYPES = ['message', 'ask', 'condition', 'wait', 'tag', 'deal', 'assign', 'set_field', 'task', 'handoff', 'booking_link', 'integration', 'private_reply'] as const;
const SEND_BLOCKED = 'After a private reply Instagram blocks more messages until they write back, so message steps are off here. Put your question in the private reply.';

function Canvas({ g, trigger, sel, setSel, setNode, connect, readOnly, test, waitingAt, issues, addAt }: {
  g: FlowGraph; trigger: Trigger; sel: ID | null; setSel: (id: ID | null) => void; setNode: (n: FlowNode) => void;
  connect: (from: ID, port: Port, to: ID | null) => void; readOnly: boolean; test: DryRun | null; waitingAt: Map<ID, number>; issues: ReturnType<typeof validate>;
  addAt: (type: FlowNode['type'], from: ID, port: Port) => void;
}) {
  const [menu, setMenu] = useState<{ from: ID; port: Port } | null>(null);
  const plane = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Open with the trigger in view, not the top-left corner of the plane.
    const t = g.nodes.find(n => n.type === 'trigger'); const el = scroller.current;
    if (t && el) el.scrollLeft = Math.max(0, t.x + W / 2 - el.clientWidth / 2);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [drag, setDrag] = useState<{ id: ID; dx: number; dy: number; moved: boolean } | null>(null);
  const [link, setLink] = useState<{ from: ID; port: Port; x: number; y: number } | null>(null);
  const { posts, stages } = useBoot();
  const stageName = (sid: ID) => stages.find(s => s.id === sid)?.name;
  const local = (e: { clientX: number; clientY: number }) => { const r = plane.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  useEffect(() => {
    if (!drag && !link) return;
    const move = (e: PointerEvent) => {
      const p = local(e);
      if (drag) { const n = g.nodes.find(x => x.id === drag.id); if (!n) return; const nx = Math.max(0, Math.round((p.x - drag.dx) / 10) * 10), ny = Math.max(0, Math.round((p.y - drag.dy) / 10) * 10); if (nx !== n.x || ny !== n.y) { setNode({ ...n, x: nx, y: ny }); drag.moved = true; } }
      if (link) setLink({ ...link, x: p.x, y: p.y });
    };
    const up = (e: PointerEvent) => {
      if (link) {
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]') as HTMLElement | null;
        const to = el?.dataset.node;
        if (to && to !== link.from && g.nodes.find(n => n.id === to)?.type !== 'trigger') connect(link.from, link.port, to);
      }
      setDrag(null); setLink(null);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  });
  const w = Math.max(900, ...g.nodes.map(n => n.x + W + 200));
  const h = Math.max(600, ...g.nodes.map(n => n.y + H + 200));
  const onPath = new Set(test?.path ?? []); const onEdge = new Set(test?.edges ?? []);
  const bad = new Set(issues.filter(i => i.level === 'error').map(i => i.node_id));
  const startDrag = (e: RPointerEvent, n: FlowNode) => {
    setSel(n.id);
    if (readOnly || (e.target as HTMLElement).closest('.port')) return;
    const p = local(e); setDrag({ id: n.id, dx: p.x - n.x, dy: p.y - n.y, moved: false });
  };
  return (
    <div className="b-canvas" ref={scroller} onPointerDown={e => { if (e.target === e.currentTarget || e.target === plane.current) setSel(null); }}>
      <div className="b-plane" ref={plane} style={{ width: w, height: h }}>
        <svg className="b-edges" width={w} height={h} aria-hidden>
          <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor" /></marker></defs>
          {g.edges.map((e: FlowEdge) => {
            const a = g.nodes.find(n => n.id === e.from), b = g.nodes.find(n => n.id === e.to);
            if (!a || !b) return null;
            const s = portXY(a, e.port); const tx = b.x + W / 2, ty = b.y;
            return (
              <g key={e.id} className={`edge ${onEdge.has(e.id) ? 'hot' : ''} ${e.port}`}>
                <path d={curve(s.x, s.y, tx, ty)} markerEnd="url(#arr)" />
              </g>
            );
          })}
          {link && (() => { const a = g.nodes.find(n => n.id === link.from)!; const s = portXY(a, link.port); return <path className="edge-draft" d={curve(s.x, s.y, link.x, link.y)} />; })()}
        </svg>
        {g.nodes.map(n => (
          <div key={n.id} data-node={n.id} role="button" tabIndex={0} aria-pressed={sel === n.id} aria-label={`${n.type === 'trigger' ? 'Trigger' : NODE_LABEL[n.type]} step`}
            className={`node n-${n.type} ${sel === n.id ? 'sel' : ''} ${onPath.has(n.id) ? 'hot' : ''} ${test && !onPath.has(n.id) ? 'dim' : ''} ${bad.has(n.id) ? 'bad' : ''} ${test?.stoppedAt === n.id ? 'stop' : ''}`}
            style={{ left: n.x, top: n.y, width: W, height: H }}
            onPointerDown={e => startDrag(e, n)} onKeyDown={e => { if (e.key === 'Enter') setSel(n.id); }}>
            <div className="node-k"><span className="dot" />{n.type === 'trigger' ? 'When' : NODE_LABEL[n.type]}{waitingAt.get(n.id) ? <span className="node-wait">{waitingAt.get(n.id)} waiting</span> : null}</div>
            <div className="node-b">{n.type === 'trigger' ? describeTrigger(trigger, posts, stages) : describeNode(n, stageName) || <em className="muted">Click to set up</em>}</div>
            {PORTS[n.type].map(p => { const pt = portXY(n, p); return (
              <span key={p} className={`port p-${p}`} style={{ left: pt.x - n.x - 7 }} title={`${PORT_LABEL[p]}: drag to the next step`}
                onPointerDown={e => { if (readOnly) return; e.stopPropagation(); const q = local(e); setSel(n.id); setLink({ from: n.id, port: p, x: q.x, y: q.y }); }}>
                {PORTS[n.type].length > 1 && <i>{PORT_LABEL[p]}</i>}
              </span>
            ); })}
          </div>
        ))}
        {!readOnly && !test && g.nodes.flatMap(n => PORTS[n.type].filter(p => !g.edges.some(e => e.from === n.id && e.port === p)).map(p => {
          const pt = portXY(n, p); const open = menu?.from === n.id && menu.port === p;
          const blocked = afterPrivateReply(g, trigger, n.id);
          const label = PORTS[n.type].length > 1 ? `Add a step for "${PORT_LABEL[p]}"` : 'Add next step';
          return (
            <div key={`${n.id}:${p}`} className="b-add" style={{ left: pt.x - 15, top: n.y + H + (PORTS[n.type].length > 1 ? 26 : 16) }}>
              <button type="button" className="b-add-btn" aria-label={`${label} after ${n.type === 'trigger' ? 'the trigger' : NODE_LABEL[n.type]}`} aria-expanded={open} title={label}
                onPointerDown={e => e.stopPropagation()} onClick={() => setMenu(open ? null : { from: n.id, port: p })}>+</button>
              {open && (
                <div className="b-add-menu" role="menu" onPointerDown={e => e.stopPropagation()}>
                  <span className="small muted">{label}</span>
                  {STEP_TYPES.filter(t => t !== 'private_reply' || trigger.type === 'comment.received').map(t => (
                    <button key={t} role="menuitem" className={`pal pal-${t}`} disabled={blocked && isSendStep(t)} title={blocked && isSendStep(t) ? SEND_BLOCKED : undefined}
                      onClick={() => { setMenu(null); addAt(t, n.id, p); }}><span className="dot" />{NODE_LABEL[t]}</button>
                  ))}
                  {blocked && <p className="small muted pal-note">{SEND_BLOCKED}</p>}
                </div>
              )}
            </div>
          );
        }))}
      </div>
    </div>
  );
}

function Inspector({ n, g, trigger, readOnly, setNode, setTrigger, connect, remove, issues }: {
  n: FlowNode; g: FlowGraph; trigger: Trigger; readOnly: boolean; setNode: (n: FlowNode) => void; setTrigger: (t: Trigger) => void;
  connect: (from: ID, port: Port, to: ID | null) => void; remove: (id: ID) => void; issues: ReturnType<typeof validate>;
}) {
  const { posts, stages, fields, users } = useBoot();
  const quizList = useQuizNames();
  const stageName = (sid: ID) => stages.find(s => s.id === sid)?.name;
  const others = g.nodes.filter(x => x.id !== n.id && x.type !== 'trigger');
  const txt = (label: string, value: string, on: (v: string) => void, area = false) => (
    <label className="fld">{label}{area ? <textarea rows={3} value={value} readOnly={readOnly} onChange={e => on(e.target.value)} /> : <input value={value} readOnly={readOnly} onChange={e => on(e.target.value)} />}</label>
  );
  const num = (label: string, value: number, on: (v: number) => void) => (
    <label className="fld">{label}<input type="number" min={0} value={value} readOnly={readOnly} onChange={e => on(Math.max(0, Number(e.target.value)))} /></label>
  );
  const fieldOpts = fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>);
  let body;
  switch (n.type) {
    case 'trigger': body = (
      <>
        <label className="fld">Starts when<select value={trigger.type} disabled={readOnly} onChange={e => setTrigger(blankTrigger(e.target.value as Trigger['type']))}>
          {Object.entries(TRIGGER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {trigger.type === 'comment.received' && <label className="fld">On post<select value={trigger.post_id ?? ''} disabled={readOnly} onChange={e => setTrigger({ ...trigger, post_id: e.target.value || null })}><option value="">Any post</option>{posts.map(p => <option key={p.id} value={p.id}>{p.caption.slice(0, 40)}</option>)}</select></label>}
        {trigger.type === 'message.received' && <label className="fld">Kind<select value={trigger.kind ?? ''} disabled={readOnly} onChange={e => setTrigger({ ...trigger, kind: (e.target.value || undefined) as 'story_reply' | undefined })}><option value="">Any DM</option><option value="story_reply">Story replies only</option></select></label>}
        {trigger.type === 'ad.click' && txt('Ad ID (blank for any ad)', trigger.ad_id ?? '', v => setTrigger({ ...trigger, ad_id: v || null }))}
        {trigger.type === 'bio.dm' && txt('Link ref (blank for any)', trigger.ref ?? '', v => setTrigger({ ...trigger, ref: v || null }))}
        {trigger.type === 'window.closing' && num('Hours left', trigger.hours_left, v => setTrigger({ ...trigger, hours_left: v }))}
        {trigger.type === 'stage.entered' && <label className="fld">Stage<select value={trigger.stage_id ?? ''} disabled={readOnly} onChange={e => setTrigger({ ...trigger, stage_id: e.target.value || null })}><option value="">Any stage</option>{stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {trigger.type === 'stage.entered' && <p className="small muted">Fires when a deal is created in or moved to this stage, by a person, a flow or a form. Messages only send if they wrote in the last 24 hours.</p>}
        {trigger.type === 'no_reply' && num('Hours since your last message', trigger.hours, v => setTrigger({ ...trigger, hours: Math.min(23, Math.max(1, v)) }))}
        {trigger.type === 'no_reply' && <p className="small muted">Runs once per message of theirs, and only while the 24h window is open, so the nudge can still be delivered. Keep it under 24.</p>}
        {trigger.type === 'date.field' && <label className="fld">Date field<select value={trigger.field} disabled={readOnly} onChange={e => setTrigger({ ...trigger, field: e.target.value })}>{fields.filter(f => f.type === 'date').map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>}
        {trigger.type === 'date.field' && <label className="fld">When<span className="row gap-sm"><input type="number" aria-label="Days" min={0} value={Math.round(Math.abs(trigger.offset_h) / 24)} readOnly={readOnly} onChange={e => setTrigger({ ...trigger, offset_h: Math.sign(trigger.offset_h || -1) * Math.max(0, Number(e.target.value)) * 24 })} /><select aria-label="Before or after" value={trigger.offset_h < 0 ? 'before' : 'after'} disabled={readOnly} onChange={e => setTrigger({ ...trigger, offset_h: (e.target.value === 'before' ? -1 : 1) * Math.abs(trigger.offset_h) })}><option value="before">days before</option><option value="after">days after</option></select></span></label>}
        {trigger.type === 'quiz.completed' && <label className="fld">Quiz<select value={trigger.quiz_id ?? ''} disabled={readOnly} onChange={e => setTrigger({ ...trigger, quiz_id: e.target.value || null, outcome_id: null })}><option value="">Any quiz</option>{(quizList ?? []).map(r => <option key={r.quiz.id} value={r.quiz.id}>{r.quiz.name}</option>)}</select></label>}
        {trigger.type === 'quiz.completed' && trigger.quiz_id && <label className="fld">Result<select value={trigger.outcome_id ?? ''} disabled={readOnly} onChange={e => setTrigger({ ...trigger, outcome_id: e.target.value || null })}><option value="">Any result</option>{(quizList ?? []).find(r => r.quiz.id === trigger.quiz_id)?.quiz.outcomes.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label>}
        {trigger.type === 'quiz.completed' && <p className="small muted">Fires after they enter their email. Most quiz takers have never messaged you, so Instagram messages only send if they wrote in the last 24 hours. Tags, deals, follow-ups and integrations always run.</p>}
        {trigger.type === 'date.field' && <p className="small muted">Runs once per contact when that moment passes. Messages only go out if they wrote in the last 24 hours, so pair them with a follow-up for your team.</p>}
        {trigger.type !== 'stage.entered' && trigger.type !== 'no_reply' && trigger.type !== 'date.field' && trigger.type !== 'quiz.completed' && txt('Only if the text contains (comma separated, blank for any)', trigger.keywords.join(', '), v => setTrigger({ ...trigger, keywords: v.split(',').map(s => s.trim()).filter(Boolean) }))}
      </>
    ); break;
    case 'message': case 'private_reply': case 'handoff': case 'booking_link':
      body = <>{txt(n.type === 'handoff' ? 'Task for the team' : n.type === 'booking_link' ? 'Text before the Calendly link' : 'Message', n.text, v => setNode({ ...n, text: v }), true)}
        {n.type === 'message' && <p className="small muted">Sent only while the 24h reply window is open.</p>}
        {n.type === 'private_reply' && <p className="small muted">Instagram allows one private reply per comment, within 7 days. They must reply before you can send anything else.</p>}
        {n.type === 'handoff' && <p className="small muted">Creates a follow-up for the contact's owner and pauses the AI agent in this conversation.</p>}</>; break;
    case 'ask': body = (
      <>
        {txt('Question', n.question, v => setNode({ ...n, question: v }), true)}
        <label className="fld">Save the answer to<select value={n.save_to} disabled={readOnly} onChange={e => setNode({ ...n, save_to: e.target.value })}>{fieldOpts}</select></label>
        <label className="fld">Check the answer<select value={n.validate} disabled={readOnly} onChange={e => setNode({ ...n, validate: e.target.value as 'any' })}><option value="any">Accept anything</option><option value="email">Must be an email</option><option value="phone">Must be a phone number</option></select></label>
        {n.validate !== 'any' && txt('If it fails, reply', n.retry_text, v => setNode({ ...n, retry_text: v }))}
        <label className="fld">If no answer after (hours, blank waits forever)<input type="number" min={1} value={n.timeout_h ?? ''} readOnly={readOnly} onChange={e => setNode({ ...n, timeout_h: e.target.value ? Math.max(1, Number(e.target.value)) : null })} /></label>
      </>
    ); break;
    case 'condition': body = (
      <>
        {!readOnly && <div className="cond-quick">
          <span className="small muted">Quick picks</span>
          <div className="chips">
            {CONDITION_PICKS.filter(q => !q.needs || fields.some(f => f.key === q.needs)).map(q => {
              const on = n.subject === q.c.subject && n.op === q.c.op && n.value === q.c.value && n.field === q.c.field;
              return <button key={q.label} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setNode({ ...n, ...q.c })}>{q.label}</button>;
            })}
          </div>
        </div>}
        <p className="cond-sentence"><strong>Yes</strong> when {conditionSentence(n, fields)}. Otherwise <strong>No</strong>.</p>
        <label className="fld">Check<select value={n.subject} disabled={readOnly} onChange={e => setNode({ ...n, subject: e.target.value as 'answer', op: e.target.value === 'tag' ? 'contains' : n.op })}><option value="answer">Their last answer</option><option value="field">A contact field</option><option value="tag">A tag</option><option value="follower">They follow your account</option></select></label>
        {n.subject === 'follower' && <p className="small muted">Uses Instagram's follower check, so you can keep an offer for followers. Yes means they follow you.</p>}
        {n.subject === 'field' && <label className="fld">Field<select value={n.field} disabled={readOnly} onChange={e => setNode({ ...n, field: e.target.value })}><option value="">Pick a field</option>{fieldOpts}</select></label>}
        {n.subject !== 'tag' && n.subject !== 'follower' && <label className="fld">Rule<select value={n.op} disabled={readOnly} onChange={e => setNode({ ...n, op: e.target.value as 'contains' })}><option value="contains">contains</option><option value="equals">equals</option><option value="is_empty">is empty</option><option value="gt">is more than</option></select></label>}
        {n.op !== 'is_empty' && n.subject !== 'follower' && txt(n.subject === 'tag' ? 'Has the tag' : 'Value', n.value, v => setNode({ ...n, value: v }))}
      </>
    ); break;
    case 'tag': body = txt('Tag', n.tag, v => setNode({ ...n, tag: v.toLowerCase().replace(/\s+/g, '-') })); break;
    case 'deal': body = <>{txt('Deal title', n.title, v => setNode({ ...n, title: v }))}<label className="fld">Stage<select value={n.stage_id} disabled={readOnly} onChange={e => setNode({ ...n, stage_id: e.target.value })}>{stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label><p className="small muted">Moves their open deal if they have one.</p></>; break;
    case 'task': body = <>{txt('Follow-up', n.title, v => setNode({ ...n, title: v }))}{num('Due in (hours)', n.in_hours, v => setNode({ ...n, in_hours: v }))}</>; break;
    case 'wait': body = <>{num('Wait (hours)', n.hours, v => setNode({ ...n, hours: Math.max(1, v) }))}<p className="small muted">The flow pauses, then carries on. If they write in the meantime, the AI agent or your team answers as usual.</p></>; break;
    case 'assign': body = <><label className="fld">Assign to<select value={n.mode === 'round_robin' ? '' : n.user_id ?? ''} disabled={readOnly} onChange={e => setNode({ ...n, mode: e.target.value ? 'user' : 'round_robin', user_id: e.target.value || null })}><option value="">Next person in the round robin</option>{users.filter(u => u.status === 'active').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label><p className="small muted">Sets the owner of the contact and the conversation.</p></>; break;
    case 'set_field': body = <><label className="fld">Field<select value={n.field} disabled={readOnly} onChange={e => setNode({ ...n, field: e.target.value })}>{fieldOpts}</select></label>{txt('Value', n.value, v => setNode({ ...n, value: v }))}</>; break;
    case 'integration': body = <><label className="fld">Send to<select value={n.target} disabled={readOnly} onChange={e => setNode({ ...n, target: e.target.value as 'slack' })}><option value="slack">Slack</option><option value="sheets">Google Sheets</option><option value="zapier">Zapier</option><option value="make">Make</option><option value="webhook">Your webhooks</option></select></label>{txt('Note', n.note, v => setNode({ ...n, note: v }))}</>; break;
  }
  return (
    <div className="insp">
      <div className="row"><strong className="grow">{n.type === 'trigger' ? 'Trigger' : NODE_LABEL[n.type]}</strong>{!readOnly && n.type !== 'trigger' && <Btn size="sm" kind="danger" onClick={() => remove(n.id)}>Delete step</Btn>}</div>
      {issues.map((i, k) => <p key={k} className={`issue ${i.level}`}>{i.text}</p>)}
      {body}
      <h4>Next steps</h4>
      {PORTS[n.type].map(p => {
        const e = g.edges.find(x => x.from === n.id && x.port === p);
        return (
          <label key={p} className="fld">{PORT_LABEL[p]}
            <select aria-label={`${PORT_LABEL[p]} goes to`} value={e?.to ?? ''} disabled={readOnly} onChange={ev => connect(n.id, p, ev.target.value || null)}>
              <option value="">End the flow</option>
              {others.map(o => <option key={o.id} value={o.id}>{NODE_LABEL[o.type]}: {(describeNode(o, stageName) || '').slice(0, 34)}</option>)}
            </select>
          </label>
        );
      })}
      {!readOnly && <p className="small muted">Tip: tap + under a step to add the next one. To join two existing steps, pick it under Next steps or drag from a dot onto the other step.</p>}
    </div>
  );
}

function Checks({ issues, g, onPick, onRemove }: { issues: ReturnType<typeof validate>; g: FlowGraph; onPick: (id: ID) => void; onRemove?: (id: ID) => void }) {
  return (
    <div className="insp">
      <strong>Checks</strong>
      {issues.length === 0 && <p className="issue ok">This flow follows Instagram's messaging rules and every step is connected.</p>}
      {issues.map((i, k) => {
        const loose = /isn't connected, so it never runs/.test(i.text);
        return (
          <div key={k} className="issue-row">
            <button className={`issue ${i.level}`} onClick={() => i.node_id && onPick(i.node_id)} disabled={!i.node_id}>
              {i.node_id && <strong>{NODE_LABEL[g.nodes.find(n => n.id === i.node_id)?.type ?? 'trigger']}: </strong>}{i.text}
              {i.node_id && !loose && <span className="issue-go"> Fix it ›</span>}
            </button>
            {/Connect the trigger/.test(i.text) && <p className="small muted">Tap the + under the trigger to add the first step.</p>}
            {loose && i.node_id && onRemove && <div className="row gap-sm"><Btn size="sm" onClick={() => onPick(i.node_id!)}>Connect it</Btn><Btn size="sm" kind="ghost" onClick={() => onRemove(i.node_id!)}>Remove it</Btn></div>}
          </div>
        );
      })}
      <p className="small muted">Select a step to edit it. Tap + under a step to add the next one.</p>
    </div>
  );
}

const QUICK_TESTS: [string, (n: Extract<FlowNode, { type: 'ask' }>) => string][] = [
  ['They answer "yes"', n => n.validate === 'email' ? 'priya@example.com' : n.validate === 'phone' ? '+1 555 0100' : 'yes'],
  ['They answer "no"', n => n.validate === 'email' ? 'priya@example.com' : n.validate === 'phone' ? '+1 555 0100' : 'no'],
  ['They never answer', () => ''],
];

function TestPanel({ g, onRun, result }: { g: FlowGraph; onRun: (r: DryRun) => void; result: DryRun | null }) {
  const asks = g.nodes.filter(n => n.type === 'ask').length;
  const [answers, setAnswers] = useState(asks ? 'priya@example.com\nyes' : '');
  const [tags, setTags] = useState('');
  const [fieldsTxt, setFieldsTxt] = useState('');
  const [follows, setFollows] = useState(true);
  const run = () => {
    const fields = Object.fromEntries(fieldsTxt.split('\n').map(l => l.split('=').map(s => s.trim())).filter(p => p.length === 2 && p[0]));
    onRun(dryRun(g, { answers: answers.split('\n').map(s => s.trim()).filter(Boolean), tags: tags.split(',').map(s => s.trim()).filter(Boolean), fields, follows }));
  };
  return (
    <div className="insp">
      <strong>Test run</strong>
      <p className="small muted">Walks the flow with pretend answers. Nothing is sent and no contact changes.</p>
      {asks > 0 && <div className="test-quick">
        <span className="small">Try a quick scenario:</span>
        <div className="row gap-sm wrap">
          {QUICK_TESTS.map(([label, fill]) => <Btn key={label} size="sm" onClick={() => { const a = g.nodes.filter(n => n.type === 'ask').map(n => fill(n as Extract<FlowNode, { type: 'ask' }>)).filter(Boolean); setAnswers(a.join('\n')); onRun(dryRun(g, { answers: a, tags: [], fields: {}, follows })); }}>{label}</Btn>)}
        </div>
      </div>}
      <label className="fld">Their answers, one per line{asks ? ` (${asks} question${asks > 1 ? 's' : ''})` : ''}<textarea aria-label="Test answers" rows={3} value={answers} onChange={e => setAnswers(e.target.value)} /></label>
      <label className="fld">Tags they already have<input aria-label="Test tags" value={tags} onChange={e => setTags(e.target.value)} placeholder="hot, wedding" /></label>
      <label className="check"><input type="checkbox" checked={follows} onChange={() => setFollows(f => !f)} /> They follow your account</label>
      <label className="fld">Fields they already have (key = value)<textarea aria-label="Test fields" rows={2} value={fieldsTxt} onChange={e => setFieldsTxt(e.target.value)} placeholder="budget = 1500" /></label>
      <Btn kind="primary" size="sm" onClick={run}>Run test</Btn>
      {result && <ol className="test-log" aria-label="Test result">{result.log.map((l, i) => <li key={i}>{l}</li>)}</ol>}
    </div>
  );
}

export type { Automation };

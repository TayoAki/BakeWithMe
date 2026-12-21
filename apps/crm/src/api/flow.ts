// Pure helpers for visual flows: ports, validation and a dry-run traversal.
// The mock's engine and the builder share these, and so would the real backend.
import type { FlowEdge, FlowGraph, FlowNode, ID, Integration, Port, Trigger } from './types';

export const PORTS: Record<FlowNode['type'], Port[]> = {
  trigger: ['next'], message: ['next'], private_reply: ['next'], ask: ['answered', 'timeout'], condition: ['yes', 'no'],
  tag: ['next'], deal: ['next'], task: ['next'], wait: ['next'], handoff: ['next'], booking_link: ['next'], integration: ['next'], assign: ['next'], set_field: ['next'],
};
export const PORT_LABEL: Record<Port, string> = { next: 'Then', yes: 'Yes', no: 'No', answered: 'Answered', timeout: 'No answer' };
export const NODE_LABEL: Record<FlowNode['type'], string> = {
  trigger: 'Trigger', message: 'Send message', private_reply: 'Private reply', ask: 'Ask a question', condition: 'Condition',
  tag: 'Add tag', deal: 'Add or move deal', task: 'Create follow-up', wait: 'Wait', handoff: 'Hand off to team',
  booking_link: 'Send booking link', integration: 'Send to app', assign: 'Assign to', set_field: 'Set a field',
};
const SENDS = new Set<FlowNode['type']>(['message', 'ask', 'booking_link']);

export const edgeFrom = (g: FlowGraph, from: ID, port: Port): FlowEdge | undefined => g.edges.find(e => e.from === from && e.port === port);
export const nextOf = (g: FlowGraph, from: ID, port: Port): FlowNode | undefined => {
  const e = edgeFrom(g, from, port); return e ? g.nodes.find(n => n.id === e.to) : undefined;
};

export interface Ctx { answer: string | null; fields: Record<string, string>; tags: string[]; follows?: boolean }
export function evalCondition(n: Extract<FlowNode, { type: 'condition' }>, ctx: Ctx): boolean {
  const v = n.value.trim().toLowerCase();
  if (n.subject === 'follower') return !!ctx.follows;
  if (n.subject === 'tag') {
    const has = ctx.tags.some(t => t.toLowerCase() === v);
    return n.op === 'is_empty' ? ctx.tags.length === 0 : has;
  }
  const raw = (n.subject === 'answer' ? ctx.answer : ctx.fields[n.field]) ?? '';
  const s = raw.trim().toLowerCase();
  switch (n.op) {
    case 'contains': return s.includes(v);
    case 'equals': return s === v;
    case 'is_empty': return s === '';
    case 'gt': return Number(s) > Number(v);
  }
}

export interface Issue { node_id: ID | null; level: 'error' | 'warning'; text: string }
export function validate(g: FlowGraph, trigger: Trigger, integrations: Integration[] = []): Issue[] {
  const out: Issue[] = [];
  const triggers = g.nodes.filter(n => n.type === 'trigger');
  if (triggers.length !== 1) out.push({ node_id: null, level: 'error', text: 'A flow needs exactly one trigger.' });
  const ids = new Set(g.nodes.map(n => n.id));
  for (const e of g.edges) if (!ids.has(e.from) || !ids.has(e.to)) out.push({ node_id: e.from, level: 'error', text: 'A connection points at a step that no longer exists.' });
  // Cycles would let a flow message someone forever.
  const state = new Map<ID, 1 | 2>();
  const dfs = (id: ID): boolean => {
    state.set(id, 1);
    for (const e of g.edges.filter(x => x.from === id)) {
      const s = state.get(e.to);
      if (s === 1) return true;
      if (!s && dfs(e.to)) return true;
    }
    state.set(id, 2); return false;
  };
  if (triggers[0] && dfs(triggers[0].id)) out.push({ node_id: null, level: 'error', text: 'The flow loops back on itself. Loops could message someone forever, so remove the connection that goes back up.' });
  const reach = new Set<ID>(); const stack = triggers.map(t => t.id);
  while (stack.length) { const id = stack.pop()!; if (reach.has(id)) continue; reach.add(id); g.edges.filter(e => e.from === id).forEach(e => stack.push(e.to)); }
  if (triggers[0] && !g.edges.some(e => e.from === triggers[0].id)) out.push({ node_id: triggers[0].id, level: 'error', text: 'Connect the trigger to a first step.' });
  const connected = (p: Integration['provider']) => integrations.find(i => i.provider === p)?.status === 'connected';
  for (const n of g.nodes) {
    if (!reach.has(n.id)) out.push({ node_id: n.id, level: 'warning', text: `"${NODE_LABEL[n.type]}" isn't connected, so it never runs.` });
    if ((n.type === 'message' || n.type === 'private_reply' || n.type === 'handoff') && !n.text.trim()) out.push({ node_id: n.id, level: 'error', text: `${NODE_LABEL[n.type]} has no text.` });
    if (n.type === 'ask' && (!n.question.trim() || !n.save_to)) out.push({ node_id: n.id, level: 'error', text: 'The question needs text and a field to save the answer to.' });
    if (n.type === 'tag' && !n.tag.trim()) out.push({ node_id: n.id, level: 'error', text: 'Add tag needs a tag name.' });
    if (n.type === 'set_field' && !n.field) out.push({ node_id: n.id, level: 'error', text: 'Pick the field to set.' });
    if (n.type === 'assign' && n.mode === 'user' && !n.user_id) out.push({ node_id: n.id, level: 'error', text: 'Pick who to assign.' });
    if (n.type === 'condition' && n.subject === 'field' && !n.field) out.push({ node_id: n.id, level: 'error', text: 'Pick the field this condition checks.' });
    if (n.type === 'private_reply' && trigger.type !== 'comment.received') out.push({ node_id: n.id, level: 'error', text: 'Private replies only work when the flow starts from a comment.' });
    if (n.type === 'booking_link' && !connected('calendly')) out.push({ node_id: n.id, level: 'warning', text: 'Calendly isn\'t connected, so this step will be skipped.' });
    if (n.type === 'integration' && n.target !== 'webhook' && !connected(n.target)) out.push({ node_id: n.id, level: 'warning', text: `${n.target[0].toUpperCase() + n.target.slice(1)} isn't connected, so this step will be skipped.` });
    if (n.type === 'wait' && n.hours >= 24 && g.edges.some(e => e.from === n.id && SENDS.has(g.nodes.find(x => x.id === e.to)?.type ?? 'tag')))
      out.push({ node_id: n.id, level: 'warning', text: 'After a wait of 24 hours or more the reply window may be closed. Messages after it are skipped unless they wrote back.' });
  }
  // Instagram allows one private reply to a comment, then nothing until they write back.
  if (trigger.type === 'comment.received') {
    for (const pr of g.nodes.filter(n => n.type === 'private_reply')) {
      const seen = new Set<ID>(); const st = [pr.id];
      while (st.length) {
        const id = st.pop()!;
        for (const e of g.edges.filter(x => x.from === id)) {
          if (seen.has(e.to)) continue; seen.add(e.to);
          const t = g.nodes.find(x => x.id === e.to);
          if (!t) continue;
          if (SENDS.has(t.type)) { out.push({ node_id: t.id, level: 'error', text: 'After a private reply, Instagram blocks further messages until they write back. Ask your question in the private reply, then use a "DM received" flow for the rest.' }); continue; }
          st.push(t.id);
        }
      }
    }
    if (!g.nodes.some(n => n.type === 'private_reply')) out.push({ node_id: null, level: 'warning', text: 'Comment flows usually start with a private reply. Without one, this flow can only tag and track the commenter.' });
  } else if (g.nodes.some(n => n.type === 'private_reply')) {
    // covered per node above
  }
  return out;
}

export interface DryRun { path: ID[]; edges: ID[]; log: string[]; stoppedAt: ID | null }
// A test run: walks the graph with scripted answers and no side effects.
export function dryRun(g: FlowGraph, script: { answers: string[]; fields: Record<string, string>; tags: string[]; follows?: boolean }): DryRun {
  const start = g.nodes.find(n => n.type === 'trigger');
  const res: DryRun = { path: [], edges: [], log: [], stoppedAt: null };
  if (!start) { res.log.push('No trigger.'); return res; }
  const ctx: Ctx = { answer: null, fields: { ...script.fields }, tags: [...script.tags], follows: script.follows };
  const answers = [...script.answers];
  let cur: FlowNode = start; res.path.push(cur.id); res.log.push('Trigger fired.');
  for (let guard = 0; guard < 200; guard++) {
    let port: Port = 'next';
    switch (cur.type) {
      case 'message': res.log.push(`Sends "${cur.text}"`); break;
      case 'private_reply': res.log.push(`Replies privately to the comment: "${cur.text}"`); break;
      case 'booking_link': res.log.push(`Sends the booking link: "${cur.text}"`); break;
      case 'ask': {
        res.log.push(`Asks "${cur.question}"`);
        const a = answers.shift();
        if (a === undefined) {
          if (cur.timeout_h && edgeFrom(g, cur.id, 'timeout')) { port = 'timeout'; res.log.push(`No answer within ${cur.timeout_h}h.`); }
          else { res.log.push('Waits for their answer. Add an answer above to keep going.'); res.stoppedAt = cur.id; return res; }
        } else { ctx.answer = a; ctx.fields[cur.save_to] = a; port = 'answered'; res.log.push(`They answer "${a}" and it is saved to ${cur.save_to.replace('_', ' ')}.`); }
        break;
      }
      case 'condition': { const ok = evalCondition(cur, ctx); port = ok ? 'yes' : 'no'; res.log.push(`Condition is ${ok ? 'true' : 'false'}.`); break; }
      case 'tag': ctx.tags.push(cur.tag); res.log.push(`Tags "${cur.tag}"`); break;
      case 'deal': res.log.push(`Adds or moves the deal "${cur.title}"`); break;
      case 'task': res.log.push(`Creates the follow-up "${cur.title}"`); break;
      case 'wait': res.log.push(`Waits ${cur.hours}h.`); break;
      case 'handoff': res.log.push(`Hands off to the team: "${cur.text}"`); break;
      case 'integration': res.log.push(`Sends to ${cur.target}: ${cur.note}`); break;
      case 'assign': res.log.push(cur.mode === 'round_robin' ? 'Assigns the next person in the round robin.' : 'Assigns the chosen teammate.'); break;
      case 'set_field': ctx.fields[cur.field] = cur.value; res.log.push(`Sets ${cur.field.replace('_', ' ')} to "${cur.value}"`); break;
    }
    const e = edgeFrom(g, cur.id, port);
    const nx = e && g.nodes.find(n => n.id === e.to);
    if (!e || !nx) { res.log.push('Flow ends.'); return res; }
    if (res.path.includes(nx.id)) { res.log.push('Stopped: the flow loops.'); return res; }
    res.edges.push(e.id); res.path.push(nx.id); cur = nx;
  }
  return res;
}

export function describeNode(n: FlowNode, stageName: (id: ID) => string | undefined): string {
  switch (n.type) {
    case 'trigger': return '';
    case 'message': case 'private_reply': case 'booking_link': case 'handoff': return n.text;
    case 'ask': return `${n.question} → ${n.save_to.replace('_', ' ')}${n.validate !== 'any' ? ` (${n.validate})` : ''}`;
    case 'condition': return n.subject === 'follower' ? 'Follows your account' : n.subject === 'tag' ? `Has tag "${n.value}"` : `${n.subject === 'answer' ? 'Last answer' : n.field.replace('_', ' ')} ${n.op === 'is_empty' ? 'is empty' : n.op === 'gt' ? `> ${n.value}` : `${n.op} "${n.value}"`}`;
    case 'tag': return n.tag;
    case 'deal': return `${n.title} in ${stageName(n.stage_id) ?? '?'}`;
    case 'task': return `${n.title}, due in ${n.in_hours}h`;
    case 'wait': return `${n.hours} hour${n.hours === 1 ? '' : 's'}`;
    case 'integration': return `${n.target}: ${n.note}`;
    case 'assign': return n.mode === 'round_robin' ? 'Next person in the round robin' : 'A chosen teammate';
    case 'set_field': return `${n.field.replace('_', ' ')} = ${n.value}`;
  }
}

/** True when a step hangs below a private reply in a comment flow, where Instagram blocks further messages. */
export function afterPrivateReply(g: FlowGraph, trigger: Trigger, nodeId: ID): boolean {
  if (trigger.type !== 'comment.received') return false;
  const parents = new Map<ID, ID[]>();
  for (const e of g.edges) parents.set(e.to, [...(parents.get(e.to) ?? []), e.from]);
  const seen = new Set<ID>(); const st = [nodeId];
  while (st.length) {
    const id = st.pop()!; if (seen.has(id)) continue; seen.add(id);
    if (g.nodes.find(n => n.id === id)?.type === 'private_reply') return true;
    st.push(...(parents.get(id) ?? []));
  }
  return false;
}
export const isSendStep = (t: FlowNode['type']) => SENDS.has(t);

import { crm } from '../api/http';
import { NODE_LABEL } from '../api/flow';
import type { Automation } from '../api/types';
import { go, toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago } from '../lib/format';
import { Btn, Card, Empty } from '../ui/kit';
import { FlowBuilder, TEMPLATES, describeTrigger, useQuizNames } from './FlowBuilder';

export function Automations({ id, template }: { id?: string; template?: string }) {
  if (id) return <FlowBuilder id={id} template={template} key={`${id}:${template ?? ''}`} />;
  return <AutomationList />;
}

function summary(a: Automation) {
  const steps = a.graph.nodes.filter(n => n.type !== 'trigger');
  const branches = steps.filter(n => n.type === 'condition' || n.type === 'ask').length;
  const kinds = [...new Set(steps.map(n => NODE_LABEL[n.type]))].slice(0, 4).join(', ');
  return `${steps.length} step${steps.length === 1 ? '' : 's'}${branches ? `, ${branches} branch point${branches > 1 ? 's' : ''}` : ''}: ${kinds}`;
}

function AutomationList() {
  const list = useQuery(() => crm.listAutomations());
  const runs = useQuery(() => crm.listRuns());
  const flows = useQuery(() => crm.listFlowRuns());
  const { posts, stages, me } = useBoot();
  useQuizNames();
  const now = useNow();
  const canEdit = me.role !== 'agent';
  return (
    <div className="page narrow-page">
      <header className="page-head"><h1>Automations</h1><span className="muted">Visual flows that run when Instagram sends us an event</span></header>
      {!canEdit && <p className="note">You can open flows to see them, but only owners and admins can change them.</p>}
      {canEdit && (
        <div className="tpl-row" aria-label="Start a new flow">
          <button className="tpl" onClick={() => go('/automations/new/blank')}><strong>Blank flow</strong><span className="muted small">Start from a trigger</span></button>
          <button className="tpl" onClick={() => go('/automations/new/comment')}><strong>Comment to DM</strong><span className="muted small">{TEMPLATES.comment.graph.nodes.length - 1} steps</span></button>
          <button className="tpl" onClick={() => go('/automations/new/qualify')}><strong>Qualify by budget</strong><span className="muted small">Ask, branch, hand off</span></button>
        </div>
      )}
      <ul className="autos">
        {list?.map(a => {
          const waiting = (flows ?? []).filter(f => f.automation_id === a.id && f.status === 'waiting');
          return (
            <li key={a.id} className={a.enabled ? '' : 'off'}>
              <div className="grow">
                <button className="link auto-name" onClick={() => go(`/automations/${a.id}`)}>{a.name}</button>
                <p className="small"><span className="step-k">When</span>{describeTrigger(a.trigger, posts, stages)}</p>
                <p className="small muted">{summary(a)}</p>
                <span className="muted small">Ran {a.run_count} times{a.last_run_at ? `, last ${ago(a.last_run_at, now)} ago` : ''}{waiting.length ? ` · ${waiting.length} in progress` : ''}</span>
              </div>
              <div className="stack end">
                <label className="switch">
                  <input type="checkbox" role="switch" disabled={!canEdit} checked={a.enabled} onChange={() => { void crm.toggleAutomation(a.id).then(() => toast(a.enabled ? 'Automation paused' : 'Automation on'), e => toast(e.message, 'err')); }} aria-label={`${a.name} on or off`} />
                  <span />
                </label>
                <Btn size="sm" onClick={() => go(`/automations/${a.id}`)}>Open flow</Btn>
              </div>
            </li>
          );
        })}
      </ul>
      <Card title="Recent runs">
        {runs && runs.length ? (
          <ul className="list">{runs.slice(0, 8).map(r => <li key={r.id} className="row gap-sm"><span className="grow">{list?.find(a => a.id === r.automation_id)?.name}</span><span className="muted small">{r.event_type}</span><span className={`badge ${r.status === 'failed' ? 'closed' : 'okay'}`}>{r.status}</span><span className="muted small">{ago(r.created_at, now)}</span></li>)}</ul>
        ) : <Empty title="No runs yet" />}
      </Card>
    </div>
  );
}

import { useState } from 'react';
import { crm } from '../api/http';
import type { ApiKey, Integration, IntegrationProvider, OutEvent } from '../api/types';
import { toast, useNow, useQuery } from '../lib/hooks';
import { useBoot } from '../lib/boot';
import { ago } from '../lib/format';
import { Btn, Card, Empty } from '../ui/kit';

const APPS: Record<IntegrationProvider, { name: string; color: string; what: string; label: string; setting?: [string, string] }> = {
  shopify: { name: 'Shopify', color: '#5E8E3E', what: 'Shows each contact\'s orders and lifetime spend in the lead panel, matched by email.', label: 'Store URL', setting: ['match_by', 'Match contacts by'] },
  calendly: { name: 'Calendly', color: '#006BFF', what: 'Adds a booking link button to the inbox and flows. Booked meetings land on the contact with a follow-up.', label: 'Booking page', setting: ['event', 'Event type'] },
  slack: { name: 'Slack', color: '#611F69', what: 'Posts new leads, booked meetings and flow handoffs to a channel.', label: 'Workspace', setting: ['channel', 'Channel'] },
  sheets: { name: 'Google Sheets', color: '#0F9D58', what: 'Adds a row for every new contact.', label: 'Google account', setting: ['sheet', 'Sheet name'] },
  zapier: { name: 'Zapier', color: '#FF4F00', what: 'Sends every CRM event to your Zaps, so you can reach 7,000+ apps.', label: 'Zapier account' },
  meta_capi: { name: 'Meta Conversions API', color: '#0064E0', what: 'Tells Meta when an ad lead becomes Qualified or Won, so your ads optimise for buyers, not just chats.', label: 'Pixel or dataset ID', setting: ['events', 'Events sent'] },
  make: { name: 'Make', color: '#6D00CC', what: 'Sends every CRM event to your Make scenarios.', label: 'Make organization' },
};
const EVENTS: { k: OutEvent; label: string }[] = [
  { k: 'contact.created', label: 'New contact' }, { k: 'deal.stage_changed', label: 'Deal stage changed' }, { k: 'message.received', label: 'Message received' },
  { k: 'meeting.booked', label: 'Meeting booked' }, { k: 'broadcast.sent', label: 'Broadcast sent' }, { k: 'flow.completed', label: 'Flow completed' },
];

export function Integrations() {
  const { me } = useBoot();
  if (me.role === 'agent') return <div className="page narrow-page"><header className="page-head"><h1>Integrations</h1></header><p className="note">Only owners and admins can manage integrations.</p></div>;
  return (
    <div className="page narrow-page">
      <header className="page-head"><h1>Integrations</h1><span className="muted">Connect the tools you already use</span></header>
      <Apps />
      <Webhooks />
      <ApiKeys />
    </div>
  );
}

function Apps() {
  const list = useQuery(() => crm.listIntegrations());
  const [open, setOpen] = useState<IntegrationProvider | null>(null);
  return (
    <section className="apps" aria-label="Apps">
      {list?.map(i => <AppCard key={i.id} i={i} open={open === i.provider} setOpen={o => setOpen(o ? i.provider : null)} />)}
    </section>
  );
}
function AppCard({ i, open, setOpen }: { i: Integration; open: boolean; setOpen: (o: boolean) => void }) {
  const app = APPS[i.provider];
  const [label, setLabel] = useState(i.account_label || (i.provider === 'slack' ? 'yourbrand.slack.com' : i.provider === 'sheets' ? 'Google account' : `${app.name} account`));
  const [setting, setSetting] = useState(app.setting ? i.settings[app.setting[0]] ?? '' : '');
  const on = i.status === 'connected';
  const connect = async () => {
    try { await crm.connectIntegration(i.provider, label, app.setting ? { [app.setting[0]]: setting } : {}); toast(`${app.name} connected`); setOpen(false); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div className={`app-card ${on ? 'on' : ''}`}>
      <div className="row gap-sm"><span className="app-logo" style={{ background: app.color }} aria-hidden>{app.name[0]}</span><strong className="grow">{app.name}</strong><span className={`badge ${on ? 'okay' : 'muted'}`}>{on ? 'Connected' : 'Not connected'}</span></div>
      <p className="small">{app.what}</p>
      {on && <p className="small muted">{i.account_label}{app.setting && i.settings[app.setting[0]] ? ` · ${i.settings[app.setting[0]]}` : ''}</p>}
      {open ? (
        <div className="stack">
          {!on && <p className="small note">In the live app this opens {app.name}'s sign-in to approve access. Here it's simulated.</p>}
          <label className="fld">{app.label}<input value={label} onChange={e => setLabel(e.target.value)} /></label>
          {app.setting && <label className="fld">{app.setting[1]}<input value={setting} onChange={e => setSetting(e.target.value)} /></label>}
          <div className="row gap-sm"><Btn size="sm" kind="primary" onClick={() => void connect()}>{on ? 'Save' : `Approve and connect`}</Btn><Btn size="sm" kind="ghost" onClick={() => setOpen(false)}>Cancel</Btn></div>
        </div>
      ) : (
        <div className="row gap-sm">
          <Btn size="sm" kind={on ? 'secondary' : 'primary'} onClick={() => setOpen(true)} aria-label={`${on ? 'Settings for' : 'Connect'} ${app.name}`}>{on ? 'Settings' : 'Connect'}</Btn>
          {on && <Btn size="sm" kind="ghost" onClick={() => { void crm.disconnectIntegration(i.provider); toast(`${app.name} disconnected`); }}>Disconnect</Btn>}
        </div>
      )}
    </div>
  );
}

function Webhooks() {
  const d = useQuery(() => crm.listWebhooks());
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('https://');
  const [events, setEvents] = useState<OutEvent[]>(['contact.created']);
  const [shown, setShown] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState('');
  const add = async () => {
    try { const s = await crm.saveWebhook({ url, events }); setNewSecret(s); setAdding(false); setUrl('https://'); toast('Webhook added'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card title="Webhooks" action={!adding ? <Btn size="sm" onClick={() => setAdding(true)}>Add endpoint</Btn> : undefined}>
      <p className="small muted">We POST a signed JSON event to your URL. Check the <code>X-IGCRM-Signature</code> header with the endpoint's secret.</p>
      {newSecret && <p className="note small">New endpoint secret: <code>{newSecret}</code>. Copy it now.</p>}
      {adding && (
        <div className="stack wh-form">
          <label className="fld">Endpoint URL<input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/hooks/igcrm" /></label>
          <div className="chips">{EVENTS.map(e => <label key={e.k} className="check"><input type="checkbox" checked={events.includes(e.k)} onChange={() => setEvents(xs => xs.includes(e.k) ? xs.filter(x => x !== e.k) : [...xs, e.k])} /> {e.label}</label>)}</div>
          <div className="row gap-sm"><Btn size="sm" kind="primary" onClick={() => void add()}>Add endpoint</Btn><Btn size="sm" kind="ghost" onClick={() => setAdding(false)}>Cancel</Btn></div>
        </div>
      )}
      <ul className="list">
        {d?.endpoints.map(w => (
          <li key={w.id} className="stack">
            <div className="row gap-sm"><code className="grow ellip">{w.url}</code><Btn size="sm" onClick={() => { void crm.testWebhook(w.id); toast('Test event sent'); }}>Send test</Btn><Btn size="sm" kind="ghost" onClick={() => { void crm.deleteWebhook(w.id); toast('Endpoint removed'); }}>Remove</Btn></div>
            <span className="small muted">{w.events.map(e => EVENTS.find(x => x.k === e)?.label).join(', ')} · Secret <code>{shown === w.id ? w.secret : `${w.secret.slice(0, 8)}••••••••`}</code> <button className="link small" onClick={() => setShown(shown === w.id ? null : w.id)}>{shown === w.id ? 'Hide' : 'Reveal'}</button></span>
          </li>
        ))}
      </ul>
      <h4>Recent deliveries</h4>
      {d && d.deliveries.length === 0 && <Empty title="Nothing sent yet" />}
      <table className="tbl deliveries">
        <thead><tr><th>Event</th><th>To</th><th>Result</th><th>When</th><th /></tr></thead>
        <tbody>
          {d?.deliveries.slice(0, 10).map(x => (
            <tr key={x.id}>
              <td>{x.event}<span className="small muted block">{x.summary}</span></td>
              <td className="ellip small">{x.target}</td>
              <td><span className={`badge ${x.status_code < 300 ? 'okay' : 'closed'}`}>{x.status_code}</span>{x.attempt > 1 && <span className="small muted"> try {x.attempt}</span>}</td>
              <td className="small muted">{ago(x.created_at, now)}</td>
              <td>{x.status_code >= 300 && <Btn size="sm" onClick={() => { void crm.retryDelivery(x.id); toast('Retried'); }}>Retry</Btn>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function ApiKeys() {
  const keys = useQuery(() => crm.listApiKeys());
  const now = useNow();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiKey['scopes']>(['read']);
  const [fresh, setFresh] = useState('');
  const create = async () => {
    try { setFresh(await crm.createApiKey(name, scopes)); setName(''); toast('API key created'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <Card title="API keys">
      <p className="small muted">For your website or scripts. Read lets them list contacts and deals; write lets them create contacts, tags and tasks.</p>
      {fresh && (
        <div className="note key-once">
          <span className="small">Copy this key now. You won't see it again.</span>
          <div className="row gap-sm"><code className="grow" aria-label="New API key">{fresh}</code><Btn size="sm" onClick={() => { void navigator.clipboard?.writeText(fresh).catch(() => undefined); toast('Copied'); }}>Copy</Btn><Btn size="sm" kind="ghost" onClick={() => setFresh('')}>Done</Btn></div>
        </div>
      )}
      <ul className="list">
        {keys?.map(k => (
          <li key={k.id} className={`row gap-sm ${k.revoked_at ? 'off' : ''}`}>
            <span className="grow"><strong>{k.name}</strong><span className="small muted block"><code>{k.prefix}…</code> · {k.scopes.join(' and ')} · {k.revoked_at ? `revoked ${ago(k.revoked_at, now)} ago` : k.last_used_at ? `used ${ago(k.last_used_at, now)} ago` : 'never used'}</span></span>
            {!k.revoked_at && <Btn size="sm" kind="danger" onClick={() => { void crm.revokeApiKey(k.id); toast('Key revoked'); }}>Revoke</Btn>}
          </li>
        ))}
      </ul>
      <div className="row gap-sm wrap">
        <input aria-label="Key name" className="grow" placeholder="Where will it be used?" value={name} onChange={e => setName(e.target.value)} />
        <label className="check"><input type="checkbox" checked={scopes.includes('read')} onChange={() => setScopes(s => s.includes('read') ? s.filter(x => x !== 'read') : [...s, 'read'])} /> Read</label>
        <label className="check"><input type="checkbox" checked={scopes.includes('write')} onChange={() => setScopes(s => s.includes('write') ? s.filter(x => x !== 'write') : [...s, 'write'])} /> Write</label>
        <Btn size="sm" kind="primary" onClick={() => void create()}>Create key</Btn>
      </div>
    </Card>
  );
}

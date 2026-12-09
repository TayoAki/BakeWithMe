// Connecting outside assistants (Claude, ChatGPT and others) to this workspace over MCP, by personal token.
import { useId, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAction, useAnnounce, useQuery } from '../hooks';
import { ErrorNote, relTime } from '../ui';

interface Token { id: string; name: string; prefix: string; allowSend: boolean; calls: number; lastUsedAt: string | null; createdAt: string; by: string; mine: boolean }
interface Data { url: string; tokens: Token[] }

export function AssistantsCard({ owner }: { owner: boolean }) {
  const q = useQuery<Data>('/api/mcp-tokens');
  const act = useAction();
  const announce = useAnnounce();
  const [name, setName] = useState('');
  const [allowSend, setAllowSend] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const ids = { name: useId(), send: useId() };
  const url = q.data?.url ?? '';
  const create = (e: FormEvent) => { e.preventDefault(); void act.run('new', async () => { const r = await api<{ token: string }>('/api/mcp-tokens', { body: { name, allowSend } }); setFresh(r.token); setName(''); setAllowSend(false); await q.reload(); }); };
  const remove = (t: Token) => { if (window.confirm(`Remove "${t.name}"? Any assistant using it stops working at once.`)) void act.run(t.id, async () => { await api(`/api/mcp-tokens/${t.id}`, { method: 'DELETE' }); announce('Token removed.'); await q.reload(); }); };
  const copy = (text: string, said: string) => void navigator.clipboard?.writeText(text).then(() => announce(said), () => announce('Select the text and copy it.'));
  const config = JSON.stringify({ mcpServers: { [url.includes('fashion') ? 'styleos' : 'workspace']: { type: 'http', url, headers: { Authorization: `Bearer ${fresh ?? 'YOUR_TOKEN'}` } } } }, null, 2);
  return (
    <section className="card stack" aria-labelledby="mcp-title">
      <div><h2 id="mcp-title">Assistants</h2><p className="muted">Work in this workspace from Claude, ChatGPT or any assistant that speaks MCP. It can do what the built-in assistant can: read your inbox and customers, draft replies and posts, and look things up. It acts as you, with your permissions.</p></div>
      <div className="mcp-url"><span className="muted small">Server address</span><code>{url}</code><button type="button" className="btn btn-small" onClick={() => copy(url, 'Address copied.')}>Copy</button></div>
      {fresh && <div className="note note-green mcp-fresh" role="status"><div><strong>Your new token. Copy it now: it is not shown again.</strong><code>{fresh}</code></div><button type="button" className="btn btn-small" onClick={() => copy(fresh, 'Token copied.')}>Copy token</button></div>}
      {(q.data?.tokens.length ?? 0) > 0 && (
        <ul className="st-list">{q.data!.tokens.map((t) => (
          <li key={t.id}><div><strong>{t.name}</strong><p className="muted small">{t.prefix}… · {t.mine ? 'yours' : t.by} · {t.lastUsedAt ? `last used ${relTime(t.lastUsedAt)}, ${t.calls} calls` : 'not used yet'}{t.allowSend ? ' · may publish, send and delete' : ' · drafts and reads only'}</p></div>
            <button type="button" className="btn btn-small btn-quiet" disabled={!!act.busy} onClick={() => remove(t)}>Remove</button></li>))}</ul>)}
      <form className="stack-s" onSubmit={create}>
        <h3 className="rec-h">New token</h3>
        <div className="row wrap"><label className="sr-only" htmlFor={ids.name}>Token name</label><input id={ids.name} type="text" required maxLength={60} placeholder='A name you will recognise, e.g. "Claude on my laptop"' value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 260px' }} />
          <button type="submit" className="btn btn-primary" disabled={!!act.busy}>{act.busy === 'new' ? 'Making…' : 'Make token'}</button></div>
        <label className="sa-attest"><input id={ids.send} type="checkbox" checked={allowSend} disabled={!owner} onChange={(e) => setAllowSend(e.target.checked)} />
          <span><strong>Let this assistant publish, send and delete</strong><span className="muted small sa-sub">Off: it can read and prepare drafts, and you approve in the app. On: it can send replies, schedule posts and delete records without asking here.{owner ? '' : ' Only the workspace owner can turn this on.'}</span></span></label>
      </form>
      <details className="mcp-how"><summary>How to connect</summary>
        <p className="muted small"><strong>Claude Code:</strong> run this in a terminal, with your token in place of YOUR_TOKEN.</p>
        <pre><code>{`claude mcp add --transport http ${url.includes('fashion') ? 'styleos' : 'workspace'} ${url} --header "Authorization: Bearer ${fresh ?? 'YOUR_TOKEN'}"`}</code></pre>
        <p className="muted small"><strong>Other assistants</strong> that take a configuration file (Claude Desktop, Cursor and others):</p>
        <pre><code>{config}</code></pre>
        <p className="muted small">Settings that put things on automatic (auto mode, hiding spam, the coupon) can never be changed by an assistant. Everything it changes is listed in Activity.</p>
      </details>
      <ErrorNote error={act.error} />
    </section>
  );
}

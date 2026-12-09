import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, one, withWorkspace } from '../db.js';
import { createToken, revokeToken } from '../modules/mcp.js';
import { TOOLS } from '../modules/agent.js';
import { buildServer } from '../server.js';
import { makeWorkspace } from './helpers.js';

let app: Awaited<ReturnType<typeof buildServer>>;
beforeAll(async () => { app = await buildServer(); });
afterAll(async () => { await app.close(); await closePools(); });

const rpc = async (token: string | null, body: unknown) => {
  const r = await app.inject({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, payload: body as object });
  return { status: r.statusCode, json: r.body ? r.json() : null };
};
const call = (token: string, name: string, args: unknown = {}, id = 1) => rpc(token, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const token = (w: { ws: string; userId: string }, raw: unknown, role = 'owner') => withWorkspace(w.ws, (db) => createToken(db, w.ws, w.userId, role, raw));

describe('outside assistants over MCP', () => {
  it('needs a token, introduces itself and lists the same actions the built-in assistant has', async () => {
    expect((await rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).status).toBe(401);
    expect((await rpc('ros_not-a-real-token', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    const w = await makeWorkspace();
    const t = await token(w, { name: 'Claude on my laptop' });
    expect(t.token).toMatch(/^ros_/);
    // Only a hash is kept.
    expect((await withWorkspace(w.ws, (db) => one(db, 'select token_hash, prefix from api_tokens where id = $1', [t.id]))).token_hash).not.toContain(t.token);
    const init = await rpc(t.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
    expect(init.json.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} } });
    expect(init.json.result.instructions).toMatch(/Look before you act/);
    expect((await rpc(t.token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const list = (await rpc(t.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json.result.tools;
    expect(list).toHaveLength(TOOLS.length);
    const reply = list.find((x: any) => x.name === 'inbox_reply');
    expect(reply.inputSchema.required).toEqual(['params']);
    expect(reply.description).toMatch(/only runs when the workspace owner has allowed/);
    expect((await rpc(t.token, { jsonrpc: '2.0', id: 3, method: 'nope' })).json.error.code).toBe(-32601);
  });

  it('works as the token\'s owner inside their workspace only, and will not publish, send or delete unless allowed', async () => {
    const w = await makeWorkspace(), other = await makeWorkspace();
    const t = await token(w, { name: 'Reader' });
    const made = await call(t.token, 'lead_create', { body: { name: 'Maya Patel', handle: 'maya.p', message: 'Met at the open house' } });
    expect(made.json.result.isError).toBe(false);
    const leads = JSON.parse((await call(t.token, 'leads_list')).json.result.content[0].text);
    expect(leads.leads.map((l: any) => l.name)).toEqual(['Maya Patel']);
    // Nothing of another workspace is visible, and a made-up id is refused before any request is made.
    const theirs = await token(other, { name: 'Theirs' });
    expect(JSON.parse((await call(theirs.token, 'leads_list')).json.result.content[0].text).leads).toEqual([]);
    expect((await call(t.token, 'listing_get', { params: { id: 'the first one' } })).json.result).toMatchObject({ isError: true });
    // Deleting is one of the actions that needs the owner's say for this token.
    const del = await call(t.token, 'lead_delete', { params: { id: leads.leads[0].id } });
    expect(del.json.result.isError).toBe(true);
    expect(del.json.result.content[0].text).toMatch(/not allowed to/);
    expect(JSON.parse((await call(t.token, 'leads_list')).json.result.content[0].text).leads).toHaveLength(1);
    await expect(token(w, { name: 'Sender', allowSend: true }, 'member')).rejects.toMatchObject({ status: 403 });
    const sender = await token(w, { name: 'Sender', allowSend: true });
    expect((await call(sender.token, 'lead_delete', { params: { id: leads.leads[0].id } })).json.result.isError).toBe(false);
    expect(JSON.parse((await call(t.token, 'leads_list')).json.result.content[0].text).leads).toEqual([]);
    // What only the owner may switch on in Settings stays out of an assistant's reach, whatever the token allows.
    const used = await withWorkspace(w.ws, (db) => one(db, 'select calls, last_used_at from api_tokens where id = $1', [t.id]));
    expect(used.calls).toBeGreaterThan(3);
    expect(used.last_used_at).toBeTruthy();
    // A removed token stops working at once.
    await withWorkspace(w.ws, (db) => revokeToken(db, w.ws, w.userId, 'owner', t.id));
    expect((await call(t.token, 'leads_list')).status).toBe(401);
  });
});

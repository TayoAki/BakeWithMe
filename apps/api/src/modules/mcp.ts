// An MCP server over HTTP: outside assistants (Claude, ChatGPT and others) work in a workspace through the same
// catalogue of actions the built-in assistant uses, as the person whose token it is, with the same permission
// checks. Anything that publishes, sends to a person or deletes is refused unless the owner allowed it for that token.
import { z } from 'zod';
import { audit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { isFashion, pack } from '../vertical/index.js';
import { TOOLS, compact, runTool } from './agent.js';

const PREFIX = 'ros_';
const PROTOCOL = '2025-06-18';
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

// ---------- tokens ----------
export async function listTokens(db: Db, userId: string, owner: boolean) {
  return many(db, `select t.id, t.name, t.prefix, t.allow_send as "allowSend", t.calls, t.last_used_at as "lastUsedAt", t.created_at as "createdAt", u.name as "by", (t.user_id = $1) as mine
    from api_tokens t join users u on u.id = t.user_id where t.revoked_at is null and ($2 or t.user_id = $1) order by t.created_at desc`, [userId, owner]);
}
export async function createToken(db: Db, ws: string, userId: string, role: string, raw: unknown) {
  const b = z.object({ name: z.string().trim().min(1, 'Give the token a name, for example "Claude on my laptop".').max(60), allowSend: z.boolean().default(false) }).parse(raw);
  if (b.allowSend && role !== 'owner') throw new HttpError(403, 'Only the workspace owner can let an assistant publish and send.');
  if ((await one(db, 'select count(*)::int as n from api_tokens where revoked_at is null and user_id = $1', [userId])).n >= 10) throw new HttpError(422, 'You have ten tokens already. Remove one you no longer use.');
  const token = `${PREFIX}${randomToken(30)}`;
  const t = await one(db, 'insert into api_tokens(workspace_id, user_id, name, token_hash, prefix, allow_send) values ($1,$2,$3,$4,$5,$6) returning id', [ws, userId, b.name, sha256(token), token.slice(0, 10), b.allowSend]);
  await audit(db, ws, { type: 'user', id: userId }, 'api_token.created', t.id, { name: b.name, allowSend: b.allowSend });
  return { id: t.id as string, token };
}
export async function revokeToken(db: Db, ws: string, userId: string, role: string, id: string) {
  const r = await one(db, `update api_tokens set revoked_at = now() where id = $1 and revoked_at is null and ($3 or user_id = $2) returning id`, [id, userId, role === 'owner']);
  if (!r) throw new HttpError(404, 'Token not found.');
  await audit(db, ws, { type: 'user', id: userId }, 'api_token.revoked', id, {});
}

interface Who { id: string; ws: string; userId: string; allowSend: boolean; name: string }
const hits = new Map<string, { n: number; at: number }>();
/** The token's owner and workspace, or a refusal. Tokens of people who left the workspace, or of a suspended one, stop working. */
export async function authenticate(header: unknown): Promise<Who> {
  const token = typeof header === 'string' && /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, '').trim() : '';
  if (!token.startsWith(PREFIX) || token.length > 120) throw new HttpError(401, 'Send your personal token as a Bearer token. Make one in Settings, under Assistants.');
  const t = await one(ownerPool, `select t.id, t.workspace_id, t.user_id, t.allow_send, t.name, w.suspended_at, u.disabled_at, (select role from members m where m.user_id = t.user_id and m.workspace_id = t.workspace_id) as role
    from api_tokens t join workspaces w on w.id = t.workspace_id join users u on u.id = t.user_id where t.token_hash = $1 and t.revoked_at is null`, [sha256(token)]);
  if (!t || !t.role || t.disabled_at) throw new HttpError(401, 'This token is not valid any more.');
  if (t.suspended_at) throw new HttpError(403, 'This workspace has been suspended.');
  const now = Date.now(), h = hits.get(t.id);
  if (h && now - h.at < 60_000) { if (++h.n > 120) throw new HttpError(429, 'Too many requests. Wait a minute.'); } else hits.set(t.id, { n: 1, at: now });
  return { id: t.id, ws: t.workspace_id, userId: t.user_id, allowSend: Boolean(t.allow_send), name: t.name };
}

// ---------- the protocol ----------
const params = (path: string) => [...path.matchAll(/:(\w+)/g)].map((m) => m[1]);
function describe() {
  return TOOLS.map((tool) => {
    const ids = params(tool.path);
    const properties: Record<string, unknown> = {};
    if (ids.length) properties.params = { type: 'object', description: `Ids for the path: ${ids.join(', ')}. Copy them from an earlier result; never guess.`, properties: Object.fromEntries(ids.map((k) => [k, { type: 'string' }])), required: ids };
    if (tool.body) properties.body = { type: 'object', description: `Shape: ${tool.body}`, additionalProperties: true };
    if (tool.query) properties.query = { type: 'object', description: `Optional filters: ${tool.query}`, additionalProperties: { type: 'string' } };
    return {
      name: tool.name,
      description: `${tool.about}${tool.confirm ? ' This publishes, sends to a person, or deletes: it only runs when the workspace owner has allowed that for this token.' : ''}`,
      inputSchema: { type: 'object', properties, ...(ids.length ? { required: ['params'] } : {}) },
      annotations: { readOnlyHint: tool.method === 'GET', destructiveHint: tool.method === 'DELETE' || Boolean(tool.confirm) },
    };
  });
}
const instructions = () => `${pack().name}: a workspace for ${pack().persona}, run from Instagram. ${isFashion() ? 'A "listing" is a product in the brand\'s store and a "launch" or "run" is a product drop. ' : ''}`
  + 'Look before you act: ids come only from earlier results (list or get first). Times are local to the workspace time zone, written YYYY-MM-DDTHH:mm. '
  + 'State only facts the workspace holds; never invent prices, policies or claims. Publishing, sending and deleting need the owner to have allowed them for this token; otherwise prepare the draft and tell the person to approve it in the app. '
  + 'Settings that put things on automatic (auto mode, hiding spam, the coupon, store automation) can only be changed by the owner in the app.';

async function call(who: Who, name: string, args: any) {
  const tool = TOOLS.find((x) => x.name === name);
  if (!tool) return { isError: true, content: [{ type: 'text', text: `There is no tool called ${name}.` }] };
  if (tool.confirm && !who.allowSend) return { isError: true, content: [{ type: 'text', text: `Not done. "${name}" publishes, sends to a person, or deletes, and this token is not allowed to. The person can do it in the app, or the workspace owner can allow it for this token in Settings, under Assistants.` }] };
  const r = await runTool(who.ws, who.userId, { tool: name, params: args?.params ?? null, body: args?.body, query: args?.query ?? null });
  await ownerPool.query('update api_tokens set calls = calls + 1, last_used_at = now() where id = $1', [who.id]);
  if (tool.method !== 'GET') await withWorkspace(who.ws, (db) => audit(db, who.ws, { type: 'user', id: who.userId }, 'mcp.tool', who.id, { tool: name, token: who.name, ok: !('error' in r) && r.status < 400 })).catch(() => {});
  if ('error' in r) return { isError: true, content: [{ type: 'text', text: r.error }] };
  const ok = r.status < 400;
  return { isError: !ok, content: [{ type: 'text', text: ok ? JSON.stringify(compact(r.json) ?? { ok: true }) : String(r.json?.error ?? `The request failed (${r.status}).`) }] };
}

/** One JSON-RPC message in, its answer out (or null for a notification). */
export async function handle(who: Who, msg: any): Promise<unknown | null> {
  const id = msg?.id, reply = (result: unknown) => ({ jsonrpc: '2.0', id, result }), fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request.');
  if (id === undefined) return null; // a notification: nothing to answer
  try {
    switch (msg.method) {
      case 'initialize': return reply({ protocolVersion: SUPPORTED.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: pack().name, version: '1.0.0' }, instructions: instructions() });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: describe() });
      case 'tools/call': return reply(await call(who, String(msg.params?.name ?? ''), msg.params?.arguments ?? {}));
      case 'resources/list': return reply({ resources: [] });
      case 'prompts/list': return reply({ prompts: [] });
      default: return fail(-32601, `Method not found: ${msg.method}`);
    }
  } catch (e: any) { return fail(-32603, String(e?.message ?? e).slice(0, 300)); }
}

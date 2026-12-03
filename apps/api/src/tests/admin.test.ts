import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, closePools, one, ownerPool, withWorkspace } from '../db.js';
import { config } from '../config.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { recordUsage } from '../lib/usage.js';
import { buildServer } from '../server.js';
import { VERTICAL } from '../admin/vertical.js';
import { makeListing, makeWorkspace } from './helpers.js';

let app: Awaited<ReturnType<typeof buildServer>>;
beforeAll(async () => { app = await buildServer(); });
afterAll(async () => { await ownerPool.query(`delete from app_settings where key = 'signup_mode'`); config.adminEmails.length = 0; await closePools(); });

async function session(userId: string) {
  const token = randomToken();
  await appPool.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + interval '1 day')`, [sha256(token), userId]);
  return token;
}
const call = async (sid: string | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, ws?: string) => {
  const r = await app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}), ...(sid ? { cookies: { sid } } : {}), headers: ws ? { 'x-workspace-id': ws } : {} });
  return { status: r.statusCode, body: r.json() as any, cookie: (r.cookies as { name: string; value: string }[]).find((c) => c.name === 'sid')?.value };
};
/** An operator: a real account whose email is named in ADMIN_EMAILS. */
async function operator() {
  const w = await makeWorkspace(), email = (await one(ownerPool, 'select email from users where id = $1', [w.userId])).email as string;
  config.adminEmails.push(email);
  return { ...w, sid: await session(w.userId) };
}

describe('admin area', () => {
  it('is invisible to everyone who is not a named operator', async () => {
    const w = await makeWorkspace(), sid = await session(w.userId);
    for (const url of ['/api/admin/overview', '/api/admin/users', '/api/admin/workspaces', '/api/admin/invites', '/api/admin/bugs', `/api/admin/workspaces/${w.ws}`]) {
      expect((await call(sid, 'GET', url)).status, url).toBe(404);
      expect((await call(null, 'GET', url)).status, url).toBe(401);
    }
    expect((await call(sid, 'POST', `/api/admin/users/${w.userId}/disable`, { disabled: true })).status).toBe(404);
    expect((await call(sid, 'PUT', '/api/admin/signup-mode', { mode: 'closed' })).status).toBe(404);
    expect((await call(sid, 'GET', '/api/me')).body.admin).toBe(false);
    const op = await operator();
    expect((await call(op.sid, 'GET', '/api/me')).body.admin).toBe(true);
  });

  it('shows who the customers are, what they have done and what they cost', async () => {
    const op = await operator(), w = await makeWorkspace();
    await makeListing(w, { address: '4 Admin Avenue' });
    await withWorkspace(w.ws, async (db) => { await recordUsage(db, w.ws, { stage: 'draft', kind: 'model_fast', units: 1200, costUsd: 0.0125 }); await recordUsage(db, w.ws, { stage: 'draft', kind: 'render', units: 3, costUsd: 0.003 }); });
    const o = (await call(op.sid, 'GET', '/api/admin/overview')).body;
    expect(o.product).toBe(VERTICAL.product);
    expect(o.totals.users).toBeGreaterThanOrEqual(2);
    expect(o.totals.cost30).toBeGreaterThanOrEqual(0.0155);
    expect(o.funnel.map((s: any) => s.key)).toEqual(VERTICAL.funnel.map((s) => s.key));
    expect(o.funnel[0].n).toBe(o.totals.workspaces);
    for (let i = 1; i < o.funnel.length; i++) expect(o.funnel[i].n, o.funnel[i].key).toBeLessThanOrEqual(o.funnel[0].n);
    expect(o.daily.length).toBe(30);
    expect(o.costKinds.find((k: any) => k.kind === 'model_fast').label).toBe('AI, everyday model');
    const list = (await call(op.sid, 'GET', '/api/admin/workspaces')).body.workspaces as any[];
    const mine = list.find((x) => x.id === w.ws);
    expect(mine.counts.listings).toBe(1);
    expect(mine.cost30).toBeCloseTo(0.0155, 5);
    expect(mine.owner).toMatch(/@example\.com$/);
    expect(mine.connection).toMatch(/^@/);
    const d = (await call(op.sid, 'GET', `/api/admin/workspaces/${w.ws}`)).body;
    expect(d.members.length).toBe(1);
    expect(d.cost.map((c: any) => c.kind).sort()).toEqual(['model_fast', 'render']);
    expect(d.counters.find((c: any) => c.key === 'listings').n).toBe(1);
    const users = (await call(op.sid, 'GET', '/api/admin/users')).body.users as any[];
    expect(users.find((u) => u.id === w.userId).workspaces[0]).toMatchObject({ id: w.ws, role: 'owner' });
    expect(JSON.stringify(users)).not.toMatch(/password/);
  });

  it('disables an account and suspends a workspace, and both can be undone', async () => {
    const op = await operator(), w = await makeWorkspace(), sid = await session(w.userId);
    expect((await call(sid, 'GET', '/api/listings', undefined, w.ws)).status).toBe(200);
    expect((await call(op.sid, 'POST', `/api/admin/workspaces/${w.ws}/suspend`, { suspended: true, note: 'Chargeback' })).status).toBe(200);
    expect((await call(sid, 'GET', '/api/listings', undefined, w.ws)).status).toBe(403);
    expect((await one(ownerPool, 'select kill_switch from workspaces where id = $1', [w.ws])).kill_switch).toBe(true);
    await call(op.sid, 'POST', `/api/admin/workspaces/${w.ws}/suspend`, { suspended: false });
    expect((await call(sid, 'GET', '/api/listings', undefined, w.ws)).status).toBe(200);

    expect((await call(op.sid, 'POST', `/api/admin/users/${op.userId}/disable`, { disabled: true })).status).toBe(422);
    expect((await call(op.sid, 'POST', `/api/admin/users/${w.userId}/disable`, { disabled: true })).status).toBe(200);
    expect((await call(sid, 'GET', '/api/me')).status).toBe(401);
    const email = (await one(ownerPool, 'select email from users where id = $1', [w.userId])).email;
    expect((await call(null, 'POST', '/api/auth/login', { email, password: 'password123' })).status).toBe(403);
    await call(op.sid, 'POST', `/api/admin/users/${w.userId}/disable`, { disabled: false });
    expect((await call(null, 'POST', '/api/auth/login', { email, password: 'password123' })).status).toBe(200);
    const events = (await call(op.sid, 'GET', '/api/admin/events')).body.events.map((e: any) => e.action);
    expect(events).toEqual(expect.arrayContaining(['workspace.suspended', 'workspace.unsuspended', 'user.disabled', 'user.enabled']));
  });

  it('closes sign-up to people without a code, and a code runs out', async () => {
    const op = await operator(), tag = Date.now();
    const signup = (n: number, inviteCode?: string) => call(null, 'POST', '/api/auth/signup', { email: `invitee${tag}${n}@example.com`, password: 'password123', name: 'New', inviteCode });
    try {
      expect((await call(op.sid, 'PUT', '/api/admin/signup-mode', { mode: 'invite' })).status).toBe(200);
      expect((await call(null, 'GET', '/api/auth/signup-mode')).body.mode).toBe('invite');
      const { code } = (await call(op.sid, 'POST', '/api/admin/invites', { note: 'Two friends', maxUses: 2 })).body;
      expect((await signup(1)).status).toBe(403);
      expect((await signup(1, 'NOPE-1234')).status).toBe(403);
      expect((await signup(1, code.toLowerCase())).status).toBe(200);
      // A sign-up that fails for another reason does not spend a use.
      expect((await signup(1, code)).status).toBe(409);
      expect((await signup(2, code)).status).toBe(200);
      expect((await signup(3, code)).status).toBe(403);
      const listed = (await call(op.sid, 'GET', '/api/admin/invites')).body.invites.find((i: any) => i.code === code);
      expect(listed).toMatchObject({ uses: 2, maxUses: 2, usable: false });
      expect(listed.usedBy.length).toBe(2);
      const spare = (await call(op.sid, 'POST', '/api/admin/invites', { code: `beta-${tag}` })).body.code;
      expect(spare).toBe(`BETA-${tag}`);
      await call(op.sid, 'POST', `/api/admin/invites/${spare}/disable`, { disabled: true });
      expect((await signup(4, spare)).status).toBe(403);
      await call(op.sid, 'PUT', '/api/admin/signup-mode', { mode: 'closed' });
      expect((await signup(5, code)).status).toBe(403);
    } finally { await call(op.sid, 'PUT', '/api/admin/signup-mode', { mode: 'open' }); }
    expect((await signup(6)).status).toBe(200);
  });

  it('gives a reset link that works once and signs the person out everywhere', async () => {
    const op = await operator(), w = await makeWorkspace(), sid = await session(w.userId);
    const email = (await one(ownerPool, 'select email from users where id = $1', [w.userId])).email;
    const { link } = (await call(op.sid, 'POST', `/api/admin/users/${w.userId}/reset-link`)).body;
    const token = new URL(link).searchParams.get('token')!;
    expect((await call(null, 'POST', '/api/auth/reset', { token, password: 'short' })).status).toBe(400);
    expect((await call(null, 'POST', '/api/auth/reset', { token, password: 'a-new-password' })).status).toBe(200);
    expect((await call(sid, 'GET', '/api/me')).status).toBe(401);
    expect((await call(null, 'POST', '/api/auth/reset', { token, password: 'another-password' })).status).toBe(400);
    expect((await call(null, 'POST', '/api/auth/login', { email, password: 'password123' })).status).toBe(401);
    expect((await call(null, 'POST', '/api/auth/login', { email, password: 'a-new-password' })).status).toBe(200);
  });

  it('stops repeated wrong passwords, and lets an operator work through bug reports', async () => {
    const op = await operator(), w = await makeWorkspace();
    const email = (await one(ownerPool, 'select email from users where id = $1', [w.userId])).email;
    for (let i = 0; i < 10; i++) expect((await call(null, 'POST', '/api/auth/login', { email, password: 'wrong-guess' })).status).toBe(401);
    expect((await call(null, 'POST', '/api/auth/login', { email, password: 'password123' })).status).toBe(429);
    const bug = await one(ownerPool, `insert into bug_reports(workspace_id, user_id, message, page) values ($1,$2,'The approve button did nothing.','/runs') returning id`, [w.ws, w.userId]);
    const open = (await call(op.sid, 'GET', '/api/admin/bugs')).body.bugs as any[];
    expect(open.find((b) => b.id === bug.id)).toMatchObject({ status: 'new', page: '/runs' });
    expect((await call(op.sid, 'POST', `/api/admin/bugs/${bug.id}`, { status: 'fixed', note: 'Shipped in the next deploy.' })).status).toBe(200);
    expect(((await call(op.sid, 'GET', '/api/admin/bugs')).body.bugs as any[]).some((b) => b.id === bug.id)).toBe(false);
    expect(((await call(op.sid, 'GET', '/api/admin/bugs?all=1')).body.bugs as any[]).find((b) => b.id === bug.id)).toMatchObject({ status: 'fixed', note: 'Shipped in the next deploy.' });
  });
});

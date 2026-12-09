import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { buildServer } from '../server.js';
import { deliveries, draftedRun, makeWorkspace, runStatus } from './helpers.js';

let app: Awaited<ReturnType<typeof buildServer>>;
beforeAll(async () => { app = await buildServer(); });
afterAll(closePools);

async function owner() {
  const w = await makeWorkspace(), sid = randomToken();
  await appPool.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + interval '1 day')`, [sha256(sid), w.userId]);
  const set = async (payload: unknown, headers: Record<string, string> = {}) => { const r = await app.inject({ method: 'PUT', url: '/api/workspace/auto-mode', payload: payload as object, cookies: { sid }, headers: { 'x-workspace-id': w.ws, ...headers } }); return { status: r.statusCode, body: r.json() as any }; };
  return { ...w, sid, set };
}
const inbound = (accountId: string, kind: 'dm' | 'comment', from: string, body: string) =>
  ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${kind}_${from}_${Date.now()}_${Math.random().toString(36).slice(2)}`, accountId, kind, `id_${from}`, from, body]);
const items = (ws: string) => withWorkspace(ws, (db) => many(db, 'select from_handle, status, auto_replied, intent from inbox_items order by received_at, from_handle'));
const notes = (ws: string) => withWorkspace(ws, async (db) => (await many(db, 'select kind from notifications')).map((n) => n.kind as string));

describe('auto mode', () => {
  it('is off until an owner turns it on by hand', async () => {
    const w = await owner();
    const { runId } = await draftedRun(w);
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    expect((await deliveries(w.ws, runId)).length).toBe(0);
    // The assistant cannot switch off its own supervision.
    expect((await w.set({ posts: true }, { 'x-agent-key': 'anything' })).status).toBe(403);
    await ownerPool.query(`update members set role = 'agent' where workspace_id = $1 and user_id = $2`, [w.ws, w.userId]);
    expect((await w.set({ posts: true })).status).toBe(403);
    await ownerPool.query(`update members set role = 'owner' where workspace_id = $1 and user_id = $2`, [w.ws, w.userId]);
    expect((await w.set({ posts: true, replies: 'simple' })).body).toEqual({ posts: true, replies: 'simple', replyByDm: false, hideSpam: false });
    expect((await w.set({ replies: 'everything' })).status).toBe(400);
  });

  it('schedules a drafted launch on its own, in the name of whoever turned it on', async () => {
    const w = await owner();
    await w.set({ posts: true });
    const { runId, campaignId } = await draftedRun(w);
    expect(await runStatus(w.ws, runId)).toBe('scheduled');
    const ds = await deliveries(w.ws, runId);
    expect(ds.length).toBe(4);
    expect(ds.every((d) => d.status === 'scheduled' && new Date(d.due_at) > new Date())).toBe(true);
    const approvals = await withWorkspace(w.ws, (db) => many(db, 'select approved_by from approvals where campaign_id = $1', [campaignId]));
    expect(approvals.length).toBe(4);
    expect(approvals.every((a) => a.approved_by === w.userId)).toBe(true);
    expect(await notes(w.ws)).toContain('auto_scheduled');
    expect(await notes(w.ws)).not.toContain('review_needed');
    const audit = await withWorkspace(w.ws, (db) => one(db, `select actor_type, details from audit_events where action = 'campaign.auto_approved'`));
    expect(audit).toMatchObject({ actor_type: 'system', details: { onBehalfOf: w.userId, posts: 4 } });
  });

  it('leaves the launch for a person, and says why, when something is not clear-cut', async () => {
    const w = await owner();
    await w.set({ posts: true });
    await withWorkspace(w.ws, (db) => db.query(`insert into connections(workspace_id, provider, account_id, handle, can_read, can_publish, scopes) values ($1,'sandbox',$2,'second.account',true,true,'{}')`, [w.ws, `sbx_two_${Date.now()}`]));
    const { runId } = await draftedRun(w);
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    expect((await deliveries(w.ws, runId)).length).toBe(0);
    const held = await withWorkspace(w.ws, (db) => one(db, `select body from notifications where kind = 'auto_held'`));
    expect(held.body).toMatch(/More than one Instagram account/);

    // Paused publishing wins over auto mode.
    const p = await owner();
    await p.set({ posts: true });
    await withWorkspace(p.ws, (db) => db.query(`update workflow_policies set paused = true where workflow = 'listing_launch'`));
    const paused = await draftedRun(p);
    expect(await runStatus(p.ws, paused.runId)).toBe('needs_review');
    expect((await deliveries(p.ws, paused.runId)).length).toBe(0);
  });

  it('sends routine replies itself and keeps the rest as drafts, unless told to send everything', async () => {
    const w = await owner();
    await inbound(w.accountId, 'comment', 'before_auto', 'Gorgeous home!');
    await syncWorkspaceInbox(w.ws);
    expect((await items(w.ws)).map((i) => [i.from_handle, i.status])).toEqual([['before_auto', 'drafted']]);

    await w.set({ replies: 'simple' });
    await inbound(w.accountId, 'comment', 'fan', 'Wow, beautiful kitchen!');
    await inbound(w.accountId, 'dm', 'buyer', 'Can I book a showing this weekend?');
    await syncWorkspaceInbox(w.ws);
    const after = Object.fromEntries((await items(w.ws)).map((i) => [i.from_handle, i]));
    expect(after.fan).toMatchObject({ status: 'replied', auto_replied: true });
    expect(after.buyer).toMatchObject({ status: 'drafted', auto_replied: false, intent: 'showing' });
    expect(after.before_auto.status).toBe('drafted');

    await w.set({ replies: 'all' });
    await inbound(w.accountId, 'dm', 'second_buyer', 'Could I see it on Saturday? I would like a showing.');
    await syncWorkspaceInbox(w.ws);
    expect((await items(w.ws)).find((i) => i.from_handle === 'second_buyer')).toMatchObject({ status: 'replied', auto_replied: true });

    await w.set({ replies: 'off' });
    await inbound(w.accountId, 'comment', 'late_fan', 'Stunning, love it!');
    await syncWorkspaceInbox(w.ws);
    expect((await items(w.ws)).find((i) => i.from_handle === 'late_fan')).toMatchObject({ status: 'drafted', auto_replied: false });
  });
});

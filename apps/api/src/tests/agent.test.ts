import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, many, one, withWorkspace } from '../db.js';
import { agentTurn, compact, settleProposal, TOOLS, type AgentModel, type AgentStep } from '../modules/agent.js';
import { handleMessage } from '../modules/chat.js';
import { dailyPlan } from '../modules/routines.js';
import { simulateInbound } from '../providers/inbox.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { buildServer } from '../server.js';
import { approve, draftedRun, makeListing, makeWorkspace, runStatus, ZONE } from './helpers.js';

let app: Awaited<ReturnType<typeof buildServer>>;
beforeAll(async () => { app = await buildServer(); });
afterAll(async () => { await app.close(); await closePools(); });

/** A stand-in for the model: each step sees what has been done so far and decides the next call. */
const scripted = (steps: ((done: any[]) => AgentStep)[]): AgentModel => { let i = 0; return async ({ done }) => ({ data: steps[Math.min(i++, steps.length - 1)](done) }); };
const thread = (w: { ws: string; userId: string }) => withWorkspace(w.ws, async (db) => (await one(db, `insert into threads(workspace_id, created_by, title) values ($1,$2,'New chat') returning id`, [w.ws, w.userId])).id as string);
const turn = (w: { ws: string; userId: string }, threadId: string, text: string, model: AgentModel) => agentTurn(w.ws, w.userId, threadId, text, { path: null, snapshot: {}, history: [] }, model);

describe('Shebly acts through the app', () => {
  it('reads, then changes things, as the person asking', async () => {
    const w = await makeWorkspace(), th = await thread(w);
    const out = await turn(w, th, 'add Maya as a lead and mark her contacted', scripted([
      () => ({ tool: 'lead_create', body: { name: 'Maya Patel', handle: 'maya.p', message: 'Met at the open house' } }),
      () => ({ tool: 'leads_list' }),
      (done) => { if (!done[1].result.leads?.[0]) throw new Error(JSON.stringify(done)); return { tool: 'lead_update', params: { id: done[1].result.leads[0].id }, body: { status: 'contacted' } }; },
      () => ({ reply: 'Added Maya Patel and marked her contacted.', open: '/leads?tab=leads' }),
    ]));
    expect(out.reply).toContain('Maya');
    expect(out.card).toMatchObject({ type: 'link', to: '/leads?tab=leads' });
    expect(await withWorkspace(w.ws, (db) => many(db, 'select name, status from leads'))).toEqual([{ name: 'Maya Patel', status: 'contacted' }]);
  });

  it('refuses made-up tools and ids, and never reaches another workspace', async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(), th = await thread(a);
    const theirs = await makeListing(b, { verify: true });
    let seen: any[] = [];
    await turn(a, th, 'x', scripted([
      () => ({ tool: 'drop_database' }),
      () => ({ tool: 'listing_get', params: { id: '12 Oak Street' } }),
      () => ({ tool: 'listing_get', params: { id: theirs } }),
      () => ({ tool: 'run_launch', body: { listingId: theirs } }),
      (done) => { seen = done; return { reply: 'ok' }; },
    ]));
    expect(seen.map((d) => d.status)).toEqual(['refused', 'refused', 404, 404]);
    expect(await withWorkspace(b.ws, (db) => many(db, 'select id from workflow_runs'))).toEqual([]);
  });

  it('proposes anything that sends, and sends only on a yes', async () => {
    const w = await makeWorkspace(), th = await thread(w);
    await simulateInbound(w.accountId, null); await syncWorkspaceInbox(w.ws);
    const item = (await withWorkspace(w.ws, (db) => many(db, `select id, from_handle from inbox_items where status in ('new','drafted') order by received_at limit 1`)))[0];
    const propose = () => turn(w, th, 'reply to them', scripted([() => ({ tool: 'inbox_reply', params: { id: item.id }, body: { text: 'Thanks for reaching out! Saturday at 11 works.' } })]));
    const p1 = await propose();
    expect(p1.reply).toContain('Send this reply on Instagram?');
    expect(p1.reply).toContain('Saturday at 11 works.');
    expect((await withWorkspace(w.ws, (db) => one(db, 'select status from inbox_items where id = $1', [item.id]))).status).not.toBe('replied');
    const no = (p1.card as any).options[1].message as string;
    expect((await settleProposal(w.ws, w.userId, th, no))?.reply).toBe('Left as it is.');
    expect((await settleProposal(w.ws, w.userId, th, no))?.reply).toMatch(/already answered/);
    const p2 = await propose();
    // Another member of the workspace cannot answer for the person who was asked.
    expect(await settleProposal(w.ws, '00000000-0000-4000-8000-000000000000', th, 'yes')).toBeNull();
    const done = await settleProposal(w.ws, w.userId, th, (p2.card as any).options[0].message);
    expect(done?.reply).toBe('Sent.');
    expect(await withWorkspace(w.ws, (db) => one(db, 'select status, reply_text from inbox_items where id = $1', [item.id]))).toMatchObject({ status: 'replied', reply_text: 'Thanks for reaching out! Saturday at 11 works.' });
    expect(await settleProposal(w.ws, w.userId, th, 'what needs me?')).toBeNull();
  });

  it('schedules posts only after the person confirms the exact times', async () => {
    const w = await makeWorkspace(), th = await thread(w);
    const { runId, campaignId } = await draftedRun(w);
    const out = await turn(w, th, 'schedule them', scripted([
      () => ({ tool: 'run_get', params: { id: runId } }),
      (done) => ({ tool: 'posts_approve', params: { id: campaignId }, body: { connectionId: w.connectionId, zone: ZONE, items: done[0].result.posts.map((p: any, i: number) => ({ postVersionId: p.id, version: p.version, scheduledLocal: `2031-05-0${i + 1}T09:00` })) } }),
    ]));
    expect(out.reply).toMatch(/Approve these posts and schedule them to publish on Instagram\?/);
    expect(out.reply).toContain('2031-05-01T09:00');
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    const yes = await handleMessage(w.ws, w.userId, th, 'yes');
    expect(yes.content).toMatch(/Approved\. 4 posts are scheduled/);
    expect(await runStatus(w.ws, runId)).toBe('scheduled');
  });

  it('"pause all the scheduled posts" pauses every launch', async () => {
    const w = await makeWorkspace(), th = await thread(w);
    const one1 = await draftedRun(w); await approve(w, one1.campaignId);
    const m = await handleMessage(w.ws, w.userId, th, 'pause all the schdeueled posts');
    expect(m.content).toMatch(/^Paused /);
    expect((await withWorkspace(w.ws, (db) => one(db, 'select paused from workflow_runs where id = $1', [one1.runId]))).paused).toBe(true);
    expect((await handleMessage(w.ws, w.userId, th, 'resume everything')).content).toMatch(/^Resumed /);
  });

  it('every tool points at a real route, and results are trimmed before the model sees them', async () => {
    const routes = app.printRoutes({ commonPrefix: false });
    for (const t of TOOLS) expect(routes, t.name).toContain(t.path.replace(/^\/api\//, '').split('/')[0]);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS.filter((x) => x.method === 'DELETE' || /send|reply|approve|invite|cancel/.test(x.name))) expect(t.confirm, t.name).toBeTruthy();
    expect(compact({ images: ['x'], title: 'A', note: 'y'.repeat(900), list: Array(40).fill(1) })).toMatchObject({ title: 'A' });
    expect(JSON.stringify(compact({ images: ['secret-link'], design: { a: 1 } }))).toBe('{}');
  });
});

describe('daily plan', () => {
  it('lists a listing to confirm, then to launch, until it has a launch', async () => {
    const w = await makeWorkspace();
    const draft = await makeListing(w, { verify: false, address: '9 Draft Lane' });
    const kinds = async () => (await withWorkspace(w.ws, (db) => dailyPlan(db, ZONE))).items.filter((i) => i.key.startsWith('listing:')).map((i) => `${i.kind}:${i.title}`);
    expect(await kinds()).toEqual(['confirm:Confirm the facts for 9 Draft Lane']);
    const ready = await makeListing(w, { verify: true, address: '7 Ready Road' });
    expect((await kinds()).sort()).toEqual(['confirm:Confirm the facts for 9 Draft Lane', 'launch:Launch 7 Ready Road']);
    await app.inject({ method: 'GET', url: '/health' });
    const { createLaunchRun } = await import('../modules/runs.js');
    await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, ready, null));
    expect(await kinds()).toEqual(['confirm:Confirm the facts for 9 Draft Lane']);
    expect(draft).toBeTruthy();
  });
});

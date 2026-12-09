import { afterAll, describe, expect, it } from 'vitest';
import { runOnce } from 'graphile-worker';
import { config } from '../config.js';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { clearNotifications } from '../lib/notify.js';
import { editPost } from '../modules/campaign.js';
import { cancelDelivery, deliver, reconcile, releaseHeld, retryDelivery } from '../modules/delivery.js';
import { updateFacts, verifyListing } from '../modules/listings.js';
import { markRemoved } from '../modules/postCheck.js';
import { advanceRun, cancelRun, createLaunchRun, pauseRun } from '../modules/runs.js';
import { injectFault } from '../providers/sandbox.js';
import { sweep, taskList } from '../worker.js';
import { approve, currentPosts, deliveries, draftedRun, makeDue, makeListing, makeWorkspace, publishedOnAccount, runStatus } from './helpers.js';

afterAll(closePools);
const drain = () => runOnce({ connectionString: config.ownerUrl, taskList, noHandleSignals: true });
const deliverAll = async (ws: string, runId: string) => { for (const d of await deliveries(ws, runId)) await deliver(ws, d.id); };

describe('listing launch', () => {
  it('drafts three posts and a story once and reuses them when the step runs again', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    const first = await currentPosts(w.ws, campaignId);
    expect(first.map((p) => p.kind)).toEqual(['photo', 'photo', 'carousel', 'story']);
    expect(first.every((p) => p.asset_ids.length > 0)).toBe(true);
    expect(first[2].asset_ids.length).toBe(3);
    await advanceRun(w.ws, runId);
    expect((await currentPosts(w.ws, campaignId)).map((p) => p.id)).toEqual(first.map((p) => p.id));
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
  });

  it('asking to launch the same listing again returns the same run', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w);
    const a = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, listingId, null));
    const b = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, listingId, null));
    expect(b).toMatchObject({ runId: a.runId, created: false });
  });

  it('waits for the agent to confirm the listing before drafting', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { verify: false });
    const { runId } = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, listingId, null));
    expect(await runStatus(w.ws, runId)).toBe('needs_input');
    await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
    await drain();
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
  });

  it('publishes every post exactly once through the queue, after a worker restart, with receipts', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId);
    expect(await runStatus(w.ws, runId)).toBe('scheduled');
    await drain(); // nothing is due yet: a worker that starts early publishes nothing
    expect(await publishedOnAccount(w.accountId)).toBe(0);
    await makeDue(w.ws, runId);
    await drain(); // "restart": a brand new worker process picks up the durable jobs
    await drain(); // and running again must not repeat anything
    const ds = await deliveries(w.ws, runId);
    expect(ds.map((d) => d.status)).toEqual(['confirmed', 'confirmed', 'confirmed', 'confirmed']);
    // A post its owner deleted on Instagram is marked removed, and a comment still waiting on it is closed.
    const first = await withWorkspace(w.ws, (db) => one(db, `select id, provider_media_id, connection_id from deliveries where run_id = $1 order by due_at limit 1`, [runId]));
    await withWorkspace(w.ws, (db) => db.query(`insert into inbox_items(workspace_id, connection_id, kind, external_id, external_ref, from_handle, body, received_at, status) values ($1,$2,'comment','c_gone',$3,'late.fan','Love it', now(), 'drafted')`, [w.ws, first.connection_id, first.provider_media_id]));
    expect(await withWorkspace(w.ws, (db) => markRemoved(db, w.ws, first.id, { type: 'user', id: w.userId }))).toEqual({ removed: true, closed: 1 });
    expect((await withWorkspace(w.ws, (db) => one(db, `select status from inbox_items where external_id = 'c_gone'`))).status).toBe('dismissed');
    expect((await withWorkspace(w.ws, (db) => one(db, `select title from notifications where kind = 'post_removed'`))).title).toBe('A post is no longer on Instagram');
    expect((await withWorkspace(w.ws, (db) => one(db, 'select removed_at from deliveries where id = $1', [first.id]))).removed_at).toBeTruthy();
    expect(ds.every((d) => d.permalink?.includes('/sandbox/p/media_'))).toBe(true);
    expect(new Set(ds.map((d) => d.provider_media_id)).size).toBe(4);
    expect(await publishedOnAccount(w.accountId)).toBe(4);
    expect(await runStatus(w.ws, runId)).toBe('completed');
    for (const d of ds) await deliver(w.ws, d.id);
    expect(await publishedOnAccount(w.accountId)).toBe(4);
  });
});

describe('provider uncertainty never doubles a post', () => {
  it('timeout after Instagram accepted the post: reconcile finds it, no second publish', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    await injectFault(w.accountId, 'timeout_after_publish');
    const [first] = await deliveries(w.ws, runId);
    await deliver(w.ws, first.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('unknown');
    await deliver(w.ws, first.id); // a stray retry while unknown must do nothing
    await reconcile(w.ws, first.id);
    const after = (await deliveries(w.ws, runId))[0];
    expect(after.status).toBe('confirmed');
    expect(after.permalink).toBeTruthy();
    expect(await publishedOnAccount(w.accountId)).toBe(1);
  });

  it('timeout before Instagram received it: reconcile proves nothing posted, then one safe retry', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    await injectFault(w.accountId, 'timeout_before_publish');
    const [first] = await deliveries(w.ws, runId);
    await deliver(w.ws, first.id);
    expect(await publishedOnAccount(w.accountId)).toBe(0);
    await reconcile(w.ws, first.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('scheduled');
    await deliver(w.ws, first.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('confirmed');
    expect(await publishedOnAccount(w.accountId)).toBe(1);
  });

  it('worker dies right after publishing: the stale claim is reconciled, not retried', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    await injectFault(w.accountId, 'crash_after_publish');
    const [first] = await deliveries(w.ws, runId);
    await deliver(w.ws, first.id);
    // Simulate the harder case too: the process died before it could even record "unknown".
    await ownerPool.query(`update deliveries set status = 'publishing', claimed_at = now() - interval '10 minutes' where id = $1`, [first.id]);
    const s = await sweep();
    expect(s.stuck).toBeGreaterThanOrEqual(1);
    await reconcile(w.ws, first.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('confirmed');
    expect(await publishedOnAccount(w.accountId)).toBe(1);
  });

  it('rate limit is retried; a revoked account stops and asks the agent to reconnect', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    const [a, b] = await deliveries(w.ws, runId);
    await injectFault(w.accountId, 'rate_limit');
    await deliver(w.ws, a.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('scheduled');
    await deliver(w.ws, a.id);
    expect((await deliveries(w.ws, runId))[0].status).toBe('confirmed');
    await injectFault(w.accountId, 'revoked');
    await deliver(w.ws, b.id);
    const d = (await deliveries(w.ws, runId))[1];
    expect(d).toMatchObject({ status: 'needs_attention', hold_reason: 'reconnect' });
    expect(await runStatus(w.ws, runId)).toBe('needs_attention');
    const conn = await withWorkspace(w.ws, (db) => one(db, 'select state from connections where id = $1', [w.connectionId]));
    expect(conn.state).toBe('needs_reconnect');
    await expect(withWorkspace(w.ws, (db) => retryDelivery(db, w.ws, w.userId, b.id))).rejects.toThrow(/Reconnect/);
    await withWorkspace(w.ws, (db) => db.query(`update connections set state = 'active' where id = $1`, [w.connectionId]));
    await withWorkspace(w.ws, (db) => retryDelivery(db, w.ws, w.userId, b.id));
    await deliver(w.ws, b.id);
    expect((await deliveries(w.ws, runId))[1].status).toBe('confirmed');
    expect(await publishedOnAccount(w.accountId)).toBe(2);
  });
});

describe('approval covers exactly what was reviewed', () => {
  it('editing a post after approval withdraws that approval and cancels its delivery', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId);
    const posts = await currentPosts(w.ws, campaignId);
    const edited = await editPost(w.ws, w.userId, posts[0].id, { caption: 'New caption for 12 Oak. Message me for a showing.' }, posts[0].version);
    expect(edited.version).toBe(2);
    const ds = await deliveries(w.ws, runId);
    expect(ds.filter((d) => d.slot === 1)[0].status).toBe('cancelled');
    expect(ds.filter((d) => d.slot !== 1).every((d) => d.status === 'scheduled')).toBe(true);
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    await makeDue(w.ws, runId);
    await deliver(w.ws, ds[0].id);
    expect(await publishedOnAccount(w.accountId)).toBe(0);
    await expect(editPost(w.ws, w.userId, posts[0].id, { caption: 'stale edit from another tab, long enough' }, posts[0].version)).rejects.toMatchObject({ status: 409 });
  });

  it('rejects a caption whose numbers do not match the verified listing', async () => {
    const w = await makeWorkspace();
    const { campaignId } = await draftedRun(w);
    const [p] = await currentPosts(w.ws, campaignId);
    await expect(editPost(w.ws, w.userId, p.id, { caption: 'Now only $699,000 for this 4 bed home.' }, p.version)).rejects.toMatchObject({ status: 422 });
  });

  it('refuses a stale review and times that do not exist or happen twice', async () => {
    const w = await makeWorkspace();
    const { campaignId } = await draftedRun(w);
    const posts = await currentPosts(w.ws, campaignId);
    const { approveBatch } = await import('../modules/delivery.js');
    const items = (t: string[], v = 0) => posts.map((p, i) => ({ postVersionId: p.id, version: p.version + v, scheduledLocal: t[i] ?? '2030-06-04T09:00' }));
    const go = (it: any) => withWorkspace(w.ws, (db) => approveBatch(db, w.ws, w.userId, campaignId, { connectionId: w.connectionId, zone: 'America/Chicago', items: it }));
    await expect(go(items(['2030-06-01T09:00', '2030-06-02T09:00', '2030-06-03T09:00'], 1))).rejects.toMatchObject({ status: 409 });
    const skipped = await go(items(['2030-03-10T02:30', '2030-06-02T09:00', '2030-06-03T09:00'])).catch((e) => e);
    expect(skipped.status).toBe(422);
    expect(Object.values(skipped.extra.errors)[0]).toMatch(/does not exist/);
    const twice = await go(items(['2030-11-03T01:30', '2030-06-02T09:00', '2030-06-03T09:00'])).catch((e) => e);
    expect(Object.values(twice.extra.errors)[0]).toMatch(/happens twice/);
    await expect(go(items(['2020-01-01T09:00', '2030-06-02T09:00', '2030-06-03T09:00']))).rejects.toMatchObject({ status: 422 });
    expect((await go(items(['2030-06-01T09:00', '2030-06-02T09:00', '2030-06-03T09:00']))).length).toBe(4);
  });

  it('will not schedule posts drafted from facts that have since changed', async () => {
    const w = await makeWorkspace();
    const { campaignId, listingId } = await draftedRun(w);
    await withWorkspace(w.ws, (db) => updateFacts(db, w.ws, w.userId, listingId, { price: 699000 }, 1));
    await expect(approve(w, campaignId)).rejects.toMatchObject({ status: 409 });
  });

  it('changing the facts stops posts that were already scheduled, and a fresh launch replaces them', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId, listingId } = await draftedRun(w);
    await approve(w, campaignId);
    await withWorkspace(w.ws, (db) => updateFacts(db, w.ws, w.userId, listingId, { price: 699000 }, 1));
    expect((await deliveries(w.ws, runId)).map((d) => d.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    expect(await publishedOnAccount(w.accountId)).toBe(0);
    await withWorkspace(w.ws, (db) => cancelRun(db, w.ws, w.userId, runId));
    await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
    const next = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, listingId, null));
    expect(next.created).toBe(true);
    await advanceRun(w.ws, next.runId);
    const fresh = await withWorkspace(w.ws, (db) => one(db, `select p.caption from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.slot = 1`, [next.runId]));
    expect(fresh.caption).toContain('$699,000');
  });

  it('re-approving after one post is live schedules only the remaining posts', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    const ds = await deliveries(w.ws, runId);
    await deliver(w.ws, ds[0].id);
    await withWorkspace(w.ws, (db) => cancelDelivery(db, w.ws, w.userId, ds[1].id));
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    await expect(approve(w, campaignId)).rejects.toMatchObject({ status: 409 }); // every post, including the live one
    const { approveBatch } = await import('../modules/delivery.js');
    const posts = await currentPosts(w.ws, campaignId);
    await withWorkspace(w.ws, (db) => approveBatch(db, w.ws, w.userId, campaignId, { connectionId: w.connectionId, zone: 'America/Chicago',
      items: posts.slice(1).map((p, i) => ({ postVersionId: p.id, version: p.version, scheduledLocal: `2031-01-0${i + 1}T09:00` })) }));
    await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    expect(await publishedOnAccount(w.accountId)).toBe(4);
    expect(await runStatus(w.ws, runId)).toBe('completed');
  });

  it('a read-only connection cannot be used to schedule', async () => {
    const w = await makeWorkspace();
    const { campaignId } = await draftedRun(w);
    await withWorkspace(w.ws, (db) => db.query('update connections set can_publish = false where id = $1', [w.connectionId]));
    await expect(approve(w, campaignId)).rejects.toThrow(/reading only/);
  });
});

describe('pause, kill switch, cancel', () => {
  it('pause holds delivery; resume releases it; published posts are untouched by cancel', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    const ds = await deliveries(w.ws, runId);
    await deliver(w.ws, ds[0].id);
    await withWorkspace(w.ws, (db) => pauseRun(db, w.ws, w.userId, runId, true));
    await deliver(w.ws, ds[1].id);
    expect((await deliveries(w.ws, runId))[1]).toMatchObject({ status: 'scheduled', hold_reason: 'run_paused' });
    await withWorkspace(w.ws, (db) => pauseRun(db, w.ws, w.userId, runId, false));
    expect((await deliveries(w.ws, runId))[1].hold_reason).toBeNull();
    await withWorkspace(w.ws, (db) => cancelRun(db, w.ws, w.userId, runId));
    await deliverAll(w.ws, runId);
    expect((await deliveries(w.ws, runId)).map((d) => d.status)).toEqual(['confirmed', 'cancelled', 'cancelled', 'cancelled']);
    expect(await publishedOnAccount(w.accountId)).toBe(1);
  });

  it('operator kill switch stops new attempts; a post held past its window asks for a new time', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId);
    await ownerPool.query('update workspaces set kill_switch = true where id = $1', [w.ws]);
    await deliverAll(w.ws, runId);
    expect(await publishedOnAccount(w.accountId)).toBe(0);
    expect((await deliveries(w.ws, runId)).every((d) => d.hold_reason === 'kill_switch')).toBe(true);
    await ownerPool.query('update workspaces set kill_switch = false where id = $1', [w.ws]);
    expect(await withWorkspace(w.ws, (db) => releaseHeld(db, w.ws))).toBe(4);
    const ds = await deliveries(w.ws, runId);
    await ownerPool.query(`update deliveries set due_at = now() - interval '5 hours' where id = $1`, [ds[0].id]);
    await deliverAll(w.ws, runId);
    const after = await deliveries(w.ws, runId);
    expect(after[0]).toMatchObject({ status: 'needs_attention', hold_reason: 'missed_window' });
    expect(after.slice(1).map((d) => d.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    await withWorkspace(w.ws, (db) => cancelDelivery(db, w.ws, w.userId, after[0].id));
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
  });

  it('the sweep re-creates a lost job for an overdue delivery', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId);
    await ownerPool.query(`delete from graphile_worker._private_jobs where key in (select 'deliver:' || id from deliveries where run_id = $1)`, [runId]);
    await ownerPool.query(`update deliveries set due_at = now() - interval '5 minutes' where run_id = $1`, [runId]);
    expect((await sweep()).requeued).toBeGreaterThanOrEqual(3);
    await drain();
    expect(await publishedOnAccount(w.accountId)).toBe(4);
  });
});

describe('notifications', () => {
  it('one reminder per record, cleared when handled', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await advanceRun(w.ws, runId);
    const unread = () => withWorkspace(w.ws, (db) => many(db, `select kind from notifications where subject_id = $1 and state <> 'cleared'`, [runId]));
    expect((await unread()).map((n) => n.kind)).toEqual(['review_needed']);
    await approve(w, campaignId);
    expect(await unread()).toEqual([]);
    await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    expect((await unread()).map((n) => n.kind)).toEqual(['campaign_published']);
    await withWorkspace(w.ws, (db) => clearNotifications(db, runId));
  });
});

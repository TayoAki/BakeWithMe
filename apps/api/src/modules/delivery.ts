// Approval and the delivery ledger. The rule throughout: a post may be late or need attention, but never doubled.
import { audit, emit, enqueue, many, one, withWorkspace, type Db } from '../db.js';
import { config } from '../config.js';
import { alert } from '../lib/alerts.js';
import { sha256, stableStringify } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { clearNotifications, notify } from '../lib/notify.js';
import { storage } from '../lib/storage.js';
import { resolveLocal } from '../lib/time.js';
import { adapterFor, ProviderError, toProviderConnection } from '../providers/index.js';
import { refreshRunStatus } from './runs.js';

export const timing = { reconcileDelayMs: 30_000, notPublishedGraceMs: 60_000, containerPollMs: 2_000, containerPolls: 15 };
const MAX_ATTEMPTS = 5, MAX_RECONCILES = 5;

/** The exact thing an approval covers: account, content version, media and time. */
export async function payloadHash(db: Db, postVersionId: string, connectionId: string, scheduledAt: Date): Promise<string> {
  const p = await one(db, 'select id, caption, alt_text, asset_ids from post_versions where id = $1', [postVersionId]);
  const c = await one(db, 'select provider, account_id from connections where id = $1', [connectionId]);
  const assets = await many(db, 'select id, content_hash from assets where id = any($1)', [p.asset_ids]);
  const hashes = (p.asset_ids as string[]).map((id) => assets.find((a) => a.id === id)?.content_hash);
  return sha256(stableStringify({ account: `${c.provider}:${c.account_id}`, post: p.id, caption: p.caption, alt: p.alt_text, media: hashes, at: scheduledAt.toISOString() }));
}

/** Withdraws the approval for one slot and cancels its pending delivery. Published posts are untouched. */
export async function invalidateSlot(db: Db, ws: string, campaignId: string, slot: number, reason: string) {
  const rows = await many(db, `update approvals a set status = 'invalidated', invalidated_reason = $3
    from post_versions p where p.id = a.post_version_id and a.campaign_id = $1 and p.slot = $2 and a.status = 'active' returning a.id`, [campaignId, slot, reason]);
  if (!rows.length) return;
  const ds = await many(db, `update deliveries set status = 'cancelled', last_error = $2, updated_at = now()
    where approval_id = any($1) and status = 'scheduled' returning id, run_id`, [rows.map((r) => r.id), reason]);
  for (const d of ds) {
    await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'cancelled' }, { runId: d.run_id });
    await refreshRunStatus(db, ws, d.run_id);
  }
}

export interface ApproveInput { connectionId: string; zone: string; items: { postVersionId: string; version: number; scheduledLocal: string }[] }

/** One review approves the whole batch: exact account, exact versions, exact times. */
export async function approveBatch(db: Db, ws: string, userId: string, campaignId: string, input: ApproveInput) {
  const camp = await one(db, `select c.*, r.status as run_status, r.paused, l.current_revision_id, l.status as listing_status
    from campaigns c join workflow_runs r on r.id = c.run_id join listings l on l.id = c.listing_id where c.id = $1 for update of c`, [campaignId]);
  if (!camp) throw new HttpError(404, 'Campaign not found.');
  if (['cancelled', 'completed'].includes(camp.run_status)) throw new HttpError(409, 'This run is finished.');
  if (camp.current_revision_id !== camp.listing_revision_id || camp.listing_status !== 'verified') {
    throw new HttpError(409, 'The listing facts changed after these posts were drafted. Cancel this run, confirm the listing, then launch it again.');
  }
  const policy = await one(db, `select mode, paused, version from workflow_policies where workflow = 'listing_launch'`);
  if (!policy || policy.mode !== 'approve') throw new HttpError(409, 'Publishing is turned off for this workflow in Settings.');
  const conn = await one(db, 'select * from connections where id = $1', [input.connectionId]);
  if (!conn || conn.state !== 'active') throw new HttpError(409, 'Reconnect the Instagram account before scheduling.', { repair: 'reconnect' });
  if (!conn.can_publish) throw new HttpError(409, `@${conn.handle} is connected for reading only. Reconnect it with publishing access.`, { repair: 'reconnect' });

  // Posts that are already live, or being published right now, are never approved again.
  const settled = await many(db, `select distinct p.slot from deliveries d join post_versions p on p.id = d.post_version_id
    where d.run_id = $1 and d.status in ('confirmed','publishing','unknown')`, [camp.run_id]);
  const current = (await many(db, 'select id, slot, version, asset_ids, alt_text from post_versions where campaign_id = $1 and is_current order by slot', [campaignId]))
    .filter((p) => !settled.some((s) => s.slot === p.slot));
  if (!current.length) throw new HttpError(409, 'Every post in this run is already published or publishing.');
  // Everything not yet scheduled is approved together; a post that already has a time may be left as it is.
  const waiting = await many(db, `select distinct p.slot from deliveries d join post_versions p on p.id = d.post_version_id where d.run_id = $1 and d.status = 'scheduled' and p.is_current`, [camp.run_id]);
  const missing = current.filter((c) => !waiting.some((s) => s.slot === c.slot) && !input.items.some((it) => it.postVersionId === c.id));
  if (missing.length || new Set(input.items.map((it) => it.postVersionId)).size !== input.items.length || input.items.some((it) => !current.some((c) => c.id === it.postVersionId))) {
    throw new HttpError(settled.length ? 409 : 422, settled.length ? 'Some posts are already live. Reload and approve only the remaining ones.' : 'Approve all the posts together.');
  }
  const errors: Record<string, string> = {};
  const resolved = input.items.map((it) => {
    const p = current.find((c) => c.id === it.postVersionId);
    if (!p || p.version !== it.version) { errors[it.postVersionId] = 'This post changed since you opened the review. Reload to see the latest version.'; return null; }
    if (!p.asset_ids.length) { errors[it.postVersionId] = 'The image is still rendering. Try again in a moment.'; return null; }
    const t = resolveLocal(it.scheduledLocal, input.zone);
    if (!t.ok) { errors[it.postVersionId] = t.message; return null; }
    return { post: p, at: t.utc };
  });
  if (Object.keys(errors).length) throw new HttpError(Object.values(errors).some((e) => e.includes('changed')) ? 409 : 422, 'Some posts need a change before they can be scheduled.', { errors });

  const out: { deliveryId: string; slot: number; dueAt: Date }[] = [];
  for (const r of resolved as { post: any; at: Date }[]) {
    await invalidateSlot(db, ws, campaignId, r.post.slot, 'Replaced by a newer approval.');
    const hash = await payloadHash(db, r.post.id, conn.id, r.at);
    const a = await one(db, `insert into approvals(workspace_id, campaign_id, post_version_id, connection_id, payload_hash, scheduled_at, scheduled_zone, policy_version, approved_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ws, campaignId, r.post.id, conn.id, hash, r.at, input.zone, policy.version, userId]);
    const d = await one(db, `insert into deliveries(workspace_id, run_id, approval_id, post_version_id, connection_id, effect_key, payload_hash, due_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [ws, camp.run_id, a.id, r.post.id, conn.id, `approval:${a.id}`, hash, r.at]);
    await enqueue(db, 'deliver', { workspaceId: ws, deliveryId: d.id }, { runAt: r.at, jobKey: `deliver:${d.id}` });
    await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'scheduled' }, { runId: camp.run_id });
    out.push({ deliveryId: d.id, slot: r.post.slot, dueAt: r.at });
  }
  await audit(db, ws, { type: 'user', id: userId }, 'campaign.approved', campaignId, { account: conn.handle, deliveries: out.map((o) => o.deliveryId) });
  await clearNotifications(db, camp.run_id, ['review_needed']);
  await refreshRunStatus(db, ws, camp.run_id);
  return out;
}

async function setAttention(db: Db, ws: string, d: { id: string; run_id: string }, reason: string, hold: string) {
  await db.query(`update deliveries set status = 'needs_attention', last_error = $2, hold_reason = $3, updated_at = now() where id = $1`, [d.id, reason, hold]);
  await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'needs_attention' }, { runId: d.run_id });
  await notify(db, ws, { kind: 'delivery_attention', subjectType: 'run', subjectId: d.run_id, periodKey: d.id, title: 'A scheduled post needs your attention', body: reason, link: `/runs/${d.run_id}` });
  await refreshRunStatus(db, ws, d.run_id);
}

/** Job: publish one approved post. Authority is rechecked here, at the moment of effect. */
export async function deliver(ws: string, deliveryId: string, now = new Date()) {
  // Phase A: recheck and claim, in one transaction with the row locked.
  const claim = await withWorkspace(ws, async (db) => {
    const d = await one(db, 'select * from deliveries where id = $1 for update', [deliveryId]);
    if (!d || d.status !== 'scheduled' || d.publisher_owner !== 'new') return null;
    if (d.due_at > now) { await enqueue(db, 'deliver', { workspaceId: ws, deliveryId }, { runAt: d.due_at, jobKey: `deliver:${d.id}` }); return null; }
    const w = await one(db, 'select kill_switch from workspaces where id = $1', [ws]);
    const run = await one(db, 'select paused from workflow_runs where id = $1', [d.run_id]);
    const policy = await one(db, `select paused, mode from workflow_policies where workflow = 'listing_launch'`);
    const hold = w.kill_switch ? 'kill_switch' : run.paused ? 'run_paused' : policy?.paused || policy?.mode !== 'approve' ? 'workflow_paused' : null;
    if (hold) { await db.query('update deliveries set hold_reason = $2, updated_at = now() where id = $1', [d.id, hold]); return null; }
    if (now.getTime() - new Date(d.due_at).getTime() > config.latePublishMaxMinutes * 60_000) {
      await setAttention(db, ws, d, 'The scheduled time passed while publishing was on hold. Pick a new time.', 'missed_window'); return null;
    }
    const a = await one(db, 'select status, connection_id, scheduled_at from approvals where id = $1', [d.approval_id]);
    if (!a || a.status !== 'active') { await setAttention(db, ws, d, 'The approval for this post is no longer active.', 'approval'); return null; }
    const conn = await one(db, 'select * from connections where id = $1', [d.connection_id]);
    if (!conn || conn.state !== 'active' || !conn.can_publish) { await setAttention(db, ws, d, `Reconnect @${conn?.handle ?? 'the account'} to publish this post.`, 'reconnect'); return null; }
    if ((await payloadHash(db, d.post_version_id, conn.id, new Date(a.scheduled_at))) !== d.payload_hash) {
      await setAttention(db, ws, d, 'The post or account changed after approval. Review it again.', 'approval'); return null;
    }
    await db.query(`update deliveries set status = 'publishing', attempt = attempt + 1, claimed_at = now(), hold_reason = null, updated_at = now() where id = $1`, [d.id]);
    await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'publishing' }, { runId: d.run_id });
    const post = await one(db, 'select kind, caption, alt_text, asset_ids from post_versions where id = $1', [d.post_version_id]);
    const assets = await many(db, 'select id, object_key from assets where id = any($1)', [post.asset_ids]);
    return { d: { ...d, attempt: d.attempt + 1 }, conn, post, keys: (post.asset_ids as string[]).map((id) => assets.find((x) => x.id === id)!.object_key) };
  });
  if (!claim) return;

  // Phase B: provider calls. Every provider id is saved the moment it exists.
  const { d, post } = claim;
  const adapter = adapterFor(claim.conn.provider), pc = toProviderConnection(claim.conn);
  const state: { children?: string[]; containerId?: string; publishCalledAt?: string } = { ...d.provider_state };
  const save = () => withWorkspace(ws, (db) => db.query('update deliveries set provider_state = $2, updated_at = now() where id = $1', [d.id, state]));
  try {
    if (!state.containerId) {
      const urls = await Promise.all(claim.keys.map((k) => storage.signedUrl(k, 3600)));
      if (post.kind === 'carousel') {
        state.children ??= [];
        for (let i = state.children.length; i < urls.length; i++) {
          state.children.push(await adapter.createContainer(pc, { kind: 'carousel_item', imageUrl: urls[i], altText: post.alt_text }));
          await save();
        }
        state.containerId = await adapter.createContainer(pc, { kind: 'carousel', children: state.children, caption: post.caption });
      } else if (post.kind === 'story') {
        state.containerId = await adapter.createContainer(pc, { kind: 'story', imageUrl: urls[0] });
      } else if (post.kind === 'reel') {
        state.containerId = await adapter.createContainer(pc, { kind: 'reel', videoUrl: urls[0], caption: post.caption });
      } else {
        state.containerId = await adapter.createContainer(pc, { kind: 'photo', imageUrl: urls[0], altText: post.alt_text, caption: post.caption });
      }
      await save();
    }
    for (let i = 0; ; i++) {
      const s = await adapter.containerStatus(pc, state.containerId);
      if (s === 'FINISHED') break;
      if (s === 'PUBLISHED') throw new ProviderError('Container reports published.', 'unknown');
      if (s === 'ERROR' || s === 'EXPIRED') { state.containerId = undefined; state.children = undefined; await save(); throw new ProviderError(post.kind === 'reel' ? 'Instagram could not process the video. Check that it is an MP4 or MOV between 3 seconds and 15 minutes long.' : 'Instagram could not process the image.', 'definite'); }
      if (i >= timing.containerPolls) throw new ProviderError(`Instagram is still processing the ${post.kind === 'reel' ? 'video' : 'image'}.`, 'definite', { retryAfterSeconds: 60 });
      await new Promise((r) => setTimeout(r, timing.containerPollMs));
    }
    state.publishCalledAt = new Date().toISOString();
    await save(); // from here on, any failure means "may have posted"
    const mediaId = await adapter.publish(pc, state.containerId);
    await withWorkspace(ws, (db) => db.query('update deliveries set provider_media_id = $2, updated_at = now() where id = $1', [d.id, mediaId]));
    const media = await adapter.media(pc, mediaId).catch(() => null);
    await confirm(ws, d, mediaId, media?.permalink ?? null);
  } catch (e) {
    await handleFailure(ws, d, state, e);
  }
}

async function confirm(ws: string, d: { id: string; run_id: string }, mediaId: string, permalink: string | null) {
  await withWorkspace(ws, async (db) => {
    await db.query(`update deliveries set status = 'confirmed', provider_media_id = $2, permalink = $3, confirmed_at = now(), last_error = null, hold_reason = null, updated_at = now() where id = $1`, [d.id, mediaId, permalink]);
    await audit(db, ws, { type: 'system' }, 'delivery.confirmed', d.id, { mediaId, permalink });
    await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'confirmed', permalink }, { runId: d.run_id });
    await clearNotifications(db, d.run_id, ['delivery_attention']);
    await refreshRunStatus(db, ws, d.run_id);
  });
}

async function handleFailure(ws: string, d: any, state: { publishCalledAt?: string }, e: unknown) {
  const pe = e instanceof ProviderError ? e : null;
  const message = e instanceof Error ? e.message : String(e);
  // Anything after the publish call that is not a clear refusal may have posted. Reconcile first.
  const unknown = pe ? pe.outcome === 'unknown' : Boolean(state.publishCalledAt);
  await withWorkspace(ws, async (db) => {
    if (unknown) {
      await db.query(`update deliveries set status = 'unknown', last_error = $2, updated_at = now() where id = $1`, [d.id, message]);
      await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'unknown' }, { runId: d.run_id });
      await enqueue(db, 'reconcile', { workspaceId: ws, deliveryId: d.id }, { runAt: new Date(Date.now() + timing.reconcileDelayMs), jobKey: `reconcile:${d.id}` });
      return;
    }
    if (pe?.opts.reconnect) {
      await db.query(`update connections set state = 'needs_reconnect' where id = $1`, [d.connection_id]);
      await setAttention(db, ws, d, 'Instagram access was revoked or expired. Reconnect the account, then retry.', 'reconnect');
      return;
    }
    if (!pe?.opts.permanent && d.attempt < MAX_ATTEMPTS) {
      const wait = (pe?.opts.retryAfterSeconds ?? 30 * 2 ** (d.attempt - 1)) * 1000;
      await db.query(`update deliveries set status = 'scheduled', last_error = $2, updated_at = now() where id = $1`, [d.id, message]);
      await enqueue(db, 'deliver', { workspaceId: ws, deliveryId: d.id }, { runAt: new Date(Date.now() + wait), jobKey: `deliver:${d.id}` });
      await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'scheduled' }, { runId: d.run_id });
      return;
    }
    await setAttention(db, ws, d, `Instagram refused the post: ${message}`, 'provider');
  });
  if (unknown) await alert('delivery_unknown', { workspaceId: ws, runId: d.run_id, deliveryId: d.id, error: message });
}

/** Job: find out what really happened to a delivery whose outcome is unknown. Never republishes blindly. */
export async function reconcile(ws: string, deliveryId: string) {
  const ctx = await withWorkspace(ws, async (db) => {
    const d = await one(db, 'select * from deliveries where id = $1 for update', [deliveryId]);
    if (!d || d.status !== 'unknown') return null;
    await db.query('update deliveries set reconcile_attempts = reconcile_attempts + 1 where id = $1', [d.id]);
    const conn = await one(db, 'select * from connections where id = $1', [d.connection_id]);
    const post = await one(db, 'select caption from post_versions where id = $1', [d.post_version_id]);
    return { d: { ...d, reconcile_attempts: d.reconcile_attempts + 1 }, conn, caption: post.caption as string };
  });
  if (!ctx) return;
  const { d } = ctx;
  const adapter = adapterFor(ctx.conn.provider), pc = toProviderConnection(ctx.conn);
  const state = d.provider_state as { containerId?: string; publishCalledAt?: string };
  let verdict: 'published' | 'not_published' | 'uncertain' = 'uncertain';
  let mediaId: string | null = d.provider_media_id, permalink: string | null = null;
  try {
    if (mediaId) { permalink = (await adapter.media(pc, mediaId)).permalink; verdict = 'published'; }
    else if (!state.containerId || !state.publishCalledAt) verdict = 'not_published';
    else {
      const status = await adapter.containerStatus(pc, state.containerId);
      const since = new Date(state.publishCalledAt).getTime() - 60_000;
      const match = (await adapter.recentMedia(pc, 12)).find((m) => (m.caption ?? '') === ctx.caption && new Date(m.timestamp).getTime() >= since);
      if (match) { mediaId = match.id; permalink = match.permalink; verdict = 'published'; }
      else if (status === 'FINISHED' && Date.now() - new Date(state.publishCalledAt).getTime() >= timing.notPublishedGraceMs) verdict = 'not_published';
      else if (status === 'ERROR' || status === 'EXPIRED') verdict = 'not_published';
    }
  } catch { verdict = 'uncertain'; }

  if (verdict === 'published') return confirm(ws, d, mediaId!, permalink);
  await withWorkspace(ws, async (db) => {
    if (verdict === 'not_published' && d.attempt < MAX_ATTEMPTS) {
      // The provider confirms nothing was posted, so one more attempt cannot create a duplicate.
      await db.query(`update deliveries set status = 'scheduled', updated_at = now() where id = $1`, [d.id]);
      await enqueue(db, 'deliver', { workspaceId: ws, deliveryId: d.id }, { jobKey: `deliver:${d.id}` });
      await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'scheduled' }, { runId: d.run_id });
    } else if (verdict === 'uncertain' && d.reconcile_attempts < MAX_RECONCILES) {
      await enqueue(db, 'reconcile', { workspaceId: ws, deliveryId: d.id }, { runAt: new Date(Date.now() + timing.reconcileDelayMs * d.reconcile_attempts), jobKey: `reconcile:${d.id}` });
    } else {
      await setAttention(db, ws, d, `We could not confirm whether this post went out on @${ctx.conn.handle}. Check the profile, then mark it published or retry.`, 'unknown_outcome');
    }
  });
}

// ---------- agent repair actions ----------
export async function cancelDelivery(db: Db, ws: string, userId: string, deliveryId: string) {
  const d = await one(db, 'select * from deliveries where id = $1 for update', [deliveryId]);
  if (!d) throw new HttpError(404, 'Delivery not found.');
  if (!['scheduled', 'needs_attention'].includes(d.status)) throw new HttpError(409, d.status === 'confirmed' ? 'This post is already published. Remove it in Instagram.' : 'This post is being published right now and cannot be cancelled.');
  await db.query(`update deliveries set status = 'cancelled', last_error = 'Cancelled by the agent.', updated_at = now() where id = $1`, [d.id]);
  await db.query(`update approvals set status = 'revoked' where id = $1`, [d.approval_id]);
  await audit(db, ws, { type: 'user', id: userId }, 'delivery.cancelled', d.id);
  await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'cancelled' }, { runId: d.run_id });
  await refreshRunStatus(db, ws, d.run_id);
}

/** Retry a delivery that needs attention. The agent's action is a fresh, explicit authorization to publish now. */
export async function retryDelivery(db: Db, ws: string, userId: string, deliveryId: string) {
  const d = await one(db, 'select * from deliveries where id = $1 for update', [deliveryId]);
  if (!d) throw new HttpError(404, 'Delivery not found.');
  if (d.status !== 'needs_attention') throw new HttpError(409, 'Only a post that needs attention can be retried.');
  if (d.hold_reason === 'approval') throw new HttpError(409, 'This post changed after approval. Review and approve it again.');
  const conn = await one(db, 'select state, can_publish from connections where id = $1', [d.connection_id]);
  if (conn?.state !== 'active' || !conn.can_publish) throw new HttpError(409, 'Reconnect the Instagram account first.', { repair: 'reconnect' });
  const now = new Date();
  if (d.hold_reason === 'unknown_outcome') {
    // Go back through reconciliation rather than straight to publish.
    await db.query(`update deliveries set status = 'unknown', reconcile_attempts = 0, hold_reason = null, updated_at = now() where id = $1`, [d.id]);
    await enqueue(db, 'reconcile', { workspaceId: ws, deliveryId: d.id }, { jobKey: `reconcile:${d.id}` });
  } else {
    await db.query('update approvals set scheduled_at = $2 where id = $1', [d.approval_id, now]);
    const hash = await payloadHash(db, d.post_version_id, d.connection_id, now);
    await db.query('update approvals set payload_hash = $2 where id = $1', [d.approval_id, hash]);
    await db.query(`update deliveries set status = 'scheduled', due_at = $2, payload_hash = $3, attempt = 0, hold_reason = null, last_error = null, updated_at = now() where id = $1`, [d.id, now, hash]);
    await enqueue(db, 'deliver', { workspaceId: ws, deliveryId: d.id }, { jobKey: `deliver:${d.id}` });
  }
  await audit(db, ws, { type: 'user', id: userId }, 'delivery.retried', d.id, { from: d.hold_reason });
  await clearNotifications(db, d.run_id, ['delivery_attention']);
  await emit(db, ws, 'delivery.updated', { deliveryId: d.id }, { runId: d.run_id });
  await refreshRunStatus(db, ws, d.run_id);
}

/** The agent checked Instagram and the post is there. Record it without publishing again. */
export async function markPublished(db: Db, ws: string, userId: string, deliveryId: string, permalink: string) {
  const d = await one(db, 'select * from deliveries where id = $1 for update', [deliveryId]);
  if (!d || d.status !== 'needs_attention' || d.hold_reason !== 'unknown_outcome') throw new HttpError(409, 'Only a post with an unconfirmed result can be marked as published.');
  if (!/^https:\/\/(www\.)?instagram\.com\//.test(permalink) && config.providerMode === 'instagram') throw new HttpError(422, 'Paste the link to the post on Instagram.');
  await db.query(`update deliveries set status = 'confirmed', permalink = $2, confirmed_at = now(), hold_reason = null, last_error = null, updated_at = now() where id = $1`, [d.id, permalink]);
  await audit(db, ws, { type: 'user', id: userId }, 'delivery.marked_published', d.id, { permalink });
  await clearNotifications(db, d.run_id, ['delivery_attention']);
  await emit(db, ws, 'delivery.updated', { deliveryId: d.id, status: 'confirmed', permalink }, { runId: d.run_id });
  await refreshRunStatus(db, ws, d.run_id);
}

/** Re-enqueue deliveries that were held by a pause or the kill switch once the hold is lifted. */
export async function releaseHeld(db: Db, ws: string, runId?: string) {
  const rows = await many(db, `update deliveries set hold_reason = null, updated_at = now()
    where status = 'scheduled' and hold_reason is not null and ($1::uuid is null or run_id = $1) returning id, due_at`, [runId ?? null]);
  for (const r of rows) await enqueue(db, 'deliver', { workspaceId: ws, deliveryId: r.id }, { runAt: new Date(Math.max(Date.now(), new Date(r.due_at).getTime())), jobKey: `deliver:${r.id}` });
  return rows.length;
}

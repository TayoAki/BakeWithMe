// Engagement on published posts. Numbers are read from Instagram on a schedule and kept on the delivery, so
// screens and the weekly report never call Instagram while someone is waiting.
import { emit, many, one, ownerPool, withWorkspace, type Db } from '../db.js';
import { storage } from '../lib/storage.js';
import { toLocal } from '../lib/time.js';
import { adapterFor, toProviderConnection } from '../providers/index.js';
import { ProviderError, type MediaStats } from '../providers/types.js';

const RECENT = `d.status = 'confirmed' and d.removed_at is null and d.provider_media_id is not null and d.confirmed_at > now() - interval '30 days'
  and (p.kind <> 'story' or d.confirmed_at > now() - interval '24 hours')`; // Instagram keeps Story numbers for a day
// New posts move fast, so they are read hourly for two days and daily after that.
const DUE = `${RECENT} and (d.stats_at is null or (d.confirmed_at > now() - interval '48 hours' and d.stats_at < now() - interval '50 minutes') or d.stats_at < now() - interval '23 hours')`;

/** Reads fresh numbers for one workspace's posts. `manual` is the agent pressing refresh: everything recent, at most every two minutes. */
export async function refreshWorkspaceStats(ws: string, manual = false): Promise<{ updated: number; partial: boolean }> {
  const rows = await withWorkspace(ws, (db) => many(db, `select d.id, d.run_id, d.provider_media_id, d.connection_id, p.kind from deliveries d join post_versions p on p.id = d.post_version_id
    where ${manual ? `${RECENT} and (d.stats_at is null or d.stats_at < now() - interval '2 minutes')` : DUE} order by d.confirmed_at desc limit 60`));
  if (!rows.length) return { updated: 0, partial: false };
  const conns = await withWorkspace(ws, (db) => many(db, `select * from connections where id = any($1) and state = 'active'`, [[...new Set(rows.map((r) => r.connection_id))]]));
  let updated = 0, partial = false;
  const stopped = new Set<string>();
  for (const r of rows) {
    const conn = conns.find((c) => c.id === r.connection_id);
    if (!conn || stopped.has(conn.id)) continue;
    let stats: MediaStats;
    try { stats = await adapterFor(conn.provider).insights(toProviderConnection(conn), r.provider_media_id, r.kind === 'story' ? 'story' : r.kind === 'reel' ? 'reel' : 'feed'); }
    catch (e) {
      // A rate limit or a lost connection ends this pass for the account; one unreadable post does not.
      if (e instanceof ProviderError && (e.opts.retryAfterSeconds || e.opts.reconnect)) stopped.add(conn.id);
      continue;
    }
    partial ||= stats.partial;
    await withWorkspace(ws, async (db) => {
      await db.query('update deliveries set stats = $2, stats_at = now() where id = $1', [r.id, stats]);
      if (conn.can_insights === stats.partial) { await db.query('update connections set can_insights = $2 where id = $1', [conn.id, !stats.partial]); conn.can_insights = !stats.partial; }
    });
    updated++;
  }
  if (updated) await withWorkspace(ws, (db) => emit(db, ws, 'stats.updated', { updated }));
  return { updated, partial };
}

export async function syncAllStats() {
  const rows = await many(ownerPool, `select distinct d.workspace_id from deliveries d join post_versions p on p.id = d.post_version_id join workspaces w on w.id = d.workspace_id where not w.kill_switch and ${DUE}`);
  for (const r of rows) {
    try { await refreshWorkspaceStats(r.workspace_id); }
    catch (e) { console.warn(JSON.stringify({ level: 'warn', kind: 'stats_sync_failed', workspaceId: r.workspace_id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  }
}

const sum = (rows: { stats: MediaStats | null }[], k: keyof MediaStats) => rows.reduce((n, r) => n + (typeof r.stats?.[k] === 'number' ? (r.stats[k] as number) : 0), 0);
export const totals = (rows: { stats: MediaStats | null }[]) => ({
  measured: rows.filter((r) => r.stats).length, views: sum(rows, 'views'), reach: sum(rows, 'reach'), likes: sum(rows, 'likes'), comments: sum(rows, 'comments'),
  saves: sum(rows, 'saves'), shares: sum(rows, 'shares'), interactions: sum(rows, 'interactions'), partial: rows.some((r) => r.stats?.partial),
});

/** Everything published through the app in the last 90 days, newest first, with its latest numbers. */
export async function publishedContent(db: Db, zone: string) {
  const rows = await many(db, `select d.id, d.run_id as "runId", d.permalink, d.confirmed_at as "publishedAt", d.stats, d.stats_at as "statsAt", p.kind, p.caption, l.title as "listingTitle",
      (select a.object_key from assets a where a.id = p.asset_ids[1]) as key
    from deliveries d join post_versions p on p.id = d.post_version_id join workflow_runs r on r.id = d.run_id join listings l on l.id = r.listing_id
    where d.status = 'confirmed' and d.confirmed_at > now() - interval '90 days' order by d.confirmed_at desc limit 90`);
  const posts = await Promise.all(rows.map(async ({ key, ...r }) => ({ ...r, publishedLocal: toLocal(r.publishedAt, zone), media: key ? await storage.signedUrl(key, 3600) : null })));
  const conn = await one(db, `select handle, provider, can_insights from connections where state = 'active' order by can_publish desc, created_at limit 1`);
  const week = posts.filter((p) => Date.now() - new Date(p.publishedAt).getTime() < 7 * 86400_000);
  return { posts, last7: totals(week), last30: totals(posts.filter((p) => Date.now() - new Date(p.publishedAt).getTime() < 30 * 86400_000)),
    connection: conn ? { handle: conn.handle as string, canInsights: Boolean(conn.can_insights) || conn.provider === 'sandbox' } : null };
}

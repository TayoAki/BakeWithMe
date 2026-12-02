import { afterAll, describe, expect, it } from 'vitest';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { HttpError } from '../lib/http.js';
import { addReel, campaignView, removeReel } from '../modules/campaign.js';
import { approveBatch, deliver } from '../modules/delivery.js';
import { buildDesign, checkDesign } from '../modules/design.js';
import { activePreset } from '../modules/presets.js';
import { buildReportData, plainSummary } from '../modules/routines.js';
import { publishedContent, refreshWorkspaceStats, totals } from '../modules/stats.js';
import { statsFromInsights } from '../providers/types.js';
import { sandboxAdapter } from '../providers/sandbox.js';
import { approve, currentPosts, deliveries, draftedRun, makeDue, makeWorkspace, runStatus, ZONE } from './helpers.js';

afterAll(closePools);
const deliverAll = async (ws: string, runId: string) => { for (const d of await deliveries(ws, runId)) await deliver(ws, d.id); };
// The smallest thing that looks like an MP4: a file-type box.
const mp4 = (seed = 1) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, seed)]);
const video = (seed = 1) => ({ name: 'tour.mp4', mime: 'video/mp4', body: mp4(seed) });

describe('stories', () => {
  it('a launch drafts a tall story whose text stays clear of Instagram controls', async () => {
    const w = await makeWorkspace();
    const { campaignId } = await draftedRun(w);
    const story = (await withWorkspace(w.ws, (db) => many(db, 'select kind, slot, design from post_versions where campaign_id = $1 and is_current order by slot', [campaignId])))[3];
    expect(story).toMatchObject({ kind: 'story', slot: 4 });
    expect(story.design).toMatchObject({ width: 1080, height: 1920 });
    const text = story.design.pages[0].elements.filter((e: any) => e.type === 'text');
    expect(text.every((e: any) => e.y >= 250 && e.y + e.h <= 1920 - 250)).toBe(true);
    expect(checkDesign(story.design, true)).toBeNull();
    expect(checkDesign(story.design)).toMatch(/1350/);
    const post = buildDesign({ title: 't', preset: await withWorkspace(w.ws, (db) => activePreset(db)), slides: [{ photoAssetId: null, eyebrow: 'A', headline: 'B', sub: 'C', footer: 'D' }], brand: {}, photoUrl: () => '' });
    expect(post.height).toBe(1350);
    expect(checkDesign({ ...story.design, pages: [...story.design.pages, ...story.design.pages] }, true)).toMatch(/single page/);
  });

  it('publishes as a story with no caption and stays off the profile grid', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    expect(await runStatus(w.ws, runId)).toBe('completed');
    const media = (await ownerPool.query(`select kind, caption from sandbox_media where account_id = $1 and status = 'PUBLISHED' and kind = 'story'`, [w.accountId])).rows;
    expect(media).toEqual([{ kind: 'story', caption: null }]);
    const grid = await sandboxAdapter.recentMedia({ accountId: w.accountId, handle: 'x', token: null });
    expect(grid.length).toBe(3);
  });
});

describe('reels', () => {
  it('an uploaded video joins the launch, is approved on its own once the rest is scheduled, and publishes as a reel', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId);
    const reel = await addReel(w.ws, w.userId, campaignId, video(), true);
    const view = await withWorkspace(w.ws, (db) => campaignView(db, campaignId));
    expect(view.map((p) => p.kind)).toEqual(['photo', 'photo', 'carousel', 'story', 'reel']);
    expect(view[4]).toMatchObject({ images: [] });
    expect(view[4].video).toMatch(/reel-.*\.mp4/);
    expect(view[4].caption).toContain('Message me');
    // The four scheduled posts keep their times; only the reel needs approving.
    const out = await withWorkspace(w.ws, (db) => approveBatch(db, w.ws, w.userId, campaignId, { connectionId: w.connectionId, zone: ZONE, items: [{ postVersionId: reel.id, version: reel.version, scheduledLocal: '2031-03-04T17:00' }] }));
    expect(out.map((o) => o.slot)).toEqual([5]);
    expect((await deliveries(w.ws, runId)).filter((d) => d.status === 'scheduled').length).toBe(5);
    await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    const media = (await ownerPool.query(`select kind, caption, image_urls from sandbox_media where account_id = $1 and kind = 'reel'`, [w.accountId])).rows;
    expect(media.length).toBe(1);
    expect(media[0].image_urls[0]).toMatch(/\.mp4/);
    expect(await runStatus(w.ws, runId)).toBe('completed');
    await expect(addReel(w.ws, w.userId, campaignId, video(2), true)).rejects.toMatchObject({ status: 409 });
  });

  it('leaving the reel out of a first approval is refused, and so are files that are not video', async () => {
    const w = await makeWorkspace();
    const { campaignId } = await draftedRun(w);
    await expect(addReel(w.ws, w.userId, campaignId, { name: 'a.mp4', mime: 'video/mp4', body: Buffer.from('this is not a video file at all') }, true)).rejects.toMatchObject({ status: 422 });
    await expect(addReel(w.ws, w.userId, campaignId, video(), false)).rejects.toMatchObject({ status: 422 });
    const reel = await addReel(w.ws, w.userId, campaignId, video(), true);
    const four = (await currentPosts(w.ws, campaignId)).filter((p) => p.id !== reel.id);
    const go = (posts: { id: string; version: number }[]) => withWorkspace(w.ws, (db) => approveBatch(db, w.ws, w.userId, campaignId, { connectionId: w.connectionId, zone: ZONE,
      items: posts.map((p, i) => ({ postVersionId: p.id, version: p.version, scheduledLocal: `2031-03-0${i + 1}T09:00` })) }));
    await expect(go(four)).rejects.toMatchObject({ status: 422 });
    // Replacing the video keeps the caption and makes a new version; removing it leaves the launch as it was.
    const again = await addReel(w.ws, w.userId, campaignId, video(3), true);
    expect(again.version).toBe(2);
    await removeReel(w.ws, w.userId, again.id);
    expect((await go(four)).length).toBe(4);
    await expect(removeReel(w.ws, w.userId, four[0].id)).rejects.toBeInstanceOf(HttpError);
  });
});

describe('engagement', () => {
  it('reads Instagram numbers for published posts, keeps them on the post and totals them', async () => {
    const w = await makeWorkspace();
    const { runId, campaignId } = await draftedRun(w);
    await approve(w, campaignId); await makeDue(w.ws, runId); await deliverAll(w.ws, runId);
    expect(await refreshWorkspaceStats(w.ws)).toMatchObject({ updated: 4, partial: false });
    expect((await refreshWorkspaceStats(w.ws)).updated).toBe(0); // nothing is due again for an hour
    const ds = await withWorkspace(w.ws, (db) => many(db, `select d.stats, p.kind from deliveries d join post_versions p on p.id = d.post_version_id where d.run_id = $1 order by p.slot`, [runId]));
    expect(ds[0].stats.reach).toBeGreaterThan(0);
    expect(ds[0].stats.interactions).toBe(ds[0].stats.likes + ds[0].stats.comments + ds[0].stats.saves + ds[0].stats.shares);
    expect(ds[3].stats).toMatchObject({ likes: null, saves: null }); // a story reports replies, not likes
    const c = await withWorkspace(w.ws, (db) => publishedContent(db, ZONE));
    expect(c.posts.length).toBe(4);
    expect(c.last7).toMatchObject({ measured: 4, reach: ds.reduce((n, d) => n + d.stats.reach, 0) });
    const week = (await withWorkspace(w.ws, (db) => one(db, `select to_char(date_trunc('week', now() at time zone $1), 'YYYY-MM-DD') as d`, [ZONE]))).d;
    const report = await withWorkspace(w.ws, (db) => buildReportData(db, week, ZONE));
    expect(report.engagement).toMatchObject({ measured: 4, interactions: c.last7.interactions });
    expect(report.content[0].stats.interactions).toBeGreaterThanOrEqual(report.content[1].stats.interactions);
    expect(plainSummary(report)).toMatch(/reached [\d,]+ accounts/);
    // Another workspace never sees these numbers.
    const other = await makeWorkspace();
    expect((await withWorkspace(other.ws, (db) => publishedContent(db, ZONE))).posts).toEqual([]);
  });

  it('understands both shapes Instagram uses for insights and adds up partial numbers', () => {
    const s = statsFromInsights([{ name: 'reach', values: [{ value: 120 }] }, { name: 'saved', total_value: { value: 7 } }, { name: 'total_interactions', values: [{ value: 30 }] }]);
    expect(s).toMatchObject({ reach: 120, saves: 7, interactions: 30, likes: null, partial: false });
    expect(totals([{ stats: s }, { stats: null }, { stats: { ...s, reach: null, likes: 4, partial: true } }])).toMatchObject({ measured: 2, reach: 120, likes: 4, saves: 14, partial: true });
  });
});

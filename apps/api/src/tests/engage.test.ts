import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { DAILY, FILLER, act, commentOk, engageList, refresh, savePlan } from '../modules/engage.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { setDiscovery, type FoundPost } from '../providers/discovery.js';
import { makeWorkspace } from './helpers.js';

afterAll(async () => { setDiscovery(null); await closePools(); });
const post = (shortcode: string, handle: string, caption: string, extra: Partial<FoundPost> = {}): FoundPost => ({ shortcode, url: `https://www.instagram.com/p/${shortcode}/`, handle, caption, postedAt: new Date(Date.now() - 86400_000).toISOString(), likes: 40, comments: 6, ad: false, video: false, ...extra });

describe('engage: where to take part', () => {
  it('keeps a drafted comment only when it is about their post and says something', () => {
    expect(commentOk('The hand-rolled lapel on that jacket is rarely done that cleanly.', 'nyonicouture')).toBe(true);
    for (const bad of ['Nice!', 'Check out our shop for more like this, link in bio.', 'We make these too, from $95.', 'So true. Visit https://example.com', 'Agreed, said @nyonicouture', 'Lovely work on the lapel 😍🔥', 'Wonderful detail on the cuff #menswear'])
      expect(commentOk(bad, 'nyonicouture')).toBe(false);
    expect(FILLER.test('Love this, truly stunning work')).toBe(true);
    expect(FILLER.test('Is the canvas hand-padded or fused on this one?')).toBe(false);
  });

  it('lists posts from the brand\'s community and the accounts it follows, never its own, never twice, and tracks what was done', async () => {
    const w = await makeWorkspace();
    const calls: string[] = [];
    setDiscovery({
      async account(h) { calls.push(`@${h}`); return h === 'tailor.friend' ? [post('AAAAA1', h, 'Fitting day for a three-piece in navy flannel, shoulders set by hand.'), post('AAAAA2', h, 'A paid partnership worth reading about in full detail here.', { ad: true })] : h === 'maya' ? [post('BBBBB1', h, 'We finally moved into the new place and I need a suit for the housewarming.')] : []; },
      async hashtag(t) { calls.push(`#${t}`); return [post('CCCCC1', 'stranger', 'A long caption about tailoring that a model would have to judge for fit.'), post('OWN001', w.accountId.replace(/^sbx_/, ''), 'Our own post under the same tag, which must never be listed.')]; },
    });
    await expect(refresh(w.ws, w.userId)).rejects.toMatchObject({ status: 422 });
    await ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`dm_maya_${Date.now()}`, w.accountId, 'dm', 'igsid_maya', 'maya', 'Do you have this in navy?']);
    await syncWorkspaceInbox(w.ws);
    await withWorkspace(w.ws, (db) => savePlan(db, w.ws, w.userId, { topics: ['#Made To Measure'], accounts: ['@Tailor.Friend', 'https://www.instagram.com/tailor.friend/'] }));
    expect((await withWorkspace(w.ws, (db) => engageList(db, w.ws))).plan).toMatchObject({ topics: ['madetomeasure'], accounts: ['tailor.friend'] });
    const r = await refresh(w.ws, w.userId);
    expect(calls.sort()).toEqual(['#madetomeasure', '@maya', '@tailor.friend']);
    // With no model to judge, topic posts are left out; the ad and the brand's own post never appear.
    expect(r).toMatchObject({ added: 2, failed: [] });
    const list = await withWorkspace(w.ws, (db) => engageList(db, w.ws));
    expect(list.daily).toBe(DAILY);
    expect(list.queue.map((q) => [q.source, q.handle])).toEqual([['community', 'maya'], ['account', 'tailor.friend']]);
    // Looking again straight away is refused, and nothing is listed twice.
    await expect(refresh(w.ws, w.userId)).rejects.toMatchObject({ status: 429 });
    await withWorkspace(w.ws, (db) => db.query(`update workspaces set engage = engage - 'refreshedAt' where id = $1`, [w.ws]));
    expect((await refresh(w.ws, w.userId)).added).toBe(0);
    await withWorkspace(w.ws, (db) => act(db, w.ws, w.userId, list.queue[0].id, { status: 'done', said: 'Congratulations on the move. Navy flannel would suit a housewarming well.' }));
    await withWorkspace(w.ws, (db) => act(db, w.ws, w.userId, list.queue[1].id, { status: 'skipped' }));
    const after = await withWorkspace(w.ws, (db) => engageList(db, w.ws));
    expect(after).toMatchObject({ doneToday: 1, queue: [], week: { done: 1, skipped: 1, accounts: 1 } });
    expect(after.recent[0]).toMatchObject({ handle: 'maya', said: 'Congratulations on the move. Navy flannel would suit a housewarming well.' });
  });
});

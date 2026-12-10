import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { DAILY, FILLER, act, commentOk, engageList, liftOf, refresh, savePlan } from '../modules/engage.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { setDiscovery, type FoundPost } from '../providers/discovery.js';
import { makeWorkspace } from './helpers.js';

afterAll(async () => { setDiscovery(null); await closePools(); });
const post = (shortcode: string, handle: string, caption: string, extra: Partial<FoundPost> = {}): FoundPost => ({ shortcode, url: `https://www.instagram.com/p/${shortcode}/`, handle, caption, postedAt: new Date(Date.now() - 86400_000).toISOString(), likes: 40, comments: 6, plays: null, ad: false, video: false, ...extra });

describe('engage: where to take part', () => {
  it('keeps a drafted comment only when it is about their post and says something', () => {
    expect(commentOk('The hand-rolled lapel on that jacket is rarely done that cleanly.', 'nyonicouture')).toBe(true);
    for (const bad of ['Nice!', 'Check out our shop for more like this, link in bio.', 'We make these too, from $95.', 'So true. Visit https://example.com', 'Agreed, said @nyonicouture', 'Lovely work on the lapel 😍🔥', 'Wonderful detail on the cuff #menswear'])
      expect(commentOk(bad, 'nyonicouture')).toBe(false);
    expect(FILLER.test('Love this, truly stunning work')).toBe(true);
    expect(FILLER.test('Is the canvas hand-padded or fused on this one?')).toBe(false);
  });

  it('marks a post as going viral only when it runs well ahead of the posts beside it, has real numbers and is recent', () => {
    const quiet = [1, 2, 3, 4].map((n) => post(`QUIET${n}`, `maker${n}`, 'An ordinary post about cloth and thread.', { likes: 100 + n, comments: 2 }));
    const hit = post('HITHIT1', 'bigmaker', 'Three mistakes with a first suit.', { likes: 2400, comments: 90 });
    const old = post('OLDOLD1', 'oldmaker', 'An old hit from last year.', { likes: 5000, comments: 200, postedAt: new Date(Date.now() - 200 * 86400_000).toISOString() });
    const small = [post('SMALL01', 'a', 'x', { likes: 2, comments: 0 }), post('SMALL02', 'b', 'x', { likes: 3, comments: 0 }), post('SMALL03', 'c', 'x', { likes: 2, comments: 0 }), post('SMALL04', 'd', 'x', { likes: 30, comments: 1 })];
    const l = liftOf([...quiet, hit, old]);
    expect(l.get('HITHIT1')).toMatchObject({ viral: true });
    expect(l.get('HITHIT1')!.lift).toBeGreaterThan(10);
    expect(l.get('OLDOLD1')!.viral).toBe(false);
    expect(l.get('QUIET1')!.viral).toBe(false);
    // Ten times a tiny number is still a tiny number, and views alone count for little.
    expect(liftOf(small).get('SMALL04')!.viral).toBe(false);
    expect(liftOf([...quiet, post('VIEWS01', 'v', 'x', { likes: 10, comments: 0, plays: 60000 })]).get('VIEWS01')!.viral).toBe(true);
  });

  it('lists what is going viral from accounts and searches apart from the daily list, and records what was done with it', async () => {
    const w = await makeWorkspace();
    const batch = (h: string) => [...[1, 2, 3, 4].map((n) => post(`${h.slice(0, 3).toUpperCase()}Q${n}x`, h, 'An ordinary post about a fitting day at the workshop.', { likes: 90 + n })), post(`${h.slice(0, 3).toUpperCase()}HITx`, h, 'The one mistake everyone makes with a first suit, shown on the form.', { likes: 4000, comments: 300, plays: 90000, video: true })];
    const asked: string[] = [];
    setDiscovery({ async account(h) { return batch(h); }, async hashtag() { return []; }, async reels(q) { asked.push(q); return batch('searched').map((p, i) => ({ ...p, handle: `found${i}` })); } });
    await withWorkspace(w.ws, (db) => savePlan(db, w.ws, w.userId, { accounts: ['tailor.friend'], searches: ['Wedding Suit'], community: false }));
    const r = await refresh(w.ws, w.userId);
    expect(asked).toEqual(['wedding suit']);
    // With no model, only the followed account is listed: two ordinary posts at most, and its hit. Search finds are left for a judge.
    expect(r.added).toBe(2);
    const list = await withWorkspace(w.ws, (db) => engageList(db, w.ws));
    expect(list.trending.map((t) => [t.handle, t.viral])).toEqual([['tailor.friend', true]]);
    expect(list.trending[0].lift).toBeGreaterThan(10);
    expect(list.queue.every((q) => !q.viral)).toBe(true);
    await withWorkspace(w.ws, (db) => act(db, w.ws, w.userId, list.trending[0].id, { status: 'new', did: 'reposted' }));
    await withWorkspace(w.ws, (db) => act(db, w.ws, w.userId, list.trending[0].id, { status: 'done', did: 'reposted', said: 'How do you mark the balance on the form before the first fitting?' }));
    const after = await withWorkspace(w.ws, (db) => engageList(db, w.ws));
    expect(after.trending).toEqual([]);
    expect(after.recent[0]).toMatchObject({ handle: 'tailor.friend', did: ['reposted'] });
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

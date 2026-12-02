import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { commentFromEvent, outstandAdapter, outstandInbox, tenantOf, verifyOutstandSignature, workspaceAccounts } from '../providers/outstand.js';
import { ProviderError } from '../providers/types.js';

// Outstand is stood in for by a function that answers each request, and records what was asked.
type Call = { method: string; path: string; body: any; headers: Record<string, string> };
let calls: Call[] = [];
let answer: (c: Call) => { status?: number; json: unknown };
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  (config as any).outstandKey = 'ost_test'; (config as any).outstandWebhookSecret = 'whsec';
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const c: Call = { method: init.method ?? 'GET', path: String(url).replace('https://api.outstand.so', ''), body: init.body ? JSON.parse(init.body) : null, headers: init.headers ?? {} };
    calls.push(c);
    const a = answer(c);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });
const conn = { accountId: 'acctA', handle: 'dana.rivera.homes', token: null };
const media = (n: number) => `https://app.example/media/ws/x/listings/y/render-${n}.jpg?exp=${Math.floor(Date.now() / 1000) + 3600}&sig=s`;

describe('Outstand publishing', () => {
  it('prepares a carousel locally, sends it once with an idempotency key, and waits for Instagram', async () => {
    let polls = 0;
    answer = (c) => c.method === 'POST' ? { json: { success: true, post: { id: 'P1', socialAccounts: [{ id: 'acctA', status: 'pending' }] } } }
      : { json: { success: true, post: { id: 'P1', containers: [{ content: 'Take a tour.' }], socialAccounts: [{ id: 'acctA', status: ++polls < 2 ? 'pending' : 'published', platformPostUrl: 'https://www.instagram.com/p/abc/', publishedAt: '2026-12-03T14:00:00Z' }] } } };
    const kids = [await outstandAdapter.createContainer(conn, { kind: 'carousel_item', imageUrl: media(1), altText: 'Kitchen' }), await outstandAdapter.createContainer(conn, { kind: 'carousel_item', imageUrl: media(2) })];
    const box = await outstandAdapter.createContainer(conn, { kind: 'carousel', children: kids, caption: 'Take a tour.' });
    expect(calls).toHaveLength(0); // nothing reaches Outstand until the publish step
    expect(await outstandAdapter.containerStatus(conn, box)).toBe('FINISHED');
    expect(await outstandAdapter.publish(conn, box)).toBe('P1');
    const sent = calls[0];
    expect(sent).toMatchObject({ method: 'POST', path: '/v1/posts', body: { accounts: ['acctA'], containers: [{ content: 'Take a tour.', media: [{ filename: 'render-1.jpg', altText: 'Kitchen' }, { filename: 'render-2.jpg' }] }] } });
    expect(sent.body.instagram).toBeUndefined();
    expect(sent.headers.authorization).toBe('Bearer ost_test');
    // Asking again for the same prepared post carries the same key, so it can never publish twice.
    polls = 5; await outstandAdapter.publish(conn, box);
    const again = calls.filter((c) => c.method === 'POST')[1];
    expect(again.headers['idempotency-key']).toBe(sent.headers['idempotency-key']);
    const other = await outstandAdapter.createContainer(conn, { kind: 'carousel', children: kids, caption: 'Take a tour.' });
    await outstandAdapter.publish(conn, other);
    expect(calls.filter((c) => c.method === 'POST')[2].headers['idempotency-key']).not.toBe(sent.headers['idempotency-key']);
    expect(await outstandAdapter.media(conn, 'P1')).toMatchObject({ id: 'P1', permalink: 'https://www.instagram.com/p/abc/', caption: 'Take a tour.' });
  });

  it('sends a story as a story and a video as a reel, and reports why Instagram refused', async () => {
    answer = (c) => c.method === 'POST' ? { json: { post: { id: 'P2' } } } : { json: { post: { id: 'P2', socialAccounts: [{ id: 'acctA', status: 'published' }] } } };
    await outstandAdapter.publish(conn, await outstandAdapter.createContainer(conn, { kind: 'story', imageUrl: media(3) }));
    expect(calls[0].body).toMatchObject({ instagram: { publishAsStory: true }, containers: [{ content: '' }] });
    calls = [];
    await outstandAdapter.publish(conn, await outstandAdapter.createContainer(conn, { kind: 'reel', videoUrl: 'https://app.example/media/ws/x/listings/y/reel-1.mp4?exp=9999999999&sig=s', caption: 'Walk through.' }));
    expect(calls[0].body.containers[0]).toMatchObject({ content: 'Walk through.', media: [{ filename: 'reel-1.mp4' }] });
    expect(calls[0].body.containers[0].media[0].altText).toBeUndefined();
    answer = (c) => c.method === 'POST' ? { json: { post: { id: 'P3' } } } : { json: { post: { id: 'P3', socialAccounts: [{ id: 'acctA', status: 'failed', error: 'Access token has expired' }] } } };
    const box = await outstandAdapter.createContainer(conn, { kind: 'photo', imageUrl: media(4), caption: 'x' });
    await expect(outstandAdapter.publish(conn, box)).rejects.toMatchObject({ outcome: 'definite', opts: { reconnect: true } });
    // A gateway failure while creating the post may still have created it.
    answer = () => ({ status: 502, json: { error: 'bad gateway' } });
    await expect(outstandAdapter.publish(conn, box)).rejects.toMatchObject({ outcome: 'unknown' });
    // Links signed too long ago are prepared again rather than sent stale.
    const old = await outstandAdapter.createContainer(conn, { kind: 'photo', imageUrl: `https://app.example/media/a.jpg?exp=${Math.floor(Date.now() / 1000) - 5}&sig=s` });
    expect(await outstandAdapter.containerStatus(conn, old)).toBe('EXPIRED');
    await expect(outstandAdapter.containerStatus(conn, 'container_abc')).rejects.toBeInstanceOf(ProviderError);
  });

  it('reads numbers for this account only and says when only part is known', async () => {
    answer = () => ({ json: { metrics_by_account: [{ social_account: { id: 'other' }, metrics: { likes: 999 } }, { social_account: { id: 'acctA' }, metrics: { likes: 12, comments: 3, shares: 2, views: 400, reach: 310, platform_specific: { saves: 5, total_interactions: 22 } } }] } });
    expect(await outstandAdapter.insights(conn, 'P1', 'feed')).toMatchObject({ likes: 12, comments: 3, shares: 2, saves: 5, views: 400, reach: 310, interactions: 22, partial: false });
    answer = () => ({ json: { metrics_by_account: [{ social_account: { id: 'acctA' }, metrics: null, metrics_error: { message: 'Insights are not ready' } }] } });
    await expect(outstandAdapter.insights(conn, 'P1', 'feed')).rejects.toThrow(/not ready/);
  });
});

describe('Outstand accounts, inbox and webhooks', () => {
  it('only ever returns accounts tagged with the workspace', async () => {
    const ws = '11111111-2222-4333-8444-555555555555';
    answer = () => ({ json: { data: [{ id: 'a', network: 'instagram', username: 'mine', tenant_id: tenantOf(ws) }, { id: 'b', network: 'instagram', username: 'theirs', tenant_id: 'ros_someone-else' }, { id: 'c', network: 'tiktok', username: 'tt', tenant_id: tenantOf(ws) }, { id: 'd', network: 'instagram', username: 'untagged', tenant_id: null }] } });
    expect((await workspaceAccounts(ws)).map((a) => a.id)).toEqual(['a']);
    expect(calls[0].path).toContain(`tenantId=${tenantOf(ws)}`);
    expect(tenantOf(ws)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('turns conversations and comments into inbox items, and replies where each came from', async () => {
    const now = Date.now(), iso = (ms: number) => new Date(now - ms).toISOString();
    answer = (c) => {
      if (c.path.startsWith('/v1/conversations?')) return { json: { data: [{ id: 'C1', participantUsername: 'maya.keller', lastInboundAt: iso(60_000) }, { id: 'C2', participantDisplayName: 'Old Chat', lastInboundAt: iso(9 * 86400_000) }, { id: 'C3', participantUsername: 'answered', lastInboundAt: iso(30_000) }] } };
      if (c.path.startsWith('/v1/conversations/C1/messages') && c.method === 'GET') return { json: { data: [{ id: 'M2', direction: 'inbound', content: 'Is it still available?', sentAt: iso(60_000) }, { id: 'M1', direction: 'outbound', content: 'Hi' }] } };
      if (c.path.startsWith('/v1/conversations/C3/messages')) return { json: { data: [{ id: 'M9', direction: 'outbound', content: 'Yes!', sentAt: iso(10_000) }, { id: 'M8', direction: 'inbound', content: 'Hello?', sentAt: iso(30_000) }] } };
      if (c.path.startsWith('/v1/posts?')) return { json: { posts: [{ id: 'P1', containers: [{ content: 'Just listed.' }], socialAccounts: [{ id: 'acctA', status: 'published' }] }, { id: 'P9', socialAccounts: [{ id: 'acctA', status: 'pending' }] }] } };
      if (c.path.startsWith('/v1/posts/P1/replies') && c.method === 'GET') return { json: { data: [{ id: 'K1', author_username: 'jon_and_priya', text: 'What is the price?', created_at: iso(120_000), replies: [] }, { id: 'K2', author_username: 'fan', text: 'Love it', created_at: iso(120_000), replies: [{ author_username: 'dana.rivera.homes' }] }, { id: 'K3', author_username: 'dana.rivera.homes', text: 'Thanks all', created_at: iso(100_000) }] } };
      if (c.method === 'POST' && c.path === '/v1/conversations/C2/messages') return { status: 422, json: { error: 'The messaging window has expired; supply instagram.tag to reply for up to 7 days' } };
      return { status: 202, json: { success: true } };
    };
    const items = await outstandInbox.fetch(conn, new Date(now - 3600_000));
    expect(items.map((i) => [i.kind, i.externalId, i.externalRef, i.fromHandle, i.body])).toEqual([['dm', 'M2', 'C1', 'maya.keller', 'Is it still available?'], ['comment', 'K1', 'P1', 'jon_and_priya', 'What is the price?']]);
    expect(items[1].context).toBe('Just listed.');
    calls = [];
    await outstandInbox.reply(conn, { kind: 'dm', externalId: 'M2', externalRef: 'C1' }, 'Yes, Saturday at 11 works.');
    await outstandInbox.reply(conn, { kind: 'comment', externalId: 'K1', externalRef: 'P1' }, 'It is $1,285,000.');
    expect(calls.map((c) => [c.path, c.body])).toEqual([['/v1/conversations/C1/messages', { content: 'Yes, Saturday at 11 works.' }], ['/v1/posts/P1/replies', { content: 'It is $1,285,000.', parent_comment_id: 'K1', account_username: 'dana.rivera.homes' }]]);
    await expect(outstandInbox.message(conn, 'C2', 'Checking in')).rejects.toThrow(/within 24 hours/);
  });

  it('accepts only webhooks signed with the shared secret', () => {
    const body = JSON.stringify({ event: 'message.received', data: { conversationId: 'C1' } });
    const good = `sha256=${createHmac('sha256', 'whsec').update(body).digest('hex')}`;
    expect(verifyOutstandSignature(body, good)).toBe(true);
    expect(verifyOutstandSignature(`${body} `, good)).toBe(false);
    expect(verifyOutstandSignature(body, `sha256=${createHmac('sha256', 'wrong').update(body).digest('hex')}`)).toBe(false);
    expect(verifyOutstandSignature(body, undefined)).toBe(false);
    (config as any).outstandWebhookSecret = '';
    expect(verifyOutstandSignature(body, good)).toBe(false); // no secret configured: nothing is accepted
  });

  it('answers a comment in a direct message, addressed to the commenter', async () => {
    answer = () => ({ status: 201, json: { success: true } });
    await outstandInbox.privateReply!(conn, { externalId: 'K1', authorRef: '17841400000000000' }, 'Here is the guide: https://app.example/p/guide');
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/v1/conversations', body: { social_account_id: 'acctA', content: 'Here is the guide: https://app.example/p/guide', instagram: { comment_id: 'K1', author_id: '17841400000000000' } } });
    await expect(outstandInbox.privateReply!(conn, { externalId: 'K1', authorRef: null }, 'x')).rejects.toThrow(/only be answered in public/);
    answer = () => ({ status: 422, json: { error: 'This comment already received a private reply' } });
    await expect(outstandInbox.privateReply!(conn, { externalId: 'K1', authorRef: '1' }, 'x')).rejects.toThrow(/one private message per comment/);
    const ev = { network: 'instagram', accountId: 'acctA', postId: 'P1', commentId: 'K7', authorId: '178', authorUsername: 'jane.doe', text: 'GUIDE please', isLive: false };
    expect(commentFromEvent(ev, 'dana.rivera.homes')).toMatchObject({ kind: 'comment', externalId: 'K7', externalRef: 'P1', authorRef: '178', fromHandle: 'jane.doe', body: 'GUIDE please' });
    expect(commentFromEvent({ ...ev, isLive: true }, 'dana.rivera.homes')).toBeNull();
    expect(commentFromEvent({ ...ev, authorUsername: 'Dana.Rivera.Homes' }, 'dana.rivera.homes')).toBeNull();
    expect(commentFromEvent({ ...ev, postId: null }, 'x')).toMatchObject({ externalRef: null });
  });
});

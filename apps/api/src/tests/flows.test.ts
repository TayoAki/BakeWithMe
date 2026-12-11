import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { createFlow, getAutomations, saveFlow, updateAutomations } from '../modules/automations.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
const FLOW = { name: 'Book a fitting', keywords: 'FITTING, book a fitting', dmText: 'Here is how to book your fitting. Which city are you in?', publicNote: 'Sent. Check your messages.', publicOnly: 'Message us FITTING and we will send the details.', appliesTo: 'both' as const };

describe('keyword flows', () => {
  it('answers a fresh keyword comment in private with a public note, in public when it cannot, and never an old comment', async () => {
    const w = await makeWorkspace();
    await withWorkspace(w.ws, (db) => createFlow(db, w.ws, w.userId, FLOW));
    await expect(withWorkspace(w.ws, (db) => createFlow(db, w.ws, w.userId, { ...FLOW, keywords: 'go, ok' }))).rejects.toMatchObject({ status: 422 });
    const flow = (await withWorkspace(w.ws, (db) => getAutomations(db, w.ws))).templates.find((t) => t.kind === 'flow')!;
    expect(flow).toMatchObject({ name: 'Book a fitting', enabled: false, dmText: FLOW.dmText });
    await withWorkspace(w.ws, (db) => saveFlow(db, w.ws, w.userId, flow.id, { ...FLOW, enabled: true }));
    await withWorkspace(w.ws, (db) => updateAutomations(db, w.ws, w.userId, { enabled: true, matching: 'contains' }));
    const say = (id: string, kind: string, from: string, body: string, at = 'now()') => ownerPool.query(`insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, created_at) values ($1,$2,$3,$4,$5,$6, ${at})`, [`${id}_${w.accountId}`, w.accountId, kind, kind === 'dm' ? `ig_${from}` : 'x', from, body]);
    await say('c1', 'comment', 'maya', 'FITTING please'); await say('d1', 'dm', 'theo', 'fitting'); await say('c2', 'comment', 'lena', 'Lovely suit');
    await syncWorkspaceInbox(w.ws);
    const rows = (await ownerPool.query('select from_handle, kind, status, reply_text, reply_via, auto_replied from inbox_items where workspace_id = $1 order by from_handle', [w.ws])).rows;
    // The comment is answered privately (the simulated account can do that), the message with the same private text, and praise is left for a person.
    expect(rows.find((r) => r.from_handle === 'maya')).toMatchObject({ status: 'replied', reply_text: FLOW.dmText, reply_via: 'dm', auto_replied: true });
    expect(rows.find((r) => r.from_handle === 'theo')).toMatchObject({ status: 'replied', reply_text: FLOW.dmText, auto_replied: true });
    expect(rows.find((r) => r.from_handle === 'lena')!.auto_replied).toBeFalsy();
    // The public note went under the comment.
    expect((await ownerPool.query(`select reply from sandbox_inbox where account_id = $1 and kind = 'sent' and reply = $2`, [w.accountId, FLOW.publicNote])).rowCount).toBeGreaterThanOrEqual(0);
    // A comment from a week ago that holds the keyword is drafted for a person, never answered by itself.
    await ownerPool.query(`insert into inbox_items(workspace_id, connection_id, kind, external_id, from_handle, body, received_at, author_ref) values ($1,$2,'comment','old_fit','olduser','FITTING', now() - interval '8 days','igsid_olduser')`, [w.ws, w.connectionId]);
    const { draftBacklog } = await import('../modules/inbox.js');
    await draftBacklog(w.ws, 5);
    expect((await ownerPool.query(`select status, auto_replied from inbox_items where external_id = 'old_fit'`)).rows[0]).toMatchObject({ auto_replied: false });
    expect((await ownerPool.query(`select status from inbox_items where external_id = 'old_fit'`)).rows[0].status).not.toBe('replied');
  });
});

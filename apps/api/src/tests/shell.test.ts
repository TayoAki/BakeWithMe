import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { bootstrap, commentAsLead, createDeal, createTask, getContact, getThread, handleOf, listComments, listContacts, listDeals, listTasks, listThreads, markRead, sendMessage, setStage, setThreadStatus, today, toggleTask, updateContact, updateDeal } from '../modules/shell.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
describe('the conversation view for the new shell', () => {
  it('refuses anything that is not a person or thread id', () => {
    expect(handleOf('c_maya.k')).toBe('maya.k');
    expect(handleOf('t_theo_1')).toBe('theo_1');
    for (const bad of ['maya', "c_x' or 1=1", 'c_', 't_UPPER', 'c_a b']) expect(() => handleOf(bad)).toThrow();
  });

  it('reads one person\'s messages as a thread, answers it, and keeps people, deals and follow-ups together', async () => {
    const w = await makeWorkspace();
    const say = (id: string, kind: string, from: string, body: string) => ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${id}_${w.accountId}`, w.accountId, kind, kind === 'dm' ? `ig_${from}` : 'x', from, body]);
    await say('d1', 'dm', 'Maya.K', 'Do you have this in navy?'); await say('d2', 'dm', 'Maya.K', 'And how long does it take?'); await say('c1', 'comment', 'theo', 'I need this suit, how do I order?');
    await syncWorkspaceInbox(w.ws);
    const boot = await withWorkspace(w.ws, (db) => bootstrap(db, w.ws, w.userId));
    expect(boot.me.role).toBe('owner');
    expect(boot.stages.map((s) => s.id)).toEqual(['new', 'contacted', 'qualified', 'won', 'lost']);
    expect(boot.accounts).toHaveLength(1);

    // Two messages from one person are one thread, both unread until it is opened.
    let threads = await withWorkspace(w.ws, (db) => listThreads(db, w.ws));
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ thread: { id: 't_maya.k', unread_count: 2, status: 'open', opened_via: 'dm' }, contact: { id: 'c_maya.k', username: 'maya.k' } });
    await withWorkspace(w.ws, (db) => markRead(db, w.ws, 't_maya.k'));
    expect((await withWorkspace(w.ws, (db) => listThreads(db, w.ws)))[0].thread.unread_count).toBe(0);

    // Answering sends one reply, and the older waiting message is closed with it.
    const sent = await sendMessage(w.ws, w.userId, 't_maya.k', { body: 'Yes, navy is available. About three weeks.' });
    expect(sent).toMatchObject({ direction: 'out', body: 'Yes, navy is available. About three weeks.', source: 'crm' });
    const t = (await withWorkspace(w.ws, (db) => getThread(db, w.ws, 't_maya.k')))!;
    expect(t.messages.map((m) => m.direction)).toEqual(['in', 'in', 'out']);
    expect(t.thread.status).toBe('done');
    // With nothing waiting, a further message still goes out while their last message is under 24 hours old.
    await sendMessage(w.ws, w.userId, 't_maya.k', { body: 'Shall I hold one for a fitting?' });
    expect((await withWorkspace(w.ws, (db) => getThread(db, w.ws, 't_maya.k')))!.messages.filter((m) => m.direction === 'out')).toHaveLength(2);
    // After 24 hours it is refused with the reason.
    await ownerPool.query(`update inbox_items set received_at = now() - interval '30 hours' where workspace_id = $1 and kind = 'dm'`, [w.ws]);
    await expect(sendMessage(w.ws, w.userId, 't_maya.k', { body: 'Still there?' })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/24 hours/) });
    await expect(sendMessage(w.ws, w.userId, 't_nobody', { body: 'Hello' })).rejects.toMatchObject({ status: 409 });
    expect(await withWorkspace(w.ws, (db) => getThread(db, w.ws, 't_nobody'))).toBeNull();

    // People are everyone who wrote; a record is made the first time something is saved about them.
    expect((await withWorkspace(w.ws, (db) => listContacts(db, w.ws))).map((c) => c.contact.username).sort()).toEqual(['maya.k', 'theo']);
    await withWorkspace(w.ws, (db) => updateContact(db, w.ws, 'c_theo', { tags: ['groom'], custom_fields: { email: 'theo@example.com', notes: 'Wedding in June' } }));
    await expect(withWorkspace(w.ws, (db) => updateContact(db, w.ws, 'c_theo', { custom_fields: { email: 'not-an-email' } }))).rejects.toMatchObject({ status: 422 });
    const theo = (await withWorkspace(w.ws, (db) => getContact(db, w.ws, 'c_theo')))!;
    expect(theo.contact).toMatchObject({ tags: ['groom'], custom_fields: { email: 'theo@example.com', notes: 'Wedding in June' }, source: 'comment' });
    expect(theo.stats).toMatchObject({ comments: 1, dms: 0 });

    // A comment becomes a deal; it moves through stages and its value can be set.
    const comments = await withWorkspace(w.ws, (db) => listComments(db, w.ws));
    expect(comments).toHaveLength(1);
    await withWorkspace(w.ws, (db) => commentAsLead(db, w.ws, comments[0].comment.id));
    await withWorkspace(w.ws, (db) => commentAsLead(db, w.ws, comments[0].comment.id));
    let deals = await withWorkspace(w.ws, (db) => listDeals(db, w.ws));
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ contact_id: 'c_theo', stage_id: 'new' });
    await withWorkspace(w.ws, (db) => updateDeal(db, w.ws, deals[0].id, { stage_id: 'qualified', value_cents: 140000, title: 'Custom suit' }));
    await withWorkspace(w.ws, (db) => setStage(db, w.ws, 'c_maya.k', 'contacted'));
    const made = await withWorkspace(w.ws, (db) => createDeal(db, w.ws, { contact_id: 'c_maya.k', title: 'Navy blazer', value_cents: 49500, stage_id: 'new' }));
    expect(made).toMatchObject({ title: 'Navy blazer', value_cents: 49500 });
    deals = await withWorkspace(w.ws, (db) => listDeals(db, w.ws));
    expect(deals.find((d) => d.contact_id === 'c_theo')).toMatchObject({ stage_id: 'qualified', value_cents: 140000, title: 'Custom suit' });
    expect(deals.filter((d) => d.contact_id === 'c_maya.k')).toHaveLength(2);

    // Follow-ups belong to a person, and can be ticked off and back on.
    await withWorkspace(w.ws, (db) => createTask(db, w.ws, w.userId, { title: 'Send fabric swatches', due_at: new Date().toISOString(), contact_id: null, thread_id: 't_maya.k' }));
    await expect(withWorkspace(w.ws, (db) => createTask(db, w.ws, w.userId, { title: 'Nobody', due_at: new Date().toISOString(), contact_id: null, thread_id: null }))).rejects.toMatchObject({ status: 422 });
    const tasks = await withWorkspace(w.ws, (db) => listTasks(db, w.ws));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: 'Send fabric swatches', contact_id: 'c_maya.k', done_at: null, contact: { username: 'maya.k' } });
    await withWorkspace(w.ws, (db) => toggleTask(db, w.ws, w.userId, tasks[0].id));
    expect((await withWorkspace(w.ws, (db) => listTasks(db, w.ws)))[0].done_at).not.toBeNull();

    const td = await withWorkspace(w.ws, (db) => today(db, w.ws));
    expect(td).toMatchObject({ connected: true, waiting: { conversations: 0, comments: 1 } });
    expect(td.leads.open).toBe(3);
    await withWorkspace(w.ws, (db) => setThreadStatus(db, w.ws, 't_maya.k', 'done'));
    // Another workspace sees none of it.
    const other = await makeWorkspace();
    expect(await withWorkspace(other.ws, (db) => listThreads(db, other.ws))).toEqual([]);
    expect(await withWorkspace(other.ws, (db) => getContact(db, other.ws, 'c_theo'))).toBeNull();
  });
});

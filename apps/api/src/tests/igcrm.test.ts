import { afterAll, describe, expect, it } from 'vitest';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { contactActivity, createContact, draftTouch, listContacts, resolveTouch, saveTouch, sendTouch } from '../modules/crm.js';
import { contactFromItem, ingestInbound, listInbox, sendReply, syncWorkspaceInbox } from '../modules/inbox.js';
import { getAutomations, updateTemplate } from '../modules/automations.js';
import { createPage, updatePage } from '../modules/pages.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
const inbound = (accountId: string, kind: 'dm' | 'comment', from: string, body: string) =>
  ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${kind}_${from}_${Date.now()}_${Math.random().toString(36).slice(2)}`, accountId, kind, `igsid_${from}`, from, body]);
const sentTo = async (accountId: string) => (await many(ownerPool, `select from_id, reply from sandbox_inbox where account_id = $1 and kind = 'sent'`, [accountId]));
const contacts = (w: { ws: string; userId: string }) => withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId));

describe('Instagram-first CRM', () => {
  it('turns a DM into a contact and sends the follow-up as a DM while their 24-hour window is open', async () => {
    const w = await makeWorkspace();
    await inbound(w.accountId, 'dm', 'maya.keller', 'Hi! Do you have anything in Decatur under 700k?');
    await syncWorkspaceInbox(w.ws);
    const item = (await withWorkspace(w.ws, (db) => listInbox(db, 'all'))).items[0];
    const made = await withWorkspace(w.ws, (db) => contactFromItem(db, w.ws, w.userId, item.id));
    expect((await withWorkspace(w.ws, (db) => contactFromItem(db, w.ws, w.userId, item.id)))).toEqual({ id: made.id, created: false });
    const c = (await contacts(w)).contacts[0];
    expect(c).toMatchObject({ igHandle: 'maya.keller', igKnown: true, dmOpen: true, email: null });
    expect(c.next).toMatchObject({ channel: 'dm', status: 'planned' });
    expect(c.lastInbound.body).toContain('Decatur');
    const d = await draftTouch(w.ws, w.userId, c.next.id);
    expect(d.subject).toBe('');
    expect(d.body).not.toMatch(/\n\n/);
    const results = await Promise.allSettled([sendTouch(w.ws, w.userId, c.next.id), sendTouch(w.ws, w.userId, c.next.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await sentTo(w.accountId)).toEqual([{ from_id: 'igsid_maya.keller', reply: d.body }]);
    const act = await withWorkspace(w.ws, (db) => contactActivity(db, made.id));
    expect(act.touches[0]).toMatchObject({ status: 'sent', note: 'Sent as an Instagram message' });
    expect(act.messages).toHaveLength(1);
    expect((await withWorkspace(w.ws, (db) => listInbox(db, 'all'))).items[0].contactId).toBe(made.id);
  });

  it('does not send outside the window: it hands the message over and waits for the agent to say it went out', async () => {
    const w = await makeWorkspace();
    await inbound(w.accountId, 'dm', 'old.friend', 'Thinking about selling next year');
    await syncWorkspaceInbox(w.ws);
    await withWorkspace(w.ws, (db) => db.query(`update inbox_items set received_at = now() - interval '3 days'`));
    await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Old Friend', igHandle: '@Old.Friend', stage: 'seller_lead', nextLabel: 'Check in' }));
    const c = (await contacts(w)).contacts[0];
    expect(c).toMatchObject({ igHandle: 'old.friend', igKnown: true, dmOpen: false });
    await draftTouch(w.ws, w.userId, c.next.id);
    const r = await sendTouch(w.ws, w.userId, c.next.id);
    expect(r.sent).toBe(false);
    expect(r.manual).toMatchObject({ handle: 'old.friend', url: 'https://ig.me/m/old.friend' });
    expect(r.manual!.reason).toMatch(/more than 24 hours/);
    expect(await sentTo(w.accountId)).toHaveLength(0);
    expect((await withWorkspace(w.ws, (db) => one(db, 'select status from touches where id = $1', [c.next.id]))).status).toBe('draft');
    await withWorkspace(w.ws, (db) => resolveTouch(db, w.ws, w.userId, c.next.id, 'done'));
    expect((await withWorkspace(w.ws, (db) => one(db, 'select status, note from touches where id = $1', [c.next.id])))).toEqual({ status: 'sent', note: 'Sent by you on Instagram' });
  });

  it('knows a handle-only contact cannot be messaged yet, then links them when they write in', async () => {
    const w = await makeWorkspace();
    await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Nina Wilson', igHandle: 'https://www.instagram.com/nina.w/', nextLabel: 'Say hello' }));
    await expect(withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Dup', igHandle: 'NINA.W' }))).rejects.toThrow(/already a contact/);
    await expect(withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Bad', igHandle: 'not a handle!' }))).rejects.toThrow();
    let c = (await contacts(w)).contacts[0];
    expect(c).toMatchObject({ igHandle: 'nina.w', igKnown: false, dmOpen: false });
    await draftTouch(w.ws, w.userId, c.next.id);
    expect((await sendTouch(w.ws, w.userId, c.next.id)).manual!.reason).toMatch(/has not messaged this account yet/);
    await inbound(w.accountId, 'dm', 'nina.w', 'Hey, saw your post!');
    await syncWorkspaceInbox(w.ws);
    c = (await contacts(w)).contacts[0];
    expect(c).toMatchObject({ igKnown: true, dmOpen: true });
    expect((await withWorkspace(w.ws, (db) => one(db, `select title from notifications where kind = 'contact_replied'`))).title).toBe('Nina Wilson messaged you on Instagram');
    expect((await sendTouch(w.ws, w.userId, c.next.id)).sent).toBe(true);
    expect(await sentTo(w.accountId)).toHaveLength(1);
  });

  it('falls back to email only when there is no handle, and lets the agent switch channel', async () => {
    const w = await makeWorkspace();
    await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Email Only', email: 'eo@example.com', nextLabel: 'Check in' }));
    await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Both Ways', igHandle: 'both.ways', email: 'both@example.com', nextLabel: 'Check in' }));
    const all = (await contacts(w)).contacts;
    expect(all.find((c) => c.name === 'Email Only')!.next.channel).toBe('email');
    const both = all.find((c) => c.name === 'Both Ways')!;
    expect(both.next.channel).toBe('dm');
    await draftTouch(w.ws, w.userId, both.next.id);
    await withWorkspace(w.ws, (db) => saveTouch(db, w.ws, both.next.id, { channel: 'email' }));
    expect((await withWorkspace(w.ws, (db) => one(db, 'select channel, status, body from touches where id = $1', [both.next.id])))).toEqual({ channel: 'email', status: 'planned', body: null });
    const d = await draftTouch(w.ws, w.userId, both.next.id);
    expect(d.subject).not.toBe('');
    expect((await sendTouch(w.ws, w.userId, both.next.id)).mailto).toContain('mailto:both%40example.com');
  });

  it('answers a comment in a direct message when asked, and sends a quiz link that way on its own', async () => {
    const w = await makeWorkspace();
    await inbound(w.accountId, 'comment', 'jon_and_priya', 'Love this kitchen. What is the asking price?');
    await inbound(w.accountId, 'dm', 'maya.keller', 'Is it still available?');
    await syncWorkspaceInbox(w.ws);
    const box = await withWorkspace(w.ws, (db) => listInbox(db, 'all'));
    expect(box.connection).toMatchObject({ canPrivateReply: true });
    const comment = box.items.find((i: any) => i.kind === 'comment')!, dm = box.items.find((i: any) => i.kind === 'dm')!;
    expect(comment.hasAuthor).toBe(true);
    await expect(sendReply(w.ws, w.userId, dm.id, 'Yes', 'dm')).rejects.toMatchObject({ status: 422 });
    const long = 'x'.repeat(400); // too long for a public comment reply, fine for a message
    await expect(sendReply(w.ws, w.userId, comment.id, long)).rejects.toMatchObject({ status: 422 });
    await sendReply(w.ws, w.userId, comment.id, long, 'dm');
    const row = await withWorkspace(w.ws, (db) => one(db, 'select status, reply_via from inbox_items where id = $1', [comment.id]));
    expect(row).toMatchObject({ status: 'replied', reply_via: 'dm' });
    expect((await ownerPool.query(`select reply from sandbox_inbox where account_id = $1 and kind = 'comment'`, [w.accountId])).rows[0].reply).toMatch(/^\[sent as a direct message\]/);
    await expect(sendReply(w.ws, w.userId, comment.id, 'again', 'dm')).rejects.toMatchObject({ status: 409 });

    // "Comment QUIZ and I will send it to you": the link goes by message, where it can be tapped.
    const quiz = await createPage(w.ws, w.userId, { kind: 'quiz', topic: 'Buyer quiz' });
    await withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, quiz.id, { published: true }));
    const auto = await withWorkspace(w.ws, (db) => getAutomations(db, w.ws));
    const t = auto.templates.find((x: any) => x.kind === 'quiz')!;
    await withWorkspace(w.ws, async (db) => { await updateTemplate(db, w.ws, w.userId, t.id, { enabled: true, keywords: 'quiz', pageId: quiz.id }); await db.query('update workspaces set auto_send = true'); });
    const connId = (await withWorkspace(w.ws, (db) => one(db, 'select id from connections limit 1'))).id as string;
    await inbound(w.accountId, 'comment', 'sam.okafor', 'QUIZ');
    const got = (await ownerPool.query(`select id from sandbox_inbox where account_id = $1 and from_handle = 'sam.okafor'`, [w.accountId])).rows[0].id as string;
    expect(await ingestInbound(w.ws, connId, [{ kind: 'comment', externalId: got, externalRef: null, authorRef: 'igsid_sam.okafor', fromHandle: 'sam.okafor', body: 'QUIZ', context: null, receivedAt: new Date().toISOString() }])).toBe(1);
    const sent = await withWorkspace(w.ws, (db) => one(db, `select status, reply_via, auto_replied, reply_text from inbox_items where external_id = $1`, [got]));
    expect(sent).toMatchObject({ status: 'replied', reply_via: 'dm', auto_replied: true });
    expect(sent.reply_text).toContain('/p/');
    // The same comment arriving again by the poll is not stored or answered twice.
    expect(await ingestInbound(w.ws, connId, [{ kind: 'comment', externalId: got, externalRef: null, fromHandle: 'sam.okafor', body: 'QUIZ', context: null, receivedAt: new Date().toISOString() }])).toBe(0);
  });
});

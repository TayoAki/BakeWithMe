import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { closePools, one, withWorkspace } from '../db.js';
import { encryptToken } from '../lib/crypto.js';
import { createContact, draftTouch, listContacts, sendTouch } from '../modules/crm.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
afterEach(() => vi.unstubAllGlobals());

async function withMailbox(provider: 'gmail' | 'outlook') {
  const w = await makeWorkspace();
  await withWorkspace(w.ws, (db) => db.query(`insert into mailboxes(workspace_id, user_id, provider, address, token_enc) values ($1,$2,$3,'ava@agency.example',$4)`, [w.ws, w.userId, provider, encryptToken(JSON.stringify({ ca: 'ca_1', user: `${w.ws}:${w.userId}` }))]));
  await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Jordan Lee', email: 'jordan@example.com', nextLabel: 'Check in' }));
  const data = await withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId));
  const touch = data.contacts[0].next;
  await draftTouch(w.ws, w.userId, touch.id);
  return { w, touch, data };
}

describe('sending from a member\'s own mailbox', () => {
  it('sends an approved follow-up through their Gmail, as plain text, to the contact only', async () => {
    const { w, touch, data } = await withMailbox('gmail');
    expect(data.emailConfigured).toBe(true);
    const calls: { url: string; body: any }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ successful: true, data: { id: 'm1' } }), { status: 200 }); }));
    const r = await sendTouch(w.ws, w.userId, touch.id);
    expect(r).toMatchObject({ sent: true, emailed: true, mailto: null, manual: null });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/tools/execute/GMAIL_SEND_EMAIL');
    expect(calls[0].body).toMatchObject({ connected_account_id: 'ca_1', user_id: `${w.ws}:${w.userId}`, arguments: { recipient_email: 'jordan@example.com', is_html: false } });
    expect(calls[0].body.arguments.body).toContain('Jordan');
    expect((await withWorkspace(w.ws, (db) => one(db, 'select status, note from touches where id = $1', [touch.id])))).toMatchObject({ status: 'sent', note: 'Sent by email' });
  });

  it('uses the Outlook tool for an Outlook mailbox', async () => {
    const { w, touch } = await withMailbox('outlook');
    let seen: any;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => { seen = { url: String(url), args: JSON.parse(init.body).arguments }; return new Response('{"successful":true}', { status: 200 }); }));
    await sendTouch(w.ws, w.userId, touch.id);
    expect(seen.url).toContain('OUTLOOK_SEND_EMAIL');
    expect(seen.args).toMatchObject({ to: 'jordan@example.com', is_html: false });
  });

  it('keeps the draft and asks to reconnect when the mailbox refuses, instead of claiming it was sent', async () => {
    const { w, touch } = await withMailbox('gmail');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ successful: false, error: 'Access token expired or revoked' }), { status: 401 })));
    await expect(sendTouch(w.ws, w.userId, touch.id)).rejects.toThrow(/Reconnect your email/);
    expect((await withWorkspace(w.ws, (db) => one(db, 'select status from touches where id = $1', [touch.id]))).status).toBe('draft');
    expect((await withWorkspace(w.ws, (db) => one(db, 'select state from mailboxes'))).state).toBe('needs_reconnect');
    await expect(sendTouch(w.ws, w.userId, touch.id)).rejects.toThrow(/needs to be reconnected/);
  });

  it('never uses a teammate\'s mailbox', async () => {
    const { w } = await withMailbox('gmail');
    const other = await makeWorkspace();
    expect((await withWorkspace(other.ws, (db) => listContacts(db, other.ws, other.userId))).emailConfigured).toBe(false);
    expect(await withWorkspace(other.ws, (db) => one(db, 'select 1 as x from mailboxes'))).toBeUndefined();
    void w;
  });
});

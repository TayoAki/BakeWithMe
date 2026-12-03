import { afterAll, describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { createContact } from '../modules/crm.js';
import { sendReply, syncWorkspaceInbox } from '../modules/inbox.js';
import { bookFromConversation, matchSlotByRules, openSlots, setShowingRules, showingsBetween, type Slot } from '../modules/scheduling.js';
import { makeListing, makeWorkspace, ZONE } from './helpers.js';

afterAll(closePools);
const EVERY_DAY = { windows: [{ days: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '18:00' }], minutes: 30, travel: 45, noticeHours: 0 };
const rules = (w: { ws: string; userId: string }, listingId: string, r: unknown = EVERY_DAY) => withWorkspace(w.ws, (db) => setShowingRules(db, w.ws, w.userId, listingId, r));
const slots = (ws: string, listingId: string, n = 3, now?: Date) => withWorkspace(ws, (db) => openSlots(db, listingId, n, now));
const local = (iso: string) => DateTime.fromISO(iso, { zone: ZONE });
const inbound = (accountId: string, kind: 'dm' | 'comment', from: string, body: string) =>
  ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${kind}_${from}_${Date.now()}_${Math.random().toString(36).slice(2)}`, accountId, kind, `id_${from}`, from, body]);
const latest = (ws: string, from: string) => withWorkspace(ws, (db) => one(db, 'select * from inbox_items where from_handle = $1 order by created_at desc, received_at desc limit 1', [from]));
const showings = (ws: string) => withWorkspace(ws, (db) => many(db, 'select id, status, start_at, minutes, source, address from showings order by start_at'));
/** A Monday morning, so weekday rules can be checked against known dates. */
const MONDAY = DateTime.fromISO('2031-03-03T07:00', { zone: ZONE }).toJSDate();

describe('showing availability', () => {
  it('offers only times inside the windows set on the listing, after the notice period', async () => {
    const w = await makeWorkspace(), listingId = await makeListing(w, { address: '1 Window Way' });
    expect(await slots(w.ws, listingId, 3, MONDAY)).toEqual([]);
    await expect(rules(w, listingId, { windows: [{ days: [6], start: '14:00', end: '10:00' }] })).rejects.toMatchObject({ status: 422 });
    await rules(w, listingId, { windows: [{ days: [6, 7], start: '10:00', end: '13:00' }, { days: [3], start: '17:00', end: '18:00' }], minutes: 45, travel: 30, noticeHours: 24 });
    const got = (await slots(w.ws, listingId, 5, MONDAY)).map((s) => local(s.start).toFormat('ccc HH:mm'));
    // Wednesday evening, then two well-spaced times on each weekend day.
    expect(got).toEqual(['Wed 17:00', 'Sat 10:00', 'Sat 12:00', 'Sun 10:00', 'Sun 12:00']);
    expect((await slots(w.ws, listingId, 1, MONDAY))[0].label).toBe('Wednesday, March 5 at 5:00 PM');
    // With two days' notice needed, Wednesday is still far enough away; with three, it is not.
    await rules(w, listingId, { windows: [{ days: [3], start: '17:00', end: '18:00' }], noticeHours: 72 });
    expect(local((await slots(w.ws, listingId, 1, MONDAY))[0].start).toISODate()).toBe('2031-03-12');
  });

  it('leaves travel time between showings at different homes, and none between showings at the same home', async () => {
    const w = await makeWorkspace(), a = await makeListing(w, { address: '2 Near Street' }), b = await makeListing(w, { address: '3 Far Street' });
    await rules(w, a); await rules(w, b);
    const contact = await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Bea Buyer', email: 'bea@example.com', stage: 'buyer_lead' }));
    const at = (t: string) => DateTime.fromISO(`2031-03-04T${t}`, { zone: ZONE }).toJSDate();
    await withWorkspace(w.ws, (db) => db.query(`insert into showings(workspace_id, contact_id, listing_id, address, start_at, minutes, status, created_by) values ($1,$2,$3,'2 Near Street',$4,30,'confirmed',$5)`, [w.ws, contact.id, a, at('10:00'), w.userId]));
    const day = async (listingId: string) => (await slots(w.ws, listingId, 40, MONDAY)).map((s) => local(s.start)).filter((d) => d.toISODate() === '2031-03-04').map((d) => d.toFormat('HH:mm'));
    // At the other home: nothing from 9:00 (it would end at 9:30, less than 45 minutes before 10:00) until 11:30 (45 minutes after 10:30).
    expect(await day(b)).toEqual(['11:30', '13:30']);
    // At the same home, the time straight after is free; only the showing itself is taken.
    expect(await day(a)).toEqual(['09:00', '11:00']);
    // A cancelled showing holds nothing.
    await withWorkspace(w.ws, (db) => db.query(`update showings set status = 'cancelled'`));
    expect(await day(b)).toEqual(['09:00', '11:00']);
  });

  it('recognises which offered time a buyer means, and does not guess', () => {
    const offered: Slot[] = ['2031-03-08T10:00', '2031-03-08T14:00', '2031-03-09T11:00'].map((t) => { const d = DateTime.fromISO(t, { zone: ZONE }); return { start: d.toUTC().toISO()!, label: d.toFormat("cccc, LLLL d 'at' h:mm a") }; });
    const pick = (text: string) => matchSlotByRules(text, offered, ZONE);
    expect(pick('The first one works!')).toBe(0);
    expect(pick('Sunday is perfect')).toBe(2);
    expect(pick('saturday at 2pm please')).toBe(1);
    expect(pick('Can we do 2:00?')).toBe(1);
    expect(pick('Sat morning')).toBe(0);
    expect(pick('the 9th works')).toBe(2);
    expect(pick('Saturday works')).toBeNull();
    expect(pick('None of those work, do you have Friday?')).toBeNull();
    expect(pick('How much is it?')).toBeNull();
    expect(pick('yes')).toBeNull();
    expect(matchSlotByRules('Yes, that works', offered.slice(0, 1), ZONE)).toBe(0);
  });
});

describe('showings booked from a conversation', () => {
  it('offers open times, holds the one the buyer picks, and confirms it when the reply is sent', async () => {
    const w = await makeWorkspace(), listingId = await makeListing(w, { address: '8 Booking Boulevard' });
    await rules(w, listingId);
    await inbound(w.accountId, 'dm', 'house_hunter', 'Hi! Could I book a showing at 8 Booking Boulevard?');
    await syncWorkspaceInbox(w.ws);
    const ask = await latest(w.ws, 'house_hunter');
    expect(ask).toMatchObject({ status: 'drafted', intent: 'showing', listing_id: listingId });
    expect(ask.offered_slots.length).toBe(3);
    expect(ask.draft_reply).toContain(ask.offered_slots[0].label);
    expect(ask.draft_reply).toMatch(/Which works best for you\?$/);
    expect((await showings(w.ws)).length).toBe(0);
    await sendReply(w.ws, w.userId, ask.id, ask.draft_reply);

    await inbound(w.accountId, 'dm', 'house_hunter', 'The second one works for me, thank you');
    await syncWorkspaceInbox(w.ws);
    const answer = await latest(w.ws, 'house_hunter');
    expect(answer.id).not.toBe(ask.id);
    expect(answer.draft_reply).toContain(`You're booked for ${ask.offered_slots[1].label} at 8 Booking Boulevard`);
    const [held] = await showings(w.ws);
    expect(held).toMatchObject({ status: 'requested', source: 'instagram', minutes: 30, address: '8 Booking Boulevard' });
    expect(new Date(held.start_at).toISOString()).toBe(new Date(ask.offered_slots[1].start).toISOString());
    expect(answer.showing_id).toBe(held.id);
    // The held time is no longer offered to anyone else.
    expect((await slots(w.ws, listingId, 40)).some((s) => new Date(s.start).getTime() === new Date(held.start_at).getTime())).toBe(false);

    await sendReply(w.ws, w.userId, answer.id, answer.draft_reply);
    expect((await showings(w.ws))[0].status).toBe('confirmed');
    const feed = await withWorkspace(w.ws, (db) => showingsBetween(db, ZONE));
    expect(feed).toEqual([expect.objectContaining({ id: held.id, address: '8 Booking Boulevard', status: 'confirmed', contact: '@house_hunter', travel: 45 })]);
    const kinds = (await withWorkspace(w.ws, (db) => many(db, 'select kind from notifications'))).map((n) => n.kind);
    expect(kinds).toContain('showing_booked');
    // A later message is not booked again from the same offer.
    await inbound(w.accountId, 'dm', 'house_hunter', 'Actually the first one works too');
    await syncWorkspaceInbox(w.ws);
    expect((await showings(w.ws)).length).toBe(1);
  });

  it('keeps a vague reply and a taken time as ordinary drafts', async () => {
    const w = await makeWorkspace(), listingId = await makeListing(w, { address: '9 Maybe Mews' });
    await rules(w, listingId);
    await inbound(w.accountId, 'dm', 'undecided', 'I would love a showing at 9 Maybe Mews');
    await syncWorkspaceInbox(w.ws);
    const ask = await latest(w.ws, 'undecided');
    await sendReply(w.ws, w.userId, ask.id, ask.draft_reply);
    await inbound(w.accountId, 'dm', 'undecided', 'Hmm, let me check with my partner');
    await syncWorkspaceInbox(w.ws);
    expect((await latest(w.ws, 'undecided')).showing_id).toBeNull();
    expect((await showings(w.ws)).length).toBe(0);
    // Someone else takes the first time before this buyer answers.
    const other = await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Quick Buyer', email: 'quick@example.com', stage: 'buyer_lead' }));
    await withWorkspace(w.ws, (db) => db.query(`insert into showings(workspace_id, contact_id, listing_id, address, start_at, minutes, status, created_by) values ($1,$2,$3,'9 Maybe Mews',$4,30,'confirmed',$5)`, [w.ws, other.id, listingId, ask.offered_slots[0].start, w.userId]));
    expect(await withWorkspace(w.ws, (db) => bookFromConversation(db, w.ws, { listingId, itemId: ask.id, start: ask.offered_slots[0].start }))).toBeNull();
    await inbound(w.accountId, 'dm', 'undecided', 'OK the first one please');
    await syncWorkspaceInbox(w.ws);
    const late = await latest(w.ws, 'undecided');
    expect(late.showing_id).toBeNull();
    expect(late.status).toBe('drafted');
    expect((await showings(w.ws)).length).toBe(1);
  });

  it('runs the whole exchange without a person when auto mode sends every reply', async () => {
    const w = await makeWorkspace(), listingId = await makeListing(w, { address: '10 Hands-Off Hill' });
    await rules(w, listingId);
    await ownerPool.query(`update workspaces set auto_reply = 'all' where id = $1`, [w.ws]);
    await inbound(w.accountId, 'dm', 'fast_buyer', 'Can I see 10 Hands-Off Hill? I would like a showing.');
    await syncWorkspaceInbox(w.ws);
    const ask = await latest(w.ws, 'fast_buyer');
    expect(ask).toMatchObject({ status: 'replied', auto_replied: true });
    await inbound(w.accountId, 'dm', 'fast_buyer', 'First one works');
    await syncWorkspaceInbox(w.ws);
    expect(await latest(w.ws, 'fast_buyer')).toMatchObject({ status: 'replied', auto_replied: true });
    expect(await showings(w.ws)).toEqual([expect.objectContaining({ status: 'confirmed', source: 'instagram' })]);
    // Without availability on a listing, nothing is promised.
    const bare = await makeListing(w, { address: '11 Unset Lane' });
    await inbound(w.accountId, 'dm', 'another', 'Could I book a showing at 11 Unset Lane?');
    await syncWorkspaceInbox(w.ws);
    const vague = await latest(w.ws, 'another');
    expect(vague.offered_slots).toBeNull();
    expect(vague.listing_id).toBe(bare);
    expect(vague.reason).toMatch(/Set showing availability/);
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { appPool, closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { hashPassword } from '../lib/crypto.js';
import { addPastClient, createContact, draftTouch, listContacts, listPostClose, resolveTouch, sendTouch } from '../modules/crm.js';
import { addComp, addDocument, createPack, createShowing, createTransaction, estimateRange, getPack, getTransaction, listShowings, listTransactions, publicItinerary, readDocument, renderPack, saveTask, updatePack, updateTransaction } from '../modules/deals.js';
import { acceptInvite, inviteMember, listTeam, memberOf, requirePerm, updateMember } from '../modules/team.js';
import { makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
let n = 0;
const makeUser = async (email?: string) => { n++; const e = email ?? `mate${Date.now()}${n}@example.com`; return { id: (await one(appPool, 'insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [e, `Mate ${n}`, hashPassword('password123')])).id as string, email: e }; };
/** Invites and joins a new member with the given role. */
async function join(w: { ws: string; userId: string }, title: 'agent' | 'coordinator' | 'marketing' | 'team_lead', access: 'all' | 'assigned' = 'all') {
  const u = await makeUser();
  const inv = await withWorkspace(w.ws, (db) => inviteMember(db, w.ws, w.userId, { email: u.email, title, access }));
  await acceptInvite(u.id, inv.link.split('/invite/')[1]);
  return { ...u, token: inv.link.split('/invite/')[1] };
}

describe('team and roles', () => {
  it('invites by email, lets only that account accept once, and applies the role defaults', async () => {
    const w = await makeWorkspace();
    const invited = await makeUser(), stranger = await makeUser();
    const inv = await withWorkspace(w.ws, (db) => inviteMember(db, w.ws, w.userId, { email: invited.email.toUpperCase(), title: 'coordinator', access: 'assigned' }));
    const token = inv.link.split('/invite/')[1];
    expect(inv.emailed).toBe(false);
    await expect(acceptInvite(stranger.id, token)).rejects.toThrow(/different email/);
    await expect(acceptInvite(invited.id, 'not-a-real-token-at-all')).rejects.toThrow(/expired/);
    expect((await acceptInvite(invited.id, token)).workspaceId).toBe(w.ws);
    await expect(acceptInvite(invited.id, token)).rejects.toThrow(/already used/);
    const me = await withWorkspace(w.ws, (db) => memberOf(db, invited.id));
    expect(me).toMatchObject({ title: 'coordinator', access: 'assigned' });
    expect(me.perms).toMatchObject({ view_transactions: true, manage_tasks: true, approve_posts: false, manage_team: false, manage_contacts: false });
    expect((await many(appPool, 'select * from user_workspaces($1)', [invited.id])).map((r) => r.id)).toEqual([w.ws]);
    expect((await many(appPool, 'select * from user_workspaces($1)', [stranger.id]))).toHaveLength(0);
  });

  it('enforces permissions, lets an admin adjust them, and locks out a suspended member', async () => {
    const w = await makeWorkspace();
    const m = await join(w, 'marketing');
    await expect(withWorkspace(w.ws, (db) => requirePerm(db, m.id, 'view_transactions'))).rejects.toThrow(/does not allow/);
    await expect(withWorkspace(w.ws, (db) => inviteMember(db, w.ws, m.id, { email: 'x@example.com', title: 'agent', access: 'all' }))).rejects.toThrow(/does not allow/);
    await expect(withWorkspace(w.ws, (db) => updateMember(db, w.ws, m.id, w.userId, { title: 'agent' }))).rejects.toThrow(/does not allow/);
    await withWorkspace(w.ws, (db) => updateMember(db, w.ws, w.userId, m.id, { permissions: { view_transactions: true } }));
    expect((await withWorkspace(w.ws, (db) => memberOf(db, m.id))).perms).toMatchObject({ view_transactions: true, approve_posts: true, manage_tasks: false });
    // Changing the role resets to that role's defaults.
    await withWorkspace(w.ws, (db) => updateMember(db, w.ws, w.userId, m.id, { title: 'coordinator' }));
    expect((await withWorkspace(w.ws, (db) => memberOf(db, m.id))).perms).toMatchObject({ approve_posts: false, manage_tasks: true });
    await expect(withWorkspace(w.ws, (db) => updateMember(db, w.ws, w.userId, w.userId, { title: 'agent' }))).rejects.toThrow(/owner always/);
    const team = await withWorkspace(w.ws, (db) => listTeam(db, m.id));
    expect(team.members).toHaveLength(2);
    expect(team.members.find((x) => x.owner)!.email).toBeNull();
    await withWorkspace(w.ws, (db) => updateMember(db, w.ws, w.userId, m.id, { status: 'suspended' }));
    expect((await one(appPool, 'select is_member($1,$2) as role', [m.id, w.ws])).role).toBeNull();
  });
});

describe('contacts, nurture and post-close', () => {
  it('walks a sequence one approved step at a time and never sends the same step twice', async () => {
    const w = await makeWorkspace();
    const { sequences } = await withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId));
    const seller = sequences.find((s) => s.key === 'seller_nurture')!;
    await expect(withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'No Reach' }))).rejects.toThrow(/email address or a phone/);
    const c = await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Jordan Lee', email: 'jordan@example.com', stage: 'seller_lead', address: '1287 Hillside Dr', sequenceId: seller.id }));
    const first = (await withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId))).contacts[0].next;
    expect(first).toMatchObject({ label: 'Introduce yourself', status: 'planned', step: 0 });
    await expect(sendTouch(w.ws, w.userId, first.id)).rejects.toThrow(/review the draft first/);
    const d = await draftTouch(w.ws, w.userId, first.id);
    expect(d.body).toContain('Jordan');
    const results = await Promise.allSettled([sendTouch(w.ws, w.userId, first.id), sendTouch(w.ws, w.userId, first.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const sent: any = results.find((r) => r.status === 'fulfilled');
    expect(sent.value).toMatchObject({ emailed: false });
    expect(sent.value.mailto).toContain('mailto:jordan%40example.com');
    const after = (await withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId))).contacts[0];
    expect(after.next).toMatchObject({ label: 'Send market update', step: 1 });
    expect(after.last).toMatchObject({ label: 'Introduce yourself', status: 'sent' });
    expect(new Date(after.next.dueAt).getTime()).toBeGreaterThan(Date.now() + 6 * 86400_000);
    await withWorkspace(w.ws, (db) => resolveTouch(db, w.ws, w.userId, after.next.id, 'log', 'Talked on the phone'));
    expect((await withWorkspace(w.ws, (db) => many(db, `select label from touches where contact_id = $1 and status = 'planned'`, [c.id]))).map((t) => t.label)).toEqual(['Review timing']);
  });

  it('plans post-close care from the closing date and scopes contacts to their owner for assigned access', async () => {
    const w = await makeWorkspace();
    const closed = new Date(Date.now() - 20 * 86400_000).toISOString().slice(0, 10);
    await withWorkspace(w.ws, (db) => addPastClient(db, w.ws, w.userId, { name: 'Chris & Dana Park', email: 'park@example.com', address: '782 Laurel Way', closedOn: closed }));
    const pc = await withWorkspace(w.ws, (db) => listPostClose(db, w.userId));
    // The welcome note was due more than a week ago, so the plan starts at the next step.
    expect(pc.clients[0].plan.map((t: any) => t.careKey)).toEqual(['d30', 'review', 'm6', 'anniv']);
    const d = await draftTouch(w.ws, w.userId, pc.clients[0].plan[0].id);
    expect(d.subject).toBe('How is the new home feeling?');
    const mate = await join(w, 'agent', 'assigned');
    expect((await withWorkspace(w.ws, (db) => listContacts(db, w.ws, mate.id))).contacts).toHaveLength(0);
    expect((await withWorkspace(w.ws, (db) => listPostClose(db, mate.id))).clients).toHaveLength(0);
    await withWorkspace(w.ws, (db) => createContact(db, w.ws, mate.id, { name: 'Mine', phone: '555 0101' }));
    expect((await withWorkspace(w.ws, (db) => listContacts(db, w.ws, mate.id))).contacts.map((c) => c.name)).toEqual(['Mine']);
    expect((await withWorkspace(w.ws, (db) => listContacts(db, w.ws, w.userId))).contacts).toHaveLength(2);
  });
});

describe('buyer showings', () => {
  it('builds a tour with gaps, refuses overlaps, and shares only through a signed link', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { address: '824 Oakview Drive' });
    const day = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    const a = await withWorkspace(w.ws, (db) => createShowing(db, w.ws, w.userId, { buyer: { name: 'Maya Patel', email: 'maya@example.com' }, listingId, startLocal: `${day}T10:00`, minutes: 30 }));
    await withWorkspace(w.ws, (db) => createShowing(db, w.ws, w.userId, { contactId: a.contactId, address: '1414 Park Lane', place: 'Decatur, GA', price: 640000, startLocal: `${day}T10:45`, minutes: 30 }));
    await expect(withWorkspace(w.ws, (db) => createShowing(db, w.ws, w.userId, { contactId: a.contactId, address: '9 Clash St', startLocal: `${day}T11:00` }))).rejects.toThrow(/overlaps the showing at 1414 Park Lane/);
    const s = await withWorkspace(w.ws, (db) => listShowings(db, w.ws, w.userId, a.contactId, day));
    expect(s.tour.map((t) => [t.address, t.gapMinutes, t.price])).toEqual([['824 Oakview Drive', null, 725000], ['1414 Park Lane', 15, 640000]]);
    const html = (await publicItinerary(s.shareToken!))!;
    expect(html).toContain('1414 Park Lane');
    expect(html).toContain('15 min to the next home');
    const [p, sig] = s.shareToken!.split('.');
    expect(await publicItinerary(`${p}.${sig.slice(0, -2)}xx`)).toBeNull();
    const other = await makeWorkspace();
    const forged = Buffer.from(`${other.ws}.${a.contactId}.${day}`).toString('base64url');
    expect(await publicItinerary(`${forged}.${sig}`)).toBeNull();
  });
});

describe('transactions', () => {
  it('opens with a dated checklist, tracks progress, stores documents privately and hands off to post-close', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { address: '1971 Woodsdale Road' });
    const closing = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const { id } = await withWorkspace(w.ws, (db) => createTransaction(db, w.ws, w.userId, { listingId, side: 'buyer', clientName: 'Maya Patel', closingLocal: `${closing}T10:00`, closingLocation: 'Midtown Title', people: [{ name: 'Sam Chen', role: 'Lender' }] }));
    const t = await withWorkspace(w.ws, (db) => getTransaction(db, w.userId, id));
    expect(t.tasks).toHaveLength(11);
    expect(t.tasks.filter((k) => k.status === 'done').map((k) => k.title)).toEqual(['Purchase agreement signed']);
    expect(t.tasks.find((k) => k.title === 'Confirm financing')).toMatchObject({ owner: 'Sam Chen' });
    expect(t.tasks.find((k) => k.title === 'Closing day')!.dueOn).toBe(closing);
    expect(t.people.map((p) => p.role)).toEqual(['Agent', 'Buyer', 'Lender']);
    const receipt = t.tasks.find((k) => k.title === 'Earnest money receipt')!;
    await expect(addDocument(w.ws, w.userId, { type: 'transaction', id }, { name: 'virus.exe', mime: 'application/x-msdownload', body: Buffer.from('MZ') })).rejects.toThrow(/Upload a PDF/);
    await expect(addDocument(w.ws, w.userId, { type: 'transaction', id }, { name: 'fake.pdf', mime: 'application/pdf', body: Buffer.from('<html>') })).rejects.toThrow(/not a valid PDF/);
    const doc = await addDocument(w.ws, w.userId, { type: 'transaction', id }, { name: 'receipt.pdf', mime: 'application/pdf', body: Buffer.from('%PDF-1.4 test') }, receipt.id);
    const after = await withWorkspace(w.ws, (db) => getTransaction(db, w.userId, id));
    expect(after.tasks.find((k) => k.id === receipt.id)).toMatchObject({ status: 'done', documents: 1 });
    expect((await withWorkspace(w.ws, (db) => listTransactions(db, w.userId))).transactions[0]).toMatchObject({ total: 11, done: 2 });

    // Roles: marketing cannot see it; a coordinator limited to assigned records sees it only once assigned; another workspace never does.
    const marketing = await join(w, 'marketing'), coord = await join(w, 'coordinator', 'assigned');
    await expect(withWorkspace(w.ws, (db) => getTransaction(db, marketing.id, id))).rejects.toThrow(/does not allow/);
    await expect(withWorkspace(w.ws, (db) => readDocument(db, marketing.id, doc.id))).rejects.toThrow(/does not allow/);
    await expect(withWorkspace(w.ws, (db) => getTransaction(db, coord.id, id))).rejects.toThrow(/not found/);
    await withWorkspace(w.ws, (db) => updateTransaction(db, w.ws, w.userId, id, { assigneeId: coord.id }));
    await withWorkspace(w.ws, (db) => saveTask(db, w.ws, coord.id, id, after.tasks.find((k) => k.title === 'Title opened')!.id, { status: 'done' }));
    expect((await withWorkspace(w.ws, (db) => getTransaction(db, coord.id, id))).coordinator).toBeTruthy();
    const other = await makeWorkspace();
    await expect(withWorkspace(other.ws, (db) => getTransaction(db, other.userId, id))).rejects.toThrow(/not found/);
    await expect(withWorkspace(other.ws, (db) => readDocument(db, other.userId, doc.id))).rejects.toThrow(/not found/);

    const r = await withWorkspace(w.ws, (db) => updateTransaction(db, w.ws, w.userId, id, { status: 'closed' }));
    expect(r.carePlan).toBe(true);
    const pc = await withWorkspace(w.ws, (db) => listPostClose(db, w.userId));
    expect(pc.clients[0]).toMatchObject({ name: 'Maya Patel', address: '1971 Woodsdale Road' });
    expect(pc.clients[0].plan.map((x: any) => x.careKey)).toEqual(['welcome', 'd30', 'review', 'm6', 'anniv']);
  });
});

describe('seller packs', () => {
  it('estimates a range only from comparables the agent selected, and prints a pack', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { address: '55 Cedar Court' });
    const { id } = await withWorkspace(w.ws, (db) => createPack(db, w.ws, w.userId, { listingId, preparedFor: 'Jordan Lee' }));
    expect((await withWorkspace(w.ws, (db) => createPack(db, w.ws, w.userId, { listingId }))).id).toBe(id);
    expect((await withWorkspace(w.ws, (db) => getPack(db, id))).range).toBeNull();
    await expect(addComp(w.ws, w.userId, id, { address: '1 No Price' })).rejects.toThrow(/Add the price/);
    await addComp(w.ws, w.userId, id, { address: '1840 Brookview Lane', price: 740000, beds: 3, baths: 2, sqft: 1850 });
    const b = await addComp(w.ws, w.userId, id, { address: '2035 Oakridge Drive', price: 777000, beds: 3, baths: 2, sqft: 1850 });
    let p = await withWorkspace(w.ws, (db) => getPack(db, id));
    expect(p.range).toMatchObject({ low: 740000, high: 775000, basis: 2, manual: false });
    await withWorkspace(w.ws, (db) => updatePack(db, w.ws, id, { comps: [{ id: b.id, selected: false }] }));
    expect((await withWorkspace(w.ws, (db) => getPack(db, id))).range).toMatchObject({ low: 740000, high: 740000, basis: 1 });
    await expect(withWorkspace(w.ws, (db) => updatePack(db, w.ws, id, { range: { low: 900000, high: 800000 } }))).rejects.toThrow(/below the high end/);
    await withWorkspace(w.ws, (db) => updatePack(db, w.ws, id, { range: { low: 730000, high: 760000 }, headline: '<b>Your home</b>' }));
    p = await withWorkspace(w.ws, (db) => getPack(db, id));
    expect(p.range).toMatchObject({ low: 730000, high: 760000, manual: true });
    const html = renderPack(p, null);
    expect(html).toContain('$730,000–$760,000');
    expect(html).toContain('not an appraisal');
    expect(html).not.toContain('<b>Your home</b>');
    expect(html).not.toContain('2035 Oakridge Drive');
    expect(estimateRange([{ id: 'a', address: 'x', status: 'Sold', price: 500000, beds: 3, baths: 2, sqft: 2000, selected: true }], 2200)).toMatchObject({ low: 550000, high: 550000 });
    const other = await makeWorkspace();
    await expect(withWorkspace(other.ws, (db) => getPack(db, id))).rejects.toThrow(/not found/);
    void ownerPool;
  });
});

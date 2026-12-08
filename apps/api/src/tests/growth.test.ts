import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { draftReply, listInbox, sendReply, syncWorkspaceInbox, triageByRules } from '../modules/inbox.js';
import { getAutomations, matches, updateAutomations, updateTemplate } from '../modules/automations.js';
import { listLeads, updateLead } from '../modules/leads.js';
import { importListing, verifyListing } from '../modules/listings.js';
import { createPage, loadPublicPage, publicPhotoKey, renderPublicPage, submitPublicLead, updatePage } from '../modules/pages.js';
import { checkListing, dailyPlan, diffFacts, generateReport, nextOccurrence, openChange, resolveChange, runRecurring, saveRecurring, setPlanDone } from '../modules/routines.js';
import { ZONE, makeListing, makeWorkspace } from './helpers.js';

let server: Server, base: string, price = '$910,000';
beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html><head><title>48 Birch Lane, Dallas TX | 4 beds 3 baths | ${price}</title><meta property="og:description" content="2,400 sq ft with a pool."></head></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => { server.close(); await closePools(); });

const inbound = (accountId: string, kind: 'dm' | 'comment', from: string, body: string, context: string | null = null) =>
  ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)', [`${kind}_${from}_${Date.now()}_${Math.random().toString(36).slice(2)}`, accountId, kind, `igsid_${from}`, from, body, context]);

describe('inbox', () => {
  it('brings in messages once, sorts them, drafts replies and turns a showing request into a lead', async () => {
    const w = await makeWorkspace();
    await makeListing(w, { address: '7 Elm Court' });
    await inbound(w.accountId, 'dm', 'maya', 'Hi! Could we see 7 Elm Court this Saturday?');
    await inbound(w.accountId, 'comment', 'jon', 'What is the asking price?', 'Just listed: 7 Elm Court');
    // A comment on a post nothing is known about is not assumed to be about the only listing.
    await inbound(w.accountId, 'comment', 'stranger', 'How much?');
    await inbound(w.accountId, 'dm', 'spammer', 'Grow your followers fast, click my link');
    expect((await syncWorkspaceInbox(w.ws)).added).toBe(4);
    expect((await syncWorkspaceInbox(w.ws)).added).toBe(0);
    const { items, counts } = await withWorkspace(w.ws, (db) => listInbox(db, 'all'));
    const by = (from: string) => items.find((i) => i.from === from)!;
    expect(by('maya')).toMatchObject({ intent: 'showing', priority: 0, status: 'drafted' });
    expect(by('stranger').listingId).toBeNull();
    expect(by('stranger').draftReply).not.toContain('$');
    expect(by('jon').draftReply).toContain('$725,000');
    expect(by('spammer').status).toBe('dismissed');
    expect(counts.open).toBe(3);
    const { leads } = await withWorkspace(w.ws, (db) => listLeads(db));
    expect(leads.map((l) => l.handle).sort()).toEqual(['jon', 'maya', 'stranger']);
    // Drafting again does not add a second lead.
    await draftReply(w.ws, by('maya').id);
    expect((await withWorkspace(w.ws, (db) => listLeads(db))).leads).toHaveLength(3);
  });

  it('sends a reply exactly once and auto-sends only selected templates', async () => {
    const w = await makeWorkspace();
    await makeListing(w);
    await inbound(w.accountId, 'comment', 'fan', 'Gorgeous home, congrats!');
    await syncWorkspaceInbox(w.ws);
    const item = (await withWorkspace(w.ws, (db) => listInbox(db, 'open'))).items[0];
    expect(item).toMatchObject({ simple: true, status: 'drafted' });
    expect((await ownerPool.query('select reply from sandbox_inbox where account_id = $1', [w.accountId])).rows[0].reply).toBeNull();
    const results = await Promise.allSettled([sendReply(w.ws, w.userId, item.id, 'Thank you!'), sendReply(w.ws, w.userId, item.id, 'Thank you!')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await ownerPool.query('select reply from sandbox_inbox where account_id = $1', [w.accountId])).rows[0].reply).toBe('Thank you!');

    // Auto-send only sends a template the agent selected, only on a keyword match, and once per person.
    const auto = await withWorkspace(w.ws, (db) => getAutomations(db, w.ws));
    const thanks = auto.templates.find((t) => t.kind === 'thanks')!, guide = auto.templates.find((t) => t.kind === 'guide')!;
    await expect(withWorkspace(w.ws, (db) => updateAutomations(db, w.ws, w.userId, { enabled: true }))).rejects.toThrow(/Select at least one/);
    await expect(withWorkspace(w.ws, (db) => updateTemplate(db, w.ws, w.userId, guide.id, { enabled: true }))).rejects.toThrow(/Publish a guide page/);
    await withWorkspace(w.ws, (db) => updateTemplate(db, w.ws, w.userId, thanks.id, { enabled: true }));
    await withWorkspace(w.ws, (db) => updateAutomations(db, w.ws, w.userId, { enabled: true }));
    await inbound(w.accountId, 'dm', 'polite', 'Thank you!');
    await inbound(w.accountId, 'dm', 'buyer', 'Thanks, can I book a showing tomorrow?');
    await syncWorkspaceInbox(w.ws);
    await inbound(w.accountId, 'dm', 'polite', 'thanks');
    await syncWorkspaceInbox(w.ws);
    const all = (await withWorkspace(w.ws, (db) => listInbox(db, 'all'))).items;
    const polite = all.filter((i) => i.from === 'polite');
    expect(polite.filter((i) => i.autoReplied)).toHaveLength(1);
    expect(polite.find((i) => i.autoReplied)).toMatchObject({ status: 'replied', templateKind: 'thanks' });
    expect(all.find((i) => i.from === 'buyer')).toMatchObject({ status: 'drafted', autoReplied: false });
    expect(matches('Is the GUIDE ready?', 'guide', 'exact')).toBe(false);
    expect(matches('guide!', 'GUIDE', 'exact')).toBe(true);
    expect(matches('send me the guide please', 'guide', 'contains')).toBe(true);
    expect(matches('guidelines', 'guide', 'contains')).toBe(false);
    expect((await withWorkspace(w.ws, (db) => getAutomations(db, w.ws))).log).toHaveLength(1);
    // A template set to listen only in comments ignores the same word in a DM, and the other way round.
    await withWorkspace(w.ws, (db) => updateTemplate(db, w.ws, w.userId, thanks.id, { appliesTo: 'comment' }));
    await inbound(w.accountId, 'dm', 'dm.fan', 'Thank you!');
    await inbound(w.accountId, 'comment', 'comment.fan', 'Thank you!');
    await syncWorkspaceInbox(w.ws);
    const later = (await withWorkspace(w.ws, (db) => listInbox(db, 'all'))).items;
    expect(later.find((i) => i.from === 'dm.fan')!.autoReplied).toBe(false);
    expect(later.find((i) => i.from === 'comment.fan')).toMatchObject({ autoReplied: true, templateKind: 'thanks' });
    expect((await withWorkspace(w.ws, (db) => getAutomations(db, w.ws))).templates.find((t) => t.kind === 'thanks')!.appliesTo).toBe('comment');
    // Turning the last template off turns auto-send off.
    await withWorkspace(w.ws, (db) => updateTemplate(db, w.ws, w.userId, thanks.id, { enabled: false }));
    expect((await withWorkspace(w.ws, (db) => getAutomations(db, w.ws))).enabled).toBe(false);
  });

  it('never quotes a price that is not on the listing', () => {
    const t = triageByRules({ kind: 'dm', body: 'how much is it?', context: null }, [], 'Ava');
    expect(t.simple).toBe(false);
    expect(t.reply).not.toMatch(/\$\d/);
  });

  it('keeps one workspace out of another workspace inbox and leads', async () => {
    const a = await makeWorkspace(), b = await makeWorkspace();
    await inbound(a.accountId, 'dm', 'onlya', 'Can we tour it?');
    await syncWorkspaceInbox(a.ws); await syncWorkspaceInbox(b.ws);
    expect((await withWorkspace(b.ws, (db) => listInbox(db, 'all'))).items).toHaveLength(0);
    expect((await withWorkspace(b.ws, (db) => listLeads(db))).leads).toHaveLength(0);
    const item = (await withWorkspace(a.ws, (db) => listInbox(db, 'all'))).items[0];
    await expect(sendReply(b.ws, b.userId, item.id, 'hi')).rejects.toThrow(/already answered/);
  });
});

describe('buyer pages and leads', () => {
  it('serves only published pages, shows only confirmed listings, and captures a lead with consent', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { address: '21 Pine Road', verify: false });
    const page = await createPage(w.ws, w.userId, { kind: 'listing', listingId });
    const slug = (await withWorkspace(w.ws, (db) => one(db, 'select slug from pages where id = $1', [page.id]))).slug as string;
    expect(await loadPublicPage(slug, true)).toBeNull();
    await expect(withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, page.id, { published: true }))).rejects.toThrow(/Confirm the listing/);
    await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
    await withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, page.id, { published: true }));
    const data = (await loadPublicPage(slug, true))!;
    const html = renderPublicPage(data, 'https://example.test');
    expect(html).toContain('21 Pine Road');
    expect(html).toContain('$725,000');
    expect(await publicPhotoKey(slug, data.listing!.photos[0])).toBeTruthy();

    await expect(submitPublicLead(slug, { name: 'Sam', email: 'sam@example.com' })).rejects.toThrow(/tick the box/);
    await expect(submitPublicLead(slug, { name: 'Sam', consent: true })).rejects.toThrow(/email address or a phone/);
    await submitPublicLead(slug, { name: 'Bot', email: 'bot@example.com', consent: true, website: 'http://spam' });
    await submitPublicLead(slug, { name: 'Sam <script>', email: 'sam@example.com', message: 'Saturday?', consent: true });
    await submitPublicLead(slug, { name: 'Sam', email: 'SAM@example.com', phone: '555 0100', consent: true });
    const { leads, counts } = await withWorkspace(w.ws, (db) => listLeads(db));
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'page', listingId, phone: '555 0100', message: 'Saturday?', consent: true });
    expect(counts.due).toBe(1);
    expect((await withWorkspace(w.ws, (db) => one(db, `select count(*)::int as n from notifications where kind = 'lead_new'`))).n).toBe(1);
    await withWorkspace(w.ws, (db) => updateLead(db, w.ws, w.userId, leads[0].id, { status: 'contacted' }));
    expect((await withWorkspace(w.ws, (db) => listLeads(db))).counts.due).toBe(0);

    // Another workspace cannot see this page's photos through its own page, and unpublishing takes the page down.
    const other = await makeWorkspace();
    const bio = await createPage(other.ws, other.userId, { kind: 'bio' });
    const otherSlug = (await withWorkspace(other.ws, (db) => updatePage(db, other.ws, other.userId, bio.id, { published: true }))).slug;
    expect(await publicPhotoKey(otherSlug, data.listing!.photos[0])).toBeNull();
    await withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, page.id, { published: false }));
    expect(await loadPublicPage(slug, false)).toBeNull();
    await expect(submitPublicLead(slug, { name: 'Late', email: 'late@example.com', consent: true })).rejects.toThrow(/no longer available/);
  });

  it('escapes page content and matches quiz answers to listings', async () => {
    const w = await makeWorkspace();
    await makeListing(w, { address: '3 Lake View' });
    const quiz = await createPage(w.ws, w.userId, { kind: 'quiz' });
    const p = await withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, quiz.id, { published: true, content: { headline: '<img src=x onerror=alert(1)>', questions: [{ id: 'budget', label: 'Budget?', options: ['Under $400k', '$700k to $1M'] }] } }));
    const html = renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test');
    expect(html).not.toContain('<img src=x');
    const r: any = await submitPublicLead(p.slug, { name: 'Q', phone: '555 0111', consent: true, answers: { budget: '$700k to $1M', hacked: 'x' } });
    expect(r.matches[0].title).toBe('3 Lake View');
    const lead = (await withWorkspace(w.ws, (db) => listLeads(db))).leads[0];
    expect(lead.answers).toEqual({ 'Budget?': '$700k to $1M' });
    await expect(withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, quiz.id, { content: { links: [{ label: 'x', url: 'javascript:alert(1)' }] } }))).rejects.toThrow();
  });
});

describe('routines', () => {
  it('builds the daily plan from live records and remembers what was ticked off', async () => {
    const w = await makeWorkspace();
    await makeListing(w);
    await inbound(w.accountId, 'dm', 'kim', 'Can we schedule a tour on Friday?');
    await syncWorkspaceInbox(w.ws);
    const plan = await withWorkspace(w.ws, (db) => dailyPlan(db, ZONE));
    expect(plan.items.map((i) => i.kind)).toEqual(['reply', 'launch']);
    expect(plan.items[0]).toMatchObject({ action: 'Review replies', minutes: 5 });
    expect(plan.items[0].priority).toBe(0);
    await withWorkspace(w.ws, (db) => setPlanDone(db, w.ws, ZONE, plan.items[0].key, true));
    const after = await withWorkspace(w.ws, (db) => dailyPlan(db, ZONE));
    expect(after.open).toBe(plan.open - 1);
    expect(after.items.find((i) => i.key === plan.items[0].key)!.done).toBe(true);
  });

  it('starts recurring drafts when due, once, and schedules the next one', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w);
    const next = nextOccurrence('weekly', 3, 9, ZONE, new Date('2026-12-02T20:00:00Z'));
    expect(next.toISOString()).toBe('2026-12-09T15:00:00.000Z');
    await withWorkspace(w.ws, (db) => saveRecurring(db, w.ws, w.userId, listingId, { cadence: 'weekly', weekday: 3, hour: 9, active: true }));
    expect((await runRecurring(new Date())).started).toBe(0);
    await ownerPool.query(`update recurring_plans set next_run_at = now() - interval '1 hour' where listing_id = $1`, [listingId]);
    await runRecurring(new Date()); await runRecurring(new Date());
    const runs = await withWorkspace(w.ws, (db) => many(db, 'select id from workflow_runs where listing_id = $1', [listingId]));
    expect(runs).toHaveLength(1);
    const plan = await withWorkspace(w.ws, (db) => one(db, 'select next_run_at, last_run_id from recurring_plans where listing_id = $1', [listingId]));
    expect(new Date(plan.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect(plan.last_run_id).toBe(runs[0].id);
  });

  it('notices a price change at the source and applies it only when the agent says so', async () => {
    process.env.ALLOW_PRIVATE_FETCH = '1';
    const w = await makeWorkspace();
    price = '$910,000';
    const { listingId } = await importListing(w.ws, w.userId, `${base}/listing/watch-${Date.now()}`);
    await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
    expect((await checkListing(w.ws, listingId)).changed).toBe(false);
    price = '$875,000';
    const r = await checkListing(w.ws, listingId);
    expect(r.changes).toMatchObject([{ field: 'price', from: 910000, to: 875000 }]);
    await checkListing(w.ws, listingId); // the same change is not reported twice
    expect((await withWorkspace(w.ws, (db) => one(db, 'select count(*)::int as n from listing_changes'))).n).toBe(1);
    const facts = () => withWorkspace(w.ws, (db) => one(db, 'select l.status, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [listingId]));
    expect((await facts()).facts.price).toBe(910000);
    const change = await withWorkspace(w.ws, (db) => openChange(db, listingId));
    await withWorkspace(w.ws, (db) => resolveChange(db, w.ws, w.userId, change.id, 'apply'));
    expect(await facts()).toMatchObject({ status: 'draft', facts: { price: 875000 } });
    await expect(withWorkspace(w.ws, (db) => resolveChange(db, w.ws, w.userId, change.id, 'apply'))).rejects.toThrow(/already handled/);
    expect(diffFacts({ price: 5, beds: 3 }, { price: 5 })).toEqual([]);
    delete process.env.ALLOW_PRIVATE_FETCH;
  });

  it('writes a weekly report from this workspace only', async () => {
    const a = await makeWorkspace(), b = await makeWorkspace();
    await inbound(a.accountId, 'dm', 'lee', 'Is it still available?');
    await syncWorkspaceInbox(a.ws);
    const item = (await withWorkspace(a.ws, (db) => listInbox(db, 'open'))).items[0];
    await sendReply(a.ws, a.userId, item.id, 'Yes! Let me confirm and get back to you.');
    const ra = await generateReport(a.ws), rb = await generateReport(b.ws);
    expect(ra.data.inbox).toMatchObject({ received: 1, replied: 1 });
    expect(ra.data.leads.total).toBe(1);
    expect(ra.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(rb.data.inbox.received).toBe(0);
    expect(rb.summary).toMatch(/0 posts published/);
    await generateReport(a.ws);
    expect((await withWorkspace(a.ws, (db) => one(db, 'select count(*)::int as n from reports'))).n).toBe(1);
  });
});

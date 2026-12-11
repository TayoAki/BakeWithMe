import { communityInsights } from '../modules/insights.js';
import { AUTO_REPLY_LIMIT, sendReply, SENSITIVE, hideComment, tagsByRules, dmVersion, guardReply, linkPost, listInbox, withLink } from '../modules/inbox.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { closePools, many, one, ownerPool, withWorkspace } from '../db.js';
import { validateCaption } from '../modules/campaign.js';
import { createContact } from '../modules/crm.js';
import { findContact, saveCapture } from '../modules/capture.js';
import { loadPublicPage, renderPublicPage, submitPublicLead } from '../modules/pages.js';
import { forPrompt, profileInput } from '../modules/brandProfile.js';
import { addNote, addTask, duplicates, listTasks, mergeContacts, setTask, timeline } from '../modules/crmPlus.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { addPhoto, createManual, parseListingHtml, verifyListing } from '../modules/listings.js';
import { advanceRun, createLaunchRun } from '../modules/runs.js';
import { pack, publicPack } from '../vertical/index.js';
import { FORMATS } from '../modules/layout.js';
import { offeredPieces } from '../modules/pieces.js';
import { fullCatalogue, getDesign, makeDesign } from '../modules/studio.js';
import { buildSocial, SOCIAL_FORMATS, templateCatalogue } from '../modules/templates.js';
import { makeWorkspace, photo, runStatus } from './helpers.js';

// This file runs the app as the fashion product. Every other test file runs it as RealtorOS.
beforeAll(() => { (config as { product: string }).product = 'fashion'; });
afterAll(async () => { (config as { product: string }).product = 'realtor'; await closePools(); });

const DRESS = { name: 'Marlow Linen Dress', price: '148', sizes: 'XS, S, M, L, XL', colors: 'Ecru, Black', materials: '100% organic linen', category: 'Dress', availability: 'In stock', productUrl: 'https://shop.example/products/marlow-linen-dress', description: 'A relaxed midi dress cut from washed linen, with side pockets and a tie back.' };
async function product(w: { ws: string; userId: string }, facts: Record<string, unknown> = DRESS, photos = 3) {
  const { listingId } = await withWorkspace(w.ws, (db) => createManual(db, w.ws, w.userId, facts));
  for (let i = 0; i < photos; i++) { const b = await photo(i + 7); await withWorkspace(w.ws, (db) => addPhoto(db, w.ws, listingId, b)); }
  await withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true));
  return listingId;
}
const inbound = (accountId: string, kind: 'dm' | 'comment', from: string, body: string, context: string | null = null) =>
  ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)', [`${kind}_${from}_${Date.now()}_${Math.random().toString(36).slice(2)}`, accountId, kind, `id_${from}`, from, body, context]);
const item = (ws: string, from: string) => withWorkspace(ws, (db) => one(db, 'select * from inbox_items where from_handle = $1 order by created_at desc limit 1', [from]));
const person = (ws: string, handle: string) => withWorkspace(ws, (db) => one(db, 'select name, stage, ig_handle from contacts where ig_handle = $1', [handle]));

describe('the fashion product', () => {
  it('describes itself: products, drops and people, with no showings or deal screens', () => {
    const p = publicPack();
    expect(p.record).toMatchObject({ one: 'product', Many: 'Products' });
    expect(p.person.Many).toBe('People');
    expect(p.launch.noun).toBe('drop');
    expect(p.facts.map((f) => f.key)).toEqual(expect.arrayContaining(['name', 'price', 'sizes', 'colors', 'materials', 'productUrl']));
    expect(p.facts.some((f) => ['address', 'beds', 'baths'].includes(f.key))).toBe(false);
    expect(p.hidden).toEqual(expect.arrayContaining(['showings', 'transactions']));
    expect(pack().stages.map((s) => s.id)).toEqual(['follower', 'shopper', 'customer', 'vip', 'other']);
  });

  it('keeps a product record: a name and a price are needed, and a store page is read for its details', async () => {
    const w = await makeWorkspace();
    await expect(withWorkspace(w.ws, (db) => createManual(db, w.ws, w.userId, { price: '40' }))).rejects.toMatchObject({ status: 400, message: 'Add at least the product name.' });
    const { listingId } = await withWorkspace(w.ws, (db) => createManual(db, w.ws, w.userId, { name: 'Sample Tee' }));
    await expect(withWorkspace(w.ws, (db) => verifyListing(db, w.ws, w.userId, listingId, true))).rejects.toMatchObject({ status: 422, message: 'Add the price before confirming.' });
    const id = await product(w);
    const l = await withWorkspace(w.ws, (db) => one(db, 'select l.title, l.status, r.facts from listings l join listing_revisions r on r.id = l.current_revision_id where l.id = $1', [id]));
    expect(l).toMatchObject({ title: 'Marlow Linen Dress', status: 'verified', facts: { price: 148, sizes: 'XS, S, M, L, XL', materials: '100% organic linen' } });
    const page = `<html><head><title>Juno Wool Coat | Northfold</title><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Juno Wool Coat', sku: 'NF-204', color: 'Camel', material: '80% wool, 20% nylon', description: 'A double-breasted coat.', image: ['/img/coat-1.jpg', '/img/coat-2.jpg'], offers: { price: '320.00', availability: 'https://schema.org/OutOfStock' } })}</script></head></html>`;
    const read = parseListingHtml(page, 'https://northfold.example/products/juno-wool-coat');
    expect(read.facts).toMatchObject({ name: 'Juno Wool Coat', price: 320, sku: 'NF-204', colors: 'Camel', materials: '80% wool, 20% nylon', availability: 'Sold out', productUrl: 'https://northfold.example/products/juno-wool-coat' });
    expect(read.images).toEqual(['https://northfold.example/img/coat-1.jpg', 'https://northfold.example/img/coat-2.jpg']);
  });

  it('drafts a drop from the product: three posts and a story that say only what the product says', async () => {
    const w = await makeWorkspace(), id = await product(w);
    const { runId } = await withWorkspace(w.ws, (db) => createLaunchRun(db, w.ws, w.userId, id, null));
    await advanceRun(w.ws, runId);
    expect(await runStatus(w.ws, runId)).toBe('needs_review');
    const posts = await withWorkspace(w.ws, (db) => many(db, 'select p.kind, p.caption, p.alt_text, p.doc, p.warnings from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.is_current order by p.slot', [runId]));
    expect(posts.map((p) => p.kind)).toEqual(['photo', 'photo', 'carousel', 'story']);
    expect(posts[0].doc.slides[0]).toMatchObject({ eyebrow: 'New drop', headline: 'Marlow Linen Dress', sub: '$148' });
    expect(posts[1].doc.slides[0].headline).toBe('100% organic linen');
    expect(posts[3].doc.slides[0].footer).toBe('Link in bio');
    for (const p of posts) { expect(p.caption).toContain('Marlow Linen Dress'); expect(p.caption).not.toMatch(/listing|showing|bed|bath/i); expect(p.warnings).toEqual([]); expect(p.alt_text).toMatch(/of Marlow Linen Dress in Ecru\.$/); }
    expect(posts[0].caption).toContain('Link in bio to shop.');
  });

  it('checks captions against the product: prices, discounts, stock and claims that need evidence', () => {
    const f = { name: 'Marlow Linen Dress', price: 148, materials: '100% organic linen' }, sale = { ...f, price: 111, compareAtPrice: 148 };
    expect(validateCaption('Marlow Linen Dress, $148. Link in bio.', f)).toEqual({ ok: true, warnings: [] });
    expect(validateCaption('Now only $99!', f).ok).toBe(false);
    expect(validateCaption('On sale this week.', f)).toMatchObject({ ok: false });
    expect(validateCaption('Was $148, now $111. 25% off.', sale)).toEqual({ ok: true, warnings: [] });
    expect(validateCaption('40% off today', sale).ok).toBe(false);
    expect(validateCaption('Shop now!', { ...f, availability: 'Sold out' }).ok).toBe(false);
    // "Organic" is on the materials line, so saying it is not a new claim; "sustainable" is.
    expect(validateCaption('Cut from organic linen.', f).warnings).toEqual([]);
    expect(validateCaption('Our most sustainable dress yet.', f).warnings[0]).toMatch(/environmental or ethical claim/);
    expect(validateCaption('Only 3 left, selling fast.', f).warnings[0]).toMatch(/stock or time is limited/);
    expect(validateCaption('So slimming on everyone.', f).warnings[0]).toMatch(/wearer's body/);
  });

  it('answers store questions from the product, and turns everyone who writes in into a person', async () => {
    const w = await makeWorkspace();
    await product(w);
    await inbound(w.accountId, 'comment', 'ava.wears', 'Obsessed with this!!', 'New in: Marlow Linen Dress');
    await inbound(w.accountId, 'dm', 'tall.tess', 'What sizes does the Marlow Linen Dress come in?');
    await inbound(w.accountId, 'comment', 'linkplease', 'Link?', 'New in: Marlow Linen Dress');
    await inbound(w.accountId, 'dm', 'late.parcel', 'Hi, my order hasn\'t arrived yet');
    await inbound(w.accountId, 'comment', 'spam.bot', 'Click my link for free followers');
    await syncWorkspaceInbox(w.ws);
    expect(await item(w.ws, 'tall.tess')).toMatchObject({ intent: 'details', simple: true, draft_reply: 'Marlow Linen Dress comes in XS, S, M, L, XL. Happy to send measurements if that helps!' });
    // A link cannot be tapped in a public comment, so the comment points to the bio and offers to message it.
    expect((await item(w.ws, 'linkplease')).draft_reply).toBe('Marlow Linen Dress is linked in our bio. Want us to message you the link?');
    expect(await item(w.ws, 'late.parcel')).toMatchObject({ intent: 'other', priority: 0, simple: false });
    expect((await item(w.ws, 'late.parcel')).draft_reply).toMatch(/order number/);
    expect((await item(w.ws, 'spam.bot')).status).toBe('dismissed');
    // The inbox is the customer list.
    expect(await person(w.ws, 'ava.wears')).toMatchObject({ name: '@ava.wears', stage: 'follower' });
    expect(await person(w.ws, 'tall.tess')).toMatchObject({ stage: 'shopper' });
    expect(await person(w.ws, 'spam.bot')).toBeFalsy();
    await inbound(w.accountId, 'dm', 'ava.wears', 'How much is it?');
    await syncWorkspaceInbox(w.ws);
    // In a message the product's link is included, since it can be tapped there.
    expect((await item(w.ws, 'ava.wears')).draft_reply).toBe('Marlow Linen Dress is $148. Here it is: https://shop.example/products/marlow-linen-dress');
    expect((await person(w.ws, 'ava.wears')).stage).toBe('shopper');
    expect((await withWorkspace(w.ws, (db) => many(db, 'select 1 from contacts'))).length).toBe(4);
    // Stages belong to the product: a store has customers, not buyer leads.
    await expect(withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Wrong', email: 'w@example.com', stage: 'buyer_lead' }))).rejects.toMatchObject({ status: 422 });
    const vip = await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Regular Rae', email: 'rae@example.com', stage: 'vip' }));
    expect((await withWorkspace(w.ws, (db) => one(db, 'select stage from contacts where id = $1', [vip.id]))).stage).toBe('vip');
  });
  it('draws every fashion template and store piece soundly, and offers none of the real estate ones', async () => {
    const w = await makeWorkspace();
    await ownerPool.query('update workspaces set brand = brand || $2::jsonb where id = $1', [w.ws, JSON.stringify({ website: 'northfold.example', email: 'hello@northfold.example' })]);
    const id = await product(w, { ...DRESS, price: '111', compareAtPrice: '148' }, 4);
    const sound = (design: any, what: string) => {
      for (const p of design.pages) for (const e of p.elements) expect(e.x >= -0.5 && e.y >= -0.5 && e.x + e.w <= design.width + 1 && e.y + e.h <= design.height + 1, `${what}: ${e.label} at ${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}x${Math.round(e.h)}`).toBe(true);
      const text = design.pages.flatMap((p: any) => p.elements.filter((e: any) => e.type === 'text').map((e: any) => String(e.text))).join(' | ');
      expect(text, what).not.toMatch(/undefined|NaN|null|\[object|listing|real estate|showing/i);
    };
    const inputs: Record<string, Record<string, unknown>> = {
      size_guide: { lines: 'Runs true to size\nModel is 5 ft 9 and wears S\nRelaxed through the waist' }, care_guide: { lines: 'Cool machine wash; Line dry; Warm iron' },
      fabric_note: { fact: 'Our linen is woven in a family mill in Portugal.' }, this_or_that: { a: 'Ecru', b: 'Black' }, question: { question: 'Which color should we restock first?' },
      customer_review: { quote: 'The fabric is beautiful and it gets softer every wash. I have worn it all summer.', client: 'Priya' }, behind_the_scenes: { note: 'Every piece is cut and sewn in small batches in our studio.' },
      styling_tip: { occasion: 'a summer wedding' }, statement: {},
      discount_card: { offer: '10% off your next order', code: 'thanks10', terms: 'One use per customer. Ends March 31, 2031.' },
      size_guide_sheet: { note: 'Relaxed fit.', sizes: ['XS', 'S', 'M', 'L', 'XL'].map((v) => ({ value: v, label: 'Bust 34 in · Waist 27 in · Length 44 in' })) },
    };
    const names = templateCatalogue().map((t) => t.id);
    expect(names).toEqual(expect.arrayContaining(['new_drop', 'back_in_stock', 'on_sale', 'size_guide', 'customer_review']));
    expect(names.some((n) => ['open_house', 'sold', 'market_update', 'under_contract'].includes(n))).toBe(false);
    for (const t of templateCatalogue()) for (const size of SOCIAL_FORMATS) {
      const { design, content } = await buildSocial(w.ws, id, t.id, inputs[t.id] ?? {}, size);
      expect([design.width, design.height], `${t.id} ${size}`).toEqual(FORMATS[size].px);
      sound(design, `${t.id} as ${size}`);
      expect(content.caption, t.id).not.toMatch(/listing|showing|message me/i);
    }
    expect((await buildSocial(w.ws, id, 'on_sale', {}, 'post')).content.body).toBe('$111 · was $148');
    const full = await product(w, { ...DRESS, name: 'Full Price Shirt' }, 1);
    await expect(buildSocial(w.ws, full, 'on_sale', {}, 'post')).rejects.toMatchObject({ status: 422 });
    expect([...new Set(fullCatalogue().pieces.map((p) => p.category))].sort()).toEqual(['Business branding', 'Facebook', 'Store']);
    for (const p of offeredPieces()) for (const size of p.sizes) {
      const made = await makeDesign(w.ws, w.userId, { template: p.id, listingId: p.listing === 'none' ? null : id, size, inputs: inputs[p.id] ?? {} });
      const d = await withWorkspace(w.ws, (db) => getDesign(db, made.designId));
      sound(d.design, `${p.id} at ${size}`);
    }
    await expect(makeDesign(w.ws, w.userId, { template: 'seller_guide', inputs: {} })).rejects.toMatchObject({ status: 404 });
  }, 120_000);
});

describe('posts and products', () => {
  it('ties a post that was not made here to a product, and redrafts what is waiting on it', async () => {
    config.product = 'fashion';
    const w = await makeWorkspace();
    const p = await product(w);
    await ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)', ['comment_reel_1', w.accountId, 'comment', 'id_reel.fan', 'reel.fan', 'How much?', 'Sunday morning light']);
    await syncWorkspaceInbox(w.ws);
    const before = await item(w.ws, 'reel.fan');
    expect(before.listing_id).toBeNull();
    expect(before.draft_reply).not.toContain('$');
    // Sandbox comments carry no post id; give this one the post it sits on.
    await withWorkspace(w.ws, (db) => db.query(`update inbox_items set external_ref = 'reel_77' where id = $1`, [before.id]));
    expect(await linkPost(w.ws, w.userId, 'reel_77', p)).toEqual({ linked: true, redrafted: 1 });
    const after = await item(w.ws, 'reel.fan');
    expect(after).toMatchObject({ listing_id: p, status: 'drafted', draft_reply: 'Marlow Linen Dress is $148. The link is in our bio.' });
    const listed = (await withWorkspace(w.ws, (db) => listInbox(db, 'open'))).items.find((i) => i.from === 'reel.fan')!;
    expect(listed).toMatchObject({ postRef: 'reel_77', postListingId: p, postMadeHere: false });
    expect(listed.draftDm).toBe('Hi! You commented "How much?" on our post about Marlow Linen Dress. Marlow Linen Dress is $148. You can see it here: https://shop.example/products/marlow-linen-dress');
    expect(await linkPost(w.ws, w.userId, 'reel_77', null)).toMatchObject({ linked: false });
  });

  it('answers a product question on a comment by private message with the link, when the owner switched that on', async () => {
    config.product = 'fashion';
    const w = await makeWorkspace();
    await product(w);
    await withWorkspace(w.ws, (db) => db.query(`update workspaces set auto_reply = 'simple', auto_reply_dm = true, auto_reply_by = $1`, [w.userId]));
    await inbound(w.accountId, 'comment', 'price.asker', 'How much is it?', 'New in: Marlow Linen Dress');
    await inbound(w.accountId, 'comment', 'kind.fan', 'Obsessed with this!!', 'New in: Marlow Linen Dress');
    await syncWorkspaceInbox(w.ws);
    const asked = await item(w.ws, 'price.asker');
    expect(asked).toMatchObject({ status: 'replied', auto_replied: true, reply_via: 'dm' });
    expect(asked.reply_text).toBe('Hi! You commented "How much is it?" on our post about Marlow Linen Dress. Marlow Linen Dress is $148. You can see it here: https://shop.example/products/marlow-linen-dress');
    // A thank-you is not a product question: it is answered under the post as before.
    expect(await item(w.ws, 'kind.fan')).toMatchObject({ status: 'replied', auto_replied: true, reply_via: 'public' });
    expect(AUTO_REPLY_LIMIT).toBe(500);
  });
});

describe('a customer record', () => {
  it('keeps one timeline, notes and tasks, and folds two records for the same person together', async () => {
    config.product = 'fashion';
    const w = await makeWorkspace();
    await product(w);
    await inbound(w.accountId, 'dm', 'dana.fan', 'What sizes does the Marlow Linen Dress come in?');
    await syncWorkspaceInbox(w.ws);
    const a = await withWorkspace(w.ws, (db) => one(db, `select id, stage from contacts where ig_handle = 'dana.fan'`));
    // The same person, added again by hand from an order, with an email address.
    const b = await withWorkspace(w.ws, (db) => createContact(db, w.ws, w.userId, { name: 'Dana Fan', email: 'dana@example.com', stage: 'customer' }));
    await withWorkspace(w.ws, (db) => db.query(`update contacts set email = 'Dana@example.com' where id = $1`, [a.id]));
    await withWorkspace(w.ws, (db) => addNote(db, w.ws, w.userId, b.id, { body: 'Prefers ecru. Ask about the wedding.' }));
    const task = await withWorkspace(w.ws, (db) => addTask(db, w.ws, w.userId, b.id, { title: 'Send measurements', dueOn: '2026-12-20' }));
    expect((await withWorkspace(w.ws, (db) => listTasks(db, null))).map((t) => t.title)).toEqual(['Send measurements']);
    await withWorkspace(w.ws, (db) => setTask(db, w.ws, w.userId, task.id, { done: true }));
    expect(await withWorkspace(w.ws, (db) => listTasks(db, null))).toEqual([]);

    const dup = await withWorkspace(w.ws, (db) => duplicates(db));
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ reason: 'Same email address' });
    expect(dup[0].contacts.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());

    // Keep the Instagram record: it takes the real name, the higher stage, the note and the task.
    await withWorkspace(w.ws, (db) => mergeContacts(db, w.ws, w.userId, a.id, b.id));
    const kept = await withWorkspace(w.ws, (db) => one(db, 'select name, stage, email, ig_handle from contacts where id = $1', [a.id]));
    expect(kept).toMatchObject({ name: 'Dana Fan', stage: 'customer', ig_handle: 'dana.fan' });
    expect(await withWorkspace(w.ws, (db) => one(db, 'select 1 from contacts where id = $1', [b.id]))).toBeFalsy();
    expect(await withWorkspace(w.ws, (db) => duplicates(db))).toEqual([]);
    const items = await withWorkspace(w.ws, (db) => timeline(db, a.id));
    const types = items.map((i) => i.type);
    for (const t of ['created', 'message', 'note', 'task', 'task_done', 'merged', 'stage']) expect(types).toContain(t);
    expect(items.find((i) => i.type === 'note')!.text).toBe('Prefers ecru. Ask about the wedding.');
    expect(items.find((i) => i.type === 'merged')!.title).toBe('Merged with Dana Fan');
    // Newest first.
    expect(items.map((i) => new Date(i.at).getTime())).toEqual([...items.map((i) => new Date(i.at).getTime())].sort((x, y) => y - x));
  });
});

describe('tags, hiding and insights', () => {
  it('tags what people write, puts buyers first, hides spam when asked to, and counts it all', async () => {
    config.product = 'fashion';
    const w = await makeWorkspace();
    await product(w);
    expect(tagsByRules('How much is it?', 'price').tags).toEqual(expect.arrayContaining(['price', 'buying_interest']));
    expect(tagsByRules('My order never arrived, I want a refund', 'other')).toMatchObject({ sentiment: 'negative' });
    expect(tagsByRules('😍😍', 'praise').tags).toEqual(expect.arrayContaining(['praise', 'emoji_only']));
    await withWorkspace(w.ws, (db) => db.query('update workspaces set auto_hide_spam = true'));
    await inbound(w.accountId, 'comment', 'kind.fan', 'Obsessed with this!!', 'New in: Marlow Linen Dress');
    await inbound(w.accountId, 'comment', 'wants.one', 'How can I order the Marlow Linen Dress?', 'New in: Marlow Linen Dress');
    await inbound(w.accountId, 'comment', 'spam.bot', 'Click my link for free followers');
    await syncWorkspaceInbox(w.ws);
    const open = (await withWorkspace(w.ws, (db) => listInbox(db, 'open'))).items;
    expect(open[0]).toMatchObject({ from: 'wants.one' });
    expect(open[0].tags).toContain('buying_interest');
    // The spam comment was hidden on Instagram without anyone being asked, and can be shown again.
    const spam = await item(w.ws, 'spam.bot');
    expect(spam).toMatchObject({ status: 'dismissed', hidden_auto: true });
    expect(spam.hidden_at).toBeTruthy();
    expect((await ownerPool.query(`select hidden from sandbox_inbox where from_handle = 'spam.bot' and account_id = $1`, [w.accountId])).rows[0].hidden).toBe(true);
    expect(await hideComment(w.ws, w.userId, spam.id, false)).toEqual({ hidden: false });
    expect((await ownerPool.query(`select hidden from sandbox_inbox where from_handle = 'spam.bot' and account_id = $1`, [w.accountId])).rows[0].hidden).toBe(false);
    // A person can hide any comment by hand; a message cannot be hidden.
    expect(await hideComment(w.ws, w.userId, (await item(w.ws, 'kind.fan')).id, true)).toEqual({ hidden: true });
    await inbound(w.accountId, 'dm', 'a.dm', 'Hello');
    await syncWorkspaceInbox(w.ws);
    await expect(hideComment(w.ws, w.userId, (await item(w.ws, 'a.dm')).id, true)).rejects.toMatchObject({ status: 422 });
    const ins = await withWorkspace(w.ws, (db) => communityInsights(db, w.ws, 30));
    expect(ins.totals).toMatchObject({ received: 3, comments: 2, messages: 1, buying: 1, spam: 1, people: 3 });
    expect(ins.hours).toHaveLength(24);
    expect(ins.hours.reduce((n, h) => n + h.n, 0)).toBe(3);
    expect(ins.byTag.find((t) => t.tag === 'buying_interest')!.n).toBe(1);
  });
});

describe('capturing details from Instagram', () => {
  it('finds an email or a phone number in what someone typed, and nothing in an order number', () => {
    expect(findContact('sure, its Dana.Fan@Example.com thanks')).toEqual({ email: 'dana.fan@example.com' });
    expect(findContact('call me on +1 (404) 555-0142')).toEqual({ phone: '+1 (404) 555-0142' });
    expect(findContact('my order number is 1002003004')).toEqual({});
    expect(findContact('How much is it?')).toEqual({});
  });

  it('asks for an email in private, saves the answer, and sends the coupon once', async () => {
    config.product = 'fashion';
    const w = await makeWorkspace();
    const p = await product(w);
    await expect(saveCapture(w.ws, w.userId, { coupon: { enabled: true } })).rejects.toMatchObject({ status: 422 });
    await saveCapture(w.ws, w.userId, { askEmail: true, coupon: { enabled: true, code: 'WELCOME10', text: 'Thank you! Use {code} for 10% off your first order.' } });
    await inbound(w.accountId, 'dm', 'dana.fan', 'How much is the Marlow Linen Dress?');
    await inbound(w.accountId, 'comment', 'c.asker', 'How much is it?', 'New in: Marlow Linen Dress');
    await syncWorkspaceInbox(w.ws);
    expect((await item(w.ws, 'dana.fan')).draft_reply).toBe('Marlow Linen Dress is $148. Here it is: https://shop.example/products/marlow-linen-dress What is the best email to send the details to?');
    // Under a post nothing is asked; the private version of the same answer asks.
    const c = (await withWorkspace(w.ws, (db) => listInbox(db, 'open'))).items.find((i) => i.from === 'c.asker')!;
    expect(c.draftReply).toBe('Marlow Linen Dress is $148. The link is in our bio.');
    expect(c.draftDm).toMatch(/What is the best email to send the details to\?$/);

    await sendReply(w.ws, w.userId, (await item(w.ws, 'dana.fan')).id, 'Marlow Linen Dress is $148. What is the best email to send the details to?');
    await inbound(w.accountId, 'dm', 'dana.fan', 'sure, dana@example.com');
    await syncWorkspaceInbox(w.ws);
    const got = await item(w.ws, 'dana.fan');
    expect(got).toMatchObject({ draft_reply: 'Thank you! Use WELCOME10 for 10% off your first order.', coupon: true, simple: true, status: 'drafted' });
    expect((await withWorkspace(w.ws, (db) => one(db, `select email from contacts where ig_handle = 'dana.fan'`))).email).toBe('dana@example.com');
    await sendReply(w.ws, w.userId, got.id, got.draft_reply);
    const rec = await withWorkspace(w.ws, (db) => one(db, `select id, profile from contacts where ig_handle = 'dana.fan'`));
    expect(rec.profile.couponSentAt).toBeTruthy();
    expect((await withWorkspace(w.ws, (db) => timeline(db, rec.id))).some((i) => i.title === 'Shared their email')).toBe(true);
    // Now that the email is known they are not asked again, and a phone number later earns no second coupon.
    await inbound(w.accountId, 'dm', 'dana.fan', 'How much is the Marlow Linen Dress again?');
    await syncWorkspaceInbox(w.ws);
    expect((await item(w.ws, 'dana.fan')).draft_reply).not.toMatch(/best email/);
    await sendReply(w.ws, w.userId, (await item(w.ws, 'dana.fan')).id, 'It is $148.');
    await inbound(w.accountId, 'dm', 'dana.fan', 'you can also text me on +1 404 555 0142');
    await syncWorkspaceInbox(w.ws);
    expect(await item(w.ws, 'dana.fan')).toMatchObject({ draft_reply: 'Thank you! We have your details and will be in touch.', coupon: false });

    // A product page with a form can be the link instead of the shop.
    expect((await saveCapture(w.ws, w.userId, { askEmail: true, link: 'page', coupon: { enabled: true, code: 'WELCOME10' } })).pagesMade).toBe(1);
    const page = await withWorkspace(w.ws, (db) => one(db, `select slug, published from pages where listing_id = $1 and kind = 'listing'`, [p]));
    expect(page.published).toBe(true);
    const c2 = (await withWorkspace(w.ws, (db) => listInbox(db, 'open'))).items.find((i) => i.from === 'c.asker')!;
    expect(c2.draftDm).toContain(`/p/${page.slug}`);
    const html = renderPublicPage((await loadPublicPage(page.slug, false))!, 'http://localhost');
    expect(html).toContain('Ask about this piece');
    expect(html).toContain('$148');
    // Filling in the page saves the person and shows the coupon.
    const done = await submitPublicLead(page.slug, { name: 'Cara', email: 'cara@example.com', consent: true, instagram: 'c.asker' });
    expect(done).toMatchObject({ ok: true, coupon: 'Thank you! Here is your code for your first order: WELCOME10' });
    expect((await withWorkspace(w.ws, (db) => one(db, `select email from contacts where ig_handle = 'c.asker'`))).email).toBe('cara@example.com');
  });
});

describe('what a reply may say', () => {
  const facts = { name: 'Marlow Linen Dress', price: 148, sizes: 'XS, S, M', productUrl: 'https://shop.example/products/marlow-linen-dress' };
  it('stops a draft that promises, denies, or comments on the person', () => {
    config.product = 'fashion';
    expect(guardReply('The Marlow Linen Dress is $148.', 'comment', facts)).toBeNull();
    expect(guardReply('The Marlow Linen Dress is $120.', 'comment', facts)).toMatch(/does not match/);
    expect(guardReply('It ships free and arrives within 3 days.', 'dm', facts)).toMatch(/free shipping/);
    expect(guardReply('Your order will be delivered by Friday.', 'dm', facts)).toMatch(/delivery or ready-by time/);
    expect(guardReply('Use code WELCOME for 10% off.', 'dm', facts)).toBeTruthy();
    expect(guardReply('We do not carry that size.', 'dm', facts)).toMatch(/not offered/);
    expect(guardReply('It would be so slimming on you!', 'dm', facts)).toMatch(/body or looks/);
    expect(guardReply('We will hold one for you.', 'dm', facts)).toMatch(/holding an item/);
    // A comment on a post is an opinion about what is shown. Nobody is treated as a customer unless they say they bought.
    const gary = 'Sleeves are too short! Constantly tugging will not help!';
    expect(guardReply('We are so sorry to hear you are unhappy with the sleeve length of your suit. Could you send us a DM with your order details?', 'comment', facts, '', gary)).toMatch(/treated the person as a customer/);
    expect(guardReply('Thanks for the note. Sleeve length is set to each person.', 'comment', facts, '', gary)).toBeNull();
    expect(guardReply('So sorry about that. Could you send us your order number so we can look into it?', 'dm', facts, '', 'My order arrived and the sleeves are too short')).toBeNull();
    expect(guardReply('You can place your order on the product page.', 'dm', facts, '', 'How do I buy this?')).toBeNull();
    // The private version of a reply keeps its sentences whole.
    expect(dmVersion('How do I get couples', 'Send us a DM or visit the link in our bio to get started on your custom sets.', null, null)).toContain('visit the link in our bio to get started');
    expect(dmVersion('Price?', 'It is lovely. The link is in our bio.', null, 'https://shop.example/p')).toBe('Hi! You commented "Price?" on our post. It is lovely. You can see it here: https://shop.example/p');
    expect(SENSITIVE.test('I had an allergic rash from this, I want a refund')).toBe(true);
    // What the brand's own policies say, a reply may say.
    const policies = 'Free shipping in the US. Orders arrive in 3 to 5 business days. Exchanges within 14 days; we do not offer refunds.';
    expect(guardReply('It ships free in the US and arrives in 3 to 5 business days.', 'dm', facts, policies)).toBeNull();
    expect(guardReply('We do not offer refunds, but exchanges are welcome within 14 days.', 'dm', facts, policies)).toBeNull();
    expect(guardReply('Use code WELCOME for 10% off.', 'dm', facts, policies)).toBeTruthy();
    // A policy covers only what it actually says: other numbers, other days and other refusals are still stopped.
    expect(guardReply('It arrives in 7 to 10 business days.', 'dm', facts, policies)).toMatch(/delivery or ready-by time/);
    expect(guardReply('It will be ready well before the 20th.', 'dm', facts, policies)).toMatch(/delivery or ready-by time/);
    expect(guardReply('We do not currently offer group orders.', 'dm', facts, policies)).toMatch(/not offered/);
    expect(guardReply('Would you like us to reserve one for you?', 'dm', facts, policies)).toMatch(/holding an item/);
    const p = forPrompt(profileInput.parse({ about: 'Made-to-measure menswear', voice: { person: 'we', emoji: 'never', avoid: ['cheap'], summary: 'Short, confident sentences.' }, never: ['salesy'], policies: { shipping: 'Free shipping in the US.' } }));
    expect(p!.voice).toContain('Never use emoji.');
    expect(p!.voice).toContain('Never use these words: cheap.');
    expect(p!.voice).toContain('hype or hard-sell language');
    expect(p!.policies).toEqual({ shipping: 'Free shipping in the US.' });
  });
  it('links only the product page, only in a message, and gives a private reply its context', () => {
    const url = facts.productUrl;
    expect(withLink('The dress is $148. See https://evil.example/x', 'dm', url, [url], true)).toBe(`The dress is $148. Here is the link: ${url}`);
    expect(withLink(`The dress is $148. ${url}`, 'comment', url, [url], true)).toBe('The dress is $148.');
    expect(withLink('Thank you so much!', 'dm', url, [url], false)).toBe('Thank you so much!');
    expect(dmVersion('How much', 'Marlow Linen Dress is $148. The link is in our bio.', 'Marlow Linen Dress', url)).toBe(`Hi! You commented "How much" on our post about Marlow Linen Dress. Marlow Linen Dress is $148. You can see it here: ${url}`);
  });
});

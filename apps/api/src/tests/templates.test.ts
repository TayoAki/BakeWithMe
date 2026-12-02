import { afterAll, describe, expect, it } from 'vitest';
import { closePools, many, one, withWorkspace } from '../db.js';
import { removeReel } from '../modules/campaign.js';
import { checkDesign } from '../modules/design.js';
import { createFromTemplate, TEMPLATES, templateCatalogue } from '../modules/templates.js';
import { draftedRun, makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
const post = (ws: string, id: string) => withWorkspace(ws, (db) => one(db, 'select slot, kind, caption, design, campaign_id from post_versions where id = $1', [id]));
const words = (design: any) => design.pages[0].elements.filter((e: any) => e.type === 'text').map((e: any) => e.text).join(' | ');
const INPUTS: Record<string, unknown> = {
  open_house: { date: '2031-03-08', start: '13:00', end: '15:00' },
  tip: { audience: 'Sellers' }, myth_fact: {}, maintenance: { month: 'March' },
  did_you_know: { fact: 'Most of my sellers start getting ready about two months before they list.' },
  market_update: { area: 'Austin, TX', stats: [{ value: '28', label: 'Average days on market' }, { value: '$612K', label: 'Median price' }, { value: '412', label: 'Homes for sale' }] },
  would_you_rather: { a: 'A big kitchen', b: 'A big yard' }, question: { question: 'Are you ready to buy this year?' },
};

describe('post templates', () => {
  it('every template makes a valid, editable post that stays inside the canvas', async () => {
    const w = await makeWorkspace();
    expect(templateCatalogue().length).toBe(TEMPLATES.length);
    for (const [i, t] of TEMPLATES.entries()) {
      // Four extra posts fit in one review, so use a fresh listing for every four.
      const listingId = await makeListing(w, { photos: 4, address: `${100 + i} Template Lane` });
      const made = await createFromTemplate(w.ws, w.userId, listingId, t.id, INPUTS[t.id] ?? {});
      const p = await post(w.ws, made.postId);
      expect(p.slot, t.id).toBe(6);
      expect(checkDesign(p.design), t.id).toBeNull();
      expect(p.caption.length, t.id).toBeGreaterThan(20);
      const els = p.design.pages[0].elements;
      expect(els.every((e: any) => e.x >= 0 && e.y >= 0 && e.x + e.w <= 1080.5 && e.y + e.h <= 1350.5), t.id).toBe(true);
      const img = await withWorkspace(w.ws, (db) => many(db, 'select 1 from post_images where post_version_id = $1', [made.postId])).catch(() => null);
      if (img) expect(img.length, t.id).toBeGreaterThan(0);
    }
  }, 180_000);

  it('fills listing templates from the confirmed facts, and nothing else', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { address: '12 Fact Street' });
    const price = await post(w.ws, (await createFromTemplate(w.ws, w.userId, listingId, 'new_price', {})).postId);
    expect(words(price.design)).toContain('$725,000');
    expect(price.caption).toContain('12 Fact Street');
    const facts = await post(w.ws, (await createFromTemplate(w.ws, w.userId, listingId, 'home_facts', {})).postId);
    expect(words(facts.design)).toMatch(/1,850/);
    const open = await post(w.ws, (await createFromTemplate(w.ws, w.userId, listingId, 'open_house', INPUTS.open_house)).postId);
    expect(words(open.design)).toContain('Saturday, March 8');
    expect(words(open.design)).toContain('1:00–3:00 PM · 12 Fact Street');
    expect(open.caption).toContain('Saturday, March 8, 1:00–3:00 PM');
    const market = await post(w.ws, (await createFromTemplate(w.ws, w.userId, listingId, 'market_update', INPUTS.market_update)).postId);
    expect(words(market.design)).toContain('$612K');
    expect([price.slot, facts.slot, open.slot, market.slot]).toEqual([6, 7, 8, 9]);
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'sold', {})).rejects.toMatchObject({ status: 409 });
  }, 120_000);

  it('joins the open launch review, and refuses what it cannot make honestly', async () => {
    const w = await makeWorkspace();
    const { listingId, campaignId } = await draftedRun(w);
    const made = await createFromTemplate(w.ws, w.userId, listingId, 'question', INPUTS.question);
    expect((await post(w.ws, made.postId)).campaign_id).toBe(campaignId);
    // A removed post frees its place for the next one.
    await removeReel(w.ws, w.userId, made.postId);
    expect(await createFromTemplate(w.ws, w.userId, listingId, 'sold', {})).toMatchObject({ slot: 6 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'nope', {})).rejects.toMatchObject({ status: 404 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'did_you_know', {})).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'open_house', { date: '2031-03-08', start: '15:00', end: '13:00' })).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'market_update', { area: 'Austin', stats: [] })).rejects.toMatchObject({ status: 422 });
    const draft = await makeListing(w, { verify: false, address: '77 Draft Road' });
    await expect(createFromTemplate(w.ws, w.userId, draft, 'sold', {})).rejects.toMatchObject({ status: 409 });
    const bare = await makeListing(w, { photos: 1, address: '78 Bare Road' });
    await expect(createFromTemplate(w.ws, w.userId, bare, 'photo_tour', {})).rejects.toMatchObject({ status: 422 });
  }, 120_000);
});

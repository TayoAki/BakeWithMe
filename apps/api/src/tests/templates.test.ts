import { afterAll, describe, expect, it } from 'vitest';
import { closePools, one, ownerPool, withWorkspace } from '../db.js';
import { formeRenderEnabled } from '../lib/formeRender.js';
import { removeReel } from '../modules/campaign.js';
import { checkDesign } from '../modules/design.js';
import { FORMATS } from '../modules/layout.js';
import { PIECES } from '../modules/pieces.js';
import { deleteDesign, designFile, fullCatalogue, getDesign, listDesigns, makeDesign, saveDesignDoc } from '../modules/studio.js';
import { buildSocial, createFromTemplate, SOCIAL_FORMATS, TEMPLATES, templateCatalogue } from '../modules/templates.js';
import { draftedRun, makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
const post = (ws: string, id: string) => withWorkspace(ws, (db) => one(db, 'select slot, kind, caption, design, campaign_id from post_versions where id = $1', [id]));
const texts = (design: any) => design.pages.flatMap((p: any) => p.elements.filter((e: any) => e.type === 'text').map((e: any) => String(e.text)));
const words = (design: any) => texts(design).join(' | ');
/** Every layer of every page sits on the canvas, and no text shows a missing value. */
function sound(design: any, what: string) {
  for (const p of design.pages) for (const e of p.elements) {
    expect(e.x >= -0.5 && e.y >= -0.5 && e.x + e.w <= design.width + 1 && e.y + e.h <= design.height + 1, `${what}: ${e.label} at ${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}x${Math.round(e.h)} on ${design.width}x${design.height}`).toBe(true);
    expect(Number.isFinite(e.x + e.y + e.w + e.h), `${what}: ${e.label}`).toBe(true);
  }
  expect(words(design), what).not.toMatch(/undefined|NaN|null|\[object/);
}
const NUMBERS = [{ value: '28', label: 'Average days on market' }, { value: '$612K', label: 'Median price' }, { value: '412', label: 'Homes for sale' }, { value: '98%', label: 'Of asking price' }, { value: '3.1', label: 'Months of supply' }];
const INPUTS: Record<string, Record<string, unknown>> = {
  open_house: { date: '2031-03-08', start: '13:00', end: '15:00' },
  tip: { audience: 'Sellers' }, myth_fact: {}, maintenance: { month: 'March' }, statement: {}, reasons: { topic: 'Reasons to work with an agent' },
  did_you_know: { fact: 'Most of my sellers start getting ready about two months before they list.' },
  market_update: { area: 'Austin, TX', stats: NUMBERS }, would_you_rather: { a: 'A big kitchen', b: 'A big yard' }, question: { question: 'Are you ready to buy this year?' },
  big_number: { number: '32%', meaning: 'of buyers here last year were buying for the first time', source: 'Austin Board of Realtors, 2030' },
  local_spot: { name: 'Second Street Bakery', what: 'Bakery and coffee', why: 'The almond croissant sells out by nine, so go early.' },
  testimonial: { quote: 'Ava made the whole process easy. She told us what to fix, what to leave, and we had three offers in the first week. We would work with her again without a second thought.', client: 'Priya and Sam' },
  postcard_listing: { kind: 'Just sold' }, goal_chart: { goal: '36' }, yard_sign: { headline: 'Open house' }, newsletter: { month: 'March' },
  local_guide: { area: 'East Austin', places: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: `Place number ${n}`, label: 'A short note about why this place is worth a visit on a weekend' })) },
  market_flyer: { area: 'Austin, TX', stats: NUMBERS.concat({ value: '1,204', label: 'Homes sold' }), source: 'Austin Board of Realtors, February 2031', note: 'Well-priced homes are still selling within a month. Buyers have more to choose from than last year, so preparation matters more than it did.' },
  cma: { range: '$700,000 to $730,000', notes: 'Your home has the larger lot and the newer kitchen, which supports the upper half of the range.', comps: [1, 2, 3, 4, 5, 6].map((n) => ({ value: `$7${n}5,000`, label: `${n}0 Oak Street · 3 bed 2 bath · 1,8${n}0 sq ft · sold January 2031` })) },
};

describe('post templates', () => {
  it('every template draws soundly as a post, a story and a Facebook image', async () => {
    const w = await makeWorkspace();
    const listingId = await makeListing(w, { photos: 4, address: '100 Template Lane' });
    expect(templateCatalogue().length).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) for (const size of SOCIAL_FORMATS) {
      const { design, content } = await buildSocial(w.ws, listingId, t.id, INPUTS[t.id] ?? {}, size), what = `${t.id} as ${size}`;
      expect([design.width, design.height], what).toEqual(FORMATS[size].px);
      expect(design.pages.length, what).toBe(1);
      sound(design, what);
      expect(content.caption.length, what).toBeGreaterThan(20);
      if (size !== 'facebook') expect(checkDesign(design, size === 'story'), what).toBeNull();
      // On a story, words keep clear of Instagram's own controls at the top and bottom.
      if (size === 'story') for (const e of design.pages[0].elements.filter((x: any) => x.type === 'text')) expect(e.y >= 240 && e.y + e.h <= 1920 - 240, `${what}: ${e.label} at ${e.y}`).toBe(true);
    }
  }, 120_000);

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

  it('joins the open launch review as a post or a story, and refuses what it cannot make honestly', async () => {
    const w = await makeWorkspace();
    const { listingId, campaignId } = await draftedRun(w);
    const made = await createFromTemplate(w.ws, w.userId, listingId, 'question', INPUTS.question);
    expect((await post(w.ws, made.postId)).campaign_id).toBe(campaignId);
    // A removed post frees its place for the next one.
    await removeReel(w.ws, w.userId, made.postId);
    expect(await createFromTemplate(w.ws, w.userId, listingId, 'sold', {})).toMatchObject({ slot: 6 });
    const story = await post(w.ws, (await createFromTemplate(w.ws, w.userId, listingId, 'testimonial', INPUTS.testimonial, 'story')).postId);
    expect(story).toMatchObject({ kind: 'story', slot: 7 });
    expect(story.design).toMatchObject({ width: 1080, height: 1920 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'sold', {}, 'facebook')).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'nope', {})).rejects.toMatchObject({ status: 404 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'did_you_know', {})).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'big_number', { number: '32%', meaning: 'of buyers were first-time buyers' })).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'testimonial', { quote: 'Great.' })).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'open_house', { date: '2031-03-08', start: '15:00', end: '13:00' })).rejects.toMatchObject({ status: 422 });
    await expect(createFromTemplate(w.ws, w.userId, listingId, 'market_update', { area: 'Austin', stats: [] })).rejects.toMatchObject({ status: 422 });
    const draft = await makeListing(w, { verify: false, address: '77 Draft Road' });
    await expect(createFromTemplate(w.ws, w.userId, draft, 'sold', {})).rejects.toMatchObject({ status: 409 });
    const bare = await makeListing(w, { photos: 1, address: '78 Bare Road' });
    await expect(createFromTemplate(w.ws, w.userId, bare, 'photo_tour', {})).rejects.toMatchObject({ status: 422 });
  }, 120_000);
});

describe('designs to download', () => {
  const contact = { phone: '(512) 555-0142', email: 'ava@avahomes.example', website: 'avahomes.example', brokerage: 'Lone Star Realty Group', license: 'TX 0654321' };
  const withContact = (ws: string) => ownerPool.query('update workspaces set brand = brand || $2::jsonb where id = $1', [ws, JSON.stringify(contact)]);

  it('covers every kind of piece, at every size, with nothing off the page', async () => {
    const w = await makeWorkspace();
    await withContact(w.ws);
    const listingId = await makeListing(w, { photos: 4, address: '200 Print Street' });
    expect([...new Set(fullCatalogue().pieces.map((p) => p.category))].sort()).toEqual(['Business branding', 'Checklists', 'Door hangers', 'Facebook', 'Flyers and forms', 'Guides', 'Newsletters', 'Postcards', 'Presentations']);
    for (const p of PIECES) for (const size of p.sizes) for (const useListing of p.listing === 'optional' ? [true, false] : [p.listing === 'required']) {
      const what = `${p.id} at ${size}${useListing ? ' with a listing' : ''}`;
      const made = await makeDesign(w.ws, w.userId, { template: p.id, listingId: useListing ? listingId : null, size, inputs: INPUTS[p.id] ?? {} });
      const d = await withWorkspace(w.ws, (db) => getDesign(db, made.designId));
      expect([d.design.width, d.design.height], what).toEqual(FORMATS[size].px);
      expect(d.page_count, what).toBe(d.design.pages.length);
      sound(d.design, what);
      // The agent's own details are what make a piece theirs.
      if (!['highlight_covers', 'goal_chart'].includes(p.id)) expect(words(d.design), what).toContain('Ava Homes');
    }
    const guide = (await withWorkspace(w.ws, (db) => listDesigns(db))).find((d) => d.template === 'seller_guide')!;
    expect(guide).toMatchObject({ pages: 6, sizeLabel: 'Letter page' });
    expect(guide.cover.pages.length).toBe(1);
  }, 180_000);

  it('uses only what the agent and the listing supply, and says what is missing', async () => {
    const w = await makeWorkspace();
    await withContact(w.ws);
    const listingId = await makeListing(w, { photos: 3, address: '9 Comp Court' });
    const cma = await withWorkspace(w.ws, async (db) => getDesign(db, (await makeDesign(w.ws, w.userId, { template: 'cma', listingId, inputs: INPUTS.cma })).designId));
    expect(words(cma.design)).toContain('$700,000 to $730,000');
    expect(words(cma.design)).toContain('not an appraisal');
    const fb = await makeDesign(w.ws, w.userId, { template: 'just_listed', listingId, inputs: {} });
    expect(fb).toMatchObject({ size: 'facebook', pages: 1 });
    await expect(makeDesign(w.ws, w.userId, { template: 'just_listed', listingId, size: 'post', inputs: {} })).rejects.toMatchObject({ status: 422 });
    await expect(makeDesign(w.ws, w.userId, { template: 'cma', listingId, inputs: { range: '$1 to $2' } })).rejects.toMatchObject({ status: 422 });
    await expect(makeDesign(w.ws, w.userId, { template: 'listing_flyer', inputs: {} })).rejects.toMatchObject({ status: 422 });
    await expect(makeDesign(w.ws, w.userId, { template: 'goal_chart', inputs: { goal: '0' } })).rejects.toMatchObject({ status: 422 });
    await expect(makeDesign(w.ws, w.userId, { template: 'business_card', size: 'letter', inputs: {} })).rejects.toMatchObject({ status: 422 });
    await expect(makeDesign(w.ws, w.userId, { template: 'no_such_piece', inputs: {} })).rejects.toMatchObject({ status: 404 });
    const other = await makeWorkspace();
    await expect(makeDesign(other.ws, other.userId, { template: 'listing_flyer', listingId, inputs: {} })).rejects.toMatchObject({ status: 404 });
  }, 120_000);

  it('can be edited, downloaded and deleted, and stays inside its workspace', async () => {
    const w = await makeWorkspace();
    await withContact(w.ws);
    const { designId } = await makeDesign(w.ws, w.userId, { template: 'business_card', inputs: {} });
    const d = await withWorkspace(w.ws, (db) => getDesign(db, designId));
    const edited = structuredClone(d.design); edited.pages[0].elements.find((e: any) => e.label === 'Name').text = 'Ava Homes Team';
    await saveDesignDoc(w.ws, w.userId, designId, edited);
    expect(words((await withWorkspace(w.ws, (db) => getDesign(db, designId))).design)).toContain('Ava Homes Team');
    await expect(saveDesignDoc(w.ws, w.userId, designId, { ...edited, width: 2000 })).rejects.toMatchObject({ status: 422 });
    await expect(saveDesignDoc(w.ws, w.userId, designId, { ...edited, pages: [] })).rejects.toMatchObject({ status: 422 });
    const other = await makeWorkspace();
    await expect(withWorkspace(other.ws, (db) => getDesign(db, designId))).rejects.toMatchObject({ status: 404 });
    await expect(saveDesignDoc(other.ws, other.userId, designId, edited)).rejects.toMatchObject({ status: 404 });
    if (formeRenderEnabled()) {
      const pdf = await designFile(w.ws, designId, 'pdf');
      expect(pdf.mime).toBe('application/pdf');
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
      const png = await designFile(w.ws, designId, 'png', 2);
      expect(png.body.subarray(1, 4).toString()).toBe('PNG');
      expect(png.name).toMatch(/page 2\.png$/);
    }
    await withWorkspace(w.ws, (db) => deleteDesign(db, w.ws, w.userId, designId));
    expect(await withWorkspace(w.ws, (db) => listDesigns(db))).toEqual([]);
  }, 120_000);
});

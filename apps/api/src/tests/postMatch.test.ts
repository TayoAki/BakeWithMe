import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
import { answerSuggestion, clash, matchNewPosts, matchPost, shortlist, suggestions, type Candidate } from '../modules/postMatch.js';
import { postValue } from '../modules/revenue.js';
import { makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
const p = (id: string, title: string, colors: string | null = null): Candidate => ({ id, title, category: 'Tuxedos', colors, price: '895' });

describe('matching a post to the product it shows', () => {
  it('narrows the catalogue by the words that tell products apart, not the ones they all share', () => {
    const cat = [p('1', 'Nyoni Gold Noir Tuxedo'), p('2', 'Nyoni Green Noir Tuxedo'), p('3', 'Nyoni Emerald Royale Velvet Tuxedo'), p('4', 'Nyoni Collins Silk Pocket Square'), p('5', 'Nyoni Blue Noir Tuxedo')];
    const s = shortlist('Emerald velvet for the winter gala. tuxedo, green, velvet, shawl lapel', cat);
    expect(s[0].id).toBe('3');
    expect(s.map((x) => x.id)).not.toContain('4');
    // "Nyoni" and "tuxedo" are on nearly everything, so a caption with only those fits nothing in particular.
    expect(shortlist('A Nyoni tuxedo moment', cat)).toEqual([]);
    expect(shortlist('', cat)).toEqual([]);
    // Spellings and shades meet: "double-breasted" finds "Double Breast" and "DB", and a navy post finds a blue product.
    const suits = [p('a', 'Nyoni Silk Brown Double Breast Suit'), p('b', 'Nyoni Plaid Burgundy DB Suit'), p('c', 'Nyoni Royal Blue Suit'), p('d', 'Nyoni Espresso Brown Suit'), p('e', 'Nyoni Havana Shirt'), p('f', 'Nyoni Charcoal Executive Three-Piece Suit')];
    expect(shortlist('suit, brown, pinstripes, double-breasted jacket', suits)[0].id).toBe('a');
    expect(shortlist('suit, navy, peak lapel', suits).map((x) => x.id)).toContain('c');
    expect(shortlist('a grey 3 piece for the office', suits)[0].id).toBe('f');
    // A post about blue is never tied to a burgundy product; saying nothing about colour is not a disagreement.
    expect(clash('Make your entrance in blue. Bold plaid.', 'Nyoni Plaid Burgundy DB Suit')).toBe(true);
    expect(clash('Rich brown. Sharp pinstripes.', 'Nyoni Silk Brown Double Breast Suit')).toBe(false);
    expect(clash('suit, navy, peak lapel', 'Nyoni Midnight Executive Suit')).toBe(false);
    expect(clash('The perfect fit starts here.', 'Nyoni Gold Noir Tuxedo')).toBe(false);
  });

  it('without a model only suggests, lets a person accept, and then the post has a value', async () => {
    const w = await makeWorkspace();
    const l = await makeListing(w, { verify: true, address: '77 Juniper Lane' });
    await ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)', [`m1_${w.accountId}`, w.accountId, 'comment', 'x', 'maya', 'How much is this?', 'Just finished: 77 Juniper Lane, sunlit and ready.']);
    await syncWorkspaceInbox(w.ws);
    await ownerPool.query(`update inbox_items set external_ref = 'POSTM' where workspace_id = $1`, [w.ws]);
    const [m] = await matchNewPosts(w.ws);
    expect(m).toMatchObject({ ref: 'POSTM', status: 'suggested', listingId: l });
    expect(m.confidence).toBeLessThan(0.8);
    // Looked at once: a second pass finds nothing new to do.
    expect(await matchNewPosts(w.ws)).toEqual([]);
    expect((await suggestions(w.ws))[0]).toMatchObject({ ref: 'POSTM', listingId: l, tied: false });
    await answerSuggestion(w.ws, w.userId, 'POSTM', true);
    expect(await matchPost(w.ws, w.userId, 'POSTM', { force: true })).toMatchObject({ status: 'linked' });
    const v = await withWorkspace(w.ws, (db) => postValue(db, w.ws, 30));
    expect(v.posts[0]).toMatchObject({ ref: 'POSTM', listingId: l, matchedBy: 'you', interested: 1 });
    expect(v.posts[0].potential).toBeGreaterThan(0);
    await answerSuggestion(w.ws, w.userId, 'POSTM', false);
    await expect(answerSuggestion(w.ws, w.userId, 'NOPE', true)).rejects.toMatchObject({ status: 404 });
  });
});

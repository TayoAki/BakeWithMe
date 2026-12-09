import { describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { checkPlan, lintSlides, type Slide } from '../modules/create.js';

const facts = { name: 'Marlow Linen Dress', price: 148, sizes: 'XS, S, M' };
const deck = (body: Slide[]): Slide[] => [{ role: 'hook', headline: 'Linen that softens every time you wear it', text: '' }, ...body, { role: 'close', headline: 'Save this for summer', text: 'The link is in our bio.' }];
const point = (headline: string, text = 'Washed twice before it is cut, so it never feels stiff.'): Slide => ({ role: 'body', headline, text });

describe('the create studio checks', () => {
  it('passes a sound set of slides and names what is wrong with a poor one', () => {
    config.product = 'fashion';
    expect(lintSlides(deck([point('Washed linen'), point('Side pockets'), point('A tie at the back')]), 'numbered', facts)).toEqual([]);
    const said = (s: Slide[], f = 'numbered', avoid: string[] = []) => lintSlides(s, f, facts, avoid).map((i) => i.message).join(' | ');
    expect(said(deck([point('Washed linen')]))).toMatch(/works with 3 to 6 slides/);
    expect(said(deck([point('Washed linen'), point('It is now only $99'), point('Pockets')]))).toMatch(/does not match the product/);
    expect(said(deck([point('Not just a dress, but a feeling'), point('Pockets'), point('Ties')]))).toMatch(/not this, but that/);
    expect(said(deck([point('Elevate your summer'), point('Pockets'), point('Ties')]))).toMatch(/marketing filler/);
    expect(said(deck([point('A cheap thrill'), point('Pockets'), point('Ties')]), 'numbered', ['cheap'])).toMatch(/a word your brand avoids/);
    expect(said(deck([point('Customers love it', 'Nine in ten customers say it is their favourite dress of all.'), point('Pockets'), point('Ties')]))).toMatch(/claim about customers/);
    expect(said(deck([point('Pockets', 'Deep enough for a phone, a set of keys, a lipstick, a paperback and still room for your hands, which is more than most dresses manage in a whole summer of wearing.'), point('Ties'), point('Linen')]))).toMatch(/keep it to 24/);
    expect(said([point('No hook here'), ...deck([point('a'), point('b'), point('c')]).slice(1)])).toMatch(/first slide should be the hook/);
  });

  it('checks a video plan for length, pace, a fast opening, text for muted viewers, facts and disclosure', () => {
    config.product = 'fashion';
    const good = [{ kind: 'A-ROLL', say: 'This is the dress I wear all summer.', onScreen: 'The summer dress', seconds: 4 }, { kind: 'B-ROLL', say: '', onScreen: '', seconds: 6 }, { kind: 'A-ROLL', say: 'It is one hundred percent linen, with pockets.', onScreen: 'Link in bio', seconds: 5 }];
    expect(checkPlan(good, 15, 'owner', facts).every((c) => c.ok)).toBe(true);
    const off = (segs: typeof good, speaker = 'owner') => checkPlan(segs, 15, speaker, facts).filter((c) => !c.ok).map((c) => c.label);
    expect(off([{ ...good[0], seconds: 9 }, ...good.slice(1)])).toEqual(expect.arrayContaining(['Length', 'Opening']));
    expect(off([{ ...good[0], onScreen: '' }, ...good.slice(1)])).toContain('Text on screen');
    expect(off([{ ...good[0], say: 'It is only $99 this week.' }, ...good.slice(1)])).toContain('Facts');
    expect(off([{ ...good[0], say: Array(40).fill('word').join(' ') }, ...good.slice(1)])).toContain('Pace');
    // A real customer or creator who was paid or given the piece has to say so.
    expect(off(good, 'creator')).toEqual(['Disclosure']);
    expect(off([...good.slice(0, 2), { ...good[2], onScreen: '#ad · link in bio' }], 'creator')).toEqual([]);
  });
});

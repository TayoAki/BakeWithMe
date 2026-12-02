import { afterAll, describe, expect, it } from 'vitest';
import { closePools, one, withWorkspace } from '../db.js';
import { getAutomations, updateTemplate } from '../modules/automations.js';
import { listLeads } from '../modules/leads.js';
import { createPage, getPage, loadPublicPage, publicPhotoKey, publicQuizMatches, quizUsage, renderPublicPage, submitPublicLead, updatePage } from '../modules/pages.js';
import { addPageImage } from '../modules/guides.js';
import { photo } from './helpers.js';
import { makeListing, makeWorkspace } from './helpers.js';

afterAll(closePools);
const publish = (w: { ws: string; userId: string }, id: string, content?: unknown) => withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, id, { published: true, ...(content ? { content } : {}) }));

describe('quiz maker', () => {
  it('allows as many quizzes as the plan includes, and no more', async () => {
    const w = await makeWorkspace();
    const first = await createPage(w.ws, w.userId, { kind: 'quiz', topic: 'First-time buyers' });
    expect((await withWorkspace(w.ws, (db) => getPage(db, first.id))).title).toBe('First-time buyers');
    await expect(createPage(w.ws, w.userId, { kind: 'quiz' })).rejects.toThrow(/Starter plan includes 1 quiz/);
    await withWorkspace(w.ws, (db) => db.query(`update workspaces set plan = 'growth'`));
    for (let i = 0; i < 4; i++) await createPage(w.ws, w.userId, { kind: 'quiz', topic: `Quiz ${i}` });
    expect(await withWorkspace(w.ws, (db) => quizUsage(db))).toMatchObject({ plan: 'growth', limit: 5, used: 5 });
    await expect(createPage(w.ws, w.userId, { kind: 'quiz' })).rejects.toThrow(/Growth plan includes 5 quizzes/);
    // Another workspace's quizzes do not count against this one.
    const other = await makeWorkspace();
    expect((await createPage(other.ws, other.userId, { kind: 'quiz' })).created).toBe(true);
  });

  it('takes answers one question at a time: required, multiple choice, skipping ahead, and a handle as the only contact', async () => {
    const w = await makeWorkspace();
    await makeListing(w, { address: '9 Maple Row' });
    const q = await createPage(w.ws, w.userId, { kind: 'quiz' });
    const content = {
      headline: 'Find your next home', capture: { placement: 'before', email: false, phone: false, instagram: true },
      questions: [
        { id: 'plan', title: 'Plan', label: 'Are you buying or just exploring?', options: [{ label: 'Buying' }, { label: 'Just exploring', goto: 'area' }] },
        { id: 'budget', title: 'Budget', label: 'Price range?', options: [{ label: 'Under $400k', priceMax: 400000 }, { label: '$700k to $1M', priceMin: 700000, priceMax: 1000000 }] },
        { id: 'area', title: 'Area', label: 'Which areas?', type: 'multi', required: false, options: ['In town', 'Suburbs', 'Anywhere'] },
      ],
    };
    const p = await publish(w, q.id, content);
    await expect(submitPublicLead(p.slug, { name: 'Sam', instagram: '@sam.buys', consent: true, answers: { plan: 'Buying' } })).rejects.toThrow(/Please answer: Price range/);
    await expect(submitPublicLead(p.slug, { name: 'Sam', consent: true, answers: { plan: 'Buying', budget: 'Under $400k' } })).rejects.toThrow(/Instagram handle, an email/);
    await expect(submitPublicLead(p.slug, { name: 'Sam', instagram: 'not a handle', consent: true, answers: { plan: 'Buying', budget: 'Under $400k' } })).rejects.toThrow(/Instagram handle/);
    // "Just exploring" skips the budget question, so it is not required of them.
    const r: any = await submitPublicLead(p.slug, { name: 'Sam', instagram: '@Sam.Buys', consent: true, answers: { plan: 'Just exploring', area: ['In town', 'Anywhere', 'Made up'], budget: 'hacked' } });
    expect(r.matches[0].title).toBe('9 Maple Row');
    const lead = (await withWorkspace(w.ws, (db) => listLeads(db))).leads[0];
    expect(lead).toMatchObject({ source: 'quiz', handle: 'sam.buys', email: null, answers: { Plan: 'Just exploring', Area: 'In town, Anywhere' } });
    // A buyer over budget for every listing still sees homes rather than an empty page; one in range sees the match.
    const high: any = await submitPublicLead(p.slug, { name: 'Lee', instagram: 'lee', consent: true, answers: { plan: 'Buying', budget: '$700k to $1M' } });
    expect(high.matches).toHaveLength(1);
    await expect(publicQuizMatches(p.slug, { answers: {} })).rejects.toThrow(/Leave your details/);
  });

  it('can show results first, refuses a quiz that loops, and keeps page text out of script', async () => {
    const w = await makeWorkspace();
    await makeListing(w, { address: '4 Birch Way' });
    const q = await createPage(w.ws, w.userId, { kind: 'quiz' });
    const base = (await withWorkspace(w.ws, (db) => getPage(db, q.id))).content;
    const p = await publish(w, q.id, { ...base, headline: '</script><script>alert(1)</script>', capture: { ...base.capture, placement: 'after' }, result: { ...base.result, ctaLabel: 'Message me', ctaUrl: 'https://ig.me/m/ava' } });
    const html = renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test');
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('\\u003c/script>');
    expect(((await publicQuizMatches(p.slug, { answers: { budget: '$700k to $1M', beds: '3' } })) as any).matches[0].title).toBe('4 Birch Way');
    const back = { ...base, questions: base.questions.map((x: any, n: number) => (n === 2 ? { ...x, options: [{ label: 'a', goto: 'budget' }, { label: 'b' }] } : x)) };
    await expect(publish(w, q.id, back)).rejects.toThrow();
    await expect(publish(w, q.id, { ...base, capture: { placement: 'before', email: false, phone: false, instagram: false } })).rejects.toThrow();
    await expect(publish(w, q.id, { ...base, result: { ...base.result, ctaUrl: 'javascript:alert(1)' } })).rejects.toThrow();
  });

  it('lets an auto-send template DM the quiz link once a quiz is published', async () => {
    const w = await makeWorkspace();
    const tpl = async () => (await withWorkspace(w.ws, (db) => getAutomations(db, w.ws))).templates.find((t) => t.kind === 'quiz')!;
    await expect(withWorkspace(w.ws, async (db) => updateTemplate(db, w.ws, w.userId, (await tpl()).id, { enabled: true }))).rejects.toThrow(/Publish a quiz first/);
    const q = await createPage(w.ws, w.userId, { kind: 'quiz' });
    const p = await publish(w, q.id);
    const t = await tpl();
    expect(t).toMatchObject({ ready: true, keywords: 'QUIZ' });
    expect(t.preview).toContain(`/p/${p.slug}`);
    await withWorkspace(w.ws, (db) => updateTemplate(db, w.ws, w.userId, t.id, { enabled: true }));
    expect((await withWorkspace(w.ws, (db) => one(db, `select enabled from auto_templates where kind = 'quiz'`))).enabled).toBe(true);
  });

  it('ends on the result most answers point at, with its own photo, and records it on the lead', async () => {
    const w = await makeWorkspace();
    await makeListing(w, { verify: true });
    const quiz = await createPage(w.ws, w.userId, { kind: 'quiz', topic: 'What kind of buyer are you?' });
    const pic = await addPageImage(w.ws, quiz.id, await photo(7)), coverPic = await addPageImage(w.ws, quiz.id, await photo(8));
    const content = {
      headline: 'What kind of buyer are you?', cover: 'custom', coverAssetId: coverPic.assetId,
      questions: [
        { id: 'stage', label: 'Have you bought before?', title: 'Stage', options: [{ label: 'Never', outcome: 'first' }, { label: 'Yes', outcome: 'moveup' }] },
        { id: 'why', label: 'Why now?', title: 'Why', options: [{ label: 'Tired of renting', outcome: 'first' }, { label: 'Need more room', outcome: 'moveup' }, { label: 'Just looking' }] },
      ],
      outcomes: [
        { id: 'first', name: 'First-time buyer', headline: 'You are ready for your first home', body: 'Here is how the first purchase works.', imageAssetId: pic.assetId, showListings: false },
        { id: 'moveup', name: 'Move-up buyer', headline: 'Time for more room', showListings: true },
      ],
    };
    await expect(publish(w, quiz.id, { ...content, questions: [{ ...content.questions[0], options: [{ label: 'Never', outcome: 'gone' }, { label: 'Yes' }] }] })).rejects.toThrow();
    const page = await publish(w, quiz.id, content);
    const html = renderPublicPage((await loadPublicPage(page.slug, false))!, 'https://x.test');
    expect(html).toContain(`/p/${page.slug}/photo/${coverPic.assetId}`);
    expect(html).toContain('You are ready for your first home');
    // Uploaded photos are public only through a published page that uses them.
    expect(await publicPhotoKey(page.slug, pic.assetId)).toBeTruthy();
    const other = await makeWorkspace();
    const theirs = await publish(other, (await createPage(other.ws, other.userId, { kind: 'quiz' })).id);
    expect(await publicPhotoKey(theirs.slug, pic.assetId)).toBeNull();

    const first = await submitPublicLead(page.slug, { name: 'Sam', instagram: 'sam.buys', consent: true, answers: { stage: 'Never', why: 'Tired of renting' } });
    expect(first.matches).toEqual([]); // this result does not show listings
    const up = await submitPublicLead(page.slug, { name: 'Ana', instagram: 'ana.moves', consent: true, answers: { stage: 'Yes', why: 'Need more room' } });
    expect(up.matches!.length).toBe(1);
    // A tie goes to the result listed first; no pointed answers means the standard result.
    await submitPublicLead(page.slug, { name: 'Tie', instagram: 'tie.tie', consent: true, answers: { stage: 'Yes', why: 'Tired of renting' } });
    const leads = (await withWorkspace(w.ws, (db) => listLeads(db))).leads;
    const got = Object.fromEntries(leads.map((l: any) => [l.name, l.answers.Result]));
    expect(got).toEqual({ Sam: 'First-time buyer', Ana: 'Move-up buyer', Tie: 'First-time buyer' });
    await withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, quiz.id, { published: false }));
    expect(await publicPhotoKey(page.slug, pic.assetId)).toBeNull();
  });
});

import { afterAll, describe, expect, it } from 'vitest';
import { closePools, withWorkspace } from '../db.js';
import { addDocument } from '../modules/deals.js';
import { guideDesign, guideSchema, guideToken, publicGuideFile, publishGuide } from '../modules/guides.js';
import { listLeads } from '../modules/leads.js';
import { createPage, getPage, loadPublicPage, renderPublicPage, submitPublicLead, updatePage } from '../modules/pages.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
const page = (w: { ws: string }, id: string) => withWorkspace(w.ws, (db) => getPage(db, id));
const save = (w: { ws: string; userId: string }, id: string, content: unknown, extra: Record<string, unknown> = {}) => withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, id, { content, ...extra }));

describe('guide builder', () => {
  it('starts a guide with designed pages and holds the plan limit', async () => {
    const w = await makeWorkspace();
    const g = await createPage(w.ws, w.userId, { kind: 'guide' });
    const p = await page(w, g.id);
    expect(p.content.guide.pages.map((x: any) => x.layout)).toEqual(['cover', 'text', 'text', 'text', 'text', 'text']);
    expect(p.live).toBeNull();
    await expect(createPage(w.ws, w.userId, { kind: 'guide' })).rejects.toThrow(/Starter plan includes 1 guide/);
    // Every page becomes one Forme page of the right size, with its text stacked top to bottom inside the page.
    const d = guideDesign(p.content.guide, { guideTitle: p.title, agent: 'Ava Homes', photoUrl: (a) => `/img/${a}` });
    expect(d).toMatchObject({ width: 1080, height: 1350, ros: { auto: true } });
    expect(d.pages).toHaveLength(6);
    for (const pg of d.pages) {
      const stack = pg.elements.filter((e: any) => Number.isInteger(e.ros?.stack)).sort((a: any, b: any) => a.ros.stack - b.ros.stack);
      for (let i = 1; i < stack.length; i++) expect(stack[i].y).toBeGreaterThanOrEqual(stack[i - 1].y + stack[i - 1].h);
      for (const e of pg.elements) { expect(e.x).toBeGreaterThanOrEqual(0); expect(e.x + e.w).toBeLessThanOrEqual(1080.5); }
    }
    expect(d.pages[3].elements.find((e: any) => e.ros.role === 'folio').text).toBe('04');
  });

  it('publishes a snapshot: later edits stay a draft, and nobody can write the snapshot by hand', async () => {
    const w = await makeWorkspace();
    const g = await createPage(w.ws, w.userId, { kind: 'guide' });
    let p = await page(w, g.id);
    await expect(withWorkspace(w.ws, (db) => updatePage(db, w.ws, w.userId, g.id, { published: true }))).rejects.toThrow(/Use Publish guide/);
    const forged = { ...p.content, guide: { ...p.content.guide, live: { at: 'x', hash: 'x', gate: 'open', freePages: 9, pages: [{ title: 'Forged', body: '', key: 'guides/other/secret.jpg', docId: null, docLabel: '', docName: null }] } } };
    await save(w, g.id, forged);
    expect((await page(w, g.id)).live).toBeNull();
    const r = await publishGuide(w.ws, w.userId, g.id);
    expect(r).toEqual({ pages: 6, designed: false }); // no renderer in tests: the page is laid out in HTML instead
    p = await page(w, g.id);
    expect(p).toMatchObject({ published: true, live: { pages: 6, stale: false } });
    const pages = p.content.guide.pages.map((x: any, i: number) => (i === 1 ? { ...x, title: 'Edited after publishing' } : x));
    await save(w, g.id, { ...p.content, guide: { ...p.content.guide, pages } });
    expect((await page(w, g.id)).live).toMatchObject({ stale: true });
    const html = renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test');
    expect(html).not.toContain('Edited after publishing');
    await publishGuide(w.ws, w.userId, g.id);
    expect(renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test')).toContain('Edited after publishing');
  });

  it('keeps pages and files past the free ones behind the form, and gives them to whoever fills it in', async () => {
    const w = await makeWorkspace();
    const g = await createPage(w.ws, w.userId, { kind: 'guide' });
    let p = await page(w, g.id);
    const doc = await addDocument(w.ws, w.userId, { type: 'guide', id: g.id }, { name: 'Purchase-contract.pdf', mime: 'application/pdf', body: Buffer.from('%PDF-1.4 x') });
    const pages = p.content.guide.pages.map((x: any, i: number) => (i === 3 ? { ...x, title: '</script><b>Making an offer', docId: doc.id, docLabel: 'Purchase contract' } : x));
    await save(w, g.id, { ...p.content, guide: { ...p.content.guide, pages, gate: 'gated', freePages: 2 } });
    await publishGuide(w.ws, w.userId, g.id);
    p = await page(w, g.id);
    const guide = guideSchema.parse(p.content.guide);
    const file = (token?: string) => withWorkspace(w.ws, (db) => publicGuideFile(db, g.id, guide, { docId: doc.id }, token));
    expect(await file()).toBeNull();
    expect(await file('made-up')).toBeNull();
    const html = renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test');
    expect(html).toContain('Read the other 4 pages');
    expect(html).not.toContain('</script><b>Making');
    expect(html.split('<section class="sheet"').length - 1).toBe(2);
    await expect(submitPublicLead(p.slug, { name: 'Sam', consent: true })).rejects.toThrow(/Instagram handle, an email/);
    const r: any = await submitPublicLead(p.slug, { name: 'Sam', instagram: '@sam.reads', consent: true });
    expect(r.token).toBe(guideToken(g.id));
    expect(await file(r.token)).toMatchObject({ name: 'Purchase-contract.pdf', mime: 'application/pdf' });
    expect((await withWorkspace(w.ws, (db) => listLeads(db))).leads[0]).toMatchObject({ source: 'guide', handle: 'sam.reads' });
    // A token for one guide opens no other guide, and another workspace's guide cannot reach this file.
    const other = await makeWorkspace();
    const og = await createPage(other.ws, other.userId, { kind: 'guide' });
    expect(await file(guideToken(og.id))).toBeNull();
    expect(await withWorkspace(other.ws, (db) => publicGuideFile(db, og.id, guide, { docId: doc.id }, guideToken(og.id)))).toBeNull();
    // An open guide shows everything with no form.
    await save(w, g.id, { ...p.content, guide: { ...p.content.guide, gate: 'open' } });
    await publishGuide(w.ws, w.userId, g.id);
    const open = renderPublicPage((await loadPublicPage(p.slug, false))!, 'https://example.test');
    expect(open).not.toContain('id="lead"');
    expect(open.split('<section class="sheet"').length - 1).toBe(6);
  });
});

describe('guide body formatting', () => {
  it('turns light marks into styled text for the drawn page and safe HTML for the readable one', async () => {
    const { richToRuns, richToHtml } = await import('../modules/guides.js');
    const src = 'Start **here** and *read* on.\n• First __point__\n• Second\n\n1. One\n2. Two <script>';
    const r = richToRuns(src);
    expect(r.text).toBe('Start here and read on.\n• First point\n• Second\n\n1. One\n2. Two <script>');
    expect(r.runs.map((x) => [r.text.slice(x.start, x.end), x.style])).toEqual([['here', { weight: 700 }], ['read', { italic: true }], ['point', { underline: true }]]);
    expect(richToHtml(src)).toBe('<p>Start <strong>here</strong> and <em>read</em> on.</p><ul><li>First <u>point</u></li><li>Second</li></ul><ol><li>One</li><li>Two &lt;script&gt;</li></ol>');
    expect(richToRuns('plain text').runs).toEqual([]);
    expect(richToHtml('an unclosed **mark')).toBe('<p>an unclosed mark</p>');
  });
});

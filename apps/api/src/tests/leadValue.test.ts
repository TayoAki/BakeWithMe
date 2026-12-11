import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { balksAtPrice, syncWorkspaceInbox, tagsByRules, wantsText } from '../modules/inbox.js';
import { autoLeads, averagePrice, kindNamed } from '../modules/leadValue.js';
import { listLeads } from '../modules/leads.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
describe('leads from engagement, with what they could be worth', () => {
  it('hears the kind of piece a person names', () => {
    expect(kindNamed("I need this shirt brother. I'll be in town tomorrow")).toBe('shirt');
    expect(kindNamed('How much for the tux?')).toBe('tuxedo');
    expect(kindNamed('Do you have that pocket square in red')).toBe('pocket square');
    expect(kindNamed('Love it 🔥')).toBeNull();
    // What a post shows is described piece first, details after: the first piece named is the one it is about.
    expect(kindNamed('sweatsuit, purple, long sleeves, pants, button-up top')).toBe('sweatsuit');
    expect(kindNamed('suit, brown, double-breasted, textured fabric, lapel, pocket square')).toBe('suit');
    expect(kindNamed('suit jacket, yellow, blue, black')).toBe('suit');
    expect(kindNamed('How much for the pants bro?')).toBe('pants');
    // "Black tie" is a dress code, not a necktie.
    expect(kindNamed('Black tie season. A tuxedo cut for the night.')).toBe('tuxedo');
    expect(kindNamed('Do you have this tie in red?')).toBe('tie');
    expect(kindNamed('a three-piece suit in charcoal')).toBe('three-piece suit');
    // Balking at the price is an objection, not interest. Asking the price is interest.
    for (const no of ['Price tag RIDICULOUS', '$795 sheeesh!', 'Way too expensive for a suit', 'Overpriced']) { expect(balksAtPrice(no)).toBe(true); expect(tagsByRules(no, 'general').tags).not.toContain('buying_interest'); expect(tagsByRules(no, 'general').tags).toContain('complaint'); }
    for (const yes of ['How much is this size large', 'Please how much is the sweatsuit ?', 'What is the price?', 'I need this shirt brother']) expect(balksAtPrice(yes)).toBe(false);
    expect(tagsByRules('How much is this size large', 'general').tags).toContain('buying_interest');
    // Interest needs words that show it. A flame, a compliment or a question about something else is not a lead.
    for (const no of ['🔥', 'Got plans for Minnesota?', 'Do you only design for men only?', 'Sharp 🔥', 'Very nice but do you have other male models']) expect(wantsText(no)).toBe(false);
    for (const yes of ['I definitely need this one.', 'How do I get couples', 'My son is a tall guy I would love if you custom his suit', 'I want this ASAP size small🔥', 'How much that look to ship to UK']) expect(wantsText(yes)).toBe(true);
  });

  it('makes a lead from an interested comment and values it at the average price of what was named', async () => {
    const w = await makeWorkspace();
    const add = async (title: string, price: number) => { const l = (await ownerPool.query(`insert into listings(workspace_id, title, status, source_key) values ($1,$2,'draft',$3) returning id`, [w.ws, title, `t:${title}`])).rows[0].id; const r = (await ownerPool.query(`insert into listing_revisions(workspace_id, listing_id, version, facts, provenance) values ($1,$2,1,$3,'{}') returning id`, [w.ws, l, JSON.stringify({ name: title, price })])).rows[0].id; await ownerPool.query('update listings set current_revision_id = $2 where id = $1', [l, r]); };
    await add('Nyoni Havana Shirt', 100); await add('Oliver Tuxedo White Shirt', 200); await add('Nyoni Gold Noir Tuxedo', 895); await add('Alteration for shirt', 20);
    expect(await withWorkspace(w.ws, (db) => averagePrice(db, 'shirt'))).toEqual({ average: 150, n: 2 });
    expect(await withWorkspace(w.ws, (db) => averagePrice(db, 'tuxedo'))).toEqual({ average: 895, n: 1 });
    const say = (id: string, from: string, body: string) => ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body) values ($1,$2,$3,$4,$5,$6)', [`${id}_${w.accountId}`, w.accountId, 'comment', 'x', from, body]);
    await say('a', 'jdarby', 'I need this shirt brother, where can I order it?'); await say('b', 'fan', 'Sharp 🔥'); await say('c', 'jdarby', 'I want to buy this shirt today');
    await syncWorkspaceInbox(w.ws);
    const r = await autoLeads(w.ws);
    // One person asking twice is one lead; praise is not a lead.
    expect(r.created).toBe(1);
    const l = await withWorkspace(w.ws, (db) => listLeads(db));
    expect(l.leads).toHaveLength(1);
    expect(l.leads[0]).toMatchObject({ handle: 'jdarby', source: 'comment', value: 150, valueBasis: 'Average of your 2 shirt prices', auto: true, status: 'new' });
    expect(l.counts).toMatchObject({ openValue: 150, valued: 1 });
    expect((await autoLeads(w.ws)).created).toBe(0);
    // Someone who wants what a post shows, without naming it, is valued by the kind of piece the post shows.
    await ownerPool.query('insert into sandbox_inbox(id, account_id, kind, from_id, from_handle, body, context) values ($1,$2,$3,$4,$5,$6,$7)', [`k_${w.accountId}`, w.accountId, 'comment', 'x', 'iamrakim', 'I definitely need this one.', 'Black tie season. A tuxedo cut for the night.']);
    await syncWorkspaceInbox(w.ws);
    await ownerPool.query(`update inbox_items set external_ref = 'POSTTUX' where workspace_id = $1 and from_handle = 'iamrakim'`, [w.ws]);
    expect((await autoLeads(w.ws)).created).toBe(1);
    expect((await withWorkspace(w.ws, (db) => listLeads(db))).leads.find((x) => x.handle === 'iamrakim')).toMatchObject({ value: 895, valueBasis: 'The post shows a tuxedo: average of your 1 tuxedo price' });
    // A lead made earlier from a price objection is withdrawn, and the comment becomes a complaint.
    const item = (await ownerPool.query(`insert into inbox_items(workspace_id, connection_id, kind, external_id, from_handle, body, tags, received_at) values ($1,$2,'comment','old1','critic','$795 sheeesh!','{buying_interest,price}', now()) returning id`, [w.ws, w.connectionId])).rows[0].id;
    await ownerPool.query(`insert into leads(workspace_id, source, inbox_item_id, handle, name, message, auto) values ($1,'comment',$2,'critic','@critic','$795 sheeesh!',true)`, [w.ws, item]);
    await autoLeads(w.ws);
    expect((await withWorkspace(w.ws, (db) => listLeads(db))).leads.map((x) => x.handle).sort()).toEqual(['iamrakim', 'jdarby']);
    expect((await ownerPool.query('select tags, sentiment from inbox_items where id = $1', [item])).rows[0]).toMatchObject({ tags: ['price', 'complaint'], sentiment: 'negative' });
  });
});

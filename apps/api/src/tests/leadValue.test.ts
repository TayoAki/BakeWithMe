import { afterAll, describe, expect, it } from 'vitest';
import { closePools, ownerPool, withWorkspace } from '../db.js';
import { syncWorkspaceInbox } from '../modules/inbox.js';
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
  });
});

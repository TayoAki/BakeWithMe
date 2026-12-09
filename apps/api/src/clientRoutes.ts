// Routes for client work: contacts and nurture, post-close, showings, transactions, seller packs and the team.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from './db.js';
import { many } from './db.js';
import { HttpError } from './lib/http.js';
import { storage } from './lib/storage.js';
import { addNote, addTask, deleteNote, deleteTask as deleteCrmTask, duplicates, listNotes, listTasks, mergeContacts, setTask, timeline } from './modules/crmPlus.js';
import { addPastClient, contactActivity, createContact, deleteContact, draftTouch, listContacts, listPostClose, resolveTouch, saveTouch, sendTouch, updateContact } from './modules/crm.js';
import { addComp, addDocument, clientOverview, createPack, createShowing, createTransaction, deleteDocument, deleteTask, getPack, getTransaction, listPacks, listShowings, listTransactions, publicItinerary, readDocument, removeComp, renderPack, saveTask, updatePack, updateShowing, updateTransaction, writePlan } from './modules/deals.js';
import { MAIL_PROVIDERS, disconnectMailbox, finishMailboxLink, getMailbox, startMailboxLink } from './providers/mailbox.js';
import { composioEnabled } from './providers/composio.js';
import { emailEnabled } from './lib/email.js';
import { sign, verifySig } from './lib/crypto.js';
import { config } from './config.js';
import { appPool, one, withWorkspace } from './db.js';
import { TITLES, acceptInvite, cancelInvite, inviteMember, listTeam, requirePerm, updateMember } from './modules/team.js';

interface Helpers {
  W: { preHandler: (req: FastifyRequest) => Promise<void> };
  A: { preHandler: (req: FastifyRequest) => Promise<void> };
  tx: <T>(req: FastifyRequest, fn: (db: Db) => Promise<T>) => Promise<T>;
  id: (req: FastifyRequest, k?: string) => string;
}

const STAGE_NAMES: Record<string, string> = { buyer_lead: 'Buyer lead', seller_lead: 'Seller lead', past_client: 'Past client', other: 'Contact', follower: 'Follower', shopper: 'Shopper', customer: 'Customer', vip: 'VIP' };
const stageName = (k: string) => STAGE_NAMES[k] ?? k;

export function registerClientRoutes(app: FastifyInstance, { W, A, tx, id }: Helpers) {
  const contacts = (req: FastifyRequest) => tx(req, (db) => requirePerm(db, req.userId, 'manage_contacts'));
  /** Reads one uploaded file and any text fields sent with it. */
  const upload = async (req: FastifyRequest) => {
    let file: { name: string; mime: string; body: Buffer } | null = null;
    const fields: Record<string, string> = {};
    for await (const part of req.parts()) {
      if (part.type === 'file') file = { name: part.filename, mime: part.mimetype, body: await part.toBuffer() };
      else fields[part.fieldname] = String(part.value);
    }
    if (!file) throw new HttpError(400, 'Choose a file to upload.');
    return { file, fields };
  };

  app.get('/api/clients/overview', W, (req) => tx(req, (db) => clientOverview(db, req.userId)));

  // ---------- contacts and nurture ----------
  app.get('/api/contacts', W, (req) => tx(req, (db) => listContacts(db, req.ws, req.userId)));
  app.post('/api/contacts', W, async (req) => { await contacts(req); return tx(req, (db) => createContact(db, req.ws, req.userId, req.body)); });
  app.patch('/api/contacts/:id', W, async (req) => { await contacts(req); await tx(req, (db) => updateContact(db, req.ws, req.userId, id(req), req.body)); return { ok: true }; });
  app.delete('/api/contacts/:id', W, async (req) => { await contacts(req); await tx(req, (db) => deleteContact(db, req.ws, req.userId, id(req))); return { ok: true }; });
  app.get('/api/contacts/:id/activity', W, (req) => tx(req, (db) => contactActivity(db, id(req))));
  // The record: one timeline, notes, things to do, and folding duplicates together.
  app.get('/api/contacts/:id/timeline', W, (req) => tx(req, async (db) => ({ items: await timeline(db, id(req), stageName), notes: await listNotes(db, id(req)), tasks: await listTasks(db, id(req)) })));
  app.post('/api/contacts/:id/notes', W, async (req) => { await contacts(req); return tx(req, (db) => addNote(db, req.ws, req.userId, id(req), req.body)); });
  app.delete('/api/contact-notes/:id', W, async (req) => { await contacts(req); await tx(req, (db) => deleteNote(db, req.ws, id(req))); return { ok: true }; });
  app.get('/api/contact-tasks', W, (req) => tx(req, (db) => listTasks(db, null)));
  app.post('/api/contacts/:id/tasks', W, async (req) => { await contacts(req); return tx(req, (db) => addTask(db, req.ws, req.userId, id(req), req.body)); });
  app.patch('/api/contact-tasks/:id', W, async (req) => { await contacts(req); await tx(req, (db) => setTask(db, req.ws, req.userId, id(req), req.body)); return { ok: true }; });
  app.delete('/api/contact-tasks/:id', W, async (req) => { await contacts(req); await tx(req, (db) => deleteCrmTask(db, req.ws, id(req))); return { ok: true }; });
  app.get('/api/contact-duplicates', W, (req) => tx(req, (db) => duplicates(db)));
  app.post('/api/contacts/:id/merge', W, async (req) => { await contacts(req); return tx(req, (db) => mergeContacts(db, req.ws, req.userId, id(req), z.object({ otherId: z.string().uuid() }).parse(req.body).otherId)); });
  app.post('/api/touches/:id/draft', W, async (req) => { await contacts(req); return draftTouch(req.ws, req.userId, id(req), (req.body as any)?.again === true); });
  app.patch('/api/touches/:id', W, async (req) => {
    await contacts(req);
    const b = z.object({ subject: z.string().max(200).optional(), body: z.string().max(4000).optional(), dueAt: z.string().datetime().optional(), label: z.string().max(80).optional(), channel: z.enum(['dm', 'email']).optional() }).parse(req.body);
    await tx(req, (db) => saveTouch(db, req.ws, id(req), b));
    return { ok: true };
  });
  app.post('/api/touches/:id/send', W, async (req) => { await contacts(req); return sendTouch(req.ws, req.userId, id(req)); });
  app.post('/api/touches/:id/:action', W, async (req) => {
    await contacts(req);
    const action = z.enum(['log', 'snooze', 'skip', 'done']).parse((req.params as any).action);
    await tx(req, (db) => resolveTouch(db, req.ws, req.userId, id(req), action, z.string().max(500).optional().parse((req.body as any)?.note)));
    return { ok: true };
  });

  // ---------- post-close ----------
  app.get('/api/post-close', W, (req) => tx(req, (db) => listPostClose(db, req.userId)));
  app.post('/api/post-close', W, async (req) => { await contacts(req); return tx(req, (db) => addPastClient(db, req.ws, req.userId, req.body)); });

  // ---------- buyer showings ----------
  app.get('/api/showings', W, (req) => { const q = req.query as Record<string, string>; return tx(req, (db) => listShowings(db, req.ws, req.userId, q.buyer, q.date)); });
  app.post('/api/showings', W, async (req) => { await contacts(req); return tx(req, (db) => createShowing(db, req.ws, req.userId, req.body)); });
  app.patch('/api/showings/:id', W, async (req) => { await contacts(req); await tx(req, (db) => updateShowing(db, req.ws, req.userId, id(req), req.body)); return { ok: true }; });
  app.get('/tour/:token', async (req, reply) => {
    const html = await publicItinerary(String((req.params as any).token)).catch(() => null);
    if (!html) return reply.code(404).type('text/html').send('<!doctype html><meta charset="utf-8"><title>Not found</title><body style="font:16px system-ui;text-align:center;padding:80px 20px">This itinerary is not available.</body>');
    return reply.type('text/html').header('cache-control', 'no-store').header('x-robots-tag', 'noindex').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'").send(html);
  });

  // ---------- transactions ----------
  app.get('/api/transactions', W, (req) => tx(req, (db) => listTransactions(db, req.userId)));
  app.post('/api/transactions', W, (req) => tx(req, (db) => createTransaction(db, req.ws, req.userId, req.body)));
  app.get('/api/transactions/:id', W, (req) => tx(req, (db) => getTransaction(db, req.userId, id(req))));
  app.patch('/api/transactions/:id', W, (req) => tx(req, (db) => updateTransaction(db, req.ws, req.userId, id(req), req.body)));
  app.post('/api/transactions/:id/tasks', W, (req) => tx(req, (db) => saveTask(db, req.ws, req.userId, id(req), null, req.body)));
  app.patch('/api/transactions/:id/tasks/:taskId', W, (req) => tx(req, (db) => saveTask(db, req.ws, req.userId, id(req), id(req, 'taskId'), req.body)));
  app.delete('/api/transactions/:id/tasks/:taskId', W, async (req) => { await tx(req, (db) => deleteTask(db, req.ws, req.userId, id(req), id(req, 'taskId'))); return { ok: true }; });
  app.post('/api/transactions/:id/documents', W, async (req) => {
    const { file, fields } = await upload(req);
    return addDocument(req.ws, req.userId, { type: 'transaction', id: id(req) }, file, fields.taskId && /^[0-9a-f-]{36}$/.test(fields.taskId) ? fields.taskId : null);
  });
  app.get('/api/documents/:id', W, async (req, reply) => {
    const d = await tx(req, (db) => readDocument(db, req.userId, id(req)));
    return reply.header('content-type', d.mime).header('content-disposition', `attachment; filename="${d.name.replace(/[^\x20-\x7e]/g, '_')}"`).header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store').send(await storage.get(d.key));
  });
  app.delete('/api/documents/:id', W, async (req) => { await tx(req, (db) => deleteDocument(db, req.ws, req.userId, id(req))); return { ok: true }; });

  // ---------- seller packs ----------
  app.get('/api/packs', W, (req) => tx(req, (db) => listPacks(db)));
  app.post('/api/packs', W, async (req) => { await contacts(req); return tx(req, (db) => createPack(db, req.ws, req.userId, req.body)); });
  app.get('/api/packs/:id', W, (req) => tx(req, (db) => getPack(db, id(req))));
  app.patch('/api/packs/:id', W, async (req) => { await contacts(req); await tx(req, (db) => updatePack(db, req.ws, id(req), req.body)); return tx(req, (db) => getPack(db, id(req))); });
  app.post('/api/packs/:id/comps', W, async (req) => { await contacts(req); return addComp(req.ws, req.userId, id(req), req.body); });
  app.delete('/api/packs/:id/comps/:compId', W, async (req) => { await contacts(req); await tx(req, (db) => removeComp(db, req.ws, id(req), z.string().uuid().parse((req.params as any).compId))); return { ok: true }; });
  app.post('/api/packs/:id/plan', W, async (req) => { await contacts(req); return writePlan(req.ws, id(req)); });
  app.post('/api/packs/:id/documents', W, async (req) => { await contacts(req); const { file } = await upload(req); return addDocument(req.ws, req.userId, { type: 'pack', id: id(req) }, file); });
  app.get('/api/packs/:id/preview', W, async (req, reply) => {
    const p = await tx(req, (db) => getPack(db, id(req)));
    const photo = await tx(req, async (db) => (await many(db, `select id from assets where listing_id = $1 and kind = 'photo' order by position limit 1`, [p.listingId]))[0]?.id as string | undefined);
    return reply.type('text/html').header('cache-control', 'no-store').header('content-security-policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'")
      .send(renderPack(p, photo ? `/api/assets/${photo}/image?ws=${req.ws}` : null));
  });

  // ---------- the member's own mailbox ----------
  app.get('/api/mailbox', W, (req) => tx(req, async (db) => ({ available: composioEnabled(), fallback: emailEnabled(), mailbox: (await getMailbox(db, req.userId)) ?? null })));
  app.get('/api/mailbox/start', W, async (req) => {
    if (!composioEnabled()) throw new HttpError(503, 'Email connections are not set up on this server yet.');
    const provider = z.enum(MAIL_PROVIDERS).parse((req.query as any).provider);
    const state = `${req.ws}.${req.userId}.${provider}.${Date.now() + 900_000}`;
    let link;
    try { link = await startMailboxLink(req.ws, req.userId, provider, `${config.publicBaseUrl}/api/mailbox/callback?state=${state}.${sign(`mailbox:${state}`)}`); }
    catch (e) { app.log.error(e); throw new HttpError(502, 'Could not start the email connection. Try again in a moment.'); }
    await tx(req, (db) => db.query(`insert into idempotency_keys(workspace_id, key, response) values ($1,$2,$3) on conflict (workspace_id, key) do update set response = excluded.response, created_at = now()`,
      [req.ws, `mailbox-link:${req.userId}`, JSON.stringify({ ca: link.connectedAccountId })]));
    return { url: link.redirectUrl };
  });
  app.get('/api/mailbox/callback', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const parts = (q.state ?? '').split('.');
    const sig = parts.pop() ?? '', state = parts.join('.');
    const [ws, userId, provider, exp] = parts;
    const back = (m?: string) => reply.redirect(`${config.webOrigin}/settings?${m ? `email_error=${encodeURIComponent(m)}` : 'email_connected=1'}#email`);
    if (!verifySig(`mailbox:${state}`, sig) || Number(exp) < Date.now()) return back('The connection request expired. Try again.');
    if (!(await one(appPool, 'select is_member($1,$2) as role', [userId, ws]))?.role) return back('Workspace not found.');
    if (q.status && q.status !== 'success') return back('Access to the mailbox was not granted.');
    try {
      await withWorkspace(ws, async (db) => {
        // The account must be the one this member's own attempt created, not whatever the callback names.
        const attempt = await one(db, 'select response from idempotency_keys where key = $1', [`mailbox-link:${userId}`]);
        if (!attempt || (q.connected_account_id && attempt.response.ca !== q.connected_account_id)) throw new HttpError(400, 'That connection does not match the request you started. Try again.');
        const u = await one(appPool, 'select email from users where id = $1', [userId]);
        await finishMailboxLink(db, ws, userId, z.enum(MAIL_PROVIDERS).parse(provider), attempt.response.ca, u.email);
        await db.query('delete from idempotency_keys where key = $1', [`mailbox-link:${userId}`]);
      });
    } catch (e: any) { return back(e instanceof HttpError ? e.message : 'Could not connect the mailbox.'); }
    return back();
  });
  app.delete('/api/mailbox', W, async (req) => { await tx(req, (db) => disconnectMailbox(db, req.userId)); return { ok: true }; });

  // ---------- team ----------
  app.get('/api/team', W, (req) => tx(req, (db) => listTeam(db, req.userId)));
  app.post('/api/team/invites', W, (req) => {
    const b = z.object({ email: z.string().email().max(200), title: z.enum(TITLES).exclude(['broker_admin']), access: z.enum(['all', 'assigned']).default('all') }).parse(req.body);
    return tx(req, (db) => inviteMember(db, req.ws, req.userId, b));
  });
  app.delete('/api/team/invites/:id', W, async (req) => { await tx(req, (db) => cancelInvite(db, req.ws, req.userId, id(req))); return { ok: true }; });
  app.patch('/api/team/members/:id', W, async (req) => {
    const b = z.object({ title: z.enum(TITLES).exclude(['broker_admin']).optional(), access: z.enum(['all', 'assigned']).optional(), permissions: z.record(z.boolean()).optional(), status: z.enum(['active', 'suspended']).optional() }).parse(req.body);
    await tx(req, (db) => updateMember(db, req.ws, req.userId, id(req), b));
    return tx(req, (db) => listTeam(db, req.userId));
  });
  // Accepting an invitation needs a signed-in account but no workspace yet.
  app.post('/api/invites/accept', A, (req) => acceptInvite(req.userId, z.object({ token: z.string().min(10).max(200) }).parse(req.body).token));
}

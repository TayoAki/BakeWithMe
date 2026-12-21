// Routes for the new app shell: one person's conversation as a thread, people, deals, comments and follow-ups.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from './db.js';
import { getPost, handleOf, bootstrap, commentAsLead, createDeal, createTask, getContact, getThread, listComments, listContacts, listDeals, listTasks, listThreads, markRead, replyToComment, sendMessage, setStage, setThreadStatus, suggestReplies, today, toggleTask, updateContact, updateDeal } from './modules/shell.js';

interface Helpers { W: { preHandler: (req: FastifyRequest) => Promise<void> }; tx: <T>(req: FastifyRequest, fn: (db: Db) => Promise<T>) => Promise<T> }
const p = (req: FastifyRequest, k = 'id') => z.string().min(1).max(140).parse((req.params as Record<string, string>)[k]);

export function registerShellRoutes(app: FastifyInstance, { W, tx }: Helpers) {
  app.get('/api/shell/bootstrap', W, (req) => tx(req, (db) => bootstrap(db, req.ws, req.userId)));
  app.get('/api/shell/today', W, (req) => tx(req, (db) => today(db, req.ws)));
  app.get('/api/shell/threads', W, (req) => tx(req, (db) => listThreads(db, req.ws)));
  app.get('/api/shell/threads/:id', W, (req) => tx(req, (db) => getThread(db, req.ws, p(req))));
  app.post('/api/shell/threads/:id/messages', W, (req) => sendMessage(req.ws, req.userId, p(req), req.body));
  app.post('/api/shell/threads/:id/read', W, (req) => tx(req, (db) => markRead(db, req.ws, p(req))));
  app.post('/api/shell/threads/:id/status', W, (req) => tx(req, (db) => setThreadStatus(db, req.ws, p(req), z.object({ status: z.enum(['open', 'done']) }).parse(req.body).status)));
  app.post('/api/shell/threads/:id/suggest', W, async (req) => ({ replies: await suggestReplies(req.ws, p(req)) }));
  app.get('/api/shell/contacts', W, (req) => tx(req, (db) => listContacts(db, req.ws)));
  app.get('/api/shell/contacts/:id', W, (req) => tx(req, (db) => getContact(db, req.ws, p(req))));
  app.patch('/api/shell/contacts/:id', W, (req) => tx(req, (db) => updateContact(db, req.ws, p(req), req.body)));
  app.post('/api/shell/contacts/:id/stage', W, (req) => tx(req, (db) => setStage(db, req.ws, p(req), (req.body as { stage_id?: unknown })?.stage_id)));
  app.get('/api/shell/deals', W, (req) => tx(req, (db) => listDeals(db, req.ws)));
  app.post('/api/shell/deals', W, (req) => tx(req, (db) => createDeal(db, req.ws, req.body)));
  app.patch('/api/shell/deals/:id', W, (req) => tx(req, (db) => updateDeal(db, req.ws, p(req), req.body)));
  app.get('/api/shell/comments', W, (req) => tx(req, (db) => listComments(db, req.ws, z.string().max(140).optional().parse((req.query as Record<string, string>).post))));
  app.post('/api/shell/comments/:id/reply', W, (req) => replyToComment(req.ws, req.userId, p(req), req.body));
  app.post('/api/shell/comments/:id/lead', W, (req) => tx(req, (db) => commentAsLead(db, req.ws, p(req))));
  app.get('/api/shell/posts/:id', W, (req) => getPost(req.ws, p(req), (req.query as Record<string, string>).fresh === '1'));
  // Reads whole conversations from Instagram again: every message in both directions, with its media.
  app.post('/api/shell/sync', W, async (req) => { const { syncConversations } = await import('./modules/conversations.js'); const b = z.object({ thread: z.string().max(140).optional() }).parse(req.body ?? {}); return syncConversations(req.ws, b.thread ? { handle: handleOf(b.thread), max: 1 } : { max: 30 }); });
  app.get('/api/shell/tasks', W, (req) => tx(req, (db) => listTasks(db, req.ws)));
  app.post('/api/shell/tasks', W, (req) => tx(req, (db) => createTask(db, req.ws, req.userId, req.body)));
  app.post('/api/shell/tasks/:id/toggle', W, (req) => tx(req, (db) => toggleTask(db, req.ws, req.userId, p(req))));
}

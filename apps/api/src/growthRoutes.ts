import { isFashion } from './vertical/index.js';
// Routes for the inbox, leads, buyer pages, the daily plan, recurring content, listing monitoring and reports.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from './config.js';
import { audit, many, one, withWorkspace, type Db } from './db.js';
import { HttpError } from './lib/http.js';
import { storage } from './lib/storage.js';
import { commentsSince, importAccountPosts, postPreview } from './providers/outstand.js';
import { adapterFor, toProviderConnection } from './providers/index.js';
import { analyzeVoice, captionSamples, getProfile, saveProfile } from './modules/brandProfile.js';
import { getCapture, saveCapture } from './modules/capture.js';
import { act as engageAct, engageList, refresh as refreshEngage, savePlan as saveEngagePlan, suggestTopics } from './modules/engage.js';
import { CLOSES, FORMATS, HOOKS, SPEAKERS, VIDEO_FORMATS, carouselConcepts, carouselLint, carouselScript, carouselToReview, videoCheck, videoPlan } from './modules/create.js';
import { communityInsights } from './modules/insights.js';
import { postDetail, postValue, setSaleRate, syncWorkspaceOrders } from './modules/revenue.js';
import { answerSuggestion, matchNewPosts, matchPost, suggestions as postSuggestions } from './modules/postMatch.js';
import { ingestHistory, ingestInbound, hideComment, linkPost, contactFromItem, dismissItem, draftReply, leadFromItem, listInbox, rewriteReply, saveDraft, sendReply, syncWorkspaceInbox } from './modules/inbox.js';
import { createFlow, deleteFlow, getAutomations, saveFlow, testTemplate, updateAutomations, updateTemplate } from './modules/automations.js';
import { LEAD_STATUSES, createLead, deleteLead, draftFollowUp, listLeads, updateLead } from './modules/leads.js';
import { PAGE_KINDS, createPage, deletePage, getPage, listPages, PLAN_LIMITS, loadPreviewPage, loadPublicPage, publicPhotoKey, publicQuizMatches, quizUsage, renderPublicPage, submitPublicLead, updatePage } from './modules/pages.js';
import { checkAllListings, checkListing, dailyPlan, deleteSeries, generateReport, getRecurring, listChanges, listReports, listSeries, openChange, redraftForChange, resolveChange, saveRecurring, setPlanDone } from './modules/routines.js';
import { simulateInbound } from './providers/inbox.js';
import { addGuideImage, addPageImage, guideSchema, previewDesign, publicGuideFile, publishGuide } from './modules/guides.js';
import { addDocument } from './modules/deals.js';

interface Helpers {
  W: { preHandler: (req: FastifyRequest) => Promise<void> };
  tx: <T>(req: FastifyRequest, fn: (db: Db) => Promise<T>) => Promise<T>;
  id: (req: FastifyRequest, k?: string) => string;
}

/** A small per-address limit for the public lead form. In memory: enough to blunt a script, not a defence in depth. */
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return recent.length > max;
}

export function registerGrowthRoutes(app: FastifyInstance, { W, tx, id }: Helpers) {
  const zoneOf = async (db: Db) => (await one(db, 'select timezone from workspaces limit 1')).timezone as string;

  // ---------- inbox ----------
  app.get('/api/inbox', W, (req) => tx(req, (db) => listInbox(db, z.enum(['open', 'done', 'all']).catch('open').parse((req.query as any).filter))));
  app.post('/api/inbox/sync', W, async (req) => {
    const r = await syncWorkspaceInbox(req.ws);
    return { ...r, inbox: await tx(req, (db) => listInbox(db, 'open')) };
  });
  // Earlier comments: bring the account's recent Instagram posts in, then read the comments on them into the inbox.
  app.post('/api/inbox/import-history', W, async (req) => {
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can bring in earlier posts.');
    const b = z.object({ days: z.number().int().min(1).max(730).default(30), posts: z.number().int().min(1).max(100).default(25), importPosts: z.boolean().default(true) }).parse(req.body ?? {});
    const conn = await tx(req, (db) => one(db, `select * from connections where state = 'active' and provider = 'outstand' order by created_at limit 1`));
    if (!conn) throw new HttpError(422, 'Connect Instagram first.');
    const pc = { accountId: String(conn.account_id), handle: String(conn.handle) } as any;
    const imported = b.importPosts ? await importAccountPosts(pc.accountId, b.days, b.posts) : null;
    const found = await commentsSince(pc, Date.now() - b.days * 86400_000, Math.max(50, b.posts));
    const added = await ingestHistory(req.ws, conn.id, found.items);
    await tx(req, (db) => audit(db, req.ws, { type: 'user', id: req.userId }, 'inbox.history_imported', conn.id, { days: b.days, imported: imported?.imported ?? 0, comments: added }));
    return { imported, posts: found.posts, postsRead: found.read, statuses: found.statuses, captions: found.captions, shape: found.shape, comments: found.items.length, added };
  });
  app.post('/api/inbox/:id/hide', W, (req) => hideComment(req.ws, req.userId, id(req), z.object({ hidden: z.boolean() }).parse(req.body).hidden));
  app.get('/api/community/insights', W, (req) => tx(req, (db) => communityInsights(db, req.ws, z.coerce.number().int().min(1).max(90).catch(30).parse((req.query as any)?.days))));
  // What each post is worth: interest under it, an estimate, and real orders from the connected store.
  app.get('/api/community/post-value', W, (req) => tx(req, (db) => postValue(db, req.ws, z.coerce.number().int().min(1).max(90).catch(30).parse((req.query as any)?.days))));
  app.get('/api/community/posts/:ref', W, (req) => tx(req, (db) => postDetail(db, req.ws, z.string().min(1).max(120).parse((req.params as any).ref))));
  app.put('/api/community/sale-rate', W, (req) => tx(req, (db) => setSaleRate(db, req.ws, req.userId, req.body)));
  app.post('/api/community/orders/sync', W, (req) => syncWorkspaceOrders(req.ws));
  // Tie an Instagram post that was not made here to a product, or untie it.
  app.put('/api/inbox/posts/:ref/product', W, (req) => {
    const ref = z.string().min(1).max(120).parse((req.params as any).ref);
    return linkPost(req.ws, req.userId, ref, z.object({ listingId: z.string().uuid().nullable() }).parse(req.body).listingId);
  });
  // The original post a comment was left on: its picture or video, its words and its Instagram link.
  app.get('/api/inbox/posts/:ref/preview', W, async (req) => {
    const ref = z.string().min(1).max(120).parse((req.params as any).ref);
    const row = await tx(req, (db) => one(db, `select i.context as caption, c.provider, c.account_id, (select l.title from post_links pl join listings l on l.id = pl.listing_id where pl.external_ref = $1) as product
      from inbox_items i join connections c on c.id = i.connection_id where i.external_ref = $1 and i.kind = 'comment' order by (i.context is not null) desc, i.received_at desc limit 1`, [ref]));
    if (!row?.provider) throw new HttpError(404, 'That post is not known here.');
    const live = row.provider === 'outstand' ? await postPreview(String(row.account_id), ref).catch(() => null) : null;
    return { ref, caption: live?.caption ?? row.caption ?? null, mediaUrl: live?.mediaUrl ?? null, video: live?.video ?? false, permalink: live?.permalink ?? null, publishedAt: live?.publishedAt ?? null, product: row.product ?? null };
  });
  // Interested comments and messages become leads, each with what the sale could be worth.
  app.post('/api/leads/from-engagement', W, async (req) => { const { autoLeads } = await import('./modules/leadValue.js'); return autoLeads(req.ws); });
  // Look at a post (its caption and picture) and find the product it shows; accept or dismiss what was found.
  app.post('/api/inbox/posts/:ref/match', W, (req) => matchPost(req.ws, req.userId, z.string().min(1).max(120).parse((req.params as any).ref), { force: true }));
  app.post('/api/inbox/posts/match-new', W, (req) => matchNewPosts(req.ws, 8));
  app.get('/api/inbox/post-suggestions', W, async (req) => ({ suggestions: await postSuggestions(req.ws) }));
  app.post('/api/inbox/posts/:ref/suggestion', W, (req) => answerSuggestion(req.ws, req.userId, z.string().min(1).max(120).parse((req.params as any).ref), z.object({ accept: z.boolean() }).parse(req.body).accept));
  // The account's recent posts, each with the product it is tied to, for choosing what a post is about.
  app.get('/api/inbox/posts', W, async (req) => {
    const conn = await tx(req, (db) => one(db, `select * from connections where state = 'active' order by created_at limit 1`));
    if (!conn) throw new HttpError(422, 'Connect Instagram first.');
    const media = await adapterFor(conn.provider).recentMedia(toProviderConnection(conn), 30);
    return tx(req, async (db) => {
      const tied = new Map((await many(db, 'select pl.external_ref, pl.listing_id, l.title from post_links pl join listings l on l.id = pl.listing_id')).map((r) => [r.external_ref, r]));
      const own = new Map((await many(db, `select d.provider_media_id, c.listing_id, l.title from deliveries d join post_versions p on p.id = d.post_version_id join campaigns c on c.id = p.campaign_id join listings l on l.id = c.listing_id where d.provider_media_id is not null`)).map((r) => [r.provider_media_id, r]));
      return media.map((m) => { const o = own.get(m.id), t = tied.get(m.id); return { ref: m.id, caption: (m.caption ?? '').slice(0, 200), permalink: m.permalink, image: m.imageUrl ?? null, at: m.timestamp, madeHere: Boolean(o), listingId: o?.listing_id ?? t?.listing_id ?? null, product: o?.title ?? t?.title ?? null }; });
    });
  });
  // Engage: other people's posts worth a comment from the brand. A person posts every comment themselves.
  app.get('/api/engage', W, (req) => tx(req, (db) => engageList(db, req.ws)));
  app.put('/api/engage/plan', W, (req) => tx(req, (db) => saveEngagePlan(db, req.ws, req.userId, req.body)));
  app.post('/api/engage/suggest', W, (req) => suggestTopics(req.ws));
  app.post('/api/engage/refresh', W, (req) => refreshEngage(req.ws, req.userId));
  app.post('/api/engage/:id', W, (req) => tx(req, (db) => engageAct(db, req.ws, req.userId, id(req), req.body)));
  // The create studio: carousels from a concept, and short-video scripts.
  app.get('/api/create/options', W, () => ({ formats: FORMATS, hooks: HOOKS, closes: CLOSES, videoFormats: VIDEO_FORMATS, speakers: SPEAKERS }));
  app.post('/api/create/carousel/concepts', W, (req) => carouselConcepts(req.ws, req.body));
  app.post('/api/create/carousel/script', W, (req) => carouselScript(req.ws, req.body));
  app.post('/api/create/carousel/lint', W, (req) => carouselLint(req.ws, req.body));
  app.post('/api/create/carousel/review', W, (req) => carouselToReview(req.ws, req.userId, req.body));
  app.post('/api/create/video/plan', W, (req) => videoPlan(req.ws, req.body));
  app.post('/api/create/video/check', W, (req) => videoCheck(req.ws, req.body));
  // Capturing details from Instagram: asking for an email, the coupon message, and which link a message carries.
  app.get('/api/capture', W, (req) => tx(req, (db) => getCapture(db, req.ws)));
  app.put('/api/capture', W, (req) => {
    if (req.headers['x-agent-key']) throw new HttpError(403, 'Only you can change what is asked of people and the coupon, in Settings.');
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can change this.');
    return saveCapture(req.ws, req.userId, req.body);
  });
  // Brand setup: voice, what the brand never sounds like, and the policies a reply may state.
  app.get('/api/brand-profile', W, (req) => tx(req, (db) => getProfile(db, req.ws)));
  app.put('/api/brand-profile', W, (req) => {
    if (req.role === 'viewer') throw new HttpError(403, 'Your role cannot change the brand setup.');
    return tx(req, (db) => saveProfile(db, req.ws, req.userId, req.body));
  });
  app.post('/api/brand-profile/voice', W, (req) => analyzeVoice(req.ws, req.body));
  app.get('/api/brand-profile/samples', W, (req) => tx(req, async (db) => ({ samples: await captionSamples(db) })));
  app.post('/api/inbox/simulate', W, async (req) => {
    const conn = await tx(req, (db) => one(db, `select account_id, provider from connections where state = 'active' order by created_at limit 1`));
    if (config.providerMode !== 'sandbox' || conn?.provider !== 'sandbox') throw new HttpError(404, 'Sample messages are only available with a simulated account.');
    const listing = await tx(req, (db) => one(db, `select title from listings where status = 'verified' order by updated_at desc limit 1`));
    const n = Math.max(1, Math.min(6, Number((req.body as any)?.count) || 3));
    await simulateInbound(conn.account_id, listing ? (isFashion() ? `New in: ${listing.title}` : `Just listed: ${listing.title}`) : null, n, isFashion());
    return syncWorkspaceInbox(req.ws);
  });
  app.post('/api/inbox/:id/draft', W, (req) => {
    const b = z.object({ tone: z.enum(['shorter', 'warmer']).optional(), text: z.string().max(1000).optional() }).parse(req.body ?? {});
    return b.tone ? rewriteReply(req.ws, id(req), b.tone, b.text ?? '') : draftReply(req.ws, id(req), true);
  });
  app.patch('/api/inbox/:id', W, async (req) => { await tx(req, (db) => saveDraft(db, req.ws, id(req), z.object({ draftReply: z.string().max(1000) }).parse(req.body).draftReply)); return { ok: true }; });
  app.post('/api/inbox/:id/lead', W, (req) => tx(req, (db) => leadFromItem(db, req.ws, id(req))));
  app.post('/api/inbox/:id/contact', W, (req) => tx(req, (db) => contactFromItem(db, req.ws, req.userId, id(req))));
  app.post('/api/inbox/:id/reply', W, (req) => { const b = z.object({ text: z.string().min(1).max(1000), via: z.enum(['public', 'dm']).default('public') }).parse(req.body); return sendReply(req.ws, req.userId, id(req), b.text, b.via); });
  app.post('/api/inbox/:id/dismiss', W, async (req) => { await tx(req, (db) => dismissItem(db, req.ws, id(req))); return { ok: true }; });
  app.put('/api/inbox/mode', W, async (req) => {
    const b = z.object({ mode: z.enum(['off', 'draft']) }).parse(req.body);
    await tx(req, async (db) => {
      await db.query('update workspaces set reply_mode = $2 where id = $1', [req.ws, b.mode]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'inbox.mode_changed', undefined, { mode: b.mode });
    });
    return { mode: b.mode };
  });

  // ---------- auto-send ----------
  app.get('/api/automations', W, (req) => tx(req, (db) => getAutomations(db, req.ws)));
  app.put('/api/automations', W, (req) => {
    const b = z.object({ enabled: z.boolean().optional(), matching: z.enum(['exact', 'contains']).optional(), frequency: z.enum(['once', 'always']).optional(), draftOthers: z.boolean().optional() }).parse(req.body);
    return tx(req, async (db) => { await updateAutomations(db, req.ws, req.userId, b); return getAutomations(db, req.ws); });
  });
  app.patch('/api/automations/templates/:id', W, (req) => {
    const b = z.object({ enabled: z.boolean().optional(), keywords: z.string().max(300).optional(), reply: z.string().max(400).optional(), pageId: z.string().uuid().nullable().optional(), appliesTo: z.enum(['both', 'dm', 'comment']).optional() }).parse(req.body);
    return tx(req, async (db) => { await updateTemplate(db, req.ws, req.userId, id(req), b); return getAutomations(db, req.ws); });
  });
  // Keyword flows: a comment or message with a keyword gets the owner's own private message and a public note.
  app.post('/api/automations/flows', W, (req) => tx(req, async (db) => { await createFlow(db, req.ws, req.userId, req.body); return getAutomations(db, req.ws); }));
  app.put('/api/automations/flows/:id', W, (req) => tx(req, async (db) => { await saveFlow(db, req.ws, req.userId, id(req), req.body); return getAutomations(db, req.ws); }));
  app.delete('/api/automations/flows/:id', W, (req) => tx(req, async (db) => { await deleteFlow(db, req.ws, req.userId, id(req)); return getAutomations(db, req.ws); }));
  app.post('/api/automations/templates/:id/test', W, (req) => tx(req, (db) => testTemplate(db, req.ws, id(req), z.object({ message: z.string().max(500) }).parse(req.body).message)));

  // ---------- leads ----------
  app.get('/api/leads', W, (req) => tx(req, (db) => listLeads(db)));
  app.post('/api/leads', W, (req) => tx(req, (db) => createLead(db, req.ws, req.body ?? {}, { source: 'manual', listingId: z.string().uuid().nullish().parse((req.body as any)?.listingId) ?? null, consent: true, userId: req.userId,
    handle: z.string().trim().regex(/^@?[A-Za-z0-9._]{1,30}$/, 'That does not look like an Instagram handle').transform((h) => h.replace(/^@/, '').toLowerCase()).optional().parse((req.body as any)?.handle || undefined) })));
  app.patch('/api/leads/:id', W, async (req) => {
    const b = z.object({ status: z.enum(LEAD_STATUSES).optional(), notes: z.string().max(4000).optional(), followUpAt: z.string().datetime().nullable().optional(), followUpDraft: z.string().max(2000).optional() }).parse(req.body);
    await tx(req, (db) => updateLead(db, req.ws, req.userId, id(req), b));
    return { ok: true };
  });
  app.post('/api/leads/:id/follow-up', W, (req) => draftFollowUp(req.ws, id(req)));
  app.delete('/api/leads/:id', W, async (req) => { await tx(req, (db) => deleteLead(db, req.ws, req.userId, id(req))); return { ok: true }; });

  // ---------- buyer pages ----------
  app.get('/api/pages', W, (req) => tx(req, async (db) => ({ pages: await listPages(db), origin: config.publicBaseUrl, quizzes: await quizUsage(db), plans: Object.entries(PLAN_LIMITS).map(([id, p]) => ({ id, ...p })) })));
  // There is no billing yet, so the workspace owner can move between plans freely; the limits themselves are enforced.
  app.put('/api/plan', W, async (req) => {
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can change the plan.');
    const b = z.object({ plan: z.enum(['starter', 'growth', 'pro']) }).parse(req.body);
    return tx(req, async (db) => {
      const u = await quizUsage(db);
      if (u.guides.used > PLAN_LIMITS[b.plan].guides) throw new HttpError(422, `You have ${u.guides.used} guides and ${PLAN_LIMITS[b.plan].label} includes ${PLAN_LIMITS[b.plan].guides}. Delete some first.`);
      if (u.used > PLAN_LIMITS[b.plan].quizzes) throw new HttpError(422, `You have ${u.used} quizzes and ${PLAN_LIMITS[b.plan].label} includes ${PLAN_LIMITS[b.plan].quizzes}. Delete some first.`);
      await db.query('update workspaces set plan = $2 where id = $1', [req.ws, b.plan]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'plan.changed', undefined, { plan: b.plan });
      return quizUsage(db);
    });
  });
  app.post('/api/pages', W, (req) => {
    const b = z.object({ kind: z.enum(PAGE_KINDS), listingId: z.string().uuid().nullish(), topic: z.string().max(120).optional() }).parse(req.body);
    return createPage(req.ws, req.userId, b);
  });
  app.get('/api/pages/:id', W, (req) => tx(req, (db) => getPage(db, id(req))));
  app.patch('/api/pages/:id', W, (req) => {
    const b = z.object({ title: z.string().min(1).max(120).optional(), slug: z.string().max(60).optional(), content: z.unknown().optional(), published: z.boolean().optional() }).parse(req.body);
    return tx(req, (db) => updatePage(db, req.ws, req.userId, id(req), b));
  });
  app.get('/api/pages/:id/preview', W, async (req, reply) => {
    const data = await tx(req, (db) => loadPreviewPage(db, req.ws, id(req)));
    const html = data ? renderPublicPage(data, config.publicBaseUrl, { preview: true, photo: (assetId) => `/api/assets/${assetId}/image?ws=${req.ws}`, guideImg: (n) => `/api/guides/${id(req)}/page/${n}?ws=${req.ws}` })
      : '<!doctype html><meta charset="utf-8"><body style="font:15px system-ui;color:#666;text-align:center;padding:60px 24px">Confirm the listing facts to see this page.</body>';
    return reply.type('text/html').header('cache-control', 'no-store').header('content-security-policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'").send(html);
  });
  // ---------- guides ----------
  const upload = async (req: any) => { let file: { name: string; mime: string; body: Buffer } | null = null; for await (const part of req.parts()) if (part.type === 'file') file = { name: part.filename, mime: part.mimetype, body: await part.toBuffer() }; if (!file) throw new HttpError(400, 'Choose a file to upload.'); return file; };
  app.post('/api/guides/:id/design', W, (req) => {
    const b = z.object({ title: z.string().max(120), guide: z.unknown(), index: z.number().int().min(0).max(19) }).parse(req.body);
    return tx(req, async (db) => ({ design: await previewDesign(db, req.ws, b.title, b.guide, b.index) }));
  });
  app.post('/api/guides/:id/publish', W, async (req) => { const r = await publishGuide(req.ws, req.userId, id(req)); return { ...r, page: await tx(req, (db) => getPage(db, id(req))) }; });
  app.post('/api/pages/:id/image', W, async (req) => addPageImage(req.ws, id(req), (await upload(req)).body));
  app.post('/api/guides/:id/image', W, async (req) => addGuideImage(req.ws, id(req), (await upload(req)).body));
  app.post('/api/guides/:id/document', W, async (req) => addDocument(req.ws, req.userId, { type: 'guide', id: id(req) }, await upload(req)));
  app.get('/api/guides/:id/page/:n', W, async (req, reply) => {
    const key = await tx(req, async (db) => { const p = await one(db, `select content from pages where id = $1 and kind = 'guide'`, [id(req)]); return guideSchema.parse(p?.content?.guide ?? {}).live?.pages[Number((req.params as any).n)]?.key ?? null; });
    if (!key) return reply.code(404).send({ error: 'Not drawn yet.' });
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, no-store').send(await storage.get(key));
  });
  const guideFile = async (req: any, reply: any, what: (p: Record<string, string>) => { page: number } | { docId: string }) => {
    const p = req.params as Record<string, string>;
    const data = await loadPublicPage(String(p.slug).toLowerCase(), false);
    if (!data || data.page.kind !== 'guide') return reply.code(404).send();
    const f = await withWorkspace(data.ws, (db) => publicGuideFile(db, data.page.id, data.content.guide, what(p), (req.query as any)?.t));
    if (!f) return reply.code(404).send();
    reply.header('content-type', f.mime).header('x-content-type-options', 'nosniff').header('cache-control', 'private, max-age=600');
    if (f.name) reply.header('content-disposition', `attachment; filename="${f.name.replace(/[^\x20-\x7e]/g, '_')}"`);
    return reply.send(await storage.get(f.key));
  };
  app.get('/p/:slug/g/:n', (req, reply) => guideFile(req, reply, (p) => ({ page: Number(p.n) })));
  app.get('/p/:slug/doc/:docId', (req, reply) => guideFile(req, reply, (p) => ({ docId: p.docId })));
  app.delete('/api/pages/:id', W, async (req) => { await tx(req, (db) => deletePage(db, req.ws, req.userId, id(req))); return { ok: true }; });

  // The public side. No session: the slug decides the workspace, and only published pages resolve.
  app.get('/p/:slug', async (req, reply) => {
    const slug = String((req.params as any).slug).toLowerCase();
    const bot = /bot|crawl|spider|preview|facebookexternalhit|slurp/i.test(String(req.headers['user-agent'] ?? ''));
    const data = await loadPublicPage(slug, !bot && !limited(`view:${req.ip}:${slug}`, 3, 3600_000));
    if (!data) return reply.code(404).type('text/html').send('<!doctype html><meta charset="utf-8"><title>Page not found</title><body style="font:16px system-ui;max-width:420px;margin:80px auto;padding:0 20px;text-align:center"><h1 style="font-size:22px">This page is not available</h1><p>It may have been unpublished or the link may be mistyped.</p>');
    return reply.type('text/html').header('cache-control', 'no-store').header('x-content-type-options', 'nosniff').header('referrer-policy', 'strict-origin-when-cross-origin')
      .header('content-security-policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      .send(renderPublicPage(data, config.publicBaseUrl));
  });
  app.post('/p/:slug/lead', async (req) => {
    if (limited(`lead:${req.ip}`, 6, 600_000)) throw new HttpError(429, 'Too many requests. Please try again in a few minutes.');
    return submitPublicLead(String((req.params as any).slug).toLowerCase(), req.body);
  });
  app.post('/p/:slug/matches', async (req) => {
    if (limited(`match:${req.ip}`, 20, 600_000)) throw new HttpError(429, 'Too many requests. Please try again in a few minutes.');
    return publicQuizMatches(String((req.params as any).slug).toLowerCase(), req.body);
  });
  app.get('/p/:slug/photo/:assetId', async (req, reply) => {
    const p = req.params as { slug: string; assetId: string };
    const a = await publicPhotoKey(p.slug.toLowerCase(), p.assetId);
    if (!a) return reply.code(404).send();
    try { return reply.header('content-type', a.mime || 'image/jpeg').header('cache-control', 'public, max-age=3600').header('x-content-type-options', 'nosniff').send(await storage.get(a.object_key)); }
    catch { return reply.code(404).send(); }
  });

  // ---------- daily plan ----------
  app.get('/api/plan', W, (req) => tx(req, async (db) => dailyPlan(db, await zoneOf(db))));
  app.post('/api/plan/done', W, async (req) => {
    const b = z.object({ key: z.string().min(1).max(120), done: z.boolean() }).parse(req.body);
    return tx(req, async (db) => { const zone = await zoneOf(db); await setPlanDone(db, req.ws, zone, b.key, b.done); return dailyPlan(db, zone); });
  });

  // ---------- recurring content and listing monitoring ----------
  app.get('/api/listings/:id/automation', W, (req) => tx(req, async (db) => {
    const l = await one(db, 'select monitor, last_checked_at as "lastCheckedAt", source_url as "sourceUrl" from listings where id = $1', [id(req)]);
    if (!l) throw new HttpError(404, 'Listing not found.');
    return { recurring: (await getRecurring(db, id(req))) ?? null, change: (await openChange(db, id(req))) ?? null, ...l };
  }));
  app.put('/api/listings/:id/recurring', W, (req) => {
    const b = z.object({ cadence: z.enum(['weekly', 'biweekly', 'monthly']), weekday: z.number().int().min(1).max(7), hour: z.number().int().min(0).max(23), active: z.boolean(), name: z.string().max(80).optional(), leadDays: z.number().int().min(0).max(7).optional() }).parse(req.body);
    return tx(req, (db) => saveRecurring(db, req.ws, req.userId, id(req), b));
  });
  app.put('/api/listings/:id/monitor', W, async (req) => {
    const b = z.object({ monitor: z.boolean() }).parse(req.body);
    await tx(req, (db) => db.query('update listings set monitor = $2 where id = $1', [id(req), b.monitor]));
    return b;
  });
  app.post('/api/listings/:id/check', W, (req) => checkListing(req.ws, id(req)));
  app.get('/api/recurring', W, (req) => tx(req, (db) => listSeries(db)));
  app.delete('/api/recurring/:id', W, async (req) => { await tx(req, (db) => deleteSeries(db, req.ws, req.userId, id(req))); return { ok: true }; });
  app.get('/api/listing-changes', W, (req) => tx(req, (db) => listChanges(db)));
  app.post('/api/listing-changes/check', W, (req) => checkAllListings(req.ws));
  app.post('/api/listing-changes/:id/redraft', W, (req) => redraftForChange(req.ws, req.userId, id(req)));
  app.post('/api/listing-changes/:id/:action', W, async (req) => {
    const action = z.enum(['apply', 'dismiss']).parse((req.params as any).action);
    await tx(req, (db) => resolveChange(db, req.ws, req.userId, id(req), action));
    return { ok: true };
  });

  // ---------- reports ----------
  app.get('/api/reports', W, (req) => tx(req, (db) => listReports(db)));
  app.post('/api/reports', W, (req) => {
    const b = z.object({ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body ?? {});
    return generateReport(req.ws, b.weekStart);
  });
}

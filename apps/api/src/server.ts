import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { checkOne, markRemoved } from './modules/postCheck.js';
import { authenticate, createToken, handle as handleMcp, listTokens, revokeToken } from './modules/mcp.js';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { z } from 'zod';
import { config, ROOT } from './config.js';
import { appPool, audit, emit, many, one, ownerPool, withWorkspace, type Db } from './db.js';
import { encryptToken, hashPassword, randomToken, sha256, sign, verifyPassword, verifySig } from './lib/crypto.js';
import { HttpError } from './lib/http.js';
import { storage, verifyLocalMediaUrl } from './lib/storage.js';
import { isZone, toLocal } from './lib/time.js';
import { approveBatch, cancelDelivery, markPublished, releaseHeld, retryDelivery } from './modules/delivery.js';
import { addOwnMedia, addReel, assetUrl, editPost, removeReel, saveDesign } from './modules/campaign.js';
import { publishedContent, refreshWorkspaceStats } from './modules/stats.js';
import { createFromTemplate } from './modules/templates.js';
import { publicPack } from './vertical/index.js';
import { setStoreAutomation, syncStore, useStoreProduct } from './modules/storeAuto.js';
import { browseStore, connectWooKeys, disconnectStore, finishSquare, finishWoo, importFromStore, listStores, startSquare, startWoo } from './modules/stores.js';
import { getShowingRules, openSlots, setShowingRules, showingsBetween } from './modules/scheduling.js';
import { admitSignup, createInvite, createResetLink, isAdmin, listBugs, listInvites, listUsers, listWorkspaces, overview, recentAdminEvents, returnInvite, setBug, setInviteDisabled, setSignupMode, setUserDisabled, setWorkspaceSuspended, signupMode, usePasswordReset, workspaceDetail } from './admin/admin.js';
import { deleteDesign, designFile, fullCatalogue, getDesign, listDesigns, makeDesign, saveDesignDoc } from './modules/studio.js';
import { buildDesign } from './modules/design.js';
import { activePreset, deletePreset, listPresets, presetFromReference, savePreset, setActivePreset } from './modules/presets.js';
import { checkRenderToken } from './lib/formeRender.js';
import { handleMessage } from './modules/chat.js';
import { setAgentTransport } from './modules/agent.js';
import { addPhoto, createManual, getListing, importLatest, importListing, updateFacts, verifyListing } from './modules/listings.js';
import { cancelRun, createLaunchRun, pauseRun, retryRun, runDetail, runSummaries } from './modules/runs.js';
import { adapterFor, toProviderConnection } from './providers/index.js';
import { authorizeUrl, exchangeCode } from './providers/instagram.js';
import { accountStatus, composioAdapter, composioEnabled, packToken, removeAccount, startLink } from './providers/composio.js';
import { decryptToken } from './lib/crypto.js';
import { accountOfEvent, commentFromEvent, outstandEnabled, removeOutstandAccount, startOutstandLink, verifyOutstandSignature, workspaceAccounts } from './providers/outstand.js';
import { registerGrowthRoutes } from './growthRoutes.js';
import { registerClientRoutes } from './clientRoutes.js';
import { registerShellRoutes } from './shellRoutes.js';
import { requirePerm } from './modules/team.js';
import { ingestInbound, syncWorkspaceInbox } from './modules/inbox.js';
import { alert } from './lib/alerts.js';

// A stray rejection from a library must not take every agent's session down with it. It is logged and alerted instead.
process.on('unhandledRejection', (e) => { void alert('unhandled_rejection', { error: String((e as Error)?.stack ?? e).slice(0, 600) }); });

declare module 'fastify' { interface FastifyRequest { userId: string; ws: string; role: string } }

export async function buildServer() {
  const app = Fastify({ logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' }, bodyLimit: 1024 * 1024, routerOptions: { maxParamLength: 512 }, trustProxy: config.trustProxyHops > 0 ? (_addr: string, hop: number) => hop < config.trustProxyHops : false });
  // An empty JSON body is treated as {} so bodyless POSTs work from fetch.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    (_req as any).rawBody = body; // kept for webhooks, whose signature covers the exact bytes received
    try { done(null, body ? JSON.parse(body as string) : {}); } catch { done(new HttpError(400, 'The request body is not valid JSON.')); }
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 10 } });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, ...err.extra });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'Some fields are missing or invalid.', fields: err.flatten().fieldErrors });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on our side. Try again.' });
  });

  // ---------- auth ----------
  const setSession = async (reply: FastifyReply, userId: string) => {
    const token = randomToken();
    await appPool.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + interval '30 days')`, [sha256(token), userId]);
    reply.setCookie('sid', token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 30 * 86400 });
  };
  const authedSession = async (req: FastifyRequest) => {
    const token = req.cookies.sid;
    const s = token && (await one(appPool, 'select s.user_id, u.last_seen_at from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now() and u.disabled_at is null', [sha256(token)]));
    if (!s) throw new HttpError(401, 'Sign in to continue.');
    req.userId = s.user_id;
    // When someone was last here, to the nearest few minutes, so the people running the product can see who is active.
    if (!s.last_seen_at || Date.now() - new Date(s.last_seen_at).getTime() > 5 * 60_000) void appPool.query('update users set last_seen_at = now() where id = $1', [s.user_id]).catch(() => {});
  };
  // Shebly acts through this same API as the person it is helping. Its requests are made inside this process and
  // carry a key that exists only in this process's memory, so nothing outside can claim to be the assistant.
  const agentKey = randomToken();
  const authed = async (req: FastifyRequest) => {
    const k = req.headers['x-agent-key'];
    if (typeof k === 'string' && k.length === agentKey.length && timingSafeEqual(Buffer.from(k), Buffer.from(agentKey)) && /^[0-9a-f-]{36}$/.test(String(req.headers['x-agent-user']))) { req.userId = String(req.headers['x-agent-user']); return; }
    await authedSession(req);
  };
  /** Membership is checked on every request, stream and command. */
  const inWorkspace = async (req: FastifyRequest) => {
    await authed(req);
    const ws = (req.headers['x-workspace-id'] as string) ?? (req.query as any)?.ws;
    if (!ws || !/^[0-9a-f-]{36}$/.test(ws)) throw new HttpError(400, 'Choose a workspace.');
    const role = (await one(appPool, 'select is_member($1,$2) as role', [req.userId, ws]))?.role;
    if (!role) throw new HttpError(404, 'Workspace not found.');
    if ((await one(ownerPool, 'select suspended_at from workspaces where id = $1', [ws]))?.suspended_at) throw new HttpError(403, 'This workspace has been suspended. Contact support to restore it.');
    req.ws = ws; req.role = role;
  };
  const W = { preHandler: inWorkspace };
  const tx = <T>(req: FastifyRequest, fn: (db: Db) => Promise<T>) => withWorkspace(req.ws, fn);
  const id = (req: FastifyRequest, k = 'id') => z.string().uuid().parse((req.params as any)[k]);

  app.post('/api/auth/signup', async (req, reply) => {
    const b = z.object({ email: z.string().email().max(200), password: z.string().min(8).max(200), name: z.string().min(1).max(100), inviteCode: z.string().max(60).optional() }).parse(req.body);
    const exists = await one(appPool, 'select 1 from users where email = lower($1)', [b.email]);
    if (exists) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    const code = await admitSignup(b.inviteCode);
    let u;
    try { u = await one(appPool, 'insert into users(email, name, password_hash, invite_code) values (lower($1),$2,$3,$4) returning id', [b.email, b.name, hashPassword(b.password), code]); }
    catch (e) { await returnInvite(code); throw e; }
    await setSession(reply, u.id);
    return { ok: true };
  });
  app.get('/api/auth/signup-mode', async () => ({ mode: await signupMode() }));
  app.get('/api/product', async () => publicPack());
  app.post('/api/auth/reset', async (req) => {
    const b = z.object({ token: z.string().min(20).max(200), password: z.string().min(8).max(200) }).parse(req.body);
    return usePasswordReset(b.token, b.password);
  });
  // Wrong guesses are counted per address and per email, so a password cannot be found by trying many.
  const tries = new Map<string, number[]>();
  const tooMany = (key: string, add = false) => { const cap = key.startsWith('ip:') ? 50 : 10; const now = Date.now(), recent = (tries.get(key) ?? []).filter((t) => now - t < 15 * 60_000); if (add) recent.push(now); if (recent.length) tries.set(key, recent); else tries.delete(key); if (tries.size > 20_000) tries.clear(); return recent.length >= cap; };
  app.post('/api/auth/login', async (req, reply) => {
    const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const keys = [`ip:${req.ip}`, `email:${b.email.toLowerCase()}`];
    if (keys.some((k) => tooMany(k))) throw new HttpError(429, 'Too many attempts. Wait fifteen minutes and try again.');
    const u = await one(appPool, 'select id, password_hash, disabled_at from users where email = lower($1)', [b.email]);
    if (!u || !verifyPassword(b.password, u.password_hash)) { keys.forEach((k) => tooMany(k, true)); throw new HttpError(401, 'Email or password is incorrect.'); }
    if (u.disabled_at) throw new HttpError(403, 'This account has been disabled. Contact support.');
    await setSession(reply, u.id);
    return { ok: true };
  });
  app.post('/api/auth/logout', async (req, reply) => {
    if (req.cookies.sid) await appPool.query('delete from sessions where token_hash = $1', [sha256(req.cookies.sid)]);
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });
  app.get('/api/me', { preHandler: authed }, async (req) => {
    const user = await one(appPool, 'select id, email, name from users where id = $1', [req.userId]);
    const workspaces = await many(appPool, 'select * from user_workspaces($1)', [req.userId]);
    return { user, workspaces, providerMode: config.providerMode, admin: await isAdmin(req.userId) };
  });

  // ---------- the operator's admin area: only for the emails named in ADMIN_EMAILS, and never for the assistant ----------
  const adminOnly = async (req: FastifyRequest) => { await authedSession(req); if (!(await isAdmin(req.userId))) throw new HttpError(404, 'Not found.'); };
  const ADM = { preHandler: adminOnly };
  const uuid = (req: FastifyRequest) => z.string().uuid().parse((req.params as any).id);
  app.get('/api/admin/overview', ADM, () => overview());
  app.get('/api/admin/workspaces', ADM, async () => ({ workspaces: await listWorkspaces(), counters: (await overview()).counters }));
  app.get('/api/admin/workspaces/:id', ADM, (req) => workspaceDetail(uuid(req)));
  app.post('/api/admin/workspaces/:id/suspend', ADM, (req) => { const b = z.object({ suspended: z.boolean(), note: z.string().max(500).optional() }).parse(req.body); return setWorkspaceSuspended(req.userId, uuid(req), b.suspended, b.note); });
  app.get('/api/admin/users', ADM, async () => ({ users: await listUsers() }));
  app.post('/api/admin/users/:id/disable', ADM, (req) => setUserDisabled(req.userId, uuid(req), z.object({ disabled: z.boolean() }).parse(req.body).disabled));
  app.post('/api/admin/users/:id/reset-link', ADM, (req) => createResetLink(req.userId, uuid(req)));
  app.get('/api/admin/invites', ADM, async () => ({ mode: await signupMode(), invites: await listInvites() }));
  app.post('/api/admin/invites', ADM, (req) => createInvite(req.userId, req.body));
  app.post('/api/admin/invites/:code/disable', ADM, (req) => setInviteDisabled(req.userId, String((req.params as any).code), z.object({ disabled: z.boolean() }).parse(req.body).disabled));
  app.put('/api/admin/signup-mode', ADM, (req) => setSignupMode(req.userId, z.object({ mode: z.enum(['open', 'invite', 'closed']) }).parse(req.body).mode));
  app.get('/api/admin/bugs', ADM, async (req) => ({ bugs: await listBugs((req.query as any)?.all === '1') }));
  app.post('/api/admin/bugs/:id', ADM, (req) => setBug(req.userId, uuid(req), req.body));
  app.get('/api/admin/events', ADM, async () => ({ events: await recentAdminEvents() }));

  // ---------- workspace and settings ----------
  const brandSchema = z.object({ displayName: z.string().max(80).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), tagline: z.string().max(120).optional(),
    phone: z.string().max(30).optional(), email: z.string().max(120).optional(), website: z.string().max(120).optional(), brokerage: z.string().max(80).optional(), license: z.string().max(40).optional() });
  app.post('/api/workspaces', { preHandler: authed }, async (req) => {
    const b = z.object({ name: z.string().min(1).max(80), region: z.string().max(40).default('US'), timezone: z.string().refine(isZone, 'Unknown time zone'), brand: brandSchema.default({}) }).parse(req.body);
    const r = await one(appPool, 'select create_workspace($1,$2,$3,$4,$5) as id', [req.userId, b.name, b.region, b.timezone, b.brand]);
    return { id: r.id };
  });
  app.get('/api/workspace', W, (req) => tx(req, async (db) => {
    const w = await one(db, 'select id, name, region, timezone, brand, kill_switch, auto_reply, auto_reply_dm, auto_hide_spam from workspaces where id = $1', [req.ws]);
    const policy = await one(db, `select mode, paused, version, auto, auto_at from workflow_policies where workflow = 'listing_launch'`);
    const member = await one(db, 'select role, digest_opt_in, digest_hour, quiet_start, quiet_end from members where user_id = $1', [req.userId]);
    return { workspace: w, policy, member };
  }));
  app.patch('/api/workspace', W, async (req) => {
    const b = z.object({ name: z.string().min(1).max(80).optional(), timezone: z.string().refine(isZone, 'Unknown time zone').optional(), brand: brandSchema.optional() }).parse(req.body);
    return tx(req, async (db) => {
      const before = await one(db, 'select timezone from workspaces where id = $1', [req.ws]);
      await db.query('update workspaces set name = coalesce($2,name), timezone = coalesce($3,timezone), brand = coalesce($4,brand) where id = $1', [req.ws, b.name ?? null, b.timezone ?? null, b.brand ?? null]);
      const pending = b.timezone && b.timezone !== before.timezone ? (await one(db, `select count(*)::int as n from deliveries where status = 'scheduled'`)).n : 0;
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'workspace.updated', req.ws, b);
      // Scheduled posts keep the exact moment that was approved; the agent is told so they can reconfirm.
      return { ok: true, scheduledPostsKeepApprovedTime: pending };
    });
  });
  // Auto mode removes a person's review, so only an owner can change it, by hand: never the assistant.
  app.put('/api/workspace/auto-mode', W, async (req) => {
    if (req.headers['x-agent-key']) throw new HttpError(403, 'Only you can change auto mode, in Settings.');
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can change auto mode.');
    const b = z.object({ posts: z.boolean().optional(), replies: z.enum(['off', 'simple', 'all']).optional(), replyByDm: z.boolean().optional(), hideSpam: z.boolean().optional() }).parse(req.body);
    return tx(req, async (db) => {
      if (b.posts !== undefined) await db.query(`update workflow_policies set auto = $1, auto_by = case when $1 then $2::uuid else null end, auto_at = case when $1 then now() else null end, version = version + 1, updated_at = now() where workflow = 'listing_launch'`, [b.posts, req.userId]);
      if (b.replies !== undefined) await db.query(`update workspaces set auto_reply = $2, auto_reply_by = case when $2 = 'off' then null else $3::uuid end where id = $1`, [req.ws, b.replies, req.userId]);
      if (b.replyByDm !== undefined) await db.query('update workspaces set auto_reply_dm = $2 where id = $1', [req.ws, b.replyByDm]);
      if (b.hideSpam !== undefined) await db.query('update workspaces set auto_hide_spam = $2 where id = $1', [req.ws, b.hideSpam]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'auto_mode.updated', req.ws, b);
      const p = await one(db, `select auto from workflow_policies where workflow = 'listing_launch'`), w = await one(db, 'select auto_reply, auto_reply_dm, auto_hide_spam from workspaces where id = $1', [req.ws]);
      return { posts: Boolean(p?.auto), replies: w.auto_reply as string, replyByDm: Boolean(w.auto_reply_dm), hideSpam: Boolean(w.auto_hide_spam) };
    });
  });
  app.patch('/api/workspace/policy', W, async (req) => {
    const b = z.object({ paused: z.boolean().optional(), mode: z.enum(['off', 'draft', 'approve']).optional() }).parse(req.body);
    return tx(req, async (db) => {
      const p = await one(db, `update workflow_policies set paused = coalesce($1,paused), mode = coalesce($2,mode), version = version + 1, updated_at = now() where workflow = 'listing_launch' returning mode, paused, version`, [b.paused ?? null, b.mode ?? null]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'policy.updated', 'listing_launch', p);
      if (!p.paused && p.mode === 'approve') await releaseHeld(db, req.ws);
      return p;
    });
  });
  app.patch('/api/workspace/notifications', W, async (req) => {
    const b = z.object({ digestOptIn: z.boolean(), digestHour: z.number().int().min(0).max(23), quietStart: z.number().int().min(0).max(23), quietEnd: z.number().int().min(0).max(23) }).parse(req.body);
    await tx(req, (db) => db.query('update members set digest_opt_in = $2, digest_hour = $3, quiet_start = $4, quiet_end = $5 where user_id = $1', [req.userId, b.digestOptIn, b.digestHour, b.quietStart, b.quietEnd]));
    return { ok: true };
  });

  // ---------- connections ----------
  const connView = (c: any) => ({ id: c.id, provider: c.provider, handle: c.handle, state: c.state, canRead: c.can_read, canPublish: c.can_publish, canInbox: c.can_inbox || c.provider === 'sandbox', canInsights: c.can_insights || c.provider === 'sandbox', scopes: c.scopes, expiresAt: c.expires_at, lastVerifiedAt: c.last_verified_at });
  const upsertConnection = async (db: Db, ws: string, userId: string, c: { provider: string; accountId: string; handle: string; token: string | null; expiresAt: Date | null }) => {
    const row = await one(db, `insert into connections(workspace_id, provider, account_id, handle, token_enc, expires_at, created_by)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict (workspace_id, provider, account_id)
      do update set handle = excluded.handle, token_enc = excluded.token_enc, expires_at = excluded.expires_at, state = 'active' returning *`,
      [ws, c.provider, c.accountId, c.handle, c.token ? encryptToken(c.token) : null, c.expiresAt, userId]);
    const v = await adapterFor(row.provider).verify(toProviderConnection(row));
    const out = await one(db, 'update connections set handle = $2, can_read = $3, can_publish = $4, scopes = $5, last_verified_at = now() where id = $1 returning *', [row.id, v.handle, v.canRead, v.canPublish, v.scopes]);
    await audit(db, ws, { type: 'user', id: userId }, 'connection.connected', row.id, { handle: v.handle, scopes: v.scopes });
    return out;
  };
  app.get('/api/connections', W, (req) => tx(req, async (db) => (await many(db, `select * from connections where state <> 'revoked' order by created_at`)).map(connView)));
  app.post('/api/connections/sandbox', W, async (req) => {
    if (config.providerMode !== 'sandbox') throw new HttpError(404, 'Not available.');
    const b = z.object({ handle: z.string().min(1).max(30).regex(/^[a-zA-Z0-9._]+$/, 'Letters, numbers, dots and underscores only') }).parse(req.body);
    return tx(req, async (db) => connView(await upsertConnection(db, req.ws, req.userId, { provider: 'sandbox', accountId: `sbx_${b.handle.toLowerCase()}`, handle: b.handle, token: null, expiresAt: null })));
  });
  app.get('/api/connections/instagram/start', W, async (req) => {
    if (config.providerMode === 'outstand') {
      if (!outstandEnabled()) throw new HttpError(503, 'Instagram is not configured on this server yet.');
      const base = `${req.ws}.${req.userId}.${Date.now() + 900_000}`;
      try { return { url: await startOutstandLink(req.ws, `${config.publicBaseUrl}/api/connections/outstand/callback?state=${base}.${sign(base)}`) }; }
      catch (e: any) { app.log.error(e); throw new HttpError(502, 'Could not start the Instagram connection. Try again in a moment.'); }
    }
    if (config.providerMode === 'composio') {
      if (!composioEnabled()) throw new HttpError(503, 'Instagram is not configured on this server yet.');
      // The attempt is signed into the callback URL, so the callback can only complete the connection this user started.
      const exp = Date.now() + 900_000;
      const base = `${req.ws}.${req.userId}.${exp}`;
      let link;
      try { link = await startLink(req.ws, `${config.publicBaseUrl}/api/connections/composio/callback?state=${base}.${sign(base)}`, (req.query as any)?.inbox === '1'); }
      catch (e: any) { app.log.error(e); throw new HttpError(502, 'Could not start the Instagram connection. Try again in a moment.'); }
      await tx(req, (db) => db.query(`insert into idempotency_keys(workspace_id, key, response) values ($1,$2,$3)
        on conflict (workspace_id, key) do update set response = excluded.response, created_at = now()`, [req.ws, `composio-link:${req.userId}`, JSON.stringify({ ca: link.connectedAccountId, exp })]));
      return { url: link.redirectUrl };
    }
    if (!config.instagramAppId) throw new HttpError(503, 'Instagram is not configured on this server yet.');
    const state = `${req.ws}.${req.userId}.${Date.now() + 600_000}`;
    return { url: authorizeUrl(`${state}.${sign(state)}`) };
  });
  app.get('/api/connections/instagram/callback', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const parts = (q.state ?? '').split('.');
    const sig = parts.pop() ?? '', state = parts.join('.');
    const [ws, userId, exp] = parts;
    const fail = (m: string) => reply.redirect(`${config.webOrigin}/settings?connect_error=${encodeURIComponent(m)}`);
    if (!verifySig(state, sig) || Number(exp) < Date.now()) return fail('The connection request expired. Try again.');
    if (q.error || !q.code) return fail('Instagram access was not granted.');
    if (!(await one(appPool, 'select is_member($1,$2) as role', [userId, ws]))?.role) return fail('Workspace not found.');
    try {
      const t = await exchangeCode(q.code);
      await withWorkspace(ws, (db) => upsertConnection(db, ws, userId, { provider: 'instagram', accountId: t.accountId, handle: t.accountId, token: t.token, expiresAt: t.expiresAt }));
    } catch (e: any) { return fail(e?.message ?? 'Could not connect Instagram.'); }
    return reply.redirect(`${config.webOrigin}/settings?connected=1`);
  });
  // Outstand sends the agent back here once Instagram access is granted. The accounts are read from Outstand by this
  // workspace's own tenant id, so nothing in the address can attach somebody else's account.
  app.get('/api/connections/outstand/callback', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const parts = (q.state ?? '').split('.');
    const sig = parts.pop() ?? '', state = parts.join('.');
    const [ws, userId, exp] = parts;
    const fail = (m: string) => reply.redirect(`${config.webOrigin}/settings?connect_error=${encodeURIComponent(m)}#instagram`);
    if (!verifySig(state, sig) || Number(exp) < Date.now()) return fail('The connection request expired. Try again.');
    if (!(await one(appPool, 'select is_member($1,$2) as role', [userId, ws]))?.role) return fail('Workspace not found.');
    if (q.error) return fail('Instagram access was not granted.');
    try {
      const accounts = await workspaceAccounts(ws);
      if (!accounts.length) return fail('Instagram has not finished connecting. Try again in a moment.');
      await withWorkspace(ws, async (db) => {
        for (const a of accounts) {
          const c = await upsertConnection(db, ws, userId, { provider: 'outstand', accountId: String(a.id), handle: String(a.username ?? '').replace(/^@/, ''), token: null, expiresAt: null });
          await db.query('update connections set can_inbox = true, can_insights = true where id = $1', [c.id]);
        }
      });
    } catch (e: any) { return fail(e instanceof HttpError ? e.message : (e?.message ?? 'Could not connect Instagram.')); }
    return reply.redirect(`${config.webOrigin}/settings?connected=1#instagram`);
  });
  // Events from Outstand: a new message or comment refreshes that workspace's inbox at once, instead of at the next poll.
  app.post('/api/webhooks/outstand', async (req, reply) => {
    const raw = String((req as any).rawBody ?? '');
    if (!verifyOutstandSignature(raw, req.headers['x-outstand-signature'])) return reply.code(401).send({ error: 'Invalid signature.' });
    const body = req.body as { event?: string; data?: any };
    const event = String(body?.event ?? '');
    try {
      if (event === 'account.token_expired') {
        if (body.data?.network === 'instagram' && body.data?.username) await ownerPool.query(`update connections set state = 'needs_reconnect' where provider = 'outstand' and lower(handle) = lower($1)`, [String(body.data.username).replace(/^@/, '')]);
      } else if (/^(message\.(received|failed)|comment\.received|conversation\.started)$/.test(event)) {
        const accountId = await accountOfEvent(event, body.data);
        const conn = accountId ? await one(ownerPool, `select id, workspace_id, handle from connections where provider = 'outstand' and account_id = $1 and state = 'active'`, [accountId]) : null;
        if (conn && event === 'message.failed') await alert('message_failed', { workspaceId: conn.workspace_id, error: String(body.data?.error ?? '').slice(0, 200) });
        else if (conn && event === 'comment.received') {
          // The event carries the commenter's id, which the poll does not always report, and it is needed to answer in a DM.
          const item = commentFromEvent(body.data, String(conn.handle));
          if (item) await ingestInbound(conn.workspace_id, conn.id, [item]);
        } else if (conn) await syncWorkspaceInbox(conn.workspace_id);
      }
    } catch (e) { app.log.error(e); }
    return { ok: true };
  });
  app.get('/api/connections/composio/callback', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const parts = (q.state ?? '').split('.');
    const sig = parts.pop() ?? '', state = parts.join('.');
    const [ws, userId, exp] = parts;
    const fail = (m: string) => reply.redirect(`${config.webOrigin}/settings?connect_error=${encodeURIComponent(m)}#instagram`);
    if (!verifySig(state, sig) || Number(exp) < Date.now()) return fail('The connection request expired. Try again.');
    if (!(await one(appPool, 'select is_member($1,$2) as role', [userId, ws]))?.role) return fail('Workspace not found.');
    if (q.status !== 'success') return fail('Instagram access was not granted.');
    try {
      await withWorkspace(ws, async (db) => {
        // Callback parameters are not proof on their own: the account id must be the one this user's attempt created.
        const attempt = await one(db, 'select response from idempotency_keys where key = $1', [`composio-link:${userId}`]);
        if (!attempt || attempt.response.ca !== q.connected_account_id) throw new HttpError(400, 'That connection does not match the request you started. Try again.');
        if ((await accountStatus(attempt.response.ca)) !== 'ACTIVE') throw new HttpError(400, 'Instagram has not finished connecting. Try again in a moment.');
        const token = packToken(attempt.response.ca, ws);
        const v: any = await composioAdapter.verify({ accountId: 'me', handle: '', token });
        await upsertConnection(db, ws, userId, { provider: 'composio', accountId: v.accountId, handle: v.handle, token, expiresAt: null });
        await db.query('delete from idempotency_keys where key = $1', [`composio-link:${userId}`]);
      });
    } catch (e: any) { return fail(e instanceof HttpError ? e.message : (e?.message ?? 'Could not connect Instagram.')); }
    return reply.redirect(`${config.webOrigin}/settings?connected=1#instagram`);
  });
  app.post('/api/connections/:id/verify', W, (req) => tx(req, async (db) => {
    const c = await one(db, 'select * from connections where id = $1', [id(req)]);
    if (!c) throw new HttpError(404, 'Connection not found.');
    try {
      const v = await adapterFor(c.provider).verify(toProviderConnection(c));
      return connView(await one(db, `update connections set handle = $2, can_read = $3, can_publish = $4, scopes = $5, state = 'active', last_verified_at = now() where id = $1 returning *`, [c.id, v.handle, v.canRead, v.canPublish, v.scopes]));
    } catch {
      return connView(await one(db, `update connections set state = 'needs_reconnect', can_publish = false where id = $1 returning *`, [c.id]));
    }
  }));
  app.delete('/api/connections/:id', W, (req) => tx(req, async (db) => {
    const before = await one(db, 'select provider, token_enc from connections where id = $1', [id(req)]);
    const c = await one(db, `update connections set state = 'revoked', token_enc = null, can_publish = false, can_read = false where id = $1 returning id`, [id(req)]);
    if (!c) throw new HttpError(404, 'Connection not found.');
    // Disconnecting here also removes the grant held by Composio.
    if (before?.provider === 'outstand') await removeOutstandAccount(before.account_id);
    if (before?.provider === 'composio' && before.token_enc) { try { await removeAccount(JSON.parse(decryptToken(before.token_enc)).ca); } catch { /* already gone */ } }
    await audit(db, req.ws, { type: 'user', id: req.userId }, 'connection.revoked', c.id);
    return { ok: true };
  }));

  // ---------- chat ----------
  app.get('/api/threads', W, (req) => tx(req, (db) => many(db, 'select id, title, updated_at from threads order by updated_at desc limit 100')));
  app.post('/api/threads', W, (req) => tx(req, (db) => one(db, 'insert into threads(workspace_id, created_by) values ($1,$2) returning id, title, updated_at', [req.ws, req.userId])));
  app.get('/api/threads/:id', W, (req) => tx(req, async (db) => {
    const thread = await one(db, 'select id, title from threads where id = $1', [id(req)]);
    if (!thread) throw new HttpError(404, 'Chat not found.');
    return { thread, messages: await many(db, 'select id, role, content, card, created_at from messages where thread_id = $1 order by created_at', [thread.id]) };
  }));
  app.post('/api/threads/:id/messages', W, async (req) => {
    const b = z.object({ text: z.string().min(1).max(4000), context: z.object({ path: z.string().max(300).optional() }).optional() }).parse(req.body);
    return handleMessage(req.ws, req.userId, id(req), b.text, b.context ?? {});
  });

  /** First photo of each listing, as a short-lived URL. Used wherever a listing is shown small. */
  const covers = async (db: Db, listingIds: (string | null)[]) => {
    const ids = [...new Set(listingIds.filter(Boolean))] as string[];
    if (!ids.length) return new Map<string, string>();
    const rows = await many(db, `select distinct on (listing_id) listing_id, object_key from assets where kind = 'photo' and listing_id = any($1) order by listing_id, position`, [ids]);
    return new Map(await Promise.all(rows.map(async (r) => [r.listing_id as string, await storage.signedUrl(r.object_key, 3600)] as const)));
  };

  // ---------- listings ----------
  app.get('/api/listings', W, (req) => tx(req, async (db) => {
    const rows = await many(db, `select l.id, l.title, l.status, l.updated_at, r.facts,
      (select count(*)::int from assets a where a.listing_id = l.id and a.kind = 'photo') as photos
      from listings l join listing_revisions r on r.id = l.current_revision_id where l.status <> 'archived' order by l.updated_at desc`);
    const c = await covers(db, rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, cover: c.get(r.id) ?? null }));
  }));
  app.post('/api/listings', W, async (req) => {
    const b = req.body as Record<string, unknown>;
    if (typeof b?.url === 'string' && b.url) return importListing(req.ws, req.userId, b.url as string);
    return tx(req, (db) => createManual(db, req.ws, req.userId, b ?? {}));
  });
  app.post('/api/listings/import-latest', W, (req) => { const b = z.object({ url: z.string().min(4).max(500), count: z.number().int().min(1).max(12).optional() }).parse(req.body); return importLatest(req.ws, req.userId, b.url, b.count); });
  app.get('/api/listings/:id', W, (req) => tx(req, (db) => getListing(db, id(req))));
  app.patch('/api/listings/:id', W, async (req) => {
    const b = z.object({ expectedVersion: z.number().int(), facts: z.record(z.unknown()) }).parse(req.body);
    return tx(req, (db) => updateFacts(db, req.ws, req.userId, id(req), b.facts, b.expectedVersion));
  });
  app.post('/api/listings/:id/photos', W, async (req) => {
    const listingId = id(req);
    const added: string[] = [];
    for await (const part of req.files()) {
      const buf = await part.toBuffer();
      try { added.push(await tx(req, (db) => addPhoto(db, req.ws, listingId, buf))); }
      catch (e: any) { throw new HttpError(422, `${part.filename}: ${e.message}`); }
    }
    if (!added.length) throw new HttpError(400, 'Choose at least one photo.');
    await tx(req, (db) => emit(db, req.ws, 'listing.updated', { listingId }));
    return { added: added.length };
  });
  // Photo management: the first photo is the cover used on cards and as the first post image.
  app.patch('/api/photos/:id', W, async (req) => {
    const b = z.object({ altText: z.string().max(400) }).parse(req.body);
    return tx(req, async (db) => {
      const a = await one(db, `update assets set alt_text = $2 where id = $1 and kind = 'photo' returning listing_id`, [id(req), b.altText.trim() || null]);
      if (!a) throw new HttpError(404, 'Photo not found.');
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'photo.alt_text_edited', a.listing_id);
      await emit(db, req.ws, 'listing.updated', { listingId: a.listing_id });
      return { ok: true };
    });
  });
  app.delete('/api/photos/:id', W, (req) => tx(req, async (db) => {
    const a = await one(db, `select id, listing_id, object_key from assets where id = $1 and kind = 'photo'`, [id(req)]);
    if (!a) throw new HttpError(404, 'Photo not found.');
    const used = await one(db, `select 1 from post_versions p, jsonb_array_elements(p.doc->'slides') s where p.is_current and s->>'photoAssetId' = $1
      and exists (select 1 from deliveries d where d.post_version_id = p.id and d.status in ('scheduled','publishing','unknown'))`, [a.id]);
    if (used) throw new HttpError(409, 'This photo is in a post that is scheduled. Cancel or edit that post first.');
    await db.query('delete from assets where id = $1', [a.id]);
    await storage.remove(a.object_key).catch(() => {});
    await audit(db, req.ws, { type: 'user', id: req.userId }, 'photo.removed', a.listing_id);
    await emit(db, req.ws, 'listing.updated', { listingId: a.listing_id });
    return { ok: true };
  }));
  app.post('/api/listings/:id/photos/order', W, async (req) => {
    const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(60) }).parse(req.body);
    return tx(req, async (db) => {
      const have = await many(db, `select id from assets where listing_id = $1 and kind = 'photo' order by position`, [id(req)]);
      if (have.length !== b.ids.length || have.some((h) => !b.ids.includes(h.id))) throw new HttpError(409, 'The photos changed. Reload and try again.');
      for (let i = 0; i < b.ids.length; i++) await db.query('update assets set position = $2 where id = $1', [b.ids[i], i]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'photo.reordered', id(req), { cover: b.ids[0] });
      await emit(db, req.ws, 'listing.updated', { listingId: id(req) });
      return { ok: true };
    });
  });
  app.post('/api/listings/:id/verify', W, async (req) => {
    const b = z.object({ rightsConfirmed: z.boolean() }).parse(req.body);
    await tx(req, (db) => verifyListing(db, req.ws, req.userId, id(req), b.rightsConfirmed));
    return { ok: true };
  });

  // ---------- runs ----------
  app.get('/api/runs', W, (req) => tx(req, (db) => runSummaries(db)));
  app.post('/api/runs', W, async (req) => {
    const b = z.object({ listingId: z.string().uuid() }).parse(req.body);
    return tx(req, (db) => createLaunchRun(db, req.ws, req.userId, b.listingId, null));
  });
  app.get('/api/runs/:id', W, (req) => tx(req, (db) => runDetail(db, req.ws, id(req))));
  app.post('/api/runs/:id/:action', W, async (req) => {
    const action = z.enum(['pause', 'resume', 'cancel', 'retry']).parse((req.params as any).action);
    await tx(req, (db) => action === 'cancel' ? cancelRun(db, req.ws, req.userId, id(req)) : action === 'retry' ? retryRun(db, req.ws, req.userId, id(req)) : pauseRun(db, req.ws, req.userId, id(req), action === 'pause'));
    return { ok: true };
  });
  app.patch('/api/posts/:id', W, async (req) => {
    const b = z.object({ expectedVersion: z.number().int(), caption: z.string().max(2200).optional(), altText: z.string().max(400).optional(), headline: z.string().max(80).optional(), sub: z.string().max(90).optional() }).parse(req.body);
    return editPost(req.ws, req.userId, id(req), b, b.expectedVersion);
  });
  app.post('/api/campaigns/:id/approve', W, async (req) => {
    const b = z.object({ connectionId: z.string().uuid(), zone: z.string().refine(isZone, 'Unknown time zone'),
      items: z.array(z.object({ postVersionId: z.string().uuid(), version: z.number().int(), scheduledLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/) })).min(1).max(9) }).parse(req.body);
    const key = req.headers['idempotency-key'];
    return tx(req, async (db) => {
      await requirePerm(db, req.userId, 'approve_posts');
      if (typeof key === 'string') { const seen = await one(db, 'select response from idempotency_keys where key = $1', [key]); if (seen) return seen.response; }
      const out = { scheduled: await approveBatch(db, req.ws, req.userId, id(req), b) };
      if (typeof key === 'string') await db.query('insert into idempotency_keys(workspace_id, key, response) values ($1,$2,$3)', [req.ws, key.slice(0, 100), JSON.stringify(out)]);
      return out;
    });
  });
  // A Reel is an uploaded video added to a launch; it is approved and scheduled like the other posts.
  app.post('/api/campaigns/:id/reel', W, async (req) => {
    let file: { name: string; mime: string; body: Buffer } | null = null, rights = false;
    for await (const part of req.parts({ limits: { fileSize: 80 * 1024 * 1024 + 1 } })) {
      if (part.type === 'file') file = { name: part.filename, mime: part.mimetype, body: await part.toBuffer() };
      else if (part.fieldname === 'rightsConfirmed') rights = String(part.value) === 'true';
    }
    if (!file) throw new HttpError(400, 'Choose a video to upload.');
    return addReel(req.ws, req.userId, id(req), file, rights);
  });
  app.delete('/api/posts/:id', W, (req) => removeReel(req.ws, req.userId, id(req)));
  // ---------- the workspace's online store: connect it, browse its products, bring one in ----------
  app.get('/api/stores', W, (req) => tx(req, (db) => listStores(db)));
  app.post('/api/stores/woocommerce/start', W, (req) => startWoo(req.ws, req.userId, z.object({ storeUrl: z.string().min(4).max(300) }).parse(req.body).storeUrl));
  app.post('/api/stores/woocommerce/keys', W, (req) => connectWooKeys(req.ws, req.userId, req.body));
  // WooCommerce sends the keys here itself, with no session: the signed state inside says whose connection it is.
  app.post('/api/stores/woocommerce/callback', async (req) => { await finishWoo(req.body); return { ok: true }; });
  app.post('/api/stores/square/start', W, (req) => startSquare(req.ws, req.userId));
  app.get('/api/stores/square/callback', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const back = (note: string) => reply.redirect(`${config.publicBaseUrl}/settings?store=square&${note}#store`);
    if (!q.code) return back(`error=${encodeURIComponent(q.error === 'access_denied' ? 'You did not approve the connection in Square.' : 'Square did not complete the connection.')}`);
    try { await finishSquare(q.code, q.state ?? ''); return back('connected=1'); }
    catch (e) { return back(`error=${encodeURIComponent(e instanceof HttpError ? e.message : 'Square could not be connected.')}`); }
  });
  app.delete('/api/stores/:id', W, (req) => tx(req, (db) => disconnectStore(db, req.ws, req.userId, id(req))));
  app.get('/api/stores/:id/products', W, (req) => { const q = z.object({ search: z.string().max(80).optional(), cursor: z.string().max(400).optional() }).parse(req.query); return browseStore(req.ws, id(req), q); });
  // Automation rests on the owner's own statement about their store, so only an owner sets it, by hand.
  app.put('/api/stores/:id/automation', W, (req) => {
    if (req.headers['x-agent-key']) throw new HttpError(403, 'Only you can change store automation, in Settings.');
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can change store automation.');
    return tx(req, (db) => setStoreAutomation(db, req.ws, req.userId, id(req), req.body));
  });
  app.post('/api/stores/:id/use', W, (req) => useStoreProduct(req.ws, req.userId, id(req), z.object({ externalId: z.string().min(1).max(80) }).parse(req.body).externalId));
  app.post('/api/stores/:id/sync', W, (req) => syncStore(req.ws, id(req)));
  app.post('/api/stores/:id/import', W, (req) => importFromStore(req.ws, req.userId, id(req), z.object({ externalId: z.string().min(1).max(80) }).parse(req.body).externalId));
  // When a listing can be shown, and the open times that follow from it and from the showings already booked.
  app.get('/api/listings/:id/showing-rules', W, (req) => tx(req, async (db) => ({ rules: await getShowingRules(db, id(req)), slots: await openSlots(db, id(req), 5) })));
  app.put('/api/listings/:id/showing-rules', W, (req) => tx(req, async (db) => { const rules = await setShowingRules(db, req.ws, req.userId, id(req), req.body); return { rules, slots: await openSlots(db, id(req), 5) }; }));
  // Post templates: the catalogue, and making one post from a template for a listing.
  app.get('/api/templates', W, () => fullCatalogue());
  app.post('/api/listings/:id/templates/:template', W, (req) => createFromTemplate(req.ws, req.userId, id(req), String((req.params as any).template), (req.body as any)?.inputs ?? {}, (req.body as any)?.size === 'story' ? 'story' : 'post'));
  // Designs to edit and download: Facebook images, print pieces, branding, presentations and guides.
  app.get('/api/designs', W, (req) => tx(req, async (db) => ({ designs: await listDesigns(db) })));
  app.post('/api/designs', W, (req) => makeDesign(req.ws, req.userId, req.body));
  app.get('/api/designs/:id/design', W, (req) => tx(req, async (db) => { const d = await getDesign(db, id(req)); return { design: d.design, version: 0, isCurrent: true }; }));
  app.post('/api/designs/:id/design', W, async (req) => {
    let payload: any = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') await part.toBuffer(); // the editor's page images are not kept; pages are drawn on download
      else if (part.fieldname === 'payload') { try { payload = JSON.parse(String(part.value)); } catch { /* handled below */ } }
    }
    return saveDesignDoc(req.ws, req.userId, id(req), z.object({ design: z.record(z.unknown()) }).parse(payload).design);
  });
  app.delete('/api/designs/:id', W, (req) => tx(req, (db) => deleteDesign(db, req.ws, req.userId, id(req))));
  app.get('/api/designs/:id/file', W, async (req, reply) => {
    const q = z.object({ as: z.enum(['pdf', 'png']).default('pdf'), page: z.coerce.number().int().min(1).max(24).default(1) }).parse(req.query);
    const f = await designFile(req.ws, id(req), q.as, q.page);
    return reply.header('content-type', f.mime).header('content-disposition', `attachment; filename="${f.name}"`).header('cache-control', 'private, no-store').send(f.body);
  });
  // The agent's own photos or video for a listing, as posts they can design and schedule.
  app.post('/api/listings/:id/media', W, async (req) => {
    const files: { name: string; mime: string; body: Buffer }[] = []; let rights = false;
    for await (const part of req.parts({ limits: { fileSize: 80 * 1024 * 1024 + 1, files: 10 } })) {
      if (part.type === 'file') files.push({ name: part.filename, mime: part.mimetype, body: await part.toBuffer() });
      else if (part.fieldname === 'rightsConfirmed') rights = String(part.value) === 'true';
    }
    return addOwnMedia(req.ws, req.userId, id(req), files, rights);
  });
  // ---------- bug reports ----------
  const reportLimit = new Map<string, number[]>();
  app.post('/api/bug-reports', W, async (req) => {
    let payload: any = null, shot: Buffer | null = null;
    for await (const part of req.parts({ limits: { fileSize: 6 * 1024 * 1024 } })) {
      if (part.type === 'file') shot = await part.toBuffer();
      else if (part.fieldname === 'payload') { try { payload = JSON.parse(String(part.value)); } catch { /* handled below */ } }
    }
    const b = z.object({ message: z.string().trim().min(5, 'Describe what happened in a sentence or two.').max(4000), page: z.string().max(300).optional(),
      context: z.object({ viewport: z.string().max(40), userAgent: z.string().max(400), lastError: z.string().max(600), build: z.string().max(80), timezone: z.string().max(80) }).partial().default({}) }).parse(payload ?? {});
    const recent = (reportLimit.get(req.userId) ?? []).filter((t) => Date.now() - t < 3600_000);
    if (recent.length >= 10) throw new HttpError(429, 'You have sent several reports in the last hour. Try again a little later.');
    reportLimit.set(req.userId, [...recent, Date.now()]);
    let key: string | null = null;
    if (shot) {
      // Re-encoding proves it is an image and drops anything hidden in the file.
      const jpg = await sharp(shot).rotate().resize(1800, 1800, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer().catch(() => null);
      if (!jpg) throw new HttpError(422, 'The screenshot could not be read. Attach a PNG or JPEG image.');
      key = `ws/${req.ws}/bug-reports/${randomToken().slice(0, 24)}.jpg`;
      await storage.put(key, jpg, 'image/jpeg');
    }
    const r = await tx(req, async (db) => {
      const row = await one(db, 'insert into bug_reports(workspace_id, user_id, message, page, context, screenshot_key) values ($1,$2,$3,$4,$5,$6) returning id, created_at', [req.ws, req.userId, b.message, b.page ?? null, b.context, key]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, 'bug.reported', row.id);
      return row;
    });
    await alert('bug_report', { workspaceId: req.ws, reportId: r.id, page: b.page ?? null, message: b.message.slice(0, 300), screenshot: Boolean(key) });
    return { id: r.id, reference: String(r.id).slice(0, 8).toUpperCase() };
  });
  // ---------- engagement ----------
  app.get('/api/content/published', W, (req) => tx(req, async (db) => publishedContent(db, (await one(db, 'select timezone from workspaces where id = $1', [req.ws])).timezone)));
  app.post('/api/stats/refresh', W, (req) => refreshWorkspaceStats(req.ws, true));
  app.post('/api/deliveries/:id/:action', W, async (req) => {
    const action = z.enum(['cancel', 'retry', 'mark-published', 'mark-removed', 'check']).parse((req.params as any).action);
    if (action === 'check') return checkOne(req.ws, id(req), req.userId);
    if (action === 'mark-removed') return tx(req, (db) => markRemoved(db, req.ws, id(req), { type: 'user', id: req.userId }));
    await tx(req, (db) => action === 'cancel' ? cancelDelivery(db, req.ws, req.userId, id(req)) : action === 'retry' ? retryDelivery(db, req.ws, req.userId, id(req))
      : markPublished(db, req.ws, req.userId, id(req), z.object({ permalink: z.string().url() }).parse(req.body).permalink));
    return { ok: true };
  });

  // ---------- post designs (Forme) and content styles ----------
  // A listing photo for the design editor and the renderer. The editor sends the session cookie; the renderer a token.
  app.get('/api/assets/:id/image', async (req, reply) => {
    const assetId = id(req), q = req.query as Record<string, string>;
    let key: string | undefined;
    if (q.rt) {
      if (!checkRenderToken(assetId, q.rt)) return reply.code(403).send({ error: 'This link has expired.' });
      key = (await one(ownerPool, 'select object_key from assets where id = $1', [assetId]))?.object_key;
    } else {
      await inWorkspace(req);
      key = (await tx(req, (db) => one(db, 'select object_key from assets where id = $1', [assetId])))?.object_key;
    }
    if (!key) return reply.code(404).send({ error: 'Not found.' });
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=600').send(await storage.get(key));
  });

  /** The design for a post. Posts drafted before designs existed get one built from their text and photos. */
  app.get('/api/posts/:id/design', W, (req) => tx(req, async (db) => {
    const p = await one(db, `select p.id, p.version, p.slot, p.kind, p.design, p.doc, p.is_current, l.title from post_versions p join campaigns c on c.id = p.campaign_id join listings l on l.id = c.listing_id where p.id = $1`, [id(req)]);
    if (!p) throw new HttpError(404, 'Post not found.');
    const w = await one(db, 'select brand from workspaces where id = $1', [req.ws]);
    const design = p.design ?? buildDesign({ title: `${p.title} · post ${p.slot}`, preset: await activePreset(db), slides: p.doc.slides ?? [], brand: w.brand, photoUrl: (a) => assetUrl(req.ws, a), story: p.kind === 'story' });
    return { design, version: p.version, isCurrent: p.is_current };
  }));
  app.post('/api/posts/:id/design', W, async (req) => {
    let payload: any = null;
    const images: Buffer[] = [];
    for await (const part of req.parts()) {
      if (part.type === 'file') images.push(await part.toBuffer());
      else if (part.fieldname === 'payload') { try { payload = JSON.parse(String(part.value)); } catch { /* handled below */ } }
    }
    const b = z.object({ expectedVersion: z.number().int(), design: z.record(z.unknown()) }).parse(payload);
    return saveDesign(req.ws, req.userId, id(req), b.design, images, b.expectedVersion);
  });

  app.get('/api/presets', W, (req) => tx(req, (db) => listPresets(db)));
  app.put('/api/presets/active', W, async (req) => {
    const b = z.object({ presetId: z.string().min(1).max(60) }).parse(req.body);
    await tx(req, (db) => setActivePreset(db, req.ws, req.userId, b.presetId));
    return { ok: true };
  });
  app.post('/api/presets', W, async (req) => {
    const b = z.object({ name: z.string().max(60), params: z.record(z.unknown()) }).parse(req.body);
    return tx(req, (db) => savePreset(db, req.ws, req.userId, b));
  });
  app.patch('/api/presets/:id', W, async (req) => {
    const b = z.object({ name: z.string().max(60), params: z.record(z.unknown()) }).parse(req.body);
    return tx(req, (db) => savePreset(db, req.ws, req.userId, { ...b, id: id(req) }));
  });
  app.delete('/api/presets/:id', W, async (req) => { await tx(req, (db) => deletePreset(db, req.ws, id(req))); return { ok: true }; });
  app.post('/api/presets/from-reference', W, async (req) => {
    const file = await req.file();
    if (!file) throw new HttpError(400, 'Choose a reference image.');
    return presetFromReference(req.ws, req.userId, await file.toBuffer());
  });
  /** A sample design in a given style, using the workspace's latest listing photo, for the style previews. */
  app.post('/api/presets/sample', W, async (req) => {
    const b = z.object({ params: z.record(z.unknown()), name: z.string().max(60).optional() }).parse(req.body);
    const { presetParams } = await import('./modules/design.js');
    const params = presetParams.parse(b.params);
    return tx(req, async (db) => {
      const w = await one(db, 'select brand from workspaces where id = $1', [req.ws]);
      const l = await one(db, `select l.title, r.facts, (select a.id from assets a where a.listing_id = l.id and a.kind = 'photo' order by a.position limit 1) as photo
        from listings l join listing_revisions r on r.id = l.current_revision_id where l.status <> 'archived' order by (select count(*) from assets a where a.listing_id = l.id) desc, l.updated_at desc limit 1`);
      const f = l?.facts ?? {};
      const slide = { photoAssetId: l?.photo ?? null, eyebrow: 'Just listed', headline: l?.title ?? '12 Oak Street', sub: [[f.city, f.state].filter(Boolean).join(', ') || 'Austin, TX', f.price ? `$${Math.round(f.price).toLocaleString('en-US')}` : '$725,000'].join(' · '), footer: [f.beds && `${f.beds} bed`, f.baths && `${f.baths} bath`].filter(Boolean).join(' · ') || '3 bed · 2 bath' };
      return { design: buildDesign({ title: 'Style sample', preset: { id: 'sample', name: b.name ?? 'Sample', description: '', builtin: false, params }, slides: [slide], brand: w.brand, photoUrl: (a) => assetUrl(req.ws, a) }) };
    });
  });

  // ---------- today, profile, notifications, usage, privacy ----------
  app.get('/api/today', W, (req) => tx(req, async (db) => {
    const w = await one(db, 'select timezone, kill_switch from workspaces where id = $1', [req.ws]);
    const zone = w.timezone as string;
    const runs = await runSummaries(db, `r.definition = 'listing_launch' and r.status <> 'cancelled' and (r.status <> 'completed' or r.updated_at > now() - interval '7 days')`);
    // Most urgent first: something failed, then something to approve, then something to confirm. Oldest wait first within each.
    const rank: Record<string, number> = { needs_attention: 0, needs_review: 1, needs_input: 2 };
    const needsYou = runs.filter((r) => r.status in rank).sort((a, b) => rank[a.status] - rank[b.status] || new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime());
    const g = (s: string[]) => runs.filter((r) => s.includes(r.status));

    const days = await many(db, `with b as (select date_trunc('week', now() at time zone $1)::date as mon)
      select to_char(d, 'YYYY-MM-DD') as date, to_char(d, 'Dy') as label, (d::date = (now() at time zone $1)::date) as "isToday",
        (select count(*)::int from deliveries where status = 'confirmed' and (confirmed_at at time zone $1)::date = d::date) as published,
        (select count(*)::int from deliveries where status = 'scheduled' and (due_at at time zone $1)::date = d::date) as scheduled
      from b, generate_series(b.mon::timestamp, b.mon + interval '6 days', interval '1 day') d order by d`, [zone]);
    const last = await one(db, `select count(*)::int as n from deliveries where status = 'confirmed'
      and (confirmed_at at time zone $1)::date >= date_trunc('week', now() at time zone $1)::date - 7
      and (confirmed_at at time zone $1)::date < date_trunc('week', now() at time zone $1)::date`, [zone]);
    const upcoming = await many(db, `select d.id, d.run_id as "runId", d.due_at as "dueAt", d.hold_reason as hold, p.slot, p.kind, l.title as "listingTitle",
        (select a.object_key from assets a where a.id = p.asset_ids[1]) as image_key
      from deliveries d join post_versions p on p.id = d.post_version_id join workflow_runs r on r.id = d.run_id left join listings l on l.id = r.listing_id
      where d.status = 'scheduled' and d.publisher_owner = 'new' order by d.due_at limit 6`);
    const conn = await one(db, `select handle, state, can_publish, provider from connections where state <> 'revoked' order by (state = 'active' and can_publish) desc, created_at limit 1`);
    const policy = await one(db, `select paused, mode from workflow_policies where workflow = 'listing_launch'`);
    const held = await one(db, `select count(*)::int as n from deliveries where status = 'scheduled' and hold_reason is not null and publisher_owner = 'new'`);
    const listings = await many(db, `select l.id, l.title, l.status,
        (select json_build_object('id', r.id, 'status', r.status, 'paused', r.paused) from workflow_runs r
          where r.listing_id = l.id and r.definition = 'listing_launch' and r.status <> 'cancelled' order by r.created_at desc limit 1) as run
      from listings l where l.status <> 'archived' order by l.updated_at desc limit 12`);
    const total = await one(db, `select count(*)::int as n from listings where status <> 'archived'`);
    const cover = await covers(db, [...runs.map((r) => r.listing_id), ...listings.map((l) => l.id)]);
    const withCover = (rs: any[]) => rs.map((r) => ({ ...r, cover: cover.get(r.listing_id) ?? null }));
    return {
      timezone: zone, needsYou: withCover(needsYou), running: withCover(g(['running', 'scheduled'])), done: withCover(g(['completed'])),
      week: { days, publishedThisWeek: days.reduce((n, d) => n + d.published, 0), scheduledThisWeek: days.reduce((n, d) => n + d.scheduled, 0), publishedLastWeek: last.n },
      upcoming: await Promise.all(upcoming.map(async ({ image_key, ...u }) => ({ ...u, dueLocal: toLocal(u.dueAt, zone), image: image_key ? await storage.signedUrl(image_key, 3600) : null }))),
      setup: { listings: total.n, connection: conn ? { handle: conn.handle, state: conn.state, canPublish: conn.can_publish, simulated: conn.provider === 'sandbox' } : null,
        publishingPaused: Boolean(policy?.paused) || policy?.mode !== 'approve', killSwitch: w.kill_switch, held: held.n },
      listings: listings.map((l) => ({ ...l, cover: cover.get(l.id) ?? null })),
    };
  }));
  app.get('/api/profile', W, (req) => tx(req, async (db) => {
    const w = await one(db, 'select timezone from workspaces where id = $1', [req.ws]);
    const conn = await one(db, `select * from connections where state = 'active' order by created_at limit 1`);
    const mine = await many(db, `select d.id, d.status, d.due_at, d.permalink, d.provider_media_id, d.run_id, d.stats, p.caption, p.kind, p.asset_ids
      from deliveries d join post_versions p on p.id = d.post_version_id where d.status in ('scheduled','publishing','unknown','confirmed') order by d.due_at desc limit 60`);
    const keys = await many(db, 'select id, object_key from assets where id = any($1)', [mine.map((m) => m.asset_ids[0]).filter(Boolean)]);
    const img = async (assetId?: string) => { const k = keys.find((x) => x.id === assetId); return k ? storage.signedUrl(k.object_key, 3600) : null; };
    const tiles = await Promise.all(mine.map(async (m) => ({ id: m.id, state: m.status === 'confirmed' ? 'published' : 'planned', at: m.due_at, atLocal: toLocal(m.due_at, w.timezone), image: m.kind === 'reel' ? null : await img(m.asset_ids[0]), video: m.kind === 'reel' ? await img(m.asset_ids[0]) : null, caption: m.kind === 'story' ? '' : m.caption, kind: m.kind, permalink: m.permalink, runId: m.run_id, stats: m.stats ?? null })));
    let synced = false;
    if (conn?.can_read) {
      try {
        const known = new Set(mine.map((m) => m.provider_media_id).filter(Boolean));
        for (const m of await adapterFor(conn.provider).recentMedia(toProviderConnection(conn), 24)) {
          if (!known.has(m.id)) tiles.push({ id: m.id, state: 'published', at: m.timestamp as any, atLocal: toLocal(m.timestamp, w.timezone), image: m.imageUrl ?? null, video: null, caption: m.caption ?? '', kind: 'photo', permalink: m.permalink, runId: null as any, stats: typeof m.likes === 'number' ? { likes: m.likes, comments: m.comments ?? null, partial: true } : null });
        }
        synced = true;
      } catch { /* show our own records and say the account could not be read */ }
    }
    tiles.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return { account: conn ? connView(conn) : null, synced, timezone: w.timezone, tiles, showings: await showingsBetween(db, w.timezone) };
  }));
  app.get('/api/notifications', W, (req) => tx(req, (db) => many(db, `select id, kind, title, body, link, state, created_at from notifications
    where kind <> 'digest_sent' and ($1 or state <> 'cleared') order by created_at desc limit $2`, [(req.query as any).all === '1', (req.query as any).all === '1' ? 200 : 50])));
  app.post('/api/notifications/read-all', W, async (req) => { await tx(req, (db) => db.query(`update notifications set state = 'read' where state = 'unread'`)); return { ok: true }; });
  // What happened in this workspace and who did it. Read-only.
  app.get('/api/activity', W, (req) => tx(req, (db) => many(db, `select a.id, a.actor_type, a.action, a.subject, a.created_at, u.name as actor_name
    from audit_events a left join users u on a.actor_type = 'user' and u.id::text = a.actor_id order by a.id desc limit 100`)));
  app.post('/api/notifications/:id/read', W, async (req) => { await tx(req, (db) => db.query(`update notifications set state = 'read' where id = $1 and state = 'unread'`, [id(req)])); return { ok: true }; });
  app.get('/api/usage', W, (req) => tx(req, async (db) => {
    const byKind = await many(db, `select kind, sum(units)::float as units, sum(cost_usd)::float as cost from usage_entries where created_at >= date_trunc('month', now()) group by kind order by cost desc`);
    const posts = await one(db, `select count(*)::int as n from deliveries where status = 'confirmed' and confirmed_at >= date_trunc('month', now())`);
    return { month: new Date().toISOString().slice(0, 7), totalUsd: byKind.reduce((s, k) => s + k.cost, 0), postsPublished: posts.n, byKind };
  }));
  app.get('/api/privacy/requests', W, (req) => tx(req, (db) => many(db, 'select id, kind, status, created_at, completed_at from privacy_requests order by created_at desc')));
  app.post('/api/privacy/requests', W, async (req) => {
    const b = z.object({ kind: z.enum(['export', 'delete']) }).parse(req.body);
    if (req.role !== 'owner') throw new HttpError(403, 'Only the workspace owner can request this.');
    return tx(req, async (db) => {
      const open = await one(db, `select id from privacy_requests where kind = $1 and status <> 'completed'`, [b.kind]);
      if (open) throw new HttpError(409, 'A request of this kind is already open.');
      const r = await one(db, 'insert into privacy_requests(workspace_id, kind, requested_by) values ($1,$2,$3) returning id, kind, status, created_at', [req.ws, b.kind, req.userId]);
      await audit(db, req.ws, { type: 'user', id: req.userId }, `privacy.${b.kind}_requested`, r.id);
      return r;
    });
  });

  // ---------- event stream ----------
  app.get('/api/events', W, async (req, reply) => {
    let cursor = Number(req.headers['last-event-id'] ?? (req.query as any).cursor ?? 0) || 0;
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    if (!cursor) cursor = (await tx(req, (db) => one(db, 'select coalesce(max(id),0) as id from run_events')))!.id;
    reply.raw.write(`retry: 2000\n: connected\n\n`);
    let busy = false, again = false;
    const flush = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try {
        do {
          again = false;
          const rows = await withWorkspace(req.ws, (db) => many(db, 'select id, kind, run_id, thread_id, payload, created_at from run_events where id > $1 order by id limit 200', [cursor]));
          for (const e of rows) { reply.raw.write(`id: ${e.id}\nevent: ${e.kind}\ndata: ${JSON.stringify({ runId: e.run_id, threadId: e.thread_id, ...e.payload, at: e.created_at })}\n\n`); cursor = e.id; }
        } while (again);
      } catch { /* the client reconnects with its last id */ } finally { busy = false; }
    };
    const unsubscribe = subscribe(req.ws, flush);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    req.raw.on('close', () => { clearInterval(ping); unsubscribe(); });
    await flush();
    return reply;
  });

  // ---------- media, sandbox, static ----------
  app.get('/media/*', async (req, reply) => {
    const key = (req.params as any)['*'] as string, q = req.query as Record<string, string>;
    if (config.storageDriver !== 'local' || !verifyLocalMediaUrl(key, q.exp ?? '', q.sig ?? '')) return reply.code(403).send({ error: 'This link has expired.' });
    const type = key.endsWith('.mp4') ? 'video/mp4' : key.endsWith('.mov') ? 'video/quicktime' : 'image/jpeg';
    try { return reply.header('content-type', type).header('cache-control', 'private, max-age=300').send(await storage.get(key)); }
    catch { return reply.code(404).send({ error: 'Not found.' }); }
  });
  app.get('/sandbox/p/:id', async (req, reply) => {
    if (config.providerMode !== 'sandbox') return reply.code(404).send();
    const m = await one(ownerPool, `select * from sandbox_media where id = $1 and status = 'PUBLISHED'`, [String((req.params as any).id).replace('media_', 'container_')]);
    if (!m) return reply.code(404).send('Not found');
    const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
    return reply.type('text/html').send(`<!doctype html><meta charset="utf-8"><title>Sandbox post</title><body style="font:16px system-ui;max-width:480px;margin:40px auto;padding:0 16px"><p><b>Simulated Instagram post</b> on ${esc(m.account_id)}<br><small>${new Date(m.published_at).toISOString()}</small></p><p style="white-space:pre-wrap">${esc(m.caption ?? '')}</p></body>`);
  });
  registerGrowthRoutes(app, { W, tx, id });
  registerShellRoutes(app, { W, tx });
  registerClientRoutes(app, { W, A: { preHandler: authed }, tx, id });
  app.get('/health', async () => ({ ok: true }));
  // The embedded design editor (Forme) is served from this origin, with its fonts and art at /art.
  const forme = resolve(ROOT, 'apps/forme/dist');
  if (existsSync(forme)) {
    await app.register(fastifyStatic, { root: forme, prefix: '/forme/', decorateReply: false });
    await app.register(fastifyStatic, { root: resolve(forme, 'art'), prefix: '/art/', decorateReply: false });
  }
  // The new app shell is served beside the current one, under /crm/, until every screen has moved over.
  const shell = resolve(ROOT, 'apps/crm/dist');
  if (existsSync(shell)) { await app.register(fastifyStatic, { root: shell, prefix: '/crm/', decorateReply: false }); app.get('/crm', (_req, reply) => reply.redirect('/crm/')); }
  const dist = resolve(ROOT, 'apps/web/dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found.' }) : reply.sendFile('index.html')));
  }
  // ---------- MCP: outside assistants, by personal token ----------
  app.post('/mcp', async (req, reply) => {
    let who;
    try { who = await authenticate(req.headers.authorization); }
    catch (e: any) { return reply.code(e?.status ?? 401).header('www-authenticate', 'Bearer').send({ jsonrpc: '2.0', id: null, error: { code: -32001, message: String(e?.message ?? 'Unauthorized') } }); }
    const body = req.body as any;
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.slice(0, 20).map((m) => handleMcp(who, m)))).filter((x) => x !== null);
      return out.length ? reply.send(out) : reply.code(202).send();
    }
    const out = await handleMcp(who, body);
    return out === null ? reply.code(202).send() : reply.send(out);
  });
  app.get('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send({ error: 'This server answers POST requests only.' }));
  app.delete('/mcp', async (_req, reply) => reply.code(405).header('allow', 'POST').send({ error: 'This server keeps no sessions.' }));
  app.get('/api/mcp-tokens', W, (req) => tx(req, async (db) => ({ url: `${config.publicBaseUrl}/mcp`, tokens: await listTokens(db, req.userId, req.role === 'owner') })));
  app.post('/api/mcp-tokens', W, (req) => {
    if (req.headers['x-agent-key']) throw new HttpError(403, 'Tokens are made by you, in Settings.');
    return tx(req, (db) => createToken(db, req.ws, req.userId, req.role, req.body));
  });
  app.delete('/api/mcp-tokens/:id', W, async (req) => {
    if (req.headers['x-agent-key']) throw new HttpError(403, 'Tokens are removed by you, in Settings.');
    await tx(req, (db) => revokeToken(db, req.ws, req.userId, req.role, id(req)));
    return { ok: true };
  });
  setAgentTransport(async (userId, ws, method, url, body) => {
    const r = await app.inject({ method, url, headers: { 'x-agent-key': agentKey, 'x-agent-user': userId, 'x-workspace-id': ws }, ...(body !== undefined ? { payload: body as object } : {}) });
    let json: any = null; try { json = r.json(); } catch { /* not JSON */ }
    return { status: r.statusCode, json };
  });
  return app;
}

// One LISTEN connection fans out to every open stream.
const listeners = new Map<string, Set<() => void>>();
let listenClient: pg.Client | null = null;
function subscribe(ws: string, fn: () => void) {
  if (!listeners.has(ws)) listeners.set(ws, new Set());
  listeners.get(ws)!.add(fn);
  return () => listeners.get(ws)?.delete(fn);
}
export async function startListener() {
  const connect = async () => {
    listenClient = new pg.Client({ connectionString: config.appUrl });
    listenClient.on('notification', (n) => listeners.get(n.payload ?? '')?.forEach((fn) => fn()));
    listenClient.on('error', () => setTimeout(connect, 1000));
    await listenClient.connect();
    await listenClient.query('listen ws_events');
    for (const set of listeners.values()) set.forEach((fn) => fn());
  };
  await connect();
}
export async function stopListener() { await listenClient?.end().catch(() => {}); }

if (process.argv[1]?.endsWith('server.ts')) {
  const app = await buildServer();
  await startListener();
  await app.listen({ port: config.port, host: '0.0.0.0' });
  // Single-service deployments run the worker in this process so both share one disk.
  if (process.env.RUN_WORKER_IN_API === '1') { const { startWorker } = await import('./worker.js'); await startWorker(); }
}

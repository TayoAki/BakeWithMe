// The operator's side of the product: who the customers are, what they do, what they cost, and the controls a
// closed beta needs. Nothing here is specific to one industry; what is counted comes from vertical.ts.
// Every query runs as the owner role, across workspaces, and every change is written to admin_events.
import { z } from 'zod';
import { config } from '../config.js';
import { ownerPool } from '../db.js';
import { hashPassword, randomToken, sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { VERTICAL } from './vertical.js';

const rows = async (sql: string, params: unknown[] = []) => (await ownerPool.query(sql, params)).rows as any[];
const row = async (sql: string, params: unknown[] = []) => (await rows(sql, params))[0] ?? null;
const log = (adminId: string, action: string, subject: string | null, details: Record<string, unknown> = {}) =>
  ownerPool.query('insert into admin_events(admin_id, action, subject, details) values ($1,$2,$3,$4)', [adminId, action, subject, details]);

/** Operators are named by email in ADMIN_EMAILS; there is no way to become one from inside the app. */
export async function isAdmin(userId: string) {
  if (!config.adminEmails.length) return false;
  const u = await row('select email from users where id = $1 and disabled_at is null', [userId]);
  return Boolean(u && config.adminEmails.includes(String(u.email).toLowerCase()));
}

// ---------- sign-up control ----------
export type SignupMode = 'open' | 'invite' | 'closed';
export async function signupMode(): Promise<SignupMode> {
  const s = await row(`select value from app_settings where key = 'signup_mode'`);
  return (['open', 'invite', 'closed'] as const).find((m) => m === s?.value) ?? 'open';
}
export async function setSignupMode(adminId: string, mode: SignupMode) {
  await ownerPool.query(`insert into app_settings(key, value) values ('signup_mode', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(mode)]);
  await log(adminId, 'signup_mode.set', null, { mode });
  return { mode };
}
/** Called before an account is created. Takes one use of the code when codes are required. */
export async function admitSignup(code: string | undefined): Promise<string | null> {
  const mode = await signupMode();
  if (mode === 'open') return null;
  if (mode === 'closed') throw new HttpError(403, 'Sign-up is closed for now.');
  const clean = String(code ?? '').trim().toUpperCase();
  if (!clean) throw new HttpError(403, 'Enter your invite code to create an account.');
  const used = await row(`update invite_codes set uses = uses + 1 where code = $1 and not disabled and (expires_at is null or expires_at > now()) and uses < max_uses returning code`, [clean]);
  if (!used) throw new HttpError(403, 'That invite code is not valid, has expired or has been used up.');
  return used.code as string;
}
/** Gives a use back when the account could not be created after all. */
export const returnInvite = (code: string | null) => (code ? ownerPool.query('update invite_codes set uses = greatest(uses - 1, 0) where code = $1', [code]) : Promise.resolve());

const inviteSchema = z.object({ note: z.string().trim().max(120).default(''), maxUses: z.number().int().min(1).max(10000).default(1), expiresInDays: z.number().int().min(1).max(365).nullish(), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,40}$/).optional() });
export async function createInvite(adminId: string, raw: unknown) {
  const b = inviteSchema.parse(raw), code = b.code ?? `${VERTICAL.product.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase()}-${randomToken().replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()}`;
  if (await row('select 1 from invite_codes where code = $1', [code])) throw new HttpError(409, 'That code already exists.');
  await ownerPool.query(`insert into invite_codes(code, note, max_uses, expires_at, created_by) values ($1,$2,$3, case when $4::int is null then null else now() + make_interval(days => $4::int) end, $5)`, [code, b.note, b.maxUses, b.expiresInDays ?? null, adminId]);
  await log(adminId, 'invite.created', code, { maxUses: b.maxUses });
  return { code };
}
export const listInvites = () => rows(`select i.code, i.note, i.max_uses as "maxUses", i.uses, i.expires_at as "expiresAt", i.disabled, i.created_at as "createdAt",
  (not i.disabled and (i.expires_at is null or i.expires_at > now()) and i.uses < i.max_uses) as usable,
  coalesce((select json_agg(json_build_object('email', u.email, 'at', u.created_at) order by u.created_at) from users u where u.invite_code = i.code), '[]') as "usedBy"
  from invite_codes i order by i.created_at desc limit 300`);
export async function setInviteDisabled(adminId: string, code: string, disabled: boolean) {
  const r = await row('update invite_codes set disabled = $2 where code = $1 returning code', [code.toUpperCase(), disabled]);
  if (!r) throw new HttpError(404, 'Invite code not found.');
  await log(adminId, disabled ? 'invite.disabled' : 'invite.enabled', r.code);
  return { ok: true };
}

// ---------- password reset ----------
/** A link the operator sends to the person themselves; it works once, for a day. */
export async function createResetLink(adminId: string, userId: string) {
  const u = await row('select id, email from users where id = $1', [userId]);
  if (!u) throw new HttpError(404, 'User not found.');
  const token = randomToken();
  await ownerPool.query(`insert into password_resets(token_hash, user_id, expires_at, created_by) values ($1,$2, now() + interval '24 hours', $3)`, [sha256(token), userId, adminId]);
  await log(adminId, 'user.reset_link', userId);
  return { link: `${config.publicBaseUrl}/reset?token=${token}`, email: u.email as string, expiresInHours: 24 };
}
export async function usePasswordReset(token: string, password: string) {
  const r = await row(`update password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id`, [sha256(token)]);
  if (!r) throw new HttpError(400, 'This reset link is not valid any more. Ask for a new one.');
  await ownerPool.query('update users set password_hash = $2 where id = $1', [r.user_id, hashPassword(password)]);
  await ownerPool.query('delete from sessions where user_id = $1', [r.user_id]);
  return { ok: true };
}

// ---------- people and workspaces ----------
export const listUsers = () => rows(`select u.id, u.email, u.name, u.created_at as "createdAt", u.last_seen_at as "lastSeenAt", u.disabled_at as "disabledAt", u.invite_code as "inviteCode",
  coalesce((select json_agg(json_build_object('id', w.id, 'name', w.name, 'role', m.role) order by m.created_at) from members m join workspaces w on w.id = m.workspace_id where m.user_id = u.id), '[]') as workspaces
  from users u order by u.created_at desc limit 2000`);

export async function setUserDisabled(adminId: string, userId: string, disabled: boolean) {
  if (disabled && userId === adminId) throw new HttpError(422, 'You cannot disable your own account.');
  const u = await row(`update users set disabled_at = case when $2 then coalesce(disabled_at, now()) else null end where id = $1 returning id`, [userId, disabled]);
  if (!u) throw new HttpError(404, 'User not found.');
  if (disabled) await ownerPool.query('delete from sessions where user_id = $1', [userId]);
  await log(adminId, disabled ? 'user.disabled' : 'user.enabled', userId);
  return { ok: true };
}

/** One query per counter, merged by workspace, so a new counter in vertical.ts needs no change here. */
async function counters() {
  const out = new Map<string, Record<string, number>>();
  await Promise.all(VERTICAL.counters.map(async (c) => { for (const r of await rows(c.sql)) { const m = out.get(r.workspace_id) ?? {}; m[c.key] = Number(r.n); out.set(r.workspace_id, m); } }));
  return out;
}
export async function listWorkspaces() {
  const [ws, counts, conn] = await Promise.all([
    rows(`select w.id, w.name, w.region, w.timezone, w.created_at as "createdAt", w.suspended_at as "suspendedAt", w.kill_switch as "publishingPaused", w.admin_note as note,
      w.brand->>'displayName' as "displayName", w.brand->>'brokerage' as company,
      (select count(*)::int from members m where m.workspace_id = w.id) as members,
      (select u.email from members m join users u on u.id = m.user_id where m.workspace_id = w.id and m.role = 'owner' order by m.created_at limit 1) as owner,
      (select max(a.created_at) from audit_events a where a.workspace_id = w.id and a.actor_type = 'user') as "lastActiveAt",
      coalesce((select sum(cost_usd) from usage_entries e where e.workspace_id = w.id and e.created_at > now() - interval '30 days'), 0)::float as "cost30",
      coalesce((select sum(cost_usd) from usage_entries e where e.workspace_id = w.id), 0)::float as "costAll"
      from workspaces w order by w.created_at desc limit 2000`),
    counters(), rows(VERTICAL.connection)]);
  const label = new Map(conn.map((c) => [c.workspace_id, c.label as string]));
  return ws.map((w) => ({ ...w, connection: label.get(w.id) ?? null, counts: Object.fromEntries(VERTICAL.counters.map((c) => [c.key, counts.get(w.id)?.[c.key] ?? 0])) }));
}

export async function workspaceDetail(workspaceId: string) {
  const w = (await listWorkspaces()).find((x) => x.id === workspaceId);
  if (!w) throw new HttpError(404, 'Workspace not found.');
  const [members, cost, daily, recent, bugs] = await Promise.all([
    rows(`select u.id, u.email, u.name, m.role, u.last_seen_at as "lastSeenAt", u.disabled_at as "disabledAt" from members m join users u on u.id = m.user_id where m.workspace_id = $1 order by m.created_at`, [workspaceId]),
    rows(`select kind, stage, count(*)::int as calls, sum(units)::float as units, sum(cost_usd)::float as cost from usage_entries where workspace_id = $1 group by 1, 2 order by 5 desc limit 40`, [workspaceId]),
    rows(`select to_char(d, 'YYYY-MM-DD') as day, coalesce((select sum(cost_usd) from usage_entries e where e.workspace_id = $1 and e.created_at >= d and e.created_at < d + interval '1 day'), 0)::float as cost
      from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d order by d`, [workspaceId]),
    rows(`select action, actor_type as "actorType", created_at as at from audit_events where workspace_id = $1 order by id desc limit 25`, [workspaceId]),
    rows(`select id, message, page, status, created_at as "createdAt" from bug_reports where workspace_id = $1 order by created_at desc limit 20`, [workspaceId]),
  ]);
  return { workspace: w, members, cost: cost.map((c) => ({ ...c, label: VERTICAL.costKinds[c.kind] ?? c.kind })), daily, recent, bugs, counters: VERTICAL.counters.map((c) => ({ key: c.key, label: c.label, n: w.counts[c.key] })) };
}

/** Suspending locks everyone out of the workspace and stops its publishing; lifting it restores both. */
export async function setWorkspaceSuspended(adminId: string, workspaceId: string, suspended: boolean, note?: string) {
  const w = await row(`update workspaces set suspended_at = case when $2 then coalesce(suspended_at, now()) else null end, kill_switch = $2, admin_note = coalesce($3, admin_note) where id = $1 returning id`, [workspaceId, suspended, note?.trim() || null]);
  if (!w) throw new HttpError(404, 'Workspace not found.');
  await ownerPool.query(`insert into audit_events(workspace_id, actor_type, actor_id, action, subject, details) values ($1::uuid,'operator',$2,$3,$1::text,$4)`, [workspaceId, adminId, suspended ? 'workspace.suspended' : 'workspace.unsuspended', { note: note ?? null }]);
  await log(adminId, suspended ? 'workspace.suspended' : 'workspace.unsuspended', workspaceId, { note: note ?? null });
  return { ok: true };
}

// ---------- the overview ----------
export async function overview() {
  const [totals, weekly, kinds, daily, top, funnel] = await Promise.all([
    row(`select (select count(*)::int from users) as users, (select count(*)::int from users where disabled_at is not null) as "usersDisabled",
      (select count(*)::int from users where created_at > now() - interval '7 days') as "signups7",
      (select count(*)::int from users where last_seen_at > now() - interval '7 days') as "usersActive7",
      (select count(*)::int from workspaces) as workspaces, (select count(*)::int from workspaces where suspended_at is not null) as "workspacesSuspended",
      (select count(distinct workspace_id)::int from audit_events where actor_type = 'user' and created_at > now() - interval '7 days') as "workspacesActive7",
      (select count(distinct workspace_id)::int from audit_events where actor_type = 'user' and created_at > now() - interval '30 days') as "workspacesActive30",
      coalesce((select sum(cost_usd) from usage_entries where created_at > now() - interval '30 days'), 0)::float as "cost30",
      coalesce((select sum(cost_usd) from usage_entries where created_at > now() - interval '7 days'), 0)::float as "cost7",
      coalesce((select sum(cost_usd) from usage_entries), 0)::float as "costAll",
      (select count(*)::int from bug_reports where status in ('new','seen')) as "bugsOpen"`),
    rows(`select to_char(d, 'YYYY-MM-DD') as week, (select count(*)::int from users u where u.created_at >= d and u.created_at < d + interval '7 days') as signups
      from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '7 days') d order by d`),
    rows(`select kind, count(*)::int as calls, sum(cost_usd)::float as cost from usage_entries where created_at > now() - interval '30 days' group by 1 order by 3 desc`),
    rows(`select to_char(d, 'YYYY-MM-DD') as day, coalesce((select sum(cost_usd) from usage_entries e where e.created_at >= d and e.created_at < d + interval '1 day'), 0)::float as cost
      from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d order by d`),
    rows(`select w.id, w.name, sum(e.cost_usd)::float as cost, count(*)::int as calls from usage_entries e join workspaces w on w.id = e.workspace_id where e.created_at > now() - interval '30 days' group by 1, 2 order by 3 desc limit 8`),
    Promise.all(VERTICAL.funnel.map(async (s) => ({ key: s.key, label: s.label, n: Number((await row(`select count(distinct workspace_id)::int as n from (${s.sql}) q`)).n) }))),
  ]);
  return { product: VERTICAL.product, signupMode: await signupMode(), totals: { ...totals, costPerActive30: totals.workspacesActive30 ? totals.cost30 / totals.workspacesActive30 : 0 },
    weekly, funnel, daily, top, costKinds: kinds.map((k) => ({ ...k, label: VERTICAL.costKinds[k.kind] ?? k.kind })), counters: VERTICAL.counters.map(({ key, label }) => ({ key, label })) };
}

// ---------- bug reports ----------
export const listBugs = (all: boolean) => rows(`select b.id, b.message, b.page, b.status, b.operator_note as note, b.created_at as "createdAt", w.id as "workspaceId", w.name as workspace, u.email as reporter,
  (b.screenshot_key is not null) as "hasScreenshot" from bug_reports b join workspaces w on w.id = b.workspace_id left join users u on u.id = b.user_id
  where $1 or b.status in ('new','seen') order by b.created_at desc limit 300`, [all]);
export async function setBug(adminId: string, bugId: string, raw: unknown) {
  const b = z.object({ status: z.enum(['new', 'seen', 'fixed', 'closed']), note: z.string().trim().max(1000).optional() }).parse(raw);
  const r = await row('update bug_reports set status = $2, operator_note = coalesce($3, operator_note) where id = $1 returning id', [bugId, b.status, b.note || null]);
  if (!r) throw new HttpError(404, 'Report not found.');
  await log(adminId, 'bug.status', bugId, { status: b.status });
  return { ok: true };
}
export const recentAdminEvents = () => rows(`select e.action, e.subject, e.details, e.created_at as at, u.email as admin from admin_events e left join users u on u.id = e.admin_id order by e.id desc limit 60`);

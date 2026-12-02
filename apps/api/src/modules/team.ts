// Team members, roles and permissions. The workspace owner can do everything; everyone else gets the defaults for
// their role, adjusted switch by switch.
import { appPool, audit, many, one, type Db } from '../db.js';
import { config } from '../config.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { emailEnabled, sendEmail } from '../lib/email.js';
import { HttpError } from '../lib/http.js';
import { getMailbox, sendFromMailbox } from '../providers/mailbox.js';

export const TITLES = ['broker_admin', 'team_lead', 'agent', 'coordinator', 'marketing'] as const;
export type Title = (typeof TITLES)[number];
export const TITLE_LABEL: Record<Title, string> = { broker_admin: 'Broker / admin', team_lead: 'Team lead', agent: 'Agent', coordinator: 'Transaction coordinator', marketing: 'Marketing' };
export const PERMS = ['view_transactions', 'manage_tasks', 'upload_documents', 'manage_contacts', 'approve_posts', 'manage_team'] as const;
export type Perm = (typeof PERMS)[number];
export const PERM_LABEL: Record<Perm, string> = {
  view_transactions: 'View transactions', manage_tasks: 'Manage tasks and deadlines', upload_documents: 'Upload transaction documents',
  manage_contacts: 'Manage contacts and follow-ups', approve_posts: 'Approve social posts', manage_team: 'Manage team members',
};
const ALL = Object.fromEntries(PERMS.map((p) => [p, true])) as Record<Perm, boolean>;
const DEFAULTS: Record<Title, Record<Perm, boolean>> = {
  broker_admin: ALL,
  team_lead: { ...ALL, manage_team: false },
  agent: { ...ALL, manage_team: false },
  coordinator: { view_transactions: true, manage_tasks: true, upload_documents: true, manage_contacts: false, approve_posts: false, manage_team: false },
  marketing: { view_transactions: false, manage_tasks: false, upload_documents: false, manage_contacts: false, approve_posts: true, manage_team: false },
};
const resolve = (m: { role: string; title: Title; permissions: Record<string, boolean> }) =>
  m.role === 'owner' ? ALL : (Object.fromEntries(PERMS.map((p) => [p, typeof m.permissions?.[p] === 'boolean' ? m.permissions[p] : DEFAULTS[m.title][p]])) as Record<Perm, boolean>);

export interface Me { userId: string; role: string; title: Title; access: 'all' | 'assigned'; perms: Record<Perm, boolean> }
export async function memberOf(db: Db, userId: string): Promise<Me> {
  const m = await one(db, 'select role, title, access, permissions from members where user_id = $1', [userId]);
  if (!m) throw new HttpError(404, 'Workspace not found.');
  return { userId, role: m.role, title: m.title, access: m.role === 'owner' ? 'all' : m.access, perms: resolve(m) };
}
export async function requirePerm(db: Db, userId: string, perm: Perm): Promise<Me> {
  const me = await memberOf(db, userId);
  if (!me.perms[perm]) throw new HttpError(403, `Your role does not allow this (${PERM_LABEL[perm].toLowerCase()}). Ask a workspace admin.`);
  return me;
}

export async function listTeam(db: Db, userId: string) {
  const me = await memberOf(db, userId);
  const rows = await many(db, `select m.user_id as id, u.name, u.email, m.role, m.title, m.access, m.permissions, m.status, m.created_at as "joinedAt" from members m join users u on u.id = m.user_id order by (m.role = 'owner') desc, m.created_at`);
  const invites = me.perms.manage_team ? await many(db, `select id, email, title, access, expires_at as "expiresAt" from invites where accepted_at is null and expires_at > now() order by created_at desc`) : [];
  return {
    me: { id: userId, canManage: me.perms.manage_team }, titles: TITLES.map((t) => ({ id: t, label: TITLE_LABEL[t], defaults: DEFAULTS[t] })), perms: PERMS.map((p) => ({ id: p, label: PERM_LABEL[p] })),
    members: rows.map((m) => ({ id: m.id, name: m.name, email: me.perms.manage_team || m.id === userId ? m.email : null, owner: m.role === 'owner', title: m.title, titleLabel: TITLE_LABEL[m.title as Title], access: m.role === 'owner' ? 'all' : m.access, status: m.status, perms: resolve(m), joinedAt: m.joinedAt })),
    invites, emailConfigured: emailEnabled() || (await getMailbox(db, userId))?.state === 'active',
  };
}
/** Names for "owner" pickers. Everyone in the workspace can see who is on the team. */
export const teamNames = (db: Db) => many<{ id: string; name: string }>(db, `select m.user_id as id, u.name from members m join users u on u.id = m.user_id where m.status = 'active' order by u.name`);

export async function inviteMember(db: Db, ws: string, userId: string, input: { email: string; title: Exclude<Title, 'broker_admin'>; access: 'all' | 'assigned' }) {
  await requirePerm(db, userId, 'manage_team');
  const email = input.email.trim().toLowerCase();
  if (await one(db, `select 1 from members m join users u on u.id = m.user_id where lower(u.email) = $1 and m.status = 'active'`, [email])) throw new HttpError(409, 'That person is already on the team.');
  await db.query('delete from invites where lower(email) = $1 and accepted_at is null', [email]);
  const token = randomToken(24);
  const inv = await one(db, `insert into invites(workspace_id, email, title, access, token_hash, invited_by, expires_at) values ($1,$2,$3,$4,$5,$6, now() + interval '7 days') returning id`,
    [ws, email, input.title, input.access, sha256(token), userId]);
  const w = await one(db, 'select name from workspaces limit 1');
  const who = await one(appPool, 'select name, email from users where id = $1', [userId]);
  const link = `${config.publicBaseUrl}/invite/${token}`;
  let emailed = false;
  const text = `${who.name} invited you to join ${w.name} as ${TITLE_LABEL[input.title]}.\n\nOpen this link and sign in or create an account with this email address (${email}):\n${link}\n\nThe link works for 7 days.`;
  const subject = `${who.name} invited you to ${w.name} on RealtorOS`;
  // Sent after this transaction's work is decided; a failure leaves the link for the inviter to pass on.
  try { emailed = (await sendFromMailbox(ws, userId, { to: email, subject, text })).sent || (await sendEmail({ to: email, subject, replyTo: who.email, text })); } catch { /* the link is shown to the inviter instead */ }
  await audit(db, ws, { type: 'user', id: userId }, 'member.invited', inv.id, { title: input.title });
  return { id: inv.id as string, link, emailed };
}
export async function cancelInvite(db: Db, ws: string, userId: string, inviteId: string) {
  await requirePerm(db, userId, 'manage_team');
  await db.query('delete from invites where id = $1 and accepted_at is null', [inviteId]);
  await audit(db, ws, { type: 'user', id: userId }, 'member.invite_cancelled', inviteId);
}

export async function updateMember(db: Db, ws: string, actorId: string, memberId: string, input: { title?: Title; access?: 'all' | 'assigned'; permissions?: Record<string, boolean>; status?: 'active' | 'suspended' }) {
  await requirePerm(db, actorId, 'manage_team');
  const m = await one(db, 'select role, title, permissions from members where user_id = $1 for update', [memberId]);
  if (!m) throw new HttpError(404, 'Member not found.');
  if (m.role === 'owner') throw new HttpError(422, 'The workspace owner always has full access.');
  if (memberId === actorId) throw new HttpError(422, 'You cannot change your own role or access. Ask another admin.');
  const title = input.title ?? m.title;
  // Only switches that differ from the role's defaults are stored, so changing the role later behaves as expected.
  const perms: Record<string, boolean> = {};
  const wanted = input.permissions ?? (input.title && input.title !== m.title ? {} : m.permissions);
  for (const p of PERMS) if (typeof wanted?.[p] === 'boolean' && wanted[p] !== DEFAULTS[title as Title][p]) perms[p] = wanted[p];
  await db.query('update members set title = $2, access = coalesce($3, access), permissions = $4, status = coalesce($5, status) where user_id = $1', [memberId, title, input.access ?? null, JSON.stringify(perms), input.status ?? null]);
  await audit(db, ws, { type: 'user', id: actorId }, 'member.updated', memberId, { title, access: input.access, status: input.status, permissions: perms });
}

/** Joins the workspace an invite is for. The signed-in account's email must be the invited one. */
export async function acceptInvite(userId: string, token: string) {
  const ws = (await one(appPool, 'select accept_invite($1, $2) as ws', [sha256(token), userId]))?.ws as string | null;
  if (!ws) throw new HttpError(410, 'This invitation has expired, was already used, or was sent to a different email address than the one you signed in with.');
  return { workspaceId: ws };
}

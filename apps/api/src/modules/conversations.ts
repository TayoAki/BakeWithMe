// Mirrors whole Instagram conversations: every message, in both directions, with its media. This is what lets a
// thread show a reply sent from the Instagram app, and a photo or story reply as what it is. A conversation the
// owner has already answered on Instagram stops waiting here.
import { emit, many, one, ownerPool, withWorkspace } from '../db.js';
import { conversationMessages, conversationShape, listConversations, type MirrorMessage } from '../providers/outstand.js';

const HANDLE = /^[a-z0-9._]{1,40}$/;
export async function syncConversations(ws: string, opts: { handle?: string; max?: number } = {}) {
  const conn = await withWorkspace(ws, (db) => one(db, `select id, account_id, provider from connections where state = 'active' and provider = 'outstand' order by created_at limit 1`));
  if (!conn) return { available: false, conversations: 0, messages: 0, answered: 0, shape: [] as string[] };
  const all = await listConversations(String(conn.account_id), 60);
  const known = new Map((await withWorkspace(ws, (db) => many(db, `select conversation_id, max(sent_at) as at from thread_messages where conversation_id is not null group by 1`))).map((r) => [r.conversation_id as string, new Date(r.at).getTime()]));
  // The name and picture Instagram gives for each person who has messaged.
  await withWorkspace(ws, async (db) => { for (const c of all.filter((x) => HANDLE.test(x.handle) && (x.avatar || x.name))) await db.query(`insert into ig_profiles(workspace_id, handle, display_name, avatar_url) values ($1,$2,$3,$4)
    on conflict (workspace_id, handle) do update set display_name = coalesce(excluded.display_name, ig_profiles.display_name), avatar_url = coalesce(excluded.avatar_url, ig_profiles.avatar_url), updated_at = now()`, [ws, c.handle, c.name, c.avatar]); });
  // Only conversations with something newer than what is already held are read again.
  const todo = all.filter((c) => HANDLE.test(c.handle) && (opts.handle ? c.handle === opts.handle : !known.has(c.id) || !c.lastAt || new Date(c.lastAt).getTime() > (known.get(c.id) ?? 0))).slice(0, opts.max ?? 20);
  let added = 0, answered = 0, shape: string[] = [];
  for (const c of todo) {
    let got: { messages: MirrorMessage[]; shape: string[] };
    try { got = await conversationMessages(c.id, 40); } catch { continue; }
    if (got.shape.length > shape.length) shape = got.shape;
    if (!got.messages.length) continue;
    await withWorkspace(ws, async (db) => {
      for (const m of got.messages) {
        const r = await db.query(`insert into thread_messages(workspace_id, connection_id, handle, body, conversation_id, external_id, direction, attachments, kind, sent_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
          on conflict (workspace_id, external_id) where external_id is not null do update set body = excluded.body, attachments = excluded.attachments, kind = excluded.kind`,
          [ws, conn.id, c.handle, m.body, c.id, m.id, m.direction, JSON.stringify(m.attachments), m.kind, m.at]);
        added += r.rowCount ?? 0;
      }
      // Answered on Instagram itself: whatever was waiting before the owner's latest message is no longer waiting.
      const lastOut = got.messages.filter((m) => m.direction === 'out').map((m) => m.at).sort().pop();
      if (lastOut) answered += (await db.query(`update inbox_items set status = 'dismissed', seen_at = coalesce(seen_at, now()) where kind = 'dm' and lower(from_handle) = $1 and status in ('new','drafted','failed') and received_at < $2`, [c.handle, lastOut])).rowCount ?? 0;
    });
  }
  await withWorkspace(ws, async (db) => { await db.query('update connections set conversations_synced_at = now() where id = $1', [conn.id]); if (added || answered) await emit(db, ws, 'inbox.updated', {}); });
  return { available: true, conversations: todo.length, messages: added, answered, shape, conversationShape: await conversationShape(String(conn.account_id)).catch(() => []) };
}
export async function syncAllConversations() {
  const rows = (await ownerPool.query(`select distinct workspace_id from connections where state = 'active' and provider = 'outstand' and (conversations_synced_at is null or conversations_synced_at < now() - interval '4 minutes') limit 100`)).rows;
  for (const r of rows) await syncConversations(r.workspace_id as string).catch((e) => console.warn(JSON.stringify({ level: 'warn', kind: 'conversation_sync_failed', workspaceId: r.workspace_id, error: String((e as Error)?.message ?? e).slice(0, 200) })));
}

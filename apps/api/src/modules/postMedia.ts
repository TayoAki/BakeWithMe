// A post's own picture, kept for showing beside its comments. Instagram's media links expire and a reel has no
// still, so one frame (or the photo itself, made small) is saved here the first time the post is looked at.
import sharp from 'sharp';
import { many, one, withWorkspace } from '../db.js';
import { storage } from '../lib/storage.js';
import { embedStill, videoFrame } from '../lib/videoFrame.js';
import { postPreview } from '../providers/outstand.js';
import { assertPublicUrl } from './listings.js';

/** The post's own picture, from the address Instagram's API gave for it, asked for plainly. */
async function plainImage(url: string): Promise<Buffer> {
  const res = await fetch(await assertPublicUrl(url), { headers: { accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Instagram's media server answered ${res.status} for the picture.`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20 * 1024 * 1024) throw new Error('The picture is too large to keep.');
  return buf;
}
const key = (ws: string, ref: string) => `ws/${ws}/posts/${ref.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}.jpg`;
/** Reads the post from Instagram and saves a still of it. Returns what is known, fresh or kept. */
export async function ensurePostMedia(ws: string, ref: string, force = false) {
  const cur = await withWorkspace(ws, (db) => one(db, 'select * from post_media where external_ref = $1', [ref]));
  // The playable link is refreshed after a few hours; the saved still never needs to be.
  if (cur && !force && cur.thumb_key && Date.now() - new Date(cur.fetched_at).getTime() < 6 * 3600_000) return cur;
  if (cur && !force && !cur.thumb_key && Date.now() - new Date(cur.fetched_at).getTime() < 20 * 60_000) return cur;
  const conn = await withWorkspace(ws, (db) => one(db, `select c.account_id, c.provider from inbox_items i join connections c on c.id = i.connection_id where i.external_ref = $1 and i.kind = 'comment' limit 1`, [ref]));
  if (!conn || conn.provider !== 'outstand') return cur ?? null;
  const p = await postPreview(String(conn.account_id), ref).catch(() => null);
  if (!p) return cur ?? null;
  let thumb = (cur?.thumb_key as string | null) ?? null, note = '';
  if (!thumb && (p.mediaUrl || p.permalink)) {
    try {
      // The media link the API gives works for a few days. After that, Instagram's own embed of the post is the picture.
      let bytes: Buffer | null = null;
      if (p.mediaUrl) { try { const frame = p.video ? await videoFrame(p.mediaUrl, 20000) : null; bytes = p.video ? (frame ? Buffer.from(frame.split(',')[1], 'base64') : null) : await plainImage(p.mediaUrl); } catch { bytes = null; } }
      if (!bytes && p.permalink) { const shot = await embedStill(p.permalink); bytes = shot ? Buffer.from(shot.split(',')[1], 'base64') : null; }
      if (bytes) { const small = await sharp(bytes).rotate().resize({ width: 480, height: 600, fit: 'cover' }).jpeg({ quality: 78 }).toBuffer(); thumb = key(ws, ref); await storage.put(thumb, small, 'image/jpeg'); }
      else note = 'neither the media link nor the embed gave a picture';
    } catch (e) { note = String((e as Error)?.message ?? e).slice(0, 200); }
    if (note) console.warn(JSON.stringify({ level: 'warn', kind: 'post_still_failed', ref, note }));
  }
  const saved = await withWorkspace(ws, (db) => one(db, `insert into post_media(workspace_id, external_ref, media_url, video, permalink, published_at, thumb_key) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (workspace_id, external_ref) do update set media_url = excluded.media_url, video = excluded.video, permalink = coalesce(excluded.permalink, post_media.permalink), published_at = coalesce(excluded.published_at, post_media.published_at), thumb_key = coalesce(excluded.thumb_key, post_media.thumb_key), fetched_at = now() returning *`,
    [ws, ref, p.mediaUrl, p.video, p.permalink, p.publishedAt, thumb]));
  return saved ? { ...saved, still_note: note } : saved;
}
/** Posts with comments that have no still yet: a few per run, newest comments first. */
export async function fillPostMedia(ws: string, limit = 3) {
  const refs = await withWorkspace(ws, (db) => many(db, `select i.external_ref as ref from inbox_items i where i.kind = 'comment' and i.external_ref is not null and not exists (select 1 from post_media pm where pm.external_ref = i.external_ref) group by 1 order by max(i.received_at) desc limit $1`, [limit]));
  let n = 0;
  for (const r of refs) { try { if (await ensurePostMedia(ws, r.ref as string)) n++; } catch { /* tried again next run */ } }
  return n;
}
export const thumbUrl = async (k: string | null | undefined) => (k ? storage.signedUrl(k, 86400) : null);

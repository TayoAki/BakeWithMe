import { afterAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { appPool, closePools, many, ownerPool, withWorkspace } from '../db.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { storage } from '../lib/storage.js';
import { buildServer } from '../server.js';
import { makeWorkspace } from './helpers.js';

afterAll(closePools);
const multipart = (payload: unknown, file?: { name: string; type: string; body: Buffer }) => {
  const b = 'x-test-boundary';
  const parts: Buffer[] = [Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n`)];
  if (file) parts.push(Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="screenshot"; filename="${file.name}"\r\ncontent-type: ${file.type}\r\n\r\n`), file.body, Buffer.from('\r\n'));
  parts.push(Buffer.from(`--${b}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${b}` };
};

describe('bug reports', () => {
  it('stores a report with its page and screenshot, alerts the operator, and stays inside the workspace', async () => {
    const app = await buildServer();
    const a = await makeWorkspace(), other = await makeWorkspace();
    const token = randomToken();
    await appPool.query(`insert into sessions(token_hash, user_id, expires_at) values ($1,$2, now() + interval '1 day')`, [sha256(token), a.userId]);
    const send = (payload: unknown, file?: Parameters<typeof multipart>[1]) => { const m = multipart(payload, file); return app.inject({ method: 'POST', url: '/api/bug-reports', payload: m.body, cookies: { sid: token }, headers: { 'x-workspace-id': a.ws, 'content-type': m.type } }); };
    const logged: string[] = [];
    const original = console.error; console.error = (line: unknown) => { logged.push(String(line)); };
    try {
      expect((await send({ message: 'hm' })).statusCode).toBe(400);
      expect((await send({ message: 'The approve button did nothing.' }, { name: 'x.png', type: 'image/png', body: Buffer.from('not an image') })).statusCode).toBe(422);
      const png = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#335577' } }).png().toBuffer();
      const ok = await send({ message: 'The approve button did nothing when I clicked it.', page: '/runs/abc/review', context: { viewport: '1440x900', lastError: '/api/x → 409 Stale' } }, { name: 'shot.png', type: 'image/png', body: png });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().reference).toMatch(/^[0-9A-F]{8}$/);
    } finally { console.error = original; }
    expect(logged.some((l) => l.includes('"kind":"bug_report"') && l.includes('/runs/abc/review'))).toBe(true);
    const mine = await withWorkspace(a.ws, (db) => many(db, 'select message, page, context, screenshot_key, status, user_id from bug_reports'));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ page: '/runs/abc/review', status: 'new', user_id: a.userId, context: { viewport: '1440x900' } });
    const meta = await sharp(await storage.get(mine[0].screenshot_key)).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 1800 });
    expect(await withWorkspace(other.ws, (db) => many(db, 'select id from bug_reports'))).toEqual([]);
    // The app role files reports but cannot change or delete them.
    await expect(withWorkspace(a.ws, (db) => db.query(`update bug_reports set status = 'fixed'`))).rejects.toThrow(/permission denied/);
    expect((await ownerPool.query(`select count(*)::int as n from bug_reports where workspace_id = $1`, [a.ws])).rows[0].n).toBe(1);
    await app.close();
  });
});

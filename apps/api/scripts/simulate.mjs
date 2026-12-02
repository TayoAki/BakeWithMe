// Beta-readiness simulation: N agents each walk the plan's workflows through the real HTTP API.
// Usage: node scripts/simulate.mjs [users=100] [concurrency=10] [baseUrl=http://localhost:4100]
// The server must run with PROVIDER_MODE=sandbox, RUN_WORKER_IN_API=1 and ALLOW_PRIVATE_FETCH=1.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

const USERS = Number(process.argv[2] ?? 100), CONC = Number(process.argv[3] ?? 10), BASE = process.argv[4] ?? 'http://localhost:4100';
const OUT = process.argv[5] ?? '/tmp/sim-results.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const photos = await Promise.all([0, 1, 2].map((i) => sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 60 + i * 70, g: 120, b: 150 - i * 30 } } }).jpeg().toBuffer()));

// A tiny listing site for the "import by link" and "listing changed" workflows.
const prices = new Map();
const site = createServer((req, res) => {
  if (req.url.endsWith('.jpg')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(photos[Number(req.url.at(-5)) % 3]); }
  const id = req.url.split('/').pop();
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<html><head><title>${id} Sim Lane, Dallas TX | 4 beds 3 baths | $${(prices.get(id) ?? 910000).toLocaleString('en-US')}</title><meta property="og:image" content="/p0.jpg"><meta property="og:image" content="/p1.jpg"><meta property="og:image" content="/p2.jpg"><meta property="og:description" content="2,400 sq ft with a pool."></head></html>`);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}`;

const results = [];   // { user, flow, step, ok, ms, error }
const lat = [];       // { path, ms, status }
function client() {
  let cookie = '', ws = null;
  const call = async (method, path, body, opts = {}) => {
    const headers = { ...(cookie ? { cookie } : {}), ...(ws && !opts.noWs ? { 'x-workspace-id': opts.ws ?? ws } : {}) };
    let payload;
    if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const t = Date.now();
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    const ms = Date.now() - t;
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* html */ }
    lat.push({ path: `${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/\?.*/, '').replace(/\/p\/[a-z0-9-]+/, '/p/:slug').replace(/\/tour\/.+/, '/tour/:token')}`, ms, status: res.status });
    if (opts.raw) return { status: res.status, json, text };
    if (res.status >= 400) { const e = new Error(`${res.status} ${json?.error ?? text.slice(0, 120)}`); e.status = res.status; throw e; }
    return json;
  };
  return { call, setWs: (id) => { ws = id; }, get ws() { return ws; } };
}
const localIn = (zone, plusMin) => { const d = new Date(Date.now() + plusMin * 60000); const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const form = (name, buf, filename, type) => { const f = new FormData(); f.append(name, new Blob([buf], { type }), filename); return f; };

async function agent(n) {
  const c = client(), tag = `${Date.now().toString(36)}${n}`, S = {};
  const step = async (flow, name, fn) => {
    const t = Date.now();
    try { const v = await fn(); results.push({ user: n, flow, step: name, ok: true, ms: Date.now() - t }); return v; }
    catch (e) { results.push({ user: n, flow, step: name, ok: false, ms: Date.now() - t, error: String(e.message).slice(0, 220) }); return null; }
  };
  const need = (v, msg) => { if (!v) throw new Error(msg); return v; };
  const imports = n % 10 === 0, team = n % 5 === 0, guide = n % 3 === 0, reel = n % 4 === 0;

  // F01 workspace
  await step('F01', 'sign up', () => c.call('POST', '/api/auth/signup', { email: `sim${tag}@example.com`, password: 'simulated-pass-1', name: `Agent ${n}` }));
  await step('F01', 'create workspace', async () => { const r = await c.call('POST', '/api/workspaces', { name: `Sim ${n}`, timezone: 'America/New_York', brand: { displayName: `Agent ${n} Homes`, color: '#1f3a34' } }); c.setWs(r.id); });
  if (!c.ws) return;
  await step('F01', 'load workspace', async () => need((await c.call('GET', '/api/workspace')).workspace?.id, 'no workspace'));
  // F02 provider
  S.conn = await step('F02', 'connect Instagram (simulated)', () => c.call('POST', '/api/connections/sandbox', { handle: `sim.agent${tag}`.slice(0, 30) }));
  await step('F02', 'verify connection', async () => need((await c.call('POST', `/api/connections/${S.conn.id}/verify`)).canPublish, 'cannot publish'));
  // F04 listing
  S.listing = await step('F04', imports ? 'import listing by link' : 'add listing by hand', async () => {
    if (imports) { prices.set(`L${tag}`, 910000); const r = await c.call('POST', '/api/listings', { url: `${SITE}/listing/L${tag}` }); need(r.photos === 3, `imported ${r.photos} photos`); return r.listingId; }
    return (await c.call('POST', '/api/listings', { address: `${100 + n} Sim Street`, city: 'Atlanta', state: 'GA', zip: '30324', price: 500000 + n * 1000, beds: 3, baths: 2, sqft: 1800, description: 'A bright home near the park.' })).listingId;
  });
  if (!S.listing) return;
  if (!imports) await step('F04', 'upload photos', async () => { const f = new FormData(); photos.forEach((b, i) => f.append('photos', new Blob([b], { type: 'image/jpeg' }), `p${i}.jpg`)); need((await c.call('POST', `/api/listings/${S.listing}/photos`, f)).added === 3, 'photos missing'); });
  await step('F04', 'confirm facts and photo rights', () => c.call('POST', `/api/listings/${S.listing}/verify`, { rightsConfirmed: true }));
  // F03 chat
  await step('F03', 'ask Shebly what needs me', async () => { const th = await c.call('POST', '/api/threads', {}); const m = await c.call('POST', `/api/threads/${th.id}/messages`, { text: 'What needs me?' }); need(m.content?.length > 5, 'empty reply'); S.thread = th.id; });
  // F05 drafts
  S.run = await step('F05', 'launch the listing', async () => (await c.call('POST', '/api/runs', { listingId: S.listing })).runId);
  if (!S.run) return;
  const detail = await step('F05', 'three posts and a story drafted and rendered', async () => {
    for (let i = 0; i < 150; i++) { const d = await c.call('GET', `/api/runs/${S.run}`); if (d.run.status === 'needs_review') { need(d.posts.length === 4 && d.posts[3].kind === 'story' && d.posts.every((p) => p.images.length > 0 && p.caption.length > 20), 'posts incomplete'); return d; } if (d.run.status === 'needs_attention') throw new Error(`run failed: ${d.steps.find((s) => s.error)?.error}`); await sleep(2000); }
    throw new Error('drafts not ready after 5 minutes');
  });
  if (!detail) return;
  await step('F05', 'edit a caption', async () => { const p = detail.posts[0]; await c.call('PATCH', `/api/posts/${p.id}`, { expectedVersion: p.version, caption: `${p.caption} Message me for details.` }); });
  await step('F05', 'open a post design', async () => need((await c.call('GET', `/api/posts/${(await c.call('GET', `/api/runs/${S.run}`)).posts[1].id}/design`)).design?.pages?.length, 'no design'));
  if (reel) await step('F05', 'add an uploaded video as a Reel', async () => {
    const f = form('video', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4096, n)]), 'tour.mp4', 'video/mp4'); f.append('rightsConfirmed', 'true');
    await c.call('POST', `/api/campaigns/${detail.run.campaignId}/reel`, f);
    const d = await c.call('GET', `/api/runs/${S.run}`); need(d.posts.length === 5 && d.posts[4].video, 'reel missing'); S.reel = true;
  });
  const expected = S.reel ? 5 : 4;
  // F23 pause and resume
  await step('F23', 'pause and resume the run', async () => { await c.call('POST', `/api/runs/${S.run}/pause`); await c.call('POST', `/api/runs/${S.run}/resume`); });
  // F06 approve
  await step('F06', 'approve and schedule the batch', async () => { const d = await c.call('GET', `/api/runs/${S.run}`); const r = await c.call('POST', `/api/campaigns/${d.run.campaignId}/approve`, { connectionId: S.conn.id, zone: 'America/New_York', items: d.posts.map((p, i) => ({ postVersionId: p.id, version: p.version, scheduledLocal: localIn('America/New_York', 2 + i) })) }); need(r.scheduled, 'not scheduled'); });
  await step('F08', 'profile preview shows planned posts', async () => need((await c.call('GET', '/api/profile')).tiles.filter((t) => t.state === 'planned').length >= 1, 'no planned tiles'));

  // Everything below runs while the posts wait for their time.
  await step('F09', 'messages and comments arrive', async () => { const r = await c.call('POST', '/api/inbox/simulate', {}); need(r.added >= 1, 'nothing arrived'); });
  const inbox = await step('F09', 'inbox is sorted with drafts', async () => { const d = await c.call('GET', '/api/inbox?filter=all'); need(d.items.length >= 1, 'empty inbox'); return d; });
  if (inbox) {
    const open = inbox.items.filter((i) => ['new', 'drafted'].includes(i.status));
    if (open[0]) await step('F10', 'approve and send a reply', () => c.call('POST', `/api/inbox/${open[0].id}/reply`, { text: open[0].draftReply || 'Thanks for reaching out!' }));
    if (open[1]) await step('F10', 'shorten a draft', () => c.call('POST', `/api/inbox/${open[1].id}/draft`, { tone: 'shorter', text: open[1].draftReply || 'Thanks so much for reaching out. How can I help you today?' }));
    await step('F10', 'turn on an auto-send template', async () => { const a = await c.call('GET', '/api/automations'); const t = a.templates.find((x) => x.kind === 'thanks'); await c.call('PATCH', `/api/automations/templates/${t.id}`, { enabled: true }); need((await c.call('PUT', '/api/automations', { enabled: true })).enabled, 'not enabled'); });
    const dm = inbox.items.find((i) => i.kind === 'dm' && i.intent !== 'spam');
    if (dm) S.contact = await step('F17', 'add an Instagram conversation to the CRM', async () => (await c.call('POST', `/api/inbox/${dm.id}/contact`, {})).id);
  }
  // F11 / F12 pages, quiz, guide, leads
  await step('F11', 'publish link-in-bio page', async () => { const p = await c.call('POST', '/api/pages', { kind: 'bio' }); S.bio = (await c.call('PATCH', `/api/pages/${p.id}`, { published: true })).slug; });
  await step('F11', 'publish listing page', async () => { const p = await c.call('POST', '/api/pages', { kind: 'listing', listingId: S.listing }); S.lp = (await c.call('PATCH', `/api/pages/${p.id}`, { published: true })).slug; });
  await step('F11', 'build and publish a quiz', async () => { const p = await c.call('POST', '/api/pages', { kind: 'quiz', topic: 'Find your next home' }); S.quiz = (await c.call('PATCH', `/api/pages/${p.id}`, { published: true })).slug; });
  await step('F11', 'plan limit stops a second quiz', async () => { const r = await c.call('POST', '/api/pages', { kind: 'quiz' }, { raw: true }); need(r.status === 402, `expected 402, got ${r.status}`); });
  if (guide) await step('F11', 'build and publish a designed guide', async () => { const p = await c.call('POST', '/api/pages', { kind: 'guide' }); const r = await c.call('POST', `/api/guides/${p.id}/publish`, {}); need(r.pages === 6, 'guide pages'); S.guide = r.page.slug; S.guideDesigned = r.designed; need(r.designed, 'pages were not drawn by the designer'); });
  for (const [k, label] of [['bio', 'bio'], ['lp', 'listing page'], ['quiz', 'quiz'], ['guide', 'guide']]) if (S[k]) await step('F11', `visitor opens the ${label}`, async () => { const r = await c.call('GET', `/p/${S[k]}`, undefined, { raw: true, noWs: true }); need(r.status === 200 && r.text.includes('Equal Housing'), `status ${r.status}`); });
  if (S.quiz) await step('F12', 'visitor completes the quiz', async () => { const r = await fetch(`${BASE}/p/${S.quiz}/lead`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.${n % 250}.${n}` }, body: JSON.stringify({ name: 'Sam', instagram: `sam.buys${n}`, consent: true, answers: { budget: '$400k to $700k', timeline: 'Within 3 months', beds: '3' } }) }); const j = await r.json(); need(r.status === 200 && j.matches?.length, `status ${r.status} ${j.error ?? ''}`); });
  if (S.lp) await step('F12', 'visitor requests a showing', async () => { const r = await fetch(`${BASE}/p/${S.lp}/lead`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.${n % 250}.${n}` }, body: JSON.stringify({ name: 'Jordan', email: `jordan${n}@example.com`, message: 'Saturday?', consent: true }) }); need(r.status === 200, `status ${r.status}`); });
  await step('F12', 'leads listed, follow-up drafted, status updated', async () => { const l = await c.call('GET', '/api/leads'); need(l.leads.length >= 1, 'no leads'); const id = l.leads[0].id; need((await c.call('POST', `/api/leads/${id}/follow-up`, {})).draft, 'no draft'); await c.call('PATCH', `/api/leads/${id}`, { status: 'contacted' }); });
  // F13 plan
  await step('F13', 'daily plan lists priorities and ticks one off', async () => { const p = await c.call('GET', '/api/plan'); need(p.items.length >= 1, 'empty plan'); await c.call('POST', '/api/plan/done', { key: p.items[0].key, done: true }); });
  // F14 listing changes
  if (imports) await step('F14', 'price change noticed and new drafts requested', async () => { prices.set(`L${tag}`, 875000); const r = await c.call('POST', `/api/listings/${S.listing}/check`, {}); need(r.changed, 'change not noticed'); const ch = await c.call('GET', '/api/listing-changes'); need(ch.review.length === 1, 'not in review'); S.change = ch.review[0].id; });
  // F15 recurring
  await step('F15', 'set up a recurring series', async () => { await c.call('PUT', `/api/listings/${S.listing}/recurring`, { name: 'Weekly spotlight', cadence: 'weekly', weekday: 1, hour: 9, leadDays: 2, active: true }); need((await c.call('GET', '/api/recurring')).upcoming.length === 3, 'no upcoming drafts'); });
  // F17 CRM
  await step('F17', 'add a contact on a nurture sequence', async () => { const d = await c.call('GET', '/api/contacts'); const seq = d.sequences.find((s) => s.key === 'buyer_follow_up'); S.c2 = (await c.call('POST', '/api/contacts', { name: 'Maya Patel', igHandle: `maya.p${tag}`.slice(0, 30), email: `maya${n}@example.com`, stage: 'buyer_lead', sequenceId: seq.id })).id; });
  if (S.contact) await step('F17', 'draft and send a follow-up DM inside the 24-hour window', async () => { const d = await c.call('GET', '/api/contacts'); const t = d.contacts.find((x) => x.id === S.contact)?.next; need(t, 'no next touch'); await c.call('POST', `/api/touches/${t.id}/draft`, {}); const r = await c.call('POST', `/api/touches/${t.id}/send`, {}); need(r.sent, `not sent: ${r.manual?.reason ?? ''}`); });
  await step('F17', 'follow-up outside the window is handed to the agent', async () => { const d = await c.call('GET', '/api/contacts'); const t = d.contacts.find((x) => x.id === S.c2)?.next; need(t, 'no next touch'); await c.call('POST', `/api/touches/${t.id}/draft`, {}); const r = await c.call('POST', `/api/touches/${t.id}/send`, {}); need(!r.sent && r.manual?.url, 'expected a manual hand-off'); await c.call('POST', `/api/touches/${t.id}/done`, {}); });
  // F18 seller pack
  await step('F18', 'seller pack with comparables, range and plan', async () => { const p = await c.call('POST', '/api/packs', { listingId: S.listing, preparedFor: 'Jordan Lee' }); for (const [a, pr] of [['1 Comp Way', 480000], ['2 Comp Way', 520000], ['3 Comp Way', 505000]]) await c.call('POST', `/api/packs/${p.id}/comps`, { address: a, price: pr, beds: 3, baths: 2, sqft: 1800 }); need((await c.call('GET', `/api/packs/${p.id}`)).range?.basis === 3, 'no range'); await c.call('POST', `/api/packs/${p.id}/plan`, {}); const r = await c.call('GET', `/api/packs/${p.id}/preview`, undefined, { raw: true }); need(r.status === 200 && r.text.includes('not an appraisal'), 'preview failed'); });
  // F19 showings
  await step('F19', 'schedule a two-stop tour and share the itinerary', async () => { const day = localIn('America/New_York', 3 * 1440).slice(0, 10); const a = await c.call('POST', '/api/showings', { contactId: S.c2, listingId: S.listing, startLocal: `${day}T10:00` }); await c.call('POST', '/api/showings', { contactId: S.c2, address: '1414 Park Lane', place: 'Decatur, GA', price: 640000, startLocal: `${day}T10:45` }); const s = await c.call('GET', `/api/showings?buyer=${S.c2}&date=${day}`); need(s.tour.length === 2 && s.tour[1].gapMinutes === 15, 'tour wrong'); await c.call('PATCH', `/api/showings/${a.id}`, { status: 'confirmed' }); const r = await c.call('GET', `/tour/${s.shareToken}`, undefined, { raw: true, noWs: true }); need(r.status === 200 && r.text.includes('1414 Park Lane'), 'itinerary failed'); });
  // F20 / F21 transaction and post-close
  await step('F20', 'open a transaction, complete a task, upload a document', async () => { const day = localIn('America/New_York', 30 * 1440).slice(0, 10); const t = await c.call('POST', '/api/transactions', { listingId: S.listing, side: 'buyer', contactId: S.c2, closingLocal: `${day}T10:00`, closingLocation: 'Midtown Title' }); S.tx = t.id; const d = await c.call('GET', `/api/transactions/${t.id}`); need(d.tasks.length === 11, 'tasks missing'); const task = d.tasks.find((k) => k.title === 'Earnest money receipt'); const f = form('file', Buffer.from('%PDF-1.4 simulated receipt'), 'receipt.pdf', 'application/pdf'); f.append('taskId', task.id); await c.call('POST', `/api/transactions/${t.id}/documents`, f); need((await c.call('GET', `/api/transactions/${t.id}`)).tasks.find((k) => k.id === task.id).status === 'done', 'task not completed'); });
  if (S.tx) await step('F21', 'closing starts the post-close care plan', async () => { const r = await c.call('PATCH', `/api/transactions/${S.tx}`, { status: 'closed' }); need(r.carePlan, 'care plan not started'); const pc = await c.call('GET', '/api/post-close'); need(pc.clients[0]?.plan.length === 5, 'plan steps missing'); });
  // F22 team
  if (team) await step('F22', 'invite a teammate who joins with limited permissions', async () => {
    const email = `mate${tag}@example.com`; const inv = await c.call('POST', '/api/team/invites', { email, title: 'marketing', access: 'all' });
    const m = client(); await m.call('POST', '/api/auth/signup', { email, password: 'simulated-pass-2', name: `Mate ${n}` }); const j = await m.call('POST', '/api/invites/accept', { token: inv.link.split('/invite/')[1] }); m.setWs(j.workspaceId);
    need((await m.call('GET', '/api/listings')).length >= 1, 'teammate cannot see listings');
    const blocked = await m.call('GET', '/api/transactions', undefined, { raw: true }); need(blocked.status === 403, `marketing saw transactions (${blocked.status})`);
    const own = await m.call('POST', '/api/team/invites', { email: 'x@example.com', title: 'agent', access: 'all' }, { raw: true }); need(own.status === 403, 'marketing could invite');
  });
  // F16, F24, F25, F27, plan
  await step('F16', 'weekly report', async () => need((await c.call('POST', '/api/reports', {})).summary?.length > 10, 'no summary'));
  await step('F24', 'request a data export', async () => need((await c.call('POST', '/api/privacy/requests', { kind: 'export' })).id, 'no request'));
  await step('F25', 'usage is metered', async () => { const u = await c.call('GET', '/api/usage'); need(Array.isArray(u.byKind) && u.byKind.length >= 1, 'no usage recorded'); });
  await step('F28', 'change plan (no payment exists)', async () => need((await c.call('PUT', '/api/plan', { plan: 'growth' })).limit === 5, 'plan not changed'));
  // Tenant isolation: reach for another agent's records.
  if (globalThis.__prev) await step('ISO', "cannot read another workspace's listing or enter it", async () => {
    const a = await c.call('GET', `/api/listings/${globalThis.__prev.listing}`, undefined, { raw: true }); need(a.status === 404, `own-workspace header read another listing (${a.status})`);
    const b = await c.call('GET', '/api/listings', undefined, { raw: true, ws: globalThis.__prev.ws }); need(b.status === 404, `entered another workspace (${b.status})`);
    const d = await c.call('GET', `/api/transactions/${globalThis.__prev.tx ?? '00000000-0000-4000-8000-000000000000'}`, undefined, { raw: true }); need(d.status === 404, `read another transaction (${d.status})`);
  });
  globalThis.__prev = { listing: S.listing, ws: c.ws, tx: S.tx };

  // F07 publish: wait for the three scheduled posts.
  await step('F07', 'every post, the story and the Reel publish once, with links', async () => {
    for (let i = 0; i < 240; i++) { const d = await c.call('GET', `/api/runs/${S.run}`); const st = d.posts.map((p) => p.delivery?.status); if (st.length === expected && st.every((s) => s === 'confirmed') && d.run.status === 'completed') { need(d.posts.every((p) => p.delivery.permalink), 'missing permalink'); return; } if (st.some((s) => s === 'needs_attention')) throw new Error(`delivery needs attention: ${d.posts.map((p) => p.delivery?.error).filter(Boolean)[0]}`); await sleep(3000); }
    throw new Error('not published after 12 minutes');
  });
  await step('F08', 'published posts appear on the profile grid', async () => need((await c.call('GET', '/api/profile')).tiles.filter((t) => t.state === 'published').length === expected, 'grid incomplete'));
  await step('F16', 'engagement numbers are read for every published post', async () => { const r = await c.call('POST', '/api/stats/refresh', {}); need(r.updated === expected, `updated ${r.updated} of ${expected}`); const p = await c.call('GET', '/api/content/published'); need(p.last7.measured === expected && p.last7.reach > 0, 'totals missing'); const d = await c.call('GET', `/api/runs/${S.run}`); need(d.posts.every((x) => x.delivery.stats), 'a post has no numbers'); });
  await step('F16', 'weekly report includes engagement', async () => need((await c.call('POST', '/api/reports', {})).data?.engagement?.measured === expected, 'report has no engagement'));
  await step('F27', 'notifications arrive and can be cleared', async () => { const l = await c.call('GET', '/api/notifications'); need(l.length >= 1, 'no notifications'); await c.call('POST', '/api/notifications/read-all', {}); });
  if (S.change) await step('F14', 'accept the price change and get fresh drafts', async () => { const r = await c.call('POST', `/api/listing-changes/${S.change}/redraft`, {}); need(r.runId, 'no new run'); });
  if (S.guide) await step('F11', 'guide form unlocks the remaining pages', async () => { const r = await fetch(`${BASE}/p/${S.guide}/lead`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.3.${n % 250}.${n}` }, body: JSON.stringify({ name: 'Sam', instagram: `reader${n}`, consent: true }) }); const j = await r.json(); need(j.token, `no token (${r.status})`); const locked = await fetch(`${BASE}/p/${S.guide}/g/4`); const openp = await fetch(`${BASE}/p/${S.guide}/g/4?t=${encodeURIComponent(j.token)}`); need(locked.status === 404 && openp.status === 200, `gate wrong: ${locked.status}/${openp.status}`); });
}

const started = Date.now();
let next = 1;
await Promise.all(Array.from({ length: CONC }, async () => { while (next <= USERS) { const n = next++; try { await agent(n); } catch (e) { results.push({ user: n, flow: 'CRASH', step: 'script', ok: false, ms: 0, error: String(e.message) }); } } }));
site.close();

const flows = {};
for (const r of results) { const f = (flows[r.flow] ??= { steps: {} }); const s = (f.steps[r.step] ??= { ok: 0, fail: 0, ms: [], errors: {} }); if (r.ok) s.ok++; else { s.fail++; s.errors[r.error] = (s.errors[r.error] ?? 0) + 1; } s.ms.push(r.ms); }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };
const byPath = {};
for (const l of lat) (byPath[l.path] ??= []).push(l);
const slow = Object.entries(byPath).map(([path, v]) => ({ path, n: v.length, p50: pct(v.map((x) => x.ms), 0.5), p95: pct(v.map((x) => x.ms), 0.95), max: Math.max(...v.map((x) => x.ms)), s5xx: v.filter((x) => x.status >= 500).length })).sort((a, b) => b.p95 - a.p95);
const summary = { users: USERS, concurrency: CONC, minutes: +((Date.now() - started) / 60000).toFixed(1), requests: lat.length, server5xx: lat.filter((l) => l.status >= 500).length,
  flows: Object.fromEntries(Object.entries(flows).sort().map(([k, f]) => [k, Object.fromEntries(Object.entries(f.steps).map(([s, v]) => [s, { ok: v.ok, fail: v.fail, p50ms: pct(v.ms, 0.5), p95ms: pct(v.ms, 0.95), errors: v.errors }]))])), slowest: slow.slice(0, 12), with5xx: slow.filter((s) => s.s5xx) };
writeFileSync(OUT, JSON.stringify(summary, null, 2));
for (const [k, f] of Object.entries(summary.flows)) for (const [s, v] of Object.entries(f)) console.log(`${k.padEnd(5)} ${String(v.ok).padStart(3)}/${String(v.ok + v.fail).padEnd(3)} p50 ${String(v.p50ms).padStart(6)}ms p95 ${String(v.p95ms).padStart(6)}ms  ${s}${v.fail ? `  <-- ${Object.entries(v.errors).map(([e, c]) => `${c}x ${e}`).join(' | ')}` : ''}`);
console.log(`\n${USERS} users, ${summary.requests} requests, ${summary.server5xx} server errors, ${summary.minutes} minutes`);

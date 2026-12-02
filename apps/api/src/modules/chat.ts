// Shebly: turns a message into a typed action. Known commands are routed without a model call.
import { z } from 'zod';
import { emit, many, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { importFromUrl } from './listings.js';
import { createLaunchRun, pauseRun, runSummaries } from './runs.js';

type Intent = { intent: 'launch' | 'import' | 'status' | 'pause' | 'resume' | 'help' | 'unsupported'; query: string; url?: string };
type Card = Record<string, unknown> | null;

const STOP = new Set(['the', 'a', 'an', 'this', 'that', 'week', 'for', 'me', 'my', 'please', 'on', 'instagram', 'listing', 'posts', 'post', 'campaign', 'new', 'today', 'now', 'up', 'out', 'and', 'to', 'of', 'at', 'in', 'it']);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t && !STOP.has(t));

export function routeDeterministic(text: string): Intent | null {
  const url = text.match(/https?:\/\/\S+/)?.[0]?.replace(/[).,]+$/, '');
  const t = text.toLowerCase();
  const rest = (re: RegExp) => text.replace(re, ' ').replace(/https?:\/\/\S+/, ' ').trim();
  if (url) return { intent: /\b(launch|handle|post|promote|market|campaign)\b/.test(t) ? 'launch' : 'import', query: '', url };
  if (/\b(send|email|text|sms|dm|call|reply to|book|schedule a showing|sign|wire|pay)\b/.test(t) && !/\b(launch|post)\b/.test(t)) return { intent: 'unsupported', query: text };
  if (/^\s*(pause|stop|hold)\b/.test(t)) return { intent: 'pause', query: rest(/^\s*(pause|stop|hold)\b/i) };
  if (/^\s*(resume|continue|unpause)\b/.test(t)) return { intent: 'resume', query: rest(/^\s*(resume|continue|unpause)\b/i) };
  if (/\b(status|what'?s (happening|running|going on)|where are we|progress|what needs)\b/.test(t)) return { intent: 'status', query: '' };
  if (/\b(launch|handle|promote|market|post|campaign|announce)\b/.test(t)) return { intent: 'launch', query: rest(/\b(launch|handle|promote|market|post|campaign|announce)\b/i) };
  if (/^\s*(help|hi|hello|hey|what can you do)\b/.test(t)) return { intent: 'help', query: '' };
  return null;
}

const intentSchema = z.object({ intent: z.enum(['launch', 'import', 'status', 'pause', 'resume', 'help', 'unsupported']), query: z.string().max(200).default('') });

async function resolveListings(db: Db, query: string) {
  const all = await many(db, `select id, title, status from listings where status <> 'archived' order by updated_at desc limit 200`);
  const q = tokens(query);
  if (!q.length) return { all, matches: all.length === 1 ? all : [] };
  const scored = all.map((l) => ({ l, score: q.filter((t) => tokens(l.title).includes(t)).length })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return { all, matches: scored.filter((x) => x.score === best).map((x) => x.l) };
}

const HELP = 'Tell me which listing to launch, for example "Launch 12 Oak Street", or paste a listing link. I draft three Instagram posts, you approve them once, and I publish on schedule and save the links. You can also ask "what needs me?" or say "pause Oak Street".';

export async function handleMessage(ws: string, userId: string, threadId: string, text: string) {
  text = text.trim().slice(0, 4000);
  if (!text) throw new HttpError(400, 'Type a message first.');
  await withWorkspace(ws, async (db) => {
    const th = await one(db, 'select title from threads where id = $1', [threadId]);
    if (!th) throw new HttpError(404, 'Chat not found.');
    const m = await one(db, `insert into messages(workspace_id, thread_id, role, content) values ($1,$2,'user',$3) returning id`, [ws, threadId, text]);
    await db.query(`update threads set updated_at = now(), title = case when title = 'New chat' then $2 else title end where id = $1`, [threadId, text.slice(0, 60)]);
    await emit(db, ws, 'message.created', { messageId: m.id }, { threadId });
    await emit(db, ws, 'assistant.progress', { text: 'Working out what you need' }, { threadId });
  });

  let intent = routeDeterministic(text);
  if (!intent) {
    const r = await completeJson({
      tier: 'fast',
      system: 'You route requests for a real estate agent\'s assistant. Supported intents: launch (create Instagram posts for a listing), import (add a listing), status, pause, resume, help. Anything else, including sending messages, booking, contracts or money, is unsupported.',
      task: 'Classify the message as {"intent": "...", "query": "<listing name or address words, if any>"}.',
      data: { message: text }, schema: intentSchema as z.ZodType<{ intent: Intent['intent']; query: string }>, maxTokens: 120,
    });
    if (r) await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'chat_intent', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
    intent = r ? { intent: r.data.intent, query: r.data.query ?? '' } : { intent: 'help', query: '' };
  }

  let reply = HELP, card: Card = null, runId: string | null = null;
  try {
    ({ reply, card, runId } = await act(ws, userId, threadId, intent!));
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    reply = e.message;
  }
  return withWorkspace(ws, async (db) => {
    const m = await one(db, `insert into messages(workspace_id, thread_id, role, content, card) values ($1,$2,'assistant',$3,$4) returning id, role, content, card, created_at`, [ws, threadId, reply, card]);
    await emit(db, ws, 'message.created', { messageId: m.id }, { threadId, runId });
    return m;
  });
}

async function act(ws: string, userId: string, threadId: string, intent: Intent): Promise<{ reply: string; card: Card; runId: string | null }> {
  const none = { card: null as Card, runId: null as string | null };
  switch (intent.intent) {
    case 'help': return { reply: HELP, ...none };
    case 'unsupported':
      return { reply: 'I can\'t do that one yet. Right now I launch listings on Instagram: drafts, one approval, scheduled publishing and saved links. I\'ve left this for you to handle directly.', card: { type: 'manual', text: intent.query.slice(0, 200) }, runId: null };
    case 'status': {
      const runs = await withWorkspace(ws, (db) => runSummaries(db, `r.status in ('needs_input','running','needs_review','scheduled','needs_attention')`));
      if (!runs.length) return { reply: 'Nothing is running. Tell me which listing to launch, or paste a listing link.', ...none };
      const need = runs.filter((r) => ['needs_input', 'needs_review', 'needs_attention'].includes(r.status));
      const line = (r: any) => `${r.listing_title}: ${r.next_action ?? r.status.replace('_', ' ')}`;
      return { reply: need.length ? `${need.length} ${need.length === 1 ? 'run needs' : 'runs need'} you.\n${need.map(line).join('\n')}` : `${runs.length} ${runs.length === 1 ? 'run is' : 'runs are'} on track.\n${runs.map(line).join('\n')}`, card: { type: 'runs', runIds: runs.map((r) => r.id) }, runId: null };
    }
    case 'import':
    case 'launch': {
      let listingId: string, title: string;
      if (intent.url) {
        await withWorkspace(ws, (db) => emit(db, ws, 'assistant.progress', { text: 'Reading the listing page' }, { threadId }));
        const imp = await withWorkspace(ws, (db) => importFromUrl(db, ws, userId, intent.url!));
        listingId = imp.listingId;
        title = (await withWorkspace(ws, (db) => one(db, 'select title from listings where id = $1', [listingId]))).title;
        if (intent.intent === 'import') {
          const gaps = imp.missing.length ? ` I couldn't find the ${imp.missing.join(', ')}; add them before confirming.` : '';
          return { reply: `${imp.created ? 'Imported' : 'You already have'} ${title}${imp.created ? ` with ${imp.photos} ${imp.photos === 1 ? 'photo' : 'photos'}` : ''}.${gaps} Confirm the facts and photo rights, then say "launch" to draft the posts.`, card: { type: 'listing', listingId }, runId: null };
        }
      } else {
        const { all, matches } = await withWorkspace(ws, (db) => resolveListings(db, intent.query));
        if (!all.length) return { reply: 'You don\'t have a listing yet. Paste a listing link here, or add one under Listings.', card: { type: 'link', to: '/listings', label: 'Add a listing' }, runId: null };
        if (!matches.length) return { reply: `I couldn't tell which listing you mean. Which one?`, card: { type: 'choices', options: all.slice(0, 6).map((l) => ({ label: l.title, message: `Launch ${l.title}` })) }, runId: null };
        if (matches.length > 1) return { reply: 'More than one listing matches. Which one?', card: { type: 'choices', options: matches.slice(0, 6).map((l) => ({ label: l.title, message: `Launch ${l.title}` })) }, runId: null };
        if (intent.intent === 'import') return { reply: `${matches[0].title} is already in your listings.`, card: { type: 'listing', listingId: matches[0].id }, runId: null };
        listingId = matches[0].id; title = matches[0].title;
      }
      const run = await withWorkspace(ws, (db) => createLaunchRun(db, ws, userId, listingId, threadId));
      const status = await withWorkspace(ws, (db) => one(db, 'select status from workflow_runs where id = $1', [run.runId]));
      const reply = !run.created ? `A launch for ${title} is already in progress. Here it is.`
        : status.status === 'needs_input' ? `I've started a launch for ${title}. First confirm the listing facts and photo rights, then I'll draft the three posts.`
        : `On it. I'm drafting three Instagram posts for ${title}: two photos and a carousel. I'll tell you when they're ready to review.`;
      return { reply, card: { type: 'run', runId: run.runId, ...(status.status === 'needs_input' ? { action: 'verify', listingId } : {}) }, runId: run.runId };
    }
    case 'pause':
    case 'resume': {
      const pausing = intent.intent === 'pause';
      const runs = await withWorkspace(ws, (db) => runSummaries(db, `r.status in ('running','needs_review','scheduled','needs_attention') and r.paused = $1`, [!pausing]));
      const q = tokens(intent.query);
      const hit = q.length ? runs.filter((r) => q.some((t) => tokens(r.listing_title ?? '').includes(t))) : runs;
      if (!hit.length) return { reply: pausing ? 'There is nothing running to pause.' : 'Nothing is paused.', ...none };
      if (hit.length > 1) return { reply: `Which one should I ${intent.intent}?`, card: { type: 'choices', options: hit.slice(0, 6).map((r) => ({ label: r.listing_title, message: `${intent.intent} ${r.listing_title}` })) }, runId: null };
      await withWorkspace(ws, (db) => pauseRun(db, ws, userId, hit[0].id, pausing));
      return { reply: pausing ? `Paused ${hit[0].listing_title}. Nothing new will publish until you resume. Posts already published stay up.` : `Resumed ${hit[0].listing_title}.`, card: { type: 'run', runId: hit[0].id }, runId: hit[0].id };
    }
  }
}

// Shebly: turns a message into a typed action. Known commands are routed without a model call; the model
// only classifies unclear requests and writes copy. It never approves, publishes or confirms on its own.
import { z } from 'zod';
import { emit, many, one, withWorkspace, type Db } from '../db.js';
import { aiEnabled, completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { recordUsage } from '../lib/usage.js';
import { editPost, validateCaption } from './campaign.js';
import { retryDelivery } from './delivery.js';
import { importListing } from './listings.js';
import { cancelRun, createLaunchRun, pauseRun, retryRun, runSummaries } from './runs.js';

const INTENTS = ['answer', 'launch', 'import', 'status', 'pause', 'resume', 'cancel', 'confirm_cancel', 'retry', 'rewrite', 'open', 'usage', 'notifications', 'connect', 'help', 'unsupported'] as const;
type IntentName = (typeof INTENTS)[number];
interface Intent { intent: IntentName; query: string; url?: string; target?: string; slot?: number | null; instruction?: string; listingId?: string | null; reply?: string; suggest?: { label: string; message: string }[] }
type Card = Record<string, unknown> | null;
export interface ChatContext { path?: string }

const STOP = new Set(['the', 'a', 'an', 'this', 'that', 'week', 'for', 'me', 'my', 'please', 'on', 'instagram', 'listing', 'posts', 'post', 'campaign', 'new', 'today', 'now', 'up', 'out', 'and', 'to', 'of', 'at', 'in', 'it', 'run', 'launch', 'one']);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t && !STOP.has(t));

const PAGES: Record<string, { to: string; label: string }> = {
  today: { to: '/today', label: 'Today' }, listings: { to: '/listings', label: 'Listings' }, profile: { to: '/profile', label: 'Profile' },
  grid: { to: '/profile', label: 'Profile' }, calendar: { to: '/profile?view=calendar', label: 'Calendar' }, settings: { to: '/settings', label: 'Settings' },
  notifications: { to: '/notifications', label: 'Notifications' }, usage: { to: '/settings#usage', label: 'Usage' }, runs: { to: '/runs', label: 'Runs' },
  inbox: { to: '/inbox', label: 'Inbox' }, messages: { to: '/inbox', label: 'Inbox' }, leads: { to: '/leads?tab=leads', label: 'Leads' }, pages: { to: '/leads', label: 'Lead capture pages' },
  drafts: { to: '/drafts', label: 'Reply drafts' }, content: { to: '/content', label: 'Content' }, series: { to: '/content?tab=recurring', label: 'Recurring content' }, recurring: { to: '/content?tab=recurring', label: 'Recurring content' },
  automations: { to: '/automations', label: 'Auto-send' }, autosend: { to: '/automations', label: 'Auto-send' }, changes: { to: '/listings/changes', label: 'Listing changes' },
  clients: { to: '/clients', label: 'Clients overview' }, crm: { to: '/clients/nurture', label: 'CRM nurture' }, contacts: { to: '/clients/nurture', label: 'CRM nurture' }, nurture: { to: '/clients/nurture', label: 'CRM nurture' },
  packs: { to: '/clients/packs', label: 'Seller packs' }, showings: { to: '/clients/showings', label: 'Buyer showings' }, transactions: { to: '/clients/transactions', label: 'Transactions' },
  postclose: { to: '/clients/post-close', label: 'Post-close follow-up' }, team: { to: '/clients/team', label: 'Team & roles' },
  reports: { to: '/reports', label: 'Reports' }, report: { to: '/reports', label: 'Reports' }, plan: { to: '/today', label: 'Today' },
  activity: { to: '/settings#activity', label: 'Activity' }, privacy: { to: '/settings#privacy', label: 'Privacy' },
};
const slotOf = (t: string): number | null => {
  const m = t.match(/\bpost\s*#?\s*([123])\b/) ?? t.match(/\b(first|second|third|carousel)\b/);
  return m ? ({ first: 1, second: 2, third: 3, carousel: 3 } as Record<string, number>)[m[1]] ?? Number(m[1]) : null;
};

export function routeDeterministic(text: string, strict = false): Intent | null {
  const url = text.match(/https?:\/\/\S+/)?.[0]?.replace(/[).,]+$/, '');
  const t = text.toLowerCase();
  const rest = (re: RegExp) => text.replace(re, ' ').replace(/https?:\/\/\S+/, ' ').trim();
  if (url) return { intent: /\b(launch|handle|post|promote|market|campaign)\b/.test(t) ? 'launch' : 'import', query: '', url };
  if (/^\s*confirm cancel\b/.test(t)) return { intent: 'confirm_cancel', query: rest(/^\s*confirm cancel\b/i) };
  if (/\b(rewrite|reword|shorten|shorter|longer|friendlier|punchier|change the caption|edit the caption|update the caption|tweak|add .+ to (the )?(caption|carousel|(first |second |third )?post)|mention)\b/.test(t) && /\b(caption|post|posts|carousel|first|second|third|it|them)\b/.test(t)) {
    return { intent: 'rewrite', query: '', slot: slotOf(t), instruction: text };
  }
  if (/\b(change|edit|update|make|fix|rewrite)\b.*\b(captions?|post\s*#?\s*[123]|(first|second|third) post|carousel)\b/.test(t) && !/\b(launch|schedule)\b/.test(t)) {
    return { intent: 'rewrite', query: '', slot: slotOf(t), instruction: text };
  }
  if (!strict && /\b(send|email|text|sms|dm|call|reply to|book|schedule a showing|sign|wire|pay)\b/.test(t) && !/\b(launch|post)\b/.test(t)) return { intent: 'unsupported', query: text };
  const open = t.match(/^\s*(?:open|go to|show(?: me)?|take me to|view)\s+(?:the |my )?(today|listings|profile|grid|calendar|settings|notifications|usage|runs|activity|privacy)\b/);
  if (open) return { intent: 'open', query: '', target: open[1] };
  if (/^\s*(pause|stop|hold)\b/.test(t)) return { intent: 'pause', query: rest(/^\s*(pause|stop|hold)\b/i) };
  if (/^\s*(resume|continue|unpause)\b/.test(t)) return { intent: 'resume', query: rest(/^\s*(resume|continue|unpause)\b/i) };
  if (/^\s*cancel\b/.test(t)) return { intent: 'cancel', query: rest(/^\s*cancel\b/i) };
  if (/^\s*(retry|try again|rerun)\b/.test(t)) return { intent: 'retry', query: rest(/^\s*(retry|try again|rerun)\b/i) };
  // With a model available, everything below is left to it: it reads the conversation instead of matching words.
  if (strict) return /^\s*(please\s+)?(launch|handle|promote|announce)\s+\S/.test(t) ? { intent: 'launch', query: rest(/\b(launch|handle|promote|announce)\b/i) } : null;
  if (/\b(usage|how much (have i|did i|am i) (spen[dt]|used?|using)|what (has|did) (it|this) cost)\b/.test(t)) return { intent: 'usage', query: '' };
  if (/\b(notifications?|what'?s new|anything new|any updates)\b/.test(t)) return { intent: 'notifications', query: '' };
  if (/\b(connect|reconnect|link)\b.*\b(instagram|account)\b/.test(t)) return { intent: 'connect', query: '' };
  if (/\b(status|what'?s (happening|running|going on)|where are we|progress|what needs)\b/.test(t)) return { intent: 'status', query: '' };
  if (/\b(launch|handle|promote|market|post|campaign|announce)\b/.test(t)) return { intent: 'launch', query: rest(/\b(launch|handle|promote|market|post|campaign|announce)\b/i) };
  if (/^\s*(help|hi|hello|hey|what can you do)\b/.test(t)) return { intent: 'help', query: '' };
  return null;
}

const intentSchema = z.object({
  intent: z.enum(INTENTS), query: z.string().max(200).nullish(), target: z.string().max(40).nullish(),
  slot: z.number().int().min(1).max(3).nullish(), instruction: z.string().max(500).nullish(),
});

async function resolveListings(db: Db, query: string, ctxListingId: string | null) {
  const all = await many(db, `select id, title, status from listings where status <> 'archived' order by updated_at desc limit 200`);
  const q = tokens(query);
  if (!q.length) {
    const here = ctxListingId && all.find((l) => l.id === ctxListingId);
    return { all, matches: here ? [here] : all.length === 1 ? all : [] };
  }
  const scored = all.map((l) => ({ l, score: q.filter((t) => tokens(l.title).includes(t)).length })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return { all, matches: scored.filter((x) => x.score === best).map((x) => x.l) };
}

/** Picks the run a message is about: named in the message, else the one on screen, else the only candidate. */
function pickRun(runs: any[], query: string, ctxRunId: string | null, ctxListingId: string | null, listingId?: string | null) {
  if (listingId) { const named = runs.filter((r) => r.listing_id === listingId); if (named.length) return named; }
  const q = tokens(query);
  if (q.length) return runs.filter((r) => q.some((t) => tokens(r.listing_title ?? '').includes(t)));
  const here = runs.filter((r) => r.id === ctxRunId || (ctxListingId && r.listing_id === ctxListingId));
  return here.length ? here : runs;
}

const turnSchema = z.object({
  intent: z.enum(INTENTS),
  listingId: z.string().nullish(), target: z.string().max(40).nullish(), slot: z.number().int().min(1).max(3).nullish(),
  instruction: z.string().nullish(), reply: z.string().nullish(),
  suggest: z.array(z.object({ label: z.string(), message: z.string() })).nullish(),
});

/** What Shebly can see when it answers: the agent's listings, launches and account, never anything from another workspace. */
async function snapshot(db: Db) {
  const listings = await many(db, `select l.id, l.title, l.status, l.source_url, r.facts,
      (select count(*)::int from assets a where a.listing_id = l.id and a.kind = 'photo') as photos,
      (select count(*)::int from assets a where a.listing_id = l.id and a.kind = 'photo' and coalesce(a.alt_text, '') = '') as photos_without_alt_text
    from listings l join listing_revisions r on r.id = l.current_revision_id where l.status <> 'archived' order by l.updated_at desc limit 25`);
  const runs = await runSummaries(db, `r.definition = 'listing_launch' and (r.status not in ('completed','cancelled') or r.updated_at > now() - interval '14 days')`);
  const conn = await one(db, `select handle, state, can_publish from connections where state <> 'revoked' order by (state = 'active') desc, created_at limit 1`);
  const upcoming = await many(db, `select d.due_at, p.slot, r.listing_id from deliveries d join post_versions p on p.id = d.post_version_id join workflow_runs r on r.id = d.run_id where d.status = 'scheduled' order by d.due_at limit 10`);
  const w = await one(db, `select timezone, brand from workspaces limit 1`);
  const inbox = await many(db, `select from_handle, kind, intent, body from inbox_items where status in ('new','drafted','failed') order by priority, received_at desc limit 8`);
  const leads = await many(db, `select ld.name, ld.handle, ld.status, ld.source, ld.message, l.title from leads ld left join listings l on l.id = ld.listing_id where ld.status in ('new','contacted','qualified') order by ld.created_at desc limit 8`);
  const pages = await many(db, `select title, kind, slug, published, views from pages order by created_at desc limit 8`);
  return {
    inboxWaiting: inbox.map((i) => ({ from: i.from_handle, channel: i.kind === 'dm' ? 'message' : 'comment', about: i.intent, text: String(i.body).slice(0, 160) })),
    openLeads: leads.map((x) => ({ name: x.name || x.handle, status: x.status, source: x.source, listing: x.title, message: String(x.message).slice(0, 120) })),
    buyerPages: pages.map((p) => ({ title: p.title, kind: p.kind, link: `/p/${p.slug}`, published: p.published, views: p.views })),
    listings: listings.map((l) => ({ id: l.id, address: l.title, confirmed: l.status === 'verified', facts: l.facts, photos: l.photos, photosWithoutAltText: l.photos_without_alt_text, source: l.source_url })),
    launches: runs.slice(0, 20).map((r) => ({ listingId: r.listing_id, listing: r.listing_title, status: r.status, paused: r.paused, nextAction: r.next_action, postsPublished: r.published, nextPostAt: r.next_due })),
    scheduledPosts: upcoming.map((u) => ({ listingId: u.listing_id, post: u.slot, at: u.due_at })),
    instagram: conn ? { handle: conn.handle, connected: conn.state === 'active', canPublish: conn.can_publish } : null,
    timezone: w?.timezone, agent: w?.brand?.displayName ?? null,
  };
}

const TURN_SYSTEM = `You are Shebly, the assistant inside a real estate agent's workspace. You help with the agent's listings and with launching them on Instagram.
Decide what the agent wants and answer in JSON. Read the conversation: "it", "that one", "this" refer to the listing or launch most recently discussed or the one open on screen.
Intents:
- "answer": the agent is asking or telling you something. Write "reply" yourself: a direct, warm, specific answer in 1 to 3 short sentences using ONLY the workspace data given. Answer the question that was asked first, and do not repeat facts you already gave earlier in this conversation. Only when the agent asks about a listing in general ("tell me about it", "I just added a listing") describe it with its real facts (price, beds, baths, size, type, two standout points from the description), whether it is confirmed, its photo count and where its launch stands. End with the single most useful next step when there is one. Add up to 3 "suggest" items: short button labels with the exact message the agent would send (for example {"label":"Draft the posts","message":"Launch 12 Oak Street"}). Set "listingId" when the answer is about one listing.
- "launch": the agent wants Instagram posts drafted for a listing. Set "listingId".
- "status": the agent asks what needs them or what is in progress across the workspace.
- "pause", "resume", "cancel", "retry": about a launch. Set "listingId" if you can tell which.
- "rewrite": change a drafted caption. Put the requested change in "instruction", the post number in "slot" if given.
- "open": go to a page. "target" is one of clients, crm, packs, showings, transactions, postclose, team, today, inbox, drafts, leads, pages, content, series, automations, changes, reports, listings, profile, calendar, settings, notifications, usage, runs, activity. Questions about Instagram messages or comments waiting, leads, buyer pages or the weekly report are an "answer" from the workspace data (inboxWaiting, openLeads, buyerPages), followed by the page to open as a suggestion. Replies to buyers are drafted in the Inbox and sent there by the agent; you do not send them from chat.
- "usage", "notifications", "connect" (Instagram account), "help".
- "unsupported": the agent wants something done that this workspace cannot do yet (sending messages to people, booking, contracts, money, anything on another service). Write a one or two sentence "reply" that says so plainly and, if it is a real task, that you have left it for them. A question you simply cannot answer from the data (the weather, general knowledge) is an "answer" saying you only know this workspace.
Rules: never invent facts, prices, features, schools or neighborhood claims. Never describe the kind of person who should live in a home. If the data does not contain the answer, say so plainly. You cannot approve, publish or confirm a listing yourself; point to where the agent does it. No emoji. Plain sentences, no markdown.`;

const HELP = 'Tell me which listing to launch, for example "Launch 12 Oak Street", or paste a listing link and I\'ll bring in the facts and photos. I draft three Instagram posts, you approve them once, and I publish on schedule and save the links. You can also ask "what needs me?", "make post 2 shorter", "pause Oak Street", "retry", "how much have I used?" or "open my profile".';

export async function handleMessage(ws: string, userId: string, threadId: string, text: string, context: ChatContext = {}) {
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

  const ctx = { runId: context.path?.match(/^\/runs\/([0-9a-f-]{36})/)?.[1] ?? null, listingId: context.path?.match(/^\/listings\/([0-9a-f-]{36})/)?.[1] ?? null };
  let intent = routeDeterministic(text, aiEnabled());
  if (!intent) {
    const { snap, history, onScreen } = await withWorkspace(ws, async (db) => ({
      snap: await snapshot(db),
      history: (await many(db, `select role, content from messages where thread_id = $1 order by created_at desc limit 9`, [threadId])).reverse().slice(0, -1),
      onScreen: ctx.listingId ?? (ctx.runId ? (await one(db, 'select listing_id from workflow_runs where id = $1', [ctx.runId]))?.listing_id ?? null : null),
    }));
    const ask = () => completeJson({
      tier: 'escalation', system: TURN_SYSTEM,
      task: 'Reply with {"intent":"...","listingId":null,"target":null,"slot":null,"instruction":null,"reply":null,"suggest":[]}. "reply" and "suggest" are only for the "answer" intent.',
      data: { message: text, conversation: history, listingOpenOnScreen: onScreen, pageOpen: context.path ?? null, workspace: snap },
      schema: turnSchema, maxTokens: 900,
    });
    const r = (await ask()) ?? (await ask());
    if (r) await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'chat_turn', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
    const known = r?.data.listingId && snap.listings.some((l) => l.id === r.data.listingId) ? r.data.listingId : null;
    intent = r ? { intent: r.data.intent, query: r.data.intent === 'unsupported' ? text : '', target: r.data.target ?? undefined, slot: r.data.slot ?? null, instruction: (r.data.instruction ?? text).slice(0, 500), listingId: known, reply: r.data.reply?.slice(0, 1500) ?? undefined, suggest: (r.data.suggest ?? []).slice(0, 3).map((x) => ({ label: x.label.slice(0, 40), message: x.message.slice(0, 160) })) }
      : { intent: 'answer', query: '', reply: 'Sorry, I lost my train of thought there. Could you say that again?' };
    if (intent.intent === 'answer' && !intent.reply) intent = { intent: 'help', query: '' };
    if (intent.intent === 'import') intent = { ...intent, intent: 'answer', reply: intent.reply ?? 'Paste the listing link here and I will bring in the facts and photos.' };
  }

  let reply = HELP, card: Card = null, runId: string | null = null;
  try {
    ({ reply, card, runId } = await act(ws, userId, threadId, intent, ctx));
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

type Out = { reply: string; card: Card; runId: string | null };
const ACTIVE = `r.definition = 'listing_launch' and r.status in ('needs_input','running','needs_review','scheduled','needs_attention')`;

async function act(ws: string, userId: string, threadId: string, intent: Intent, ctx: { runId: string | null; listingId: string | null }): Promise<Out> {
  const none = { card: null as Card, runId: null as string | null };
  const progress = (t: string) => withWorkspace(ws, (db) => emit(db, ws, 'assistant.progress', { text: t }, { threadId }));
  const choose = (verb: string, runs: any[]): Out => ({ reply: `Which one should I ${verb}?`, card: { type: 'choices', options: runs.slice(0, 6).map((r) => ({ label: r.listing_title, message: `${verb} ${r.listing_title}` })) }, runId: null });

  switch (intent.intent) {
    case 'help': return { reply: HELP, ...none };
    case 'answer': {
      const suggest = (intent.suggest ?? []).filter((x) => x.label && x.message);
      const card: Card = intent.listingId ? { type: 'listing', listingId: intent.listingId, suggest } : suggest.length ? { type: 'choices', options: suggest } : null;
      return { reply: intent.reply ?? HELP, card, runId: null };
    }
    case 'unsupported':
      return { reply: intent.reply ?? 'I can\'t do that one yet. Right now I launch listings on Instagram: drafts, one approval, scheduled publishing and saved links. I\'ve left this for you to handle directly.', card: intent.query ? { type: 'manual', text: intent.query.slice(0, 200) } : null, runId: null };
    case 'open': {
      const page = PAGES[(intent.target ?? '').toLowerCase()];
      if (!page) return { reply: 'I can open the Daily plan, Inbox, Reply drafts, Leads, Lead capture pages, Content, Auto-send, Listing changes, Reports, Listings, Profile, Calendar, Runs, Notifications or Settings. Which one?', ...none };
      return { reply: `Opening ${page.label}.`, card: { type: 'link', to: page.to, label: `Open ${page.label}`, auto: true }, runId: null };
    }
    case 'connect':
      return { reply: 'Connecting Instagram happens in Settings, where you can see exactly what access is granted. I\'ve opened it for you.', card: { type: 'link', to: '/settings#instagram', label: 'Open Instagram settings', auto: true }, runId: null };
    case 'usage': {
      const u = await withWorkspace(ws, async (db) => ({
        cost: (await one(db, `select coalesce(sum(cost_usd),0)::float as c from usage_entries where created_at >= date_trunc('month', now())`)).c as number,
        posts: (await one(db, `select count(*)::int as n from deliveries where status = 'confirmed' and confirmed_at >= date_trunc('month', now())`)).n as number,
        imports: (await one(db, `select count(*)::int as n from usage_entries where kind = 'source_fetch' and created_at >= date_trunc('month', now())`)).n as number,
      }));
      return { reply: `This month: ${u.posts} ${u.posts === 1 ? 'post' : 'posts'} published and ${u.imports} ${u.imports === 1 ? 'listing' : 'listings'} imported, about $${u.cost.toFixed(2)} in running costs. The breakdown is in Settings.`, card: { type: 'link', to: '/settings#usage', label: 'See the breakdown' }, runId: null };
    }
    case 'notifications': {
      const ns = await withWorkspace(ws, (db) => many(db, `select title from notifications where state = 'unread' order by created_at desc limit 5`));
      if (!ns.length) return { reply: 'Nothing new. I\'ll tell you when posts are ready to review or something needs a hand.', ...none };
      return { reply: `${ns.length} unread:\n${ns.map((n) => `- ${n.title}`).join('\n')}`, card: { type: 'link', to: '/notifications', label: 'Open notifications' }, runId: null };
    }
    case 'status': {
      const runs = await withWorkspace(ws, (db) => runSummaries(db, ACTIVE));
      if (!runs.length) return { reply: 'Nothing is running. Tell me which listing to launch, or paste a listing link.', ...none };
      const need = runs.filter((r) => ['needs_input', 'needs_review', 'needs_attention'].includes(r.status));
      const line = (r: any) => `${r.listing_title}: ${r.next_action ?? r.status.replace('_', ' ')}`;
      return { reply: need.length ? `${need.length} ${need.length === 1 ? 'run needs' : 'runs need'} you.\n${need.map(line).join('\n')}` : `${runs.length} ${runs.length === 1 ? 'run is' : 'runs are'} on track.\n${runs.map(line).join('\n')}`, card: { type: 'runs', runIds: runs.map((r) => r.id) }, runId: null };
    }
    case 'import':
    case 'launch': {
      let listingId: string, title: string;
      if (intent.url) {
        await progress('Reading the listing page and collecting the photos');
        const imp = await importListing(ws, userId, intent.url);
        listingId = imp.listingId;
        title = (await withWorkspace(ws, (db) => one(db, 'select title from listings where id = $1', [listingId]))).title;
        if (intent.intent === 'import') {
          const gaps = imp.missing.length ? ` I couldn't find the ${imp.missing.join(', ')}; add them before confirming.` : '';
          return { reply: `${imp.created ? 'Imported' : 'You already have'} ${title}${imp.created ? ` with ${imp.photos} ${imp.photos === 1 ? 'photo' : 'photos'}` : ''}.${gaps} Check the facts and confirm you can use the photos, then say "launch" and I'll draft the posts.`, card: { type: 'listing', listingId }, runId: null };
        }
      } else {
        const { all, matches } = await withWorkspace(ws, (db) => resolveListings(db, intent.query, intent.listingId ?? ctx.listingId));
        if (!all.length) return { reply: 'You don\'t have a listing yet. Paste a listing link here, or add one under Listings.', card: { type: 'link', to: '/listings?add=1', label: 'Add a listing' }, runId: null };
        if (!matches.length) return { reply: `I couldn't tell which listing you mean. Which one?`, card: { type: 'choices', options: all.slice(0, 6).map((l) => ({ label: l.title, message: `Launch ${l.title}` })) }, runId: null };
        if (matches.length > 1) return { reply: 'More than one listing matches. Which one?', card: { type: 'choices', options: matches.slice(0, 6).map((l) => ({ label: l.title, message: `Launch ${l.title}` })) }, runId: null };
        if (intent.intent === 'import') return { reply: `${matches[0].title} is already in your listings.`, card: { type: 'listing', listingId: matches[0].id }, runId: null };
        listingId = matches[0].id; title = matches[0].title;
      }
      const run = await withWorkspace(ws, (db) => createLaunchRun(db, ws, userId, listingId, threadId));
      const status = await withWorkspace(ws, (db) => one(db, 'select status from workflow_runs where id = $1', [run.runId]));
      const reply = !run.created ? `A launch for ${title} is already in progress. Here it is.`
        : status.status === 'needs_input' ? `I've started a launch for ${title}. First confirm the listing facts and photo rights, then I'll draft the posts and a story.`
        : `On it. I'm drafting three Instagram posts for ${title}: two photos and a carousel. I'll tell you when they're ready to review.`;
      return { reply, card: { type: 'run', runId: run.runId, ...(status.status === 'needs_input' ? { action: 'verify', listingId } : {}) }, runId: run.runId };
    }
    case 'pause':
    case 'resume': {
      const pausing = intent.intent === 'pause';
      const runs = await withWorkspace(ws, (db) => runSummaries(db, `r.status in ('running','needs_review','scheduled','needs_attention') and r.paused = $1`, [!pausing]));
      const hit = pickRun(runs, intent.query, ctx.runId, ctx.listingId, intent.listingId);
      if (!hit.length) return { reply: pausing ? 'There is nothing running to pause.' : 'Nothing is paused.', ...none };
      if (hit.length > 1) return choose(intent.intent, hit);
      await withWorkspace(ws, (db) => pauseRun(db, ws, userId, hit[0].id, pausing));
      return { reply: pausing ? `Paused ${hit[0].listing_title}. Nothing new will publish until you resume. Posts already published stay up.` : `Resumed ${hit[0].listing_title}.`, card: { type: 'run', runId: hit[0].id }, runId: hit[0].id };
    }
    case 'cancel':
    case 'confirm_cancel': {
      const runs = await withWorkspace(ws, (db) => runSummaries(db, ACTIVE));
      const hit = pickRun(runs, intent.query, ctx.runId, ctx.listingId, intent.listingId);
      if (!hit.length) return { reply: 'There is no launch in progress to cancel.', ...none };
      if (hit.length > 1) return choose('cancel', hit);
      const r = hit[0];
      if (intent.intent === 'cancel') {
        // Cancelling stops scheduled posts, so the agent confirms it in one more step.
        return { reply: `Cancel the launch for ${r.listing_title}? Scheduled posts will be stopped. ${r.published ? `${r.published} already published will stay up.` : 'Nothing has been published yet.'}`, card: { type: 'choices', options: [{ label: `Yes, cancel ${r.listing_title}`, message: `confirm cancel ${r.listing_title}` }, { label: 'Keep it', message: 'What needs me?' }] }, runId: r.id };
      }
      await withWorkspace(ws, (db) => cancelRun(db, ws, userId, r.id));
      return { reply: `Cancelled the launch for ${r.listing_title}. Anything already published stays on Instagram.`, card: { type: 'run', runId: r.id }, runId: r.id };
    }
    case 'retry': {
      const runs = await withWorkspace(ws, (db) => runSummaries(db, `r.definition = 'listing_launch' and r.status = 'needs_attention'`));
      const hit = pickRun(runs, intent.query, ctx.runId, ctx.listingId, intent.listingId);
      if (!hit.length) return { reply: 'Nothing has failed, so there is nothing to retry.', ...none };
      if (hit.length > 1) return choose('retry', hit);
      const r = hit[0];
      const done = await withWorkspace(ws, async (db) => {
        if (await one(db, `select 1 from step_runs where run_id = $1 and status = 'failed'`, [r.id])) { await retryRun(db, ws, userId, r.id); return 'step'; }
        const ds = await many(db, `select id from deliveries where run_id = $1 and status = 'needs_attention'`, [r.id]);
        for (const d of ds) await retryDelivery(db, ws, userId, d.id);
        return ds.length ? 'posts' : 'none';
      });
      if (done === 'none') return { reply: `${r.listing_title} needs a decision I can't make for you. Open the run to see what it's asking.`, card: { type: 'run', runId: r.id }, runId: r.id };
      return { reply: done === 'step' ? `Retrying the failed step for ${r.listing_title}.` : `Retrying the post that needed attention for ${r.listing_title}. I check Instagram first, so it can't go out twice.`, card: { type: 'run', runId: r.id }, runId: r.id };
    }
    case 'rewrite': {
      const runs = await withWorkspace(ws, (db) => runSummaries(db, `r.definition = 'listing_launch' and r.status in ('needs_review','scheduled')`));
      const hit = pickRun(runs, intent.query, ctx.runId, ctx.listingId, intent.listingId);
      if (!hit.length) return { reply: 'There are no drafted posts to change right now.', ...none };
      if (hit.length > 1) return { reply: 'Which listing\'s posts? Open its run and ask me again there.', card: { type: 'runs', runIds: hit.map((r) => r.id) }, runId: null };
      const r = hit[0];
      const review = { type: 'run', runId: r.id, action: 'review' };
      if (!aiEnabled()) return { reply: 'I can\'t rewrite captions from chat on this workspace yet. You can edit them directly in Review.', card: review, runId: r.id };
      await progress('Rewriting the caption');
      const ctxData = await withWorkspace(ws, async (db) => {
        const posts = await many(db, `select p.id, p.slot, p.version, p.caption, (select count(*)::int from deliveries d where d.post_version_id = p.id and d.status in ('confirmed','publishing','unknown')) as locked,
            (select count(*)::int from approvals a where a.post_version_id = p.id and a.status = 'active') as approved
          from post_versions p join campaigns c on c.id = p.campaign_id where c.run_id = $1 and p.is_current order by p.slot`, [r.id]);
        const f = await one(db, `select lr.facts from campaigns c join listing_revisions lr on lr.id = c.listing_revision_id where c.run_id = $1`, [r.id]);
        return { posts, facts: f.facts };
      });
      // A caption can only say what the confirmed listing says. A different price has to be changed on the listing first.
      const asked = [...(intent.instruction ?? '').matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)([kKmM]\b)?/g)].map((m) => Number(m[1].replace(/,/g, '')) * (m[2] ? (/k/i.test(m[2]) ? 1e3 : 1e6) : 1));
      const wrong = asked.find((v) => ctxData.facts.price === undefined || Math.abs(v - ctxData.facts.price) > 0.5);
      if (wrong !== undefined) {
        const listed = ctxData.facts.price ? '$' + Number(ctxData.facts.price).toLocaleString('en-US') : 'no price';
        return { reply: `The confirmed listing says ${listed}, so I can't put $${wrong.toLocaleString('en-US')} in a caption. If the price changed, update the listing facts first; scheduled posts are stopped automatically when you do.`, card: r.listing_id ? { type: 'listing', listingId: r.listing_id } : review, runId: r.id };
      }
      const targets = ctxData.posts.filter((p) => (intent.slot ? p.slot === intent.slot : true) && !p.locked);
      if (!targets.length) return { reply: 'That post is already live, so I can\'t change it here. Edit it in Instagram.', card: review, runId: r.id };
      const out = await completeJson({
        tier: 'escalation',
        system: 'You revise Instagram captions for a US real estate agent. Apply exactly the requested change and keep everything else as it was: do not add hashtags, names, numbers or sentences that were not already there unless the agent asks for them. If asked for shorter, the result must have fewer characters than the original. Use only facts in the data. Do not invent features, prices or neighborhood claims, and never describe the kind of person who should live there. No emoji.',
        task: 'Return {"posts":[{"slot":<number>,"caption":"..."}]} with one entry per caption given, revised as the agent asked.',
        data: { request: intent.instruction, facts: ctxData.facts, captions: targets.map((p) => ({ slot: p.slot, caption: p.caption })) },
        schema: z.object({ posts: z.array(z.object({ slot: z.number().int(), caption: z.string().min(10).max(2200) })) }),
      });
      if (!out) return { reply: 'I couldn\'t rewrite that just now. You can edit the caption directly in Review.', card: review, runId: r.id };
      await withWorkspace(ws, (db) => recordUsage(db, ws, { runId: r.id, stage: 'chat_rewrite', kind: `model_${out.tier}`, units: out.inTokens + out.outTokens, costUsd: out.costUsd }));
      const changed: number[] = [], refused: string[] = [];
      let reapprove = false;
      for (const p of targets) {
        const next = out.data.posts.find((x) => x.slot === p.slot)?.caption;
        if (!next || next.trim() === p.caption.trim()) continue;
        const v = validateCaption(next, ctxData.facts);
        if (!v.ok) { refused.push(`Post ${p.slot}: ${v.warnings[0]}`); continue; }
        if (/\b(short|shorter|shorten|trim|tighten|cut)\b/i.test(intent.instruction ?? '') && next.length >= p.caption.length) { refused.push(`Post ${p.slot}: the rewrite did not come out shorter`); continue; }
        await editPost(ws, userId, p.id, { caption: next }, p.version);
        changed.push(p.slot); reapprove ||= p.approved > 0;
      }
      if (!changed.length) return { reply: refused.length ? `I didn't save the rewrite because it didn't match the listing facts.\n${refused.join('\n')}` : 'The caption already reads that way, so I left it as it is.', card: review, runId: r.id };
      return { reply: `Updated ${changed.length === 1 ? `post ${changed[0]}` : `posts ${changed.join(', ')}`} for ${r.listing_title}.${reapprove ? ' Those were already approved, so they need your approval again before they publish.' : ''} Have a look in Review.${refused.length ? `\nLeft unchanged: ${refused.join('; ')}` : ''}`, card: review, runId: r.id };
    }
  }
}

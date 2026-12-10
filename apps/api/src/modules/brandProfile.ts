// The brand setup: how the brand sounds, what it never sounds like, and the policies a reply may state.
// The answers are the owner's own words. Drafted replies follow the voice and may quote the policies exactly.
import { z } from 'zod';
import { audit, one, withWorkspace, type Db } from '../db.js';
import { completeJson } from '../lib/ai.js';
import { HttpError } from '../lib/http.js';
import { adapterFor, toProviderConnection } from '../providers/index.js';
import { recordUsage } from '../lib/usage.js';

const line = (max: number) => z.string().trim().max(max).optional().default('');
export const POLICY_KEYS = ['shipping', 'returns', 'sizing', 'payment', 'discounts', 'locations', 'contact', 'other'] as const;
export const NEVER = ['salesy', 'corporate', 'slang', 'emoji_heavy', 'pushy', 'overfamiliar', 'jokey'] as const;
const NEVER_TEXT: Record<(typeof NEVER)[number], string> = {
  salesy: 'hype or hard-sell language', corporate: 'stiff corporate wording', slang: 'slang or internet shorthand', emoji_heavy: 'more than one emoji',
  pushy: 'pressure or false urgency', overfamiliar: 'pet names or over-familiar terms', jokey: 'jokes or sarcasm',
};
export const profileInput = z.object({
  about: line(600), audience: line(400),
  voice: z.object({
    person: z.enum(['we', 'i']).default('we'), formality: z.enum(['relaxed', 'balanced', 'polished']).default('balanced'), emoji: z.enum(['never', 'sometimes', 'often']).default('sometimes'),
    greeting: line(60), signoff: line(60), summary: line(900), phrases: z.array(z.string().trim().min(1).max(80)).max(12).default([]), avoid: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    samples: z.array(z.string().trim().min(1).max(1200)).max(12).default([]),
  }).default({}),
  never: z.array(z.enum(NEVER)).max(NEVER.length).default([]),
  policies: z.object(Object.fromEntries(POLICY_KEYS.map((k) => [k, line(600)])) as Record<(typeof POLICY_KEYS)[number], ReturnType<typeof line>>).default({}),
  done: z.boolean().optional(),
});
export type BrandProfile = z.infer<typeof profileInput> & { completedAt?: string | null };

export async function getProfile(db: Db, ws: string): Promise<BrandProfile> {
  const w = await one(db, 'select brand_profile from workspaces where id = $1', [ws]);
  return { ...profileInput.parse(w?.brand_profile ?? {}), completedAt: (w?.brand_profile?.completedAt as string) ?? null };
}
export async function saveProfile(db: Db, ws: string, userId: string, raw: unknown) {
  const cur = await getProfile(db, ws);
  const { done, ...b } = profileInput.parse(raw);
  const next = { ...b, completedAt: done ? cur.completedAt ?? new Date().toISOString() : cur.completedAt ?? null };
  await db.query('update workspaces set brand_profile = $2 where id = $1', [ws, JSON.stringify(next)]);
  await audit(db, ws, { type: 'user', id: userId }, 'brand_profile.saved', ws, { done: Boolean(next.completedAt) });
  return next;
}

/** What a drafted reply is told about the brand: its voice in a few lines, and the policies it may state as written. */
export function forPrompt(p: BrandProfile | null) {
  if (!p) return null;
  const v = p.voice, policies = Object.fromEntries(POLICY_KEYS.filter((k) => p.policies[k]).map((k) => [k, p.policies[k]]));
  const voice = [
    `Write as "${v.person === 'i' ? 'I' : 'we'}".`, v.formality === 'relaxed' ? 'Relaxed and warm.' : v.formality === 'polished' ? 'Polished and courteous.' : 'Friendly and clear.',
    v.emoji === 'never' ? 'Never use emoji.' : v.emoji === 'often' ? 'An emoji is welcome, one per reply.' : 'An emoji only now and then.',
    v.greeting ? `Greet like: "${v.greeting}".` : '', v.signoff ? `Sign off like: "${v.signoff}".` : '', v.summary,
    v.phrases.length ? `Phrases the brand uses: ${v.phrases.join('; ')}.` : '', v.avoid.length ? `Never use these words: ${v.avoid.join(', ')}.` : '',
    p.never.length ? `Never sound like: ${p.never.map((k) => NEVER_TEXT[k]).join('; ')}.` : '',
  ].filter(Boolean).join(' ');
  if (!p.about && !Object.keys(policies).length && !v.summary && !p.completedAt) return null;
  return { about: p.about || undefined, audience: p.audience || undefined, voice, policies, ...(v.samples.length ? { examples: v.samples.slice(0, 4).map((x) => x.slice(0, 300)) } : {}) };
}
/** The policies as one text, for checking that a reply's promise is something the brand actually said. */
export const policyText = (p: BrandProfile | null) => (p ? POLICY_KEYS.map((k) => p.policies[k]).filter(Boolean).join(' \n ') : '');

// Lenient on the way in: whatever shape the model answers in is trimmed to fit, not thrown away.
const words = z.array(z.unknown()).catch([]).transform((a) => a.map((x) => String(x ?? '').trim()).filter(Boolean));
const voiceSchema = z.object({ summary: z.string().catch(''), phrases: words, avoid: words, person: z.enum(['we', 'i']).catch('we'), formality: z.enum(['relaxed', 'balanced', 'polished']).catch('balanced'), emoji: z.enum(['never', 'sometimes', 'often']).catch('sometimes') });
const VOICE_SYSTEM = `You study how a small brand writes, from samples of its own captions and replies, and describe its voice so another writer can match it.
Look at five things: how sentences are built (length, fragments, punctuation, line breaks); word choice (plain or elevated, signature phrases); tone (energy, warmth, humour); how it tells things (story, detail, direct statement); and what it stands for.
"summary": four to six plain sentences a writer could follow, about how to write, never about what to sell. "phrases": short phrases the brand really uses, copied from the samples. "avoid": words or habits conspicuously absent that a generic writer would add.
"person": "we" or "i", as the samples speak. "formality" and "emoji": what the samples show. Describe only what the samples show; do not flatter.`;

/** Reads the owner's own writing and describes the voice. The owner edits the result before it is saved. */
export async function analyzeVoice(ws: string, raw: unknown) {
  const b = z.object({ samples: z.array(z.string().trim().min(1).max(1200)).min(2, 'Add at least two samples of your own writing.').max(12) }).parse(raw);
  const r = await completeJson({ tier: 'fast', system: VOICE_SYSTEM, task: 'Reply with {"summary":"...","phrases":[],"avoid":[],"person":"we","formality":"balanced","emoji":"sometimes"}.', data: { samples: b.samples }, schema: voiceSchema as unknown as z.ZodType<Record<string, unknown>>, maxTokens: 700 });
  if (!r) throw new HttpError(503, 'The voice could not be read just now. Describe it in your own words below, or try again.');
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'brand_voice', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd }));
  const d = r.data as { summary: string; phrases: string[]; avoid: string[]; person: 'we' | 'i'; formality: 'relaxed' | 'balanced' | 'polished'; emoji: 'never' | 'sometimes' | 'often' };
  if (!d.summary.trim()) throw new HttpError(503, 'The voice could not be read just now. Describe it in your own words below, or try again.');
  return { ...d, summary: d.summary.trim().slice(0, 900), phrases: d.phrases.map((x) => x.slice(0, 80)).slice(0, 10), avoid: d.avoid.map((x) => x.slice(0, 60)).slice(0, 10) };
}

/** The account's own recent captions, offered as writing samples. */
export async function captionSamples(db: Db) {
  const conn = await one(db, `select * from connections where state = 'active' order by created_at limit 1`);
  if (!conn) return [];
  try { return (await adapterFor(conn.provider).recentMedia(toProviderConnection(conn), 12)).map((m) => (m.caption ?? '').trim()).filter((c) => c.length >= 20).slice(0, 8); } catch { return []; }
}

const amounts = (t: string) => [...t.matchAll(/\$\s?[\d,]+(?:\.\d+)?|\b\d+(?:\.\d+)?\s?%/g)].map((m) => m[0].replace(/\s/g, '')).sort().join('|');
/** The voice a caption should be written in, or null when the brand has not described one. */
export async function captionVoice(ws: string): Promise<string | null> {
  const p = await withWorkspace(ws, (db) => getProfile(db, ws)).catch(() => null);
  return p && (p.voice.summary || p.completedAt) ? forPrompt(p)?.voice ?? null : null;
}
const REWRITE = `You rewrite an Instagram caption so it sounds like the brand described in "voice". Change how it is said, never what is said:
keep every name, price, size and claim exactly as given, add no new facts, promises or hashtags, and keep it about the same length. Reply with {"caption":"..."}.`;
/**
 * A caption written from fixed wording, said again in the brand's voice. The rewrite is kept only when it states
 * the same amounts and passes the caller's own check; otherwise the original stands.
 */
export async function inVoice(ws: string, caption: string, ok: (c: string) => boolean): Promise<string> {
  const voice = await captionVoice(ws);
  if (!voice || caption.trim().length < 12) return caption;
  const r = await completeJson({ tier: 'fast', system: REWRITE, task: 'Rewrite the caption.', data: { voice, caption }, schema: z.object({ caption: z.string().min(8).max(2200) }), maxTokens: 500 }).catch(() => null);
  if (!r) return caption;
  await withWorkspace(ws, (db) => recordUsage(db, ws, { stage: 'caption_voice', kind: `model_${r.tier}`, units: r.inTokens + r.outTokens, costUsd: r.costUsd })).catch(() => {});
  const next = r.data.caption.trim();
  return amounts(next) === amounts(caption) && next.length <= Math.max(220, caption.length * 2) && !/#\w/.test(next.replace(caption, '')) && ok(next) ? next : caption;
}

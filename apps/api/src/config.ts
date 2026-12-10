import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const envFile = resolve(ROOT, process.env.ENV_FILE ?? '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const env = (k: string, d = '') => process.env[k] ?? d;

export const config = {
  ownerUrl: env('DATABASE_OWNER_URL', 'postgres://realtoros_owner:owner@localhost:5432/realtoros'),
  appUrl: env('DATABASE_APP_URL', 'postgres://realtoros_app:app@localhost:5432/realtoros'),
  port: Number(env('PORT', '4000')),
  publicBaseUrl: env('PUBLIC_BASE_URL', 'http://localhost:4000').replace(/\/$/, ''),
  webOrigin: env('WEB_ORIGIN', 'http://localhost:5173'),
  sessionSecret: env('SESSION_SECRET', 'dev-session-secret-change-me-please'),
  tokenEncKey: env('TOKEN_ENC_KEY', '0'.repeat(64)),
  providerMode: env('PROVIDER_MODE', 'sandbox') as 'sandbox' | 'instagram' | 'composio' | 'outstand',
  outstandKey: env('OUTSTAND_API_KEY'),
  outstandWebhookSecret: env('OUTSTAND_WEBHOOK_SECRET'),
  composioKey: env('COMPOSIO_API_KEY'),
  composioAuthConfigId: env('COMPOSIO_INSTAGRAM_AUTH_CONFIG_ID'),
  instagramAppId: env('INSTAGRAM_APP_ID'),
  instagramAppSecret: env('INSTAGRAM_APP_SECRET'),
  openrouterKey: env('OPENROUTER_API_KEY'),
  firecrawlKey: env('FIRECRAWL_API_KEY'),
  // Public Instagram posts by topic and by account, for the Engage list. Empty means that list is not available.
  scrapeCreatorsKey: env('SCRAPECREATORS_API_KEY'),
  scrapeCreatorsBase: env('SCRAPECREATORS_BASE', 'https://api.scrapecreators.com'),
  /** Path to a Chromium binary. With it, posts are rendered by Forme itself; without it, by the plain renderer. */
  chromiumPath: env('CHROMIUM_PATH'),
  /** Where this server can reach itself, for the renderer. */
  internalBaseUrl: env('INTERNAL_BASE_URL', `http://127.0.0.1:${env('PORT', '4000')}`),
  fastModel: env('FAST_MODEL', 'google/gemini-2.5-flash-lite'),
  escalationModel: env('ESCALATION_MODEL', 'google/gemini-3.8-flash'),
  // The model that decides which product a post shows. Empty uses the escalation model.
  matchModel: env('MATCH_MODEL', ''),
  storageDriver: env('STORAGE_DRIVER', 'local') as 'local' | 's3',
  s3: { endpoint: env('S3_ENDPOINT'), bucket: env('S3_BUCKET'), key: env('S3_ACCESS_KEY_ID'), secret: env('S3_SECRET_ACCESS_KEY') },
  dataDir: resolve(ROOT, env('DATA_DIR', '.data')),
  alertWebhook: env('ALERT_WEBHOOK_URL'),
  /** Square: the app's id and secret from the Square developer console, and which Square environment it talks to. */
  squareAppId: (process.env.SQUARE_APP_ID ?? '').trim(), squareAppSecret: (process.env.SQUARE_APP_SECRET ?? '').trim(),
  squareEnv: (process.env.SQUARE_ENV ?? 'production').trim().toLowerCase(), squareApiBase: (process.env.SQUARE_API_BASE ?? '').trim().replace(/\/$/, ''),
  /** Which product this deployment is: 'realtor' (the default) or 'fashion'. */
  product: (process.env.PRODUCT ?? 'realtor').trim().toLowerCase(),
  /** Emails of the people who run the product and may open the admin area. Comma-separated. */
  adminEmails: (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
  resendKey: env('RESEND_API_KEY'),
  digestFrom: env('DIGEST_FROM', 'RealtorOS <digest@example.com>'),
  /** A delivery later than this is not published; the agent reschedules it instead. */
  latePublishMaxMinutes: Number(env('LATE_PUBLISH_MAX_MINUTES', '120')),
  isProd: env('NODE_ENV') === 'production',
  // How many proxies sit in front of the app. Behind one (Railway, Render), the visitor's address is the last X-Forwarded-For entry.
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === 'production' ? 1 : 0)),
};

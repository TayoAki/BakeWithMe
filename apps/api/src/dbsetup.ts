// Creates roles and the database if missing, runs queue and app migrations, grants the app role.
import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runMigrations } from 'graphile-worker';
import { config, ROOT } from './config.js';

const owner = new URL(config.ownerUrl);
const app = new URL(config.appUrl);
const dbName = owner.pathname.slice(1);

async function bootstrap() {
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl) return;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  for (const u of [owner, app]) {
    const exists = await admin.query('select 1 from pg_roles where rolname=$1', [u.username]);
    if (!exists.rowCount) await admin.query(`create role "${u.username}" login password '${decodeURIComponent(u.password).replace(/'/g, "''")}'`);
  }
  const db = await admin.query('select 1 from pg_database where datname=$1', [dbName]);
  if (!db.rowCount) await admin.query(`create database "${dbName}" owner "${owner.username}"`);
  await admin.end();
  const ext = new pg.Client({ connectionString: adminUrl.replace(/\/[^/?]*(\?|$)/, `/${dbName}$1`) });
  await ext.connect();
  await ext.query('create extension if not exists pgcrypto');
  await ext.end();
}

export async function setup() {
  await bootstrap();
  await runMigrations({ connectionString: config.ownerUrl });
  const c = new pg.Client({ connectionString: config.ownerUrl });
  await c.connect();
  await c.query('create table if not exists schema_migrations(name text primary key, applied_at timestamptz not null default now())');
  const dir = resolve(ROOT, 'db/migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const done = await c.query('select 1 from schema_migrations where name=$1', [f]);
    if (done.rowCount) continue;
    await c.query('begin');
    await c.query(readFileSync(resolve(dir, f), 'utf8'));
    await c.query('insert into schema_migrations(name) values ($1)', [f]);
    await c.query('commit');
    console.log('applied', f);
  }
  await c.end();
}

if (process.argv[1]?.endsWith('dbsetup.ts')) {
  setup().then(() => { console.log('database ready'); process.exit(0); }, (e) => { console.error(e); process.exit(1); });
}

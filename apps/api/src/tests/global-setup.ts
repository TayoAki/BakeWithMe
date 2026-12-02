import pg from 'pg';
export default async function () {
  const owner = process.env.TEST_DATABASE_OWNER_URL ?? 'postgres://realtoros_owner:owner@localhost:5432/realtoros_test';
  const admin = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  await c.query('drop database if exists realtoros_test with (force)');
  await c.query('create database realtoros_test owner realtoros_owner');
  await c.end();
  const e = new pg.Client({ connectionString: admin.replace(/\/postgres$/, '/realtoros_test') });
  await e.connect(); await e.query('create extension if not exists pgcrypto'); await e.end();
  process.env.DATABASE_OWNER_URL = owner;
  process.env.DATABASE_APP_URL = process.env.TEST_DATABASE_APP_URL ?? 'postgres://realtoros_app:app@localhost:5432/realtoros_test';
  process.env.ENV_FILE = '.env.does-not-exist';
  const { setup } = await import('../dbsetup.js');
  await setup();
}

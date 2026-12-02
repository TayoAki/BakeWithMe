import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['src/tests/**/*.test.ts'],
    globalSetup: ['src/tests/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      ENV_FILE: '.env.does-not-exist',
      DATABASE_OWNER_URL: process.env.TEST_DATABASE_OWNER_URL ?? 'postgres://realtoros_owner:owner@localhost:5432/realtoros_test',
      DATABASE_APP_URL: process.env.TEST_DATABASE_APP_URL ?? 'postgres://realtoros_app:app@localhost:5432/realtoros_test',
      PROVIDER_MODE: 'sandbox', STORAGE_DRIVER: 'local', DATA_DIR: '.data/test', OPENROUTER_API_KEY: '',
      PUBLIC_BASE_URL: 'http://localhost:4000', TOKEN_ENC_KEY: '2'.repeat(64),
    },
  },
});

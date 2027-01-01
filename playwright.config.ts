import { defineConfig } from '@playwright/test';
import { within } from './tests/limit.ts';

// Uses the installed Microsoft Edge, no browser is downloaded.
// It finds no other computer, so that no test ever reaches the real EVE or its pictures.
const edge = {
  // Else the pages are English, see src/lib/i18n.ts.
  locale: 'de-DE',
  channel: 'msedge',
  launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] },
};

export default defineConfig({
  testDir: 'tests/browser',
  globalSetup: './tests/browser/build.ts',
  // Each worker runs a database and an app of its own.
  workers: 2,
  forbidOnly: !!process.env.CI,
  // The computers of GitHub are shared and at times half as fast.
  timeout: process.env.CI ? within(60_000) : 30_000,
  // The values of 50 fits take almost five seconds on a fast computer.
  expect: { timeout: within(5000) },
  projects: [
    { name: 'desktop', use: { ...edge, viewport: { width: 1920, height: 950 } } },
    { name: 'phone', use: { ...edge, viewport: { width: 360, height: 800 } } },
  ],
});

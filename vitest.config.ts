import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/*.test.ts'] } },
      // Only this project needs the built app, so unit tests alone stay quick.
      {
        extends: true,
        test: { name: 'server', include: ['tests/server/*.test.ts'], globalSetup: 'tests/server/global-setup.ts' },
      },
    ],
  },
});

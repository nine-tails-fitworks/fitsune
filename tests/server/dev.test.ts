import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, test, vi } from 'vitest';
import { startFakeEve } from '../../tools/fake-eve/server.ts';
import { freePort } from './harness.ts';

// The server of "npm run dev" in a process of its own. A line on stdin says that the database is ready.
const SCRIPT = `
  const { devServer } = await import('./tools/dev.ts');
  const { server, ready } = await devServer(Number(process.env.PORT), async () => {});
  await server.listen();
  process.stdin.once('data', () => { ready(); console.log('READY'); });
  console.log('LISTENING');`;

test('the dev server waits for the database and never prints a query', { timeout: 60_000 }, async () => {
  const eve = await startFakeEve();
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', SCRIPT], {
    env: {
      ...process.env,
      // Vitest sets these, and SvelteKit and vite behave differently with them.
      VITEST: undefined,
      TEST: undefined,
      NODE_ENV: 'development',
      CI: 'true',
      PORT: String(port),
      ORIGIN: url,
      DATABASE_URL: 'postgres://127.0.0.1:1/test',
      EVE_CLIENT_ID: 'test-client',
      EVE_CLIENT_SECRET: 'test-client-secret-0001',
      ESI_CONTACT: 'test@fitsune.invalid',
      TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
      EVE_SSO_URL: eve.url,
      EVE_ESI_URL: eve.url,
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
  const closed = once(child, 'close');
  const printed = (text: string) => vi.waitFor(() => expect(output).toContain(text), { timeout: 30_000, interval: 50 });
  try {
    await printed('LISTENING');
    for (const path of ['/', '/auth/callback?code=SECRET-code&state=SECRET-state', '/health']) {
      const response = await fetch(url + path, { redirect: 'manual' });
      expect(response.status, path).toBe(503);
      const html = await response.text();
      expect(html).toContain('Fitsune startet noch');
      // Reloads the same address, without repeating it in the page.
      expect(html).toContain('<meta http-equiv="refresh" content="2">');
      expect(html).not.toContain('SECRET');
    }
    // A form is not sent again: the reload goes to the start page.
    const posted = await fetch(`${url}/auth/login`, { method: 'POST' });
    expect(posted.status).toBe(503);
    expect(await posted.text()).toContain('<meta http-equiv="refresh" content="2; url=/">');

    child.stdin.write('\n');
    await printed('READY');
    const paths = ['/?a=SECRET-a', '/health?b=SECRET-b', '/auth/callback?code=SECRET-code&state=SECRET-state', '/nirgendwo?c=SECRET-c'];
    for (const path of paths) await (await fetch(url + path, { redirect: 'manual' })).text();
    await (await fetch(`${url}/fits?/SECRET-action`, { method: 'POST', redirect: 'manual' })).text();
    for (const line of ['GET /auth/callback', 'GET /nirgendwo', 'POST /fits']) await printed(line);
    expect(output).not.toContain('SECRET');
    expect(output).not.toMatch(/\?\S/);
  } finally {
    child.kill();
    await closed;
    await eve.stop();
  }
});

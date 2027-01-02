import { LEGAL } from '../../src/lib/legal.ts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { testDatabase, type TestDatabase } from './database.ts';
import { startApp, type App } from './harness.ts';

let database: TestDatabase;
let app: App;
beforeAll(async () => {
  database = await testDatabase();
  app = await startApp({ DATABASE_URL: database.url });
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
});

const GERMAN = { headers: { 'accept-language': 'de' } };

test('every page has the security headers', async () => {
  for (const path of ['/', '/nowhere']) {
    const { headers } = await fetch(app.url + path);
    const csp = headers.get('content-security-policy')!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self' https://login.eveonline.com");
    expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval' 'nonce-[^' ]+';/);
    expect(csp).not.toMatch(/unsafe-inline|'unsafe-eval'|\*/);
    expect(headers.get('strict-transport-security')).toMatch(/max-age=31536000/);
    expect(headers.get('referrer-policy')).toBe('same-origin');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('permissions-policy')).toContain('camera=()');
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
  }
});

test('so have files, redirects and errors that never reach a page', async () => {
  const script = /\/_app\/immutable\/[^"' ]+\.js/.exec(await (await fetch(app.url + '/')).text())![0];
  const statuses: number[] = [];
  for (const [path, init] of [[script], ['/favicon.svg'], ['/favicon.ico'], ['/apple-touch-icon.png'], ['/_app/version.json'], ['/crew/'], ['/_app/immutable/none.js'], ['/favicon.svg', { method: 'POST' }]] as [string, RequestInit?][]) {
    const { status, headers } = await fetch(app.url + path, { redirect: 'manual', ...init });
    statuses.push(status);
    expect(headers.get('content-security-policy'), path).toContain("default-src 'none'");
    expect(headers.get('strict-transport-security'), path).toMatch(/max-age=31536000/);
    expect(headers.get('x-content-type-options'), path).toBe('nosniff');
    for (const name of ['referrer-policy', 'permissions-policy', 'cross-origin-opener-policy']) expect(headers.has(name), `${path} ${name}`).toBe(true);
  }
  expect(statuses).toEqual([200, 200, 200, 200, 200, 308, 404, 405]);
});

test('the start page is German and carries the legal notice', async () => {
  const body = await (await fetch(app.url + '/', GERMAN)).text();
  expect(body).toContain('<html lang="de" data-language="de" data-theme="werkstatt">');
  for (const text of [LEGAL.line, LEGAL.full]) expect(body).toContain(text);
  // The company has a new name, the licence still wants the old one.
  for (const name of ['Fenris Creations', '© CCP hf.']) expect(body).toContain(name);
});

test('a form from another origin is refused', async () => {
  const response = await fetch(app.url + '/', {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'a=1',
  });
  expect(response.status).toBe(403);
});

test.each([
  ['a JSON body', { origin: 'https://evil.example', 'content-type': 'application/json' }, '{}'],
  ['no content type', { origin: 'https://evil.example' }, undefined],
  ['a JSON body and no Origin', { 'content-type': 'application/json' }, '{}'],
  ['neither content type nor Origin', {}, undefined],
  ['the origin null', { origin: 'null', 'content-type': 'application/json' }, '{}'],
])('a change with %s is refused', async (_, headers, body) => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    expect((await fetch(app.url + '/auth/logout', { method, headers, body, redirect: 'manual' })).status).toBe(403);
  }
});

test('a change from our own origin passes, whatever its content type', async () => {
  for (const headers of [new Headers(), new Headers({ 'content-type': 'application/json' })]) {
    const response = await app.client().fetch('/auth/logout', { method: 'POST', headers });
    expect(response.status).toBe(303);
  }
});

test('error answers without a page have a policy too', async () => {
  const response = await app.client().fetch('/auth/callback');
  expect(response.status).toBe(400);
  const csp = response.headers.get('content-security-policy')!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("form-action 'self' https://login.eveonline.com");
});

test('an answer without a database has the security headers too', async () => {
  const offline = await startApp();
  try {
    const browser = offline.client();
    browser.cookies.set('__Host-session', 'a'.repeat(43));
    const response = await browser.fetch('/');
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('nicht erreichbar');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    for (const name of ['strict-transport-security', 'referrer-policy', 'x-content-type-options', 'permissions-policy', 'cross-origin-opener-policy']) {
      expect(response.headers.has(name)).toBe(true);
    }
    expect(browser.cookies.has('__Host-session')).toBe(true);
  } finally {
    await offline.stop();
  }
});

test('every script of a page carries the nonce of its own answer', async () => {
  const nonces = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const response = await fetch(app.url + '/');
    const nonce = /'nonce-([^']+)'/.exec(response.headers.get('content-security-policy')!)![1]!;
    const scripts = (await response.text()).match(/<script[^>]*>/g);
    expect(scripts).toEqual([`<script nonce="${nonce}">`]);
    nonces.add(nonce);
  }
  expect(nonces.size).toBe(2);
});

test('health says only whether the server and the worker are there', async () => {
  const response = await fetch(app.url + '/health');
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('{"status":"ok","worker":"missing"}');
});

test('an unknown page shows no stack trace', async () => {
  const response = await fetch(app.url + '/nowhere', GERMAN);
  expect(response.status).toBe(404);
  const body = await response.text();
  expect(body).toContain('Seite nicht gefunden');
  expect(body).not.toMatch(/not found/i);
  expect(body).not.toContain('node_modules');
  expect(body).not.toMatch(/\bat /);
});

test('the app refuses to start without a setting and names it', async () => {
  await expect(startApp({ ESI_CONTACT: undefined })).rejects.toThrow(/did not start[\s\S]*ESI_CONTACT/);
});

test('the policy lets forms reach a local fake SSO', async () => {
  const local = await startApp({ EVE_SSO_URL: 'http://localhost:1' });
  try {
    const { headers } = await fetch(local.url + '/');
    expect(headers.get('content-security-policy')).toContain("form-action 'self' http://localhost:1 ");
  } finally {
    await local.stop();
  }
});

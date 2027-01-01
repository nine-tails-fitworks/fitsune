import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { GROUPS } from '../../src/lib/server/scopes.ts';
import { decryptToken, storeToken } from '../../src/lib/server/tokens.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { answerEve } from './harness.ts';

const MARA = 90000001;
const NAME = 'Mara Testpilot';
const SCOPES = GROUPS.skills.scopes.slice(0, 2);

let eve: FakeEve;
let database: TestDatabase;
let sql: Sql;
let env: Record<string, string>;
beforeAll(async () => {
  [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  sql = database.sql;
  env = {
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await database?.drop();
  await eve?.stop();
});

async function giveToken(scopes: string[] = SCOPES): Promise<string> {
  const callback = await answerEve((await getSso().authorizeUrl('state', scopes)).href, MARA);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  expect(await storeToken(sql, MARA, { refreshToken: refreshToken! }, scopes)).toBe(true);
  return refreshToken!;
}
const stored = async () => {
  const [row] = await sql<{ ciphertext: Buffer; keyId: string }[]>`
    select ciphertext, key_id as "keyId" from character_token where character_id = ${MARA}`;
  return row ? decryptToken(row, MARA, getConfig().tokenKeys) : null;
};
let first: string;
let accountId: string;
beforeEach(async () => {
  await sql`delete from account`;
  const [account] = await sql<{ id: string }[]>`insert into account default values returning id`;
  accountId = account!.id;
  await sql`insert into character (id, account_id, name, owner_hash) values (${MARA}, ${accountId}, ${NAME}, 'owner-mara')`;
  first = await giveToken();
});

function start(...args: string[]) {
  return startWith({}, ...args);
}
function startWith(more: Record<string, string>, ...args: string[]) {
  const child = spawn(process.execPath, ['tools/sso-facts.ts', ...args], { env: { ...process.env, ...env, ...more }, timeout: 20_000 });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
  const done = once(child, 'close').then(([code]) => ({ code: code as number, output }));
  return { child, done, output: () => output };
}
function noSecrets(output: string, ...more: (string | null)[]) {
  for (const secret of ['eyJ', 'owner-mara', String(MARA), accountId, first, ...more]) {
    if (secret) expect(output).not.toContain(secret);
  }
}

test('prints facts about the stored login and no value', async () => {
  const { code, output } = await start(NAME).done;
  expect(code).toBe(0);
  for (const line of ['Algorithmus RS256', `Aussteller ${eve.url}`, 'owner vorhanden', 'Refresh-Token hat gewechselt']) {
    expect(output).toContain(line);
  }
  expect(output).toContain('esi-skills.read_skills.v1');
  // The rotated token is stored like everywhere.
  const now = await stored();
  expect(now).not.toBe(first);
  noSecrets(output, now);
});

test('ends nothing without an option', async () => {
  await start(NAME).done;
  expect(eve.requests.filter((r) => r.route === 'POST /v2/oauth/revoke')).toEqual([]);
});

test('with --widerruf says so first, then tells how a revoked token is answered', async () => {
  const { code, output } = await start(NAME, '--widerruf').done;
  expect(code).toBe(0);
  expect(output.indexOf('Achtung')).toBe(0);
  for (const line of [
    'Widerruf von EVE bestätigt',
    'Access-Token nach dem Widerruf bei ESI angenommen',
    'Erneuern mit totem Token: invalid_grant',
    'Widerruf eines toten Tokens: ohne Fehler',
  ]) {
    expect(output).toContain(line);
  }
  expect(await stored()).toBeNull();
  noSecrets(output);
});

test('says which check refused a token', async () => {
  eve.signWith({ owner: undefined });
  try {
    const { code, output } = await start(NAME).done;
    expect(code).toBe(1);
    expect(output).toContain('Token abgelehnt, Prüfung: owner');
    noSecrets(output, await stored());
  } finally {
    eve.signWith({});
  }
});

test('an unknown name gets a hint and no stack trace', async () => {
  const { code, output } = await start('Niemand').done;
  expect(code).toBe(1);
  expect(output).toContain('kein gespeichertes Token');
  expect(output).not.toContain('    at ');
});

const REVOKE = 'POST /v2/oauth/revoke';

const TOKEN = 'POST /v2/oauth/token';
const SKILL_LIST = 'GET /characters/{id}/skills';
const CCP_PAGE = 'Third-Party Applications';

/** Changes the fake when the nth revocation arrives, before it is answered. */
function onRevocation(nth: number, change: () => void): () => void {
  const push = eve.requests.push;
  let seen = 0;
  eve.requests.push = (...requests) => {
    if (requests[0]!.route === REVOKE && ++seen === nth) change();
    return push.apply(eve.requests, requests);
  };
  return () => void (eve.requests.push = push);
}

test('an unconfirmed revocation says nothing about what a revocation does', async () => {
  const mend = eve.fail(REVOKE, 500);
  try {
    const { code, output } = await start(NAME, '--widerruf').done;
    expect(code).toBe(1);
    expect(output).toContain('Widerruf von EVE nicht bestätigt');
    expect(output).toContain(CCP_PAGE);
    for (const claim of ['nach dem Widerruf', 'wirkt nicht sofort', 'totes Token', 'toten Tokens']) {
      expect(output).not.toContain(claim);
    }
    noSecrets(output);
  } finally {
    mend();
  }
});

test('a token that stays alive and cannot be revoked is named, with what to do', async () => {
  // The first revocation is answered but keeps the token, the second one fails.
  const keep = eve.fail(REVOKE, 200);
  let mend = () => {};
  const restore = onRevocation(2, () => (mend = eve.fail(REVOKE, 500)));
  try {
    const { code, output } = await start(NAME, '--widerruf').done;
    expect(code).toBe(1);
    expect(output).toContain('Erneuern nach dem Widerruf klappt noch');
    expect(output).toContain(CCP_PAGE);
    expect(output).not.toContain('totes Token');
    noSecrets(output);
  } finally {
    restore();
    keep();
    mend();
  }
});

test('an outage after the revocation is not the answer to a dead token', async () => {
  let mend = () => {};
  const restore = onRevocation(1, () => (mend = eve.fail(TOKEN, 500)));
  try {
    eve.requests.length = 0;
    const { output } = await start(NAME, '--widerruf').done;
    expect(output).toContain('Nicht klar: Erneuern nach dem Widerruf fehlgeschlagen (UNAVAILABLE)');
    for (const claim of ['totes Token', 'toten Tokens', 'klappt noch']) expect(output).not.toContain(claim);
  } finally {
    restore();
    mend();
  }
});

test.each([
  ['an outage', 500],
  ['an unreadable answer', 200],
])('%s of ESI says nothing about the access token', async (_, status) => {
  const mend = eve.fail(SKILL_LIST, status);
  try {
    const { output } = await start(NAME, '--widerruf').done;
    expect(output).toContain('Access-Token bei ESI nicht prüfbar');
    expect(output).not.toContain('angenommen (');
    expect(output).not.toMatch(/bei ESI (angenommen|abgelehnt)/);
  } finally {
    mend();
  }
});

test('a renewal after the revocation that fails its check still counts as alive and is revoked', async () => {
  const push = eve.requests.push;
  // From the revocation on EVE issues tokens without an owner.
  eve.requests.push = (...requests) => {
    if (requests[0]!.route === REVOKE) eve.signWith({ owner: undefined });
    return push.apply(eve.requests, requests);
  };
  try {
    eve.requests.length = 0;
    // EVE answers the first revocation but keeps the token.
    const mend = eve.fail(REVOKE, 200);
    const run = start(NAME, '--widerruf');
    await vi.waitFor(() => expect(eve.requests.some((r) => r.route === REVOKE)).toBe(true), { timeout: 10_000, interval: 5 });
    mend();
    const { output } = await run.done;
    expect(output).toContain('Erneuern nach dem Widerruf klappt noch');
    expect(output).not.toContain('andere Antwort');
    expect(eve.requests.filter((r) => r.route === REVOKE)).toHaveLength(2);
  } finally {
    eve.requests.push = push;
    eve.signWith({});
  }
});

test.each([
  ['npm swallowed it', { npm_config_widerruf: 'true' }, [NAME]],
  ['it is misspelled', {}, [NAME, '--widerrufen']],
])('an option that would be lost stops the tool: %s', async (_, more, args) => {
  const { code, output } = await startWith(more as Record<string, string>, ...args).done;
  expect(code).toBe(1);
  expect(output).toContain('npm run sso:facts -- "Name');
  expect(output).not.toContain('Algorithmus');
});

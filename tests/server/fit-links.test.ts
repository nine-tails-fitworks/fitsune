// A fit shared by link: a copy of one moment, for whoever has the address, and nothing else of whoever has shared it.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { cleanUp } from '../../src/lib/server/cleanup.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { createLink, endLink, listLinks, MAX_LINKS, openLink } from '../../src/lib/server/fits/links.ts';
import { createFit, deleteFit, saveVersion, updateDetails } from '../../src/lib/server/fits/store.ts';
import { contents } from './database.ts';
import type { Client } from './harness.ts';
import { ALPHA, MARA, place, post, startRooms, type RoomWorld } from './room-cast.ts';

let world: RoomWorld;
let sql: Sql;
let [mara, fit] = ['', ''];
/** As the reader stores it. Its owner once had another name for it. */
const ESF = '%esf/1\nRifter "Alt von ""Erwin"""\n\n200mm AutoCannon I\n\nDamage Control I\n';
const NAME = 'Zum Teilen';
beforeAll(async () => {
  world = await startRooms();
  sql = world.sql;
}, 120_000);
afterAll(() => world?.stop());
beforeEach(async () => {
  await world.reset();
  mara = await place(sql, MARA, { name: 'Mara Testpilot' });
  // So that it is this account that she logs in to.
  await sql`update character set owner_hash = 'owner-mara', login_allowed = true where id = ${MARA}`;
  fit = await stored(mara);
});

async function stored(account: string, name = NAME): Promise<string> {
  const { fitId } = await createFit(sql, account, { name: 'Alt', shipTypeId: 587, esf: ESF }, { origin: 'text' });
  await updateDetails(sql, account, fitId, { name, note: 'Geheime Notiz', tags: ['geheimer-tag'] });
  return fitId;
}
const link = async (account = mara, fitId = fit) => (await createLink(sql, account, fitId))!.token;
const nobodyKnows = 'A'.repeat(43);
const pathsOf = (token: string) => [`/teilen/${token}`, `/teilen/${token}/__data.json`, `/werkbank?teilen=${token}`, `/werkbank/__data.json?teilen=${token}`];
const open = async (client: Client, path: string) => {
  const response = await client.fetch(path);
  return { status: response.status, headers: response.headers, text: await response.text() };
};
const plain = (text: string, token: string) => text.replaceAll(token, '').replaceAll(/nonce[-"=\w+/]*|__sveltekit_\w+/g, '');
const days = (at: Date) => (at.getTime() - Date.now()) / 86_400_000;

test('a link is a copy of that moment: name, ship and parts of the newest version, for 30 days', async () => {
  await saveVersion(sql, mara, fit, { shipTypeId: 597, esf: '%esf/1\nPunisher "Alt von Erwin"\n\nDamage Control I\n' });
  const { token, expiresAt } = (await createLink(sql, mara, fit))!;
  expect(token).toMatch(/^[\w-]{43}$/);
  expect(days(expiresAt)).toBeCloseTo(30, 2);
  const shared = { name: NAME, shipTypeId: 597, esf: `%esf/1\nPunisher "${NAME}"\n\nDamage Control I\n` };
  expect(await openLink(sql, token)).toEqual(shared);
  // What comes later stays at home.
  await saveVersion(sql, mara, fit, { shipTypeId: 587, esf: ESF });
  await updateDetails(sql, mara, fit, { name: 'Neuer Name', note: '', tags: [] });
  expect(await openLink(sql, token)).toEqual(shared);
});

test('a ship with a mode, pasted, renamed and shared: the old name is nowhere', async () => {
  const client = await world.app.loginAs(MARA);
  const made = await post(client, '/fits?/create', { text: '[Svipul, Alt von Erwin]\nDamage Control I' });
  const path = made.headers.get('location')!;
  expect((await post(client, `${path}?/details`, { name: 'Neuer Name', note: '', tags: '' })).status).toBeLessThan(400);
  const token = /\/teilen\/([\w-]{43})/.exec(await (await post(client, `${path}?/share`)).text())![1]!;
  for (const one of pathsOf(token)) {
    const { text } = await open(world.app.client(), one);
    expect(text, one).toContain('Neuer Name');
    expect(text, one).not.toContain('Erwin');
  }
});

test('a fit whose old name cannot be taken out for certain is not shared', async () => {
  await saveVersion(sql, mara, fit, { shipTypeId: 587, esf: '%esf/1\nRifter "Alt" "von Erwin"\n' });
  await expect(createLink(sql, mara, fit)).rejects.toMatchObject({ name: 'FitRefused', status: 409 });
  expect(await sql`select from fit_link`).toHaveLength(0);
});

test('the database has the hash only, and the list has no token', async () => {
  const token = await link();
  expect(JSON.stringify(await contents(sql))).not.toContain(token);
  const [listed] = await listLinks(sql, mara);
  expect(Object.keys(listed!).toSorted()).toEqual(['createdAt', 'expiresAt', 'fitId', 'id', 'name']);
  expect(listed).toMatchObject({ fitId: fit, name: NAME });
});

test('without a login it shows name, ship and parts, and nothing else of whoever has shared it', async () => {
  const token = await link();
  const { id } = (await listLinks(sql, mara))[0]!;
  await sql`update fit_link set created_at = '2026-11-22T03:04:05Z', expires_at = '2027-05-06T07:08:09Z'`;
  for (const path of pathsOf(token)) {
    const { status, text } = await open(world.app.client(), path);
    expect(status, path).toBe(200);
    for (const part of [NAME, 'Rifter', '200mm AutoCannon I', 'Damage Control I']) expect(text, path).toContain(part);
    for (const secret of ['Erwin', 'Geheime Notiz', 'geheimer-tag', 'Mara', String(MARA), mara, fit, id, '2026-11-22', '2027-05-06']) expect(text, `${path} ${secret}`).not.toContain(secret);
  }
});

test('ended, expired, deleted and unknown are the same 404', async () => {
  const alpha = await place(sql, ALPHA, { name: 'Alpha' });
  const [ended, expired, ofFit, ofAccount] = [await link(), await link(), await link(mara, await stored(mara)), await link(alpha, await stored(alpha))];
  const guest = world.app.client();
  for (const token of [ended, expired, ofFit, ofAccount]) expect((await open(guest, `/teilen/${token}`)).status).toBe(200);
  const { hashToken } = await import('../../src/lib/server/auth/sessions.ts');
  const idOf = async (token: string) => (await sql`select id, fit_id from fit_link where token_hash = ${hashToken(token)}`)[0]!;
  expect(await endLink(sql, mara, (await idOf(ended)).id)).toBe(true);
  await sql`update fit_link set expires_at = now() where id = ${(await idOf(expired)).id}`;
  expect(await deleteFit(sql, mara, (await idOf(ofFit)).fit_id)).toBe(true);
  await sql`delete from account where id = ${alpha}`;
  const unknown = await Promise.all(pathsOf(nobodyKnows).map((path) => open(guest, path)));
  expect(unknown[0]!.text).toContain('Diesen Link gibt es nicht');
  for (const token of [ended, expired, ofFit, ofAccount, 'kurz', `${nobodyKnows}A`, 'ü'.repeat(43)].map(encodeURIComponent)) {
    for (const [i, path] of pathsOf(token).entries()) {
      const answer = await open(guest, path);
      // Data for a script has the status of the error in it.
      expect([answer.status, plain(answer.text, token)], path).toEqual([unknown[i]!.status, plain(unknown[i]!.text, nobodyKnows)]);
      if (!path.includes('__data')) expect(answer.status, path).toBe(404);
    }
  }
});

test('nobody shares, lists or ends what belongs to another account', async () => {
  const alpha = await place(sql, ALPHA, { name: 'Alpha' });
  const token = await link();
  const { id } = (await listLinks(sql, mara))[0]!;
  expect(await createLink(sql, alpha, fit)).toBeNull();
  expect(await listLinks(sql, alpha)).toEqual([]);
  expect(await endLink(sql, alpha, id)).toBe(false);
  expect(await openLink(sql, token)).not.toBeNull();
  expect([await endLink(sql, mara, id), await endLink(sql, mara, id)]).toEqual([true, false]);
  expect(await openLink(sql, token)).toBeNull();
});

test('50 at most, also when several come at once, and what has expired takes no place', async () => {
  await sql`insert into fit_link (account_id, fit_id, token_hash, name, ship_type_id, esf)
    select ${mara}, ${fit}, sha256(n::text::bytea), 'x', 587, 'x' from generate_series(1, ${MAX_LINKS - 1}) n`;
  // Of three fits, so that not the lock on the fit is what keeps them in line.
  const fits = [fit, await stored(mara), await stored(mara)];
  let racing: Promise<unknown>[] = [];
  await sql.begin(async (tx) => {
    // All have looked for a place, or wait to look, before the first one can write.
    await tx`lock table fit_link in share mode`;
    racing = fits.map((one) => createLink(sql, mara, one).catch((error: unknown) => error));
    await vi.waitFor(async () => expect(await sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).toHaveLength(3), { timeout: 3000 });
  });
  const results = await Promise.all(racing);
  expect(results.filter((one) => !(one instanceof Error))).toHaveLength(1);
  expect(results.find((one) => one instanceof Error)).toMatchObject({ status: 409, message: expect.stringContaining('50') });
  expect(await sql`select from fit_link`).toHaveLength(MAX_LINKS);
  // A foreign fit is still an unknown one.
  expect(await createLink(sql, mara, crypto.randomUUID())).toBeNull();
  await sql`update fit_link set expires_at = now() where token_hash = sha256('1')`;
  expect(await createLink(sql, mara, fit)).toMatchObject({ token: expect.any(String) });
});

test('a fit that gets too large with its new name is refused', async () => {
  await sql`update fit_version set esf = ${`%esf/1\nRifter "x"\n${'y'.repeat(65_500)}`}`;
  await sql`update fit set name = ${'"'.repeat(200)}`;
  await expect(createLink(sql, mara, fit)).rejects.toMatchObject({ status: 409 });
});

test('a hostile name is text', async () => {
  const name = '<script>alert(1)</script> "quoted" [Drake, y]';
  const token = await link(mara, await stored(mara, name));
  expect((await openLink(sql, token))!.esf).toContain('Rifter "<script>alert(1)</script> ""quoted"" [Drake, y]"\n');
  for (const path of [`/teilen/${token}`, `/werkbank?teilen=${token}`]) expect((await open(world.app.client(), path)).text, path).not.toContain('<script>alert(1)');
});

test('no search engine and no cache keeps it, and no other host gets the address', async () => {
  const token = await link();
  for (const client of [world.app.client(), await world.app.loginAs(MARA)]) {
    for (const path of [...pathsOf(token), ...pathsOf(nobodyKnows)]) {
      const { headers } = await open(client, path);
      expect(headers.get('cache-control'), path).toContain('no-store');
      expect(headers.get('x-robots-tag'), path).toBe('noindex');
      expect(headers.get('referrer-policy'), path).toBe('same-origin');
    }
  }
});

test('the token is in no log, also when something breaks', async () => {
  const token = await link();
  const guest = world.app.client();
  await sql`alter table fit_link rename to gone`;
  try {
    for (const path of pathsOf(token)) await open(guest, path);
    expect((await open(guest, `/teilen/${token}`)).status).toBe(500);
  } finally {
    await sql`alter table gone rename to fit_link`;
  }
  for (const path of [...pathsOf(token), ...pathsOf(nobodyKnows), `/teilen/${token}/x`]) await open(guest, path);
  await guest.fetch(`/teilen/${token}`, { method: 'POST', body: new URLSearchParams() });
  await guest.fetch(`/teilen/${token}`, { method: 'POST', headers: { origin: 'https://example.org' } });
  const logs = world.app.stdout() + world.app.stderr();
  expect(logs).toContain('request failed');
  for (const secret of [token, nobodyKnows, NAME, fit]) expect(logs).not.toContain(secret);
});

test('60 links an hour for one account, also when they are ended again', async () => {
  const client = await world.app.loginAs(MARA);
  for (let i = 0; i < 60; i++) {
    expect((await post(client, `/fits/${fit}?/share`)).status).toBe(200);
    await sql`delete from fit_link`;
  }
  expect((await post(client, `/fits/${fit}?/share`)).status).toBe(429);
  expect(await sql`select from fit_link`).toHaveLength(0);
}, 30_000);

test('60 openings a minute from one address, page and workbench together', async () => {
  const guest = world.app.client();
  const token = await link();
  const statuses = [];
  for (let i = 0; i < 61; i++) statuses.push((await guest.fetch(i % 2 ? `/teilen/${token}` : `/werkbank?teilen=${nobodyKnows}`, { method: i % 3 ? 'GET' : 'HEAD' })).status);
  expect(statuses.slice(0, 60).filter((status) => status === 429)).toEqual([]);
  expect(statuses[60]).toBe(429);
  expect((await open(guest, `/teilen/${token}`)).text).toContain('Warte 1 Minute');
  // The workbench itself and everybody else are not concerned.
  expect((await open(guest, '/werkbank')).status).toBe(200);
  expect((await open(world.app.client(), `/teilen/${token}`)).status).toBe(200);
});

test('the link is shown once to who has made it, says that it works on this computer only, and ends on both pages', async () => {
  const client = await world.app.loginAs(MARA);
  expect((await open(client, `/fits/${fit}`)).text).not.toContain('/teilen/');
  const made = async () => {
    const answer = await post(client, `/fits/${fit}?/share`);
    expect(answer.status).toBe(200);
    const text = await answer.text();
    expect(text).toContain('nur auf diesem Rechner');
    return /\/teilen\/([\w-]{43})/.exec(text)![1]!;
  };
  const [first, second] = [await made(), await made()];
  const guest = world.app.client();
  expect((await open(guest, `/teilen/${first}`)).text).toContain('nur auf diesem Rechner');
  for (const path of [`/fits/${fit}`, '/konto']) expect((await open(client, path)).text, path).not.toContain('/teilen/');
  expect((await open(client, '/konto')).text).toContain(NAME);
  const [one, two] = (await listLinks(sql, mara)).map(({ id }) => id);
  expect((await post(client, `/fits/${fit}?/unshare`, { link: one! })).status).toBe(200);
  expect([await openLink(sql, first), await openLink(sql, second)].filter(Boolean)).toHaveLength(1);
  // A second click says the same as for one that never was.
  expect((await post(client, `/fits/${fit}?/unshare`, { link: one! })).status).toBe(404);
  expect((await post(client, '/konto?/endLink', { link: two! })).status).toBe(200);
  expect((await post(client, '/konto?/endLink', { link: 'x' })).status).toBe(404);
  expect([await openLink(sql, first), await openLink(sql, second)]).toEqual([null, null]);
});

test('100,000 keys do not stop the server', async () => {
  const client = await world.app.loginAs(MARA);
  for (const path of [`/fits/${fit}?/share`, `/fits/${fit}?/unshare`, '/konto?/endLink']) {
    const start = performance.now();
    const answer = await client.fetch(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'link=&'.repeat(80_000), signal: AbortSignal.timeout(10_000) });
    expect(answer.status, path).toBe(path.endsWith('/share') ? 200 : 404);
    expect(performance.now() - start, path).toBeLessThan(3000);
  }
});

test('the cleanup deletes what has expired and nothing else', async () => {
  const [old, good] = [await link(), await link()];
  const { hashToken } = await import('../../src/lib/server/auth/sessions.ts');
  await sql`update fit_link set expires_at = now() - interval '1 minute' where token_hash = ${hashToken(old)}`;
  await cleanUp(sql, new Date(), { skipAccounts: true });
  expect(await sql`select from fit_link`).toHaveLength(1);
  expect(await openLink(sql, good)).not.toBeNull();
});

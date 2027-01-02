import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Sql } from '../../src/lib/server/db.ts';
import { explain, reading } from '../../src/lib/server/fits/requests.ts';
import {
  createFit,
  deleteFit,
  fitsWithTag,
  getFit,
  listFits,
  listVersions,
  MAX_REFITS,
  refitsOf,
  restoreVersion,
  saveVersion,
  setRefit,
  updateDetails,
} from '../../src/lib/server/fits/store.ts';
import { EsiError } from '../../src/lib/server/esi.ts';
import { MAX_FIT_BYTES } from '../../src/lib/sim/engine.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER, shownValue } from '../helpers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

const MARA = 90000001;
const ALPHA = 90000002;
const NOBODY = '00000000-0000-4000-8000-000000000000';

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  app = await startApp({ DATABASE_URL: database.url, DATA_DIR: data.dir, EVE_SSO_URL: eve.url });
});
afterAll(async () => {
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
// A new account for every test also has its own limits.
beforeEach(() => sql`delete from account`);

const accountOf = async (characterId: number) =>
  (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
const newAccount = async () => (await sql`insert into account default values returning id`)[0]!.id as string;
const stored = (n: number) => ({ name: 'Test', shipTypeId: 587, esf: `%esf/1\nRifter "${n}"\n` });
const post = (browser: Client, path: string, fields: Record<string, string> = {}) =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
const page = async (browser: Client, path: string) => (await browser.fetch(path)).text();
/** Runs calls that insert into `table` and lets none of them insert before all wait for something. */
async function together<T>(table: string, calls: (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
  let results!: Promise<PromiseSettledResult<T>[]>;
  await sql.begin(async (tx) => {
    await tx`lock table ${tx(table)} in share mode`;
    results = Promise.allSettled(calls.map((call) => call()));
    const waiting = async () =>
      (await tx`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n;
    // Statistics stay the same within a transaction unless they are cleared.
    for (const end = Date.now() + 4000; (await waiting()) < calls.length && Date.now() < end; ) await tx`select pg_stat_clear_snapshot(), pg_sleep(0.02)`;
  });
  return results;
}
/** Pastes a fit and gives the path of its page. */
async function paste(browser: Client, text = RIFTER): Promise<string> {
  const response = await post(browser, '/fits?/create', { text });
  expect(response.status).toBe(303);
  return response.headers.get('location')!;
}

test('saving keeps every version, the oldest beyond 50 go', async () => {
  const account = await newAccount();
  const { fitId } = await createFit(sql, account, stored(1), { origin: 'text' });
  for (let n = 2; n <= 50; n++) expect(await saveVersion(sql, account, fitId, stored(n))).toBe(n);
  expect(await listVersions(sql, account, fitId)).toHaveLength(50);
  expect((await getFit(sql, account, fitId, 1))!.esf).toBe(stored(1).esf);

  await saveVersion(sql, account, fitId, stored(51));
  await saveVersion(sql, account, fitId, stored(52));
  const numbers = (await listVersions(sql, account, fitId)).map(({ number }) => number);
  expect(numbers).toEqual(Array.from({ length: 50 }, (_, i) => 52 - i));
  expect(await getFit(sql, account, fitId, 2)).toBeNull();
  expect(await getFit(sql, account, fitId)).toMatchObject({ version: 52, newest: 52, esf: stored(52).esf });
});

test('all versions of an account together have a limit, and the newest of each fit stays', async () => {
  const [account, other] = [await newAccount(), await newAccount()];
  const [{ fitId }, { fitId: old }, { fitId: theirs }] = [await createFit(sql, account, stored(1), { origin: 'text' }), await createFit(sql, account, stored(1), { origin: 'text' }), await createFit(sql, other, stored(1), { origin: 'text' })];
  await sql`update fit_version set created_at = now() - interval '9 days'`;
  const [{ id: many }] = await sql<[{ id: string }]>`insert into fit (account_id, name, ship_type_id, origin) values (${account}, 'Many', 587, 'text') returning id`;
  await sql`insert into fit_version (fit_id, number, ship_type_id, esf, created_at) select ${many}, n, 587, 'x', now() - (10001 - n) * interval '1 second' from generate_series(1, 10001) n`;
  await saveVersion(sql, account, fitId, stored(2));
  expect((await listVersions(sql, account, many)).length).toBe(10_000 + 1);
  expect((await listVersions(sql, account, fitId)).map(({ number }) => number)).toEqual([2]);
  expect(await listVersions(sql, account, old)).toHaveLength(1);
  expect(await listVersions(sql, other, theirs)).toHaveLength(1);
});

test('two saves at once give two versions', async () => {
  const account = await newAccount();
  const { fitId } = await createFit(sql, account, stored(1), { origin: 'text' });
  const saves = await together('fit_version', [2, 3, 4, 5, 6].map((n) => () => saveVersion(sql, account, fitId, stored(n))));
  expect(saves.map((save) => save.status === 'fulfilled' && save.value).toSorted()).toEqual([2, 3, 4, 5, 6]);
  const texts = await sql`select esf from fit_version where fit_id = ${fitId}`;
  expect(new Set(texts.map(({ esf }) => esf)).size).toBe(6);
});

test('saving over the page makes a version and keeps the name', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const response = await post(mara, `${path}?/save`, { text: '[Punisher, Other]\nDamage Control I' });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('Gespeichert als Version 2.');
  expect(html).toContain('>Example</h1>');
  expect(html).toContain('[Punisher, Example]');
  expect(await getFit(sql, await accountOf(MARA), path.slice(6))).toMatchObject({ shipTypeId: 597, name: 'Example' });
  expect(await page(mara, `${path}?version=1`)).toContain('[Rifter, Example]');
});

test('a save on top of an older version is kept and says so', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const save = async (base?: string) => {
    const response = await post(mara, `${path}?/save`, { text: '[Punisher, x]', ...(base !== undefined && { base }) });
    return [response.status, /Gespeichert als[^<]*|Inzwischen gibt[^<]*/.exec(await response.text())?.[0]];
  };
  expect(await save('1')).toEqual([200, 'Gespeichert als Version 2.']);
  expect(await save('1')).toEqual([200, 'Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.']);
  expect(await save('3')).toEqual([200, 'Gespeichert als Version 4.']);
  // A page from before, or without scripts.
  expect(await save()).toEqual([200, 'Gespeichert als Version 5.']);
  // Nobody can have seen such a version.
  for (const base of ['0', '-1', '1.5', 'x', '', '6', '99999999999']) expect((await save(base))[0], base).toBe(400);
  expect(await sql`select from fit_version`).toHaveLength(5);
});

test('of saves at the same moment every one learns what was there before it', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const saves = await together('fit_version', [1, 2].map((n) => () => post(mara, `${path}?/save`, { text: `[Punisher, ${n}]`, base: '1' })));
  const messages = await Promise.all(saves.map(async (save) => (save.status === 'fulfilled' ? /Gespeichert als[^<]*|Inzwischen gibt[^<]*/.exec(await save.value.text())?.[0] : save.reason)));
  expect(messages.toSorted()).toEqual([
    'Gespeichert als Version 2.',
    'Inzwischen gibt es Version 2. Deine Änderung ist als Version 3 gespeichert.',
  ]);
});

test('a fit from the workbench is stored as such', async () => {
  const mara = await app.loginAs(MARA);
  const response = await post(mara, '/fits?/create', { text: '%esf/1\nRifter "mine"\n', origin: 'editor' });
  expect(response.status).toBe(303);
  expect(await sql`select name, origin from fit`).toEqual([{ name: 'mine', origin: 'editor' }]);
  expect((await post(mara, '/fits?/create', { text: RIFTER, origin: 'game' })).status).toBe(400);
  expect(await sql`select from fit`).toHaveLength(1);
});

test('restoring makes a new version', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  await post(mara, `${path}?/save`, { text: '[Punisher, x]' });
  const response = await post(mara, `${path}?/restore`, { version: '1' });
  expect(await response.text()).toContain('Version 1 ist wiederhergestellt, als Version 3.');
  const account = await accountOf(MARA);
  const fit = (await getFit(sql, account, path.slice(6)))!;
  expect(fit).toMatchObject({ version: 3, shipTypeId: 587 });
  expect(fit.esf).toBe((await getFit(sql, account, fit.id, 1))!.esf);
  expect(await listVersions(sql, account, fit.id)).toHaveLength(3);
});

test('an old version that cannot be read any more is restored with a warning', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const gone = '%esf/1\nRifter "x"\n\nGone Module I\n';
  await sql`update fit_version set esf = ${gone}`;
  expect(await page(mara, path)).toContain('Unbekanntes Teil: Gone Module I');
  await post(mara, `${path}?/save`, { text: '[Punisher, x]' });
  const response = await post(mara, `${path}?/restore`, { version: '1' });
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('als Version 3. Achtung');
  expect(html).toContain('Unbekanntes Teil: Gone Module I');
  // The ship is that of the restored version, not of the newer one.
  expect(await getFit(sql, await accountOf(MARA), path.slice(6))).toMatchObject({ version: 3, esf: gone, shipTypeId: 587 });
  expect((await listFits(sql, await accountOf(MARA)))[0]!.shipTypeId).toBe(587);
});

test('a fit that cannot be read is not stored', async () => {
  const mara = await app.loginAs(MARA);
  const text = '[<b>Flux</b> Capacitor 9000, X]\nDamage Control I';
  const response = await post(mara, '/fits?/create', { text });
  expect(response.status).toBe(400);
  const html = await response.text();
  expect(html).toContain('Unbekanntes Teil: &lt;b>Flux&lt;/b> Capacitor 9000');
  // What was typed is still there.
  expect(html).toMatch(/<textarea[^>]*>\[&lt;b>Flux/);
  const outdated = JSON.stringify({ name: 'x', description: '', ship_type_id: 29984, items: [{ type_id: 30050, flag: 'SubSystemSlot1', quantity: 1 }] });
  expect(await (await post(mara, '/fits?/create', { text: outdated })).text()).toContain('Dieser Fit ist veraltet: „OLD Tengu Electronics');
  expect(await sql`select from fit`).toHaveLength(0);

  const path = await paste(mara);
  expect((await post(mara, `${path}?/save`, { text })).status).toBe(400);
  expect((await post(mara, `${path}?/save`, { text: '' })).status).toBe(400);
  expect((await post(mara, `${path}?/save`)).status).toBe(400);
  expect((await post(mara, `${path}?/save`, { text: 'a'.repeat(70_000) })).status).toBe(400);
  expect(await sql`select from fit_version`).toHaveLength(1);
});

test('shows what is left of CPU and powergrid, below zero when it is too much', async () => {
  const mara = await app.loginAs(MARA);
  const shown = async (text: string) => {
    const html = await page(mara, (await post(mara, '/fits?/create', { text })).headers.get('location')!);
    return shownValue(html, 'Powergrid');
  };
  expect(await shown('[Rifter, leer]')).toBe('51,3 frei von 51,3\u00a0MW');
  expect(await shown('[Rifter, zu viel]\n\n50MN Microwarpdrive I')).toMatch(/^Powergrid 98,8\sMW zu viel \(192,7\s%\) −98,8 frei von 51,3\sMW$/);
});

test('the page says which modules it calculates with assumed values', async () => {
  const mara = await app.loginAs(MARA);
  const text = JSON.stringify({ name: 'x', description: '', ship_type_id: 587, items: [{ type_id: 47793, flag: 'MedSlot0', quantity: 1 }] });
  const path = (await post(mara, '/fits?/create', { text })).headers.get('location')!;
  expect(await page(mara, path)).toContain('Mit angenommenen Werten gerechnet: X-Large Abyssal Shield Booster (wie X-Large C5-L Compact Shield Booster).');
  expect(await page(mara, await paste(mara))).not.toContain('Mit angenommenen Werten');
});

test('a paste and a new version name what was not taken over', async () => {
  const mara = await app.loginAs(MARA);
  const text = JSON.stringify({ name: 'x', description: '', ship_type_id: 587, items: [{ type_id: 2873, flag: 'HiSlot8', quantity: 1 }] });
  const NAMED = 'Nicht übernommen: 1x 125mm Gatling AutoCannon II.';
  const pasted = await post(mara, '/fits?/create', { text });
  expect(pasted.status).toBe(200);
  const html = await pasted.text();
  expect(html).toContain(NAMED);
  const path = /href="(\/fits\/[0-9a-f-]{36})">Zum Fit/.exec(html)![1]!;
  expect(await (await post(mara, `${path}?/save`, { text })).text()).toContain(`Gespeichert als Version 2. ${NAMED}`);
});

test('unknown lines are left out of a paste and named as text', async () => {
  const mara = await app.loginAs(MARA);
  const text = '[Rifter, X]\nDamage Control I\n<b>Flux</b> Capacitor 9000';
  const html = await (await post(mara, '/fits?/create', { text })).text();
  expect(html).toContain('Nicht übernommen: 1x &lt;b>Flux&lt;/b> Capacitor 9000.');
  const [row] = await sql`select esf from fit_version`;
  expect(row!.esf).toContain('Damage Control I');
  expect(row!.esf).not.toContain('Flux');
});

test('name, note and tags are shown as text', async () => {
  const mara = await app.loginAs(MARA);
  const evil = '"><script>alert(1)</script>';
  const path = await paste(mara, `[Rifter, ${evil}]`);
  const response = await post(mara, `${path}?/details`, { name: evil, note: `</textarea>${evil}\r\n2`, tags: `${evil}, pvp,pvp, ,` });
  expect(await response.text()).toContain('sind gespeichert');
  // The name in its own place: note, tags and the data for the browser contain the same text.
  const shown = '">&lt;script>alert(1)&lt;/script>';
  for (const [html, name] of [
    [await page(mara, path), `>${shown}</h1>`],
    [await page(mara, '/fits'), `>${shown}</span>`],
  ] as const) {
    expect(html).toContain(name);
    // The scripts of SvelteKit carry a nonce.
    expect(html).not.toMatch(/<script>/i);
  }
  const [fit] = await sql`select name, note, tags from fit`;
  expect(fit).toEqual({ name: evil, note: `</textarea>${evil}\n2`, tags: [evil, 'pvp'] });
});

test('details that are too long are refused in words, and the input stays', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const change = async (fields: Record<string, string>) => {
    const response = await post(mara, `${path}?/details`, { name: 'n', note: '', tags: '', ...fields });
    return [response.status, await response.text()] as const;
  };
  for (const [fields, message] of [
    [{ name: '  ' }, 'Der Name fehlt.'],
    [{ name: '\u3164\u2800\u200b' }, 'Der Name fehlt.'],
    [{ name: 'x'.repeat(201) }, 'höchstens 200 Zeichen'],
    [{ note: 'x'.repeat(10_001) }, 'höchstens 10.000 Zeichen'],
    [{ tags: Array.from({ length: 21 }, (_, i) => i).join() }, 'höchstens 20'],
    [{ tags: 'x'.repeat(51) }, 'höchstens 50 Zeichen'],
  ] as const) {
    const [status, html] = await change({ note: 'my note', ...fields });
    expect(status).toBe(400);
    expect(html).toContain(message);
    if (!('note' in fields)) expect(html).toContain('my note</textarea>');
  }
  expect((await sql`select name from fit`)[0]!.name).toBe('Example');
  // The database counts an emoji once.
  expect((await change({ name: '\u{1f680}'.repeat(200), note: 'a\0b' }))[0]).toBe(200);
  expect((await sql`select note from fit`)[0]!.note).toBe('ab');
  expect((await post(mara, '/fits?/create', { text: `[Rifter, ${'x'.repeat(201)}]` })).status).toBe(400);
});

test('every fit route answers 404 for account B', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const path = await paste(mara);
  await post(mara, `${path}?/save`, { text: RIFTER });
  const before = await sql`select fit.*, number, esf from fit join fit_version on fit_id = id order by number`;
  const requests: [string, Record<string, string>?][] = [
    [''],
    ['?version=1'],
    ['?/save', { text: RIFTER }],
    ['?/save', { text: RIFTER, base: '1' }],
    // Impossible for the fit of Mara, which must not show either.
    ['?/save', { text: RIFTER, base: '99' }],
    ['?/details', { name: 'mine', note: '', tags: '' }],
    ['?/restore', { version: '1' }],
    ['?/delete', {}],
    ['?/preview', { character: String(ALPHA) }],
    ['?/write', { character: String(ALPHA), confirmed: 'yes', version: '2', fingerprint: '0'.repeat(64) }],
  ];
  const statuses = (browser: Client, target: string) =>
    Promise.all(requests.map(async ([query, fields]) => (fields ? await post(browser, target + query, fields) : await browser.fetch(target + query)).status));
  const allMissing = requests.map(() => 404);
  expect(await statuses(alpha, path)).toEqual(allMissing);
  expect(await statuses(alpha, `/fits/${NOBODY}`)).toEqual(allMissing);
  expect(await statuses(alpha, "/fits/1'--")).toEqual(allMissing);
  expect(await page(alpha, '/fits')).not.toContain('Example');
  expect(await sql`select fit.*, number, esf from fit join fit_version on fit_id = id order by number`).toEqual(before);

  // Your own fit with a version or a character that is not yours.
  for (const query of ['?version=9', '?version=x', '?version=99999999999', `?pilot=${ALPHA}`, '?pilot=x', '?implants=x']) {
    expect((await mara.fetch(path + query)).status, query).toBe(404);
  }
  expect((await post(mara, `${path}?/restore`, { version: '9' })).status).toBe(404);
  expect((await post(mara, `${path}?/preview`, { character: String(ALPHA) })).status).toBe(404);
  expect((await mara.fetch(`/fits?character=${ALPHA}`)).status).toBe(404);
  expect((await post(mara, '/fits?/importGame', { character: String(ALPHA), fitting: '1' })).status).toBe(404);
});

test('the error page says what is missing, the same for foreign and unknown objects', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const path = await paste(mara);
  const NO_CHARACTER = 'Diesen Charakter gibt es in deiner Crew nicht.';
  const html = async (response: Response) => {
    expect(response.status).toBe(404);
    // The header names the player, and that is the same one. Only the nonce is new each time.
    return (await response.text()).replace(/ nonce="[^"]+"/g, '');
  };
  const session = (await sql`select id from session where character_id = ${MARA}`)[0]!.id as string;
  for (const [message, ask] of [
    ['Diesen Fit gibt es nicht.', (own: boolean) => alpha.fetch(own ? path : `/fits/${NOBODY}`)],
    [NO_CHARACTER, (own: boolean) => alpha.fetch(`/fits?character=${own ? MARA : 95000000}`)],
    [NO_CHARACTER, (own: boolean) => post(alpha, '/crew?/unlink', { character: String(own ? MARA : 95000000) })],
    ['Diese Sitzung gibt es nicht.', (own: boolean) => post(alpha, '/konto?/end', { session: own ? session : NOBODY })],
  ] as const) {
    const foreign = await html(await ask(true));
    expect(foreign).toContain(message);
    expect(await html(await ask(false))).toBe(foreign);
  }
  for (const response of [await alpha.fetch('/fits/a/b'), await post(alpha, '/fits?/nonsense')]) {
    const page = await html(response);
    expect(page).toContain('Seite nicht gefunden');
    expect(page).not.toMatch(/not found|no action/i);
  }
});

test('the store itself keeps accounts apart', async () => {
  const [a, b] = [await newAccount(), await newAccount()];
  const { fitId } = await createFit(sql, a, stored(1), { origin: 'text' });
  expect(await getFit(sql, b, fitId)).toBeNull();
  expect(await listFits(sql, b)).toEqual([]);
  expect(await listVersions(sql, b, fitId)).toEqual([]);
  expect(await saveVersion(sql, b, fitId, stored(2))).toBeNull();
  expect(await restoreVersion(sql, b, fitId, 1)).toBeNull();
  expect(await updateDetails(sql, b, fitId, { name: 'x', note: '', tags: [] })).toBe(false);
  expect(await deleteFit(sql, b, fitId)).toBe(false);
  expect(await getFit(sql, a, fitId)).toMatchObject({ name: 'Test', newest: 1 });
});

/** The names of the fits a search in the fittings shows. */
async function search(browser: Client, q: string): Promise<string[]> {
  const html = await page(browser, `/fits?${new URLSearchParams({ q })}`);
  return [...html.matchAll(/href="\/fits\/[0-9a-f-]{36}">.*?class="name[^"]*">([^<]*)</gs)].map(([, name]) => name!).toSorted();
}

test('a tag gives the newest versions of the own fits with exactly this tag', async () => {
  const [a, b] = [await newAccount(), await newAccount()];
  for (const [account, n, tags] of [[a, 1, ['pvp', 'shield']], [a, 2, ['pvp']], [a, 3, ['pvp2']], [b, 4, ['pvp']]] as const) {
    const { fitId } = await createFit(sql, account, stored(n), { origin: 'text' });
    await saveVersion(sql, account, fitId, stored(n * 10));
    await updateDetails(sql, account, fitId, { name: `Fit ${n}`, note: 'SecretNote', tags: [...tags] });
  }
  expect(await fitsWithTag(sql, a, 'pvp', 20)).toMatchObject([2, 1].map((n) => ({ name: `Fit ${n}`, esf: stored(n * 10).esf, all: 2 })));
  expect(await fitsWithTag(sql, a, 'pvp', 1)).toMatchObject([{ name: 'Fit 2', esf: stored(20).esf, all: 2 }]);
  expect(await fitsWithTag(sql, a, 'PVP', 20)).toEqual([]);
});

test('the search in the fittings looks at name, ship and tags of the own fits only', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const add = async (characterId: number, name: string, shipTypeId: number, tags: string[] = []) => {
    const account = await accountOf(characterId);
    const { fitId } = await createFit(sql, account, { ...stored(1), name, shipTypeId }, { origin: 'text' });
    await updateDetails(sql, account, fitId, { name, note: 'only in the note', tags });
  };
  await add(MARA, '100% Tackle', 587, ['Solo PvP']);
  await add(MARA, 'a_b', 597);
  await add(MARA, 'Übung', 597, ['solo']);
  await add(ALPHA, 'Alphas Rifter_%', 587, ['solo']);

  expect(await search(mara, '')).toEqual(['100% Tackle', 'a_b', 'Übung']);
  expect(await search(mara, 'TACK')).toEqual(['100% Tackle']);
  expect(await search(mara, 'übung')).toEqual(['Übung']);
  expect(await search(mara, ' punisher ')).toEqual(['a_b', 'Übung']);
  expect(await search(mara, 'solo')).toEqual(['100% Tackle', 'Übung']);
  expect(await search(mara, '%')).toEqual(['100% Tackle']);
  expect(await search(mara, '_')).toEqual(['a_b']);
  for (const nothing of ['\\', 'only in the note', 'Alphas', "' or true --"]) expect(await search(mara, nothing), nothing).toEqual([]);
  expect(await search(alpha, 'solo')).toEqual(['Alphas Rifter_%']);
  expect(await search(alpha, 'Tackle')).toEqual([]);

  const evil = await page(mara, `/fits?q=${encodeURIComponent('"><script>alert(1)</script>')}`);
  expect(evil).toContain('Kein Fit passt zu „">&lt;script>');
  expect(evil).not.toMatch(/<script>/i);
  expect((await mara.fetch(`/fits?q=${'x'.repeat(201)}`)).status).toBe(400);
});

test('without game data the fittings still show and find fits', async () => {
  const mara = await app.loginAs(MARA);
  await paste(mara);
  expect(await page(mara, '/fits')).toContain('alt="Rifter"');
  const [state, away] = [join(data.dir, 'sde', 'state.json'), join(data.dir, 'sde', 'away.json')];
  await rename(state, away);
  try {
    expect(await search(mara, 'exam')).toEqual(['Example']);
    expect(await page(mara, '/fits')).toContain('alt="Schiffstyp 587"');
  } finally {
    await rename(away, state);
  }
});

test('a pause of EVE is named in full minutes, never too few', () => {
  const said = (ms: number) => explain(new EsiError('PAUSED', Date.now() + ms)).message;
  expect(said(61_000)).toBe('EVE hat eine Pause verlangt. Versuche es wieder in 2 Minuten.');
  for (const ms of [30_000, -5000]) expect(said(ms)).toBe('EVE hat eine Pause verlangt. Versuche es wieder in 1 Minute.');
  // Nothing EVE has asked for.
  expect(explain(new EsiError('BUSY')).message).toBe('EVE antwortet gerade zu langsam. Versuche es gleich noch einmal.');
});

test('without a session nothing is shown or changed', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const stranger = app.client();
  for (const target of ['/fits', path]) expect((await stranger.fetch(target)).status).toBe(303);
  expect((await post(stranger, `${path}?/delete`)).status).toBe(303);
  expect(await sql`select from fit`).toHaveLength(1);
});

test('at most 2000 fits per account', async () => {
  const account = await newAccount();
  await sql`insert into fit (account_id, name, ship_type_id, origin) select ${account}, 'x', 587, 'text' from generate_series(1, 1999)`;
  const results = await together('fit', [1, 2, 3].map((n) => () => createFit(sql, account, stored(n), { origin: 'text' })));
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  const refused = results.filter((result) => result.status === 'rejected');
  expect(refused.map(({ reason }) => reason.status)).toEqual([409, 409]);
  expect(refused[0]!.reason.message).toContain('2000 Fits');
  // Another account is not affected.
  await createFit(sql, await newAccount(), stored(1), { origin: 'text' });
});

test('deleting takes the versions along', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const response = await post(mara, `${path}?/delete`);
  expect([response.status, response.headers.get('location')]).toEqual([303, '/fits']);
  expect(await sql`select from fit_version`).toHaveLength(0);
  expect((await mara.fetch(path)).status).toBe(404);
});

test('the page says whose skills and implants the values use', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  expect(await page(mara, path)).toContain('Skills: alle auf V. Implantate: aus dem Fit.');
  expect(await page(mara, `${path}?pilot=none&implants=none`)).toContain('Skills: keine. Implantate: keine.');
  expect(await page(mara, `${path}?pilot=${MARA}`)).toContain('ist kein Skillstand da');
  await sql`delete from character_token`;
  await sql`insert into character_data (character_id, kind, data, expires_at) values
    (${MARA}, 'skills', '{"3300": 5}', now()), (${MARA}, 'implants', '[20121]', now())`;
  const html = await page(mara, `${path}?pilot=${MARA}`);
  expect(html).toMatch(/Skills: Mara Testpilot, Stand [^<]*\(veraltet\)\. Implantate: vom Piloten\./);
  const chosen = await page(mara, `${path}?pilot=${MARA}&implants=fit`);
  expect(chosen).toContain('Implantate: aus dem Fit.');
  // The next click on the button sends the same choice again.
  expect(chosen).toContain('<option value="fit" selected');
  expect(chosen).not.toContain('<option value="" selected');
  expect(html).toContain('<option value="" selected');
});

test('exactly 3 fits of an account are read at once', async () => {
  const ends: (() => void)[] = [];
  const start = (account: string) => reading(account, () => new Promise<void>((resolve) => void ends.push(resolve)));
  const running = [start('a'), start('a'), start('a')];
  expect(ends).toHaveLength(3);
  await expect(start('a')).rejects.toMatchObject({ status: 429 });
  running.push(start('b'));
  expect(ends).toHaveLength(4);
  ends[0]!();
  await running[0];
  running.push(start('a'));
  expect(ends).toHaveLength(5);
  for (const end of ends) end();
  await Promise.all(running);
});

test('at most 3 fits of an account wait, and 60 a minute are read', async () => {
  const mara = await app.loginAs(MARA);
  // Pages, because only two changes of an account run at once.
  const own = await paste(mara);
  const codes = (await Promise.all(Array.from({ length: 12 }, () => mara.fetch(own)))).map((r) => r.status);
  expect(codes.filter((code) => code === 200).length).toBeGreaterThanOrEqual(3);
  expect(codes).toContain(429);

  const alpha = await app.loginAs(ALPHA);
  const path = await paste(alpha);
  for (let n = 2; n <= 60; n++) expect((await alpha.fetch(path)).status).toBe(200);
  expect((await alpha.fetch(path)).status).toBe(429);
  const refused = await post(alpha, '/fits?/create', { text: RIFTER });
  expect(refused.status).toBe(429);
  expect(await refused.text()).toContain('200mm AutoCannon I, Republic Fleet EMP S');
  // Everything that reads no fit still works.
  expect((await post(alpha, `${path}?/details`, { name: 'n', note: '', tags: '' })).status).toBe(200);
});

test('without game data the page says so, and the fit stays usable', async () => {
  const mara = await app.loginAs(MARA);
  const path = await paste(mara);
  const [state, away] = [join(data.dir, 'sde', 'state.json'), join(data.dir, 'sde', 'away.json')];
  await rename(state, away);
  try {
    const response = await mara.fetch(path);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Spieldaten fehlen');
    expect(html).toContain('%esf/1');
    const refused = await post(mara, '/fits?/create', { text: RIFTER });
    expect(refused.status).toBe(503);
    expect(await refused.text()).toContain('Spieldaten fehlen');
    // For this the old version is not to blame, so nothing is restored.
    const restore = await post(mara, `${path}?/restore`, { version: '1' });
    expect(restore.status).toBe(503);
    expect(await restore.text()).toContain('Spieldaten fehlen');
    expect(await sql`select from fit_version`).toHaveLength(1);
  } finally {
    await rename(away, state);
  }
  expect(await page(mara, path)).not.toContain('Spieldaten fehlen');
});

test('the page gets the own fits as targets, and never one of another account', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const { fitId } = await createFit(sql, await accountOf(MARA), { ...stored(1), name: 'Mine' }, { origin: 'text' });
  await saveVersion(sql, await accountOf(MARA), fitId, stored(2));
  const list = await mara.fetch('/ziel');
  expect(list.headers.get('cache-control')).toBe('private, no-store');
  expect(await list.json()).toEqual([{ id: fitId, name: 'Mine', ship: 'Rifter' }]);
  expect(await (await mara.fetch(`/ziel/${fitId}`)).json()).toEqual({ name: 'Mine', esf: stored(2).esf });

  expect(await (await alpha.fetch('/ziel')).json()).toEqual([]);
  const answers = await Promise.all(
    [fitId, NOBODY, 'x'].map(async (id) => {
      const answer = await alpha.fetch(`/ziel/${id}`, { headers: { accept: 'application/json' } });
      return [answer.status, await answer.text()];
    }),
  );
  expect(new Set(answers.map(String)).size).toBe(1);
  expect(answers[0]).toEqual([404, expect.stringContaining('Diesen Fit gibt es nicht.')]);
  for (const path of ['/ziel', `/ziel/${fitId}`]) expect((await app.client().fetch(path)).status).toBe(303);
});

const idIn = (path: string) => path.split('/').at(-1)!;
/** The cells of a row of the comparison, without tags. */
const cells = (html: string, label: string) =>
  [...new RegExp(`<th[^>]*>${label}</th>(.*?)</tr>`, 's').exec(html)![1]!.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((cell) => cell[1]!.replaceAll(/<.*?>/gs, '').trim());

test('two fits are compared with the same pilot, and the page says with which', async () => {
  const mara = await app.loginAs(MARA);
  const [a, b] = [idIn(await paste(mara)), idIn(await paste(mara, '[Rifter, Schnell]\nDamage Control I\n\n1MN Afterburner II'))];
  const path = `/vergleich?a=${a}&b=${b}`;
  const html = await page(mara, path);
  expect(html).toContain('Beide Fits sind gleich gerechnet. Skills: alle auf V. Implantate: aus dem Fit. Der Unterschied sagt, wie B gegenüber A ist.');
  const [dpsA, dpsB, dps] = cells(html, 'DPS');
  expect([dpsB, dps]).toEqual(['0,0 DPS', `−${dpsA}, schlechter`]);
  expect(cells(html, 'Align-Zeit')[2]).toMatch(/^−[\d,]+ s, besser$/);
  expect(html).toContain('200mm Steel Plates I');
  for (const link of [`/fits/${a}`, `/fits/${b}`, `/vergleich?a=${b}&amp;b=${a}`]) expect(html).toContain(`href="${link}"`);

  const none = await page(mara, `${path}&pilot=none&implants=none`);
  expect(none).toContain('Skills: keine. Implantate: keine.');
  expect(cells(none, 'DPS')[0]).not.toBe(dpsA);
  // The choice goes along when the fits are swapped.
  expect(none).toContain(`href="/vergleich?a=${b}&amp;b=${a}&amp;pilot=none&amp;implants=none"`);

  const same = await page(mara, `/vergleich?a=${a}&b=${a}`);
  expect(same).toContain('Bei den Werten gibt es keinen Unterschied.');
  expect(cells(same, 'DPS')).toEqual([dpsA, dpsA, 'gleich']);
});

test('without both fits the page offers the own ones to choose from', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  expect(await page(mara, '/vergleich')).toContain('Du hast noch keinen Fit gespeichert.');
  const id = idIn(await paste(mara));
  for (const query of ['', '?a=&b=']) {
    const html = await page(mara, `/vergleich${query}`);
    expect(html.match(new RegExp(`<option value="${id}"`, 'g'))).toHaveLength(2);
    expect(html).not.toContain(`<option value="${id}" selected`);
  }
  expect((await page(mara, `/vergleich?a=${id}`)).match(new RegExp(`<option value="${id}" selected`, 'g'))).toHaveLength(1);
  expect(await page(alpha, '/vergleich')).not.toContain(id);
});

test('malformed, unknown and foreign fits are the same 404 in a comparison', async () => {
  const [mara, alpha] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const [foreign, own] = [idIn(await paste(mara)), idIn(await paste(alpha))];
  const answer = async (query: string) => {
    const response = await alpha.fetch(`/vergleich?${query}`);
    expect(response.status, query).toBe(404);
    return (await response.text()).replace(/ nonce="[^"]+"/g, '');
  };
  const expected = await answer(`a=${NOBODY}&b=${own}`);
  expect(expected).toContain('Diesen Fit gibt es nicht.');
  for (const id of [foreign, NOBODY, 'x', "1'--"]) {
    for (const query of [`a=${id}&b=${own}`, `a=${own}&b=${id}`, `a=${id}`, `b=${id}`]) expect(await answer(query), query).toBe(expected);
  }
});

test('a fit that cannot be read says why, and the other one stays readable', async () => {
  const mara = await app.loginAs(MARA);
  const [a, b] = [idIn(await paste(mara)), idIn(await paste(mara))];
  await sql`update fit_version set esf = '%esf/1' || chr(10) || 'Gibtesnicht "x"' where fit_id = ${a}`;
  const html = await page(mara, `/vergleich?a=${a}&b=${b}`);
  expect(html).toContain('Unbekanntes Teil: Gibtesnicht');
  const [left, right, difference] = cells(html, 'Signatur');
  expect([left, right, difference]).toEqual(['–', expect.stringMatching(/^\d+ m$/), '–']);
  expect(html).toContain('Die Teile lassen sich nur vergleichen, wenn beide Fits lesbar sind.');
});

test('a comparison counts as two reads, and beyond the limit it says so', async () => {
  const alpha = await app.loginAs(ALPHA);
  const [a, b] = [idIn(await paste(alpha)), idIn(await paste(alpha))];
  for (let n = 0; n < 29; n++) expect((await alpha.fetch(`/vergleich?a=${a}&b=${b}`)).status).toBe(200);
  const refused = await alpha.fetch(`/vergleich?a=${a}&b=${b}`);
  expect(refused.status).toBe(429);
  expect(await refused.text()).toContain('Das waren sehr viele Fits auf einmal.');
});

test('the implants of the stored fits are compared, whatever the values are calculated with', async () => {
  const mara = await app.loginAs(MARA);
  const snake = 'Mid-grade Snake Alpha';
  const [a, b] = [idIn(await paste(mara, `[Rifter, Mit]\n\n\n\n\n\n${snake}`)), idIn(await paste(mara, '[Rifter, Ohne]'))];
  await sql`insert into character_data (character_id, kind, data, expires_at) values
    (${MARA}, 'skills', '{"3300": 5}', now()), (${MARA}, 'implants', '[20121]', now())`;
  for (const query of ['', '&implants=none', `&pilot=${MARA}`, `&pilot=${MARA}&implants=pilot`]) {
    const html = await page(mara, `/vergleich?a=${a}&b=${b}${query}`);
    expect(html, query).toMatch(new RegExp(`1 × ${snake}`));
    // The pilot has it on, and it is in neither of the fits.
    expect(html, query).not.toContain('Crystal');
  }
});

test('a text that is too long comes back into its field, cut to what the field takes', async () => {
  const browser = await app.loginAs(MARA);
  const fitId = (await createFit(sql, await accountOf(MARA), stored(1), { origin: 'text' })).fitId;
  for (const path of ['/fits?/create', `/fits/${fitId}?/save`]) {
    const answer = await post(browser, path, { text: `[Rifter, Zu lang]\n${'x'.repeat(200_000)}`, base: '1' });
    expect(answer.status).toBe(400);
    const field = /<textarea[^>]*name="text"[^>]*>([^<]*)<\/textarea>/.exec(await answer.text())![1]!;
    expect(field, path).toMatch(/^\[Rifter, Zu lang\]\nx+$/);
    expect(field, path).toHaveLength(MAX_FIT_BYTES);
  }
});

test('a form full of line breaks does not stop the server for the others', async () => {
  const browser = await app.loginAs(MARA);
  const fitId = (await createFit(sql, await accountOf(MARA), stored(1), { origin: 'text' })).fitId;
  // Short enough for the form, and as long as a body can be.
  for (const [count, path] of [[60_000, '/fits?/create'], [170_000, '/fits?/create'], [170_000, `/fits/${fitId}?/save`], [170_000, '/einkauf?/add']] as const) {
    const start = performance.now();
    const answer = post(browser, path, { text: `${'\n'.repeat(count)}x` });
    const health = await app.client().fetch('/health');
    expect(health.status).toBe(200);
    expect([path, (await answer).status]).toEqual([path, 400]);
    expect(performance.now() - start, `${count} at ${path}`).toBeLessThan(3000);
  }
  // Not as an address either, nor as the fields beside it.
  const rest = { name: 'x', note: 'x', tags: 'x' };
  for (const name of ['name', 'note', 'tags']) expect((await post(browser, `/fits/${fitId}?/details`, { ...rest, [name]: ',\n'.repeat(85_000) })).status).toBe(400);
});

test('a refit belongs to one fit for the same ship, and both go on without each other', async () => {
  const [a, b] = [await newAccount(), await newAccount()];
  const make = async (account: string, name: string, shipTypeId = 587) => (await createFit(sql, account, { ...stored(1), name, shipTypeId }, { origin: 'text' })).fitId;
  const [main, beam, range, punisher, foreign] = [await make(a, 'Haupt'), await make(a, 'Beamer'), await make(a, 'Long Range'), await make(a, 'Anderes Schiff', 597), await make(b, 'Fremd')];
  expect(await setRefit(sql, a, beam, main)).toBe(true);
  expect(await refitsOf(sql, a, main)).toEqual({ main: null, refits: [{ id: beam, name: 'Beamer' }], others: [{ id: range, name: 'Long Range' }] });
  expect(await refitsOf(sql, a, beam)).toEqual({ main: { id: main, name: 'Haupt' }, refits: [], others: [] });
  expect((await listFits(sql, a)).find(({ id }) => id === beam)!.refitOf).toBe('Haupt');

  for (const [fit, to] of [[punisher, main], [main, main], [main, range], [range, beam], [beam, range]] as const) await expect(setRefit(sql, a, fit, to)).rejects.toThrow('Das geht nicht');
  for (const [fit, to] of [[foreign, main], [range, foreign], [range, NOBODY]] as const) expect(await setRefit(sql, a, fit, to)).toBe(false);
  expect(await setRefit(sql, b, beam, null)).toBe(false);
  expect(await refitsOf(sql, b, main)).toEqual({ main: null, refits: [], others: [] });

  // Another ship in it, and it is no refit any more.
  await setRefit(sql, a, range, main);
  await saveVersion(sql, a, range, { ...stored(2), shipTypeId: 597 } as never);
  expect((await refitsOf(sql, a, main)).refits.map(({ name }) => name)).toEqual(['Beamer']);
  // The main one goes, and the refit stays.
  await deleteFit(sql, a, main);
  expect((await refitsOf(sql, a, beam)).main).toBeNull();
  expect(await getFit(sql, a, beam)).not.toBeNull();
});

test('a fit has only so many refits, also when two come at once', async () => {
  const account = await newAccount();
  const make = async () => (await createFit(sql, account, stored(1), { origin: 'text' })).fitId;
  const main = await make();
  for (let i = 1; i < MAX_REFITS; i++) await setRefit(sql, account, await make(), main);
  const [one, two] = [await make(), await make()];
  const results = await Promise.allSettled([setRefit(sql, account, one, main), setRefit(sql, account, two, main)]);
  expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
});

test('the page of the refits makes one from a copy, says whether all parts fit into the hold, and lets it go', async () => {
  const a = await app.loginAs(MARA);
  const account = await accountOf(MARA);
  const text = '[Rifter, Haupt]\n125mm Gatling AutoCannon I\n';
  const fitId = (await post(a, '/fits?/create', { text })).headers.get('location')!.split('/').at(-1)!;
  const created = await post(a, `/fits/${fitId}/refits?/create`, { name: 'Long Range' });
  expect(created.status).toBe(303);
  const refit = created.headers.get('location')!.split('/').at(-1)!;
  expect(refit).not.toBe(fitId);
  expect(await page(a, `/fits/${fitId}/refits`)).toMatch(/Long Range[\s\S]*Alles passt hinein/);
  // 200 of them take 1000 m³, a Rifter has 140.
  await post(a, `/fits/${refit}?/save`, { text: '[Rifter, Long Range]\n280mm Howitzer Artillery I\n\n125mm Gatling AutoCannon I x200\n' });
  expect(await page(a, `/fits/${fitId}/refits`)).toContain('m³ zu viel');
  // Its own page is the one of the main fit.
  const own = await a.fetch(`/fits/${refit}/refits`);
  expect([own.status, own.headers.get('location')]).toEqual([303, `/fits/${fitId}/refits`]);
  expect(await page(a, `/umbau?fit=${fitId}&ziel=${refit}`)).toMatch(/Rückweg zeigen[\s\S]*280mm Howitzer Artillery I/);
  // Refused, without a copy that is left over.
  expect((await post(a, `/fits/${refit}/refits?/create`, { name: 'Refit vom Refit' })).headers.get('location')).toBe(`/fits/${fitId}/refits`);
  expect(await listFits(sql, account)).toHaveLength(2);
  expect((await post(a, `/fits/${fitId}/refits?/detach`, { fit: refit })).status).toBe(200);
  expect((await refitsOf(sql, account, fitId)).refits).toEqual([]);
  expect((await post(a, `/fits/${fitId}/refits?/add`, { fit: refit })).status).toBe(200);
  expect((await refitsOf(sql, account, fitId)).refits).toHaveLength(1);
});

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { READ_LIMITS, readFit, readPasted, type ReadFit } from '../../src/lib/server/fits/reader.ts';
import { shipNames } from '../../src/lib/server/fits/ships.ts';
import { inLanguage } from '../../src/lib/server/language.ts';
import { startFakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { testDatabase } from './database.ts';
import { BUILD, gameData, type GameData } from './game-data.ts';
import { freePort, startApp, type App } from './harness.ts';
import { within } from '../limit.ts';

const HAWK = readFileSync('tests/fits/implants-boosters-hawk.eft', 'utf8');
/** Takes the engine well over a millisecond. */
const HEAVY = '%esf/1\nAbaddon "x"\n\n' + '250x Mega Pulse Laser II :Scorch L !heat\n\n250x Tracking Computer II !heat\n';
const DEFAULTS = { ...READ_LIMITS };

let data: GameData;
let settings: Record<string, string>;
beforeAll(async () => {
  data = await gameData();
  settings = {
    ORIGIN: 'http://127.0.0.1:1',
    DATABASE_URL: 'postgres://127.0.0.1:1/test',
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    DATA_DIR: data.dir,
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
});
afterEach(async () => {
  Object.assign(READ_LIMITS, DEFAULTS);
  await data.use('14.0.0');
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await data?.remove();
});

const esi = (fitting: object) => JSON.stringify({ name: 'x', description: '', ship_type_id: 587, items: [], ...fitting });

test('reads a fit in every form', async () => {
  const fit = await readFit(RIFTER);
  expect(fit).toMatchObject({ name: 'Example', shipTypeId: 587, build: BUILD, losesInEft: [], losesInGame: [] });
  expect(fit.esf).toMatch(/^%esf\/1\nRifter "Example"\n/);
  expect(fit.eft).toMatch(/^\[Rifter, Example\]\n/);
  expect(fit.esi).toMatchObject({ name: 'Example', ship_type_id: 587 });
  expect(fit.stats.ehp).toBeGreaterThan(3000);
  expect((await readFit(fit.esf)).esf).toBe(fit.esf);
});

test('problems and missing skills are in the language of whoever asked, also when both ask at once', async () => {
  const tooMuch = '[Rifter, x]\n\n\n\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n720mm Howitzer Artillery II\n';
  const ask = (language: string) => inLanguage(language, null, () => readPasted(tooMuch, { view: { skills: {}, implants: 'fit' } }));
  const fits = await Promise.all(['de', 'en', 'de', 'en'].map(ask));
  const sheets = fits.map(({ sheet }) => JSON.stringify(sheet));
  for (const [i, sheet] of sheets.entries()) {
    expect(sheet, String(i)).toContain(i % 2 ? 'is not enough' : 'reicht nicht');
    expect(sheet, String(i)).not.toContain(i % 2 ? 'reicht nicht' : 'is not enough');
  }
  expect(sheets[1]).not.toMatch(/[äöüß]|\b(fehlt|fehlen|nicht|gebraucht|da|der|die|und)\b/);
  expect(fits[1]!.stats.missingSkills).not.toEqual([]);
});

test('the facts for the library come only when asked for, for a pasted and for a stored fit', async () => {
  expect(await readFit(RIFTER)).not.toHaveProperty('library');
  const { library, esf } = await readPasted(RIFTER, { library: true });
  expect(library).toMatchObject({ fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/), tank: 'armor', mutated: false });
  expect((await readFit(esf, undefined, { library: true })).library).toEqual(library);
});

test('reads a fit without blocking the server', async () => {
  const [eve, database] = await Promise.all([startFakeEve(), testDatabase()]);
  let app: App | undefined;
  try {
    app = await startApp({ DATABASE_URL: database.url, DATA_DIR: data.dir, EVE_SSO_URL: eve.url });
    const browser = await app.loginAs(90000001);
    const save = () => browser.fetch('/fits?/create', { method: 'POST', body: new URLSearchParams({ text: HEAVY }) });
    let done = false;
    // The first one also starts the thread and loads the game data.
    const saving = Promise.all([save(), save(), save()]).finally(() => (done = true));
    const times: number[] = [];
    while (!done) {
      const start = performance.now();
      expect((await fetch(`${app.url}/health`)).status).toBe(200);
      times.push(performance.now() - start);
    }
    expect((await saving).map(({ status }) => status)).toEqual([303, 303, 303]);
    expect(times.length).toBeGreaterThan(3);
    expect(Math.max(...times)).toBeLessThan(within(100));
  } finally {
    await app?.stop();
    await database.drop();
    await eve.stop();
  }
});

test('a fit that takes longer than 2 s is stopped, the next one works', async () => {
  expect(READ_LIMITS.fitMs).toBe(2000);
  await readFit(RIFTER);
  READ_LIMITS.fitMs = 1;
  await expect(readFit(HEAVY)).rejects.toMatchObject({ name: 'FitImportError', code: 'TIMEOUT' });
  READ_LIMITS.fitMs = DEFAULTS.fitMs;
  expect((await readFit(RIFTER)).name).toBe('Example');
});

test('waiting and the start of the thread do not count against the limit of a fit', async () => {
  await data.add('14.0.2');
  await data.use('14.0.2');
  // The first one in a new thread takes up to 850 ms on a slow core, the others 360 ms.
  READ_LIMITS.fitMs = 1500;
  const start = performance.now();
  await Promise.all(Array.from({ length: 20 }, () => readFit(HEAVY)));
  // The last ones have waited longer than one fit may take.
  expect(performance.now() - start).toBeGreaterThan(1500);
});

test('uses new game data after an update without restart', async () => {
  expect((await readFit(RIFTER)).build).toBe(BUILD);
  await data.add('14.0.1', BUILD + 1);
  await data.use('14.0.1');
  expect((await readFit(RIFTER)).build).toBe(BUILD + 1);
});

test('ship names come from new game data after an update without restart', async () => {
  expect((await shipNames())(587)).toBe('Rifter');
  await data.add('14.0.4');
  const file = join(data.dir, 'sde', '14.0.4', 'sde.dat');
  const bytes = await readFile(file);
  // The text has its length in front and a zero behind it, so this is the whole name.
  const at = bytes.indexOf('\x06\0\0\0Rifter\0');
  expect(at).toBeGreaterThan(0);
  bytes.write('Rafter', at + 4);
  await writeFile(file, bytes);
  expect((await shipNames())(587)).toBe('Rifter');
  await data.use('14.0.4');
  expect((await shipNames())(587)).toBe('Rafter');
  await data.use('14.0.0');
  expect((await shipNames())(587)).toBe('Rifter');
});

test('missing game data gives an error, and the next request tries again', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await rename(join(data.dir, 'sde', 'state.json'), join(data.dir, 'sde', 'away.json'));
  await expect(readFit(RIFTER)).rejects.toMatchObject({ name: 'ReaderError', code: 'NO_DATA' });
  await data.use('99.0.0');
  await expect(readFit(RIFTER)).rejects.toMatchObject({ code: 'NO_DATA' });
  // Data that does not load: everybody who waits gets the error.
  await data.add('14.0.3', BUILD + 3);
  await rename(join(data.dir, 'sde', '14.0.3', 'names.dat'), join(data.dir, 'sde', '14.0.3', 'gone.dat'));
  await data.use('14.0.3');
  const answers = await Promise.allSettled([readFit(RIFTER), readFit(RIFTER)]);
  expect(answers.map((a) => a.status === 'rejected' && a.reason.code)).toEqual(['FAILED', 'FAILED']);
  expect(errors).toHaveBeenCalledTimes(1);
  errors.mockRestore();
  await data.use('14.0.0');
  expect((await readFit(RIFTER)).build).toBe(BUILD);
});

test('at most 100 fits wait', async () => {
  const answers = await Promise.allSettled(Array.from({ length: 103 }, () => readFit(RIFTER)));
  const refused = answers.filter((a) => a.status === 'rejected');
  // One is being read, 100 wait.
  expect(refused.map((a) => a.reason.code)).toEqual(['BUSY', 'BUSY']);
});

test('implants come from the pilot, the fit or not at all, and the saved fit never changes', async () => {
  const skills = { 3300: 5 };
  const own = await readFit(HAWK);
  const fit = await readFit(HAWK, { skills, implants: 'fit' });
  const none = await readFit(HAWK, { skills, implants: 'none' });
  const pilot = await readFit(HAWK, { skills, implants: [20121, 999999999] });
  const boost = (read: ReadFit) => read.stats.repair.shieldBoost.raw;
  expect(boost(fit)).toBeGreaterThan(boost(pilot));
  expect(boost(pilot)).toBeGreaterThan(boost(none));
  for (const read of [fit, none, pilot]) {
    expect(read).toMatchObject({ esf: own.esf, eft: own.eft, esi: own.esi, name: own.name });
  }
  expect(own.stats.dps.total).toBeGreaterThan(fit.stats.dps.total);
});

test('errors keep their code and what they are about', async () => {
  await expect(readFit('')).rejects.toMatchObject({ code: 'EMPTY' });
  await expect(readFit('hello')).rejects.toMatchObject({ code: 'NOT_A_FIT' });
  await expect(readFit('[Rifter, X]\nFlux Capacitor 9000')).rejects.toMatchObject({
    name: 'FitImportError',
    code: 'UNKNOWN_TYPE',
    typeName: 'Flux Capacitor 9000',
  });
  // JSON takes any number as a type.
  const unknown = esi({ items: [{ type_id: 999999999, flag: 'Cargo', quantity: 1 }] });
  await expect(readFit(unknown)).rejects.toMatchObject({ code: 'UNKNOWN_TYPE', typeName: '999999999' });
});

test('a fit that would lose parts when stored is refused', async () => {
  // 500 modules in one rack, of which the engine keeps 256. Then 9 in 8 slots.
  await expect(readFit('[Rifter, x]\n' + '200mm AutoCannon I\n'.repeat(500))).rejects.toMatchObject({ code: 'NOT_A_FIT' });
  const items = Array.from({ length: 9 }, (_, i) => ({ type_id: 2873, flag: `HiSlot${i % 8}`, quantity: 1 }));
  await expect(readFit(esi({ items }))).rejects.toMatchObject({ code: 'NOT_A_FIT' });
});

test('a fit from the game with parts of an older EVE is refused by name', async () => {
  const old = (ship_type_id: number, type_id: number, flag: string) =>
    readFit(JSON.stringify({ ...JSON.parse(esi({ items: [{ type_id, flag, quantity: 1 }] })), ship_type_id }));
  // A subsystem that EVE has replaced, and fighters from before they had a bay of their own.
  await expect(old(29984, 30050, 'SubSystemSlot1')).rejects.toMatchObject({
    code: 'OUTDATED',
    typeName: 'OLD Tengu Electronics - Dissolution Sequencer',
  });
  await expect(old(23757, 23061, 'DroneBay')).rejects.toMatchObject({ code: 'OUTDATED', typeName: 'Einherji I' });
});

test('names mutated modules whose values the text does not have', async () => {
  // The game gives the type only, and that has hardly any attributes.
  const booster = [{ type_id: 47793, flag: 'MedSlot0', quantity: 1 }, { type_id: 2873, flag: 'HiSlot0', quantity: 1 }];
  expect((await readFit(esi({ items: [...booster, { type_id: 47793, flag: 'MedSlot1', quantity: 1 }] }))).sheet.withoutValues).toEqual([
    'X-Large Abyssal Shield Booster (wie X-Large C5-L Compact Shield Booster)',
  ]);
  expect((await readFit(readFileSync('tests/fits/mutated-abaddon.esf', 'utf8'))).sheet.withoutValues).toEqual([]);
});

test('a name cannot add lines or hide characters', async () => {
  const evil = await readFit(esi({ name: 'a\0b\u202e\n\n[Rifter, evil]\r\nDamage Control I' }));
  expect(evil.name).toBe('ab [Rifter, evil] Damage Control I');
  expect(evil.eft.trim().split('\n')).toHaveLength(1);
  expect((await readFit(esi({ name: '\n' }))).name).toBe('Rifter');
});

test('says what the other formats lose', async () => {
  const read = async (file: string) => {
    const { losesInEft, losesInGame } = await readFit(readFileSync(`tests/fits/${file}`, 'utf8'));
    return [losesInEft, losesInGame];
  };
  expect(await read('overload-enyo.esf')).toEqual([['overload'], ['overload']]);
  expect(await read('mutated-abaddon.esf')).toEqual([['mutation'], ['mutation']]);
  expect(await read('implants-boosters-hawk.eft')).toEqual([[], ['implants']]);
  const svipul = readFileSync('tests/fits/t3-destroyer-svipul.esf', 'utf8');
  expect(svipul).toContain('/Defense');
  const { losesInEft, losesInGame } = await readFit(svipul.replace('/Defense', '/Propulsion'));
  expect([losesInEft, losesInGame]).toEqual([['mode'], ['mode']]);
  const off = await readFit('%esf/1\nVexor "x"\n\n10MN Afterburner II !off\n\n5x Hammerhead II\n3x Hobgoblin II @bay');
  expect([off.losesInEft, off.losesInGame]).toEqual([[], ['states']]);
  const bay = await readFit('%esf/1\nVexor "x"\n\n5x Hammerhead II @bay');
  expect([bay.losesInEft, bay.losesInGame]).toEqual([['states'], ['states']]);
});

test('gives a second EFT with the values of mutated modules, for a fit that has some', async () => {
  const { eft, eftRolled } = await readFit(readFileSync('tests/fits/mutated-abaddon.esf', 'utf8'));
  expect(eft).not.toMatch(/\[1\]/);
  expect(eftRolled).toMatch(/ \[1\]\n[^]*\n\[1\] /);
  expect((await readFit(eftRolled!)).losesInEft).toEqual(['mutation']);
  expect((await readFit(HAWK)).eftRolled).toBeNull();
});

test('a module for moments is pasted online, so online is kept and active is lost', async () => {
  const read = async (state: string) => {
    const { losesInEft, losesInGame } = await readFit(`%esf/1\nMuninn "x"\n\nAssault Damage Control II${state}`);
    return [losesInEft, losesInGame];
  };
  expect(await read(' !on')).toEqual([[], []]);
  expect(await read('')).toEqual([['states'], ['states']]);
});

test('names the items of an ESI fitting that were not taken over', async () => {
  const item = (flag: string, type_id: number, quantity = 1) => ({ flag, type_id, quantity });
  const good = [
    item('HiSlot0', 2873),
    item('HiSlot0', 12612, 120),
    item('RigSlot2', 31790),
    item('DroneBay', 2454, 2),
    item('DroneBay', 2454, 3),
    item('Cargo', 20121),
    item('Implant', 20121),
    item('Invalid', 2454, 0),
  ];
  expect((await readPasted(esi({ items: good }))).missing).toEqual([]);
  expect((await readPasted(RIFTER)).missing).toEqual([]);
  const bad = [item('Invalid', 2454, 2), item('HiSlot9', 2873), item('HiSlot3', 12612, 120), item('Foo', 999999999)];
  expect((await readPasted(esi({ items: [...good, ...bad] }))).missing).toEqual([
    { name: 'Hobgoblin I', quantity: 2 },
    { name: '125mm Gatling AutoCannon II', quantity: 1 },
    { name: 'Void S', quantity: 120 },
    { name: 'Typ 999999999', quantity: 1 },
  ]);
  const { missing } = await readPasted(JSON.stringify({ ...JSON.parse(esi({ items: [item('FighterTube0', 23055, 6), item('FighterBay', 23055, 9)] })), ship_type_id: 23913 }));
  expect(missing).toEqual([]);
  // A stored fit is not changed behind the back of its owner.
  expect((await readPasted('[Rifter, X]\nFlux Capacitor 9000')).missing).toEqual([{ name: 'Flux Capacitor 9000', quantity: 1 }]);
});

test('the game gets no implants, not even as cargo', async () => {
  const { esi } = await readFit(HAWK);
  expect(esi.items.some(({ flag }) => flag === 'Cargo')).toBe(false);
  expect(esi.items.length).toBeGreaterThan(0);
});

test('the thread does not keep a process from ending', async () => {
  const script = `
    const { readFit } = await import('./src/lib/server/fits/reader.ts');
    console.log((await readFit('[Rifter, Ende]')).name);`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, ...settings },
    timeout: 20_000,
  });
  expect(stdout.trim()).toBe('Ende');
});

test('the test app starts on another port when its first one is taken', async () => {
  const blocker = createServer().listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  const { port } = blocker.address() as { port: number };
  const ports = [port];
  const app = await startApp({}, async () => ports.shift() ?? freePort());
  try {
    expect(app.url).not.toContain(`:${port}`);
  } finally {
    await app.stop();
    blocker.close();
  }
});

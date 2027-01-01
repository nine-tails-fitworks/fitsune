// The pages of the adviser in the built app, with the fake AI.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { NOT_PROVEN as OPENINGS } from '../../src/lib/advisor/answer.ts';
import { CONSENT_VERSION } from '../../src/lib/advisor/consent.ts';
import { deleteAccount } from '../../src/lib/server/account.ts';
import { acceptOwner } from '../../src/lib/server/advisor/shares.ts';
import { finish, reserve, usageOf } from '../../src/lib/server/advisor/budget.ts';
import { withdrawConsent } from '../../src/lib/server/advisor/consent.ts';
import { startQuestion, type Progress } from '../../src/lib/server/advisor/loop.ts';
import { MAX_FITS } from '../../src/lib/server/fits/store.ts';
import { HUBS } from '../../src/lib/market/places.ts';
import { partsOf } from '../../src/lib/market/parts.ts';
import { initEngineFromFiles } from '../../src/lib/sim/engine.node.ts';
import { calculateFit, importFit } from '../../src/lib/sim/engine.ts';
import { allSkills } from '../../src/lib/sim/skills.ts';
import type { FakeTurn } from '../../tools/fake-ai/server.ts';
import { ALPHA, CARACAL, find, MARA, propose, RIFTER, say, startWorld, THORAX, use, type World } from './advisor-world.ts';
import { OWNER } from './ai-payers.ts';
import { startApp, type App, type Client } from './harness.ts';

const NOT_PROVEN = OPENINGS.de;

let world: World;
beforeAll(async () => void (world = await startWorld()));
afterAll(() => world?.stop());
beforeEach(() => world.reset());

/** The app counts the questions of a character on its own, over all tests: each test that asks has another one. */
let next = 93000000;
function somebody(): number {
  const id = ++next;
  world.eve.characters.push({ ...world.eve.characters.find((one) => one.id === MARA)!, id, name: `Pilot ${id}`, owner: `owner-${id}` });
  return id;
}

const post = (browser: Client, path: string, fields: Record<string, string> = {}) =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields), headers: { accept: 'text/html' } });
const html = async (browser: Client, path: string) => {
  const response = await browser.fetch(path);
  expect(response.status, path).toBe(200);
  // As it is read: without comments and tags, and with single spaces.
  return (await response.text()).replace(/<!--.*?-->/gs, '').replace(/<script.*?<\/script>/gs, '').replace(/<[^>]+>/g, ' ').replaceAll('&nbsp;', ' ').replace(/\s+/g, ' ');
};
const ask = (browser: Client, fields: Record<string, string> = {}) => post(browser, '/berater?/ask', { text: 'Welches Fit passt?', pilot: 'all5', ...fields });
const idIn = (response: Response) => /^\/berater\/([0-9a-f-]{36})$/.exec(response.headers.get('location') ?? '')?.[1];
type Stand = { state: string; progress: Progress | null; ms: number };
const stand = async (browser: Client, id: string) => (await (await browser.fetch(`/berater/${id}/stand`)).json()) as Stand;
async function ended(browser: Client, id: string): Promise<string> {
  for (let i = 0; i < 300; i++) {
    const { state } = await stand(browser, id);
    if (state !== 'running') return state;
    await sleep(100);
  }
  throw new Error('The question does not end');
}
const TWO: FakeTurn[] = [use(find()), say({ text: 'Zwei Schiffe zusammen.', contra: ['Wenig Tank.'], proposals: propose('F1', 'F2') })];
const fits = (accountId: string) => world.sql<{ name: string; tags: string[]; origin: string; note: string }[]>`select name, tags, origin, note from fit where account_id = ${accountId} order by name`;

test('guests who open fits of the library do not fill the queue of the reader', async () => {
  await world.library([{ text: CARACAL }]);
  const [{ id }] = (await world.sql`select id from library_fit`) as unknown as [{ id: string }];
  const { browser } = await world.player();
  const guest = world.app.client('192.0.2.77');
  const visits = Array.from({ length: 150 }, () => guest.fetch(`/werkbank?bibliothek=${id}`).then((response) => response.text()));
  await Promise.race(visits);
  const saved = await Promise.all([1, 2].map((i) => post(browser, '/fits?/create', { text: `[Rifter, Neben ${i}]\nDamage Control II` })));
  expect(saved.map(({ status }) => status)).toEqual([303, 303]);
  // Each of them has the fit as text, for a browser without scripts.
  for (const page of await Promise.all(visits)) expect(page).toMatch(/<noscript>.*<pre>%esf\/1\nCaracal .*Heavy Missile Launcher II/s);
});

describe('asking', () => {
  test('the consent comes before the first question, on the same page', async () => {
    const { browser, accountId } = await world.player(somebody());
    await withdrawConsent(world.sql, accountId);
    const before = await html(browser, '/berater');
    expect(before).toContain('Ich bin mindestens 18');
    expect(before).not.toContain('Deine Frage');
    const refused = await ask(browser);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('Stimme zuerst zu');
    expect((await post(browser, '/berater?/consent', { version: String(CONSENT_VERSION), provider: 'anthropic' })).status).toBe(400);
    expect((await post(browser, '/berater?/consent', { version: String(CONSENT_VERSION), provider: 'anthropic', adult: 'yes' })).status).toBe(200);
    expect(await html(browser, '/berater')).toContain('Deine Frage');
    expect(world.ai.requests).toEqual([]);
  });

  test('the answer is there after leaving and coming back, with values, price and stock of today', async () => {
    await world.library([{ text: CARACAL }, { text: THORAX }]);
    const { browser, characterId } = await world.player(somebody());
    expect(await html(browser, '/berater')).toContain('noch 10 von 10 Fragen');
    world.ai.script([{ ...TWO[0], delayMs: 1500 }, TWO[1]!]);
    const id = idIn(await ask(browser, { pilot: String(characterId), place: 'station:60003760' }))!;
    const running = await stand(browser, id);
    expect(running).toMatchObject({ state: 'running', progress: { steps: expect.arrayContaining([{ text: 'Bereitet deine Frage vor', done: expect.any(Boolean), failed: false }]) } });
    expect(running.ms).toBeGreaterThanOrEqual(0);
    expect(running.ms).toBeLessThan(60_000);
    const waiting = await html(browser, `/berater/${id}`);
    for (const text of ['Stand neu laden', 'Bereitet deine Frage vor', 'Der Berater arbeitet seit']) expect(waiting).toContain(text);
    expect(await ended(browser, id)).toBe('done');
    const list = await html(browser, '/berater');
    expect(list).toContain('noch 9 von 10 Fragen');
    expect(list).toContain('Welches Fit passt?');
    expect(list).toMatch(/Caracal, Thorax|Thorax, Caracal/);
    const page = await html(browser, `/berater/${id}`);
    for (const text of [
      'Einschätzung der KI, die Werte in den Karten sind gerechnet', 'Zwei Schiffe zusammen.', 'Wenig Tank.', 'Nicht belegt', 'Caracal', 'Thorax', 'Passt gut.',
      `heute mit den Skills von Pilot ${characterId}`, 'Jita', 'EHP', 'Align-Zeit', 'von 7 Teilen', 'Alle speichern',
    ]) expect(page, text).toContain(text);
    expect(page.indexOf('Einschätzung der KI')).toBeLessThan(page.indexOf('Zwei Schiffe zusammen.'));

    // Other skills: the same card has other values. A fit is never shown with those of the day it was proposed.
    const dps = (text: string) => /DPS ([\d.]+)/.exec(text)![1];
    const now = await html(browser, `/berater/${id}`);
    expect(now).toContain('Noch nicht fliegbar');
    await world.sql`update character_data set data = ${world.sql.json(allSkills(initEngineFromFiles().sde, 5))} where character_id = ${characterId} and kind = 'skills'`;
    const later = await html(browser, `/berater/${id}`);
    expect(dps(now)).not.toBe(dps(later));
    expect(later).not.toContain('Noch nicht fliegbar');
  });

  test('only good fields start a question, and the text stays in the form', async () => {
    const { browser, characterId } = await world.player(somebody());
    for (const text of ['', '   ', 'x'.repeat(1001)]) expect((await ask(browser, { text })).status).toBe(400);
    expect((await ask(browser, { pilot: 'me' })).status).toBe(404);
    expect((await ask(browser, { place: 'station:1' })).status).toBe(404);
    expect((await ask(browser, { fit: randomUUID() })).status).toBe(404);
    expect((await ask(browser, { fit: 'x' })).status).toBe(404);
    expect(await world.sql`select from ai_question`).toHaveLength(0);
    // The second one while the first still runs.
    world.ai.script([{ ...say(), delayMs: 1500 }]);
    const id = idIn(await ask(browser, { pilot: String(characterId) }))!;
    const second = await ask(browser, { text: 'Meine zweite Frage' });
    expect(second.status).toBe(409);
    const text = await second.text();
    expect(text).toContain('Deine letzte Frage läuft noch');
    expect(text).toContain('Meine zweite Frage');
    await ended(browser, id);
  });

  test('a question about an own fit names it', async () => {
    const { browser, accountId } = await world.player(somebody());
    const fitId = await world.fit(accountId, RIFTER, { name: 'Mein Kreuzer' });
    expect(await html(browser, `/berater?fit=${fitId}`)).toContain('Mein Kreuzer');
    expect((await browser.fetch(`/berater?fit=${randomUUID()}`)).status).toBe(404);
    world.ai.script([say()]);
    const id = idIn(await ask(browser, { fit: fitId }))!;
    await ended(browser, id);
    expect(await html(browser, `/berater/${id}`)).toContain('Mein Kreuzer');
    expect(await html(browser, `/fits/${fitId}`)).toContain('Zu diesem Fit fragen');
  });

  test('a question that does not start does not count for the hour', async () => {
    const { browser, characterId } = await world.player(somebody());
    world.ai.script([{ ...say(), delayMs: 4000 }]);
    const id = idIn(await ask(browser, { pilot: String(characterId) }))!;
    for (let i = 0; i < 12; i++) expect((await ask(browser)).status).toBe(409);
    await ended(browser, id);
    world.ai.script([say()]);
    const next = idIn(await ask(browser));
    expect(next).toBeDefined();
    await ended(browser, next!);
  });

  test('more than 30 questions in an hour get a sentence and no question', async () => {
    const { browser, accountId } = await world.player(somebody());
    await world.sql`insert into ai_question (account_id, month, text, own, reserved, state, ended_at) select ${accountId}, '2026-01-01', 'x', false, 1, 'done', now() from generate_series(1, 30)`;
    const last = await ask(browser, { text: 'Noch eine' });
    expect(last.status).toBe(429);
    const text = await last.text();
    expect(text).toContain('Das waren viele Fragen in einer Stunde');
    expect(text).toContain('Noch eine');
    expect(await world.sql`select from ai_question`).toHaveLength(30);
  });
});

describe('what the page says', () => {
  /** A question that ended like this. */
  async function endedAs(state: 'done' | 'refused' | 'unreachable' | 'aborted', result: object | null, counts = true) {
    const player = await world.player();
    const reserved = await reserve(world.sql, { ...player, text: 'Welches Fit passt?', pilotId: null, fitId: null });
    if ('refused' in reserved) throw new Error(reserved.refused);
    await finish(world.sql, reserved.id, { state, counts, result });
    return html(player.browser, `/berater/${reserved.id}`);
  }
  const nothing = { answer: null, cards: [], note: null, topReason: null };

  test.each([
    ['refused', null, true, ['Darauf antwortet der Berater nicht.', 'Fits']],
    ['unreachable', null, false, ['gerade nicht erreichbar', 'zählt nicht', 'Noch einmal fragen']],
    ['aborted', null, true, ['abgebrochen', 'Noch einmal fragen']],
    ['done', { ...nothing, note: 'none_fits', topReason: 'CPU reicht nicht' }, true, ['Ich habe keinen Fit gefunden, der passt.', 'CPU reicht nicht', 'Bibliothek']],
    ['done', { ...nothing, note: 'text_dropped' }, true, ['keine brauchbare Antwort']],
    ['done', { ...nothing, note: 'budget' }, true, ['0,50 US-Dollar']],
    ['done', { ...nothing, note: 'time' }, true, ['3 Minuten']],
    ['done', { ...nothing, note: 'rounds' }, true, ['zu viele Schritte']],
    ['done', { ...nothing, answer: { text: NOT_PROVEN, pro: [], contra: [], unproven: [], proposals: [] } }, true, [NOT_PROVEN, 'Nicht belegt']],
  ] as const)('%s %j', async (state, result, counts, says) => {
    const page = await endedAs(state, result, counts);
    for (const text of [...says, 'Nicht belegt']) if (state === 'done' || text !== 'Nicht belegt') expect(page).toContain(text);
  });

  test('two windows may ask every second, beside everything else', async () => {
    const { browser, accountId, characterId } = await world.player(somebody());
    const { id } = (await reserve(world.sql, { accountId, characterId, text: 'Frage', pilotId: null, fitId: null })) as { id: string };
    for (let i = 0; i < 150; i++) expect((await browser.fetch(`/berater/${id}/stand`)).status, String(i)).toBe(200);
    expect((await browser.fetch('/ziel')).status).toBe(200);
  });

  test('what a crash has left behind is over after 10 minutes', async () => {
    const { browser, accountId, characterId } = await world.player();
    const { id } = (await reserve(world.sql, { accountId, characterId, text: 'Frage', pilotId: null, fitId: null })) as { id: string };
    expect(await stand(browser, id)).toEqual({ state: 'running', progress: null, ms: expect.any(Number) });
    const left = await html(browser, `/berater/${id}`);
    expect(left).toContain('Der Berater arbeitet nicht mehr an dieser Frage');
    expect(left).not.toContain('Der Berater arbeitet seit');
    await world.sql`update ai_question set created_at = now() - interval '11 minutes'`;
    expect(await html(browser, `/berater/${id}`)).toContain('abgebrochen');
    expect(await stand(browser, id)).toEqual({ state: 'aborted', progress: null, ms: expect.any(Number) });
  });

  test('without cards that can be read the rest still stands', async () => {
    const page = await endedAs('done', { ...nothing, answer: { text: 'Mein Rat.', pro: [], contra: [], unproven: [], proposals: [] }, cards: [{ ref: 'F1', esf: 'gone', name: 'Rifter', role: '', reason: '', missingSkills: [] }] });
    expect(page).toContain('Mein Rat.');
    expect(page).toContain('lässt sich nicht mehr rechnen');
  });

  test('a player without free questions reads when there are new ones', async () => {
    const { browser, accountId, characterId } = await world.player();
    await world.sql`insert into ai_used (character_id, owner_hash, month, used) values (${characterId}, (select owner_hash from character where id = ${characterId}), date_trunc('month', now() at time zone 'utc')::date, 10)`;
    const page = await html(browser, '/berater');
    const { until } = await usageOf(world.sql, accountId, { payerId: null, perMonth: 10 });
    expect(page).toContain(`Neue gibt es am ${until.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`);
    expect(page).toContain('Bibliothek');
    expect(page).not.toContain('Deine Frage');
    const response = await ask(browser);
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('keine Frage mehr frei');
  });
});

describe('who pays', () => {
  const field = async (browser: Client) => /name="payer" value="([^"]*)"/.exec(await (await browser.fetch('/berater')).text())?.[1];

  test('the form names the payer that the page has shown, and nobody else pays when that one is gone', async () => {
    const { browser, characterId } = await world.player(somebody());
    const [{ id }] = (await world.sql`select id from ai_share where eve_id = ${characterId}`) as unknown as [{ id: string }];
    expect(await field(browser)).toBe(id);
    for (const payer of [randomUUID(), 'own', 'operator']) {
      const response = await ask(browser, { payer });
      expect(response.status, payer).toBe(404);
      expect(await response.text()).toContain('Darüber kannst du nicht oder nicht mehr fragen');
    }
    expect((await ask(browser, { payer: 'x' })).status).toBe(404);
    expect(await world.sql`select from ai_question`).toHaveLength(0);
    await world.sql`update ai_share set ended_at = now(), owner_hash = null`;
    expect((await ask(browser, { payer: id })).status).toBe(404);
    expect(await html(browser, '/berater')).toContain('Für deine Fragen zahlt gerade niemand');
  });

  test('the owner asks without a number, and somebody without a share cannot', async () => {
    const [player, stranger] = [await world.player(somebody()), await world.player(somebody())];
    await world.sql`delete from ai_share where eve_id = ${stranger.characterId}`;
    await world.sql`delete from character where id = ${OWNER}`;
    await world.sql`update ai_share set ended_at = now(), owner_hash = null`;
    expect(await html(player.browser, '/berater')).toContain('Für deine Fragen zahlt gerade niemand');
    // The owner comes with the character from the settings.
    await world.sql`insert into character (id, account_id, name, owner_hash) values (${OWNER}, ${player.accountId}, 'O', 'h')`;
    expect(await html(player.browser, '/berater')).toContain('Deine Fragen bezahlt der Schlüssel des Betreibers.');
    expect(await html(player.browser, '/konto')).toContain('Deine Fragen bezahlt der Schlüssel des Betreibers.');
    expect(await field(player.browser)).toBe('operator');
    expect(await html(stranger.browser, '/konto')).toContain('Für deine Fragen zahlt gerade niemand');
    expect((await ask(stranger.browser)).status).toBe(409);
    world.ai.script([say()]);
    await ended(player.browser, idIn(await ask(player.browser, { payer: 'operator' }))!);
  });
});

describe('a character comes with another owner', () => {
  const sold = (id: number) => void (world.eve.characters.find((one) => one.id === id)!.owner = 'the-buyer');

  test('what was shared with it ends, although its account was gone before', async () => {
    const id = somebody();
    const { accountId } = await world.player(id);
    await deleteAccount(world.sql, accountId);
    sold(id);
    expect(await html(await world.app.loginAs(id), '/berater')).toContain('Für deine Fragen zahlt gerade niemand');
    expect(await world.sql`select why from ai_share_log`).toEqual([{ why: 'sold' }]);
  });

  test('the one of the operator makes nobody the owner', async () => {
    world.eve.characters.push({ ...world.eve.characters[0]!, id: OWNER, name: 'Owner', owner: 'the-owner' });
    const browser = await world.app.loginAs(OWNER);
    expect(await html(browser, '/berater')).toContain('Schlüssel des Betreibers');
    sold(OWNER);
    const buyer = await world.app.loginAs(OWNER);
    expect(await html(buyer, '/berater')).toContain('Für deine Fragen zahlt gerade niemand');
    // Only at the server: npm run owner:confirm.
    await acceptOwner(world.sql);
    expect(await html(buyer, '/berater')).toContain('Schlüssel des Betreibers');
    world.eve.characters.pop();
  });
});

describe('without the AI', () => {
  let app: App;
  beforeAll(async () => {
    const { ORIGIN: _, ...env } = process.env;
    app = await startApp({ ...env, ANTHROPIC_API_KEY: undefined, AI_MONTHLY_USD: undefined, ZKILL_CONTACT: undefined });
  });
  afterAll(() => app?.stop());

  test('the page says that an own key helps, and nothing leads there', async () => {
    await world.player();
    const browser = await app.loginAs(MARA);
    const [{ account_id: accountId }] = (await world.sql`select account_id from character where id = ${MARA}`) as unknown as [{ account_id: string }];
    const fitId = await world.fit(accountId, RIFTER);
    const page = await html(browser, '/berater');
    expect(page).toContain('Für deine Fragen zahlt gerade niemand');
    expect(page).toContain('eigenen Schlüssel');
    expect(page).not.toContain('Deine Frage');
    expect(await html(browser, `/fits/${fitId}`)).not.toContain('Zu diesem Fit fragen');
    const response = await ask(browser);
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('Für deine Fragen zahlt gerade niemand');
    for (const path of ['/', '/werkbank', '/bibliothek', '/flotte', '/fits', '/konto']) expect((await browser.fetch(path)).status, path).toBe(200);
  });
});

describe('what has been proposed', () => {
  async function answered() {
    await world.library([{ text: CARACAL }, { text: THORAX }]);
    const player = await world.player();
    const { id } = await world.ask(player, TWO);
    return { ...player, id };
  }

  test('one goes into the fittings once, also after a double click', async () => {
    const { browser, accountId, id } = await answered();
    const both = await Promise.all([1, 2].map(() => post(browser, `/berater/${id}?/save`, { ref: 'F1' })));
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect(await fits(accountId)).toMatchObject([{ name: 'Caracal', origin: 'advisor', tags: [], note: expect.stringContaining('Passt gut.') }]);
    expect(await html(browser, `/berater/${id}`)).toContain('In den Fittings öffnen');
    for (const ref of ['F9', '', '__proto__']) expect((await post(browser, `/berater/${id}?/save`, { ref })).status).toBe(404);
  });

  test('the saved fit begins with the pilot and the implants of the question', async () => {
    const { browser, ...player } = await answered();
    const { id } = await world.ask(player, TWO, { pilotId: player.characterId });
    await post(browser, `/berater/${id}?/save`, { ref: 'F1' });
    const page = await (await browser.fetch(`/berater/${id}`)).text();
    const link = /href="(\/fits\/[^"]+)"[^>]*>In den Fittings/.exec(page)![1]!.replaceAll('&amp;', '&');
    expect(link).toMatch(new RegExp(`\\?pilot=${player.characterId}&implants=pilot$`));
    expect((await browser.fetch(link)).status).toBe(200);
  });

  test('all go there with one tag, those that are there already too', async () => {
    const { browser, accountId, id } = await answered();
    await post(browser, `/berater/${id}?/save`, { ref: 'F2' });
    expect((await post(browser, `/berater/${id}?/saveAll`, { tag: '  ' })).status).toBe(400);
    expect((await post(browser, `/berater/${id}?/saveAll`, { tag: 'x'.repeat(51) })).status).toBe(400);
    for (let i = 0; i < 2; i++) {
      const response = await post(browser, `/berater/${id}?/saveAll`, { tag: 'Roam, Freitag' });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('/flotte?tag=Roam%20Freitag');
    }
    expect(await fits(accountId)).toMatchObject([{ name: 'Caracal', tags: ['Roam Freitag'] }, { name: 'Thorax', tags: ['Roam Freitag'] }]);
    // From here nothing goes into the game.
    expect(world.eve.requests.filter((request) => /POST .*fittings/.test(String((request as { route?: string }).route ?? request)))).toEqual([]);
  });

  test('a full account says so', async () => {
    const { browser, accountId, id } = await answered();
    await world.sql`insert into fit (account_id, name, ship_type_id, origin) select ${accountId}, 'x', 587, 'text' from generate_series(1, ${MAX_FITS})`;
    const response = await post(browser, `/berater/${id}?/save`, { ref: 'F1' });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain(`${MAX_FITS} Fits`);
  });

  test('a deleted question loses its text and answer at once and still counts', async () => {
    const { browser, accountId, id } = await answered();
    const response = await post(browser, `/berater/${id}?/forget`);
    expect([response.status, response.headers.get('location')]).toEqual([303, '/berater']);
    expect(await world.sql`select text, result, pilot_id, fit_id, place, counts from ai_question`).toEqual([{ text: null, result: null, pilot_id: null, fit_id: null, place: null, counts: true }]);
    expect((await usageOf(world.sql, accountId, { payerId: null, perMonth: 10 })).left).toBe(9);
    for (const path of [`/berater/${id}`, `/berater/${id}/stand`]) expect((await browser.fetch(path)).status).toBe(404);
    expect((await post(browser, `/berater/${id}?/forget`)).status).toBe(404);
    expect(await html(browser, '/berater')).not.toContain('Welches Fit passt?');
  });

  describe('in a talk', () => {
    /** Two answers, each with two proposals. */
    async function talk() {
      const first = await answered();
      const { id: second } = await world.ask(first, [use(find({ sort: 'ehp' })), say({ text: 'Mit mehr Tank.', proposals: propose('F1') })], { text: 'Mehr Tank bitte', talk: first.id });
      return { ...first, second };
    }

    test('both addresses show all of it, the newest answer first, and the list has it once', async () => {
      const { browser, id, second } = await talk();
      for (const address of [id, second]) {
        const page = await html(browser, `/berater/${address}`);
        expect(page.indexOf('Mehr Tank bitte')).toBeLessThan(page.indexOf('Welches Fit passt?'));
        for (const text of ['Mit mehr Tank.', 'Zwei Schiffe zusammen.', 'Deine Nachfrage', 'noch 8 von 10 Fragen', 'Alle 2 Fragen und Antworten']) expect(page, text).toContain(text);
      }
      const open = async (address: string) => (await (await browser.fetch(`/berater/${address}`)).text()).match(/<details class="turn[^>]*?( open)?(="")?>/)![1] !== undefined;
      expect([await open(id), await open(second)]).toEqual([true, false]);
      const list = await (await browser.fetch('/berater')).text();
      expect(list).toContain(`/berater/${second}`);
      expect(list).not.toContain(`/berater/${id}`);
      expect(await html(browser, '/berater')).toMatch(/Welches Fit passt\?.*2 Fragen, fertig/);
    });

    test('cards of every answer can be saved, each once', async () => {
      const { browser, accountId, id, second } = await talk();
      for (const [question, ref] of [[id, 'F1'], [id, 'F2'], [id, 'F2'], [second, 'F1']] as const) expect((await post(browser, `/berater/${second}?/save`, { question, ref })).status).toBe(200);
      expect(await fits(accountId)).toHaveLength(3);
      expect((await (await browser.fetch(`/berater/${second}`)).text()).match(/In den Fittings öffnen/g)).toHaveLength(3);
    });

    test('it goes on with the pilot, the place and the fit of before', async () => {
      const player = await world.player(somebody());
      const fitId = await world.fit(player.accountId, RIFTER, { name: 'Mein Kreuzer' });
      const { id } = await world.ask(player, [say()], { pilotId: player.characterId, fitId, place: 'station:60003760' });
      expect(await html(player.browser, `/berater/${id}`)).toContain(`Gerechnet wird mit den Skills von Pilot ${player.characterId} und Preisen in`);
      world.ai.script([{ ...say(), delayMs: 1500 }]);
      const next = idIn(await post(player.browser, `/berater/${id}?/ask`, { text: 'Und jetzt?' }))!;
      // The other window keeps its text.
      const late = await post(player.browser, `/berater/${id}?/ask`, { text: 'Zu spät' });
      expect(late.status).toBe(409);
      const text = await late.text();
      expect(text).toContain('Deine letzte Frage läuft noch');
      expect(text).toContain('Zu spät');
      await ended(player.browser, next);
      const rows = await world.sql`select talk_id, pilot_id, fit_id, place from ai_question order by created_at`;
      expect(rows).toHaveLength(2);
      expect(rows[1]).toEqual(rows[0]);
    });

    test('one that has failed is asked again in the same talk, with its text in the field', async () => {
      const { browser, second } = await talk();
      await world.sql`update ai_question set state = 'unreachable', result = null where id = ${second}`;
      const page = await (await browser.fetch(`/berater/${second}`)).text();
      expect(page).not.toContain('nochmal=');
      expect(page).toMatch(/<textarea[^>]*>\s*Mehr Tank bitte/);
      // A question alone is still asked again as a new one.
      await world.sql`delete from ai_question where id <> ${second}`;
      expect(await (await browser.fetch(`/berater/${second}`)).text()).toContain('nochmal=');
    });

    test('what is missing at the cards of an earlier answer is said, although the newest has none', async () => {
      const { browser, id, second } = await talk();
      await world.sql`update ai_question set result = jsonb_set(result, '{cards}', '[]') where id = ${second}`;
      await world.sql`delete from market_orders`;
      world.eve.delayMs = 5000;
      const pages = await Promise.all([html(browser, `/berater/${second}`), html(browser, `/berater/${id}`)]).finally(() => (world.eve.delayMs = 0));
      expect(pages.map((page) => page.includes('Preise laden noch'))).toEqual([false, true]);
    });

    test('it says that it is the fake, what goes along, and with which skills when the pilot has gone', async () => {
      const player = await world.player(somebody());
      const { id } = await world.ask(player, [say()], { pilotId: player.characterId });
      await world.sql`update ai_question set pilot_id = null where id = ${id}`;
      const page = await html(player.browser, `/berater/${id}`);
      for (const text of ['KI-Attrappe:', 'Auch die letzten Fragen und Antworten dieses Gesprächs gehen an die KI.', 'Gerechnet wird mit Alles V und Preisen in', 'Einen anderen Piloten wählst du in einer neuen Frage.']) expect(page).toContain(text);
      expect(page).not.toContain('Es bleibt bei');
    });

    test('it needs the consent like any other question', async () => {
      const { browser, accountId, id } = await answered();
      await withdrawConsent(world.sql, accountId);
      expect(await html(browser, `/berater/${id}`)).toContain('was du davor in diesem Gespräch geschrieben und bekommen hast');
      expect((await post(browser, `/berater/${id}?/ask`, { text: 'x' })).status).toBe(403);
    });

    test('it opens although its first question is gone after 90 days', async () => {
      const { browser, id, second } = await talk();
      await world.sql`delete from ai_question where id = ${id}`;
      expect(await html(browser, `/berater/${second}`)).toContain('Mit mehr Tank.');
      const third = await world.ask({ ...(await world.player()) }, [say()], { text: 'Weiter', talk: second });
      expect(await html(browser, `/berater/${third.id}`)).toContain('Mit mehr Tank.');
    });

    test('deleting takes all of it', async () => {
      const { browser, id, second } = await talk();
      expect((await post(browser, `/berater/${id}?/forget`)).status).toBe(303);
      expect(await world.sql`select from ai_question where text is not null or result is not null`).toHaveLength(0);
      for (const address of [id, second]) expect((await browser.fetch(`/berater/${address}`)).status).toBe(404);
      expect((await post(browser, `/berater/${second}?/ask`, { text: 'x' })).status).toBe(404);
    });
  });

  test('a question deleted while it runs keeps no answer', async () => {
    const { browser, accountId, characterId } = await world.player();
    const reserved = (await reserve(world.sql, { accountId, characterId, text: 'Frage', pilotId: null, fitId: null })) as { id: string };
    expect((await post(browser, `/berater/${reserved.id}?/forget`)).status).toBe(303);
    await finish(world.sql, reserved.id, { state: 'done', counts: true, result: { answer: 'secret' } });
    expect(await world.sql`select state, result from ai_question`).toEqual([{ state: 'done', result: null }]);
  });

  test('another account finds none of it', async () => {
    const { id } = await answered();
    const other = await world.player(ALPHA);
    for (const path of [`/berater/${id}`, `/berater/${id}/stand`, `/berater?nochmal=${id}`, '/berater/x', '/berater/x/stand']) expect((await other.browser.fetch(path)).status, path).toBe(404);
    for (const [action, fields] of [['save', { ref: 'F1' }], ['saveAll', { tag: 'x' }], ['forget', {}], ['ask', { text: 'x' }]] as const) {
      expect((await post(other.browser, `/berater/${id}?/${action}`, fields)).status, action).toBe(404);
    }
    // Nor through a talk of its own.
    const { id: mine } = await world.ask(other, [say()]);
    expect((await post(other.browser, `/berater/${mine}?/save`, { question: id, ref: 'F1' })).status).toBe(404);
    expect((await html(other.browser, `/berater/${mine}`))).not.toContain('Zwei Schiffe');
    await world.sql`delete from ai_question where id = ${mine}`;
    expect(await fits(other.accountId)).toEqual([]);
    expect(await world.sql`select from ai_question where text is not null`).toHaveLength(1);
  });

  test('a price for several ships says for how many there is enough, and is never the sum of what is there', async () => {
    const { browser, id } = await answered();
    const sde = initEngineFromFiles().sde;
    const offer = (type: number, remain: number, price = 100) => world.sql`
      insert into market_orders (station_id, type_id, orders, expires_at) values (${HUBS[0]!.id}, ${type}, ${world.sql.json([{ price, remain, min: 1 }])}, now() + interval '1 hour')
      on conflict (station_id, type_id) do update set orders = excluded.orders, expires_at = excluded.expires_at`;
    const types = [CARACAL, THORAX].flatMap((text) => {
      const { fit } = importFit(text, allSkills(sde, 5));
      return partsOf(fit, calculateFit(fit), sde).map(({ type }) => type);
    });
    for (const type of new Set(types)) await offer(type, 100_000);
    const caracal = sde.typeByName('Caracal')!.id;
    await offer(caracal, 2, 60_000_000);
    const page = await html(browser, `/berater/${id}`);
    expect(page).toContain('reicht in Jita für 2 von 10, es fehlt: Caracal');
    expect(page).toMatch(/Preis für 10 etwa 600\sMio\. ISK/);
    expect(await html(browser, `/berater/${id}?anzahl=2`)).not.toContain('reicht in Jita');
    // One without any: a card says why its price is not all of it.
    await offer(caracal, 0);
    const none = await html(browser, `/berater/${id}`);
    expect(none).toContain('1 Teil fehlt');
    expect(none).toMatch(/Preis für 10 mindestens [\d.]+ ISK/);
    expect(none).toContain('für 0 von 10, es fehlt: Caracal');
  });

  test('while EVE has not answered no price looks final', async () => {
    const { browser, id } = await answered();
    await world.sql`delete from market_orders`;
    world.eve.delayMs = 5000;
    const page = await html(browser, `/berater/${id}`).finally(() => (world.eve.delayMs = 0));
    expect(page).toContain('Preise laden noch');
    expect(page).toContain('Preis noch offen');
    expect(page).not.toMatch(/mindestens [\d,.]+/);
  });

  test('the price is for as many ships as asked', async () => {
    const { browser, id } = await answered();
    expect(await html(browser, `/berater/${id}?anzahl=25`)).toContain('Preis für 25');
    for (const count of ['0', '1000', 'x']) expect(await html(browser, `/berater/${id}?anzahl=${count}`)).toContain('Preis für 10');
    expect(HUBS[0]!.system).toBe('Jita');
  });
});

describe('the trial with the real AI, here against the fake one', () => {
  const run = (...args: string[]) => promisify(execFile)(process.execPath, ['tools/ai-trial.ts', ...args], { env: process.env, timeout: 100_000 });

  test('it asks nobody without the word that it costs money', async () => {
    expect((await run()).stdout).toContain('--bezahlen');
    expect(world.ai.requests).toEqual([]);
  });

  test('it prints cost, time and answers, and leaves nothing behind but the money', { timeout: 60_000 }, async () => {
    await world.sql`delete from account`;
    world.ai.answers.set('POST /v1/messages', { ...say({ text: 'Mein Rat.' }), usage: { output_tokens: 1000 } });
    const { stdout } = await run('--bezahlen');
    expect(stdout.match(/Mein Rat\./g)?.length).toBeGreaterThanOrEqual(8);
    expect(stdout).toMatch(/done, 0\.\d{3} USD, \d+ s/);
    expect(stdout).toMatch(/Zusammen 0\.[1-9]\d{2} USD/);
    for (const table of ['account', 'ai_question', 'ai_used']) expect(await world.sql`select from ${world.sql(table)}`, table).toHaveLength(0);
    expect(Number((await world.sql`select spent from ai_month`)[0]!.spent)).toBeGreaterThan(0);
  });

  test('it stops before 5 USD', { timeout: 60_000 }, async () => {
    world.ai.answers.set('POST /v1/messages', { ...use(find()), usage: { output_tokens: 8000 } });
    const { stdout } = await run('--bezahlen');
    const total = Number(/Zusammen (\d+\.\d+) USD/.exec(stdout)![1]);
    expect(total).toBeGreaterThan(1);
    expect(total).toBeLessThanOrEqual(5);
  });
});

// The last one: a process stops only once.
test('when the server stops, a question ends as aborted', async () => {
  const { accountId, characterId } = await world.player();
  const reserved = (await reserve(world.sql, { accountId, characterId, text: 'Frage', pilotId: null, fitId: null })) as { id: string };
  world.ai.script([{ ...say(), delayMs: 20_000 }]);
  startQuestion(reserved.id);
  await expect.poll(() => world.asked().length, { timeout: 10_000 }).toBe(1);
  process.emit('sveltekit:shutdown' as never);
  await expect.poll(async () => (await world.sql`select state from ai_question`)[0]!.state, { timeout: 5000 }).toBe('aborted');
});

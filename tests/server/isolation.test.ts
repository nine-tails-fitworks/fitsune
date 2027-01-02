// Account B and a guest try everything on what belongs to account A, and the same on what does not exist: nobody may
// tell the two apart. A new route or form action needs an entry here, and one for guests a place in OPEN.
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { CONSENT_VERSION } from '../../src/lib/advisor/consent.ts';
import { getSso } from '../../src/lib/server/auth/sso.ts';
import type { Sql } from '../../src/lib/server/db.ts';
import { createLink, listLinks } from '../../src/lib/server/fits/links.ts';
import { readFit } from '../../src/lib/server/fits/reader.ts';
import { createFit, saveVersion, updateDetails } from '../../src/lib/server/fits/store.ts';
import { addItems } from '../../src/lib/server/lists.ts';
import { SCOPES } from '../../src/lib/server/scopes.ts';
import { storeToken } from '../../src/lib/server/tokens.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { RIFTER } from '../helpers.ts';
import { contents, testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { answerEve, startApp, type App, type Client } from './harness.ts';
import { ROOM_ROUTES } from './room-routes.ts';

const MARA = 90000001;
const ALPHA = 90000002;
/** Only A may trade there. */
const STRUCTURE = 1_035_000_000_007;
/** Nothing of A may show up in an answer to somebody else. */
const MARKERS = ['Mara Testpilot', 'SecretFitName', 'SecretNote', 'SecretTag', 'Secretscape', 'SecretGameFit', 'SecretStructure', 'SecretList', 'SecretClone', 'SecretPlace', 'SecretShip', 'SecretQuestion', 'SecretShare', 'S4AI', 'owner-mara'];

type Ids = { account: string; fit: string; session: string; ownFit: string; list: string; state: string; character: string; structure: string; name: string; question: string; link: string; share: string; refusal: string; notice: string; ship: string };
type Attempt = {
  /** Without it the route itself. */
  path?: (ids: Ids) => string;
  fields?: (ids: Ids) => Record<string, string>;
  /** Sent instead of a form. */
  json?: (ids: Ids) => unknown;
  status: number;
  /** The answer has this text. */
  says?: string;
  /** Tables in which the one who tries may change rows of their own. Rows of A never change. */
  own?: string[];
};
type Entry = { route: string; guest: Attempt | Attempt[]; other: Attempt | Attempt[] };

/** The same for a place that does not exist. */
const NO_ACCESS = JSON.stringify({ id: `structure:${STRUCTURE}`, name: '', at: null, pending: false, why: 'access', items: [{ type: 587, state: 'unknown', found: 0, total: 0 }] });

/** What answers without a session. Every other route sends a guest to the start page. */
const OPEN = [
  'GET /', 'GET /datenschutz', 'GET /ueber', 'GET /health', 'GET /werkbank', 'GET /flotte', 'GET /bibliothek', 'GET /daten/[version]/[file]', 'GET /teilen/[token]', 'POST /preise',
  'POST /sprache', 'POST /design', 'POST /auth/login', 'GET /auth/callback', 'GET /auth/abgelehnt', 'POST /auth/abgelehnt?/delete',
  // Not there for anybody but the operator, whether logged in or not.
  'GET /konto/zugang', ...['open', 'close', 'search', 'add', 'remove'].map((action) => `POST /konto/zugang?/${action}`),
];

const toStart = { status: 303 };
const open = { status: 200 };
const at = (status: number, rest: Omit<Attempt, 'status'> = {}): Attempt => ({ status, ...rest });
const fit = (action: string) => (ids: Ids) => `/fits/${ids.fit}?/${action}`;
const ownFit = (action: string) => (ids: Ids) => `/fits/${ids.ownFit}?/${action}`;
/** An action of the crew page on A's character: guests are sent away, B gets 404. */
const onCharacter = (action: string, fields: Record<string, string> = {}): Entry => {
  const attempt = { fields: (ids: Ids) => ({ character: ids.character, ...fields }) };
  return { route: `POST /crew?/${action}`, guest: at(303, attempt), other: at(404, attempt) };
};
/** An action on A's fit: guests are sent away, B gets 404. */
const onFit = (action: string, fields: Record<string, string>): Entry => {
  const attempt = { path: fit(action), fields: () => fields };
  return { route: `POST /fits/[id]?/${action}`, guest: at(303, attempt), other: at(404, attempt) };
};

/** An action on a structure in A's list: guests are sent away, B gets 404. */
const onPlace = (action: string, ...tries: ((ids: Ids) => Record<string, string>)[]): Entry => {
  // Asking EVE renews the own token, which confirms the owner of the own character.
  const attempts = (status: number) => tries.map((fields) => at(status, { own: ['character', 'character_token'], fields: (ids) => ({ place: `structure:${ids.structure}`, ...fields(ids) }) }));
  return { route: `POST /einkauf/plaetze?/${action}`, guest: attempts(303), other: attempts(404) };
};

/** An action on A's list: guests are sent away, B gets 404. */
const onList = (action: string, ...tries: ((ids: Ids) => Record<string, string>)[]): Entry => ({
  route: `POST /einkauf?/${action}`,
  guest: tries.map((fields) => at(303, { fields })),
  other: tries.map((fields) => at(404, { fields })),
});

/** An action on a question of A: guests are sent away, B gets 404. */
const onQuestion = (action: string, fields: Record<string, string> = {}): Entry => {
  const attempt = { path: (ids: Ids) => `/berater/${ids.question}?/${action}`, fields: () => fields };
  return { route: `POST /berater/[id]?/${action}`, guest: at(303, attempt), other: at(404, attempt) };
};

/** An action on a share that A gives: guests are sent away, B gets 404, also in the name of the operator. */
const onShare = (action: string, ...tries: Record<string, string>[]): Entry => {
  const attempts = (status: number) => tries.flatMap((more) => ['own', 'operator'].map((by) => at(status, { fields: (ids) => ({ by, share: ids.share, ...more }) })));
  return { route: `POST /konto/ki?/${action}`, guest: attempts(303), other: attempts(404) };
};

const ROUTES: Entry[] = [
  { route: 'GET /', guest: open, other: open },
  { route: 'GET /datenschutz', guest: open, other: open },
  { route: 'GET /ueber', guest: open, other: open },
  { route: 'GET /health', guest: open, other: open },
  { route: 'POST /sprache', guest: at(303, { fields: () => ({ sprache: 'de' }) }), other: at(303, { fields: () => ({ sprache: 'de' }) }) },
  { route: 'POST /design', guest: at(303, { fields: () => ({ design: 'central' }) }), other: at(303, { fields: () => ({ design: 'central' }) }) },
  { route: 'GET /werkbank', guest: [open, at(303, { path: (ids) => `/werkbank?frage=${ids.question}&vorschlag=F1` }), at(303, { path: (ids) => `/werkbank?schiff=${ids.ship}` }), at(303, { path: (ids) => `/werkbank?spiel=7&charakter=${ids.character}` })], other: [open, at(404, { path: (ids) => `/werkbank?frage=${ids.question}&vorschlag=F1` }), at(404, { path: (ids) => `/werkbank?schiff=${ids.ship}` }), at(404, { path: (ids) => `/werkbank?spiel=7&charakter=${ids.character}` })] },
  // Another pilot than an own one is dropped from the address.
  { route: 'GET /bibliothek', guest: [open, at(307, { path: () => `/bibliothek?pilot=${MARA}` })], other: [open, at(307, { path: () => `/bibliothek?pilot=${MARA}` })] },
  // The library is the same for all, and which days of it are loaded, too.
  { route: 'POST /bibliothek?/load', guest: toStart, other: at(303, { fields: () => ({ days: '1' }), own: ['library_archive'] }) },
  { route: 'POST /bibliothek?/stop', guest: toStart, other: at(303, { own: ['library_archive'] }) },
  { route: 'POST /bibliothek?/keep', guest: toStart, other: at(303, { fields: () => ({ on: 'ja' }), own: ['library_archive'] }) },
  { route: 'GET /bibliothek/stand', guest: toStart, other: open },
  // Whoever has a link may read what it shows, see fit-links.test.ts.
  { route: 'GET /teilen/[token]', guest: at(404, { path: () => `/teilen/${'x'.repeat(43)}` }), other: at(404, { path: () => `/teilen/${'x'.repeat(43)}` }) },
  // The page repeats the tag that was asked for, so it is one that is no marker. A's fit has it.
  { route: 'GET /flotte', guest: at(200, { path: () => '/flotte?tag=shared-word' }), other: at(200, { path: () => '/flotte?tag=shared-word' }) },
  {
    route: 'GET /daten/[version]/[file]',
    guest: at(200, { path: () => '/daten/14.0.0/sde.dat' }),
    other: at(200, { path: () => '/daten/14.0.0/sde.dat' }),
  },
  {
    route: 'GET /pilot/[id]',
    guest: at(303, { path: (ids) => `/pilot/${ids.character}` }),
    other: at(404, { path: (ids) => `/pilot/${ids.character}` }),
  },
  // B asks for what A has, and gets the own things.
  { route: 'GET /bestand', guest: at(303, { path: () => '/bestand?types=587' }), other: at(200, { path: () => '/bestand?types=587', own: ['character', 'character_data', 'character_token'] }) },
  { route: 'GET /hangar/[id]', guest: at(303, { path: (ids) => `/hangar/${ids.ship}` }), other: at(404, { path: (ids) => `/hangar/${ids.ship}` }) },
  // B gets the own ships. A character of A in the address is ignored, as one that nobody has.
  { route: 'GET /hangar', guest: [toStart, at(303, { path: (ids) => `/hangar?charakter=${ids.character}` })], other: [open, at(200, { path: (ids) => `/hangar?charakter=${ids.character}` }), at(200, { path: (ids) => `/hangar?station=structure:${ids.structure}&system=30000144&region=10000002` })] },
  // B gets the own list, in which nothing of A is.
  { route: 'GET /ziel', guest: toStart, other: open },
  {
    route: 'GET /ziel/[id]',
    guest: at(303, { path: (ids) => `/ziel/${ids.fit}` }),
    other: at(404, { path: (ids) => `/ziel/${ids.fit}` }),
  },
  {
    route: 'POST /auth/login',
    guest: at(303, { own: ['login_attempt'] }),
    other: at(303, { own: ['login_attempt'] }),
  },
  {
    // With the state of a linking that A has started, but without A's browser.
    route: 'GET /auth/callback',
    guest: at(400, { path: (ids) => `/auth/callback?code=x&state=${ids.state}` }),
    other: at(400, { path: (ids) => `/auth/callback?code=x&state=${ids.state}` }),
  },
  { route: 'POST /auth/logout', guest: toStart, other: at(303, { own: ['session'] }) },
  { route: 'GET /crew', guest: toStart, other: open },
  { route: 'POST /crew?/link', guest: toStart, other: at(303, { own: ['login_attempt'] }) },
  onCharacter('loginRight', { allowed: 'true' }),
  onCharacter('main', { shownMain: String(ALPHA) }),
  onCharacter('renew'),
  onCharacter('switch', { group: 'skills', on: 'false' }),
  onCharacter('endGrant'),
  // Each only for the own characters.
  { route: 'POST /crew?/refresh', guest: toStart, other: at(200, { own: ['character', 'character_data', 'character_token'] }) },
  { route: 'POST /crew?/affiliation', guest: toStart, other: at(200, { own: ['character', 'character_data', 'character_token', 'eve_group'] }) },
  { route: 'POST /sync', guest: toStart, other: at(200, { own: ['character', 'character_data', 'character_token'] }) },
  {
    route: 'GET /pilot/[id]/fits',
    guest: at(303, { path: (ids) => `/pilot/${ids.character}/fits` }),
    other: at(404, { path: (ids) => `/pilot/${ids.character}/fits` }),
  },
  {
    route: 'GET /pilot/[id]/fits/[fit]',
    guest: at(303, { path: (ids) => `/pilot/${ids.character}/fits/7` }),
    other: at(404, { path: (ids) => `/pilot/${ids.character}/fits/7` }),
  },
  onCharacter('unlink'),
  {
    route: 'GET /fits',
    guest: [toStart, at(303, { path: (ids) => `/fits?character=${ids.character}` })],
    // Which groups B is in rests on where the own characters belong, and EVE is asked about those.
    other: [at(200, { own: ['character', 'character_data', 'character_token'] }), at(404, { path: (ids) => `/fits?character=${ids.character}`, own: ['character', 'character_data', 'character_token'] })],
  },
  {
    route: 'POST /fits?/create',
    guest: at(303, { fields: () => ({ text: RIFTER }) }),
    other: at(303, { fields: () => ({ text: '[Punisher, mine]' }), own: ['fit', 'fit_version'] }),
  },
  // Without a file it is malformed. What a file does goes to whoever sends it, see game-fits.test.ts.
  { route: 'POST /fits?/importFile', guest: at(303, { fields: () => ({ tag: 'x' }) }), other: at(400, { fields: () => ({ tag: 'x' }) }) },
  {
    route: 'POST /fits?/importGame',
    guest: at(303, { fields: (ids) => ({ character: ids.character, fitting: '7' }) }),
    other: at(404, { fields: (ids) => ({ character: ids.character, fitting: '7' }) }),
  },
  {
    route: 'GET /fits/[id]',
    guest: at(303, { path: (ids) => `/fits/${ids.fit}` }),
    other: [
      at(404, { path: (ids) => `/fits/${ids.fit}` }),
      at(404, { path: (ids) => `/fits/${ids.fit}?version=1` }),
      at(404, { path: (ids) => `/fits/${ids.ownFit}?pilot=${ids.character}` }),
    ],
  },
  { route: 'GET /fits/[id]/werte', guest: at(303, { path: (ids) => `/fits/${ids.fit}/werte` }), other: at(404, { path: (ids) => `/fits/${ids.fit}/werte`, own: ['character', 'character_data', 'character_token'] }) },
  onFit('save', { text: '[Punisher, taken]', base: '1' }),
  onFit('details', { name: 'taken', note: '', tags: '' }),
  onFit('restore', { version: '1' }),
  onFit('delete', {}),
  onFit('share', {}),
  {
    route: 'POST /fits/[id]?/unshare',
    guest: at(303, { path: fit('unshare'), fields: (ids) => ({ link: ids.link }) }),
    other: [at(404, { path: fit('unshare'), fields: (ids) => ({ link: ids.link }) }), at(404, { path: ownFit('unshare'), fields: (ids) => ({ link: ids.link }) })],
  },
  {
    route: 'POST /fits/[id]?/preview',
    guest: at(303, { path: fit('preview'), fields: () => ({ character: String(ALPHA) }) }),
    other: [
      at(404, { path: fit('preview'), fields: () => ({ character: String(ALPHA) }) }),
      at(404, { path: ownFit('preview'), fields: (ids) => ({ character: ids.character }) }),
    ],
  },
  {
    route: 'POST /fits/[id]?/write',
    guest: at(303, { path: fit('write'), fields: () => ({ character: String(ALPHA), confirmed: 'yes' }) }),
    other: [
      at(404, { path: fit('write'), fields: () => ({ character: String(ALPHA), confirmed: 'yes' }) }),
      at(404, { path: ownFit('write'), fields: (ids) => ({ character: ids.character, confirmed: 'yes' }) }),
    ],
  },
  ...(['create', 'add', 'detach'] as const).map((action): Entry => {
    const attempt = { path: (ids: Ids) => `/fits/${ids.fit}/refits?/${action}`, fields: (ids: Ids) => ({ name: 'taken', fit: ids.ownFit }) };
    // The own fit with one of A, too.
    return { route: `POST /fits/[id]/refits?/${action}`, guest: at(303, attempt), other: [at(404, attempt), ...(action === 'create' ? [] : [at(404, { path: (ids) => `/fits/${ids.ownFit}/refits?/${action}`, fields: (ids) => ({ fit: ids.fit }) })])] };
  }),
  { route: 'GET /fits/[id]/refits', guest: at(303, { path: (ids) => `/fits/${ids.fit}/refits` }), other: at(404, { path: (ids) => `/fits/${ids.fit}/refits` }) },
  {
    route: 'GET /umbau',
    guest: [toStart, at(303, { path: (ids) => `/umbau?schiff=${ids.ship}&ziel=${ids.fit}` })],
    // Looking for the groups asks EVE.
    other: [(ids: Ids) => `/umbau?schiff=${ids.ship}`, (ids: Ids) => `/umbau?fit=${ids.fit}`, (ids: Ids) => `/umbau?fit=${ids.ownFit}&ziel=${ids.fit}`, (ids: Ids) => `/umbau?schiff=${ids.ship}&ziel=${ids.ownFit}`].map((path) => at(404, { path, own: ['character', 'character_data', 'character_token'] })),
  },
  {
    route: 'POST /umbau?/list',
    guest: at(303, { path: (ids) => `/umbau?/list&fit=${ids.fit}&ziel=${ids.fit}` }),
    other: [
      at(404, { path: (ids) => `/umbau?/list&fit=${ids.fit}&ziel=${ids.fit}`, own: ['character', 'character_data', 'character_token'] }),
      at(404, { path: (ids) => `/umbau?/list&fit=${ids.ownFit}&ziel=${ids.fit}`, own: ['character', 'character_data', 'character_token'] }),
      at(404, { path: (ids) => `/umbau?/list&schiff=${ids.ship}&ziel=${ids.fit}`, own: ['character', 'character_data', 'character_token'] }),
    ],
  },
  {
    route: 'GET /vergleich',
    guest: [toStart, at(303, { path: (ids) => `/vergleich?a=${ids.fit}&b=${ids.fit}` })],
    // B gets the own list, in which nothing of A is.
    other: [
      open,
      at(200, { path: (ids) => `/vergleich?a=${ids.ownFit}&b=${ids.ownFit}` }),
      at(404, { path: (ids) => `/vergleich?a=${ids.fit}` }),
      at(404, { path: (ids) => `/vergleich?b=${ids.fit}` }),
      at(404, { path: (ids) => `/vergleich?a=${ids.fit}&b=${ids.ownFit}` }),
      at(404, { path: (ids) => `/vergleich?a=${ids.ownFit}&b=${ids.fit}` }),
      at(404, { path: (ids) => `/vergleich?a=${ids.ownFit}&b=${ids.ownFit}&pilot=${ids.character}` }),
      at(404, { path: (ids) => `/vergleich?pilot=${ids.character}` }),
    ],
  },
  // The same for everybody. What is stored of it names nobody.
  {
    route: 'POST /preise',
    guest: [
      at(200, { json: () => ({ places: ['station:60003760'], items: [{ type: 587, quantity: 1 }] }), own: ['market_orders'] }),
      at(200, { json: (ids) => ({ places: [`structure:${ids.structure}`], items: [{ type: 587, quantity: 1 }] }), says: NO_ACCESS }),
    ],
    other: [
      at(200, { json: () => ({ places: ['station:60003760'], items: [{ type: 587, quantity: 1 }] }), own: ['market_orders'] }),
      at(200, { json: (ids) => ({ places: [`structure:${ids.structure}`], items: [{ type: 587, quantity: 1 }] }), says: NO_ACCESS }),
    ],
  },
  {
    route: 'GET /einkauf',
    guest: [toStart, at(303, { path: (ids) => `/einkauf?liste=${ids.list}` })],
    other: [open, at(404, { path: (ids) => `/einkauf?liste=${ids.list}` }), at(404, { path: (ids) => `/einkauf?liste=${ids.list}&preise` })],
  },
  {
    route: 'GET /einkauf/[id]/plan',
    guest: at(303, { path: (ids) => `/einkauf/${ids.list}/plan` }),
    other: at(404, { path: (ids) => `/einkauf/${ids.list}/plan` }),
  },
  // Onto the list of A, and with a fit of A.
  onList('add', (ids) => ({ target: ids.list, text: 'Rifter' }), (ids) => ({ fit: ids.fit })),
  onList('tick', (ids) => ({ list: ids.list, item: '587:true' })),
  onList('quantity', (ids) => ({ list: ids.list, type: '587', quantity: '2' })),
  onList('remove', (ids) => ({ list: ids.list, type: '587' })),
  onList('rename', (ids) => ({ list: ids.list, name: 'x' })),
  // Also when it only asks.
  onList('delete', (ids) => ({ list: ids.list }), (ids) => ({ list: ids.list, sure: 'yes' })),
  // B gets the own list, in which nothing of A is.
  { route: 'GET /einkauf/plaetze', guest: toStart, other: open },
  // With the own character, which has no access, and with the one of A.
  onPlace('add', () => ({ character: String(ALPHA) }), (ids) => ({ character: ids.character })),
  onPlace('move', () => ({ to: 'up' })),
  onPlace('cost', () => ({ iskPerM3: '5' })),
  onPlace('remove', () => ({})),
  onPlace('check', () => ({})),
  {
    route: 'POST /einkauf/plaetze?/search',
    guest: at(303, { fields: (ids) => ({ character: ids.character, text: 'Secret' }) }),
    other: [
      at(404, { fields: (ids) => ({ character: ids.character, text: 'Secret' }) }),
      at(200, { fields: () => ({ character: String(ALPHA), text: 'SecretStr' }), own: ['character', 'character_token'] }),
    ],
  },
  // B gets the own questions, and there are none.
  {
    route: 'GET /berater',
    guest: [toStart, at(303, { path: (ids) => `/berater?fit=${ids.fit}` })],
    other: [open, at(404, { path: (ids) => `/berater?fit=${ids.fit}` }), at(404, { path: (ids) => `/berater?nochmal=${ids.question}` })],
  },
  { route: 'POST /berater?/consent', guest: toStart, other: at(200, { fields: () => ({ version: String(CONSENT_VERSION), provider: 'anthropic', adult: 'yes' }), own: ['ai_consent'] }) },
  // With the pilot, the fit and the trade place of A.
  {
    route: 'POST /berater?/ask',
    guest: at(303, { fields: () => ({ text: 'x', pilot: 'all5' }) }),
    other: [
      at(404, { fields: (ids) => ({ text: 'x', pilot: ids.character }) }),
      at(404, { fields: (ids) => ({ text: 'x', pilot: 'all5', fit: ids.fit }) }),
      at(404, { fields: (ids) => ({ text: 'x', pilot: 'all5', place: `structure:${ids.structure}` }) }),
    ],
  },
  // The same from the workbench, with the talk of A, too.
  {
    route: 'POST /berater?/bench',
    guest: at(303, { fields: () => ({ text: 'x', pilot: 'all5', esf: RIFTER }) }),
    other: [
      at(404, { fields: (ids) => ({ text: 'x', pilot: ids.character, esf: RIFTER }) }),
      at(404, { fields: (ids) => ({ text: 'x', pilot: 'all5', esf: RIFTER, fit: ids.fit }) }),
      at(404, { fields: (ids) => ({ text: 'x', pilot: 'all5', esf: RIFTER, talk: ids.question }) }),
    ],
  },
  // It says nothing of a talk that is not there, and that is the same for one of A.
  { route: 'POST /berater?/talk', guest: at(303, { fields: (ids) => ({ talk: ids.question }) }), other: at(200, { fields: (ids) => ({ talk: ids.question }) }) },
  { route: 'GET /berater/[id]', guest: at(303, { path: (ids) => `/berater/${ids.question}` }), other: at(404, { path: (ids) => `/berater/${ids.question}` }) },
  // The talk is of A: B cannot go on with it.
  onQuestion('ask', { text: 'x' }),
  // Agreeing works anywhere, the page around it is still unknown.
  { route: 'POST /berater/[id]?/consent', guest: at(303, { path: (ids) => `/berater/${ids.question}?/consent` }), other: at(404, { path: (ids) => `/berater/${ids.question}?/consent`, fields: () => ({ version: String(CONSENT_VERSION), provider: 'anthropic', adult: 'yes' }), own: ['ai_consent'] }) },
  onQuestion('save', { ref: 'F1' }),
  onQuestion('saveAll', { tag: 'x' }),
  onQuestion('forget'),
  { route: 'GET /berater/[id]/stand', guest: at(303, { path: (ids) => `/berater/${ids.question}/stand` }), other: at(404, { path: (ids) => `/berater/${ids.question}/stand` }) },
  { route: 'GET /konto', guest: toStart, other: open },
  {
    route: 'POST /konto?/end',
    guest: at(303, { fields: (ids) => ({ session: ids.session }) }),
    other: at(404, { fields: (ids) => ({ session: ids.session }) }),
  },
  {
    route: 'POST /konto?/endLink',
    guest: at(303, { fields: (ids) => ({ link: ids.link }) }),
    other: at(404, { fields: (ids) => ({ link: ids.link }) }),
  },
  { route: 'POST /konto?/endAll', guest: toStart, other: at(200, { own: ['session'] }) },
  // B types the name of A's character.
  {
    route: 'POST /konto?/delete',
    guest: at(303, { fields: (ids) => ({ name: ids.name }) }),
    other: at(400, { fields: (ids) => ({ name: ids.name }) }),
  },
  { route: 'POST /konto?/consent', guest: toStart, other: at(200, { fields: () => ({ version: String(CONSENT_VERSION), provider: 'anthropic', adult: 'yes' }), own: ['ai_consent'] }) },
  { route: 'POST /konto?/withdraw', guest: toStart, other: at(200) },
  // Nobody answers at the address of the AI here.
  { route: 'POST /konto/ki?/saveKey', guest: toStart, other: at(400, { fields: () => ({ provider: 'anthropic', key: 'sk-ant-api03-0123456789abcdefghij' }) }) },
  { route: 'POST /konto/ki?/dropKey', guest: toStart, other: at(200) },
  { route: 'GET /konto/ki', guest: toStart, other: open },
  ...['/berater', '/konto/ki'].map((page): Entry => {
    const attempt = { fields: (ids: Ids) => ({ notice: ids.notice }) };
    return { route: `POST ${page}?/read`, guest: at(303, attempt), other: at(404, attempt) };
  }),
  onShare('refuse', {}),
  { route: 'POST /konto/ki?/allow', guest: at(303, { fields: (ids) => ({ refusal: ids.refusal }) }), other: at(404, { fields: (ids) => ({ refusal: ids.refusal }) }) },
  { route: 'POST /konto/ki?/limit', guest: at(303, { fields: () => ({ usd: '5' }) }), other: at(409, { fields: () => ({ usd: '5' }) }) },
  // Whether Fitsune knows a character is not said, and nobody but the owner speaks for the operator.
  {
    route: 'POST /konto/ki?/search',
    guest: at(303, { fields: () => ({ by: 'own', name: 'Dora Testpilot' }) }),
    other: [at(200, { fields: () => ({ by: 'own', name: 'Dora Testpilot' }) }), at(404, { fields: () => ({ by: 'operator', name: 'Dora Testpilot' }) })],
  },
  {
    route: 'POST /konto/ki?/grant',
    guest: at(303, { fields: () => ({ by: 'own', kind: 'character', id: '90000004', name: 'Dora Testpilot', perMonth: '5' }) }),
    other: [409, 404].map((status) => at(status, { fields: () => ({ by: status === 404 ? 'operator' : 'own', kind: 'character', id: '90000004', name: 'Dora Testpilot', perMonth: '5' }) })),
  },
  onShare('change', { perMonth: '5' }),
  // Also when it only asks.
  onShare('revoke', {}, { sure: '1' }, { sure: 'no' }),
  { route: 'GET /konto/export', guest: toStart, other: open },
  { route: 'GET /auth/abgelehnt', guest: open, other: open },
  { route: 'POST /auth/abgelehnt?/delete', guest: at(409, { fields: () => ({ name: 'Mara Testpilot' }) }), other: at(409, { fields: () => ({ name: 'Mara Testpilot' }) }) },
  { route: 'GET /konto/zugang', guest: at(404), other: at(404) },
  ...['open', 'close', 'search', 'add', 'remove'].map((action): Entry => ({ route: `POST /konto/zugang?/${action}`, guest: at(404), other: at(404) })),
];

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'fallback'];
// Files without requests of their own: layouts and error pages are part of every page.
const NO_ROUTE = ['+layout.svelte', '+layout.server.ts', '+error.svelte'];

/** Every method and form action of every route, read from src/routes. */
async function routesInSource(): Promise<string[]> {
  const root = resolve('src/routes');
  // Kept apart: a +server.ts beside a page must not hide behind the entry of the page.
  const [pages, servers] = [new Set<string>(), new Set<string>()];
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const parts = file.split(/[\\/]/);
    const name = parts.pop()!;
    if (!name.startsWith('+') || NO_ROUTE.includes(name)) continue;
    // Groups are not part of the address.
    const route = `/${parts.filter((part) => !part.startsWith('(')).join('/')}`;
    if (name === '+page.svelte') {
      pages.add(`GET ${route}`);
      continue;
    }
    // A kind of file that this test does not understand must not slip through.
    if (name !== '+page.server.ts' && name !== '+server.ts') throw new Error(`Teach the isolation test about ${file}`);
    const module = (await import(pathToFileURL(join(root, file)).href)) as Record<string, object>;
    if (name === '+server.ts') {
      for (const method of METHODS) if (method in module) servers.add(`${method} ${route}`);
      continue;
    }
    pages.add(`GET ${route}`);
    for (const action of Object.keys(module.actions ?? {})) {
      pages.add(action === 'default' ? `POST ${route}` : `POST ${route}?/${action}`);
    }
  }
  const both = [...servers].filter((route) => pages.has(route));
  if (both.length > 0) throw new Error(`Teach the isolation test about a +server.ts beside a page: ${both.join(', ')}`);
  return [...pages, ...servers].toSorted();
}

let eve: FakeEve;
let database: TestDatabase;
let data: GameData;
let sql: Sql;
let app: App;
beforeAll(async () => {
  [eve, database, data] = await Promise.all([startFakeEve(), testDatabase(), gameData()]);
  sql = database.sql;
  const env = {
    DATABASE_URL: database.url,
    EVE_CLIENT_ID: 'test-client',
    EVE_CLIENT_SECRET: 'test-client-secret-0001',
    ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`,
    EVE_SSO_URL: eve.url,
    EVE_ESI_URL: eve.url,
    // Without it there is no library to load.
    ZKILL_CONTACT: 'zkill@fitsune.invalid',
    ZKILL_URL: eve.url,
    DATA_DIR: data.dir,
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  app = await startApp(env);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.stop();
  await database?.drop();
  await eve?.stop();
  await data?.remove();
});
beforeEach(async () => {
  await sql`delete from account`;
  await sql`delete from login_attempt`;
  await sql`delete from security_event`;
});

const post = (browser: Client, path: string, fields: Record<string, string> = {}) =>
  browser.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });

/** A with everything there is, B with a fit of their own. */
async function accounts() {
  const [a, b] = [await app.loginAs(MARA), await app.loginAs(ALPHA)];
  const idOf = async (characterId: number) =>
    (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
  const [account, other] = [await idOf(MARA), await idOf(ALPHA)];
  const callback = await answerEve((await getSso().authorizeUrl('state', SCOPES)).href, MARA);
  const { refreshToken } = await getSso().exchangeCode(new URL(callback).searchParams.get('code')!);
  await storeToken(sql, MARA, { refreshToken: refreshToken! }, SCOPES);
  await sql`insert into ai_consent (account_id, version) values (${account}, ${CONSENT_VERSION})`;
  await sql`insert into ai_key (account_id, ciphertext, key_id, last4) values (${account}, 'x', 'k1', 'S4AI')`;
  // To a character of nobody here: B would otherwise read who gives it.
  const [share] = await sql<{ id: string }[]>`insert into ai_share (giver_id, kind, eve_id, name) values (${account}, 'character', 90000099, 'SecretShare') returning id`;
  const [refusal] = await sql<{ id: string }[]>`insert into ai_refusal (account_id, giver_name) values (${account}, 'SecretGiver') returning id`;
  const [notice] = await sql<{ id: string }[]>`insert into ai_notice (account_id, kind, operator, giver_name, share_kind, name, per_month) values (${account}, 'granted', false, 'SecretGiver', 'character', 'SecretShare', 5) returning id`;
  await sql`insert into ai_month (month) values ('2026-01-01') on conflict do nothing`;
  const secret = { answer: { text: 'SecretQuestion', pro: [], contra: [], unproven: [], proposals: [] }, cards: [{ ref: 'F1', esf: 'x', name: 'SecretFitName', role: '', reason: '', missingSkills: [] }], note: null, topReason: null };
  const [question] = await sql<{ id: string }[]>`insert into ai_question (account_id, month, text, own, state, reserved, ended_at, result)
    values (${account}, '2026-01-01', 'SecretQuestion', false, 'done', 1, now(), ${sql.json(secret)}) returning id`;
  await sql`insert into character_data (character_id, kind, data, expires_at) values
    (${MARA}, 'skills', ${sql.json({ 3300: 5 })}, now() + interval '1 hour'),
    (${MARA}, 'implants', ${sql.json([])}, now() + interval '1 hour'),
    (${MARA}, 'clones', ${sql.json([{ id: 5, name: 'SecretClone', place: `structure:${STRUCTURE}`, implants: [] }])}, now() + interval '1 hour'),
    (${MARA}, 'assets', '{}', now() + interval '1 hour')`;
  await sql`insert into asset (character_id, type_id, place, fitted, copy, assembled, quantity) values (${MARA}, 587, ${`structure:${STRUCTURE}`}, false, false, false, 3)`;
  await sql`insert into own_ship (character_id, item_id, ship_type_id, place, name, content, left_out) values (${MARA}, 1045000000001, 587, ${`structure:${STRUCTURE}`}, 'SecretShip', '[]', 0)`;
  await sql`insert into place_name (character_id, kind, place, name) values (${MARA}, 'assets', ${`structure:${STRUCTURE}`}, 'SecretPlace')`;
  const read = await readFit(RIFTER.replace(/^\[Rifter, [^\]]*\]/, '[Rifter, SecretFitName]'));
  const { fitId } = await createFit(sql, account, read, { origin: 'text' });
  await saveVersion(sql, account, fitId, read);
  await updateDetails(sql, account, fitId, { name: 'SecretFitName', note: 'SecretNote', tags: ['SecretTag', 'shared-word'] });
  await createLink(sql, account, fitId);
  const [link] = await listLinks(sql, account);
  await sql`update session set device = 'Secretscape' where account_id = ${account}`;
  const [session] = await sql`select id from session where account_id = ${account}`;
  eve.structures.set(STRUCTURE, { name: 'SecretStructure', dock: [MARA], trade: [MARA], orders: [] });
  expect((await post(a, '/einkauf/plaetze?/add', { place: `structure:${STRUCTURE}`, character: String(MARA) })).status).toBe(200);
  const linking = await post(a, '/crew?/link');
  const state = new URL(linking.headers.get('location')!).searchParams.get('state')!;
  const own = await createFit(sql, other, await readFit('[Punisher, mine]'), { origin: 'text' });
  const list = (await addItems(sql, account, { name: 'SecretList' }, [{ type: 587, quantity: 1 }]))!;
  const ids: Ids = { account, fit: fitId, session: session!.id, ownFit: own.fitId, list, state, character: String(MARA), structure: String(STRUCTURE), name: 'Mara Testpilot', question: question!.id, link: link!.id, share: share!.id, refusal: refusal!.id, notice: notice!.id, ship: '1045000000001' };
  // A has looked at the fits in the game, so the list is in the memory of the server when B tries.
  eve.characters.find(({ id }) => id === MARA)!.fittings = [
    { fitting_id: 7, name: 'SecretGameFit', description: '', ship_type_id: 587, items: [] },
  ];
  expect(await (await a.fetch(`/fits?character=${MARA}`)).text()).toContain('SecretGameFit');
  return { b, ids };
}

/** Well formed, and never given out. */
const nobody = (ids: Ids): Ids => ({
  ...ids, account: randomUUID(), fit: randomUUID(), session: randomUUID(), list: randomUUID(), state: 'x'.repeat(43),
  character: '95000000', structure: '1035000000999', name: 'Nobody Testpilot', question: randomUUID(), link: randomUUID(), share: randomUUID(), refusal: randomUUID(), notice: randomUUID(), ship: '1045000000999',
});

type Row = Record<string, unknown>;

test('every route is covered by the isolation test', async () => {
  const routes = await routesInSource();
  // Those about rooms are tried by more people, in rooms-isolation.test.ts.
  expect([...new Set([...ROUTES, ...ROOM_ROUTES].map(({ route }) => route))].toSorted()).toEqual(routes);
  expect(routes).toEqual(expect.arrayContaining(OPEN));
});

test.each(ROUTES)('$route gives nothing of account A to account B or a guest', async ({ route, guest, other }) => {
  const { b, ids } = await accounts();
  const [method, address] = route.split(' ') as [string, string];
  const mine = [ids.account, MARA, ids.fit, ids.list];
  const ofA = (row: Row) => [row.id, row.account_id, row.character_id, row.fit_id, row.list_id].some((key) => mine.includes(key as string));
  const tries = [
    ...[guest].flat().map((attempt) => ({ who: 'guest', browser: app.client(), ...attempt })),
    ...[other].flat().map((attempt) => ({ who: 'B', browser: b, ...attempt })),
  ];
  // B last, and each with the cookies it came with: logging out must not make a later try a guest's.
  const cookies = new Map(b.cookies);
  for (const { who, browser, path, fields, json, status, says = '', own = [] } of tries) {
    /** The answer as it is, and as text in which nothing is left of the ids and of the moment. */
    const attempt = async (given: Ids) => {
      if (who === 'B') for (const [name, value] of cookies) browser.cookies.set(name, value);
      const before = await contents(sql);
      const url = path?.(given) ?? address;
      const body = json ? JSON.stringify(json(given)) : new URLSearchParams(fields?.(given));
      const response = await browser.fetch(url, method === 'GET' ? {} : { method: 'POST', body });
      const location = response.headers.get('location');
      const answer = `${location}\n${await response.text()}`;
      const after = await contents(sql);
      for (const table of Object.keys(before)) {
        const keep = own.includes(table) ? ofA : () => true;
        expect(after[table]!.filter(keep), `${who} ${url} ${table}`).toEqual(before[table]!.filter(keep));
      }
      const plain = Object.entries(given).reduce((text, [name, id]) => text.replaceAll(id, name), answer.replace(/nonce="[^"]*"/g, ''));
      return { url, sent: `${url} ${body}`, status: response.status, location, answer, plain };
    };
    const { url, sent, location, answer, plain, ...foreign } = await attempt(ids);
    expect(foreign.status, `${who} ${url}`).toBe(status);
    expect(answer, `${who} ${url}`).toContain(says);
    if (who === 'guest' && !OPEN.includes(route)) expect([foreign.status, location], url).toEqual([303, '/']);
    for (const marker of [...MARKERS, ids.account, ids.session, String(MARA)]) {
      expect(answer, `${who} ${url}`).not.toContain(marker);
    }
    const unknown = await attempt(nobody(ids));
    if (unknown.sent === sent) continue;
    expect(unknown.status, `${who} ${unknown.url}`).toBe(status);
    expect(unknown.plain, `${who} ${unknown.url}`).toBe(plain);
  }
});

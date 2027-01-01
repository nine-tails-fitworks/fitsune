import { readFileSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';
import { bringBack, claimDrafts, draftTime, dropDraft, dropDrafts, loadDraft, mayKeep, OWNER_KEY, saveDraft } from '../src/lib/bench/draft.ts';
import { addTo, putModule, setCharge, setMode, setState } from '../src/lib/bench/edit.ts';
import { readBack } from '../src/lib/bench/readback.ts';
import { loadFleet, saveFleet, type Kept } from '../src/lib/fleet/draft.ts';
import { loadFolded, saveFolded } from '../src/lib/ships/folded.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { importFit, type EsiFitting, type Fit } from '../src/lib/sim/engine.ts';
import { exportDna } from '../src/lib/sim/export.ts';
import { losses } from '../src/lib/sim/losses.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const read = (text: string) => importFit(text, all5).fit;
const id = (name: string) => sde.typeByName(name)!.id;
const FITS = readReferenceFits();
const file = (name: string) => read(readFileSync(`tests/fits/${name}`, 'utf8'));

/** Like the storage of a browser, as far as it is used. */
class Memory {
  [key: string]: unknown;
  getItem(key: string) {
    return Object.hasOwn(this, key) ? (this[key] as string) : null;
  }
  setItem(key: string, value: string) {
    this[key] = value;
  }
  removeItem(key: string) {
    delete this[key];
  }
}
let storage: Memory;
beforeEach(() => {
  storage = new Memory();
  vi.stubGlobal('localStorage', storage);
});

const DRAFT = { esf: '%esf/1\nRifter "x"\n', base: 3, at: 1_766_000_000_000 };

test('a draft comes back as it was', () => {
  expect(loadDraft('a')).toBeNull();
  saveDraft('a', DRAFT);
  saveDraft('neu', { ...DRAFT, base: null, guest: true });
  expect(Object.keys(storage)).toEqual(['fitsune.draft.a', 'fitsune.draft.neu']);
  expect(loadDraft('a')).toEqual(DRAFT);
  expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null, guest: true });
  dropDraft('a');
  expect(loadDraft('a')).toBeNull();
});

test('a draft keeps what the pasted text had and the fit has not', () => {
  saveDraft('neu', { ...DRAFT, base: null, missing: 'Nicht dabei: Gone I.' });
  expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null, missing: 'Nicht dabei: Gone I.' });
  // The parts and no sentence, so that it is said in the language of the page.
  const missing = [{ name: 'Gone I', quantity: 2 }];
  saveDraft('neu', { ...DRAFT, base: null, missing });
  expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null, missing });
  // An older Fitsune throws a draft away whose `missing` is no sentence.
  expect(JSON.parse(storage.getItem('fitsune.draft.neu')!)).not.toHaveProperty('missing');
  saveDraft('neu', { ...DRAFT, base: null, missing: [] });
  expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null });
  for (const wrong of [1, {}, [null], ['Gone I'], [{ name: 'Gone I' }], [{ name: 1, quantity: 1 }]]) {
    storage.setItem('fitsune.draft.neu', JSON.stringify({ ...DRAFT, missing: wrong }));
    expect(loadDraft('neu'), JSON.stringify(wrong)).toBe('damaged');
  }
});

test('a draft keeps that its fit is from the library', () => {
  for (const origin of ['library', 'doctrine'] as const) {
    saveDraft('neu', { ...DRAFT, base: null, origin });
    expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null, origin });
  }
  saveDraft('neu', { ...DRAFT, base: null });
  expect(loadDraft('neu')).not.toHaveProperty('origin');
});

test('a draft keeps the page its fit was opened on, and comes back only into an empty place', () => {
  saveDraft('neu', { ...DRAFT, base: null, back: '/hangar?q=jita' });
  expect(loadDraft('neu')).toEqual({ ...DRAFT, base: null, back: '/hangar?q=jita' });
  const raw = storage.getItem('fitsune.draft.neu')!;
  expect(bringBack('neu', raw, null)).toBe(false);
  dropDraft('neu');
  // The login it belonged to has ended.
  expect(bringBack('neu', raw, 'gone')).toBe(false);
  expect(bringBack('neu', raw, null)).toBe(true);
  expect(storage.getItem('fitsune.draft.neu')).toBe(raw);
});

test('what is folded away goes with its login, and nobody else writes it', () => {
  claimDrafts('one');
  saveFolded(['hangar station 60003760'], 'one');
  expect(loadFolded()).toEqual(['hangar station 60003760']);
  saveFolded(['hangar station 1'], 'two');
  expect(loadFolded()).toEqual(['hangar station 60003760']);
  claimDrafts(null);
  expect(Object.keys(storage)).toEqual([]);
  for (const broken of ['{', '{}', '[1]', 'null']) {
    storage.setItem('fitsune.draft.zugeklappt', broken);
    expect(loadFolded(), broken).toEqual([]);
  }
});

test('a damaged draft is thrown away', () => {
  const broken = ['', '{', 'null', '[]', '"x"', ...[{ esf: 1 }, { base: 0 }, { base: 1.5 }, { base: '1' }, { base: undefined }, { at: 'x' }, { at: null }, { guest: 1 }, { origin: 'game' }, { back: 1 }, { back: 'https://example.org' }, { back: '//example.org' }, { back: '/\\example.org' }].map((wrong) => JSON.stringify({ ...DRAFT, ...wrong }))];
  for (const text of broken) {
    storage.setItem('fitsune.draft.a', text);
    expect(loadDraft('a'), text).toBe('damaged');
    expect(loadDraft('a'), text).toBeNull();
  }
});

test('only what a guest has made stays after the logout', () => {
  storage.setItem('fitsune.hints', 'off');
  saveDraft('neu', { ...DRAFT, base: null, guest: true });
  saveDraft('a', DRAFT);
  saveDraft('b', DRAFT);
  storage.setItem('fitsune.draft.c', '{');
  dropDrafts();
  expect(Object.keys(storage)).toEqual(['fitsune.hints', 'fitsune.draft.neu']);
  saveDraft('neu', { ...DRAFT, base: null });
  dropDrafts();
  expect(Object.keys(storage)).toEqual(['fitsune.hints']);
});

test('drafts belong to one login', () => {
  claimDrafts('one');
  expect([mayKeep('one'), mayKeep('two')]).toEqual([true, false]);
  saveDraft('a', DRAFT);
  claimDrafts('one');
  expect(loadDraft('a')).toEqual(DRAFT);
  // Without a page in between that has seen the logout.
  claimDrafts('two');
  expect(loadDraft('a')).toBeNull();
  expect([mayKeep('one'), mayKeep('two')]).toEqual([false, true]);
  saveDraft('a', DRAFT);
  saveDraft('neu', { ...DRAFT, base: null, guest: true });
  claimDrafts(null);
  expect(Object.keys(storage)).toEqual(['fitsune.draft.neu']);
  expect([mayKeep('two'), mayKeep(null)]).toEqual([false, true]);
  // Also when the page that saw the logout broke off in the middle.
  saveDraft('a', DRAFT);
  claimDrafts(null);
  expect(loadDraft('a')).toBeNull();
  expect(storage.getItem(OWNER_KEY)).toBeNull();
});

test('a fleet is kept like a draft: for one login, and that of a guest stays', () => {
  const ships: Kept[] = [
    { esf: DRAFT.esf, name: 'x', role: 'damage', count: 3 },
    { esf: DRAFT.esf, name: '', role: 'logistics', count: 1, pilot: 90000001, missing: 'Nicht dabei: Gone I.' },
  ];
  expect(loadFleet()).toBeNull();
  expect(saveFleet(ships, null)).toBe(true);
  claimDrafts('one');
  expect(loadFleet()).toEqual(ships);
  // Changed by somebody who is logged in, it is theirs.
  expect(saveFleet(ships, 'one')).toBe(true);
  expect(saveFleet([], 'two')).toBe(false);
  claimDrafts('one');
  expect(loadFleet()).toEqual(ships);
  claimDrafts('two');
  expect(loadFleet()).toBeNull();
  saveFleet(ships, 'two');
  claimDrafts(null);
  expect(Object.keys(storage)).toEqual([]);
  saveFleet(ships, null);
  saveFleet([], null);
  expect(Object.keys(storage)).toEqual([]);
});

test('a damaged fleet, or one that is too large, is thrown away', () => {
  const one = { esf: 'x', name: 'x', role: 'damage', count: 1 };
  const wrong = [{ esf: 1 }, { name: null }, { role: 'boss' }, { role: 'toString' }, { count: 0 }, { count: 1.5 }, { count: 257 }, { pilot: 'x' }, { missing: 1 }];
  for (const ships of ['{', 'null', '{}', { ships: [] }, { ships: [null] }, { ships: Array(21).fill(one) }, ...wrong.map((part) => ({ ships: [{ ...one, ...part }] }))]) {
    storage.setItem('fitsune.draft.flotte', typeof ships === 'string' ? ships : JSON.stringify(ships));
    expect(loadFleet(), JSON.stringify(ships)).toBe('damaged');
    expect(loadFleet()).toBeNull();
  }
});

test('a storage that is full, or forbidden, breaks nothing but the draft', () => {
  storage.setItem = () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  expect(() => saveDraft('a', DRAFT)).toThrow('full');
  expect(() => claimDrafts('one')).not.toThrow();
  expect(mayKeep('one')).toBe(false);
  vi.stubGlobal('localStorage', undefined);
  expect(() => (claimDrafts('one'), claimDrafts(null), dropDrafts(), dropDraft('a'))).not.toThrow();
  expect(loadDraft('a')).toBeNull();
  expect(() => saveDraft('a', DRAFT)).toThrow();
});

test('the time of a draft in plain words', () => {
  const now = new Date(2026, 0, 1, 14, 30);
  expect(draftTime(new Date(2026, 0, 1, 14, 5).getTime(), now)).toBe('heute, 14:05');
  expect(draftTime(new Date(2026, 0, 1, 0, 0).getTime(), now)).toBe('heute, 00:00');
  expect(draftTime(new Date(2025, 11, 31, 23, 59).getTime(), now)).toBe('gestern, 23:59');
  expect(draftTime(new Date(2025, 11, 30, 9, 1).getTime(), now)).toBe('30.12.2025, 09:01');
});

test('every reference fit is stored whole', () => {
  for (const { name, text } of FITS) expect(readBack(read(text), sde).lost, name).toEqual([]);
});

test('states, mode, mutation, drones and implants survive the text', () => {
  const svipul = setState(file('t3-destroyer-svipul.esf'), [0], 'overload');
  const abaddon = setState(file('mutated-abaddon.esf'), [0], 'offline');
  const vexor = read('[Vexor, x]\n\n\n\n\nHammerhead II x7\n\nEMP M x5\n\nHigh-grade Snake Alpha');
  // What the engine makes one stack of is still all there.
  const twice: Fit = { ...vexor, items: [...vexor.items, ...vexor.items.filter(({ slot }) => slot.type === 'drone_bay')] };
  for (const fit of [svipul, abaddon, vexor, twice, read('[Thanatos, x]\n\n\n\n\n\nFirbolg I x20')]) {
    const { text, fit: again, lost } = readBack(fit, sde);
    expect(lost).toEqual([]);
    expect(readBack(again, sde).text).toBe(text);
    expect(again.ship).toEqual(fit.ship);
  }
  const { mutation } = readBack(abaddon, sde).fit.items.find((item) => item.mutation)!;
  expect(mutation).toEqual(abaddon.items[0]!.mutation);
});

/** As the game can give it. */
const doubled = (() => {
  const items = ['650mm Artillery Cannon II', '425mm AutoCannon II'].map((name) => ({ type_id: id(name), flag: 'HiSlot0', quantity: 1 }));
  return read(JSON.stringify({ name: 'x', description: '', ship_type_id: id('Hurricane'), items } satisfies EsiFitting));
})();

test('what the text cannot keep is named', () => {
  expect(readBack(doubled, sde).lost).toEqual(['650mm Artillery Cannon II in High-Slot 1']);
  expect(readBack(setCharge(doubled, [0], id('EMP M')), sde).lost).toEqual(['650mm Artillery Cannon II mit EMP M in High-Slot 1']);
  // Two of a kind that differ: the module is there, but not as it was.
  const same = putModule(doubled, sde, 'high', 0, id('650mm Artillery Cannon II'), 1);
  expect(readBack(same, sde).lost).toEqual(['650mm Artillery Cannon II in High-Slot 1']);
});

test('DNA says which parts it cannot hold', () => {
  const dna = (fit: Fit) => {
    const text = exportDna(fit);
    return [text, losses(fit, read(text))];
  };
  expect(dna(read('[Rifter, x]\nDamage Control II\nDamage Control II'))).toEqual(['587:2048;2::', []]);
  // The charges end up in the cargo hold, beside those that are there already.
  const [text, lost] = dna(read('[Rifter, x]\n\n\n200mm AutoCannon I, EMP S\n200mm AutoCannon I, EMP S\n\n\n\n\nEMP S x10'));
  expect(text).toBe('587:486;2:185;2:185_;10::');
  expect(lost).toEqual(['charges']);
  // A module in the cargo hold must not come back fitted.
  expect(dna(addTo(read('[Rifter, x]\nDamage Control II'), sde, 'cargo', id('Damage Control II'), 2))).toEqual(['587:2048;1:2048_;2::', []]);
  expect(dna(file('implants-boosters-hawk.eft'))[1]).toEqual(['charges', 'implants']);
  expect(dna(file('mutated-abaddon.esf'))[1]).toEqual(['mutation']);
  expect(dna(file('overload-enyo.esf'))[1]).toEqual(['charges', 'overload']);
  const guns = setState(read('[Rifter, x]\n\n\n200mm AutoCannon I, EMP S'), [0], 'overload');
  expect(dna(guns)[1]).toEqual(['charges', 'overload']);
  expect(dna(setMode(file('t3-destroyer-svipul.esf'), id('Svipul Propulsion Mode')))[1]).toEqual(['mode', 'charges']);
});

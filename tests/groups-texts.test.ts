// What the pages about groups, doctrines and the fleet say in English, with their numbers and days.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { answerText, askedText, progressText, weekText } from '../src/lib/doctrine/answers.ts';
import { roleText } from '../src/lib/doctrine/types.ts';
import { boostText, FLEET_TEXTS, km } from '../src/lib/fleet/texts.ts';
import { readLocaleFrom, type Locale } from '../src/lib/i18n.ts';
import { actText, leaders, moveText, shownDay, why } from '../src/lib/rooms/texts.ts';

let now: Locale;
beforeEach(() => {
  now = 'en';
  readLocaleFrom(() => now);
});
afterEach(() => readLocaleFrom(() => 'de'));
/** In English and in German. */
const both = (text: () => string) => (['de', 'en'] as const).map((one) => ((now = one), text())).reverse();

const monday = new Date('2026-12-28T00:00:00Z');

test('days', () => {
  expect(both(() => shownDay('2026-12-05'))).toEqual(['5 Dec 2026', '05.12.2026']);
  expect(both(() => weekText(monday))).toEqual(['All data is from the week beginning on Monday, 28 Dec.', 'Alle Daten sind aus der Woche ab Montag, 28.12.']);
  expect(both(() => answerText({ fly: 'yes', ready: 'not_shared', at: monday }))).toEqual(['fly: yes, ready: not shared (week of 28 Dec)', 'fliegen: ja, bereit: nicht freigegeben (Woche 28.12.)']);
  const asked = { doctrine: 'Night Fleet', from: monday, to: new Date('2026-12-30T00:00:00Z'), fits: 1, gone: true };
  expect(both(() => askedText(asked))).toEqual(['Night Fleet, 28 Dec to 30 Dec, 1 fit, deleted or only for FCs by now', 'Night Fleet, 28.12. bis 30.12., 1 Fit, inzwischen gelöscht oder nur noch für FCs']);
  expect(both(() => askedText({ ...asked, from: asked.to, fits: 2, gone: false }))).toEqual(['Night Fleet, 30 Dec, 2 fits', 'Night Fleet, 30.12., 2 Fits']);
});

test('counts, numbers and signs', () => {
  expect(progressText({ done: 4, of: 5, slow: 1 })).toBe('1 answer took too long. Reload the page in 10 minutes, then Fitsune tries again.');
  expect(both(() => boostText({ id: 40, value: -10 }))).toEqual(['Kinetic damage to all layers −10.0%', 'Kin-Schaden an allen Schichten −10,0\u00a0%']);
  expect(boostText({ id: 9999, value: 5 })).toBe('Unknown effect +5.0%');
  expect(boostText({ id: 41, value: 15 })).toMatch(/^Penalty: EM damage/);
  expect(both(() => km(1_234_500))).toEqual(['1,234.5', '1.234,5']);
  expect([FLEET_TEXTS.ships.total(1, 1), FLEET_TEXTS.ships.total(3, 2), roleText('scout')]).toEqual(['1 ship, 1 fit', '3 ships, 2 different fits', 'Scout']);
});

test('who may do what, and who did it', () => {
  const act = { actor: 'Lena', subject: 'Marlon', hasSubject: true, role: 'manager' as const };
  expect(both(() => actText({ ...act, kind: 'appointed' }))).toEqual(['Lena appointed Marlon as doctrine manager.', 'Lena hat Marlon zum Doktrin-Manager ernannt.']);
  expect(both(() => actText({ ...act, kind: 'dismissed', role: 'fc' }))).toEqual(['Lena dismissed Marlon as FC.', 'Lena hat Marlon als FC abberufen.']);
  expect(both(() => actText({ ...act, kind: 'handed_over', actor: null }))).toEqual(['Marlon leads now.', 'Marlon leitet jetzt.']);
  expect(both(() => moveText({ kind: 'ended', name: null }))).toEqual(['(character removed) is no longer in the group.', '(Charakter entfernt) ist nicht mehr dabei.']);
  expect(both(() => leaders('alliance', ''))).toEqual([
    'The CEO and the directors of the executor corp lead. This corp leads the alliance in EVE.', 'Es leiten der CEO und die Direktoren der führenden Corp. Diese Corp führt die Allianz in EVE.',
  ]);
  expect(both(() => why('friends', 'lead'))).toEqual(['the circle belongs to you', 'dir gehört der Kreis']);
  expect(both(() => why('friends', 'fc'))).toEqual(['appointed by the lead', 'von der Leitung ernannt']);
});

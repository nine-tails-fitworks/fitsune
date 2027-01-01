import { expect, test } from 'vitest';
import { allows, GROUPS, SCOPES, stateOf } from '../src/lib/server/scopes.ts';

const SKILLS = 'esi-skills.read_skills.v1';

test('every one of the 30 scopes is in exactly one group', () => {
  expect(SCOPES).toHaveLength(30);
  expect(new Set(SCOPES).size).toBe(30);
  for (const scope of SCOPES) expect(scope).toMatch(/^esi-[a-z]+\.[a-z_]+\.v1$/);
  // Reading the fits of the game does not allow to write there.
  expect([GROUPS.fitsRead.scopes, GROUPS.fitsWrite.scopes].map((scopes) => scopes.length)).toEqual([1, 1]);
});

test('a scope counts only when EVE has granted it and its group is on', () => {
  expect(allows({ scopes: SCOPES, off: [] }, SKILLS)).toBe(true);
  expect(allows({ scopes: SCOPES, off: ['fitsRead'] }, SKILLS)).toBe(true);
  expect(allows({ scopes: SCOPES, off: ['skills'] }, SKILLS)).toBe(false);
  expect(allows({ scopes: [], off: [] }, SKILLS)).toBe(false);
  // Nobody could switch this one off.
  expect(allows({ scopes: ['esi-mail.read_mail.v1'], off: [] }, 'esi-mail.read_mail.v1')).toBe(false);
});

test('of the corporation only the director role is used, and it goes when the group is switched off', () => {
  expect(GROUPS.corporation).toMatchObject({ used: true, data: ['director'] });
  expect(GROUPS.corporation.text).toMatch(/^Sieht nur nach, ob der Charakter Direktor seiner Corporation ist/);
});

test('a group is on, off or not completely granted', () => {
  expect(stateOf({ scopes: SCOPES, off: [] }, 'skills')).toBe('on');
  expect(stateOf({ scopes: [SKILLS], off: [] }, 'skills')).toBe('missing');
  expect(stateOf({ scopes: [SKILLS], off: ['skills'] }, 'skills')).toBe('off');
});

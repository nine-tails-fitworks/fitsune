// What the fake AI answers in the tests of the adviser.
import { randomUUID } from 'node:crypto';
import type { Answer } from '../src/lib/advisor/answer.ts';
import type { FakeTurn } from '../tools/fake-ai/server.ts';

export const THINKING = { type: 'thinking', thinking: '', signature: 'c2lnbmF0dXJl' };
/** The AI calls these tools at once. */
export const use = (...calls: [name: string, input: unknown][]): FakeTurn => ({ content: [THINKING, ...calls.map(([name, input]) => ({ type: 'tool_use', id: `toolu_${randomUUID()}`, name, input }))], stop_reason: 'tool_use' });
export const say = (answer: Partial<Answer> = {}): FakeTurn => ({ content: [THINKING, { type: 'text', text: JSON.stringify({ text: 'Nimm das hier.', pro: [], contra: [], unproven: [], proposals: [], ...answer }) }] });
export const propose = (...refs: string[]) => refs.map((ref) => ({ ref, role: 'Schaden', reason: 'Passt gut.' }));

const ANY = { ship: null, shipClass: null, activity: null, region: null, faction: null, tier: null, tank: null, dps: null, ehp: null, repair: null, speed: null, price: null, flyable: false, ownedHull: false, ownedParts: false, sort: 'seen', limit: 20 };
export const find = (filter: Partial<Record<keyof typeof ANY, unknown>> = {}): [string, unknown] => ['find_fits', { ...ANY, ...filter }];
type AskedChange = { action: 'add' | 'remove'; part: string; charge?: string; quantity?: number };
export const check = (from: { ref: string } | { hull: string }, ...changes: AskedChange[]): [string, unknown] => [
  'check_fit', { ref: null, hull: null, ...from, changes: changes.map((change) => ({ charge: null, quantity: 1, ...change })) },
];
export const facts = (place: { system?: string; region?: string; tier?: number }): [string, unknown] => ['place_facts', { system: null, region: null, tier: null, ...place }];

import { expect, test } from 'vitest';
import { isk, iskShort, whatDiffers } from '../src/lib/bench/format.ts';
import { costSentence, costText, lackText, thereText } from '../src/lib/bench/texts.ts';
import { costOf, partsOf, wanted, type Answered, type Part } from '../src/lib/market/parts.ts';
import { walk, type Offer } from '../src/lib/market/price.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { calculateFit, importFit, type Fit } from '../src/lib/sim/engine.ts';
import { allSkills } from '../src/lib/sim/skills.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const id = (name: string) => sde.typeByName(name)!.id;
const parts = (fit: Fit) => partsOf(fit, calculateFit(fit), sde);
const read = (text: string) => parts(importFit(text, all5).fit);
const named = (all: Part[]) => all.map(({ type, quantity }) => `${quantity} ${sde.type(type)!.name}`);

test('a part that no market has is told from one that is only sold out', () => {
  const said = (name: string) => {
    const [row] = costOf([{ type: id(name), quantity: 2 }], () => ({ offer: walk([], 2), again: false, why: null, at: 0 })).rows;
    return thereText(row!, sde);
  };
  // EVE has withdrawn it, but it still stands in old fits.
  expect(said('Heavy Unstable Power Fluctuator I')).toBe('wird auf keinem Markt gehandelt');
  expect(said('Heavy Gremlin Compact Energy Neutralizer')).toBe('kein passendes Angebot');
});

test('hull, modules, full magazines, drones and cargo, one position per type', () => {
  const GUN = '650mm Artillery Cannon II';
  const all = read(`[Hurricane, x]

Warp Scrambler II
Warp Scrambler II
Large Ancillary Shield Booster, Navy Cap Booster 400
Sensor Booster II, Scan Resolution Script

${GUN}, Tremor M
${GUN}, Tremor M
${GUN}
Heavy Pulse Laser II, Conflagration M


Hobgoblin II x5
Hobgoblin II x2

Tremor M x1000
${GUN} x1
Navy Cap Booster 400 x10`);
  expect(named(all).toSorted()).toEqual([
    '1 Hurricane',
    '2 Warp Scrambler II',
    '1 Large Ancillary Shield Booster',
    // 3.5 of them would fit.
    '13 Navy Cap Booster 400',
    '1 Sensor Booster II',
    '1 Scan Resolution Script',
    // 0.5 m³ for charges of 0.0125: the engine says 39.99999940395356 each.
    '1080 Tremor M',
    `4 ${GUN}`,
    '1 Heavy Pulse Laser II',
    '1 Conflagration M',
    '7 Hobgoblin II',
  ].toSorted());
  expect(all[0]).toEqual({ type: id('Hurricane'), quantity: 1 });
});

test('command bursts with their charges, and subsystems', () => {
  const all = read(`[Claymore, x]



Shield Command Burst II, Shield Harmonizing Charge
Shield Command Burst II, Active Shielding Charge`);
  const full = (name: string) => all.find(({ type }) => type === id(name))!.quantity;
  expect(all.find(({ type }) => type === id('Shield Command Burst II'))!.quantity).toBe(2);
  expect(full('Shield Harmonizing Charge')).toBeGreaterThan(1);
  expect(full('Active Shielding Charge')).toBe(full('Shield Harmonizing Charge'));
  const subsystems = ['Loki Core - Augmented Nuclear Reactor', 'Loki Defensive - Covert Reconfiguration', 'Loki Offensive - Launcher Efficiency Configuration', 'Loki Propulsion - Wake Limiter'];
  expect(named(read(`[Loki, x]\n\n\n\n\n${subsystems.join('\n')}`))).toEqual(['1 Loki', ...subsystems.map((name) => `1 ${name}`)]);
});

test('a module that is off has its magazine too, and a charge that is too large counts once', () => {
  const { fit } = importFit('[Rifter, x]\n\n\n200mm AutoCannon II, EMP S', all5);
  const gun = fit.items[0]!;
  const count = (item: Fit['items'][number], charge: string) => parts({ ...fit, items: [item] }).find(({ type }) => type === id(charge))!.quantity;
  const full = count(gun, 'EMP S');
  expect(full).toBeGreaterThan(50);
  expect(count({ ...gun, state: 'offline' }, 'EMP S')).toBe(full);
  expect(count({ ...gun, charge: { type_id: id('Navy Cap Booster 3200') } }, 'Navy Cap Booster 3200')).toBe(1);
});

test('fighters count in the bay and in the tubes, and without the mode', () => {
  expect(named(read('[Thanatos, x]\n\n\n\nFirbolg II x27'))).toEqual(['1 Thanatos', '27 Firbolg II']);
  expect(read('[Svipul, x]')).toHaveLength(1);
});

test('implants and boosters stand apart, and count together with the cargo only on request', () => {
  const all = read("[Hawk, x]\n\n\n\n\nHigh-grade Crystal Alpha\nStrong Blue Pill Booster\n\nHigh-grade Crystal Alpha x2");
  const crystal = id('High-grade Crystal Alpha');
  const cargo = all.filter(({ worn }) => !worn);
  expect(all.filter(({ worn }) => worn).map(({ type, quantity }) => [type, quantity])).toEqual([[crystal, 1], [id('Strong Blue Pill Booster'), 1]]);
  expect(cargo.find(({ type }) => type === crystal)).toMatchObject({ quantity: 2 });
  expect(wanted(all, false)).toEqual(cargo);
  const together = wanted(all, true);
  expect(together.filter(({ type }) => type === crystal)).toEqual([{ type: crystal, quantity: 3 }]);
  expect(together).toHaveLength(3);
});

test('a mutated module cannot be bought, with its values and without, and neither can PLEX with the others', () => {
  const [, mwd] = read('%esf/1\nAbaddon "x"\n\n500MN Microwarpdrive II +Decayed {capacitorNeed 322.625, cpu 88.125, power 1615.625, signatureRadiusBonus 480.937, speedFactor 519.562}');
  expect(mwd).toMatchObject({ quantity: 1, unbuyable: 'mutated' });
  expect(read('{"name":"x","description":"","ship_type_id":587,"items":[{"type_id":47793,"flag":"MedSlot0","quantity":1}]}')[1]).toMatchObject({ unbuyable: 'mutated' });
  expect(parts({ ...importFit('[Rifter, x]', all5).fit, items: [{ type_id: 44992, slot: { type: 'cargo' }, quantity: 5, state: 'offline' }] })[1]).toEqual({ type: 44992, quantity: 5, unbuyable: 'plex' });
});

test('more than the endpoint takes is not asked for', () => {
  const all: Part[] = [{ type: 1, quantity: 600_000_000 }, { type: 1, quantity: 600_000_000, worn: true }];
  expect(wanted(all, false)).toEqual([{ type: 1, quantity: 600_000_000 }]);
  expect(wanted(all, true)).toEqual([{ type: 1, quantity: 1_200_000_000, unbuyable: 'amount' }]);
});

const offer = (state: Offer['state'], found: number, total: number): Answered => ({ offer: { state, found, total }, at: 1000, why: null, again: false });
const cost = (all: Part[], known: Record<number, Answered>) => costOf(all, ({ type }) => known[type]);

test('the total adds up in whole cents, and only a complete one is exact', () => {
  const both = [{ type: 1, quantity: 3 }, { type: 2, quantity: 1 }];
  expect(cost(both, { 1: offer('available', 3, 0.3), 2: offer('available', 1, 0.6) })).toMatchObject({ total: 0.9, atLeast: false, about: false, left: 0, missing: 0, unknown: 0, priced: 2, state: 'done' });
  expect(cost(both, { 1: offer('partial', 2, 20), 2: offer('none', 0, 0) })).toMatchObject({ total: 30, atLeast: true, about: true, left: 1, missing: 2, unknown: 0, priced: 1 });
});

test('more of the same never cost less than so many times the price of one', () => {
  // As in Jita: 2 hulls for sale, and somebody wants 10.
  const of = (count: number) => costOf([{ type: 1, quantity: count }, { type: 2, quantity: 5 * count }], ({ type, quantity }) => ({ ...offer('none', 0, 0), offer: walk([{ price: type === 1 ? 60_900_000 : 100, remain: type === 1 ? 2 : 1000, min: 1 }], quantity) }));
  expect(of(1)).toMatchObject({ total: 60_900_500, atLeast: false });
  for (const count of [2, 3, 10, 250]) expect(of(count).total).toBeGreaterThanOrEqual(of(1).total * count);
  expect(of(10)).toMatchObject({ atLeast: true, about: true, left: 0, missing: 1 });
});

test('what nobody knows is not missing and not free', () => {
  const all: Part[] = [{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }, { type: 3, quantity: 1, unbuyable: 'mutated' }];
  const known = { 1: offer('available', 1, 5), 2: { ...offer('unknown', 0, 0), why: 'eve' as const } };
  expect(cost(all, known)).toMatchObject({ total: 5, atLeast: true, about: false, left: 2, missing: 0, unknown: 2, priced: 1, why: 'eve', state: 'done' });
  expect(cost([all[1]!], known)).toMatchObject({ priced: 0, atLeast: true });
});

test('a kind of part without a market is the reason only when there is no other', () => {
  const all: Part[] = [{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }];
  const known = (one: Answered['why'], two: Answered['why']) => ({ 1: { ...offer('unknown', 0, 0), why: one }, 2: { ...offer('unknown', 0, 0), why: two } });
  expect(cost(all, known('type', 'eve')).why).toBe('eve');
  expect(cost(all, known('type', null)).why).toBe('type');
});

test('says whether the first answer or only a better one is still to come', () => {
  const all = [{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }];
  expect(cost(all, { 1: offer('available', 1, 5) }).state).toBe('first');
  expect(cost(all, { 1: offer('available', 1, 5), 2: { ...offer('unknown', 0, 0), again: true } }).state).toBe('again');
});

test('the age is that of the oldest price', () => {
  const all = [{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }];
  expect(cost(all, { 1: { ...offer('available', 1, 5), at: 3000 }, 2: { ...offer('available', 1, 5), at: 2000 } }).at).toBe(2000);
  expect(cost(all, {}).at).toBeNull();
});

test('an unknown one has no age, and a price is one only when something was found', () => {
  const all = [{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }];
  expect(cost(all, { 1: { ...offer('available', 1, 5), at: 3000 }, 2: { ...offer('unknown', 0, 0), at: 1000 } })).toMatchObject({ at: 3000, priced: 1 });
  expect(cost(all, { 1: offer('none', 0, 0), 2: offer('partial', 1, 5) })).toMatchObject({ priced: 1, missing: 2 });
});

test('while a new part has no price yet, nothing is said about what can be had', () => {
  const old = cost([{ type: 1, quantity: 1 }], { 1: offer('available', 1, 2_000_000) });
  expect(costSentence(old, 'Jita').replace('\u00a0', ' ')).toBe('Kosten in Jita: 2,00 Mio. ISK, alle Teile verfügbar');
  const late = { ...old, state: 'first' as const };
  expect(costSentence(late, 'Jita').replace('\u00a0', ' ')).toBe('Kosten in Jita: 2,00 Mio. ISK, die Preise laden …');
  expect(lackText({ ...late, missing: 1 })).toBeNull();
});

test('implants that are left out are named', () => {
  const all = cost([{ type: 1, quantity: 1 }], { 1: offer('available', 1, 5) });
  expect(costSentence(all, 'Jita', 1)).toBe('Kosten in Jita: 5 ISK, alle Teile verfügbar, ohne 1 Implantat oder Booster');
  expect(costSentence(all, 'Jita', 7)).toBe('Kosten in Jita: 5 ISK, alle Teile verfügbar, ohne 7 Implantate und Booster');
});

test('what is worked out from too few pieces is about so much, and what has no price is left out', () => {
  const three = [{ type: 1, quantity: 3 }, { type: 2, quantity: 1 }, { type: 3, quantity: 1 }];
  const [some, all, none, unknown] = [offer('partial', 1, 2_300_000), offer('available', 1, 100_000), offer('none', 0, 0), offer('unknown', 0, 0)];
  const texts = (...given: Answered[]) => {
    const sum = cost(three.slice(0, given.length), Object.fromEntries(given.map((one, i) => [i + 1, one])));
    return [costText(sum), costSentence(sum, 'Jita')].map((text) => text.replaceAll('\u00a0', ' '));
  };
  expect(texts(some, all)).toEqual(['etwa 7,00 Mio.', 'Kosten in Jita: etwa 7,00 Mio. ISK, 1 Teil fehlt']);
  expect(texts(some, none)).toEqual(['etwa 6,90 Mio.', 'Kosten in Jita: etwa 6,90 Mio. ISK, ohne 1 Teil ganz ohne Angebot, 2 Teile fehlen']);
  expect(texts(some, none, unknown)).toEqual(['etwa 6,90 Mio.', 'Kosten in Jita: etwa 6,90 Mio. ISK, ohne 1 Teil ganz ohne Angebot, 2 Teile fehlen, 1 Teil ohne Preis']);
  expect(texts(some, unknown)[1]).toBe('Kosten in Jita: etwa 6,90 Mio. ISK, 1 Teil fehlt, 1 Teil ohne Preis');
  expect(texts(none, all)[1]).toBe('Kosten in Jita: mindestens 100.000 ISK, 1 Teil fehlt');
});

test('at least so much is never more than it is', () => {
  const text = (total: number) => costText(cost([{ type: 1, quantity: 1 }, { type: 2, quantity: 1 }], { 1: offer('available', 1, total), 2: offer('none', 0, 0) })).replace('\u00a0', ' ');
  expect([1_327_900_000, 13_290_000, 999_600, 999_600_000, 9_996_000, 1_000_000, 1500.7, 100.29, 2_300_000].map(text)).toEqual([
    '≥1,32 Mrd.', '≥13,2 Mio.', '≥999.600', '≥999 Mio.', '≥9,99 Mio.', '≥1,00 Mio.', '≥1.500', '≥100,29', '≥2,30 Mio.',
  ]);
});

test('no cents from 1000 on', () => {
  expect([999.99, 999.994, 999.999, 1000.4].map(isk)).toEqual(['999,99', '999,99', '1.000', '1.000']);
});

test('missing parts come first, then the dearest, and those without a price last', () => {
  const all: Part[] = [1, 2, 3, 4, 5].map((type) => ({ type, quantity: 2, ...(type === 5 && { unbuyable: 'mutated' as const }) }));
  const rows = cost(all, { 1: offer('available', 2, 5), 2: offer('unknown', 0, 0), 3: offer('available', 2, 50), 4: offer('partial', 1, 1) }).rows;
  expect(rows.map(({ type }) => type)).toEqual([4, 5, 3, 1, 2]);
});

test.each([
  [1_321_456_789, '1,32 Mrd.'], [132_456_789, '132 Mio.'], [13_250_000, '13,3 Mio.'], [1_000_000, '1,00 Mio.'], [832_400.4, '832.400'],
  [999.5, '999,50'], [12, '12'], [0, '0'], [999_499, '999.499'], [999_600, '1,00 Mio.'], [999_600_000, '1,00 Mrd.'], [9_996_000, '10,0 Mio.'],
  [99_960_000, '100 Mio.'], [2.5e12, '2,50 Bio.'], [1_234e12, '1.234 Bio.'],
])('%d ISK in short is %s', (value, text) => {
  expect(iskShort(value).replace('\u00a0', ' ')).toBe(text);
});

test('of long names that begin alike the system and what differs are shown', () => {
  const hall = 'Perimeter VII - Moon 14 - Handelshaus der Allianz';
  expect(whatDiffers(['Jita', 'Amarr', `${hall} Nord`, `${hall} Süd`])).toEqual(['Jita', 'Amarr', 'Perimeter … Nord', 'Perimeter … Süd']);
  expect(whatDiffers(['1DQ1-A - x Keepstar', '1DQ1-A - x Fortizar', 'T5ZI-S - y Keepstar', 'T5ZI-S - y Fortizar'])).toEqual(['1DQ1-A … Keepstar', '1DQ1-A … Fortizar', 'T5ZI-S … Keepstar', 'T5ZI-S … Fortizar']);
  expect(whatDiffers(['Jita IV - Moon 4 - Caldari Navy Assembly Plant', 'Jita IV - Moon 5 - Caldari Navy Assembly Plant'])).toEqual(['Jita … 4 - Caldari Navy Assembly Plant', 'Jita … 5 - Caldari Navy Assembly Plant']);
  // One is where the other one ends, and one that begins like no other stays.
  expect(whatDiffers([hall, `${hall} Nord`, 'Südhof - Markt am Tor'])).toEqual(['Perimeter … Allianz', 'Perimeter … Nord', 'Südhof - Markt am Tor']);
  // Never the same words for two places.
  const twice = ['Jita IV - Moon 4 Nord', 'Jita IV - Moon 4 Süd', 'Jita IV - Moon 5 Nord', 'Jita IV - Moon 5 Süd'];
  expect(whatDiffers(twice)).toEqual(twice);
  // Short ones have room, and nothing helps the same name twice.
  expect(whatDiffers(['Südhof A', 'Südhof B'])).toEqual(['Südhof A', 'Südhof B']);
  expect(whatDiffers([hall, hall])).toEqual([hall, hall]);
});

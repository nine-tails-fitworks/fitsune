import { describe, expect, test } from 'vitest';
import { ABBREVIATIONS, Catalog, catalogOf, emptyFit, modesOf, type Part } from '../src/lib/bench/catalog.ts';
import { addTo, putModule, removeItem, setCharge } from '../src/lib/bench/edit.ts';
import { misfitText } from '../src/lib/bench/texts.ts';
import { FITTING_ATTR } from '../src/lib/sim/attributes.ts';
import { calculateFit, importFit, type Fit, type FitItem, type Rule } from '../src/lib/sim/engine.ts';
import { exportEft } from '../src/lib/sim/export.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { losses } from '../src/lib/sim/losses.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { computeStats } from '../src/lib/sim/stats.ts';
import { readReferenceFits } from '../tools/pyfa-ref/reference-fits.ts';
import { within } from './limit.ts';

const { sde } = initEngineFromFiles();
const all5 = allSkills(sde, 5);
const catalog = new Catalog(sde);
const read = (text: string) => importFit(text, all5).fit;
const reference = (name: string) => read(readReferenceFits().find((r) => r.name === name)!.text);
const id = (name: string) => sde.typeByName(name)!.id;
const search = (query: string, fit: Fit, limit?: number, place?: Part['place']) =>
  catalog.search(query, fit, calculateFit(fit), limit, place);
const names = (found: { name: string }[]) => found.map(({ name }) => name);
const fitsOf = (name: string, fit: Fit) => search(name, fit).find((part) => part.name === name)?.fits;

const PLACES = ['high', 'medium', 'low', 'rig', 'subsystem', 'service', 'drone_bay', 'fighter_bay', 'implant', 'booster', 'charge'] as const;
const hurricane = reference('projectile-long-hurricane');
const rifter = read('[Rifter, x]');
/** Everything that can be found. */
const everything = PLACES.flatMap((place) => search('', rifter, Infinity, place));

/** The part as an item of a fit, in a slot nothing else is in. */
function itemOf({ typeId, place }: Part, index: number): FitItem {
  const { attributes } = sde.type(typeId)!;
  const item = { type_id: typeId, quantity: 1, state: 'offline' } as const;
  if (place === 'implant') return { ...item, slot: { type: place, index: attributes.get(FITTING_ATTR.implantness)! } };
  if (place === 'booster') return { ...item, slot: { type: place, index: attributes.get(FITTING_ATTR.boosterness)! } };
  if (place === 'charge') return { ...item, slot: { type: 'cargo' } };
  if (place === 'drone_bay' || place === 'fighter_bay') return { ...item, slot: { type: place } };
  return { ...item, slot: { type: place, index } };
}

describe('chargesFor', () => {
  test.each([
    ['650mm Artillery Cannon II', 34],
    ['Heavy Missile Launcher II', 32],
  ])('%s takes %i kinds, all of them accepted by the engine', (weapon, count) => {
    const charges = catalog.chargesFor(id(weapon));
    expect(charges).toHaveLength(count);
    const empty = putModule(hurricane, sde, 'high', 0, id(weapon));
    const slot = empty.items.findIndex((item) => item.slot.type === 'high' && item.slot.index === 0);
    for (const { typeId, name } of charges) {
      const { violations } = calculateFit(setCharge(empty, [slot], typeId), { validate: true });
      expect(violations!.filter(({ target }) => target.type === 'charge' && target.index === slot), name).toEqual([]);
    }
  });

  test('tells Tech I, faction and Tech II apart, and a Tech I gun gets no Tech II ammunition', () => {
    const kinds = new Map(catalog.chargesFor(id('650mm Artillery Cannon II')).map(({ name, kind }) => [name, kind]));
    expect(['EMP M', 'Republic Fleet EMP M', 'Quake M', 'Tremor M'].map((name) => kinds.get(name))).toEqual(['t1', 'faction', 't2', 't2']);
    const forTech1 = catalog.chargesFor(id('650mm Artillery Cannon I'));
    expect(new Set(forTech1.map(({ kind }) => kind))).toEqual(new Set(['t1', 'faction']));
    expect(names(forTech1)).toEqual([...kinds].filter(([, kind]) => kind !== 't2').map(([name]) => name));
  });

  test('charges without damage stand in the order of what they are used for', () => {
    expect(names(catalog.chargesFor(id('Heavy Capacitor Booster II'))).slice(0, 6)).toEqual([
      'Navy Cap Booster 3200', 'Cap Booster 3200', 'Navy Cap Booster 800', 'Cap Booster 800', 'Navy Cap Booster 400', 'Cap Booster 400',
    ]);
    // Of one ore all together.
    expect(names(catalog.chargesFor(id('Modulated Strip Miner II'))).slice(0, 7).map((name) => name.replace(' Asteroid Mining Crystal Type', ''))).toEqual([
      'Abyssal A I', 'Abyssal A II', 'Abyssal B I', 'Abyssal B II', 'Abyssal C I', 'Abyssal C II', 'Coherent A I',
    ]);
  });

  test('knows scripts and structure ammunition, and nothing for modules without charges', () => {
    expect(names(catalog.chargesFor(id('Tracking Computer II'))).sort()).toEqual(['Optimal Range Script', 'Tracking Speed Script']);
    expect(catalog.chargesFor(id('Standup Anticapital Missile Launcher II')).length).toBeGreaterThan(0);
    expect(catalog.chargesFor(id('Gyrostabilizer II'))).toEqual([]);
    expect(catalog.chargesFor(999_999_999)).toEqual([]);
  });
});

describe('search', () => {
  test.each(['650 art', 'ART 650', '  cannon   650mm ii '])('"%s" finds 650mm Artillery Cannon II', (query) => {
    expect(names(search(query, hurricane))).toContain('650mm Artillery Cannon II');
  });

  test('every word has to be there', () => {
    const found = names(search('650 art', hurricane));
    expect(found.filter((name) => !/650/.test(name) || !/art/i.test(name))).toEqual([]);
    expect(search('650 art zzz', hurricane)).toEqual([]);
  });

  test('without text there is nothing, unless a place is chosen', () => {
    expect(search('', hurricane)).toEqual([]);
    expect(search('  ', hurricane)).toEqual([]);
    const loki = read('[Loki, x]');
    const subsystems = search('', loki, undefined, 'subsystem');
    expect(subsystems).toHaveLength(48);
    expect(subsystems.slice(0, 12).every(({ name, fits }) => name.startsWith('Loki') && fits === 'yes')).toBe(true);
  });

  test('a chosen place leaves out everything else', () => {
    const found = search('shield', hurricane, Infinity, 'rig');
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map(({ place }) => place))).toEqual(new Set(['rig']));
  });

  test('what fits comes first, in that the beginning of the name, then Tech II', () => {
    const fit = removeItem(hurricane, hurricane.items.findIndex(({ slot }) => slot.type === 'low'));
    const found = search('gyrostabilizer', fit);
    expect(names(found).slice(0, 4)).toEqual([
      'Gyrostabilizer II', 'Gyrostabilizer I', 'Counterbalanced Compact Gyrostabilizer', "'Basic' Gyrostabilizer",
    ]);

    const mixed = search('heavy', fit, Infinity);
    const rank = ({ name, fits }: Part) => (fits === 'yes' ? 0 : 2) + (name.startsWith('Heavy') ? 0 : 1);
    expect(mixed.map(rank)).toEqual(mixed.map(rank).toSorted());
    expect(new Set(mixed.map(rank)).size).toBe(4);
    expect(search('heavy', fit)).toEqual(mixed.slice(0, 50));
    expect(search('heavy', fit, 3)).toEqual(mixed.slice(0, 3));
  });

  test('an exact match comes first, and stays in the list even if it does not fit', () => {
    expect(names(search('gyrostabilizer i', read('[Hurricane, x]'))).slice(0, 2)).toEqual(['Gyrostabilizer I', 'Gyrostabilizer II']);

    // More than 50 parts with these letters fit, the laser crystal itself does not.
    const all = names(search('gamma m', hurricane, Infinity));
    const at = all.indexOf('Gamma M');
    expect(at).toBeGreaterThanOrEqual(50);
    expect(fitsOf('Gamma M', hurricane)).toBe('no_slot');
    expect(names(search('gamma m', hurricane))).toEqual([...all.slice(0, 49), 'Gamma M']);
    expect(names(search('gamma m', hurricane, at + 1))).toEqual(all.slice(0, at + 1));
  });

  test.each([
    ['web', 'Rifter', 'Stasis Webifier II'],
    ['shield booster', 'Caracal', 'Medium Shield Booster II'],
    ['armor repairer', 'Vexor', 'Medium Armor Repairer II'],
    ['launcher', 'Rifter', 'Rocket Launcher II'],
    ['afterburner', 'Rifter', '1MN Afterburner II'],
    ['microwarpdrive', 'Caracal', '50MN Microwarpdrive II'],
    ['mwd', 'Raven', '500MN Microwarpdrive II'],
    ['scram', 'Rifter', 'Warp Scrambler II'],
    ['smartbomb', 'Raven', 'Large EMP Smartbomb II'],
    ['civilian shield', 'Caracal', 'Civilian Shield Booster'],
  ])('the first for "%s" on a %s is %s', (query, ship, name) => {
    expect(search(query, read(`[${ship}, x]`))[0]!.name).toBe(name);
  });

  test('what nobody wants comes last, wherever its name says so', () => {
    const drives = names(search('1mn', read('[Rifter, x]'))).filter((name) => name.startsWith('1MN'));
    expect(drives.length).toBeGreaterThan(3);
    expect(drives.at(-1)).toBe('1MN Civilian Afterburner');
  });

  test.each([
    ['ab', '10MN Afterburner II'], ['10mn ab', '10MN Afterburner II'], ['lse', 'Large Shield Extender II'], ['mse', 'Medium Shield Extender II'],
    ['invul', 'Multispectrum Shield Hardener II'], ['sebo', 'Sensor Booster II'], ['asb', 'Medium Ancillary Shield Booster'],
    ['dcu', 'Damage Control II'], ['damage control 2', 'Damage Control II'], ['t2 damage control', 'Damage Control II'],
    ['bcu', 'Ballistic Control System II'], ['bcs', 'Ballistic Control System II'], ['eanm', 'Multispectrum Energized Membrane II'],
    ['magstab', 'Magnetic Field Stabilizer II'], ['dda', 'Drone Damage Amplifier II'], ['istab', 'Inertial Stabilizers II'],
    ['pds', 'Power Diagnostic System II'], ['hml', 'Heavy Missile Launcher II'], ['ham', 'Heavy Assault Missile Launcher II'],
    ['rlml', 'Rapid Light Missile Launcher II'], ['cdfe', 'Medium Core Defense Field Extender II'], ['coprocessor', 'Co-Processor II'],
    ['point', 'Warp Disruptor II'], ['tc', 'Tracking Computer II'], ['te', 'Tracking Enhancer II'], ['cap booster', 'Medium Capacitor Booster II'],
    ['ancillary armor', 'Medium Ancillary Armor Repairer'], ['adc 2', 'Assault Damage Control II'],
    ['Nachbrenner', '10MN Afterburner II'], ['schadenskontrolle', 'Damage Control II'], ['netz', 'Stasis Webifier II'], ['panzer repairer', 'Medium Armor Repairer II'],
  ])('players say "%s" for %s', (query, name) => {
    const cruiser = read('[Muninn, x]');
    const { place } = search(name, cruiser)[0]!;
    expect(search(query, cruiser, 50, place)[0]!.name).toBe(name);
  });

  test('every abbreviation finds something, and the letters themselves are still found', () => {
    for (const short of Object.keys(ABBREVIATIONS)) expect(search(short, hurricane), short).not.toEqual([]);
    expect(names(search('point', hurricane, Infinity))).toContain('Scan Pinpointing Array II');
    expect(names(search('cap booster 2', hurricane, Infinity))).toContain('Cap Booster 200');
  });

  test('offers nothing unpublished and no mutated type', () => {
    expect(everything.length).toBeGreaterThan(6000);
    for (const { typeId, name } of everything) {
      expect(sde.type(typeId)!.published, name).toBe(true);
      expect(sde.metaGroup(sde.type(typeId)!.metaGroupId ?? 0)?.name, name).not.toBe('Abyssal');
    }
    expect(names(search('abyssal', hurricane, Infinity, 'medium'))).toEqual([]);
  });

  test.each([['a'], ['650 art'], ['small'], ['a', 'cargo' as const]])('looking for "%s" takes less than 50 ms', (query, place?: 'cargo') => {
    const calc = calculateFit(hurricane);
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      catalog.search(query, hurricane, calc, 50, place);
      return performance.now() - start;
    });
    expect(times.toSorted((a, b) => a - b)[2]).toBeLessThan(within(50));
  });
});

describe('fits', () => {
  const SHIP_RULES: Rule['type'][] = ['ship_restricted', 'rig_size', 'capital_item', 'structure_item', 'ship_item', 'no_pilot'];

  // Small, medium, capital, subsystems, a hull without rig size, industrial, structure.
  test.each(['Rifter', 'Hurricane', 'Thanatos', 'Loki', 'Ibis', 'Orca', 'Rorqual', 'Astrahus'])(
    'not_this_ship is what the engine says, for everything on a %s',
    (ship) => {
      const parts = PLACES.flatMap((place) => search('', read(`[${ship}, x]`), Infinity, place));
      const fit: Fit = { ship: { type_id: id(ship) }, items: parts.map((part, i) => itemOf(part, i % 256)) };
      const refused = new Set(
        calculateFit(fit, { validate: true }).violations!.flatMap(({ target, rule }) =>
          target.type === 'item' && SHIP_RULES.includes(rule.type) ? [parts[target.index]!.name] : [],
        ),
      );
      expect(refused.size).toBeGreaterThan(100);
      expect(names(parts.filter(({ fits }) => fits === 'not_this_ship')).sort()).toEqual([...refused].sort());
    },
  );

  test.each(['projectile-long-hurricane', 'heavy-missiles-drake', 't3-cruiser-loki', 'medium-drones-vexor', 'capital-naglfar'])(
    'no_slot and group_full are what the engine says, for every kind of part on %s',
    (name) => {
      const full = reference(name);
      const seen = new Set<string>();
      const brokenBy = (fit: Fit) =>
        calculateFit(fit, { validate: true }).violations!.flatMap(({ rule }) =>
          rule.type === 'slots' ||
          rule.type === 'subsystem_taken' ||
          (rule.type === 'max_group' && rule.limit === 'fitted') ||
          (rule.type === 'resource' && (rule.resource === 'drone_bay' || rule.resource === 'fighter_bay'))
            ? [JSON.stringify(rule)]
            : [],
        );
      // As it is, and with one item less.
      for (const fit of [full, ...full.items.map((_, i) => removeItem(full, i))]) {
        const kinds = new Map(
          PLACES.filter((place) => place !== 'charge')
            .flatMap((place) => search('', fit, Infinity, place))
            .filter(({ fits }) => fits !== 'not_this_ship')
            .map((part) => {
              const { attributes, effectIds, volume, groupId } = sde.type(part.typeId)!;
              const bay = part.place.endsWith('bay') && volume;
              // Turret and launcher.
              return [[part.place, effectIds.has(42), effectIds.has(40), attributes.get(FITTING_ATTR.subSystemSlot), attributes.has(FITTING_ATTR.maxGroupFitted) && groupId, bay].join(), part];
            }),
        );
        // Without a subsystem the fit itself may break some of the rules.
        const before = brokenBy(fit);
        for (const part of kinds.values()) {
          // Slot 100 is free. The engine counts the modules, not their positions.
          const broken = brokenBy({ ...fit, items: [...fit.items, itemOf(part, 100)] }).filter((rule) => !before.includes(rule));
          const full = broken.length > 0 && broken.every((rule) => rule.includes('max_group'));
          expect(part.fits, part.name).toBe(full ? 'group_full' : broken.length > 0 ? 'no_slot' : 'yes');
          seen.add(part.fits);
        }
      }
      expect([...seen]).toEqual(expect.arrayContaining(['yes', 'no_slot']));
    },
  );

  test('a second one of what only one is allowed of says so', () => {
    const fit = putModule(rifter, sde, 'low', 0, id('Damage Control II'));
    expect(search('damage control', fit).filter(({ place, fits }) => place === 'low' && fits !== 'not_this_ship').every(({ fits, allowed }) => fits === 'group_full' && allowed === 1)).toBe(true);
    expect(misfitText(search('damage control ii', fit)[0]!, false)).toBe('nur 1 erlaubt, schon eingebaut');
    expect(fitsOf('Damage Control II', rifter)).toBe('yes');
  });

  test('a gun needs a turret hardpoint, not only a slot', () => {
    // Six guns, one high slot left.
    expect(fitsOf('720mm Howitzer Artillery II', hurricane)).toBe('no_slot');
    expect(fitsOf('Small Energy Neutralizer II', hurricane)).toBe('yes');
  });

  test('drones and fighters need room in the bay', () => {
    const vexor = read('[Vexor, x]');
    expect(fitsOf('Hammerhead II', vexor)).toBe('yes');
    expect(fitsOf('Hammerhead II', addTo(vexor, sde, 'drone_bay', id('Hammerhead II'), 12))).toBe('no_slot');
    expect(fitsOf('Firbolg II', read('[Thanatos, x]'))).toBe('yes');
    expect(fitsOf('Firbolg II', vexor)).toBe('no_slot');
  });

  test('an implant or booster always fits on a ship, because it replaces the one in its slot', () => {
    const hawk = reference('implants-boosters-hawk');
    expect(fitsOf('High-grade Amulet Alpha', hawk)).toBe('yes');
    expect(fitsOf('Strong Exile Booster', hawk)).toBe('yes');
  });

  test('a charge fits if a weapon on board takes it', () => {
    expect(fitsOf('Quake M', hurricane)).toBe('yes');
    expect(fitsOf('Quake L', hurricane)).toBe('no_slot');
    expect(fitsOf('Quake M', rifter)).toBe('no_slot');
  });
});

test('ships finds published ships and structures by parts of the name', () => {
  expect(names(catalog.ships('hurricane'))).toEqual(['Hurricane', 'Hurricane Fleet Issue']);
  expect(names(catalog.ships('FLEET hurr'))).toEqual(['Hurricane Fleet Issue']);
  expect(names(catalog.ships('astrahus'))).toEqual(['Astrahus']);
  for (const { typeId, name } of catalog.ships('')) expect(sde.type(typeId)!.published, name).toBe(true);
});

test('the cargo hold takes everything, so the best name comes first', () => {
  const found = (query: string) => catalog.search(query, rifter, calculateFit(rifter), 50, 'cargo');
  expect(found('emp s')[0]).toMatchObject({ name: 'EMP S', place: 'charge', fits: 'yes' });
  expect(found('')).toEqual([]);
  expect(['strontium', 'mobile depot', 'liquid ozone', 'nanite repair paste', 'tritanium', 'rifter'].map((query) => found(query)[0]!.name)).toEqual([
    'Strontium Clathrates', 'Mobile Depot', 'Liquid Ozone', 'Nanite Repair Paste', 'Tritanium', 'Rifter',
  ]);
  // Nowhere else.
  expect(names(search('strontium', hurricane))).toEqual([]);
});

test('what lies in the cargo hold comes back from the text of the fit', () => {
  const calc = calculateFit(rifter);
  const parts = ['strontium clathrates', 'mobile depot', 'tritanium', 'rifter', 'rifter blueprint'].map((query) => catalog.search(query, rifter, calc, 1, 'cargo')[0]!);
  const packed = parts.reduce((fit, { typeId }) => addTo(fit, sde, 'cargo', typeId, 3), rifter);
  expect(losses(packed, read(exportEft(packed)))).toEqual([]);
});

test('says which hardpoint a weapon needs', () => {
  const need = (name: string) => search(name, hurricane).find((part) => part.name === name)!.hardpoint;
  expect(['650mm Artillery Cannon II', 'Heavy Missile Launcher II', 'Gyrostabilizer II'].map(need)).toEqual(['turret', 'launcher', null]);
});

test('knows the modes of a ship, and there is one catalogue for the same data', () => {
  expect(names(modesOf(sde, id('Svipul')))).toEqual(['Svipul Defense Mode', 'Svipul Propulsion Mode', 'Svipul Sharpshooter Mode']);
  expect(modesOf(sde, id('Rifter'))).toEqual([]);
  expect(catalogOf(sde)).toBe(catalogOf(sde));
});

test('an empty ship is the same as a pasted one, with the mode the import gives it', () => {
  const withModes = catalog.ships('').filter(({ typeId }) => modesOf(sde, typeId).length > 0);
  expect(withModes.length).toBeGreaterThanOrEqual(6);
  for (const { typeId, name } of [...withModes, { typeId: id('Rifter'), name: 'Rifter' }]) {
    const pasted = read(`[${name}, x]`);
    const { ship, items } = emptyFit(sde, typeId);
    expect({ mode: undefined, ...ship }, name).toEqual({ mode: undefined, ...pasted.ship });
    expect(items).toEqual(pasted.items);
  }
  const { character } = read('[Svipul, x]');
  expect(computeStats({ ...emptyFit(sde, id('Svipul')), character })).toEqual(computeStats(read('[Svipul, x]')));
});

test('a fit without a mode loses none, one with a mode does', () => {
  const svipul = read('[Svipul, x]');
  const without = { ...svipul, ship: { type_id: svipul.ship.type_id } };
  expect(losses(without, svipul)).toEqual([]);
  expect(losses(svipul, without)).toEqual(['mode']);
});

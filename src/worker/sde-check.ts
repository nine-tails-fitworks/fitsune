// Checks one set of game data: node sde-check.ts <dir>. Exit code 0 means usable.
// Runs in its own process because the engine loads its data only once, and because broken data may crash it.
import { ATTR, ATTR_BY_EVE_NAME, FITTING_ATTR } from '../lib/sim/attributes.ts';
import { abyssOf } from '../lib/sim/abyss.ts';
import { importFit, calculateFit, type ItemResult } from '../lib/sim/engine.ts';
import { initEngineFromFiles } from '../lib/sim/engine.node.ts';
import { allSkills } from '../lib/sim/skills.ts';
import { statsFrom } from '../lib/sim/stats.ts';

/** Together they use every attribute in ATTR. */
const FITS = [
  '[Rifter, check]\nDamage Control II\n\n1MN Afterburner II\n\n200mm AutoCannon II, Hail S',
  '[Drake, check]\nDamage Control II\n\nLarge Shield Booster II\n\nHeavy Missile Launcher II, Scourge Fury Heavy Missile\n\nMedium EM Shield Reinforcer I',
  '[Vexor, check]\nMedium Armor Repairer II\n\n10MN Afterburner II\nMedium Hull Repairer II\n\n\nHammerhead II x5',
  '[Apocalypse, check]\nHeat Sink II\n\nCap Recharger II\n\nMega Pulse Laser II, Scorch L',
  '[Naga, check]\nMagnetic Field Stabilizer II\n\nSensor Booster II\n\n425mm Railgun II, Spike L',
  '[Kikimora, check]\n\n\nLight Entropic Disintegrator II, Occult S',
  '[Thanatos, check]\n\n\n\n\n\n\nTemplar II x6',
  // Mutated without their rolled values, as in most losses: they have to count like the module that stands in for them, not to break the sums.
  '[Hurricane, mutated]\nMedium Abyssal Armor Repairer\nAbyssal Gyrostabilizer\n\nLarge Abyssal Shield Booster\n50MN Abyssal Microwarpdrive\nAbyssal Stasis Webifier\n\n425mm AutoCannon II, Hail M\nMedium Abyssal Energy Neutralizer\n\n\nMedium Mutated Drone x5',
];

/** Each does more damage than the one before: no module, a mutated one nobody knows the values of, an ordinary one, a rolled one. */
const GYROS = ['', 'Abyssal Gyrostabilizer', 'Gyrostabilizer II', 'Gyrostabilizer II +Unstable {damageMultiplier 1.12}'];

const ABYSSAL = 15;
const SHIP_CATEGORY = 6;
const MODULE_CATEGORY = 7;
const DRONE_CATEGORY = 18;

function numbers(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbers) : [];
}

const dir = process.argv[2];
if (!dir) throw new Error('usage: sde-check.ts <dir>');

const { sde } = initEngineFromFiles(dir);
const all5 = allSkills(sde, 5);

const [ships, modules] = [SHIP_CATEGORY, MODULE_CATEGORY].map((id) => sde.typesInCategory(id).length);
if (!(ships! >= 500 && modules! >= 4000)) throw new Error(`only ${ships} ships and ${modules} modules`);
for (const [name, id] of Object.entries({ ...ATTR_BY_EVE_NAME, ...FITTING_ATTR })) {
  if (sde.attributeId(name) !== id) throw new Error(`the attribute ${name} no longer has the ID ${id}`);
}

// Without a module that stands in, a mutated one counts for nothing or little, and every number stays finite.
const mutated = [...sde.types()].filter(({ metaGroupId, published, categoryId }) => metaGroupId === ABYSSAL && published && (categoryId === MODULE_CATEGORY || categoryId === DRONE_CATEGORY));
const lost = mutated.filter(({ id }) => !abyssOf(sde, id)?.assumed.published);
if (mutated.length < 90 || lost.length > 0) throw new Error(`${mutated.length} mutated types, ${lost.length} of them without a base: ${lost.slice(0, 5).map(({ name }) => name).join(', ')}`);
const damage = GYROS.map((gyro) => {
  const { fit } = importFit(`%esf/1\nHurricane "check"\n\n${gyro && `${gyro}\n\n`}425mm AutoCannon II :Hail M\n`, all5);
  return statsFrom(fit, calculateFit(fit)).dps.total;
});
if (!damage.every((dps, i) => i === 0 || dps > damage[i - 1]!)) throw new Error(`mutated modules do not count as they should: ${damage.join(', ')} DPS`);

const unused = new Map<number, string>(Object.entries(ATTR).map(([name, id]) => [id, name]));
const RESONANCES = Object.entries(ATTR).filter(([name]) => name.endsWith('Resonance'));
for (const text of FITS) {
  const { fit } = importFit(text, all5);
  const calc = calculateFit(fit, { validate: true });
  const stats = statsFrom(fit, calc);
  const name = text.slice(0, text.indexOf('\n'));
  if (!numbers(stats).every(Number.isFinite)) throw new Error(`${name}: a value is not a finite number`);
  if (!(stats.dps.total > 0 && stats.ehp > 0 && stats.speed > 0)) throw new Error(`${name}: no damage, tank or speed`);
  const missing = RESONANCES.find(([, id]) => !calc.ship.attributes.has(id));
  if (missing) throw new Error(`${name}: the ship has no ${missing[0]}`);
  const results: (ItemResult | undefined)[] = [calc.ship, calc.character, ...calc.items.flatMap((i) => [i, i.charge])];
  for (const result of results) for (const [id, { value }] of result?.attributes ?? []) if (value !== 0) unused.delete(id);
}
// The statistics show a missing attribute as 0, so it has to be found here.
if (unused.size > 0) throw new Error(`no check fit has a value for ${[...unused.values()].join(', ')}`);

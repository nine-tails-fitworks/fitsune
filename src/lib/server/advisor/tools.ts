// What the AI can do: look, calculate and ask for prices. Nothing here writes, no input names an account or a character,
// and what comes from strangers or from the player's account leaves only as names of the game data and numbers.
import type { Sde } from '@eveshipfit/sde-loader';
import { z } from 'zod';
import { jsonSchema, type Checked } from '../../advisor/answer.ts';
import type { Change } from '../../advisor/changes.ts';
import { ADVISOR_TEXTS } from '../../advisor/texts.ts';
import { catalogOf, placeOf } from '../../bench/catalog.ts';
import { ruleText } from '../../bench/texts.ts';
import { ACTIVITIES, SORTS, TANKS, type Filter } from '../../library/filter.ts';
import { coreOf, coverage, LEVELS } from '../../library/fly.ts';
import { costOf, wanted } from '../../market/parts.ts';
import { FITTING_ATTR } from '../../sim/attributes.ts';
import { FitImportError } from '../../sim/engine.ts';
import { strongestRepair, type FitStats, type MissingSkill } from '../../sim/stats.ts';
import { ownStock } from '../assets.ts';
import { texts } from '../../i18n.ts';
import type { Sql } from '../db.ts';
import { ReaderError, readFit, type ReadFit, type View } from '../fits/reader.ts';
import { ratsIn } from '../library/npcs.ts';
import { ownedTypes } from '../library/owned.ts';
import { factionNames, findPlace, pirates, regions } from '../library/places.ts';
import { SearchTooSlow, SearchWithoutTurn, searchLibrary } from '../library/search.ts';
import { pricesFor } from '../market/prices.ts';
import { places } from '../places.ts';
import type { Params } from './client.ts';

/** Per question. Tests change these. */
export const TOOL_LIMITS = { runs: 300, refs: 40, calls: 20, /** Fits of the AI that took too long. Each of them holds up everybody who opens a fit. */ slow: 2 };
/** All questions together leave the other connections for reading to the pages. */
const searches = places(1);
const TEXTS = texts({
  de: { /** The only name a trade place has for the AI. */ market: 'Markt 1' },
  en: { market: 'Market 1' },
});
const SHIP = 6;
const SIZES = ['small', 'medium', 'large', 'capital'] as const;
const SLOT_NAMES = ['high', 'medium', 'low', 'rig', 'subsystem', 'drone_bay', 'fighter_bay', 'implant', 'booster', 'charge'] as const;

/** `write`: the AI works. `wait`: it is overloaded. In all others Fitsune works. */
export type Stage = 'start' | 'search' | 'calculate' | 'prices' | 'write' | 'wait';
export type Kept = Checked & { /** `own`: the player's fit that the question is about. `earlier`: proposed before in the same talk. */ from: 'own' | 'earlier' | 'found' | 'made'; fit: ReadFit };
/** The work on one question. */
export type Desk = {
  sql: Sql;
  sde: Sde;
  accountId: string;
  pilot: View;
  /** The fit on the workbench that is worked on. Rules that it breaks already do not count, unless they are broken more. */
  draft?: ReadFit;
  /** The trade place whose prices count. */
  place: string;
  refs: Map<string, Kept>;
  /** Every name that a tool has given. */
  names: Set<string>;
  abyss: boolean;
  runs: number;
  /** Fits that took too long. */
  slow: number;
  /** Throws when the question has to end. */
  check(): void;
};

/** Goes to the AI, so it never repeats anything but its own words and the game data. */
export class ToolError extends Error {}

const name = z.string().min(1).max(100);
const amount = z.number().min(0).max(1_000_000_000_000).nullable();
const TOOL_LIST = {
  find_fits: tool(
    'search',
    'Searches real fits: they were seen on killmails of the last 60 days or in videos. Values are for the chosen pilot. The filters for dps, ehp, repair and speed compare values with all skills at V, and so does sort. Give null for every filter that the question does not need.',
    z.strictObject({
      ship: name.nullable().describe('Exact English name of the hull, such as Rifter.'),
      shipClass: name.nullable().describe('Class of ships such as Cruiser, Heavy Assault Cruiser, Battleship.'),
      activity: z.enum(ACTIVITIES).nullable().describe('How it was lost. npc is ratting.'),
      region: name.nullable().describe('English name of a region.'),
      faction: name.nullable().describe('Pirates that were hunted, such as Guristas.'),
      tier: z.int().min(0).max(6).nullable().describe('Tier of the Abyss, from 0 to 6.'),
      tank: z.enum(TANKS).nullable(),
      dps: amount.describe('At least.'),
      ehp: amount.describe('At least.'),
      repair: amount.describe('At least, EHP per second.'),
      speed: amount.describe('At least, m/s.'),
      price: amount.describe('At most, ISK, an estimate.'),
      flyable: z.boolean().describe('Only what the pilot has the skills for.'),
      ownedHull: z.boolean().describe('Only if the player owns the hull.'),
      ownedParts: z.boolean().describe('Only if the player owns every part.'),
      sort: z.enum(SORTS).describe('seen is how often it was lost, a sign that many fly it.'),
      limit: z.int().min(1).max(20),
    }),
    findFits,
    ({ sde }, { ship, shipClass, activity, region, faction, tier }) => {
      const { steps } = ADVISOR_TEXTS;
      return steps.fits([
        ship && shipNamed(sde, ship)?.name, shipClass && sde.group(classNamed(sde, shipClass)?.groupId ?? -1)?.name, tier === null ? activity && steps.activities[activity] : steps.tier(tier),
        region && findPlace(region)?.region.name, faction && factionNames.get(pirateNamed(faction) ?? 0),
      ]);
    },
  ),
  show_fit: tool('calculate', 'All parts and values of a fit.', z.strictObject({ ref: name }), async (desk, { ref }) => {
    const { fit } = kept(desk, ref);
    return { ref, ...facts(desk, ref), parts: partsOf(desk, fit), values: valuesOf(fit.stats) };
  }, (desk, { ref }) => ADVISOR_TEXTS.steps.look(shipIn(desk, ref))),
  find_parts: tool(
    'search',
    'Searches modules, rigs, charges, drones, implants and hulls by a part of their English name. At most 30.',
    z.strictObject({ text: name, slot: z.enum([...SLOT_NAMES, 'ship']).nullable(), size: z.enum(SIZES).nullable() }),
    async (desk, { text, slot, size }) => {
      const catalog = catalogOf(desk.sde);
      const ship = ({ typeId, name }: { typeId: number; name: string }) => ({ name: named(desk, name), shipClass: classOf(desk.sde, typeId) });
      if (slot === 'ship') return { ships: catalog.ships(text).slice(0, 30).map(ship) };
      return {
        parts: catalog.find(text, 30, slot ?? undefined, size ? SIZES.indexOf(size) + 1 : undefined).map(({ typeId, name, place, hardpoint }) => {
          const attributes = desk.sde.type(typeId)!.attributes;
          return { name: named(desk, name), slot: place, ...(hardpoint && { hardpoint }), cpu: attributes.get(FITTING_ATTR.cpu), powergrid: attributes.get(FITTING_ATTR.power) };
        }),
      };
    },
    ({ sde }, { text, slot }) => (slot === 'ship' ? ADVISOR_TEXTS.steps.ships(shipNamed(sde, text)?.name) : ADVISOR_TEXTS.steps.parts(partNamed(sde, text)?.name)),
  ),
  check_fit: tool(
    'calculate',
    'Calculates a changed or a new fit and gives it a new reference. Start from ref, or from an empty hull. Only a fit without brokenRules can be proposed. Modules go into free slots, so remove what is in the way in the same call.',
    z.strictObject({
      ref: name.nullable().describe('The fit to change, or null.'),
      hull: name.nullable().describe('The ship for a new fit, or null.'),
      changes: z
        .array(z.strictObject({ action: z.enum(['add', 'remove']), part: name.describe('Exact English name.'), charge: name.nullable().describe('What is loaded.'), quantity: z.int().min(1).max(100_000) }))
        .max(30),
    }),
    async (desk, { ref, hull, changes }) => {
      if ((ref === null) === (hull === null)) throw new ToolError('Give either ref or hull.');
      const text = ref === null ? `[${shipOf(desk, hull!).name}, New]` : kept(desk, ref).esf;
      const made = await calculate(desk, text, 'made', changes.map(({ action, part, charge, quantity }): Change => ({
        action, quantity, type: partOf(desk, part), charge: charge === null ? null : partOf(desk, charge),
      })));
      const { fit } = desk.refs.get(made)!;
      return { ref: made, ...facts(desk, made), values: valuesOf(fit.stats) };
    },
    ({ sde }, { hull, changes }) => {
      const { steps } = ADVISOR_TEXTS;
      const parts = (which: Change['action']) => changes.flatMap(({ action, part }) => (action === which ? (partNamed(sde, part)?.name ?? []) : []));
      return hull === null ? steps.change(parts('add'), parts('remove')) : steps.build(shipNamed(sde, hull)?.name, parts('add'));
    },
  ),
  price_and_stock: tool('prices', 'What a fit costs so many times, and which of its parts the player has none of.', z.strictObject({ ref: name, quantity: z.int().min(1).max(1000) }), priceAndStock, (desk, { ref }) => ADVISOR_TEXTS.steps.prices(shipIn(desk, ref))),
  place_facts: tool(
    'search',
    'What killmails say about the NPCs of a solar system, a region or a tier of the Abyss. Give exactly one of them.',
    z.strictObject({ system: name.nullable(), region: name.nullable(), tier: z.int().min(0).max(6).nullable() }),
    placeFacts,
    (_, { system, region, tier }) => {
      const { steps } = ADVISOR_TEXTS;
      if (tier !== null) return steps.abyss(tier);
      return steps.pirates(system === null ? region && findPlace(region)?.region.name : findPlace(system)?.system?.name);
    },
  ),
};

/** `says`: what the player reads while it runs. Everything the AI writes is looked up, and what the game does not know is left out: never its own words. */
function tool<T extends z.ZodType>(stage: Stage, description: string, input: T, run: (desk: Desk, input: z.output<T>) => Promise<object>, says: (desk: Desk, input: z.output<T>) => string) {
  return { stage, description, input, run: run as (desk: Desk, input: unknown) => Promise<object>, says: says as (desk: Desk, input: unknown) => string };
}
const toolNamed = (name: unknown) => (Object.hasOwn(TOOL_LIST, String(name)) ? TOOL_LIST[name as keyof typeof TOOL_LIST] : undefined);

// Some models take 16 parameters with a choice of types in strict tools, and find_fits has 12. Zod checks what comes anyway.
export const TOOLS: NonNullable<Params['tools']> = Object.entries(TOOL_LIST).map(([name, { description, input }]) => ({ name, description, input_schema: jsonSchema(input), ...(name !== 'find_fits' && { strict: true }) }));

/** Null for a call that is refused at once. */
export function stepOf(desk: Desk, name: unknown, input: unknown): { stage: Stage; text: string } | null {
  const tool = toolNamed(name);
  const parsed = tool?.input.safeParse(input);
  return tool && parsed?.success ? { stage: tool.stage, text: tool.says(desk, parsed.data) } : null;
}

/** Runs a tool. A mistake of the AI is an answer, too, so that it can do better. */
export async function runTool(desk: Desk, name: unknown, input: unknown): Promise<{ content: string; is_error?: true }> {
  const wrong = (message: string) => ({ content: JSON.stringify({ error: message }), is_error: true as const });
  const tool = toolNamed(name);
  if (!tool) return wrong(`There is no such tool. There are: ${Object.keys(TOOL_LIST).join(', ')}.`);
  const parsed = tool.input.safeParse(input);
  if (!parsed.success) return wrong(z.prettifyError(parsed.error));
  try {
    return { content: JSON.stringify(await tool.run(desk, parsed.data)) };
  } catch (error) {
    if (error instanceof ToolError) return wrong(error.message);
    if (error instanceof SearchTooSlow) return wrong('This search takes too long. Use more or other filters.');
    if (error instanceof SearchWithoutTurn || error instanceof ReaderError) return wrong('Too much is going on right now. Try it once more.');
    throw error;
  }
}

/** Calculates a fit for the pilot and gives its reference. */
export async function calculate(desk: Desk, text: string, from: Kept['from'], changes?: Change[]): Promise<string> {
  desk.check();
  if (changes && desk.slow >= TOOL_LIMITS.slow) throw new ToolError('No more fits can be made for this question. Answer with what there is.');
  if (desk.refs.size + desk.slow >= TOOL_LIMITS.refs || desk.runs >= TOOL_LIMITS.runs) throw new ToolError('No more fits can be calculated for this question. Answer with what there is.');
  desk.runs++;
  let fit: ReadFit;
  try {
    // For the library, so that the fit is called like its ship.
    fit = await readFit(text, desk.pilot, { library: true, ...(changes && { changes }) });
  } catch (error) {
    if (!(error instanceof FitImportError)) throw error;
    if (error.code === 'TIMEOUT') desk.slow++;
    // Its words are about the changes only when there are some.
    throw new ToolError(changes ? `This fit cannot be made: ${error.message}` : 'This fit cannot be read.');
  }
  const ref = `F${desk.refs.size + 1}`;
  desk.refs.set(ref, { esf: fit.esf, name: fit.name, violations: desk.draft ? newlyBroken(desk.draft, fit, desk.sde) : fit.sheet.violations, missingSkills: fit.stats.missingSkills, from, fit });
  return ref;
}

/** The broken rules of a fit that the one before keeps, or breaks less. */
function newlyBroken(before: ReadFit, fit: ReadFit, sde: Sde): string[] {
  type Rule = FitStats['violations'][number]['rule'];
  const over = (rule: Rule) => ('used' in rule && 'available' in rule ? rule.used - rule.available : 0);
  const kind = (rule: Rule) => JSON.stringify({ ...rule, used: 0, available: 0 });
  const allowed = new Map(before.stats.violations.map(({ rule }) => [kind(rule), over(rule)]));
  const known = new Set(before.sheet.violations);
  for (const { rule } of fit.stats.violations) {
    if (over(rule) > 0 && over(rule) <= (allowed.get(kind(rule)) ?? 0)) known.add(ruleText(rule, (id) => sde.type(id)?.name ?? '', (id) => sde.group(id)?.name ?? ''));
  }
  return fit.sheet.violations.filter((text) => !known.has(text));
}

async function findFits(desk: Desk, asked: { ship: string | null; shipClass: string | null; region: string | null; faction: string | null; tier: number | null; flyable: boolean; ownedHull: boolean; ownedParts: boolean; limit: number } & Pick<Filter, 'sort'> & { [name in 'activity' | 'tank' | 'dps' | 'ehp' | 'repair' | 'speed' | 'price']: NonNullable<Filter[name]> | null }) {
  const { sql, accountId, sde, pilot } = desk;
  const { ship, shipClass, region, faction, tier, flyable, ownedHull, ownedParts, sort, limit, ...plain } = asked;
  const group = shipClass === null ? undefined : classNamed(sde, shipClass);
  if (shipClass !== null && !group) throw new ToolError(`There is no class of ships with this name. There are: ${[...new Set(sde.typesInCategory(SHIP).filter(({ published }) => published).map(({ id }) => classOf(sde, id)))].join(', ')}.`);
  const place = region === null ? null : findPlace(region);
  if (region !== null && !place) throw new ToolError('There is no region with this name.');
  const pirate = faction === null ? undefined : pirateNamed(faction);
  if (faction !== null && pirate === undefined) throw new ToolError(`There are no such pirates. There are: ${[...pirates].map((id) => factionNames.get(id)).join(', ')}.`);
  const owned = ownedHull || ownedParts ? await stockOf(desk) : null;
  if ((ownedHull || ownedParts) && !owned) throw new ToolError('Nobody knows what the player owns. Search without ownedHull and ownedParts.');
  if (tier !== null || asked.activity === 'abyss') desk.abyss = true;
  // First, because a wrong name throws.
  const filter: Filter = {
    ...Object.fromEntries(Object.entries(plain).filter(([, value]) => value !== null)),
    ...(ship !== null && { ship: shipOf(desk, ship).id }),
    ...(group && { group: group.groupId }),
    ...(place && { region: place.region.id }),
    ...(pirate !== undefined && { faction: pirate }),
    ...(tier !== null && { tier }),
    ...(flyable && { fly: true }),
    ...(ownedHull && { hull: true }),
    ...(ownedParts && { owned: true }),
    sort,
  };
  if (!(await searches.take())) throw new SearchWithoutTurn();
  const { total, atLeast, hits } = await searchLibrary(sql, filter, { limit, ...(flyable && pilot.skills !== 'all5' && { skills: pilot.skills }), ...(owned && { owned }) }).finally(() => searches.leave());
  const fits = [];
  for (const hit of hits) {
    let ref: string;
    try {
      ref = await calculate(desk, hit.esf, 'found');
    } catch (error) {
      // The ones before it count. One that cannot be read is left out.
      if (error instanceof ToolError && desk.refs.size < TOOL_LIMITS.refs && desk.runs < TOOL_LIMITS.runs) continue;
      if (error instanceof ToolError && fits.length > 0) break;
      throw error;
    }
    const { fit } = desk.refs.get(ref)!;
    if (hit.tier !== null) named(desk, `T${hit.tier}`);
    fits.push({
      ref,
      ...facts(desk, ref),
      ...rounded(coreOf(fit.stats)),
      tank: hit.tank,
      losses: hit.seen,
      lastSeen: hit.lastSeen,
      activity: hit.activity,
      region: hit.region === null ? null : named(desk, regions.get(hit.region)?.name ?? ''),
      tier: hit.tier,
      estimatedPriceIsk: hit.price,
    });
  }
  return { found: total, ...(atLeast && { atLeast }), fits };
}

async function priceAndStock(desk: Desk, { ref, quantity }: { ref: string; quantity: number }) {
  const { fit } = kept(desk, ref);
  const positions = wanted(fit.parts.map((part) => ({ ...part, quantity: part.quantity * quantity })), false);
  const { places } = await pricesFor(
    desk.sql,
    { visitor: desk.accountId, signedIn: true },
    desk.accountId,
    [desk.place],
    positions.flatMap(({ type, quantity, unbuyable }) => (unbuyable ? [] : [{ type, quantity }])),
  );
  const { items, why, pending } = places[0]!;
  const offers = new Map(items.map(({ type, ...offer }) => [type, offer]));
  const cost = costOf(positions, ({ type }) => ({ offer: offers.get(type)!, at: null, why, again: pending }));
  const namesOf = (rows: typeof cost.rows) => rows.map(({ type }) => typeName(desk, type));
  const owned = await stockOf(desk);
  const stock = owned && coverage(positions, owned);
  return {
    ref,
    quantity,
    market: TEXTS.market,
    // Nothing known is not the same as free.
    totalIsk: cost.priced > 0 ? cost.total : null,
    // With too few of a part its price is a guess, and no lower limit any more.
    ...(cost.about ? { estimated: true } : cost.atLeast && { atLeast: true }),
    notEnoughOnMarket: namesOf(cost.rows.filter(({ answer }) => answer?.offer.state === 'none' || answer?.offer.state === 'partial')),
    priceUnknown: namesOf(cost.rows.filter(({ answer, unbuyable }) => unbuyable || answer?.offer.state === 'unknown')),
    // Only what the player has none of: with "not enough" the AI could work out the amount.
    stock: stock ? { missing: stock.missing.filter(({ type }) => !owned.get(type)).map(({ type }) => typeName(desk, type)) } : 'unknown',
  };
}

async function placeFacts(desk: Desk, asked: { system: string | null; region: string | null; tier: number | null }) {
  const { system, region, tier } = asked;
  if ([system, region, tier].filter((one) => one !== null).length !== 1) throw new ToolError('Give exactly one of system, region and tier.');
  if (tier !== null) {
    desk.abyss = true;
    named(desk, `T${tier}`);
    return {
      tier,
      ...ratFacts(desk, await ratsIn(desk.sql, { tier })),
      notKnown: ['which rooms and which enemies come', 'how often a run succeeds: killmails show only losses', 'the weather of the filament'],
    };
  }
  const place = findPlace((system ?? region)!);
  if (!place || (system !== null && !place.system)) throw new ToolError(`There is no ${system === null ? 'region' : 'solar system'} with this name.`);
  return {
    ...(place.system && { system: named(desk, place.system.name), security: place.system.security }),
    region: named(desk, place.region.name),
    // Killmails of one system are too few, so the region speaks for it.
    ...ratFacts(desk, await ratsIn(desk.sql, { regionId: place.region.id })),
  };
}

function ratFacts(desk: Desk, rats: Awaited<ReturnType<typeof ratsIn>>) {
  if (!rats) return { killmails: null, note: 'Too few killmails in the last 60 days to say anything about the NPCs.' };
  return {
    killmails: rats.kills,
    npcs: rats.profiles.map(({ faction, share, deals, resist }) => ({
      faction: faction && named(desk, faction), sharePercent: percent(share), dealsPercent: shares(deals), resistsPercent: shares(resist),
    })),
  };
}

async function stockOf({ sql, accountId }: Desk): Promise<Map<number, number> | null> {
  return (await ownStock(sql, accountId, [], false)).at ? ownedTypes(sql, accountId, { fitted: false }) : null;
}

const same = (a: string, b: string) => a.toLowerCase() === b.trim().toLowerCase();
const classOf = (sde: Sde, typeId: number) => sde.group(sde.type(typeId)?.groupId ?? 0)?.name ?? '';
/** Any ship of this class. */
const classNamed = (sde: Sde, name: string) => sde.typesInCategory(SHIP).find((type) => type.published && same(classOf(sde, type.id), name));
const pirateNamed = (name: string) => [...pirates].find((id) => factionNames.get(id)!.toLowerCase().includes(name.toLowerCase()));
const shipNamed = (sde: Sde, name: string) => catalogOf(sde).ships(name).find((one) => same(one.name, name));
function partNamed(sde: Sde, name: string) {
  const type = sde.typeByName(name.trim());
  return type?.published && (type.marketGroupId !== undefined || placeOf(type)) ? type : undefined;
}
/** The ship of a fit, by its reference. The game data has a type and a group with the id 0. */
const shipIn = ({ sde, refs }: Desk, ref: string) => sde.type(refs.get(ref)?.fit.shipTypeId ?? -1)?.name;

/** Remembers a name of the game data that the AI has got: it may use its digits. */
function named(desk: Desk, name: string): string {
  desk.names.add(name);
  return name;
}
const typeName = (desk: Desk, typeId: number) => named(desk, desk.sde.type(typeId)?.name ?? 'Unknown');

function kept({ refs }: Desk, ref: string): Kept {
  const fit = refs.get(ref);
  if (!fit) throw new ToolError(`There is no fit with this reference. There are: ${[...refs.keys()].join(', ') || 'none yet'}.`);
  return fit;
}

function shipOf(desk: Desk, name: string): { id: number; name: string } {
  const near = catalogOf(desk.sde).ships(name);
  const ship = near.find((one) => same(one.name, name));
  if (!ship) throw new ToolError(`There is no such ship. ${near.length > 0 ? `Near: ${near.slice(0, 10).map(({ name }) => named(desk, name)).join(', ')}.` : 'Use find_parts with the slot ship.'}`);
  return { id: ship.typeId, name: ship.name };
}

function partOf(desk: Desk, name: string): number {
  const catalog = catalogOf(desk.sde);
  const type = partNamed(desk.sde, name);
  if (type) return type.id;
  const near = catalog.find(name, 10);
  const part = near.find((one) => same(one.name, name));
  if (part) return part.typeId;
  throw new ToolError(`There is no part with exactly this name: ${name}. ${near.length > 0 ? `Near: ${near.map(({ name }) => named(desk, name)).join(', ')}.` : 'Use find_parts.'}`);
}

/** What every tool says about a fit. */
function facts(desk: Desk, ref: string) {
  const { fit, violations } = kept(desk, ref);
  return { ship: typeName(desk, fit.shipTypeId), missingSkills: skillsOf(desk, fit.stats.missingSkills), brokenRules: violations, ...(fit.library!.mutated && { note: 'Has mutated modules whose real values nobody knows. They are calculated like an ordinary module they can be made from.' }) };
}

/** Never the level that the pilot has: that is a part of the list of skills. */
const skillsOf = (desk: Desk, missing: MissingSkill[]) => missing.map(({ typeId, required }) => `${typeName(desk, typeId)} ${LEVELS[required]}`);

function partsOf(desk: Desk, { sheet: { racks, holds } }: ReadFit) {
  const parts = new Map<string, { slot: string; part: string; charge?: string; state: string; quantity: number }>();
  const all = [...racks.map(({ rack, slots }) => ({ slot: rack as string, found: slots.flatMap(({ part }) => part ?? []) })), ...holds.map(({ place, parts }) => ({ slot: place as string, found: parts }))];
  for (const { slot, found } of all) {
    for (const { name, charge, state, quantity } of found) {
      const key = [slot, name, charge, state].join('|');
      const known = parts.get(key) ?? { slot, part: named(desk, name), ...(charge && { charge: named(desk, charge) }), state, quantity: 0 };
      known.quantity += quantity;
      parts.set(key, known);
    }
  }
  return [...parts.values()];
}

const round = (value: number) => Math.round(value * 10) / 10;
const percent = (share: number) => Math.round(share * 100);
const shares = ({ em, thermal, kinetic, explosive }: { em: number; thermal: number; kinetic: number; explosive: number }) => ({ em: percent(em), thermal: percent(thermal), kinetic: percent(kinetic), explosive: percent(explosive) });
const rounded = <T extends Record<string, number | boolean>>(values: T) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'number' ? round(value) : value]));

function valuesOf(stats: FitStats) {
  const { dps, volley, capacitor, targeting, drones, resources, remote } = stats;
  const total = Object.values(dps.byType).reduce((sum, value) => sum + value, 0);
  const layer = ({ hp, ehp, resist }: FitStats['shield']) => ({ hp: round(hp), ehp: round(ehp), resistsPercent: shares(resist) });
  const load = ({ used, total }: { used: number; total: number }) => ({ used: round(used), total: round(total) });
  return {
    ...rounded(coreOf(stats)),
    repairedBy: strongestRepair(stats),
    dpsWithReload: round(dps.withReload),
    volley: round(volley.total),
    ...(total > 0 && { damagePercent: shares({ em: dps.byType.em / total, thermal: dps.byType.thermal / total, kinetic: dps.byType.kinetic / total, explosive: dps.byType.explosive / total }) }),
    shield: layer(stats.shield),
    armor: layer(stats.armor),
    hull: layer(stats.hull),
    capacitor: capacitor.stable ? { stableAtPercent: round(capacitor.stablePercent ?? 0) } : { lastsSeconds: round(capacitor.lastsSeconds ?? 0) },
    alignSeconds: round(stats.alignTime),
    warpAuPerSecond: round(stats.warpSpeed),
    signature: round(stats.signature),
    targetingRangeKm: round(targeting.range / 1000),
    droneRangeKm: round(drones.range / 1000),
    remoteRepair: { shield: round(remote.shield), armor: round(remote.armor) },
    cpu: load(resources.cpu),
    powergrid: load(resources.powergrid),
    calibration: load(resources.calibration),
    droneBay: load(resources.droneBay),
    droneBandwidth: load(resources.droneBandwidth),
  };
}

<!-- Several fits together: what they can do. Everything is calculated in the browser, nothing is stored on the server. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { replaceState } from '$app/navigation';
  import { loadPilot } from '../../lib/bench/bench.svelte.ts';
  import { costs } from '../../lib/bench/costs.svelte.ts';
  import { nameOf as storageName } from '../../lib/bench/draft.ts';
  import { setCharge } from '../../lib/bench/edit.ts';
  import { withoutValues } from '../../lib/bench/sheet.ts';
  import { importProblem, missingItems, oneDrive, TEXTS } from '../../lib/bench/texts.ts';
  import Costs from '../../lib/bench/ui/Costs.svelte';
  import EngineStatus from '../../lib/bench/ui/EngineStatus.svelte';
  import { costPerShip, fleetParts, shipParts } from '../../lib/fleet/costs.ts';
  import { FLEET_KEY, loadFleet, saveFleet, type Kept } from '../../lib/fleet/draft.ts';
  import { calculateFleet, MOST_KINDS, repairsOthers, type Ship } from '../../lib/fleet/fleet.ts';
  import type { RoleName } from '../../lib/fleet/roles.ts';
  import { FLEET_TEXTS } from '../../lib/fleet/texts.ts';
  import Boosts from '../../lib/fleet/ui/Boosts.svelte';
  import Damage from '../../lib/fleet/ui/Damage.svelte';
  import Missing from '../../lib/fleet/ui/Missing.svelte';
  import Repair from '../../lib/fleet/ui/Repair.svelte';
  import Ships from '../../lib/fleet/ui/Ships.svelte';
  import Values from '../../lib/fleet/ui/Values.svelte';
  import { leftOut, nameOf, type Pilots, type Result, type Row } from '../../lib/fleet/view.ts';
  import { importAnyLanguage, type Engine } from '../../lib/sim/engine.browser.ts';
  import { calculateFit, exportEsf, FitImportError, withImplants, type Fit } from '../../lib/sim/engine.ts';
  import { allSkills } from '../../lib/sim/skills.ts';
  import { statsFrom } from '../../lib/sim/stats.ts';

  /** `note`: what there is to say about a doctrine, instead of the words for a tag. */
  type Tagged = { tag: string; all: number; fits: { name: string; esf: string; role?: RoleName; count?: number }[]; note?: string | null };
  let {
    data,
  }: { data: { gameData: string | null; login: string | null; stamp: string; characters: { id: number; name: string }[]; tagged: Tagged | null } } = $props();

  const texts = FLEET_TEXTS;
  let engine = $state.raw<Engine | null>(null);
  let rows = $state.raw<Row[]>([]);
  let keys = 0;
  let loading = $state(false);
  /** What is worth saying about the draft. */
  let notes = $state.raw<string[]>([]);
  let blocked = $state(false);
  let otherTab = $state(false);
  /** Fits of a tag that would replace the fleet that is here. */
  let offered = $state.raw<Tagged | null>(null);
  let incoming = $state<keyof typeof FLEET_TEXTS.values.profiles>('mixed');

  /** So that reading many fits never holds up the page. */
  const pause = () => new Promise((resolve) => setTimeout(resolve));

  let isFirst = true;
  $effect(() => {
    if (!engine || !isFirst) return;
    isFirst = false;
    untrack(() => void begin());
  });
  async function begin() {
    const { tagged } = data;
    // A reload shows what has become of it since.
    if (tagged) replaceState('/flotte', {});
    const draft = loadFleet();
    if (draft === 'damaged') notes = [texts.draft.damaged];
    const kept = Array.isArray(draft) ? draft : [];
    if (tagged && kept.length === 0) return take(tagged);
    await show(kept);
    if (tagged) offered = tagged;
  }
  async function show(kept: (Pick<Kept, 'esf' | 'name'> & Partial<Kept>)[]) {
    loading = true;
    const read: Row[] = [];
    for (const one of kept) {
      read.push(await rowOf(one));
      await pause();
    }
    rows = read;
    loading = false;
  }
  async function take(tagged: Tagged) {
    offered = null;
    notes = tagged.note ? [tagged.note] : tagged.all === 0 ? [texts.tag.none(tagged.tag)] : tagged.all > tagged.fits.length ? [texts.tag.more(tagged.tag, tagged.all)] : [];
    if (tagged.fits.length === 0) return;
    await show(tagged.fits);
    keep();
  }

  /** A text that cannot be read stays in the list with its reason: no sum may leave it out without a word. */
  async function rowOf({ esf, name, role, count = 1, pilot, missing = '' }: Pick<Kept, 'esf' | 'name'> & Partial<Kept>): Promise<Row> {
    const row = { key: keys++, esf, name, role: role ?? ('other' as const), count, pilot: ownPilot(pilot), missing };
    try {
      const imported = await importAnyLanguage(esf, engine!.version);
      return { ...row, ...about(imported, name, role), missing: missing || missingOf(imported), problem: null };
    } catch (error) {
      return { ...row, hull: null, fit: null, problem: problemOf(error) };
    }
  }
  /** The character may have gone since. */
  const ownPilot = (pilot?: number) => (data.characters.some(({ id }) => id === pilot) ? pilot! : null);
  function about({ fit }: { fit: Fit }, name: string, role?: RoleName) {
    const typeId = fit.ship.type_id;
    const assumed = withoutValues(fit, engine!.sde);
    return { ...(assumed.length > 0 && { assumed: TEXTS.values.withoutValues(assumed).strong }), fit, name: name || (fit.name ?? ''), hull: { typeId, name: engine!.sde.type(typeId)?.name ?? '' }, role: role ?? guess(fit) };
  }
  const missingOf = ({ missing, stopped }: Awaited<ReturnType<typeof importAnyLanguage>>) => [missingItems(missing).trim(), oneDrive(stopped, engine!.sde)].filter(Boolean).join(' ');
  function problemOf(error: unknown): string {
    if (error instanceof FitImportError) return importProblem(error);
    console.error(error);
    return texts.ships.failed;
  }
  /** What the ship is there for, until somebody says something else. */
  function guess(fit: Fit): RoleName {
    const calc = calculateFit(fit);
    if (calc.items.some(repairsOthers)) return 'logistics';
    if (calc.outgoing?.buffs?.length) return 'boost';
    return statsFrom(fit, calc).dps.total > 0 ? 'damage' : 'other';
  }

  async function add(source: () => Promise<{ esf: string; name?: string }>): Promise<string | null> {
    try {
      const { esf: text, name } = await source();
      const imported = await importAnyLanguage(text, engine!.version);
      const own = about(imported, name ?? '');
      let esf = '';
      try {
        esf = exportEsf(imported.fit);
      } catch {
        notes = [texts.draft.notWritable(nameOf(own))];
      }
      if (rows.length >= MOST_KINDS) return texts.ships.full;
      change([...rows, { key: keys++, esf, count: 1, pilot: null, problem: null, missing: missingOf(imported), ...own }]);
      return null;
    } catch (error) {
      return problemOf(error);
    }
  }
  /** Only here: a stored fit stays as it is. */
  function load(row: Row, indexes: number[], typeId: number | null) {
    const fit = setCharge(row.fit!, indexes, typeId);
    let { esf } = row;
    try {
      esf = exportEsf(fit);
    } catch {
      notes = [texts.draft.notWritable(nameOf(row))];
      esf = '';
    }
    change(rows.map((one) => (one.key === row.key ? { ...one, fit, esf } : one)));
  }
  function change(next: Row[]) {
    rows = next;
    keep();
  }
  function keep() {
    otherTab = false;
    const ships = rows.filter(({ esf }) => esf !== '').map(({ esf, name, role, count, pilot, missing }): Kept => ({ esf, name, role, count, ...(pilot !== null && { pilot }), ...(missing && { missing }) }));
    blocked = !saveFleet(ships, data.login);
  }
  function onstorage({ key }: StorageEvent) {
    if (key === storageName(FLEET_KEY)) otherTab = true;
  }
  async function takeOther() {
    otherTab = false;
    const draft = loadFleet();
    await show(Array.isArray(draft) ? draft : []);
  }

  let pilots = $state.raw<Pilots>({});
  const wantedPilots = $derived([...new Set(rows.flatMap(({ pilot }) => pilot ?? []))].join());
  $effect(() => {
    // Also when a sync has brought newer skills.
    void data.stamp;
    for (const id of wantedPilots.split(',').filter(Boolean)) {
      loadPilot(id).then(
        (pilot) => (pilots = { ...pilots, [id]: pilot }),
        (error: unknown) => {
          console.error(error);
          // Older skills are better than none.
          if (!pilots[Number(id)]) pilots = { ...pilots, [id]: 'failed' };
        },
      );
    }
  });

  let result = $state.raw<Result | null>(null);
  let failed = $state(false);
  // Each profile in a turn of its own, so that the page stays quick with many ships.
  $effect(() => {
    if (!engine) return;
    const { sde } = engine;
    const [all4, all5] = [allSkills(sde, 4), allSkills(sde, 5)];
    const read = rows.filter(({ fit }) => fit !== null);
    const unread = rows.filter(({ fit }) => fit === null);
    const ships = read.map(({ fit, name, role, count, pilot }): Ship => {
      const own = pilot === null ? null : pilots[pilot];
      if (!own || own === 'failed') return { fit: fit!, name, role, count, skills: null };
      return { fit: withImplants(fit!, own.implants, sde), name, role, count, skills: own.skills };
    });
    const options = incoming === 'mixed' ? {} : { incoming: { [incoming]: 1 } };
    failed = false;
    let timer = setTimeout(() => {
      try {
        const five = calculateFleet(ships, all5, all5, options);
        timer = setTimeout(() => {
          try {
            result = { rows: read, ships, unread, five, four: calculateFleet(ships, all4, all5, options) };
          } catch (error) {
            giveUp(error);
          }
        });
      } catch (error) {
        giveUp(error);
      }
    });
    return () => clearTimeout(timer);
  });
  function giveUp(error: unknown) {
    console.error(error);
    [failed, result] = [true, null];
  }

  $effect(() => costs.start());
  const parts = $derived(result && engine && shipParts(result.five, engine.sde, result.rows));
  $effect(() => {
    const all = parts && result && result.ships.length > 0 ? fleetParts(parts, result.ships) : null;
    untrack(() => costs.show(all && all.length > 0 ? all : null, true));
  });
  const prices = $derived(
    new Map((result?.rows ?? []).map((row, i) => [row.key, parts?.[i] && costs.whole ? costPerShip(parts[i]!, costs.whole, costs.withWorn) : null] as const)),
  );
  const anyShip = $derived(result !== null && result.five.ships.some((one) => one !== null));
  const without = $derived(result ? leftOut(result) : []);
</script>

<svelte:head>
  <title>{texts.title} – Fitsune</title>
</svelte:head>
<svelte:window {onstorage} />

<div class="top"><h1>{texts.title}</h1></div>
<noscript><p>{texts.noScript}</p></noscript>
<EngineStatus version={data.gameData} bind:engine />

{#if engine}
  <div role="status">
    {#each notes as note (note)}<p>{note}</p>{/each}
    {#if blocked}<p>{texts.draft.blocked}</p>{/if}
    {#if failed}<p>{texts.ships.failed}</p>{/if}
    {#if otherTab}<p>{texts.draft.otherTab} <button type="button" onclick={takeOther}>{texts.draft.take}</button></p>{/if}
    {#if offered}
      {const tagged = $derived(offered)}
      <p>
        {tagged.all === 0 ? (tagged.note ?? texts.tag.none(tagged.tag)) : texts.tag.replace(tagged.tag, tagged.fits.length)}
        {#if tagged.all > 0}<button type="button" onclick={() => take(tagged)}>{texts.tag.yes(tagged.tag)}</button>{/if}
        <button type="button" onclick={() => (offered = null)}>{texts.tag.no}</button>
      </p>
    {/if}
  </div>
  {#if loading}
    <p>{texts.loading}</p>
  {:else}
    {#if rows.length === 0}<p>{data.login === null ? texts.introGuest : texts.intro}</p>{/if}
    <div class={['fleet', { empty: !anyShip }]}>
      <div class="ships">
        <Ships {rows} {result} {prices} whole={costs.useStock && costs.stock !== null} characters={data.characters} {pilots} hasFits={data.login !== null} sde={engine.sde} onchange={change} onload={load} onadd={add} />
      </div>
      {#if result && anyShip}
        <div class="values">
          <Values {result} bind:incoming groupOf={(id) => engine!.sde.type(id)?.groupId} />
          <Damage {result} sde={engine.sde} version={engine.version} hasFits={data.login !== null} />
        </div>
        <div class="more">
          <Repair {result} />
          <Boosts {result} sde={engine.sde} />
          <div>
            <Costs {costs} sde={engine.sde} />
            {#if without.length > 0}<p><strong>{texts.without(without)}</strong></p>{/if}
          </div>
        </div>
      {/if}
    </div>
  {/if}
{/if}
<!-- Without the engine too: it says what this page is not. -->
<div class="missing"><Missing /></div>

<style>
  .fleet {
    display: grid;
    gap: 10px;
  }

  .fleet > div {
    min-width: 0;
  }

  .values,
  .more {
    display: grid;
    gap: 10px;
    align-content: start;
  }

  .more {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
    align-items: start;
  }

  .more > :global(*) {
    min-width: 0;
  }

  .missing {
    margin-top: 10px;
  }

  @media (min-width: 1100px) {
    .fleet:not(.empty) {
      grid-template-columns: minmax(0, 9fr) minmax(0, 11fr);
    }

    .more {
      grid-column: 1 / -1;
    }
  }

  @media (min-width: 1700px) {
    .values {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .fleet:not(.empty) {
      grid-template-columns: minmax(0, 6fr) minmax(0, 13fr);
    }
  }
</style>

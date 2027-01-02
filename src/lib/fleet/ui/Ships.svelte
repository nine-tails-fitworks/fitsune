<!-- The ships of the fleet: how many, in which role, with whose skills, and how to add one. -->
<script lang="ts">
  import type { Sde } from '@eveshipfit/sde-loader';
  import { tick } from 'svelte';
  import ShipImage from '../../art/ShipImage.svelte';
  import type { OwnFit } from '../../bench/aim.svelte.ts';
  import { catalogOf } from '../../bench/catalog.ts';
  import { number, numberIn, type Sum } from '../../bench/format.ts';
  import { TEXTS } from '../../bench/texts.ts';
  import { ammoGroups, type AmmoGroup } from '../ammo.ts';
  import { MOST_KINDS, MOST_SHIPS } from '../fleet.ts';
  import { ROLES, type RoleName } from '../roles.ts';
  import { FLEET_TEXTS } from '../texts.ts';
  import { nameOf, type Pilots, type Result, type Row } from '../view.ts';

  let {
    rows,
    result,
    prices,
    whole,
    characters,
    pilots,
    hasFits,
    sde,
    onchange,
    onload,
    onadd,
  }: {
    rows: Row[];
    result: Result | null;
    /** By the key of the row. */
    prices: Map<number, Sum | null>;
    /** The own stock is taken off the costs, but not off these prices. */
    whole: boolean;
    characters: { id: number; name: string }[];
    pilots: Pilots;
    /** Somebody is logged in. */
    hasFits: boolean;
    sde: Sde;
    onchange: (rows: Row[]) => void;
    /** Null unloads. */
    onload: (row: Row, indexes: number[], typeId: number | null) => void;
    /** Gives what has gone wrong, null when the ship is there. */
    onadd: (source: () => Promise<{ esf: string; name?: string }>) => Promise<string | null>;
  } = $props();

  const texts = FLEET_TEXTS.ships;
  const id = $props.id();
  let heading: HTMLElement;
  let text = $state('');
  let picked = $state('');
  let fits = $state.raw<OwnFit[] | null>(null);
  let listFailed = $state(false);
  let reading = $state(false);
  let problem = $state('');
  let said = $state('');
  let wrong = $state<number | null>(null);

  const all = $derived(rows.reduce((sum, { count }) => sum + count, 0));
  const full = $derived(rows.length >= MOST_KINDS || all >= MOST_SHIPS);
  const change = (key: number, with_: Partial<Row>) => onchange(rows.map((row) => (row.key === key ? { ...row, ...with_ } : row)));

  function setCount(row: Row, input: HTMLInputElement) {
    const count = numberIn(input.value);
    const right = Number.isInteger(count) && count > 0 && all - row.count + count <= MOST_SHIPS;
    wrong = right ? null : row.key;
    if (right) change(row.key, { count });
    else input.value = String(row.count);
  }
  async function remove(row: Row) {
    onchange(rows.filter(({ key }) => key !== row.key));
    [said, problem] = [texts.removed(nameOf(row)), ''];
    await tick();
    // Its button is gone.
    heading.focus({ preventScroll: true });
  }

  /** The rows whose ammunition is unfolded. Only for them the sorts are looked up. */
  let unfolded = $state<Record<number, boolean>>({});
  const KINDS = ['t1', 'faction', 't2'] as const;
  function sortsFor({ module, charge }: AmmoGroup) {
    const sorts = catalogOf(sde).chargesFor(module);
    return { sorts, odd: charge && !sorts.some(({ typeId }) => typeId === charge.typeId) ? charge : null };
  }
  async function load(row: Row, { indexes, label, charge }: AmmoGroup, select: HTMLSelectElement) {
    const summary = select.closest('details')!.querySelector('summary')!;
    const typeId = Number(select.value) || null;
    [said, problem] = [typeId === null ? TEXTS.ammo.out(charge!.name, label) : TEXTS.ammo.put(select.selectedOptions[0]!.text, label), ''];
    onload(row, indexes, typeId);
    await tick();
    // Loaded like the others it is one group with them, and its choice is gone.
    if (!select.isConnected) summary.focus({ preventScroll: true });
  }

  $effect(() => {
    if (hasFits) void loadList();
  });
  async function loadList() {
    try {
      fits = (await loaded('/ziel')) as OwnFit[];
      listFailed = false;
    } catch (error) {
      console.error(error);
      listFailed = true;
    }
  }
  async function loaded(path: string): Promise<unknown> {
    // A session that has ended answers with a redirect.
    const response = await fetch(path, { redirect: 'error', headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`${path} did not load: ${response.status}`);
    return response.json();
  }
  async function add(source: Parameters<typeof onadd>[0], done: () => void) {
    if (reading) return;
    [reading, problem, said] = [true, '', ''];
    const before = rows.length;
    problem = (await onadd(source)) ?? '';
    reading = false;
    if (rows.length === before) return;
    said = texts.added(nameOf(rows.at(-1)!));
    done();
  }

  const valuesOf = (row: Row) => {
    const at = result?.rows.findIndex(({ key }) => key === row.key) ?? -1;
    return at < 0 ? null : { one: result!.five.ships[at] ?? null, skills: result!.ships[at]!.skills ? FLEET_TEXTS.own : FLEET_TEXTS.profiles.five, reason: result!.five.notCalculated.find(({ ship }) => ship === at)?.reason };
  };
  const pilotText = ({ pilot }: Row) => {
    if (pilot === null) return null;
    const known = pilots[pilot];
    return known === undefined ? texts.pilotLoads : known === null ? texts.pilotNone : known === 'failed' ? texts.pilotFailed : texts.pilotUsed;
  };
</script>

<section aria-labelledby="{id}-title">
  <div class="top">
    <h2 id="{id}-title" tabindex="-1" bind:this={heading}>{texts.title}</h2>
    {#if rows.length > 0}<p>{texts.total(all, rows.length)}</p>{/if}
  </div>
  {#if rows.length > 0}
    <ul>
      {#each rows as row (row.key)}
        {const name = $derived(nameOf(row))}
        {const values = $derived(valuesOf(row))}
        {const price = $derived(prices.get(row.key))}
        <li class={{ out: row.problem !== null || values?.reason !== undefined }}>
          <div class="picture">{#if row.hull}<ShipImage typeId={row.hull.typeId} name={row.hull.name} size={128} />{/if}</div>
          <input
            class="count"
            inputmode="numeric"
            autocomplete="off"
            aria-label={texts.count(name)}
            aria-invalid={wrong === row.key || undefined}
            aria-describedby={wrong === row.key ? `${id}-wrong` : undefined}
            value={row.count}
            onchange={(event) => setCount(row, event.currentTarget)}
          />
          <div class="about">
            <b>{name}</b>
            <span>
              {#if row.problem !== null || values?.reason !== undefined}
                <strong>{texts.notCalculated}</strong> {row.problem ?? values?.reason}
              {:else if values?.one}
                {texts.values(values.skills, number(values.one.stats.dps.total), number(values.one.stats.ehp))}{#if price}{' '}· {texts.each(price, whole)}{/if}
              {/if}
            </span>
          </div>
          <select class="role" aria-label={texts.role(name)} value={row.role} onchange={(event) => change(row.key, { role: event.currentTarget.value as RoleName })}>
            {#each Object.entries(ROLES) as [role, label] (role)}<option value={role}>{label}</option>{/each}
          </select>
          <button type="button" class="danger" aria-label={texts.removeOne(name)} title={texts.remove} onclick={() => remove(row)}><span aria-hidden="true">✕</span></button>
          {#if characters.length > 0}
            <select class="pilot" aria-label={texts.pilot(name)} value={row.pilot === null ? '' : String(row.pilot)} onchange={(event) => change(row.key, { pilot: Number(event.currentTarget.value) || null })}>
              <option value="">{texts.profile}</option>
              {#each characters as character (character.id)}<option value={String(character.id)}>{character.name}</option>{/each}
            </select>
          {/if}
          {#if row.fit}
            {const groups = $derived(ammoGroups(row.fit, sde))}
            {#if groups.length > 0}
              <details class="ammo" bind:open={() => unfolded[row.key] ?? false, (open) => (unfolded[row.key] = open)}>
                <summary>{texts.ammo}<span class="hidden">{texts.ammoOf(name)}</span>: {[...new Set(groups.map(({ charge }) => charge?.name ?? texts.ammoEmpty))].join(', ')}</summary>
                {#if unfolded[row.key]}
                  {#each groups as group (group.indexes[0])}
                    {const { sorts, odd } = $derived(sortsFor(group))}
                    <label>
                      <span>{group.label}<span class="hidden">{texts.ammoOf(name)}</span></span>
                      <select value={String(group.charge?.typeId ?? '')} onchange={(event) => load(row, group, event.currentTarget)}>
                        <option value="">{texts.ammoEmpty}</option>
                        {#if odd}<option value={String(odd.typeId)}>{odd.name}</option>{/if}
                        {#each KINDS as kind (kind)}
                          {const some = $derived(sorts.filter((sort) => sort.kind === kind))}
                          {#if some.length > 0}
                            <optgroup label={TEXTS.ammo.kinds[kind]}>{#each some as { typeId, name } (typeId)}<option value={String(typeId)}>{name}</option>{/each}</optgroup>
                          {/if}
                        {/each}
                      </select>
                    </label>
                  {/each}
                  <p>{texts.ammoNote}</p>
                {/if}
              </details>
            {/if}
          {/if}
          {#if wrong === row.key}<p role="alert" id="{id}-wrong">{texts.badCount}</p>{/if}
          {#if pilotText(row)}<p>{pilotText(row)}</p>{/if}
          {#if row.missing}<p><strong>{row.missing}</strong></p>{/if}
          {#if row.assumed}<p>{row.assumed}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  <p role="status">{reading ? FLEET_TEXTS.loading : said}</p>
  {#if full}
    <p>{texts.full}</p>
  {:else}
    <h3>{texts.add}</h3>
    <div class="add">
      {#if hasFits}
        <div>
          {#if listFailed}
            <p>{texts.listFailed} <button type="button" onclick={loadList}>{TEXTS.engine.retry}</button></p>
          {:else if fits?.length === 0}
            <p>{texts.noFits}</p>
          {:else}
            <label>
              {texts.own}
              <select
                bind:value={picked}
                onchange={() => picked && void add(async () => (await loaded(`/ziel/${picked}`)) as { esf: string; name: string }, () => {}).then(() => (picked = ''))}
              >
                <option value="">{texts.choose}</option>
                {#each fits ?? [] as { id, name, ship } (id)}<option value={id}>{name} ({ship})</option>{/each}
              </select>
            </label>
          {/if}
        </div>
      {/if}
      <form onsubmit={(event) => (event.preventDefault(), void add(async () => ({ esf: text }), () => (text = '')))}>
        <label>{texts.paste}<textarea rows="3" required bind:value={text}></textarea></label>
        <button>{texts.pasteButton}</button>
      </form>
    </div>
  {/if}
  <p class="wrong" role="alert">{problem}</p>
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .top {
    justify-content: space-between;
    margin: 0 0 4px;
  }

  h2:focus {
    outline: none;
  }

  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 48px 64px minmax(0, 1fr) 130px 44px;
    gap: 4px 8px;
    align-items: center;
    padding: 4px 6px;
    background: var(--wall);
    border-radius: calc(8px * var(--round));
  }

  .out {
    border-left: 5px solid var(--coral);
  }

  .about {
    display: grid;
    line-height: 1.2;
  }

  .about span {
    font-size: 15px;
    font-variant-numeric: tabular-nums;
  }

  .count {
    width: 100%;
    padding-inline: 8px;
    font-weight: 700;
    text-align: end;
  }

  select {
    width: 100%;
    min-width: 0;
    padding-inline: 8px;
  }

  li button {
    width: 44px;
    padding: 0;
  }

  .pilot {
    grid-column: 3 / -1;
  }

  li p,
  .ammo {
    grid-column: 1 / -1;
  }

  .ammo summary {
    overflow: hidden;
    font-size: 15px;
    line-height: 44px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ammo label {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 4px 8px;
    align-items: center;
    margin-bottom: 4px;
    font-size: 15px;
    line-height: 1.2;
  }

  p {
    margin: 4px 0 0;
    font-size: 15px;
    line-height: 1.25;
  }

  p:empty {
    margin: 0;
  }

  h3 {
    margin-top: 8px;
  }

  .add {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
    gap: 8px 16px;
  }

  .add label {
    display: block;
    font-weight: 600;
  }

  .add :is(select, textarea) {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  form button {
    margin-top: 6px;
  }

  .wrong {
    font-weight: 600;
    color: var(--lamp);
  }

  /* The name needs the first line for itself. */
  @media (max-width: 620px) {
    li {
      grid-template-columns: 64px minmax(0, 1fr) 44px;
    }

    .picture {
      display: none;
    }

    .about {
      grid-column: 1 / -1;
      order: -1;
    }

    .pilot {
      grid-column: 1 / -1;
    }
  }
</style>

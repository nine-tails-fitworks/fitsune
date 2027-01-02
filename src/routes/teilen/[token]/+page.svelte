<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      shared: 'Geteilter Fit',
      open: 'In der Werkbank öffnen',
      about: 'Jemand hat diesen Fit per Link mit dir geteilt. Gerechnet wird mit allen Skills auf V.',
      noScript: 'Teile und Werte zeigt Fitsune mit JavaScript. So steht der Fit im Text:',
      parts: 'Teile',
      nothing: 'In diesem Schiff ist nichts eingebaut.',
      values: 'Werte',
    },
    en: {
      shared: 'Shared fit',
      open: 'Open in the workbench',
      about: 'Somebody has shared this fit with you by link. It is calculated with all skills at V.',
      noScript: 'Fitsune needs JavaScript to show parts and values. This is the fit as text:',
      parts: 'Parts',
      nothing: 'Nothing is fitted on this ship.',
      values: 'Values',
    },
  });
</script>

<script lang="ts">
  import { page } from '$app/state';
  import ShipImage from '../../../lib/art/ShipImage.svelte';
  import { sheetOf, type Part, type Sheet } from '../../../lib/bench/sheet.ts';
  import { TEXTS as BENCH } from '../../../lib/bench/texts.ts';
  import AllValues from '../../../lib/bench/ui/AllValues.svelte';
  import CoreValues from '../../../lib/bench/ui/CoreValues.svelte';
  import { number } from '../../../lib/bench/format.ts';
  import EngineStatus from '../../../lib/bench/ui/EngineStatus.svelte';
  import { ROOM_TEXTS } from '../../../lib/rooms/texts.ts';
  import type { Engine } from '../../../lib/sim/engine.browser.ts';
  import { calculateFit, importFit } from '../../../lib/sim/engine.ts';
  import { allSkills } from '../../../lib/sim/skills.ts';
  import { statsFrom, type FitStats } from '../../../lib/sim/stats.ts';

  let { data }: { data: { fit: { name: string; shipTypeId: number; esf: string }; ship: string; local: boolean; gameData: string | null } } = $props();

  let engine = $state.raw<Engine | null>(null);
  const read = $derived.by((): { stats: FitStats; sheet: Sheet } | 'failed' | null => {
    if (!engine) return null;
    try {
      const { fit } = importFit(data.fit.esf, allSkills(engine.sde, 5));
      const calc = calculateFit(fit, { validate: true });
      const stats = statsFrom(fit, calc);
      return { stats, sheet: sheetOf(fit, calc, engine.sde, stats) };
    } catch (error) {
      console.error(error);
      return 'failed';
    }
  });
  const shown = $derived(read === 'failed' ? null : read);

  /** Equal ones are one line. */
  function linesOf(parts: Part[]) {
    const lines = new Map<string, { typeId: number; text: string; count: number }>();
    for (const { typeId, name, charge, quantity, state } of parts) {
      const text = `${name}${charge ? ` (${charge})` : ''}${state === 'offline' ? ', offline' : ''}`;
      const line = lines.get(text) ?? { typeId, text, count: 0 };
      lines.set(text, { ...line, count: line.count + quantity });
    }
    return [...lines.values()];
  }
  const groups = $derived(
    shown
      ? [
          ...shown.sheet.racks.map(({ rack, slots }) => ({ title: BENCH.board.racks[rack], lines: linesOf(slots.flatMap(({ part }) => part ?? [])) })),
          ...shown.sheet.holds.map(({ place, parts }) => ({ title: BENCH.board.holds[place], lines: linesOf(parts.map((part) => ({ ...part, state: 'online' }))) })),
        ].filter(({ lines }) => lines.length > 0)
      : [],
  );
</script>

<svelte:head>
  <title>{data.fit.name} – Fitsune</title>
</svelte:head>

{#if shown}
  <div class="head"><CoreValues name={data.fit.name} ship={data.ship} stats={shown.stats} withoutVolley={shown.sheet.withoutVolley.length > 0} notes={shown.sheet.notes} explain={null}>{''}</CoreValues></div>
{:else}
  <h1>{data.fit.name}</h1>
  {#if data.ship !== data.fit.name}<p>{data.ship}</p>{/if}
{/if}

<div class="shared">
  <section class="about" aria-labelledby="about">
    <h2 id="about" class="hidden">{TEXTS.shared}</h2>
    <ShipImage typeId={data.fit.shipTypeId} name={data.ship} />
    <a class="button" href="/werkbank?teilen={page.params.token}">{TEXTS.open}</a>
    <p>{TEXTS.about}</p>
    {#if data.local}<p>{ROOM_TEXTS.onlyHere}</p>{/if}
    <EngineStatus version={data.gameData} bind:engine />
    {#if read === 'failed'}<p role="alert">{BENCH.engine.notReadable}</p>{/if}
    {#if !shown}<noscript><p>{TEXTS.noScript}</p><pre>{data.fit.esf}</pre></noscript>{/if}
  </section>
  {#if shown}
    <section class="parts" aria-labelledby="parts">
      <h2 id="parts">{TEXTS.parts}</h2>
      {#if shown.sheet.mode}<p>{BENCH.board.mode}: {shown.sheet.mode}</p>{/if}
      {#each groups as { title, lines } (title)}
        <h3>{title}</h3>
        <ul>
          {#each lines as { typeId, text, count } (text)}
            <li><img src="https://images.evetech.net/types/{typeId}/icon?size=64" alt="" width="26" height="26" loading="lazy" /><span>{#if count > 1}<b>{number(count)} ×</b>{' '}{/if}{text}</span></li>
          {/each}
        </ul>
      {:else}
        <p>{TEXTS.nothing}</p>
      {/each}
    </section>
    <section aria-labelledby="values">
      <h2 id="values">{TEXTS.values}</h2>
      <AllValues sheet={shown.sheet} stats={shown.stats} explain={null} />
    </section>
  {/if}
</div>

<style>
  .head {
    display: contents;
  }

  /* Whoever gets a link knows the fit only by its name, and a phone shows no title. It may be long, so it does not stay in sight. */
  @media (max-width: 759.98px) {
    .head :global(.core) {
      position: static;
    }

    .head :global(h1) {
      overflow-wrap: anywhere;
      white-space: normal;
    }
  }

  .shared {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px 20px;
    align-items: start;
  }

  section {
    min-width: 0;
  }

  .about {
    display: grid;
    gap: 8px;
  }

  /* Square, so in the full width of a phone it would fill the window. */
  .about > :global(div:first-of-type) {
    width: min(100%, 260px);
  }

  .about p,
  h1 + p {
    margin: 0;
  }

  .button {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 6px 12px;
    font-weight: 600;
    color: var(--ink);
    text-decoration: none;
    background: var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  .button:hover {
    background: var(--cream);
  }

  pre {
    white-space: pre-wrap;
  }

  .parts h3 {
    margin: 8px 0 2px;
    font-size: 16px;
    color: var(--lamp);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 2px 0;
    line-height: 1.2;
    border-bottom: 1px solid #ffffff1f;
  }

  li img {
    flex: none;
    background: var(--dark);
    border-radius: calc(5px * var(--round));
  }

  @media (min-width: 760px) {
    .shared {
      grid-template-columns: minmax(200px, 1fr) minmax(0, 2fr);
    }

    .shared > :nth-child(3) {
      grid-column: 1 / -1;
    }
  }

  @media (min-width: 1200px) {
    .shared {
      grid-template-columns: minmax(240px, 2fr) minmax(0, 3fr) minmax(0, 4fr);
    }

    .shared > :nth-child(3) {
      grid-column: auto;
    }
  }
</style>

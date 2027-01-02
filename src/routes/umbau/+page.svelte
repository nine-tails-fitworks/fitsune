<!-- How to turn a ship in the hangar, or a fit, into another fit for the same hull. The server works it out, so all of it works without scripts. -->
<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Umbauen', from: (name: string, hull: string) => (name === hull ? hull : `„${name}“ (${hull})`), to: 'Umbauen auf', pick: 'Bitte wählen', own: 'Eigene Fits', groups: 'Aus Doktrinen', show: 'Umbau zeigen',
      noFits: (hull: string) => `Du hast noch keinen Fit für dieses Schiff, und in den Doktrinen deiner Gruppen ist auch keiner. Speichere zuerst einen Fit für: ${hull}.`, toFittings: 'Zu den Fittings',
      openFrom: 'Jetzigen Stand öffnen', openTo: 'Ziel-Fit öffnen', back: 'Rückweg zeigen',
      out: 'Ausbauen', in: 'Einbauen', load: 'In den Frachtraum oder laden', missing: 'Fehlt noch', nothingOut: 'Es muss nichts raus.', nothingIn: 'Es muss nichts rein.', same: 'Alles ist schon so eingebaut wie im Ziel-Fit.',
      rigs: 'Achtung: Rigs werden beim Ausbauen zerstört.', aboard: (count: number) => `${count} an Bord`, here: (count: number, who: string) => `${count} im Hangar hier (${who})`, elsewhere: (count: number, place: string, who: string) => `${count} in ${place || 'einem anderen Ort'} (${who})`, gone: (count: number, all: boolean) => (all ? 'fehlt' : count === 1 ? '1 fehlt' : `${count} fehlen`),
      hereIs: (place: string) => `„Hier“ ist ${place}.`, complete: 'Du hast alles, was du brauchst.',
      unknownStock: 'Dein Bestand ist nicht bekannt, deshalb steht hier alles, was nicht an Bord ist. Öffne einmal den Hangar, dann lädt Fitsune ihn.', toHangar: 'Zum Hangar',
      list: 'Auf die Einkaufsliste', newList: 'Neue Liste', put: 'Auf die Liste setzen',
      values: 'Was sich ändert', now: 'Jetzt', after: 'Danach', difference: 'Unterschied', pilot: (name: string | null) => (name ? `Gerechnet mit Skills und Implantaten von ${name}.` : 'Gerechnet mit allen Skills auf V, weil der Skillstand fehlt.'),
      problems: 'Mit dem Ziel-Fit stimmt etwas nicht:', lacks: 'Für den Ziel-Fit fehlen Skills:',
      late: 'EVE gibt den Bestand etwa stündlich heraus. Direkt nach einem Umbau im Spiel siehst du hier noch den alten Stand.',
    },
    en: {
      title: 'Refit', from: (name, hull) => (name === hull ? hull : `“${name}” (${hull})`), to: 'Refit to', pick: 'Please choose', own: 'My own fits', groups: 'From doctrines', show: 'Show the refit',
      noFits: (hull) => `You have no fit for this ship yet, and there is none in the doctrines of your groups either. First save a fit for: ${hull}.`, toFittings: 'To the Fittings',
      openFrom: 'Open what is fitted now', openTo: 'Open the target fit', back: 'Show the way back',
      out: 'Take out', in: 'Put in', load: 'Into the cargo hold or load', missing: 'Still missing', nothingOut: 'Nothing has to come out.', nothingIn: 'Nothing has to go in.', same: 'Everything is already fitted as in the target fit.',
      rigs: 'Careful: rigs are destroyed when you take them out.', aboard: (count) => `${count} aboard`, here: (count, who) => `${count} in the hangar here (${who})`, elsewhere: (count, place, who) => `${count} in ${place || 'another place'} (${who})`, gone: (count, all) => (all ? 'missing' : `${count} missing`),
      hereIs: (place) => `“Here” is ${place}.`, complete: 'You have everything you need.',
      unknownStock: 'Your assets are not known, so this lists everything that is not aboard. Open the hangar once, and Fitsune loads them.', toHangar: 'To the hangar',
      list: 'To the shopping list', newList: 'New list', put: 'Put on the list',
      values: 'What changes', now: 'Now', after: 'After', difference: 'Difference', pilot: (name) => (name ? `Calculated with the skills and implants of ${name}.` : 'Calculated with all skills at V, because the skills are not known.'),
      problems: 'Something is wrong with the target fit:', lacks: 'Skills are missing for the target fit:',
      late: 'EVE updates your assets about once an hour. Right after a refit in the game you still see the old state here.',
    },
  });
</script>

<script lang="ts">
  import { page } from '$app/state';
  import SkillPlan from '../../lib/SkillPlan.svelte';
  import ShipImage from '../../lib/art/ShipImage.svelte';
  import type { ShownRow } from '../../lib/bench/compare.ts';

  type Named = { id: string; name: string };
  type Piece = { type: number; name: string; quantity: number };
  type Held = { character: string; quantity: number };
  type Step = Piece & { aboard: number; here: Held[]; elsewhere: (Held & { place: string })[] };
  type Guide = {
    out: (Piece & { place: string; isRig: boolean })[];
    in: (Step & { place: string })[];
    load: Step[];
    missing: Piece[];
    at: string | null;
    stock: { isKnown: boolean; texts: string[] };
    lists: Named[];
    values: ShownRow[];
    pilot: string | null;
    notes: string;
    violations: string[];
    lacks: string[];
    training: string[];
  };
  type Data = { hull: string; shipTypeId: number; from: { ship: number | null; fit: string | null; name: string; own: boolean }; to: (Named & { own: boolean }) | null; own: Named[]; groups: Named[]; problem: string | null; guide: Guide | null };
  let { data, form }: { data: Data; form: { message?: string } | null } = $props();

  const { from, to, guide } = $derived(data);
  const start = $derived(from.ship === null ? { name: 'fit', value: from.fit! } : { name: 'schiff', value: String(from.ship) });
  const isDone = $derived(guide !== null && guide.out.length + guide.in.length + guide.load.length === 0);
  const openOf = ({ id, own }: { id: string; own: boolean }) => (own ? `/fits/${id}` : `/werkbank?doktrin=${id}`);
  /** A list of more places nobody reads. */
  const PLACES = 3;
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet step(part: Step, place?: string)}
  {const gone = $derived([...part.here, ...part.elsewhere].reduce((left, { quantity }) => left - quantity, part.quantity - part.aboard))}
  <li>
    <strong>{part.quantity} × {part.name}</strong>{#if place}{' '}<span class="slot">{place}</span>{/if}
    <span class="where">
      {[
        part.aboard > 0 && TEXTS.aboard(part.aboard),
        ...part.here.map(({ quantity, character }) => TEXTS.here(quantity, character)),
        ...part.elsewhere.slice(0, PLACES).map(({ quantity, place, character }) => TEXTS.elsewhere(quantity, place, character)),
        gone > 0 && TEXTS.gone(gone, gone === part.quantity),
      ].filter(Boolean).join(', ')}
    </span>
  </li>
{/snippet}

<div class="head">
  <ShipImage typeId={data.shipTypeId} name={data.hull} size={128} />
  <div>
    <h1>{TEXTS.title}: {TEXTS.from(from.name, data.hull)}</h1>
    {#if data.own.length + data.groups.length === 0}
      <p>{TEXTS.noFits(data.hull)}</p>
      <p class="links"><a href="/fits">{TEXTS.toFittings}</a></p>
    {:else}
      <form method="get" action="/umbau">
        <input type="hidden" name={start.name} value={start.value} />
        <label>
          {TEXTS.to}
          <select name="ziel" required>
            <option value="" selected={!to}>{TEXTS.pick}</option>
            {#each [{ title: TEXTS.own, fits: data.own }, { title: TEXTS.groups, fits: data.groups }] as { title, fits } (title)}
              {#if fits.length > 0}
                <optgroup label={title}>{#each fits as { id, name } (id)}<option value={id} selected={id === to?.id}>{name}</option>{/each}</optgroup>
              {/if}
            {/each}
          </select>
        </label>
        <button>{TEXTS.show}</button>
      </form>
    {/if}
    <p class="links">
      <a href={from.ship === null ? openOf({ id: from.fit!, own: from.own }) : `/werkbank?schiff=${from.ship}`}>{TEXTS.openFrom}</a>
      {#if to}<a href={openOf(to)}>{TEXTS.openTo}</a>{/if}
      {#if to && from.fit}<a href="/umbau?fit={to.id}&ziel={from.fit}">{TEXTS.back}</a>{/if}
    </p>
  </div>
</div>

{#if form?.message}<p role="status">{form.message}</p>{/if}
{#if data.problem}<p role="alert">{data.problem}</p>{/if}

{#if guide}
  {#if isDone}<p><strong>{TEXTS.same}</strong></p>{/if}
  <div class="guide">
    {#if !isDone}
      <section class="panel" aria-labelledby="out">
        <h2 id="out">{TEXTS.out}</h2>
        {#if guide.out.some(({ isRig }) => isRig)}<p class="warn"><strong>{TEXTS.rigs}</strong></p>{/if}
        {#if guide.out.length === 0}<p>{TEXTS.nothingOut}</p>{/if}
        <ul>
          {#each guide.out as { type, name, quantity, place, isRig } (type)}<li class={{ isRig }}><strong>{quantity} × {name}</strong> <span class="slot">{place}</span></li>{/each}
        </ul>
      </section>

      <section class="panel" aria-labelledby="in">
        <h2 id="in">{TEXTS.in}</h2>
        {#if guide.in.length === 0}<p>{TEXTS.nothingIn}</p>{/if}
        <ul>{#each guide.in as part (part.type)}{@render step(part, part.place)}{/each}</ul>
        {#if guide.load.length > 0}
          <h3>{TEXTS.load}</h3>
          <ul>{#each guide.load as part (part.type)}{@render step(part)}{/each}</ul>
        {/if}
        {#if guide.at && [...guide.in, ...guide.load].some(({ here }) => here.length > 0)}<p class="small">{TEXTS.hereIs(guide.at)}</p>{/if}
      </section>

      <section class="panel" aria-labelledby="missing">
        <h2 id="missing">{TEXTS.missing}</h2>
        {#if !guide.stock.isKnown}<p>{TEXTS.unknownStock} <a href="/hangar">{TEXTS.toHangar}</a></p>{/if}
        {#if guide.missing.length === 0}
          <p>{TEXTS.complete}</p>
        {:else}
          <ul>{#each guide.missing as { type, name, quantity } (type)}<li><strong>{quantity} × {name}</strong></li>{/each}</ul>
          <form method="post" action="?/list&{page.url.searchParams}">
            <label>{TEXTS.list} <select name="list"><option value="">{TEXTS.newList}</option>{#each guide.lists as { id, name } (id)}<option value={id}>{name}</option>{/each}</select></label>
            <button>{TEXTS.put}</button>
          </form>
        {/if}
        <p class="small">{#each guide.stock.texts as text (text)}{text}{' '}{/each}{TEXTS.late}</p>
      </section>
    {/if}

    <section class="values" aria-labelledby="values">
      <h2 id="values">{TEXTS.values}</h2>
      {#if guide.violations.length > 0}<p><strong>{TEXTS.problems}</strong> {guide.violations.join('; ')}</p>{/if}
      <table>
        <thead><tr><td></td><th scope="col">{TEXTS.now}</th><th scope="col">{TEXTS.after}</th><th scope="col">{TEXTS.difference}</th></tr></thead>
        <tbody>
          {#each guide.values as { key, label, a, b, difference, better } (key)}
            <tr class={better}><th scope="row">{label}</th><td>{a}</td><td>{b}</td><td>{difference}</td></tr>
          {/each}
        </tbody>
      </table>
      {#if guide.lacks.length > 0}<p class="small"><strong>{TEXTS.lacks}</strong> {guide.lacks.join(', ')}</p><SkillPlan plan={guide.training} />{/if}
      <p class="small">{TEXTS.pilot(guide.pilot)} {guide.notes}</p>
    </section>
  </div>
{/if}

<style>
  .head {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    gap: 0 14px;
    align-items: start;
    margin-bottom: 10px;
  }

  h1 {
    margin: 0 0 4px;
    overflow-wrap: anywhere;
  }

  h2,
  h3,
  p {
    margin: 0 0 4px;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    align-items: end;
  }

  label {
    flex: 0 1 420px;
    min-width: 0;
    font-weight: 600;
  }

  select {
    display: block;
    width: 100%;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
  }

  .guide {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    gap: 10px;
    align-items: start;
  }

  .guide > * {
    min-width: 0;
  }

  .panel {
    padding: 8px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .panel select {
    background: var(--wall);
  }

  ul {
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }

  li {
    padding: 4px 0;
    line-height: 1.25;
    overflow-wrap: anywhere;
    border-bottom: 1px solid #ffffff2e;
  }

  .slot,
  .small {
    font-size: 14px;
  }

  .where {
    display: block;
    font-size: 14px;
  }

  .warn,
  .isRig strong {
    color: #ffb59f;
  }

  table {
    width: 100%;
    margin-bottom: 6px;
    table-layout: fixed;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 3px 6px;
    font-size: 14px;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    text-align: end;
    vertical-align: baseline;
    overflow-wrap: anywhere;
    border-bottom: 1px solid #ffffff2e;
  }

  thead th {
    font-weight: 600;
  }

  tr > :last-child {
    width: 31%;
  }

  tr > :first-child {
    width: 23%;
    text-align: start;
  }

  /* Besides the word. */
  :is(.a, .b, .neither) td:last-child {
    font-weight: 700;
  }

  .b td:last-child {
    color: #8fe0cf;
  }

  .a td:last-child {
    color: #ffb59f;
  }
</style>

<!-- The variants of a fit for the same ship, what each can do, and whether the parts for all of them fit into the hold. Works without scripts. -->
<script module lang="ts">
  import { number, tidy } from '../../../../lib/bench/format.ts';
  import { texts } from '../../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: (name: string) => `Refits von „${name}“`,
      about: 'Ein Refit ist eine Variante für dasselbe Schiff, etwa „Beamer“ und „Long Range“. Jeder Refit ist ein eigener Fit: Du kannst ihn ändern, vergleichen und ins Spiel schreiben wie jeden anderen.',
      none: 'Dieser Fit hat noch keinen Refit.', main: 'Hauptfit', open: 'Öffnen', there: 'Umbauen auf diesen Refit', back: 'Zurück auf den Hauptfit', compare: 'Vergleichen', detach: 'Vom Hauptfit lösen', all: 'Alle Fittings',
      hold: (used: string, room: string) => `Frachtraum: ${used} von ${room} m³`, fits: 'Alles passt hinein.', tooMuch: (over: string) => `${over} m³ zu viel.`,
      counted: 'Gerechnet ist, dass die Teile für alle Varianten an Bord sind: was gerade nicht eingebaut ist, liegt im Frachtraum. Rigs zählen nicht mit.',
      unreadable: 'Ein Fit ist nicht lesbar, seine Teile fehlen in der Rechnung für den Frachtraum.',
      otherRigs: 'Achtung: Dieser Refit hat andere Rigs als der Hauptfit. Rigs werden beim Ausbauen zerstört.',
      pilot: (name: string | null) => (name ? `Werte mit Skills und Implantaten von ${name}.` : 'Werte mit allen Skills auf V, weil der Skillstand fehlt.'),
      fresh: 'Neuer Refit', freshAbout: 'Legt eine Kopie vom Hauptfit an, die du auf der Werkbank änderst.', name: 'Name, zum Beispiel „Long Range“', create: 'Refit anlegen',
      known: 'Vorhandenen Fit dazunehmen', fit: 'Fit', pick: 'Bitte wählen', add: 'Dazunehmen', noOthers: 'Du hast keinen weiteren Fit für dieses Schiff.', full: 'Mehr als 10 Refits hat ein Fit nicht.',
    },
    en: {
      title: (name) => `Refits of “${name}”`,
      about: 'A refit is a variant for the same ship, such as “Beams” and “Long range”. Each refit is a fit of its own: you can change it, compare it and write it into the game like any other.',
      none: 'This fit has no refit yet.', main: 'Main fit', open: 'Open', there: 'Refit to this one', back: 'Back to the main fit', compare: 'Compare', detach: 'Detach from the main fit', all: 'All fits',
      hold: (used, room) => `Cargo hold: ${used} of ${room} m³`, fits: 'Everything fits in.', tooMuch: (over) => `${over} m³ too much.`,
      counted: 'This assumes that the parts for all variants are aboard: whatever is not fitted lies in the cargo hold. Rigs are not counted.',
      unreadable: 'One fit cannot be read, its parts are missing in what is calculated for the cargo hold.',
      otherRigs: 'Careful: this refit has other rigs than the main fit. Rigs are destroyed when you take them out.',
      pilot: (name) => (name ? `Values with the skills and implants of ${name}.` : 'Values with all skills at V, because the skills are not known.'),
      fresh: 'New refit', freshAbout: 'Creates a copy of the main fit that you change on the workbench.', name: 'Name, for example “Long range”', create: 'Create refit',
      known: 'Add a fit you have', fit: 'Fit', pick: 'Please choose', add: 'Add', noOthers: 'You have no other fit for this ship.', full: 'A fit has no more than 10 refits.',
    },
  });
</script>

<script lang="ts">
  import ShipImage from '../../../../lib/art/ShipImage.svelte';

  type Shown = { id: string; name: string; problem: string | null; lines: { label: string; value: string; more?: string }[] | null; hold: { needed: number; room: number } | null; otherRigs: boolean };
  type Data = { hull: string; shipTypeId: number; others: { id: string; name: string }[]; isFull: boolean; pilot: string | null; isComplete: boolean; fits: Shown[] };
  let { data, form }: { data: Data; form: { message?: string; name?: string } | null } = $props();
  const main = $derived(data.fits[0]!);
</script>

<svelte:head>
  <title>{TEXTS.title(main.name)} – Fitsune</title>
</svelte:head>

<div class="head">
  <ShipImage typeId={data.shipTypeId} name={data.hull} size={128} />
  <div>
    <h1>{TEXTS.title(main.name)}</h1>
    <p>{data.hull}. {TEXTS.about}</p>
    <p class="links"><a href="/fits">{TEXTS.all}</a></p>
  </div>
</div>
{#if form?.message}<p role="status">{form.message}</p>{/if}

<div class="fits">
  {#each data.fits as fit, i (fit.id)}
    <section class="panel" aria-labelledby="fit-{fit.id}">
      <h2 id="fit-{fit.id}">{fit.name}{#if i === 0}{' '}<small>{TEXTS.main}</small>{/if}</h2>
      {#if fit.problem}<p>{fit.problem}</p>{/if}
      {#if fit.lines}
        <dl>{#each fit.lines as { label, value } (label)}<div><dt>{label}</dt><dd>{value}</dd></div>{/each}</dl>
      {/if}
      {#if fit.hold && data.fits.length > 1}
        {const over = $derived(fit.hold.needed - fit.hold.room)}
        <p>{TEXTS.hold(tidy(fit.hold.needed), tidy(fit.hold.room))}. <strong class={{ warn: over > 0.01 }}>{over > 0.01 ? TEXTS.tooMuch(number(over, 1)) : data.isComplete ? TEXTS.fits : ''}</strong></p>
      {/if}
      {#if fit.otherRigs}<p class="warn"><strong>{TEXTS.otherRigs}</strong></p>{/if}
      <p class="links">
        <a href="/fits/{fit.id}">{TEXTS.open}</a>
        {#if i > 0}
          <a href="/umbau?fit={main.id}&ziel={fit.id}">{TEXTS.there}</a>
          <a href="/umbau?fit={fit.id}&ziel={main.id}">{TEXTS.back}</a>
          <a href="/vergleich?a={main.id}&b={fit.id}">{TEXTS.compare}</a>
        {/if}
      </p>
      {#if i > 0}
        <form method="post" action="?/detach"><input type="hidden" name="fit" value={fit.id} /><button class="quiet" aria-describedby="fit-{fit.id}">{TEXTS.detach}</button></form>
      {/if}
    </section>
  {/each}
</div>
{#if data.fits.length === 1}<p>{TEXTS.none}</p>{:else}<p class="small">{TEXTS.counted} {data.isComplete ? '' : TEXTS.unreadable}</p>{/if}
<p class="small">{TEXTS.pilot(data.pilot)}</p>

{#if data.isFull}
  <p>{TEXTS.full}</p>
{:else}
  <div class="fits">
    <section class="panel" aria-labelledby="fresh">
      <h2 id="fresh">{TEXTS.fresh}</h2>
      <p>{TEXTS.freshAbout}</p>
      <form method="post" action="?/create">
        <label>{TEXTS.name} <input name="name" required maxlength="200" autocomplete="off" value={form?.name ?? ''} /></label>
        <button>{TEXTS.create}</button>
      </form>
    </section>
    <section class="panel" aria-labelledby="known">
      <h2 id="known">{TEXTS.known}</h2>
      {#if data.others.length === 0}
        <p>{TEXTS.noOthers}</p>
      {:else}
        <form method="post" action="?/add">
          <label>{TEXTS.fit} <select name="fit" required><option value="">{TEXTS.pick}</option>{#each data.others as { id, name } (id)}<option value={id}>{name}</option>{/each}</select></label>
          <button>{TEXTS.add}</button>
        </form>
      {/if}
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

  h1,
  h2 {
    margin: 0 0 4px;
    overflow-wrap: anywhere;
  }

  small {
    font-size: 14px;
    font-weight: 400;
  }

  p {
    margin: 0 0 4px;
  }

  .fits {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
    gap: 10px;
    align-items: start;
    margin-bottom: 8px;
  }

  .panel {
    min-width: 0;
    padding: 8px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 0 16px;
    margin: 0 0 6px;
  }

  dl div {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    border-bottom: 1px solid #ffffff2e;
  }

  dd {
    margin: 0;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    align-items: end;
  }

  label {
    flex: 1 1 200px;
    min-width: 0;
    font-weight: 600;
  }

  :is(input:not([type='hidden']), select) {
    display: block;
    width: 100%;
    background: var(--wall);
  }

  .quiet {
    color: inherit;
    background: none;
    border-color: currentcolor;
  }

  .small {
    font-size: 14px;
  }

  .warn {
    color: #ffb59f;
  }
</style>

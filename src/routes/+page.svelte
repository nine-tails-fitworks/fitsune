<script module lang="ts">
  import { number } from '../lib/bench/format.ts';
  import { texts } from '../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      lead: 'Die Werkstatt für deine EVE-Online-Fittings.',
      today: 'Was bauen wir heute?',
      try: 'Ohne Anmeldung ausprobieren', build: 'Fit bauen', hangar: 'Schiff aus dem Hangar öffnen', adviser: 'Berater fragen',
      goOn: 'Weitermachen', allFits: 'Alle Fits ansehen',
      noFits: 'Du hast noch keinen Fit gespeichert. Baue einen auf der Werkbank oder hole deine Fits aus dem Spiel.', getFits: 'Fits holen oder einfügen',
      toBuy: 'Noch zu kaufen', open: (open: string, all: string) => `${open} von ${all} offen`, nothingOpen: 'Keine Liste hat offene Teile.', allLists: 'Alle Listen ansehen',
      doctrines: 'Neue Doktrinen', noDoctrines: 'Aus deinen Gruppen gibt es noch keine Doktrin.', groups: 'Deine Gruppen ansehen',
      popular: 'Gerade viel geflogen', lost: (day: string) => `So oft wurden diese Schiffe am ${day} abgeschossen. Ein Klick zeigt ihre Fits.`, times: (count: number) => `${number(count)}-mal`,
      about: [
        ['Bauen', 'Ziehe Module auf dein Schiff und sieh sofort Schaden, Tank, Tempo und Capacitor. Angemeldet rechnet Fitsune mit deinen eigenen Skills und Implantaten.'],
        ['Finden', 'Suche in Fits, die andere Piloten wirklich geflogen sind. Filtere nach Schiff, Einsatz, Preis und danach, was du fliegen kannst.'],
        ['Einkaufen', 'Vergleiche die Preise der Handelszentren und deiner Strukturen. Was schon in deinem Hangar liegt, zieht Fitsune ab.'],
        ['Zusammen fliegen', 'Teile Doktrinen mit Corp, Allianz und Freunden. Jeder sieht, was ihm für ein Schiff noch fehlt.'],
      ],
      more: 'Mehr mit Anmeldung',
      login: 'Melde dich mit EVE an. Dann kannst du Fits speichern, aus dem Spiel holen und mit deinen eigenen Skills berechnen.',
    },
    en: {
      lead: 'The workshop for your EVE Online fittings.',
      today: 'What are we building today?',
      try: 'Try it without logging in', build: 'Build a fit', hangar: 'Open a ship from the hangar', adviser: 'Ask the adviser',
      goOn: 'Pick up where you left off', allFits: 'Show all fits',
      noFits: 'You have not saved a fit yet. Build one on the workbench or fetch your fits from the game.', getFits: 'Fetch or paste fits',
      toBuy: 'Still to buy', open: (open, all) => `${open} of ${all} open`, nothingOpen: 'No list has open parts.', allLists: 'Show all lists',
      doctrines: 'New doctrines', noDoctrines: 'Your groups have no doctrine yet.', groups: 'Show your groups',
      popular: 'Flown a lot right now', lost: (day) => `This is how often these ships were shot down on ${day}. Click one to see its fits.`, times: (count) => (count === 1 ? 'once' : `${number(count)} times`),
      about: [
        ['Build', 'Drag modules onto your ship and see damage, tank, speed and capacitor at once. When you are logged in, Fitsune calculates with your own skills and implants.'],
        ['Find', 'Search fits that other pilots have really flown. Filter by ship, activity, price and by what you can fly.'],
        ['Buy', 'Compare prices at the trade hubs and in your structures. Fitsune subtracts what is already in your hangar.'],
        ['Fly together', 'Share doctrines with your corp, alliance and friends. Everybody sees what they still lack for a ship.'],
      ],
      more: 'More when you log in',
      login: 'Log in with EVE. Then you can save fits, fetch them from the game and calculate with your own skills.',
    },
  });
</script>

<script lang="ts">
  import { LAYOUT_TEXTS } from '../lib/layout-texts.ts';
  import { ACCESS_TEXTS } from '../lib/access.ts';
  import Fox from '../lib/art/Fox.svelte';
  import Hall from '../lib/art/Hall.svelte';
  import Ship from '../lib/art/Ship.svelte';
  import ShipImage from '../lib/art/ShipImage.svelte';
  import { timeText } from '../lib/clock.svelte.ts';
  import { GRANT } from '../lib/grant.ts';
  import { shownDay } from '../lib/library/texts.ts';
  import type { Own, Popular } from '../lib/server/home.ts';

  let { data }: { data: { closed: boolean; pilot: string | null; crew: number; popular: Popular | null; own: Own | null } } = $props();
</script>

<svelte:head>
  <title>Fitsune</title>
</svelte:head>

<!-- The header shows it. -->
<h1 class="hidden">Fitsune</h1>
<Hall>
  <div class="berth"><Ship /></div>
  <Fox tails={data.crew} />
</Hall>

<div class="start">
  <p class="lead">{data.pilot === null ? TEXTS.lead : TEXTS.today}</p>
  {#if !data.closed}
    <p class="ways">
      {#if data.pilot === null}
        <a class="main" href="/werkbank">{TEXTS.try}</a>
        <a href="#freigabe">{LAYOUT_TEXTS.grant}</a>
      {:else}
        <a class="main" href="/werkbank">{TEXTS.build}</a>
        <a href="/hangar">{TEXTS.hangar}</a>
        <a href="/berater">{TEXTS.adviser}</a>
      {/if}
    </p>
  {/if}
</div>

{#if data.closed}<p><strong>{ACCESS_TEXTS.notWelcome}</strong> {ACCESS_TEXTS.ended}</p>{/if}

{#if data.own}
  {const { fits, lists, doctrines } = $derived(data.own)}
  <div class="board">
    <section class="card" aria-labelledby="home-fits">
      <h2 id="home-fits">{TEXTS.goOn}</h2>
      {#if fits.length > 0}
        <ul>
          {#each fits as { id, name, ship, shipTypeId, at } (id)}
            <li><a class="fit" href="/fits/{id}"><span class="picture"><ShipImage typeId={shipTypeId} name="" size={128} /></span><span><strong>{name}</strong><small>{ship}, {timeText(at)}</small></span></a></li>
          {/each}
        </ul>
        <p class="links"><a href="/fits">{TEXTS.allFits}</a></p>
      {:else}
        <p>{TEXTS.noFits}</p>
        <p class="links"><a href="/fits">{TEXTS.getFits}</a></p>
      {/if}
    </section>
    <section class="card" aria-labelledby="home-lists">
      <h2 id="home-lists">{TEXTS.toBuy}</h2>
      {#if lists.length > 0}
        <ul>
          {#each lists as { id, name, count, open } (id)}
            <li><a href="/einkauf?liste={id}"><span><strong>{name}</strong><small>{TEXTS.open(number(open), number(count))}</small></span></a></li>
          {/each}
        </ul>
      {:else}
        <p>{TEXTS.nothingOpen}</p>
      {/if}
      <p class="links"><a href="/einkauf">{TEXTS.allLists}</a></p>
    </section>
    <section class="card" aria-labelledby="home-doctrines">
      <h2 id="home-doctrines">{TEXTS.doctrines}</h2>
      {#if doctrines.length > 0}
        <ul>
          {#each doctrines as { id, name, room, at } (id)}
            <li><a href="/doktrin/{id}"><span><strong>{name}</strong><small>{room}, {timeText(at)}</small></span></a></li>
          {/each}
        </ul>
      {:else}
        <p>{TEXTS.noDoctrines}</p>
      {/if}
      <p class="links"><a href="/gruppen">{TEXTS.groups}</a></p>
    </section>
  </div>
{/if}

{#if data.popular}
  <section class="popular" aria-labelledby="home-popular">
    <h2 id="home-popular">{TEXTS.popular}</h2>
    <p>{TEXTS.lost(shownDay(data.popular.day))}</p>
    <ul>
      {#each data.popular.ships as { id, name, losses } (id)}
        <li><a href="/bibliothek?schiff={id}"><ShipImage typeId={id} name="" /><strong>{name}</strong><small>{TEXTS.times(losses)}</small></a></li>
      {/each}
    </ul>
  </section>
{/if}

{#if data.pilot === null}
  <div class="board about">
    {#each TEXTS.about as [title, text] (title)}
      <section class="card"><h2>{title}</h2><p>{text}</p></section>
    {/each}
  </div>
  <section class="login">
    <h2>{TEXTS.more}</h2>
    <p>{TEXTS.login}</p>
    <p id="freigabe">{GRANT.login}</p>
  </section>
{/if}

<style>
  .start {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 20px;
    margin-bottom: 12px;
  }

  .lead {
    font-size: 24px;
    font-weight: 600;
  }

  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .ways a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 6px 16px;
    font-weight: 600;
    color: var(--cream);
    text-decoration: none;
    background: var(--floor);
    border: 2px solid var(--outline);
    border-radius: calc(8px * var(--round));
  }

  .ways .main {
    color: var(--ink);
    background: var(--lamp);
    border-color: var(--lamp);
  }

  .ways a:hover {
    color: var(--ink);
    background: var(--cream);
  }

  .board {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
    margin-bottom: 16px;
  }

  .about {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .card li a {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 52px;
    text-decoration: none;
    border-top: 1px solid var(--hair);
  }

  .card li a:hover strong {
    text-decoration: underline;
  }

  small {
    display: block;
    font-size: 15px;
  }

  .picture {
    flex: none;
    width: 44px;
  }

  .popular {
    margin-bottom: 16px;
  }

  .popular ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 10px;
  }

  .popular a {
    display: block;
    height: 100%;
    padding: 8px;
    color: var(--cream);
    text-align: center;
    text-decoration: none;
    background: var(--floor);
    border: 2px solid transparent;
    border-radius: calc(10px * var(--round));
  }

  .popular a:hover {
    border-color: var(--lamp);
  }

  .popular strong {
    display: block;
    margin-top: 4px;
  }

  .popular p,
  .login p {
    max-width: 80ch;
  }

  /* On the bench below the lamp. */
  .berth {
    position: absolute;
    bottom: 42px;
    left: calc(50% - 130px);
    width: 260px;
  }

  @media (max-width: 560px) {
    .berth {
      left: calc(50% - 90px);
      width: 180px;
    }

    .popular ul {
      grid-template-columns: repeat(3, 1fr);
    }

    /* Two full rows. */
    .popular li:nth-child(n + 7) {
      display: none;
    }
  }
</style>

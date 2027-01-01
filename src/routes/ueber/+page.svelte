<!-- About the author, whoever runs this copy of Fitsune. -->
<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Über Fitsune',
      author: 'Nine Tails Fitworks entwickelt Fitsune, eine Werkstatt für Fittings in EVE Online. Diese Kopie kann jemand anderes betreiben.',
      on: (name: string) => `${name} auf evewho.com`,
      newTab: (what: string) => `${what}, neuer Tab`,
      thanks: 'Im Spiel danken',
      how: 'Hilft dir Fitsune? Dann kannst du der Corporation Nine Tails Fitworks im Spiel ISK schicken. Sie gehört zu Fitsune. Das ist freiwillig und bringt keine Vorteile. Bitte schicke kein echtes Geld.',
      corporation: 'Name der Corporation',
      steps: [
        'Kopiere den Namen und suche im Spiel danach.',
        'Prüfe, dass die Corporation genau so heißt und das Kürzel -9T- hat.',
        'Klicke sie mit der rechten Maustaste an und wähle „Give Money“.',
        'Gib den Betrag ein und bestätige.',
      ],
      source: 'Quellcode und Lizenz',
      license: 'Fitsune ist freie Software unter der GNU Affero General Public License, Version 3 oder neuer. Du darfst den Code lesen, ändern und weitergeben. Wer eine geänderte Fassung für andere betreibt, muss ihnen deren Quellcode anbieten.',
      code: 'Quellcode dieser Kopie',
      rights: 'Rechte an EVE Online',
    },
    en: {
      title: 'About Fitsune',
      author: 'Nine Tails Fitworks develops Fitsune, a workshop for fittings in EVE Online. This copy may be run by somebody else.',
      on: (name) => `${name} on evewho.com`,
      newTab: (what) => `${what}, new tab`,
      thanks: 'Say thanks in the game',
      how: 'Does Fitsune help you? Then you can send ISK to the corporation Nine Tails Fitworks in the game. It belongs to Fitsune. This is voluntary and gives you no advantages. Please send no real money.',
      corporation: 'Name of the corporation',
      steps: [
        'Copy the name and search for it in the game.',
        'Check that the corporation has exactly this name and the ticker -9T-.',
        'Right-click it and choose “Give Money”.',
        'Enter the amount and confirm.',
      ],
      source: 'Source code and license',
      license: 'Fitsune is free software under the GNU Affero General Public License, version 3 or later. You may read, change and share the code. Whoever runs a changed version for others must offer them its source code.',
      code: 'Source code of this copy',
      rights: 'Rights to EVE Online',
    },
  });
</script>

<script lang="ts">
  import CopyLink from '../../lib/CopyLink.svelte';
  import { LEGAL } from '../../lib/legal.ts';
  import { SOURCE } from '../../lib/source.ts';
</script>

{#snippet out(href: string, name: string)}
  <p class="links"><a {href} target="_blank" rel="noopener noreferrer" aria-label={TEXTS.newTab(name)}>{name}</a></p>
{/snippet}

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

<div class="top"><h1>{TEXTS.title}</h1></div>
<p>{TEXTS.author}</p>

<h2>{TEXTS.thanks}</h2>
<p>{TEXTS.how}</p>
{@render out('https://evewho.com/corporation/98852071', TEXTS.on('Nine Tails Fitworks'))}
<div class="name"><CopyLink link="Nine Tails Fitworks" label={TEXTS.corporation} what="name" /></div>
<ol>
  {#each TEXTS.steps as step (step)}<li>{step}</li>{/each}
</ol>

<h2>{TEXTS.source}</h2>
<p>{TEXTS.license}</p>
{@render out(SOURCE, TEXTS.code)}

<h2>{TEXTS.rights}</h2>
<p>{LEGAL.full}</p>

<style>
  p,
  ol {
    max-width: 80ch;
  }

  h2 {
    margin-top: 20px;
  }

  .name {
    max-width: 420px;
  }
</style>

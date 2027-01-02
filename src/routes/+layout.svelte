<script lang="ts">
  import { browser } from '$app/env';
  import { LANGUAGES, LOCALES, type Locale } from '../lib/i18n.ts';
  import { LAYOUT_TEXTS as texts } from '../lib/layout-texts.ts';
  import { gameData } from '../lib/game-data.svelte.ts';
  import { LEGAL } from '../lib/legal.ts';
  import { untrack, type Snippet } from 'svelte';
  import { afterNavigate, invalidate, invalidateAll } from '$app/navigation';
  import { page, updated } from '$app/state';
  import { claimDrafts, OWNER_KEY, ownerOfDrafts } from '../lib/bench/draft.ts';
  import { sendAgain, sendOnce } from '../lib/forms.ts';
  import { startClock, timeText } from '../lib/clock.svelte.ts';
  import { PILOTS, type Synced } from '../lib/sync.ts';
  import type { Theme } from '../lib/theme.ts';
  import { thrown } from '../lib/bench/thrown.svelte.ts';
  import { keepTouched, keepTyped, touch } from '../lib/typed.ts';
  import { words } from '#bench-words';
  import '../lib/styles/app.css';

  let { children, data }: { children: Snippet; data: { locale: Locale; theme: Theme; /** Only listed players may in, and this one is not logged in. */ closed: boolean; pilot: string | null; fakeEve: boolean; gameData: string | null; login: string | null; stamp: string; unread: number } } = $props();

  const otherTheme = $derived(data.theme === 'central' ? 'werkstatt' : 'central');

  // Another tab has changed the language, and the texts of this one were chosen when it was loaded. Or the server has a newer Fitsune than this tab.
  // Not after the answer of a form: it may hold a link that is shown only once.
  afterNavigate(() => {
    if (data.locale !== document.documentElement.dataset.language || updated.current) location.reload();
  });

  /** The words of the workbench have not come, see hooks.client.ts. What needs them fails, and everything else works. */
  let wordless = $state(false);
  $effect(() => {
    wordless = !words[data.locale];
  });

  // Before any page looks for a draft: effects of this kind run from the outside in.
  $effect.pre(() => claimDrafts(data.login));

  $effect(startClock);

  // This runs before anything of the page, and the effect after all of it.
  if (browser) $effect(keepTyped());

  /** The data is asked for by this page itself, and nobody has pressed anything. */
  let byItself = false;
  let putBack = () => {};
  $effect.pre(() => {
    void data;
    if (byItself) putBack = untrack(keepTouched);
  });
  $effect(() => {
    void data;
    untrack(putBack);
    putBack = () => {};
  });

  /** Another tab has logged in or out, so what is shown here belongs to somebody who is gone. */
  function onstorage({ key, newValue }: StorageEvent) {
    if ((key === OWNER_KEY || key === null) && newValue !== data.login) location.reload();
  }

  /** What this page calculates with. Without the engine it is what the server has: its version is like 14.<build>.0. */
  const build = $derived(gameData.build ?? Number(data.gameData?.split('.')[1]));

  /** The browser brings a page back as it was left, also after a logout. */
  function onpageshow({ persisted }: PageTransitionEvent) {
    sendAgain();
    if (persisted && ownerOfDrafts() !== data.login) location.reload();
  }

  /** A page that shows the notices has read them later than the header. */
  const unread = $derived((page.data as { unread?: number }).unread ?? data.unread);
  const noticed = $derived(texts.notices(unread));
  let announced = $state('');
  // Only when there are more than this tab has said, and not on every page.
  // shortcut: one read elsewhere and a new one between two pages are not told apart; compare the newest time if that matters.
  $effect(() => {
    let told = 0;
    try {
      const [login, count] = sessionStorage.getItem('fitsune.notices')?.split(' ') ?? [];
      if (login === data.login) told = Number(count);
      sessionStorage.setItem('fitsune.notices', `${data.login} ${unread}`);
    } catch {
      // Blocked by the browser: then it is said once for each page that is loaded.
    }
    if (unread > told) announced = texts.atAdviser(noticed);
    else if (unread < told) announced = '';
  });

  const SYNC_REST_MS = 60_000;
  let synced = $state.raw<'running' | Synced | null>(null);
  /** What the characters were like after the last sync. */
  let known = '';
  let syncedAt = 0;
  let again = false;
  let later: ReturnType<typeof setTimeout> | undefined;

  /** Brings skills and implants up to date while the page is used, and shows them. What is due is decided by the server. */
  async function sync() {
    if (synced === 'running') {
      again = true;
      return;
    }
    clearTimeout(later);
    synced = 'running';
    syncedAt = Date.now();
    let result: Synced | null = null;
    try {
      const response = await fetch('/sync', { method: 'POST', redirect: 'error' });
      if (response.ok) result = (await response.json()) as Synced;
    } catch {
      // The next page asks again, once the rest is over.
    }
    // Also after a failure, so that not every link asks again. A switch changes the stamp of the page and still does.
    known = result?.stamp ?? data.stamp;
    if (result) {
      if (known !== data.stamp) {
        byItself = true;
        await invalidate(PILOTS).finally(() => (byItself = false));
      }
      if (result.more) later = setTimeout(sync, SYNC_REST_MS);
    }
    synced = result;
    if (again) {
      again = false;
      void sync();
    }
  }

  // When a page is loaded, and when something has been switched on or off.
  $effect(() => {
    if (data.login !== null && data.stamp !== known) untrack(sync);
  });
  $effect(() => () => clearTimeout(later));

  // SvelteKit reuses its data for an unchanged address. That is also the case when a page sends a player whose session
  // has ended back to the start page they came from, and the header would still show them as logged in.
  /** What was offered on the page before this one. */
  let offered: typeof thrown.it = null;
  afterNavigate((navigation) => {
    // Offered on one page, and then it is gone.
    if (thrown.it === offered) thrown.it = null;
    offered = thrown.it;
    if (data.login !== null && navigation.type !== 'enter' && Date.now() > syncedAt + SYNC_REST_MS) void sync();
    const { from, to } = navigation;
    // For a link to the current address SvelteKit has just loaded everything. After a redirect there is no event.
    if (navigation.type === 'link' && navigation.event) return;
    if (from?.url.href === to?.url.href) void invalidateAll();
  });
</script>

<svelte:window {onstorage} {onpageshow} onsubmit={sendOnce} oninput={touch} />

{#snippet link(path: string, name: string, count = 0)}
  <a href={path} aria-current={page.url.pathname.startsWith(path) ? 'page' : undefined}>{name}{#if count > 0}<span class="count" aria-hidden="true">{count > 99 ? '99+' : count}</span><span class="hidden">({noticed})</span>{/if}</a>
{/snippet}

<header>
  <div class="bar">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="32" height="32" />Fitsune</a>
    <nav>
      {#if !data.closed}
        {@render link('/werkbank', texts.pages.bench)}
        {@render link('/bibliothek', texts.pages.library)}
        {@render link('/flotte', texts.pages.fleet)}
      {/if}
      {#if data.pilot !== null}
        {@render link('/gruppen', texts.pages.groups)}
        {@render link('/fits', texts.pages.fits)}
        {@render link('/hangar', texts.pages.hangar)}
        {@render link('/berater', texts.pages.adviser, unread)}
        {@render link('/einkauf', texts.pages.shopping)}
        {@render link('/crew', texts.pages.crew)}
        {@render link('/konto', texts.pages.account)}
      {/if}
    </nav>
    {#if data.fakeEve}
      <p class="fake" title={texts.invented}><strong>{texts.fake}</strong> <span>{texts.invented}</span></p>
    {/if}
    <div class="pilot">
      <form method="post" action="/sprache" class="language">
        {#each LOCALES.filter((one) => one !== data.locale) as one (one)}
          <button name="sprache" value={one} lang={one} title={LANGUAGES[one]}>{one.toUpperCase()}<span class="hidden">: {LANGUAGES[one]}</span></button>
        {/each}
        <button formaction="/design" name="design" value={otherTheme} title={texts.themes[otherTheme]}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18z" /><circle cx="12" cy="12" r="9" /></svg></button>
      </form>
      {#if data.pilot === null}
        {#if page.url.pathname !== '/'}<a href="/#freigabe">{texts.grant}</a>{/if}
        <form method="post" action="/auth/login"><button>{texts.login}</button></form>
      {:else}
        <p title={data.pilot}><span>{texts.loggedIn}</span> {data.pilot}</p>
        <form method="post" action="/auth/logout"><button>{texts.logout}</button></form>
      {/if}
    </div>
  </div>
</header>
<div class="hidden" aria-live="polite">{announced}</div>

<main>
  {#if wordless}<p class="wordless" role="alert">{texts.notLoaded} <button type="button" onclick={() => location.reload()}>{texts.loadAgain}</button></p>{/if}
  {#if thrown.it}{#await import('../lib/bench/ui/Thrown.svelte') then { default: Thrown }}<Thrown login={data.login} />{:catch}{/await}{/if}
  {@render children()}
</main>

<!-- One line that is always in sight. -->
<footer>
  <p><span class="wide">{LEGAL.line}</span><span class="narrow">{LEGAL.short}</span></p>
  {#if data.login !== null}
    <p class="sync" aria-live="polite">
      {#if synced === 'running'}
        <span class="wide">{texts.skills.loading}</span><span class="narrow">{texts.skills.loadingShort}</span>
      {:else if synced?.at}
        {const at = $derived(timeText(synced.at))}
        {const behind = $derived(synced.failed || synced.behind)}
        <span class="wide">{behind ? texts.skills.behind(at) : texts.skills.at(at)}</span>
        <span class="narrow">{behind ? texts.skills.behindShort : texts.skills.atShort}</span>
      {:else if synced?.failed}
        <span class="wide">{texts.skills.failed}</span><span class="narrow">{texts.skills.failedShort}</span>
      {/if}
    </p>
  {/if}
  {#if build}<p class="build">{texts.build(build)}</p>{/if}
  <details>
    <summary>{LEGAL.title}</summary>
    <p>{LEGAL.full}</p>
  </details>
  <p class="about"><a href="/ueber">{texts.about}<span class="hidden"> Fitsune</span></a> <a href="/datenschutz">{texts.privacy}</a></p>
</footer>

<style>
  p {
    margin: 0;
  }

  .wordless {
    margin: 8px 0;
    font-weight: 600;
  }

  .fake {
    flex: 0 1 auto;
    padding: 2px 10px;
    font-size: 15px;
    line-height: 1.2;
    color: var(--ink);
    background: var(--coral);
    border-radius: calc(6px * var(--round));
  }

  /* All entries stand on one line here. The rest is read out, and shown by the mouse. */
  @media (min-width: 1200px) and (max-width: 1399.98px) {
    .fake {
      position: relative;
    }

    .fake span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  .bar,
  nav,
  .pilot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 18px;
  }

  .bar {
    padding: 0 16px;
    font-size: 17px;
    background: var(--floor);
    border-bottom: 3px solid var(--line);
  }

  .bar a {
    display: flex;
    align-items: center;
    min-width: 44px;
    min-height: 44px;
    color: inherit;
    text-decoration: none;
  }

  .bar a:hover {
    text-decoration: underline;
  }

  .bar a.brand {
    gap: 8px;
    font: 700 30px / 1.1 var(--numbers);
  }

  /* All entries on one line leave less room, and so does a phone. */
  @media (min-width: 1000px) and (max-width: 1399.98px), (max-width: 559.98px) {
    .bar a.brand {
      gap: 5px;
      font-size: 24px;
    }

    .brand img {
      width: 24px;
      height: 24px;
    }
  }

  nav a[aria-current] {
    box-shadow: inset 0 -3px var(--lamp);
  }

  nav a {
    position: relative;
  }

  /* Above the end of the word: the line has no room for more. */
  .count {
    position: absolute;
    top: 0;
    right: -6px;
    min-width: 16px;
    padding: 0 4px;
    font: 700 12px / 16px var(--text);
    text-align: center;
    color: var(--ink);
    background: var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  .pilot {
    margin-left: auto;
  }

  .language {
    display: flex;
  }

  .language button {
    min-width: 44px;
    padding: 6px;
    color: inherit;
    background: none;
    border-color: transparent;
  }

  .language svg {
    display: block;
    margin: auto;
  }

  .language circle {
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
  }

  .language path {
    fill: currentcolor;
  }

  .language button:hover {
    text-decoration: underline;
  }

  main {
    max-width: 1920px;
    margin: auto;
    padding: 8px 16px;
  }

  footer {
    position: fixed;
    inset: auto 0 0;
    z-index: 4;
    display: flex;
    gap: 16px;
    height: 24px;
    padding: 0 16px;
    font-size: 13px;
    line-height: 24px;
    white-space: nowrap;
    background: var(--floor);
  }

  footer p {
    margin: 0;
  }

  footer > :first-child {
    margin-right: auto;
  }

  .about {
    display: flex;
    gap: inherit;
  }

  .about a {
    min-width: 24px;
    color: inherit;
  }

  footer summary {
    cursor: pointer;
  }

  /* Opens upwards. */
  footer details > p {
    position: absolute;
    right: 0;
    bottom: 24px;
    left: 0;
    padding: 8px 16px;
    font-size: 15px;
    line-height: 1.35;
    white-space: normal;
    background: var(--floor);
    border-top: 3px solid var(--line);
  }

  footer :focus-visible {
    outline-offset: -2px;
  }

  .narrow {
    display: none;
  }

  /* The page ends above the line, and what gets the focus stops there. */
  :global(body) {
    padding-bottom: 24px;
  }

  :global(html) {
    scroll-padding-bottom: 32px;
  }

  /* What the open notice covers can still be scrolled to. */
  :global(body:has(footer details[open])) {
    padding-bottom: 260px;
  }

  @media (max-width: 1279.98px) {
    footer {
      gap: 10px;
      padding: 0 8px;
      font-size: 12px;
    }

    .wide {
      display: none;
    }

    .narrow {
      display: inline;
    }

    /* No room for both. */
    .sync:not(:empty) + .build {
      display: none;
    }
  }

  /* The line of a phone has no room for the links. They open together with the notice, below its text. */
  @media (max-width: 559.98px) {
    .about {
      display: none;
    }

    details[open] + .about {
      position: absolute;
      bottom: 24px;
      left: 16px;
      display: flex;
      gap: 24px;
      font-size: 15px;
      line-height: 44px;
    }

    .about a {
      min-width: 44px;
    }

    footer details > p {
      padding-bottom: 48px;
    }

    :global(body:has(footer details[open])) {
      padding-bottom: 300px;
    }
  }

  @media (max-width: 359.98px) {
    footer {
      gap: 6px;
      padding: 0 6px;
      font-size: 11px;
    }
  }

  /* One line only where there is room for all of it. */
  @media (min-width: 1200px) {
    .bar {
      flex-wrap: nowrap;
    }

    .bar > :not(.fake) {
      flex: none;
    }

    /* A long name gives way, but the note first. All of it is in the title. */
    .bar > .fake {
      flex-shrink: 1000;
    }

    .bar > .pilot {
      flex: 0 1 auto;
      flex-wrap: nowrap;
      min-width: 0;
    }

    .pilot p {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Or its word breaks in two. */
    .pilot :global(form) {
      flex: none;
    }
  }

  /* Ten entries and the note beside them, which then takes two lines. */
  @media (min-width: 1200px) and (max-width: 1599.98px) {
    .bar,
    nav,
    .pilot {
      gap: 0 11px;
    }

    .bar {
      font-size: 16px;
    }

    .fake {
      padding: 2px 8px;
      font-size: 13px;
    }
  }

  @media (max-width: 1199.98px) {
    .bar,
    nav,
    .pilot {
      gap: 0 11px;
    }

    .bar {
      font-size: 16px;
    }

    /* The name says enough beside the button for the logout. Screen readers still get the words. */
    .pilot span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    .fake {
      order: 2;
      flex: 1 0 100%;
      margin-bottom: 4px;
    }
  }

  /* Just enough for one line. */
  @media (min-width: 1000px) and (max-width: 1099.98px) {
    .bar,
    nav,
    .pilot {
      gap: 0 7px;
    }

    .bar {
      font-size: 15px;
    }
  }

  @media (min-width: 1000px) and (max-width: 1199.98px) {
    .language button {
      min-width: 28px;
      padding: 6px 2px;
    }
  }

  /* The entries get a line of their own, below the name and the logout. */
  @media (max-width: 999.98px) {
    nav {
      order: 1;
      flex: 1 0 100%;
    }
  }

  /* All of them on one line, and on a phone on two. */
  @media (max-width: 699.98px) {
    nav {
      gap: 0 8px;
      font-size: 15px;
    }
  }
</style>

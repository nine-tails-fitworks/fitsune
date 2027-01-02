<script module lang="ts">
  import { texts as both } from '../../lib/i18n.ts';

  const PAGE_TEXTS = both({ de: { rebuild: 'Umbauen auf …' }, en: { rebuild: 'Refit to …' } });
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { afterNavigate, goto, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { catalogOf, emptyFit } from '../../lib/bench/catalog.ts';
  import { draftTime, dropDraft, loadDraft, rawDraft, type Draft } from '../../lib/bench/draft.ts';
  import type { PilotChoice } from '../../lib/bench/pilot.ts';
  import { dropTalk, keepTalk, markOf, moveTalk, talkOf, textOf } from '../../lib/bench/talk.ts';
  import type { Answer, Origin } from '../../lib/bench/saving.svelte.ts';
  import { thrown as offered } from '../../lib/bench/thrown.svelte.ts';
  import { hasLink, missingItems, oneDrive, pasteProblem, TEXTS } from '../../lib/bench/texts.ts';
  import Bench from '../../lib/bench/ui/Bench.svelte';
  import EngineStatus from '../../lib/bench/ui/EngineStatus.svelte';
  import { cameFrom, leaveTo } from '../../lib/leave.ts';
  import { post } from '../../lib/post.ts';
  import { importAnyLanguage, type Engine } from '../../lib/sim/engine.browser.ts';
  import { FitImportError, importFit, outdatedPart, type Fit } from '../../lib/sim/engine.ts';
  import { allSkills } from '../../lib/sim/skills.ts';

  type Given = { name?: string; esf: string; origin?: Draft['origin']; start?: PilotChoice | null; /** What of it is not in the fit. */ missing?: Draft['missing']; /** With the adviser, a question of it. */ talk?: string };
  type Kind = keyof typeof TEXTS.start.again;
  type FromLibrary = { esf: string; ship: string; lost: string; start: PilotChoice | null };
  /** A fit from another page. `address` brings it again, and `name` is what it is called here. */
  type Opened = Given & { kind: Kind; address: string; said?: string; name: string };
  let { data }: { data: { fromLibrary: FromLibrary | null; doctrine: Given | null; shared: Given | null; proposal: Given | null; ship: Given | null; game: Given | null; gameData: string | null; crew: number; stamp: string; login: string | null; characters: { id: number; name: string }[]; videos: boolean } } = $props();

  const texts = TEXTS.start;
  const SHOWN_SHIPS = 12;
  let engine = $state.raw<Engine | null>(null);
  let fit = $state.raw<Fit | null>(null);
  let text = $state('');
  let search = $state('');
  let reading = $state(false);
  let problem = $state<string | null>(null);

  const KEY = 'neu';
  /** For the talk of a fit that is not the draft. The draft keeps its own. */
  const BESIDE = 'daneben';
  let talkKey = $state(KEY);
  type Kept = { fit: Fit; at: number; missing: Draft['missing']; said: string; from: Draft['origin']; back: string | undefined };
  /** The draft that waits while another fit is chosen. */
  let waiting = $state.raw<Kept | null>(null);
  /** What was just thrown away. Only here in the page. */
  let thrown = $state.raw<Pick<Kept, 'fit' | 'missing' | 'said' | 'from' | 'back'> | null>(null);
  let damaged = $state(false);
  /** Where the new fit comes from, when it is saved, and the page it was opened on. Undefined for one that was made here. */
  const from = $state<{ it: Draft['origin'] | undefined; back?: string | undefined }>({ it: undefined });
  /** Whose skills and implants the fit begins with. */
  let begins = $state.raw<PilotChoice | null>(null);
  /** What an answer has said that came after its workbench was gone. */
  let late = $state('');
  /** What the pasted text has that the fit has not. The draft keeps it. */
  const missing = $state<{ it: Draft['missing'] }>({ it: undefined });
  const notTaken = $derived(typeof missing.it === 'string' ? missing.it : missingItems(missing.it ?? []).trim());
  /** What the workbench says about the fit at its start. */
  let said = $state('');

  /** The fit from another page that is open. Changed or not, its address brings it as it was there. */
  let given = $state.raw<Opened | null>(null);
  /** The same on the start page, where it can be opened again. */
  let asked = $state.raw<Opened | null>(null);
  /** The page was loaded once more, and not opened. */
  let isAgain = false;
  let isFirst = true;
  $effect(() => {
    if (!engine || !isFirst) return;
    isFirst = false;
    untrack(start);
  });
  afterNavigate(async ({ type, from, to, shallow }) => {
    isAgain = type === 'enter' && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
    // From one address of the workbench to another one. Without a fit the same one may have a draft now.
    if (type === 'enter' || shallow || isFirst || from?.route.id !== to?.route.id || !to) return;
    if (fit && location.pathname + location.search === address) return;
    fit = null;
    await tick();
    waiting = asked = given = thrown = null;
    start();
  });

  /** What the address names. */
  function givenNow(): (Given & { kind: Kind; said?: string }) | null {
    const { fromLibrary, doctrine, shared, proposal, ship, game } = data;
    if (fromLibrary) return { ...fromLibrary, kind: 'library', origin: 'library', said: `${TEXTS.library.origin}: ${fromLibrary.lost}` };
    if (doctrine) return { ...doctrine, kind: 'doctrine', origin: 'doctrine' };
    for (const [kind, it] of Object.entries({ shared, proposal, ship, game }) as [Kind, Given | null][]) if (it) return { ...it, kind };
    return null;
  }

  /** Where the fits of a kind are, when nobody knows from which page this one was opened. */
  const homeOf = ({ kind, talk }: Given & { kind: Kind }): string =>
    ({ library: '/bibliothek', doctrine: '/gruppen', shared: `/teilen/${page.url.searchParams.get('teilen')}`, proposal: `/berater/${talk}`, ship: '/hangar', game: '/fits#spiel' })[kind];

  function start() {
    const again = isAgain;
    isAgain = false;
    address = location.pathname + location.search;
    const wanted = givenNow();
    // The data can still be of the address that this one was before its fit became the draft.
    if (wanted && (location.search || rawDraft(KEY) === null)) return openGiven({ name: '', ...wanted, address: page.url.pathname + page.url.search }, again);
    const draft = readDraft();
    // It comes without being asked for, so it takes no focus.
    if (!draft) return;
    moved = false;
    goOn(draft);
  }

  /** What stands there now. */
  let address = '';
  /** Loaded again, the page shows the fit as it came, or the draft. */
  function place(next: string) {
    // On its way to another page the workbench writes its last change down, and that page keeps its address.
    if (next === address || location.pathname + location.search !== address) return;
    address = next;
    replaceState(next, {});
  }

  function readDraft(): Kept | null {
    const draft: Draft | 'damaged' | null = loadDraft(KEY);
    if (!draft) return null;
    if (draft !== 'damaged') {
      try {
        const { fit, stopped } = importFit(draft.esf, allSkills(engine!.sde, 5));
        return { fit, at: draft.at, missing: draft.missing, said: oneDrive(stopped, engine!.sde), from: draft.origin, back: draft.back };
      } catch (error) {
        if (!(error instanceof FitImportError)) console.error(error);
        dropDraft(KEY);
      }
    }
    damaged = true;
    return null;
  }

  /** `isDraft`: the draft goes on, and with it its talk. `isBack`: the same for a fit that is only looked at. */
  function begin(next: Fit, { missing: left, said: about = '', from: it, back, isBack = false, isDraft = false, source = null }: { missing?: Draft['missing']; said?: string; from?: Draft['origin']; back?: string | undefined; isBack?: boolean; isDraft?: boolean; source?: Opened | null } = {}) {
    talkKey = isDraft ? KEY : BESIDE;
    [from.it, from.back, begins, given] = [it, back, source?.start ?? null, source];
    if (!isBack && !isDraft) dropTalk(BESIDE);
    [said, missing.it] = [about, left?.length ? left : undefined];
    [fit, waiting, thrown, asked, damaged, late, problem] = [next, null, null, null, false, '', null];
    place(source?.address ?? '/werkbank');
  }

  const goOn = ({ fit, ...draft }: Pick<Kept, 'fit' | 'missing' | 'said' | 'from' | 'back'>) => begin(fit, { ...draft, isDraft: true });

  /** `again`: after a reload its talk goes on. */
  function openGiven(it: Opened, again = false) {
    try {
      const read = importFit(it.esf, allSkills(engine!.sde, 5));
      const fit = it.kind === 'library' ? read.fit : { ...read.fit, name: it.name };
      const source = { ...it, name: fit.name || (engine!.sde.type(fit.ship.type_id)?.name ?? '') };
      begin(fit, { missing: it.missing, said: [it.said, oneDrive(read.stopped, engine!.sde)].filter(Boolean).join(' '), from: it.origin, back: cameFrom() ?? homeOf(it), isBack: again, source });
      if (it.talk && !(again && talkOf(BESIDE)?.id)) keepTalk({ key: BESIDE, id: it.talk, open: true, start: markOf(textOf(read.fit)) });
    } catch (error) {
      refused(error);
      waiting = readDraft();
    }
  }

  async function chooseAnother() {
    fit = null;
    // The workbench writes its last change down on its way out.
    await tick();
    waiting = readDraft();
    // With a draft of it the address is another one.
    asked = given?.address === address ? given : null;
  }

  /** Back to where the fit has come from. */
  function leave() {
    const to = from.back ?? (data.login === null ? null : '/fits');
    if (to === null) void chooseAnother();
    else leaveTo(to);
  }

  function onlate(message: string) {
    if (fit) return;
    late = message;
    waiting = readDraft();
  }

  function throwAway(gone: Fit, draft: Omit<Kept, 'fit' | 'at'>) {
    [fit, waiting, thrown] = [null, null, { ...draft, fit: gone }];
  }

  function onthrown(gone: Fit, offer: typeof offered.it) {
    // Loaded again, nobody knows any more how it was there.
    if (from.back) {
      offered.it = offer;
      leave();
    } else throwAway(gone, { missing: missing.it, said: '', from: from.it, back: undefined });
  }

  /** Gives the id of the new fit. Its talk goes with it. */
  async function create(text: string, origin: Draft['origin'], talk: string): Promise<{ id: string } | { problem: string }> {
    const answer = await post('/fits?/create', { text, origin: origin ?? 'editor' }, TEXTS.save.noAnswerNew);
    if ('problem' in answer) return answer;
    if (!('location' in answer)) return { problem: TEXTS.save.noAnswerNew };
    const id = answer.location.split('/').at(-1)!;
    moveTalk(talk, id);
    return { id };
  }
  async function store(text: string, origin: Draft['origin']): Promise<Answer> {
    const answer = await create(text, origin, KEY);
    return 'problem' in answer ? answer : { version: 1, message: '', plain: true };
  }

  async function save(text: string, base: number | null, key: string): Promise<Answer> {
    // It was changed during its first save and could not be kept as a draft.
    if (base !== null) {
      const answer = await post(`/fits/${key}?/save`, { text, base: String(base) }, TEXTS.save.noAnswer);
      if ('problem' in answer) return answer;
      if ('location' in answer) return { problem: TEXTS.save.noAnswer };
      const { message, saved } = answer.data as { message: string; saved: { version: number; plain: boolean } };
      return { ...saved, message, after: () => goto(`/fits/${key}`) };
    }
    const answer = await create(text, from.it, talkKey);
    if ('problem' in answer) return answer;
    return { version: 1, message: TEXTS.save.saved(1), plain: true, key: answer.id, after: () => goto(`/fits/${answer.id}`) };
  }

  /** The fit has become the draft, or is as it came again. Its talk goes with it. */
  function onkept(isKept: boolean) {
    place(isKept ? '/werkbank' : (given?.address ?? address));
    const next = isKept ? KEY : given ? BESIDE : talkKey;
    if (next === talkKey) return;
    // Also what was typed there.
    dropTalk(next);
    moveTalk(talkKey, next);
    talkKey = next;
  }

  const origin = $derived<Origin>({
    key: KEY, version: null, old: false, login: data.login, said, missing, from, given: given ? texts.again[given.kind] : undefined, save, store, onthrown, onlate,
    talk: talkKey,
    goOn: async () => {
      // Its own workbench, with the talk of the draft.
      fit = null;
      await tick();
      const draft = readDraft();
      if (draft) goOn(draft);
    },
    onkept,
  });

  const catalog = $derived(engine && catalogOf(engine.sde));
  const ships = $derived(search.trim() === '' ? [] : (catalog?.ships(search) ?? []));

  async function paste(event: SubmitEvent) {
    event.preventDefault();
    if (!engine || reading) return;
    reading = true;
    problem = null;
    try {
      // Loaded only for a link, so that the first visit stays small.
      if (hasLink(text)) {
        const [{ linkIn }, { LATER_TEXTS }] = await Promise.all([import('../../lib/library/links.ts'), import('../../lib/bench/latertexts.ts')]);
        const link = linkIn(text);
        if (link) {
          problem = LATER_TEXTS.links['kill' in link || ('video' in link && data.videos) ? 'inFittings' : 'other'];
          reading = false;
          return;
        }
      }
      const imported = await importAnyLanguage(text, engine.version);
      // Like the server when it comes to saving.
      const outdated = outdatedPart(imported.fit, engine.sde);
      if (outdated) throw outdated;
      begin(imported.fit, { missing: imported.missing, said: oneDrive(imported.stopped, engine.sde) });
    } catch (error) {
      refused(error, text);
    }
    reading = false;
  }

  /** `text`: what was pasted. */
  function refused(error: unknown, text = '') {
    if (!(error instanceof FitImportError)) console.error(error);
    problem = error instanceof FitImportError ? pasteProblem(error, text) : texts.failed;
  }

  let view = $state<HTMLElement>();
  let workbench = $state<Bench>();
  function closeMissing() {
    missing.it = undefined;
    workbench?.closedMissing();
    // Its button goes too.
    view?.focus();
  }

  // What had the focus is gone after a change between the two views.
  let moved = false;
  function takeFocus(element: HTMLElement) {
    if (moved) {
      element.focus({ preventScroll: true });
      // The view is higher than the window, and what stands first in it matters most.
      scrollTo(0, 0);
    }
    moved = true;
  }
</script>

<svelte:head>
  <title>{texts.title} – Fitsune</title>
</svelte:head>

{#snippet status()}
  <EngineStatus version={data.gameData} bind:engine />
{/snippet}

{#if fit}
  <!-- First in the page for the keyboard and for screen readers, after what was chosen. -->
  <div class="view" tabindex="-1" bind:this={view} {@attach takeFocus} role="group" aria-label={texts.view} aria-describedby={notTaken ? 'missing' : undefined}>
    {#if notTaken}
      <div class="draft missing">
        <p id="missing">{notTaken}</p>
        <button type="button" onclick={closeMissing}>{TEXTS.sources.close}</button>
      </div>
    {/if}
    <Bench bind:this={workbench} {engine} {fit} {origin} start={begins} onleave={leave} characters={data.characters} tails={data.crew} stamp={data.stamp} extra={{ tools: [...(given?.kind === 'ship' ? [{ label: PAGE_TEXTS.rebuild, icon: 'again' as const, run: () => void goto(given!.address.replace('/werkbank', '/umbau')) }] : []), { label: texts.other, icon: 'other', run: () => workbench?.mayGo(chooseAnother) && chooseAnother() }] }}>{@render status()}</Bench>
  </div>
{:else}
  <div class="top"><h1 tabindex="-1" {@attach takeFocus}>{texts.title}</h1></div>
  <noscript>
    {#if data.fromLibrary}
      <h2>{TEXTS.library.origin}</h2>
      <p>{data.fromLibrary.ship}, {data.fromLibrary.lost}</p>
      <!-- As it is stored: guests may ask as often as they like, and must not take the thread that reads fits. -->
      <pre>{data.fromLibrary.esf}</pre>
    {/if}
    <p>{texts.noScript}</p>
  </noscript>
  {@render status()}
  <div role="status">
    {#if damaged}<p>{TEXTS.save.damaged}</p>{/if}
    {#if late}<p>{late}</p>{/if}
    {#if thrown}
      {const draft = $derived(thrown)}
      <p>{TEXTS.save.thrown} <button type="button" onclick={() => goOn(draft)}>{TEXTS.save.bringBack}</button></p>
    {/if}
  </div>
  {#if engine && asked}
    {const fit = $derived(asked)}
    <section class="draft" aria-labelledby="looked">
      <h2 id="looked">{texts.lookedAt}</h2>
      <button type="button" onclick={() => openGiven(fit, true)}>{texts.open(fit.name)}</button>
    </section>
  {/if}
  {#if engine && waiting}
    {const draft = $derived(waiting)}
    <section class="draft" aria-labelledby="draft">
      <h2 id="draft">{TEXTS.save.title}</h2>
      <p>{TEXTS.save.waiting(draft.fit.name || (engine.sde.type(draft.fit.ship.type_id)?.name ?? ''), draftTime(draft.at))}</p>
      <button type="button" onclick={() => goOn(draft)}>{TEXTS.save.goOn}</button>
      <button type="button" class="danger" onclick={() => (dropDraft(KEY), throwAway(draft.fit, draft))}>{TEXTS.save.discard}</button>
    </section>
  {/if}
  {#if engine}
    <div class="start">
      <section aria-labelledby="paste">
        <h2 id="paste">{texts.paste}</h2>
        <form onsubmit={paste}>
          <p><label for="text">{texts.pasteLabel}</label></p>
          <textarea id="text" rows="10" cols="70" required bind:value={text}></textarea>
          <p><button>{texts.show}</button></p>
        </form>
        <p role="alert">{reading ? texts.reading : (problem ?? '')}</p>
      </section>
      <section aria-labelledby="ship">
        <h2 id="ship">{texts.ship}</h2>
        <p><label for="search">{texts.shipLabel}</label></p>
        <input id="search" type="search" autocomplete="off" bind:value={search} />
        {#if search.trim() !== '' && ships.length === 0}<p>{texts.noShip}</p>{/if}
        <ul>
          {#each ships.slice(0, SHOWN_SHIPS) as { typeId, name } (typeId)}
            <li>
              <button type="button" onclick={() => begin(emptyFit(engine!.sde, typeId))}>{name}</button>
            </li>
          {/each}
        </ul>
        {#if ships.length > SHOWN_SHIPS}<p>{texts.more}</p>{/if}
      </section>
    </div>
  {/if}
{/if}

<style>
  .view:focus {
    outline: none;
  }

  .draft {
    margin: 0 0 8px;
    padding: 8px 12px;
    background: var(--floor);
    border-left: 5px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  .draft p {
    margin: 0 0 6px;
  }

  .missing {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    align-items: center;
  }

  .missing p {
    flex: 1 1 240px;
    margin: 0;
    overflow-wrap: anywhere;
  }

  .start {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    gap: 0 32px;
  }

  textarea,
  input {
    width: 100%;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 12px 0;
    padding: 0;
    list-style: none;
  }

  li button {
    color: var(--cream);
    background: var(--floor);
    border-color: var(--outline);
  }

  li button:hover {
    color: var(--ink);
    background: var(--cream);
  }
</style>

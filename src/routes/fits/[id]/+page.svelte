<script lang="ts" module>
  import { texts } from '../../../lib/i18n.ts';

  /** Not in the texts of the workbench, whose first visit has no room for it. */
  const PAGE_TEXTS = texts({
    de: {
      ask: 'Zu diesem Fit fragen', refits: 'Refits', rebuild: 'Umbauen auf …',
      written: 'Der Fit ist im Spiel gespeichert.',
      confirm: {
        title: (fit: string, character: string) => `Ins Spiel schreiben: „${fit}“ für ${character}`,
        version: (version: number) => `Geschrieben wird Version ${version}. Einen Fit mit gleichem Namen ersetzt das nicht, es kommt ein weiterer dazu.`,
        loses: 'Dabei geht etwas verloren:', losesNothing: 'Dabei geht nichts verloren.', yes: 'Ja, ins Spiel schreiben', cancel: 'Abbrechen',
      },
      isOld: (version: number) => `Du siehst die alte Version ${version}.`, toNewest: (version: number) => `Zur neuesten Version ${version}`,
      asText: 'Fit als Text (EFT, DNA, esf/1 oder JSON aus ESI). Der Name im Text ändert den Namen des Fits nicht.', saveVersion: 'Als neue Version speichern',
      eft: {
        loses: (what: string) => `EFT kann nicht alles aus diesem Fit speichern. Es fehlt: ${what}.`,
        forGame: 'Fürs Spiel: Statt mutierter Module steht hier ihr Grundmodul.', plain: 'Fit im Format EFT',
        forPyfa: 'Mit Abyss-Werten, für Pyfa und Fitsune:', rolled: 'Fit im Format EFT mit Abyss-Werten',
      },
      changed: (time: string) => `Zuletzt geändert: ${time}.`,
      name: 'Name', note: 'Notiz', tags: 'Tags, mit Komma getrennt', saveDetails: 'Angaben speichern',
      keeps: 'Die letzten 50 Versionen bleiben erhalten.', version: (version: number) => `Version ${version}`, restore: (version: number) => `Version ${version} wiederherstellen`,
      share: {
        fresh: (until: string) => `Neuer Link, gilt bis ${until}`,
        about: 'Wer den Link hat, sieht ohne Anmeldung eine Kopie von jetzt: Name, Schiff und alles im Fit, auch Implantate, Booster und Fracht. Notiz, Tags, Versionen und wer du bist, stehen nicht darin. Was du später änderst, auch nicht. Der Link gilt 30 Tage, du kannst ihn jederzeit beenden. Wer den Fit schon in seiner Werkbank hat, behält ihn.',
        newest: (version: number) => `Geteilt wird die neueste Version ${version}.`,
        create: 'Link erstellen', open: 'Offene Links', link: (made: string, until: string) => `Vom ${made}, gilt bis ${until}`, end: 'Beenden',
      },
      character: 'Charakter', check: 'Prüfen, was geschrieben wird',
      removes: 'Das löscht den Fit mit allen Versionen in Fitsune. Im Spiel bleibt er.', remove: 'Fit löschen',
    },
    en: {
      ask: 'Ask about this fit', refits: 'Refits', rebuild: 'Refit to …',
      written: 'The fit is saved in the game.',
      confirm: {
        title: (fit, character) => `Write into the game: “${fit}” for ${character}`,
        version: (version) => `Version ${version} will be written. It does not replace a fit with the same name, it is added as another one.`,
        loses: 'Something gets lost:', losesNothing: 'Nothing gets lost.', yes: 'Yes, write into the game', cancel: 'Cancel',
      },
      isOld: (version) => `You are looking at the old version ${version}.`, toNewest: (version) => `To the newest version ${version}`,
      asText: 'Fit as text (EFT, DNA, esf/1 or JSON from ESI). The name in the text does not change the name of the fit.', saveVersion: 'Save as new version',
      eft: {
        loses: (what) => `EFT cannot save everything in this fit. Missing: ${what}.`,
        forGame: 'For the game: the base module stands here instead of each mutated module.', plain: 'Fit in EFT format',
        forPyfa: 'With Abyss values, for Pyfa and Fitsune:', rolled: 'Fit in EFT format with Abyss values',
      },
      changed: (time) => `Last changed: ${time}.`,
      name: 'Name', note: 'Note', tags: 'Tags, separated by commas', saveDetails: 'Save details',
      keeps: 'The last 50 versions are kept.', version: (version) => `Version ${version}`, restore: (version) => `Restore version ${version}`,
      share: {
        fresh: (until) => `New link, valid until ${until}`,
        about: 'Whoever has the link sees a copy as it is now, without logging in: name, ship and everything in the fit, also implants, boosters and cargo. It does not include the note, tags, versions or who you are. What you change later is not in it either. The link is valid for 30 days, and you can end it at any time. Whoever already has the fit on their workbench keeps it.',
        newest: (version) => `The newest version ${version} is shared.`,
        create: 'Create link', open: 'Open links', link: (made, until) => `From ${made}, valid until ${until}`, end: 'End',
      },
      character: 'Character', check: 'Check what will be written',
      removes: 'This deletes the fit with all versions in Fitsune. It stays in the game.', remove: 'Delete fit',
    },
  });
</script>

<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import { enhance } from '../../../lib/forms.ts';
  import { goto } from '$app/navigation';
  import type { Snippet } from 'svelte';
  import { dropDraft } from '../../../lib/bench/draft.ts';
  import type { Clone, PilotChoice, Source } from '../../../lib/bench/pilot.ts';
  import type { Sheet } from '../../../lib/bench/sheet.ts';
  import { LATER_TEXTS } from '../../../lib/bench/latertexts.ts';
  import { oneDrive, TEXTS } from '../../../lib/bench/texts.ts';
  import Bench from '../../../lib/bench/ui/Bench.svelte';
  import CopyLink from '../../../lib/CopyLink.svelte';
  import { ROOM_TEXTS } from '../../../lib/rooms/texts.ts';
  import Dialog from '../../../lib/bench/ui/Dialog.svelte';
  import type { IconName } from '../../../lib/bench/ui/Icon.svelte';
  import type { Answer } from '../../../lib/bench/saving.svelte.ts';
  import EngineStatus from '../../../lib/bench/ui/EngineStatus.svelte';
  import type { Engine } from '../../../lib/sim/engine.browser.ts';
  import { cameFrom, leaveTo } from '../../../lib/leave.ts';
  import { timeText } from '../../../lib/clock.svelte.ts';
  import { post } from '../../../lib/post.ts';
  import { importFit, type Fit } from '../../../lib/sim/engine.ts';
  import { allSkills } from '../../../lib/sim/skills.ts';
  import type { FitStats } from '../../../lib/sim/stats.ts';

  type Confirm = {
    version: number;
    confirmation: string;
    characterId: number;
    characterName: string;
    name: string;
    warnings: string[];
  };
  type Link = { id: string; made: Date; until: Date };
  type Data = {
    fit: { id: string; name: string; note: string; tags: string[]; version: number; newest: number; esf: string; at: Date };
    versions: { number: number; at: Date }[];
    characters: { id: number; name: string }[];
    choice: PilotChoice;
    clones: Clone[];
    source: Source;
    hint: string | null;
    problem: string | null;
    read: { stats: FitStats; sheet: Sheet } | null;
    eft: string | null;
    eftRolled: string | null;
    losesInEft: string[];
    asks: boolean;
    written: boolean;
    links: Link[];
    local: boolean;
    /** From the layout. */
    gameData: string | null;
    crew: number;
    stamp: string;
    login: string | null;
  };
  type Result = {
    message?: string;
    text?: string;
    base?: number | null;
    details?: { name: string; note: string; tags: string };
    confirm?: Confirm;
    /** Shown only once. */
    link?: string;
    until?: Date;
    links?: Link[];
  };
  let { data, form }: { data: Data; form: Result | null } = $props();

  const fit = $derived(data.fit);
  /** The last version saved from the workbench here. The data of the page stay those it was opened with. */
  let own = $state.raw<{ id: string; version: number; at: string; asText: typeof asText } | null>(null);
  /** All of them, newest first. */
  let savedHere = $state.raw<{ number: number; at: Date | string }[]>([]);
  const saved = $derived(own?.id === fit.id && own.version > fit.newest ? own : null);
  /** What the form for the text starts with. */
  const asText: { text: string; base: number } = $derived(saved?.asText ?? { text: fit.esf, base: fit.version });
  /** Null when the page is gone. */
  let field = $state.raw<HTMLTextAreaElement | null>(null);
  const old = $derived(fit.version !== fit.newest && !saved);
  const version = $derived(saved?.version ?? fit.version);
  const versions = $derived(saved ? [...savedHere.filter(({ number }) => number > fit.newest), ...data.versions] : data.versions);
  let unsaved = $state(false);
  type Key = Exclude<keyof typeof TEXTS.tools, 'title'>;
  /** What the form that was just refused belongs to. */
  const answered = $derived<Key | null>(form?.text !== undefined ? 'text' : form?.details !== undefined ? 'details' : form?.links ? 'share' : null);
  let opened = $derived<Key | null>(answered);
  /** The page is no longer only what the server has sent. */
  let runs = $state(false);
  $effect(() => {
    runs = true;
  });
  const details = $derived(form?.details ?? { name: fit.name, note: fit.note, tags: fit.tags.join(', ') });

  let engine = $state.raw<Engine | null>(null);
  // By itself, so that loading the same fit again does not start the workbench over.
  const esf = $derived(data.fit.esf);
  const readHere = $derived.by((): { fit: Fit; said: string } | null => {
    if (!engine) return null;
    try {
      const { fit, stopped } = importFit(esf, allSkills(engine.sde, 5));
      return { fit, said: oneDrive(stopped, engine.sde) };
    } catch (error) {
      console.error(error);
      return null;
    }
  });

  async function save(text: string, base: number | null): Promise<Answer> {
    const { id } = fit;
    const answer = await post(`/fits/${id}?/save`, { text, base: String(base) }, TEXTS.save.noAnswer);
    if ('problem' in answer) return answer;
    if ('location' in answer) return { problem: TEXTS.save.noAnswer };
    const { message, saved } = answer.data as { message: string; saved: { version: number; at: string; plain: boolean } };
    if (field && id === fit.id) {
      savedHere = [{ number: saved.version, at: saved.at }, ...(own?.id === id ? savedHere : [])];
      // What somebody has typed there stays, and also the version it was made to.
      own = { id, ...saved, asText: field.value === asText.text ? { text, base: saved.version } : asText };
      // The address of an old version would bring that one back.
      if (location.search) void goto(`/fits/${id}`, { replace: true, shallow: true });
    }
    return { message, version: saved.version, plain: saved.plain };
  }

  const parts = $derived<{ key: Key; icon: IconName; content: Snippet }[]>([
    { key: 'text', icon: 'text', content: text },
    // It is the version the page was opened with.
    ...(data.eft !== null && !saved ? [{ key: 'eft' as const, icon: 'copy' as const, content: eft }] : []),
    { key: 'details', icon: 'details', content: about },
    { key: 'versions', icon: 'versions', content: history },
    { key: 'share', icon: 'share', content: share },
    { key: 'game', icon: 'game', content: game },
    { key: 'remove', icon: 'remove', content: remove },
  ]);

  const links = $derived(form?.links ?? data.links);
  /** The workbench stays as it is: nothing on this page is loaded again. */
  const inPlace: SubmitFunction = () => ({ update }) => update({ refreshAll: false, navigate: false });

  /** The draft goes with its fit, and last, because the workbench still writes on its way out. */
  const deleting: SubmitFunction = () => {
    const { id } = fit;
    return async ({ result, update }) => {
      await update();
      if (result.type === 'redirect') dropDraft(id);
    };
  };
</script>

<svelte:head>
  <title>{fit.name} – Fitsune</title>
</svelte:head>

<!-- Answers come first, so that nobody misses them below the workbench. -->
{#if form?.message}
  <p role="status">{form.message}</p>
{:else if data.written && !form}
  <p role="status">{PAGE_TEXTS.written}</p>
{/if}

{#if form?.confirm}
  {const confirm = $derived(form.confirm)}
  <section aria-labelledby="confirm">
    <h2 id="confirm">{PAGE_TEXTS.confirm.title(confirm.name, confirm.characterName)}</h2>
    <p>{PAGE_TEXTS.confirm.version(confirm.version)}</p>
    {#if confirm.warnings.length > 0}
      <p>{PAGE_TEXTS.confirm.loses}</p>
      <ul>
        {#each confirm.warnings as warning (warning)}<li>{warning}</li>{/each}
      </ul>
    {:else}
      <p>{PAGE_TEXTS.confirm.losesNothing}</p>
    {/if}
    <form method="post" action="?/write">
      <input type="hidden" name="character" value={confirm.characterId} />
      <input type="hidden" name="confirmation" value={confirm.confirmation} />
      <button name="confirmed" value="yes">{PAGE_TEXTS.confirm.yes}</button>
    </form>
    <p class="links"><a href="/fits/{fit.id}">{PAGE_TEXTS.confirm.cancel}</a></p>
  </section>
{/if}

{#if old}
  <p class="links">{PAGE_TEXTS.isOld(fit.version)} <a href="/fits/{fit.id}">{PAGE_TEXTS.toNewest(fit.newest)}</a></p>
{/if}
<Bench
  {engine}
  fit={readHere?.fit ?? null}
  origin={{ key: fit.id, version: fit.version, old: fit.version !== fit.newest, login: data.login, save, said: readHere?.said ?? '' }}
  bind:unsaved
  onleave={() => leaveTo(cameFrom() ?? '/fits')}
  extra={{
    compare: `/vergleich?a=${fit.id}`,
    tools: [{ label: PAGE_TEXTS.refits, icon: 'again' as const, run: () => void goto(`/fits/${fit.id}/refits`) }, { label: PAGE_TEXTS.rebuild, icon: 'other' as const, run: () => void goto(`/umbau?fit=${fit.id}`) }, ...(data.asks ? [{ label: PAGE_TEXTS.ask, icon: 'other' as const, run: () => void goto(`/berater?fit=${fit.id}`) }] : []), ...parts.map(({ key, icon }) => ({ label: TEXTS.tools[key], icon, run: () => (opened = key), ...(key === 'remove' && { danger: true as const }) }))],
  }}
  name={fit.name}
  characters={data.characters}
  tails={data.crew}
  stamp={data.stamp}
  served={{
    read: data.read,
    problem: data.problem,
    choice: data.choice,
    clones: data.clones,
    source: data.source,
    hint: data.hint,
    form: { action: `/fits/${fit.id}`, version: fit.version !== fit.newest ? fit.version : null },
  }}
>
  <EngineStatus version={data.gameData} without={data.read ? LATER_TEXTS.saved.serverValues : ''} bind:engine />
</Bench>

{#snippet notInHere()}
  {#if unsaved}<p><strong>{LATER_TEXTS.saved.notInHere(version)}</strong></p>{/if}
{/snippet}
<!-- Behind the window it opens again, the answer above the workbench would not be seen. -->
{#snippet answer()}{#if runs && form?.message}<p role="alert">{form.message}</p>{/if}{/snippet}

{#snippet text()}
  {@render notInHere()}
  <form method="post" action="?/save">
    {#if form?.text !== undefined}{@render answer()}{/if}
    <input type="hidden" name="base" value={form?.base ?? asText.base} />
    <p><label for="text">{PAGE_TEXTS.asText}</label></p>
    <textarea bind:this={field} id="text" name="text" rows="15" cols="70" required value={form?.text ?? asText.text}></textarea>
    <p><button>{PAGE_TEXTS.saveVersion}</button></p>
  </form>
{/snippet}
{#snippet eft()}
  {@render notInHere()}
  {#if data.losesInEft.length > 0}
    <p>{PAGE_TEXTS.eft.loses(data.losesInEft.join(', '))}</p>
  {/if}
  {#if data.eftRolled !== null}<p>{PAGE_TEXTS.eft.forGame}</p>{/if}
  <!-- The arrow keys scroll it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div tabindex="0" role="group" aria-label={PAGE_TEXTS.eft.plain}><pre>{data.eft}</pre></div>
  {#if data.eftRolled !== null}
    <p>{PAGE_TEXTS.eft.forPyfa}</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div tabindex="0" role="group" aria-label={PAGE_TEXTS.eft.rolled}><pre>{data.eftRolled}</pre></div>
  {/if}
{/snippet}
{#snippet about()}
  <form method="post" action="?/details">
    {#if form?.details !== undefined}{@render answer()}{/if}
    <p>{PAGE_TEXTS.changed(timeText(saved?.at ?? fit.at))}</p>
    <p><label>{PAGE_TEXTS.name} <input name="name" value={details.name} required /></label></p>
    <p><label for="note">{PAGE_TEXTS.note}</label></p>
    <textarea id="note" name="note" rows="5" cols="70" value={details.note}></textarea>
    <p><label>{PAGE_TEXTS.tags} <input name="tags" value={details.tags} /></label></p>
    <p><button>{PAGE_TEXTS.saveDetails}</button></p>
  </form>
{/snippet}
{#snippet history()}
  <p>{PAGE_TEXTS.keeps}</p>
  <ul class="versions">
    {#each versions as { number, at } (number)}
      <li>
        <span class="links"><a href="/fits/{fit.id}?version={number}">{PAGE_TEXTS.version(number)}</a></span> {timeText(at)}
        {#if number !== (saved?.version ?? fit.newest)}
          <form method="post" action="?/restore">
            <input type="hidden" name="version" value={number} />
            <button>{PAGE_TEXTS.restore(number)}</button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}
{#snippet share()}
  {@render notInHere()}
  {#if form?.links}{@render answer()}{/if}
  {#if form?.link}{#key form.link}<CopyLink link={form.link} label={PAGE_TEXTS.share.fresh(timeText(form.until!))} />{/key}{/if}
  <p>
    {PAGE_TEXTS.share.about}
    {#if old}{PAGE_TEXTS.share.newest(fit.newest)}{/if}
  </p>
  {#if data.local}<p>{ROOM_TEXTS.onlyHere}</p>{/if}
  <form method="post" action="?/share" {@attach enhance(inPlace)}><button>{PAGE_TEXTS.share.create}</button></form>
  {#if links.length > 0}
    <h3>{PAGE_TEXTS.share.open}</h3>
    <ul class="versions">
      {#each links as { id, made, until } (id)}
        <li>
          <span id="link-{id}">{PAGE_TEXTS.share.link(timeText(made), timeText(until))}</span>
          <form method="post" action="?/unshare" {@attach enhance(inPlace)}>
            <input type="hidden" name="link" value={id} />
            <button class="danger" aria-describedby="link-{id}">{PAGE_TEXTS.share.end}</button>
          </form>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}
{#snippet game()}
  {@render notInHere()}
  <form method="post" action="?/preview">
    <label>
      {PAGE_TEXTS.character}
      <select name="character">
        {#each data.characters as character (character.id)}<option value={character.id}>{character.name}</option>{/each}
      </select>
    </label>
    <button>{PAGE_TEXTS.check}</button>
  </form>
{/snippet}
{#snippet remove()}
  <form method="post" action="?/delete" {@attach enhance(deleting)}>
    <p>{PAGE_TEXTS.removes}</p>
    <button class="danger">{PAGE_TEXTS.remove}</button>
  </form>
{/snippet}

{#if runs}
  <!-- All of them stay, so that nothing typed is lost when one closes. -->
  {#each parts as { key, content } (`${fit.id} ${key}`)}
    <Dialog title={TEXTS.tools[key]} shown={opened === key} onclose={() => (opened = null)}><div class="part">{@render content()}</div></Dialog>
  {/each}
{:else}
  <!-- Without scripts nothing opens the windows. -->
  <div class="folds">
    <p class="links">{PAGE_TEXTS.changed(timeText(fit.at))} <a href="/vergleich?a={fit.id}">{TEXTS.compare.withOther}</a> <a href="/fits/{fit.id}/refits">{PAGE_TEXTS.refits}</a> <a href="/umbau?fit={fit.id}">{PAGE_TEXTS.rebuild}</a>{#if data.asks}{' '}<a href="/berater?fit={fit.id}">{PAGE_TEXTS.ask}</a>{/if}</p>
    {#each parts as { key, content } (key)}
      <details class="fold" open={key === answered}><summary>{TEXTS.tools[key]}</summary>{@render content()}</details>
    {/each}
  </div>
{/if}

<style>
  .folds {
    display: grid;
    margin-top: 10px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
    gap: 8px;
    align-items: start;
  }

  .folds > .links {
    grid-column: 1 / -1;
    margin: 0;
  }

  /* They are windows then, and until the page runs nothing may flash up. */
  @media (scripting: enabled) {
    .folds {
      display: none;
    }
  }

  .part {
    padding: 8px 16px 18px;
    overflow-y: auto;
  }

  textarea {
    width: 100%;
  }

  /* Nothing to scroll sideways, which a keyboard could not do. Copying gives the lines as they are. */
  pre {
    white-space: pre-wrap;
  }

  .versions {
    padding: 0;
    list-style: none;
  }

  .versions li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
    padding: 4px 0;
    border-bottom: 1px solid #ffffff2e;
  }
</style>

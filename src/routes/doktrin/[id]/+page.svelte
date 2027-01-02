<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      version: (version: number, at: string) => `Version ${version} vom ${at}`,
      inArchive: ', im Archiv',
      fits: 'Fits',
      ships: (count: number) => `${count} ${count === 1 ? 'Schiff' : 'Schiffe'}`,
      fitsFor: (count: number) => `Fits für ${count} ${count === 1 ? 'Schiff' : 'Schiffe'}`,
      without: 'Ob du die Fits fliegen kannst, steht deshalb nicht da.',
      pilot: 'Pilot',
      noSkills: 'Für diesen Charakter ist kein Skillstand da.',
      skillsFailed: 'Der Skillstand ließ sich nicht laden.',
      skillsLoad: 'Der Skillstand lädt …',
      skills: (at: string, stale: boolean) => `Skills vom ${at}${stale ? ' (veraltet)' : ''}, Implantate aus dem Fit. Die Werkbank nimmt deine eigenen. Das rechnet dein Browser, FCs sehen nur, was du freigibst.`,
      outdated: 'veraltet', canFly: 'kannst du fliegen', unfit: 'passt bei dir nicht',
      lacksSkills: (count: number) => (count === 1 ? '1 Skill fehlt' : `${count} Skills fehlen`),
      best: ', beste Wahl', or: 'oder', optional: 'Kann fehlen.',
      toBench: 'In der Werkbank öffnen', eft: 'EFT kopieren', eftForGame: 'EFT fürs Spiel kopieren', eftRolled: 'EFT mit Abyss-Werten kopieren',
      eftNote: 'Der EFT fürs Spiel kennt keine Abyss-Werte: Dort steht das Grundmodul. Pyfa und Fitsune lesen den anderen.',
      refits: (count: number) => (count === 1 ? '1 Refit' : `${count} Refits`),
      refitsAbout: 'Dasselbe Schiff, anders ausgerüstet. Der Umbau zeigt, was raus und was rein muss.',
      there: 'Umbau dorthin', back: 'Umbau zurück', open: 'Werkbank',
      outdatedFit: 'Dieser Fit passt nicht mehr zu den Spieldaten.',
      noFits: 'Noch ist kein Fit dabei.',
      who: 'Wer kann das fliegen',
      use: 'Mitnehmen',
      all: 'Alle Fits kopieren (EFT)', allForGame: 'Alle Fits kopieren (EFT fürs Spiel)', allRolled: 'Alle Fits kopieren (EFT mit Abyss-Werten)',
      multibuy: 'Einkaufsliste kopieren (Multibuy)', fleet: 'Flotte ansehen',
      toList: 'Auf die Einkaufsliste', newList: 'Neue Liste', worn: 'Mit Implantaten und Boostern', put: 'Auf die Liste setzen',
      counted: 'Gezählt wird der erste Fit jeder Position, so oft wie er gebraucht wird.',
      newIn: (version: number) => `Neu in Version ${version}`,
      difference: { added: 'Neu', changed: 'Geändert', removed: 'Weg' },
      same: (version: number) => `Die Fits sind wie in Version ${version}.`,
      first: 'Das ist die erste Version.',
      versions: 'Versionen:',
      manage: 'Verwalten',
      hasDraft: 'Es gibt einen Entwurf, der noch nicht veröffentlicht ist.',
      edit: 'Bearbeiten', editDraft: 'Entwurf bearbeiten',
      onlyFcs: 'Nur noch FCs zeigen', everybody: 'Allen in der Gruppe zeigen',
      toArchive: 'Ins Archiv legen', fromArchive: 'Aus dem Archiv holen',
      olderToo: 'Zeigst du sie allen, sind auch die älteren Versionen für alle zu lesen.',
      copyTo: 'In eine Gruppe kopieren', group: 'Gruppe', copy: 'Als Entwurf kopieren', withoutOlder: 'Ältere Versionen kommen nicht mit.',
      delete: 'Löschen',
      deletesDraft: { strong: 'Das löscht den Entwurf endgültig.', rest: 'Er war nie veröffentlicht, also kann ihn niemand zurückholen.' },
      deleteDraft: 'Entwurf endgültig löschen',
      deletes: (days: number, most: number) => `Das löscht die Doktrin mit allen Versionen für alle. Wer die Gruppe leitet, kann sie ${days} Tage lang zurückholen. Sind schon ${most} gelöscht, verschwindet die älteste davon für immer.`,
      deleteDoctrine: 'Doktrin löschen',
    },
    en: {
      version: (version, at) => `Version ${version} from ${at}`,
      inArchive: ', in the archive',
      fits: 'Fits',
      ships: (count) => `${count} ${count === 1 ? 'ship' : 'ships'}`,
      fitsFor: (count) => `Fits for ${count} ${count === 1 ? 'ship' : 'ships'}`,
      without: 'That is why it does not say whether you can fly the fits.',
      pilot: 'Pilot',
      noSkills: 'There are no skills for this character.',
      skillsFailed: 'The skills could not be loaded.',
      skillsLoad: 'The skills are loading …',
      skills: (at, stale) => `Skills from ${at}${stale ? ' (outdated)' : ''}, implants from the fit. The workbench uses your own. Your browser calculates this, FCs only see what you share.`,
      outdated: 'outdated', canFly: 'you can fly it', unfit: 'does not fit for you',
      lacksSkills: (count) => (count === 1 ? '1 skill missing' : `${count} skills missing`),
      best: ', best choice', or: 'or', optional: 'Optional.',
      toBench: 'Open in the workbench', eft: 'Copy EFT', eftForGame: 'Copy EFT for the game', eftRolled: 'Copy EFT with abyssal values',
      eftNote: 'The EFT for the game knows no Abyss values: it has the base module instead. Pyfa and Fitsune read the other one.',
      refits: (count) => (count === 1 ? '1 refit' : `${count} refits`),
      refitsAbout: 'The same ship, fitted in another way. The refit shows what has to come out and what has to go in.',
      there: 'Refit to it', back: 'Refit back', open: 'Workbench',
      outdatedFit: 'This fit no longer matches the game data.',
      noFits: 'There is no fit in it yet.',
      who: 'Who can fly this',
      use: 'Take with you',
      all: 'Copy all fits (EFT)', allForGame: 'Copy all fits (EFT for the game)', allRolled: 'Copy all fits (EFT with abyssal values)',
      multibuy: 'Copy shopping list (Multibuy)', fleet: 'View fleet',
      toList: 'To the shopping list', newList: 'New list', worn: 'With implants and boosters', put: 'Put on the list',
      counted: 'The first fit of each position counts, as many times as it is needed.',
      newIn: (version) => `New in version ${version}`,
      difference: { added: 'New', changed: 'Changed', removed: 'Gone' },
      same: (version) => `The fits are the same as in version ${version}.`,
      first: 'This is the first version.',
      versions: 'Versions:',
      manage: 'Manage',
      hasDraft: 'There is a draft that is not published yet.',
      edit: 'Edit', editDraft: 'Edit draft',
      onlyFcs: 'Show only to FCs', everybody: 'Show to everybody in the group',
      toArchive: 'Move to the archive', fromArchive: 'Take out of the archive',
      olderToo: 'If you show it to everybody, everybody can also read the older versions.',
      copyTo: 'Copy to a group', group: 'Group', copy: 'Copy as draft', withoutOlder: 'Older versions are not copied.',
      delete: 'Delete',
      deletesDraft: { strong: 'This deletes the draft for good.', rest: 'It was never published, so nobody can restore it.' },
      deleteDraft: 'Delete draft for good',
      deletes: (days, most) => `This deletes the doctrine with all versions for everybody. Whoever leads the group can restore it for ${days} days. If ${most} are already deleted, the oldest of them disappears forever.`,
      deleteDoctrine: 'Delete doctrine',
    },
  });
</script>

<script lang="ts">
  import { untrack, type ComponentProps, type Snippet } from 'svelte';
  import { page } from '$app/state';
  import { loadPilot } from '../../../lib/bench/bench.svelte.ts';
  import type { Pilot } from '../../../lib/bench/pilot.ts';
  import ShipImage from '../../../lib/art/ShipImage.svelte';
  import EngineStatus from '../../../lib/bench/ui/EngineStatus.svelte';
  import { timeText } from '../../../lib/clock.svelte.ts';
  import { hasRolled } from '../../../lib/doctrine/text.ts';
  import { bestFit } from '../../../lib/doctrine/best.ts';
  import CopyText from '../../../lib/doctrine/CopyText.svelte';
  import Overview from '../../../lib/doctrine/Overview.svelte';
  import RoleSign from '../../../lib/doctrine/RoleSign.svelte';
  import { OwnState, type OwnRow } from '../../../lib/doctrine/own.svelte.ts';
  import OwnFit from '../../../lib/doctrine/OwnFit.svelte';
  import type { Engine } from '../../../lib/sim/engine.browser.ts';
  import { DOCTRINE_TEXTS, MAX_DELETED, RESTORE_DAYS, ROLES, roleText, VISIBLE, type Role } from '../../../lib/doctrine/types.ts';
  import { KINDS, type RoomKind } from '../../../lib/rooms/texts.ts';
  import { loadFolded, saveFolded } from '../../../lib/ships/folded.ts';

  type Fit = { id: string; name: string; note: string; ship: string; shipTypeId: number };
  type OwnableFit = Fit & { esf: string; refits: { id: string; name: string; isRolled: boolean }[] };
  type Doctrine = {
    id: string; roomId: string; room: string; kind: RoomKind; name: string; note: string; visibility: 'all' | 'fcs'; archived: boolean;
    version: number | null; publishedAt: Date | null; change: string; right: 'read' | 'fc' | 'manager' | 'lead'; hasDraft: boolean; versions: number[];
    positions: { role: Role; count: number; required: boolean; fits: OwnableFit[] }[];
  };
  let { data, form }: {
    data: {
      doctrine: Doctrine | null;
      difference: { added: Fit[]; changed: Fit[]; removed: Fit[] } | null;
      rooms: { id: string; name: string; kind: RoomKind }[];
      lists: { id: string; name: string }[];
      characters: { id: number; name: string }[];
      /** Null for everybody but FCs. */
      overview: ComponentProps<typeof Overview>['overview'] | null;
      gameData: string | null;
      stamp: string;
    };
    form: { message?: string } | null;
  } = $props();

  const groups = $derived(
    ROLES.map((role) => ({ role, positions: data.doctrine?.positions.filter((one) => one.role === role) ?? [] })).filter(({ positions }) => positions.length > 0),
  );
  const shipsIn = (positions: { count: number }[]) => positions.reduce((sum, { count }) => sum + count, 0);
  const ships = $derived(shipsIn(data.doctrine?.positions ?? []));
  /** An older version is asked for by its number everywhere. */
  const query = $derived(data.doctrine?.version && data.doctrine.version !== data.doctrine.versions[0] ? `fassung=${data.doctrine.version}` : '');
  let engine = $state.raw<Engine | null>(null);
  let chosen = $state('');
  let pilot = $state.raw<Pilot | 'none' | 'failed' | null>(null);
  /** The main comes first. */
  const pilotId = $derived(data.characters.some(({ id }) => String(id) === chosen) ? chosen : String(data.characters[0]?.id ?? ''));
  $effect(() => {
    // Also when a sync has brought newer skills.
    void data.stamp;
    const id = pilotId;
    let old = false;
    if (id && engine) loadPilot(id).then((loaded) => !old && (pilot = loaded ?? 'none'), (error: unknown) => {
      console.error(error);
      if (!old) pilot = 'failed';
    });
    return () => (old = true);
  });
  const own = $derived(engine && new OwnState(engine.sde));
  const fitsKey = $derived(data.doctrine?.positions.flatMap(({ fits }) => fits.map(({ id }) => id)).join() ?? '');
  $effect(() => {
    void fitsKey;
    const [state, one] = [own, pilot];
    // They start anew for other fits only, not whenever the page asks the server again.
    if (state && one && typeof one === 'object') untrack(() => data.doctrine && state.start(data.doctrine, one));
    return () => state?.stop();
  });
  const rows = $derived(pilot && typeof pilot === 'object' ? (own?.rows ?? null) : null);
  const flies = $derived(new Map([...(rows ?? [])].flatMap(([id, row]) => (row ? [[id, row.fly] as const] : []))));
  let opened = $state<string | null>(null);

  function flyText(row: OwnRow | null | undefined): string {
    if (row === undefined) return '…';
    if (row === null) return TEXTS.outdated;
    if (row.fly.yes) return TEXTS.canFly;
    const { length } = row.fly.skills;
    return length === 0 ? TEXTS.unfit : TEXTS.lacksSkills(length);
  }
  const anyRolled = $derived(data.doctrine?.positions.some(({ fits }) => fits.some(({ esf }) => hasRolled(esf))) ?? false);
  /** The cards beside the fits are open until somebody folds them, and then stay as they were left, for every doctrine. */
  let folded = $state.raw<string[]>([]);
  $effect.pre(() => {
    folded = loadFolded();
  });
  const nameOf = (card: string) => `doctrine ${card}`;
  function keep(card: string, open: boolean) {
    const name = nameOf(card);
    if (open === !folded.includes(name)) return;
    const others = loadFolded().filter((one) => one !== name);
    folded = open ? others : [...others, name];
    saveFolded(folded, page.data.login);
  }
  const about = ({ ship, name }: Fit) => (name === ship ? ship : `${ship}, ${name}`);
</script>

<svelte:head>
  <title>{data.doctrine?.name ?? DOCTRINE_TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet fitRow(fit: OwnableFit, count: number | null, best: boolean)}
  {const row = $derived(rows?.get(fit.id))}
  {const isRolled = $derived(hasRolled(fit.esf))}
  <details class="fit" name="fit" ontoggle={(event) => { if (event.currentTarget.open) opened = fit.id; else if (opened === fit.id) opened = null; }}>
    <summary>
      <div class="line">
        <div class="picture"><ShipImage typeId={fit.shipTypeId} name="" size={128} /></div>
        <span>{#if count !== null}<strong>{count}×</strong>{:else}{TEXTS.or}{/if} <strong>{fit.ship}</strong>{#if fit.name !== fit.ship}{' '}<span class="name">{fit.name}</span>{/if}{#if fit.refits.length > 0}{' '}<span class="name">+ {TEXTS.refits(fit.refits.length)}</span>{/if}</span>
        {#if rows}<span class={['can', { yes: row?.fly.yes, no: row && !row.fly.yes }]}>{flyText(row)}{#if best}<b>{TEXTS.best}</b>{/if}</span>{/if}
      </div>
    </summary>
    {#if fit.note}<p class="note">{fit.note}</p>{/if}
    <div class="row">
      <a class="button" href="/werkbank?doktrin={fit.id}">{TEXTS.toBench}<span class="hidden">: {about(fit)}</span></a>
      <CopyText href="/doktrin/{data.doctrine!.id}/text?fit={fit.id}{query && `&${query}`}" label={isRolled ? TEXTS.eftForGame : TEXTS.eft} quiet about={about(fit)} />
      {#if isRolled}<CopyText href="/doktrin/{data.doctrine!.id}/text?fit={fit.id}&abyss=1{query && `&${query}`}" label={TEXTS.eftRolled} quiet about={about(fit)} />{/if}
    </div>
    {#if isRolled}<p class="note">{TEXTS.eftNote}</p>{/if}
    {#if fit.refits.length > 0}
      <div class="refits">
        <h4>{TEXTS.refits(fit.refits.length)}</h4>
        <p>{TEXTS.refitsAbout}</p>
        <ul>
          {#each fit.refits as { id, name, isRolled } (id)}
            {const which = $derived(`${fit.ship}, ${name}`)}
            <li>
              <strong>{name}</strong>
              <div class="row">
                <a class="button" href="/umbau?fit={fit.id}&ziel={id}">{TEXTS.there}<span class="hidden">: {which}</span></a>
                <a class="button" href="/umbau?fit={id}&ziel={fit.id}">{TEXTS.back}<span class="hidden">: {which}</span></a>
                <a class="button" href="/werkbank?doktrin={id}">{TEXTS.open}<span class="hidden">: {which}</span></a>
                <CopyText href="/doktrin/{data.doctrine!.id}/text?fit={id}{query && `&${query}`}" label={isRolled ? TEXTS.eftForGame : TEXTS.eft} quiet about={which} />
                {#if isRolled}<CopyText href="/doktrin/{data.doctrine!.id}/text?fit={id}&abyss=1{query && `&${query}`}" label={TEXTS.eftRolled} quiet about={which} />{/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if engine && row && opened === fit.id}
      <div class="mine"><OwnFit {row} sde={engine.sde} esf={fit.esf} name={about(fit)} /></div>
    {:else if row === null}
      <p>{TEXTS.outdatedFit}</p>
    {/if}
  </details>
{/snippet}

{#snippet window(card: string, title: string, content: Snippet)}
  <section class="card" aria-label={title}>
    <details class={['window', card]} open={!folded.includes(nameOf(card))} ontoggle={(event) => keep(card, event.currentTarget.open)}>
      <summary><h2>{title}</h2></summary>
      <div class="in">{@render content()}</div>
    </details>
  </section>
{/snippet}

<div class="top">
  <h1>{data.doctrine?.name ?? DOCTRINE_TEXTS.title}</h1>
  {#if data.doctrine}
    {const { roomId, room, kind, version, publishedAt, archived, visibility } = $derived(data.doctrine)}
    <p>
      {version === null ? DOCTRINE_TEXTS.draft : TEXTS.version(version, timeText(publishedAt!))}, {VISIBLE[visibility]}{archived ? TEXTS.inArchive : ''}
    </p>
    <p class="links"><a href="/gruppen/{roomId}">{KINDS[kind]} {room}</a></p>
  {/if}
</div>

<p role="status">{form?.message ?? ''}</p>

{#if data.doctrine}
  {const { id, roomId, note, version, versions, change, right, hasDraft, visibility, archived, positions } = $derived(data.doctrine)}
  <div class={['board', { fc: data.overview }]}>
    <section class="card" aria-labelledby="fits">
      <h2 id="fits">{ships > 0 ? TEXTS.fitsFor(ships) : TEXTS.fits}</h2>
      {#if positions.length > 0}
        <EngineStatus version={data.gameData} bind:engine without={TEXTS.without} />
        {#if engine}
          <div class="pilot">
            <label>{TEXTS.pilot} <select value={pilotId} onchange={(event) => { [chosen, pilot] = [event.currentTarget.value, null]; }}>{#each data.characters as { id, name } (id)}<option value={String(id)}>{name}</option>{/each}</select></label>
            <p role="status">
              {#if pilot === 'none'}{TEXTS.noSkills}{:else if pilot === 'failed'}{TEXTS.skillsFailed}{:else if pilot}{TEXTS.skills(timeText(pilot.fetchedAt), pilot.stale)}{:else}{TEXTS.skillsLoad}{/if}
            </p>
          </div>
        {/if}
      {/if}
      {#if note}<p class="note">{note}</p>{/if}
      {#each groups as { role, positions } (role)}
        <h3><RoleSign {role} />{roleText(role)} · {TEXTS.ships(shipsIn(positions))}</h3>
        <ul class="positions">
          {#each positions as { count, required, fits }, index (index)}
            {const best = $derived(fits.length > 1 ? bestFit({ fits }, flies)?.id : undefined)}
            <li>
              {@render fitRow(fits[0]!, count, best === fits[0]!.id)}
              {#if !required}<p class="optional">{TEXTS.optional}</p>{/if}
              {#each fits.slice(1) as fit (fit.id)}{@render fitRow(fit, null, best === fit.id)}{/each}
            </li>
          {/each}
        </ul>
      {:else}
        <p>{TEXTS.noFits}</p>
      {/each}
    </section>

    {#if data.overview}
      {const overview = $derived(data.overview)}
      {#snippet who()}<Overview {id} {overview} {positions} />{/snippet}
      {@render window('who', TEXTS.who, who)}
    {/if}

    <div class="side">
      {#if positions.length > 0}
        {#snippet use()}
          <div class="actions">
            <CopyText href="/doktrin/{id}/text{query && `?${query}`}" label={anyRolled ? TEXTS.allForGame : TEXTS.all} />
            {#if anyRolled}
              <CopyText href="/doktrin/{id}/text?abyss=1{query && `&${query}`}" label={TEXTS.allRolled} quiet />
              <p>{TEXTS.eftNote}</p>
            {/if}
            <CopyText href="/doktrin/{id}/text?einkauf=1{query && `&${query}`}" label={TEXTS.multibuy} quiet />
            <a class="button" href="/flotte?doktrin={id}{query && `&${query}`}">{TEXTS.fleet}</a>
          </div>
          <form method="post" action="?/list{query && `&${query}`}" class="fields">
            <label>{TEXTS.toList} <select name="list"><option value="">{TEXTS.newList}</option>{#each data.lists as { id, name } (id)}<option value={id}>{name}</option>{/each}</select></label>
            <label><input type="checkbox" name="worn" /> {TEXTS.worn}</label>
            <button class="quiet">{TEXTS.put}</button>
          </form>
          <p>{TEXTS.counted}</p>
        {/snippet}
        {@render window('use', TEXTS.use, use)}
      {/if}

      {#if version !== null}
        {#snippet news()}
          {#if change}<p class="note">{change}</p>{/if}
          {#if data.difference}
            <ul>
              {#each ['added', 'changed', 'removed'] as const as kind (kind)}
                {#if data.difference[kind].length > 0}<li><strong>{TEXTS.difference[kind]}:</strong> {data.difference[kind].map(about).join('; ')}</li>{/if}
              {/each}
            </ul>
            {#if Object.values(data.difference).every((fits) => fits.length === 0)}<p>{TEXTS.same(version - 1)}</p>{/if}
          {:else if version === 1}
            <p>{TEXTS.first}</p>
          {/if}
          {#if versions.length > 1}
            <p class="links versions">{TEXTS.versions} {#each versions as number (number)}<a href="/doktrin/{id}?fassung={number}" aria-current={number === version ? 'page' : undefined}>{number}</a>{/each}</p>
          {/if}
        {/snippet}
        {@render window('news', TEXTS.newIn(version), news)}
      {/if}

      {#if right !== 'read'}
        {#snippet manage()}
          {#if hasDraft && version !== null}<p>{TEXTS.hasDraft}</p>{/if}
          <div class="actions">
            <a class="button" href="/doktrin/{id}/bearbeiten">{hasDraft ? TEXTS.editDraft : TEXTS.edit}</a>
            {#if right !== 'fc'}
              <form method="post" action="?/visibility">
                <input type="hidden" name="visibility" value={visibility === 'all' ? 'fcs' : 'all'} />
                <button class="quiet">{visibility === 'all' ? TEXTS.onlyFcs : TEXTS.everybody}</button>
              </form>
              <form method="post" action="?/archive">
                <input type="hidden" name="archived" value={archived ? 'no' : 'yes'} />
                <button class="quiet">{archived ? TEXTS.fromArchive : TEXTS.toArchive}</button>
              </form>
            {/if}
          </div>
          {#if right !== 'fc' && visibility === 'fcs' && versions.length > 1}<p>{TEXTS.olderToo}</p>{/if}
          <details>
            <summary>{TEXTS.copyTo}</summary>
            <form method="post" action="?/copy" class="fields">
              <label>{TEXTS.group} <select name="room">{#each data.rooms as one (one.id)}<option value={one.id} selected={one.id === roomId}>{one.name} ({KINDS[one.kind]})</option>{/each}</select></label>
              <button class="quiet">{TEXTS.copy}</button>
            </form>
            <p>{TEXTS.withoutOlder} {DOCTRINE_TEXTS.belongs}</p>
          </details>
          {#if right !== 'fc'}
            <details>
              <summary>{TEXTS.delete}</summary>
              <form method="post" action="?/delete" class="fields">
                {#if versions.length === 0}
                  <p><strong>{TEXTS.deletesDraft.strong}</strong> {TEXTS.deletesDraft.rest}</p>
                  <button class="danger">{TEXTS.deleteDraft}</button>
                {:else}
                  <p>{TEXTS.deletes(RESTORE_DAYS, MAX_DELETED)}</p>
                  <button class="danger">{TEXTS.deleteDoctrine}</button>
                {/if}
              </form>
            </details>
          {/if}
        {/snippet}
        {@render window('manage', TEXTS.manage, manage)}
      {/if}
    </div>
  </div>
{:else}
  <p>{DOCTRINE_TEXTS.unknown}</p>
{/if}

<style>
  [role='status']:empty {
    margin: 0;
  }

  .board {
    align-items: start;
  }

  @media (min-width: 1000px) {
    .board {
      grid-template-columns: 5fr 3fr;
    }

    /* The cards are below each other beside the fits. */
    .fc {
      grid-template-rows: auto 1fr;
    }

    .fc > :first-child {
      grid-row: span 2;
    }
  }

  @media (min-width: 1200px) {
    .fc {
      grid-template-columns: 5fr 3fr 3fr;
    }

    /* Without the names the others need no column of their own. */
    .fc:has(.who:not([open])) {
      grid-template-columns: 5fr 3fr;
    }
  }

  .pilot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
  }

  .pilot > p {
    flex: 1 1 260px;
    font-size: 15px;
  }

  .can {
    padding: 0 8px;
    font-size: 15px;
    border: 1px solid transparent;
    border-radius: calc(6px * var(--round));
  }

  .yes {
    color: var(--cream);
    background: var(--wall);
  }

  .no {
    border-color: currentcolor;
  }

  .mine {
    display: grid;
    gap: 6px;
    margin-top: 8px;
  }

  .refits {
    display: grid;
    gap: 4px;
    margin-top: 10px;
    padding-left: 10px;
    border-left: 4px solid var(--paper-line);
  }

  .refits h4 {
    margin: 0;
  }

  .refits .row {
    margin-top: 2px;
  }

  .side {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .window > summary {
    display: flex;
    gap: 10px;
    align-items: center;
    margin: -10px -12px;
    padding: 6px 12px;
  }

  .window > summary::before {
    width: 14px;
    font-size: 12px;
    content: '▶' / '';
  }

  .window[open] > summary::before {
    content: '▼' / '';
  }

  .window > .in {
    margin-top: 12px;
  }

  .card,
  .in {
    display: grid;
    gap: 6px;
    align-content: start;
    line-height: 1.3;
  }

  .card :is(h2, h3, p) {
    margin: 0;
  }

  .card ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .note {
    white-space: pre-line;
  }

  .fit {
    padding: 0 10px;
    border: 2px solid var(--paper-line);
    border-radius: calc(8px * var(--round));
  }

  .fit + .fit {
    margin: 4px 0 0 24px;
  }

  .fit[open] {
    padding-bottom: 10px;
  }

  .optional {
    padding-left: 12px;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* As many beside each other as there is room for. An open one needs all of it. */
  .positions {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    align-items: start;
  }

  .positions > li:has([open]) {
    grid-column: 1 / -1;
  }

  .line {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    /* Beside the marker. */
    width: calc(100% - 20px);
    vertical-align: middle;
  }

  .line > span:first-of-type {
    flex: 1 1 120px;
  }

  .name {
    display: block;
    font-size: 15px;
  }

  .picture {
    flex: none;
    width: 48px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-top: 6px;
  }

  summary {
    min-height: 44px;
    padding: 10px 0;
    cursor: pointer;
  }

  .fit summary {
    padding: 4px 0;
    outline-offset: -2px;
  }

  .side summary {
    font-weight: 600;
  }

  .fields {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 10px;
    margin-top: 6px;
  }

  .fields select {
    display: block;
    width: 100%;
  }

  .fields > label:first-child {
    flex: 1 1 180px;
  }

  .versions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
  }

  .versions a {
    justify-content: center;
  }

  .versions a[aria-current] {
    font-weight: 700;
    text-decoration: none;
  }

  .card a.button {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 6px 12px;
    font-weight: 600;
    text-decoration: none;
    border: 2px solid;
    border-radius: calc(8px * var(--round));
  }

  .card a.button:hover {
    text-decoration: underline;
  }

  .quiet {
    color: inherit;
    background: none;
    border-color: currentcolor;
  }
</style>

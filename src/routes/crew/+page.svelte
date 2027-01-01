<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      noName: 'Name noch nicht geladen',
      link: 'Alt verknüpfen', check: 'Corp und Allianz prüfen', load: 'Skills laden', places: 'Handelsplätze',
      opens: 'Ein Charakter mit Login-Recht öffnet dein ganzes Konto.',
      opensMore: 'Das gilt auch für die Gruppen aller deiner Charaktere, mit allen Rechten, die sie dort haben. Gib es keinem Charakter, den du mit anderen teilst. Nimmst du das Recht weg oder löst du einen Charakter, wird er überall abgemeldet. Ein gelöster Charakter macht auch in keiner Gruppe mehr mit und liest dort nichts mehr.',
      deleteAccount: 'Konto löschen',
      noMain: 'Dein Main ist nicht mehr da.', chooseMain: 'Wähle einen neuen Main.',
      second: 'Richte einen zweiten Login ein.', secondWhy: (main: string) => `Im Moment öffnet nur ${main} dein Konto. Verlierst du diesen Charakter, kommst du nicht mehr hinein. Verknüpfe einen Alt und gib ihm das Login-Recht.`,
      mayLogin: 'Darf sich anmelden.', mayNotLogin: 'Darf sich nicht anmelden.',
      withdrawn: (name: string) => `EVE hat die Freigaben von ${name} beendet.`, incomplete: 'EVE hat noch nicht alles freigegeben, was eingeschaltet ist.', nothing: (name: string) => `EVE hat für ${name} nichts freigegeben.`,
      renew: 'Neu freigeben',
      skills: (skills: number, implants: number, at: string, age: string) => `${skills} Skills, ${implants} Implantate. Stand: ${at} (${age})`, stale: 'veraltet', noSkills: 'Noch kein Skillstand geladen.',
      corporation: (name: string, director: boolean) => `Corporation: ${name}${director ? ', Direktor' : ''}.`, alliance: (name: string) => `Allianz: ${name}.`,
      unknown: 'EVE kennt diesen Charakter nicht mehr.', checked: (at: string) => `Geprüft: ${at}.`,
      waiting: 'Ob der Charakter Direktor ist, wird noch geprüft: Drücke in 1 bis 2 Stunden noch einmal auf „Corp und Allianz prüfen“.', notChecked: 'Corporation noch nicht geprüft.',
      permissions: 'Freigaben', of: (name: string) => ` von ${name}`, count: (on: number, all: number) => `${on} von ${all} an`,
      unused: ' (noch nicht genutzt)', missing: 'Fehlt bei EVE.', switch: (label: string, name: string) => `${label} für ${name}`,
      whole: 'EVE kennt nur die ganze Freigabe. „Aus“ heißt: Fitsune benutzt das nicht mehr und hat die Daten dazu gelöscht. Bei EVE bleibt es freigegeben, bis du alles zusammen beendest.',
      endAll: 'Alle Freigaben bei EVE beenden',
      /** `whose` is only read out. */
      right: { whose: (name: string) => `${name} das`, give: 'Login-Recht geben', take: 'Login-Recht nehmen' },
      unlink: (name: string) => `${name} lösen`, keep: (name: string) => `${name} darf sich weiter anmelden`,
      /** The first part is only read out. */
      makeMain: [(name: string) => name, 'zum Main machen'] as [(name: string) => string, string],
      without: (main: string, here: boolean) => `Ohne Häkchen verliert ${main} das Login-Recht und wird überall abgemeldet${here ? ', auch hier in diesem Browser' : ''}.`,
    },
    en: {
      noName: 'name not loaded yet',
      link: 'Link alt', check: 'Check corp and alliance', load: 'Load skills', places: 'Trading places',
      opens: 'A character with the login right opens your whole account.',
      opensMore: 'That includes the groups of all your characters, with all rights they have there. Do not give it to a character that you share with others. If you take the right away or unlink a character, it is logged out everywhere. An unlinked character also no longer takes part in any group and can no longer read there.',
      deleteAccount: 'Delete account',
      noMain: 'Your main is gone.', chooseMain: 'Choose a new main.',
      second: 'Set up a second login.', secondWhy: (main) => `Right now only ${main} opens your account. If you lose this character, you cannot get in any more. Link an alt and give it the login right.`,
      mayLogin: 'May log in.', mayNotLogin: 'May not log in.',
      withdrawn: (name) => `EVE has ended the permissions of ${name}.`, incomplete: 'EVE has not granted everything yet that is switched on.', nothing: (name) => `EVE has granted nothing for ${name}.`,
      renew: 'Renew permissions',
      skills: (skills, implants, at, age) => `${skills} ${skills === 1 ? 'skill' : 'skills'}, ${implants} ${implants === 1 ? 'implant' : 'implants'}. As of ${at} (${age})`, stale: 'outdated', noSkills: 'No skills loaded yet.',
      corporation: (name, director) => `Corporation: ${name}${director ? ', director' : ''}.`, alliance: (name) => `Alliance: ${name}.`,
      unknown: 'EVE does not know this character any more.', checked: (at) => `Checked: ${at}.`,
      waiting: 'Whether the character is a director is still being checked: press “Check corp and alliance” again in 1 to 2 hours.', notChecked: 'Corporation not checked yet.',
      permissions: 'Permissions', of: (name) => ` of ${name}`, count: (on, all) => `${on} of ${all} on`,
      unused: ' (not used yet)', missing: 'Missing at EVE.', switch: (label, name) => `${label} for ${name}`,
      whole: 'EVE only knows the whole permission. “Off” means: Fitsune no longer uses this and has deleted the data that belongs to it. At EVE the permission remains until you end everything together.',
      endAll: 'End all permissions at EVE',
      right: { whose: (name) => `${name}:`, give: 'Give login right', take: 'Take away login right' },
      unlink: (name) => `Unlink ${name}`, keep: (name) => `${name} may still log in`,
      makeMain: [(name) => `${name}:`, 'Make main'],
      without: (main, here) => `Without the check mark, ${main} loses the login right and is logged out everywhere${here ? ', also here in this browser' : ''}.`,
    },
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { SubmitFunction } from '$app/forms';
  import { enhance } from '../../lib/forms.ts';
  import Fox from '../../lib/art/Fox.svelte';
  import FreshLogin from '../../lib/FreshLogin.svelte';
  import { timeText } from '../../lib/clock.svelte.ts';
  import { GRANT } from '../../lib/grant.ts';
  import type { Character } from '../../lib/server/auth/characters.ts';
  import type { GroupId, GroupState } from '../../lib/server/scopes.ts';
  import Switch from '../../lib/Switch.svelte';

  /** Null until EVE was asked for it. */
  type Named = { name: string | null; ticker: string | null };
  type Shown = Omit<Character, 'scopes' | 'off'> & {
    states: Record<GroupId, GroupState>;
    /** EVE has granted something. */
    granted: boolean;
    skills: { skills: number; implants: number; at: Date; age: string; stale: boolean } | null;
    place: { corporation: Named | null; alliance: Named | null; director: 'proven' | 'waiting' | 'no'; at: Date } | null;
  };
  type Group = { id: GroupId; label: string; text: string; used: boolean };
  type Result = { message: string; open?: number; account?: boolean; /** The login is too old for it. */ stale?: boolean };
  let { data, form }: { data: { characters: Shown[]; current: number | null; groups: Group[] }; form: Result | null } = $props();

  /** Which lists are open, by character. New data must not close one. */
  const open = $state<Record<number, boolean>>(untrack(() => (form?.open ? { [form.open]: true } : {})));
  /** SvelteKit takes the focus to the start of the page after an action. */
  const keepFocus: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    await update();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  };
  const missing = ({ states }: Shown) => Object.values(states).includes('missing');

  const named = ({ name, ticker }: Named) => (name === null ? TEXTS.noName : `${name} [${ticker}]`);

  const main = $derived(data.characters.find((character) => character.isMain));
  const onlyMain = $derived(!data.characters.some((character) => character.loginAllowed && !character.isMain));
</script>

<svelte:head>
  <title>Crew – Fitsune</title>
</svelte:head>

<div class="top">
  <h1>Crew</h1>
  <Fox tails={data.characters.length} />
  {#if data.characters.length > 0}
    <form method="post" action="?/link"><button aria-describedby="grant">{TEXTS.link}</button></form>
    <form method="post" action="?/affiliation"><button>{TEXTS.check}</button></form>
    <noscript><form method="post" action="?/refresh"><button>{TEXTS.load}</button></form></noscript>
    <p class="links"><a href="/einkauf/plaetze">{TEXTS.places}</a></p>
    <p id="grant">{GRANT.link}</p>
    <details>
      <summary>{TEXTS.opens}</summary>
      <p>{TEXTS.opensMore}</p>
    </details>
  {/if}
</div>

{#if form}
  <p role="status">{form.message}</p>
  {#if form.stale}<FreshLogin back="crew" />{/if}
  {#if form.account}<p class="links"><a href="/konto">{TEXTS.deleteAccount}</a></p>{/if}
{/if}

{#if data.characters.length > 0}
  {#if !main}
    <p><strong>{TEXTS.noMain}</strong> {TEXTS.chooseMain}</p>
  {:else if onlyMain}
    <p>
      <strong>{TEXTS.second}</strong> {TEXTS.secondWhy(main.name)}
    </p>
  {/if}

  <div class="board">
    {#each data.characters as character (character.id)}
      <section class="card" aria-labelledby="character-{character.id}">
        <div class="line">
          <h2 id="character-{character.id}">{character.name}{character.isMain ? ' (Main)' : ''}</h2>
          <p>{character.isMain || character.loginAllowed ? TEXTS.mayLogin : TEXTS.mayNotLogin}</p>
        </div>

        {#if missing(character)}
          <div class="line">
            <p>
              {#if character.grantWithdrawn}
                <strong>{TEXTS.withdrawn(character.name)}</strong>
              {:else if character.granted}
                <strong>{TEXTS.incomplete}</strong>
              {:else}
                <strong>{TEXTS.nothing(character.name)}</strong>
              {/if}
            </p>
            <form method="post" action="?/renew">
              <input type="hidden" name="character" value={character.id} />
              <button>{TEXTS.renew}<span class="hidden">: {character.name}</span></button>
            </form>
          </div>
        {/if}

        {#if character.skills}
          <p>
            {TEXTS.skills(character.skills.skills, character.skills.implants, timeText(character.skills.at), character.skills.age)}{#if character.skills.stale}, <strong>{TEXTS.stale}</strong>{/if}
          </p>
        {:else if character.granted && character.states.skills !== 'off'}
          <p>{TEXTS.noSkills}</p>
        {/if}

        {#if character.place}
          {const { corporation, alliance, director, at } = $derived(character.place)}
          <p>
            {#if corporation}
              {TEXTS.corporation(named(corporation), director === 'proven')}
              {#if alliance}{TEXTS.alliance(named(alliance))}{/if}
            {:else}
              {TEXTS.unknown}
            {/if}
            {TEXTS.checked(timeText(at))}
            {#if director === 'waiting'}
              {TEXTS.waiting}
            {/if}
          </p>
        {:else}
          <p>{TEXTS.notChecked}</p>
        {/if}

        <details bind:open={open[character.id]}>
          <summary>
            {TEXTS.permissions}<span class="hidden">{TEXTS.of(character.name)}</span>: {TEXTS.count(data.groups.filter(({ id }) => character.states[id] === 'on').length, data.groups.length)}
          </summary>
          <ul>
            {#each data.groups as { id, label, text, used } (id)}
              {const state = $derived(character.states[id])}
              <li class="line">
                <p>
                  <strong>{label}</strong>{used ? '' : TEXTS.unused}. {text}
                  {#if state === 'missing'}<strong>{TEXTS.missing}</strong>{/if}
                </p>
                <!-- Enhanced, so that the list stays open and the focus on its switch. -->
                <form method="post" action="?/switch" {@attach enhance(keepFocus)}>
                  <input type="hidden" name="character" value={character.id} />
                  <input type="hidden" name="group" value={id} />
                  <input type="hidden" name="on" value={String(state === 'off')} />
                  <Switch on={state !== 'off'} label={TEXTS.switch(label, character.name)} />
                </form>
              </li>
            {/each}
          </ul>
          <p>
            {TEXTS.whole} {GRANT.again}
          </p>
          {#if character.granted}
            <form method="post" action="?/endGrant">
              <input type="hidden" name="character" value={character.id} />
              <button class="danger">{TEXTS.endAll}<span class="hidden">: {character.name}</span></button>
            </form>
          {/if}
        </details>

        {#if !character.isMain}
          <div class="line">
            <form method="post" action="?/loginRight">
              <input type="hidden" name="character" value={character.id} />
              <input type="hidden" name="allowed" value={String(!character.loginAllowed)} />
              <button class={character.loginAllowed ? 'danger' : undefined}><span class="hidden">{TEXTS.right.whose(character.name)}</span> {character.loginAllowed ? TEXTS.right.take : TEXTS.right.give}</button>
            </form>
            <form method="post" action="?/unlink">
              <input type="hidden" name="character" value={character.id} />
              <button class="danger">{TEXTS.unlink(character.name)}</button>
            </form>
          </div>

          <form method="post" action="?/main">
            <input type="hidden" name="character" value={character.id} />
            <input type="hidden" name="shownMain" value={main?.id ?? ''} />
            <div class="line">
              {#if main}<label><input type="checkbox" name="keepLogin" /> {TEXTS.keep(main.name)}</label>{/if}
              <button aria-describedby={main ? `main-hint-${character.id}` : undefined}><span class="hidden">{TEXTS.makeMain[0](character.name)}</span> {TEXTS.makeMain[1]}</button>
            </div>
            {#if main}
              <p id="main-hint-{character.id}">
                {TEXTS.without(main.name, data.current === main.id)}
              </p>
            {/if}
          </form>
        {/if}
      </section>
    {/each}
  </div>
{/if}

<style>
  .top :global(.fox) {
    width: 56px;
  }

  summary {
    padding: 10px 0;
    cursor: pointer;
  }

  .board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 410px), 1fr));
  }

  .card {
    display: grid;
    gap: 6px;
    align-content: start;
    font-size: 15px;
    line-height: 1.25;
  }

  /* What it is, and what can be done with it at the other end. */
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 2px 10px;
  }

  .line > :is(p, span, label) {
    flex: 1 1 140px;
  }

  .line > h2 + p {
    flex: none;
  }

  .card :is(h2, p) {
    margin: 0;
  }

  .top > #grant {
    margin: 0;
    font-size: 15px;
  }

  .card ul {
    display: grid;
    gap: 6px;
    margin: 0 0 6px;
    padding: 0;
    list-style: none;
  }

  .card button {
    padding: 4px 10px;
  }
</style>

<script module lang="ts">
  import { texts } from '../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Gruppen',
      intro: 'In einer Gruppe teilen deine Corp, deine Allianz oder deine Freunde Doktrinen.',
      how: {
        title: 'So funktionieren Gruppen',
        kinds: {
          corporation: 'Wer laut EVE in der Corp ist, macht von selbst mit. Leitung, Moderatoren und Doktrin-Manager sehen den Namen, FCs auch, welche Fits er fliegen kann. Willst du das nicht, drücke „Verlassen“: Dann liest der Charakter nur mit, und das bleibt so.',
          alliance: 'Wer laut EVE in einer Corp der Allianz ist, liest von selbst mit.',
          friends: 'Hier liest nur, wen der Besitzer einlädt: einzelne Charaktere mit einem Link oder ganze Corps und Allianzen.',
        },
        parts: 'Beim Mitlesen sieht niemand deinen Namen. Wer mitmacht, kann eine Aufgabe bekommen, und FCs sehen, welche Fits er fliegen kann. Das schaltest du in der Gruppe unter „Meine Freigaben“ ab. Von selbst machen nur Charaktere mit, mit denen du dich anmelden kannst. Sind es mehrere, kommen sie nach und nach, damit niemand sieht, dass sie zusammengehören.',
        ban: 'Eine Sperre geht vor. Leitung und Moderatoren sperren einzelne Charaktere. Eine Sperre in der Allianz gilt auch in den Gruppen ihrer Corps.',
      },
      ended: (character: string, room: string, kind: string) => `${character} ist nicht mehr in ${room} (${kind}).`,
      noAccess: 'Der Zugang zu dieser Gruppe ist beendet.',
      understood: 'Verstanden',
      view: 'Ansehen',
      nobody: 'Keiner deiner Charaktere ist dabei.',
      /** After the name of the character, like the two below it and the problems. */
      reads: 'liest mit. Niemand sieht den Namen.', comes: 'liest mit und macht in den nächsten Stunden von selbst mit.', stayOut: 'Nicht mitmachen', wouldLead: 'EVE sagt, dass er hier leitet. Dafür muss er mitmachen.',
      unproven: 'ist dabei, kann aber gerade nichts sehen. Fitsune kann nicht mehr prüfen, ob er dir gehört.',
      unconfirmed: 'ist dabei, kann aber gerade nichts sehen, weil EVE die Corp nicht bestätigt. Versuche es später noch einmal.',
      grantAgain: 'Gib ihn auf der Seite Crew neu frei.',
      hide: 'Nichts mehr zeigen', leave: 'Verlassen',
      withCharacter: (room: string, character: string) => `${room} mit ${character}`,
      noRoom: (characters: string) => `${characters}: Hier gibt es noch keine Gruppe.`,
      youOpen: 'Du kannst sie öffnen und bist dann der Erste darin.',
      corpOpens: 'Der CEO oder ein Direktor kann sie öffnen.',
      allianceOpens: 'Wer die Allianz leitet, kann sie öffnen.',
      open: (character: string) => `Gruppe öffnen mit ${character}`,
      checking: (characters: string, count: number) => `Ob ${characters} ${count > 1 ? 'Direktoren sind' : 'Direktor ist'}, prüft Fitsune noch. Das dauert 1 bis 2 Stunden.`,
      off: {
        before: (characters: string, count: number) => `${count > 1 ? 'Sind' : 'Ist'} ${characters} ${count > 1 ? 'Direktoren' : 'Direktor'}? Das sieht Fitsune erst, wenn du auf der Seite`,
        link: 'Crew',
        after: '„Corporation“ einschaltest.',
      },
      silent: (checked: string, until: string) => `Zuletzt bestätigt: ${checked}. Lesen geht bis ${until}. Mitmachen, Öffnen und Ernennen geht erst wieder, wenn EVE antwortet.`,
      strange: {
        title: 'Einladungen an deine Corp oder Allianz',
        about: 'Jemand hat deine Corp oder Allianz in diese Freundeskreise eingeladen. Das kann jeder Fremde tun. Die Kreise gehören nicht zu deiner Corp oder Allianz.',
        hide: 'Ausblenden', show: 'Wieder anzeigen',
        hidden: (count: number) => (count === 1 ? '1 ausgeblendete Gruppe' : `${count} ausgeblendete Gruppen`),
      },
      without: 'Ohne Gruppe',
      problems: {
        npc: 'ist in einer NPC-Corp. Dort gibt es keine Gruppe.',
        unknown: 'ist bei EVE nicht mehr bekannt.',
        login: 'braucht eine neue Freigabe auf der Seite Crew. Vorher fragt Fitsune EVE nicht nach der Corp.',
        eve: 'wird noch geprüft. Lade die Seite in ein paar Minuten neu, wenn EVE wieder antwortet.',
      },
      create: 'Freundeskreis anlegen',
      about: 'Für Freunde aus verschiedenen Corps. Hinein kommt nur, wen du einlädst.',
      name: 'Name', leadWith: 'Du leitest mit', make: 'Anlegen',
    },
    en: {
      title: 'Groups',
      intro: 'In a group your corp, your alliance or your friends share doctrines.',
      how: {
        title: 'How groups work',
        kinds: {
          corporation: 'Whoever is in the corp according to EVE takes part automatically. The lead, moderators and doctrine managers see the name, and FCs also see which fits it can fly. If you do not want that, press “Leave”: then the character only reads, and it stays that way.',
          alliance: 'Whoever is in a corp of the alliance according to EVE can read at once.',
          friends: 'Only those the owner invites can read here: single characters with a link, or whole corps and alliances.',
        },
        parts: 'While you only read, nobody sees your name. A character that takes part can get a role, and FCs see which fits it can fly. You switch that off in the group under “What I share”. Only characters you can log in with take part automatically. If there are several, they join one by one, so that nobody sees that they belong together.',
        ban: 'A ban comes first. The lead and moderators ban single characters. A ban in the alliance also applies in the groups of its corps.',
      },
      ended: (character, room, kind) => `${character} is no longer in ${room} (${kind}).`,
      noAccess: 'The access to this group has ended.',
      understood: 'Understood',
      view: 'View',
      nobody: 'None of your characters is in it.',
      reads: 'can read. Nobody sees the name.', comes: 'can read, and will take part automatically in the next hours.', stayOut: 'Do not take part', wouldLead: 'EVE says that it leads here. To do so, it has to take part.',
      unproven: 'is in it, but cannot see anything right now. Fitsune can no longer check whether it belongs to you.',
      unconfirmed: 'is in it, but cannot see anything right now because EVE does not confirm the corp. Try again later.',
      grantAgain: 'Give the permission again on the page Crew.',
      hide: 'Show nothing any more', leave: 'Leave',
      withCharacter: (room, character) => `${room} with ${character}`,
      noRoom: (characters) => `${characters}: there is no group here yet.`,
      youOpen: 'You can open it and are then the first one in it.',
      corpOpens: 'The CEO or a director can open it.',
      allianceOpens: 'Whoever leads the alliance can open it.',
      open: (character) => `Open group with ${character}`,
      checking: (characters, count) => `Fitsune is still checking whether ${characters} ${count > 1 ? 'are directors' : 'is a director'}. This takes 1 to 2 hours.`,
      off: {
        before: (characters, count) => `${count > 1 ? 'Are' : 'Is'} ${characters} ${count > 1 ? 'directors' : 'a director'}? Fitsune only sees that once you go to the page`,
        link: 'Crew',
        after: 'and switch on “Corporation”.',
      },
      silent: (checked, until) => `Last confirmed: ${checked}. Reading works until ${until}. Taking part, opening and appointing only work again when EVE answers.`,
      strange: {
        title: 'Invitations to your corp or alliance',
        about: 'Somebody has invited your corp or alliance to these circles of friends. Any stranger can do that. The circles do not belong to your corp or alliance.',
        hide: 'Hide', show: 'Show again',
        hidden: (count) => (count === 1 ? '1 hidden group' : `${count} hidden groups`),
      },
      without: 'Without a group',
      problems: {
        npc: 'is in an NPC corp. There is no group there.',
        unknown: 'is no longer known to EVE.',
        login: 'needs a new permission on the page Crew. Before that, Fitsune does not ask EVE about the corp.',
        eve: 'is still being checked. Reload the page in a few minutes, when EVE answers again.',
      },
      create: 'Create a circle of friends',
      about: 'For friends from different corps. Only those you invite come in.',
      name: 'Name', leadWith: 'You lead with', make: 'Create',
    },
  });
</script>

<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import { page } from '$app/state';
  import { enhance } from '../../lib/forms.ts';
  import { tag } from '../../lib/i18n.ts';
  import { timeText } from '../../lib/clock.svelte.ts';
  import { loadFolded, saveFolded } from '../../lib/ships/folded.ts';
  import Lead, { type LeadChoice } from '../../lib/rooms/Lead.svelte';
  import { KINDS, leaders, MAY, RIGHTS, ROOM_TEXTS, why, type RoomKind } from '../../lib/rooms/texts.ts';

  type Own = {
    id: number; name: string; joined: boolean; comes: boolean; shares: boolean; right: 'read' | 'fc' | 'manager' | 'lead' | null; isModerator: boolean; banned: boolean;
    login: boolean; checked: Date | null; until: Date | null; hint: 'waiting' | 'off' | null;
  };
  type Circle = { invited: string | null; led: boolean; offered: { name: string; mine: boolean } | null };
  type Room = { id: string | null; locked: boolean; kind: RoomKind; name: string; executor: string | null; silent: boolean; characters: Own[]; circle: Circle | null; choice: LeadChoice | null };
  type Other = { id: number; name: string; problem: 'unknown' | 'login' | 'eve' | 'npc' };
  type Strange = { id: string; name: string };
  let { data, form }: {
    data: { rooms: Room[]; strange: Strange[]; hidden: Strange[]; ended: { id: string; character: string; kind: RoomKind; name: string }[]; others: Other[]; own: { id: number; name: string }[] };
    form: { message: string } | null;
  } = $props();

  /** The button may be gone after it: then the message gets the focus, and not the start of the page. */
  let status = $state<HTMLElement>();
  const inPlace: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    await update();
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    else status?.focus();
  };
  /** Folded away once it was read, like a group of a list. Open without scripts, where nothing remembers it. */
  const HOW = 'groups how';
  let howOpen = $state(true);
  $effect.pre(() => {
    howOpen = !loadFolded().includes(HOW);
  });
  function keepHow(open: boolean) {
    if (open === howOpen) return;
    howOpen = open;
    const others = loadFolded().filter((one) => one !== HOW);
    saveFolded(open ? others : [...others, HOW], page.data.login);
  }
  const names = (own: Own[]) => new Intl.ListFormat(tag()).format(own.map(({ name }) => name));
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet mark(id: string, name: string, action: 'hideCircle' | 'showCircle')}
  <form method="post" action="?/{action}" {@attach enhance(inPlace)}>
    <input type="hidden" name="room" value={id} />
    <button class="quiet">{action === 'hideCircle' ? TEXTS.strange.hide : TEXTS.strange.show}<span class="hidden">: {name}</span></button>
  </form>
{/snippet}

<div class="top">
  <h1>{TEXTS.title}</h1>
  <p>{TEXTS.intro}</p>
</div>

<details class="how" open={howOpen} ontoggle={(event) => keepHow(event.currentTarget.open)}>
  <summary>{TEXTS.how.title}</summary>
  <dl>
    {#each ['corporation', 'alliance', 'friends'] as const as kind (kind)}<div><dt>{KINDS[kind]}</dt><dd>{TEXTS.how.kinds[kind]}</dd></div>{/each}
  </dl>
  <p>{TEXTS.how.parts}</p>
  <dl>
    {#each ['fc', 'manager', 'moderator', 'lead'] as const as right (right)}<div><dt>{RIGHTS[right]}</dt><dd>{MAY[right]}</dd></div>{/each}
  </dl>
  <p>{TEXTS.how.ban}</p>
</details>
{#if data.rooms.some(({ id, characters }) => id && characters.some(({ joined, right }) => !joined && right))}<p>{ROOM_TEXTS.seen}</p>{/if}

<p role="status" tabindex="-1" bind:this={status}>{form?.message ?? ''}</p>

{#each data.ended as { id, character, name, kind } (id)}
  <form method="post" action="?/dismissEnded" class="ended" {@attach enhance(inPlace)}>
    <input type="hidden" name="ended" value={id} />
    <p><strong>{TEXTS.ended(character, name, KINDS[kind])}</strong> {TEXTS.noAccess}</p>
    <button>{TEXTS.understood}<span class="hidden">: {name}, {character}</span></button>
  </form>
{/each}

{#if data.rooms.length > 0 || data.others.length > 0}
  <div class="board">
    {#each data.rooms as { id, locked, kind, name, executor, silent, characters, circle, choice }, index (id ?? `${kind} ${name}`)}
      {const readable = $derived(characters.filter(({ right }) => right !== null))}
      {const leading = $derived(characters.filter(({ right }) => right === 'lead'))}
      {const waiting = $derived(characters.filter(({ hint }) => hint === 'waiting'))}
      {const off = $derived(characters.filter(({ hint }) => hint === 'off'))}
      <section class="card" aria-labelledby="room-{index}">
        <div class="line">
          <h2 id="room-{index}">{name} <span class="kind">{KINDS[kind]}</span></h2>
          {#if id && readable.length > 0}<a class="open" href="/gruppen/{id}">{TEXTS.view}<span class="hidden">: {name}, {KINDS[kind]}</span></a>{/if}
        </div>

        {#if locked}
          {#each characters as { id, name } (id)}<p>{ROOM_TEXTS.banned(name)}</p>{/each}
        {:else if id}
          {#if characters.length === 0}<p>{TEXTS.nobody}</p>{/if}
          <ul>
            {#each characters as one (one.id)}
              {#if one.banned}
                <li><p>{ROOM_TEXTS.banned(one.name)}</p></li>
              {:else}
              <li class="line">
                <p>
                  <strong>{one.name}</strong>
                  {#if !one.joined}
                    {one.comes ? TEXTS.comes : TEXTS.reads}{#if one.right === 'lead'}{' '}{TEXTS.wouldLead}{/if}
                  {:else if one.right}
                    <span class="right">{RIGHTS[one.right]}</span> ({why(kind, one.right)}). {MAY[one.right]}
                    {#if one.isModerator && one.right !== 'lead'}<span class="right">{RIGHTS.moderator}</span> ({why(kind, 'moderator')}). {MAY.moderator}{/if}
                  {:else if one.login}
                    {TEXTS.unproven} <a href="/crew">{TEXTS.grantAgain}</a>
                  {:else}
                    {TEXTS.unconfirmed}
                  {/if}
                </p>
                {#if one.shares}
                  <form method="post" action="?/hide" {@attach enhance(inPlace)}>
                    <input type="hidden" name="room" value={id} />
                    <input type="hidden" name="character" value={one.id} />
                    <button class="quiet">{TEXTS.hide}<span class="hidden">: {name}, {one.name}</span></button>
                  </form>
                {/if}
                {#if one.comes}
                  <form method="post" action="?/leave" {@attach enhance(inPlace)}>
                    <input type="hidden" name="room" value={id} />
                    <input type="hidden" name="character" value={one.id} />
                    <input type="hidden" name="comes" value="true" />
                    <button class="quiet">{TEXTS.stayOut}<span class="hidden">: {TEXTS.withCharacter(name, one.name)}</span></button>
                  </form>
                {/if}
                <form method="post" action={one.joined ? '?/leave' : '?/join'} {@attach enhance(inPlace)}>
                  <input type="hidden" name="room" value={id} />
                  <input type="hidden" name="character" value={one.id} />
                  {#if one.joined}
                    <button class="danger">{TEXTS.leave}<span class="hidden">: {TEXTS.withCharacter(name, one.name)}</span></button>
                  {:else}
                    <button class={one.right === 'lead' ? '' : 'quiet'}>{one.right === 'lead' ? ROOM_TEXTS.takeLead : ROOM_TEXTS.takePart}<span class="hidden">: {TEXTS.withCharacter(name, one.name)}</span></button>
                  {/if}
                </form>
              </li>
              {/if}
            {/each}
          </ul>
        {:else}
          <p>{TEXTS.noRoom(names(characters))} {leading.length > 0 ? TEXTS.youOpen : kind === 'corporation' ? TEXTS.corpOpens : TEXTS.allianceOpens}</p>
          {#each leading as one (one.id)}
            <form method="post" action="?/open" {@attach enhance(inPlace)}>
              <input type="hidden" name="kind" value={kind} />
              <input type="hidden" name="character" value={one.id} />
              <button>{TEXTS.open(one.name)}<span class="hidden">: {name}</span></button>
            </form>
          {/each}
          {#if leading.length > 0}<p>{ROOM_TEXTS.operator}</p>{/if}
        {/if}

        {#if circle?.offered?.mine}
          <form method="post" action="/gruppen/{id}?/answer" class="offer">
            <p><strong>{ROOM_TEXTS.offer.strong}</strong> {ROOM_TEXTS.offer.rest(circle.offered.name)}</p>
            <button name="accept" value="yes">{ROOM_TEXTS.offer.accept}<span class="hidden">: {name}</span></button>
            <button name="accept" value="no" class="danger">{ROOM_TEXTS.offer.decline}<span class="hidden">: {name}</span></button>
          </form>
        {/if}
        <p>{leaders(kind, executor, circle?.led)}</p>
        {#if id && circle?.invited}{@render mark(id, name, 'hideCircle')}{/if}
        {#if id && choice}<Lead {id} {name} {choice} />{/if}
        {#if waiting.length > 0}
          <p>{TEXTS.checking(names(waiting), waiting.length)}</p>
        {/if}
        {#if off.length > 0}
          <p>
            {TEXTS.off.before(names(off), off.length)}
            <a href="/crew">{TEXTS.off.link}</a> {TEXTS.off.after}
          </p>
        {/if}
        {#if silent && readable.length > 0}
          <p>
            <strong>{ROOM_TEXTS.notAnswering}</strong> {TEXTS.silent(timeText(readable[0]!.checked!), timeText(readable[0]!.until!))}
          </p>
        {/if}
      </section>
    {/each}

    {#if data.strange.length > 0 || data.hidden.length > 0}
      <section class="card" aria-labelledby="strange">
        <h2 id="strange">{TEXTS.strange.title}</h2>
        {#if data.strange.length > 0}
          <p>{TEXTS.strange.about}</p>
          <ul>
            {#each data.strange as { id, name } (id)}
              <li class="line">
                <p><strong>{name}</strong></p>
                <a class="open" href="/gruppen/{id}">{TEXTS.view}<span class="hidden">: {name}, {KINDS.friends}</span></a>
                {@render mark(id, name, 'hideCircle')}
              </li>
            {/each}
          </ul>
        {/if}
        {#if data.hidden.length > 0}
          <details>
            <summary>{TEXTS.strange.hidden(data.hidden.length)}</summary>
            <ul>
              {#each data.hidden as { id, name } (id)}
                <li class="line"><p><strong>{name}</strong></p>{@render mark(id, name, 'showCircle')}</li>
              {/each}
            </ul>
          </details>
        {/if}
      </section>
    {/if}

    {#if data.others.length > 0}
      <section class="card" aria-labelledby="none">
        <h2 id="none">{TEXTS.without}</h2>
        <ul>
          {#each data.others as { id, name, problem } (id)}
            <li><p><strong>{name}</strong> {TEXTS.problems[problem]}</p></li>
          {/each}
        </ul>
      </section>
    {/if}

    <section class="card" aria-labelledby="new">
      <h2 id="new">{TEXTS.create}</h2>
      <p>{TEXTS.about}</p>
      <form method="post" action="?/create" class="create" {@attach enhance(inPlace)}>
        <label>{TEXTS.name} <input name="name" required maxlength="100" autocomplete="off" /></label>
        <label>{TEXTS.leadWith}
          <select name="character">{#each data.own as { id, name } (id)}<option value={id}>{name}</option>{/each}</select>
        </label>
        <button>{TEXTS.make}</button>
      </form>
      <p>{ROOM_TEXTS.operator}</p>
    </section>
  </div>
{/if}

<style>
  .top > p {
    flex: 1 1 320px;
    font-size: 15px;
  }

  .how {
    margin-bottom: 8px;
    padding: 0 12px;
    font-size: 15px;
    line-height: 1.3;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .how[open] {
    padding-bottom: 8px;
  }

  summary {
    display: list-item;
    min-height: 44px;
    padding: 10px 0;
    font-weight: 600;
    cursor: pointer;
  }

  .how p {
    margin: 0 0 8px;
  }

  .how dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
    gap: 6px 20px;
    margin: 0 0 8px;
  }

  .how dt {
    font-weight: 600;
  }

  .how dd {
    margin: 0;
  }

  [role='status']:empty {
    margin: 0;
  }

  .ended {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
    margin-bottom: 8px;
    padding: 6px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  .ended p {
    margin: 0;
  }

  .board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 430px), 1fr));
  }

  .card {
    display: grid;
    gap: 6px;
    align-content: start;
    font-size: 15px;
    line-height: 1.3;
  }

  .card :is(h2, p) {
    margin: 0;
  }

  .card ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .kind {
    font-size: 15px;
    font-weight: 400;
  }

  .right {
    padding: 1px 7px;
    font-weight: 600;
    color: var(--cream);
    background: var(--wall);
    border-radius: calc(6px * var(--round));
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 2px 10px;
  }

  .line > p {
    flex: 1 1 160px;
  }

  .offer,
  .create {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 10px;
  }

  .offer > p {
    flex: 1 1 100%;
  }

  .create label {
    flex: 1 1 150px;
  }

  .create :is(input, select) {
    display: block;
    width: 100%;
  }

  .open {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 4px 12px;
    font-weight: 600;
    text-decoration: none;
    border: 2px solid;
    border-radius: calc(8px * var(--round));
  }

  .open:hover {
    text-decoration: underline;
  }

  .card button {
    padding: 4px 10px;
  }

  .card .quiet {
    color: inherit;
    background: none;
    border-color: currentcolor;
  }

  .quiet:hover {
    text-decoration: underline;
  }
</style>

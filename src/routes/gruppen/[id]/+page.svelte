<script module lang="ts">
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      /** Before the page knows which one. */
      title: 'Gruppe',
      draft: 'Entwurf',
      version: (version: number, at: string) => `Version ${version} vom ${at}`,
      newDraft: ', mit neuem Entwurf',
      allGroups: 'Alle Gruppen', back: 'Zurück zur Gruppe',
      shares: (on: number) => `Meine Freigaben (${on === 0 ? 'aus' : `${on} an`})`,
      may: 'Was du hier darfst', onlyReading: 'liest nur mit',
      banned: (count: number) => `${count} gesperrt`, last: (at: string) => `zuletzt ${at}`, stillOpen: (count: number) => `${count} offen`,
      unproven: { strong: 'Mitglieder und Protokoll fehlen gerade.', rest: 'Fitsune konnte bei EVE noch nicht prüfen, ob du hier noch leitest. Lade die Seite gleich noch einmal.' },
      silent: (checked: string, until: string) => `Zuletzt bestätigt: ${checked}. Lesen geht bis ${until}. Ernennen geht erst wieder, wenn EVE antwortet.`,
      doctrines: 'Doktrinen',
      none: 'Noch gibt es hier keine, die du sehen kannst.',
      archive: (count: number) => `Archiv (${count})`,
      deleted: (count: number) => `Gelöscht (${count})`,
      restorable: (days: number) => `Du kannst sie ${days} Tage lang zurückholen.`,
      deletedAt: (at: string) => `gelöscht ${at}`,
      restore: 'Zurückholen', newDoctrine: 'Neue Doktrin', name: 'Name', create: 'Anlegen',
      invite: 'Einladen',
      validity: 'Ein Link gilt einmal und 7 Tage. Wer ihn hat, kann mitmachen.',
      newLink: (until: string) => `Neuer Link, gilt bis ${until}`,
      makeLink: 'Link erstellen',
      open: (count: number) => `Offene Einladungen (${count})`,
      openSince: (made: string, until: string) => `Offen seit ${made}, bis ${until}`,
      withdraw: 'Zurücknehmen',
      invitation: (place: number, made: string) => `Einladung ${place} von ${made}`,
      members: (count: number) => `Mitglieder (${count})`,
      without: (count: number) => `${count === 1 ? 'Dazu macht 1 Charakter mit, mit dem' : `Dazu machen ${count} Charaktere mit, mit denen`} sich niemand anmelden kann. Sperren geht trotzdem, mit dem Namen unter „Sperren“.`,
      endAll: (name: string) => `Alle Ernennungen von ${name} beenden`,
      /** `left`: not in the lead any more. */
      appointedBy: (name: string, left: boolean) => `ernannt von ${name}${left ? ', nicht mehr in der Leitung' : ''}`,
      roles: { fc: 'FC', manager: 'Manager', moderator: 'Moderator' },
      appoint: { fc: 'FC ernennen', manager: 'Manager ernennen', moderator: 'Moderator ernennen' },
      dismiss: { fc: 'FC abberufen', manager: 'Manager abberufen', moderator: 'Moderator abberufen' }, ban: 'Sperren',
      staysOut: 'Wen du sperrst, der bleibt draußen, bis die Sperre aufgehoben wird.',
      reading: 'Du liest hier mit. Niemand sieht deinen Namen.',
      strange: 'Jemand hat deine Corp oder Allianz in diesen Freundeskreis eingeladen. Das kann jeder Fremde tun. Der Kreis gehört nicht zu deiner Corp oder Allianz.',
      onlyReads: 'liest nur mit.',
      wouldLead: 'EVE sagt, dass er hier leitet. Dafür muss er mitmachen.',
      bans: (count: number) => `Sperren (${count})`,
      /** Says who can be banned, and what a ban does not do. */
      banRules: {
        all: 'Eine Sperre gilt für genau einen Charakter. Andere Charaktere desselben Spielers sperrst du einzeln.',
        corporation: 'Sie gilt nur in dieser Gruppe.', alliance: 'Sie gilt auch in den Gruppen aller Corps dieser Allianz.',
        friends: 'Du kannst auch ganze Corps und Allianzen sperren.',
        lead: 'Wer später leitet, kommt trotz Sperre herein, solange er leitet.',
      },
      guests: (count: number) => `Ganze Corps und Allianzen (${count})`,
      guestRules: 'Ihre Charaktere lesen hier von selbst mit und können mitmachen. Endet die Einladung, sind sie wieder draußen. Wer über einen Link kam, bleibt.',
      manage: 'Kreis verwalten', rename: 'Umbenennen', save: 'Speichern',
      otherLead: 'Mit einem anderen Charakter leiten', otherLeadEnds: 'Offene Einladungen und Angebote enden damit.',
      handOver: 'Leitung übergeben',
      offeredTo: { before: 'Angeboten an', after: '. Bis dort jemand annimmt, leitest du.' },
      offerBack: 'Angebot zurücknehmen', to: 'An', offer: 'Anbieten',
      afterOffer: 'Nach der Annahme gehört der Kreis nicht mehr dir. Du bleibst Mitglied.',
      alone: 'Außer dir ist noch niemand dabei.',
      delete: 'Löschen',
      deletes: 'Das löscht den Kreis mit allem darin für alle Mitglieder. Es lässt sich nicht rückgängig machen.',
      deleteForGood: 'Kreis endgültig löschen',
      log: 'Protokoll', entries: 'Einträge', acts: 'Rechte und Doktrinen', bansLog: 'Sperren und Einladungen', moves: 'Kommen und Gehen', nothing: 'Noch nichts.',
      logKept: 'Niemand kann Einträge ändern oder löschen. Sie verschwinden nach 12 Monaten, und der Name eines Charakters meist schon, sobald er nicht mehr in Fitsune ist. Bei Sperren und Einladungen bleibt der Name so lange wie der Eintrag, auch nach dem Aufheben und nachdem das Konto gelöscht ist.',
      logMore: 'Hier stehen nur die letzten 200 je Liste.',
    },
    en: {
      title: 'Group',
      draft: 'Draft',
      version: (version, at) => `Version ${version} from ${at}`,
      newDraft: ', with a new draft',
      allGroups: 'All groups', back: 'Back to the group',
      shares: (on) => `What I share (${on === 0 ? 'off' : `${on} on`})`,
      may: 'What you may do here', onlyReading: 'only reads',
      banned: (count) => `${count} banned`, last: (at) => `last ${at}`, stillOpen: (count) => `${count} open`,
      unproven: { strong: 'Members and log are missing right now.', rest: 'Fitsune could not check with EVE yet whether you still lead here. Reload the page in a moment.' },
      silent: (checked, until) => `Last confirmed: ${checked}. Reading works until ${until}. Appointing only works again when EVE answers.`,
      doctrines: 'Doctrines',
      none: 'There are none here yet that you can see.',
      archive: (count) => `Archive (${count})`,
      deleted: (count) => `Deleted (${count})`,
      restorable: (days) => `You can restore them for ${days} days.`,
      deletedAt: (at) => `deleted ${at}`,
      restore: 'Restore', newDoctrine: 'New doctrine', name: 'Name', create: 'Create',
      invite: 'Invite',
      validity: 'A link is valid once and for 7 days. Whoever has it can take part.',
      newLink: (until) => `New link, valid until ${until}`,
      makeLink: 'Create link',
      open: (count) => `Open invitations (${count})`,
      openSince: (made, until) => `Open since ${made}, until ${until}`,
      withdraw: 'Withdraw',
      invitation: (place, made) => `invitation ${place} from ${made}`,
      members: (count) => `Members (${count})`,
      without: (count) => `${count === 1 ? '1 more character takes part that' : `${count} more characters take part that`} nobody can log in with. Banning still works, by name under “Bans”.`,
      endAll: (name) => `End all appointments by ${name}`,
      appointedBy: (name, left) => `appointed by ${name}${left ? ', no longer in the lead' : ''}`,
      roles: { fc: 'FC', manager: 'Manager', moderator: 'Moderator' },
      appoint: { fc: 'Appoint FC', manager: 'Appoint manager', moderator: 'Appoint moderator' },
      dismiss: { fc: 'Dismiss FC', manager: 'Dismiss manager', moderator: 'Dismiss moderator' }, ban: 'Ban',
      staysOut: 'Whoever you ban stays out until the ban is lifted.',
      reading: 'You can read here. Nobody sees your name.',
      strange: 'Somebody has invited your corp or alliance to this circle of friends. Any stranger can do that. The circle does not belong to your corp or alliance.',
      onlyReads: 'only reads.',
      wouldLead: 'EVE says that it leads here. To do so, it has to take part.',
      bans: (count) => `Bans (${count})`,
      banRules: {
        all: 'A ban applies to exactly one character. You ban other characters of the same player one by one.',
        corporation: 'It only applies in this group.', alliance: 'It also applies in the groups of all corps of this alliance.',
        friends: 'You can also ban whole corps and alliances.',
        lead: 'Somebody who leads later comes in despite a ban, as long as they lead.',
      },
      guests: (count) => `Whole corps and alliances (${count})`,
      guestRules: 'Their characters can read here at once and can take part. When the invitation ends, they are out again. Whoever came by a link stays.',
      manage: 'Manage circle', rename: 'Rename', save: 'Save',
      otherLead: 'Lead with another character', otherLeadEnds: 'This ends open invitations and offers.',
      handOver: 'Hand over the lead',
      offeredTo: { before: 'Offered to', after: '. Until somebody accepts there, you lead.' },
      offerBack: 'Withdraw offer', to: 'To', offer: 'Offer',
      afterOffer: 'Once it is accepted, the circle no longer belongs to you. You stay a member.',
      alone: 'Nobody but you is in it yet.',
      delete: 'Delete',
      deletes: 'This deletes the circle with everything in it for all members. It cannot be undone.',
      deleteForGood: 'Delete circle for good',
      log: 'Log', entries: 'Entries', acts: 'Rights and doctrines', bansLog: 'Bans and invitations', moves: 'Joining and leaving', nothing: 'Nothing yet.',
      logKept: 'Nobody can change or delete entries. They disappear after 12 months. The name of a character usually disappears earlier, as soon as that character is no longer in Fitsune. In entries about bans and invitations the name stays as long as the entry, also after the end of the ban or invitation and after the account is deleted.',
      logMore: 'Only the last 200 of each list are shown here.',
    },
  });
</script>

<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import type { SubmitFunction } from '$app/forms';
  import { page } from '$app/state';
  import { enhance } from '../../../lib/forms.ts';
  import { loadFolded, saveFolded } from '../../../lib/ships/folded.ts';
  import ShipImage from '../../../lib/art/ShipImage.svelte';
  import CopyLink from '../../../lib/CopyLink.svelte';
  import { RESTORE_DAYS, VISIBLE } from '../../../lib/doctrine/types.ts';
  import { timeText } from '../../../lib/clock.svelte.ts';
  import Shares from '../../../lib/rooms/Shares.svelte';
  import Named from '../../../lib/rooms/Named.svelte';
  import RoleTips from '../../../lib/rooms/RoleTips.svelte';
  import Lead, { type LeadChoice } from '../../../lib/rooms/Lead.svelte';
  import { KINDS, leaders, MAY, RIGHTS, ROOM_TEXTS, TIPS, why, type Role, type RoomKind } from '../../../lib/rooms/texts.ts';

  type Member = {
    id: number; name: string; isLead: boolean; isModerator: boolean;
    appointments: { role: Role; by: { id: number; name: string } | null; byLeft: boolean }[];
  };
  type Act = { at: Date; text: string };
  /** By day only. */
  type Move = { at: string; text: string };
  type Room = {
    id: string; kind: RoomKind; name: string; executor: string | null; silent: { checked: Date; until: Date } | null; unproven: boolean;
    /** Is proven to lead. */
    leads: boolean;
    characters: { id: number; name: string; right: 'read' | 'fc' | 'manager' | 'lead'; joined: boolean; offered: boolean; isModerator: boolean }[];
  };
  type Doctrine = {
    id: string; name: string; visibility: 'all' | 'fcs'; archived: boolean; version: number | null; publishedAt: Date | null; hasDraft: boolean; deletedAt: Date | null;
    ships: { typeId: number; name: string; count: number }[];
  };
  type Rows = ComponentProps<typeof Named>['rows'];
  type Circle = {
    own: boolean; led: boolean; offered: { id: number; name: string; mine: boolean } | null; choice: LeadChoice | null;
    /** Null: only who leads sees them. */
    invitations: { id: string; made: Date; until: Date }[] | null;
    guests: Rows | null;
    local: boolean;
  };
  let { data, form }: {
    data: { room: Room | null; circle: Circle | null; doctrines: Doctrine[]; members: Member[] | null; without: number; bans: Rows | null; log: { more: boolean; acts: Act[]; bans: Act[]; moves: Move[] } | null; shares: ComponentProps<typeof Shares>['shares']; sharing: boolean };
    form: { message: string; link?: string; until?: Date; found?: NonNullable<ComponentProps<typeof Named>['form']>['found']; /** Whose message it is, else that of the page. */ what?: 'ban' | 'guest' } | null;
  } = $props();

  const inPlace: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    // Emptied at once, a form would send something else with the second click, before the page has its new data.
    await update({ reset: false });
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
  };

  /** Each card above the doctrines is folded until somebody opens it, and then stays as it was left, like a group of a list. */
  const opened = (card: string) => `group ${card} open`;
  let stored = $state<string[]>([]);
  $effect.pre(() => {
    stored = loadFolded();
  });
  const touched = $state<Record<string, boolean>>({});
  function keep(card: string, open: boolean, was: boolean) {
    if (open === was) return;
    touched[card] = open;
    const others = loadFolded().filter((one) => one !== opened(card));
    saveFolded(open ? [...others, opened(card)] : others, page.data.login);
  }
  /** Who the circle can be handed over to: not the own characters, for those there is a choice of their own. */
  const heirs = $derived((data.members ?? []).filter(({ id }) => !data.room?.characters.some((own) => own.id === id)));
  const doctrines = $derived({
    open: data.doctrines.filter(({ archived, deletedAt }) => !archived && !deletedAt),
    archived: data.doctrines.filter(({ archived, deletedAt }) => archived && !deletedAt),
    deleted: data.doctrines.filter(({ deletedAt }) => deletedAt),
  });
  const writes = $derived(data.room?.characters.some(({ right }) => right !== 'read'));
  const joined = $derived((data.room?.characters ?? []).filter((one) => one.joined));
  const highest = $derived((['lead', 'manager', 'fc', 'read'] as const).find((right) => joined.some((one) => one.right === right)));
  /** Something in the first card waits for the player. */
  const asks = $derived(!!data.room && (joined.length === 0 || !!data.room.silent || data.room.unproven || data.room.characters.some(({ offered }) => offered) || !!data.circle?.offered?.mine || (!!data.circle?.choice && !data.circle.led)));
  const shared = $derived(data.shares.reduce((sum, { fly, ready }) => sum + Number(fly) + Number(ready), 0));
  /** Whose appointments may be ended all at once: those who do not lead any more. */
  const givers = $derived([
    ...new Map((data.members ?? []).flatMap(({ appointments }) => appointments.filter(({ byLeft }) => byLeft).map(({ by }) => [by?.id ?? '', by?.name ?? ROOM_TEXTS.gone] as const))),
  ]);
</script>

<svelte:head>
  <title>{data.room?.name ?? TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet cards(list: Doctrine[])}
  <ul class="doctrines">
    {#each list as { id, name, visibility, version, publishedAt, hasDraft, ships } (id)}
      <li>
        <a href="/doktrin/{id}">{name}</a>
        <span>{version === null ? TEXTS.draft : TEXTS.version(version, timeText(publishedAt!))}{visibility === 'fcs' ? `, ${VISIBLE.fcs}` : ''}{hasDraft && version !== null ? TEXTS.newDraft : ''}</span>
        {#if ships.length > 0}
          <ul class="ships">
            {#each ships as { typeId, name, count } (typeId)}<li>{count}× <div><ShipImage {typeId} {name} size={128} /></div></li>{/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<!-- `asks`: open although nobody has opened it. `beside`: the line that is left when it is folded. -->
{#snippet window(card: string, title: string, beside: string, asks: boolean, content: Snippet)}
  {const open = $derived(touched[card] ?? (asks || stored.includes(opened(card))))}
  <section class="card" aria-label={title}>
    <details class={['window', card]} {open} ontoggle={(event) => keep(card, event.currentTarget.open, open)}>
      <summary><h2>{title}</h2>{#if beside}<span>{beside}</span>{/if}</summary>
      <!-- With a keyboard only what has the focus scrolls. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="in" tabindex="0" role={card === 'log' ? 'region' : 'group'} aria-label={card === 'log' ? TEXTS.entries : title}>{@render content()}</div>
    </details>
  </section>
{/snippet}

<div class="top">
  <h1>{data.room?.name ?? TEXTS.title}</h1>
  {#if data.room}<p>{KINDS[data.room.kind]}</p>{/if}
  <p class="links">
    <a href="/gruppen">{TEXTS.allGroups}</a>
    {#if data.room}
      {#if data.sharing}<a href="/gruppen/{data.room.id}">{TEXTS.back}</a>{:else if joined.length > 0}<a href="/gruppen/{data.room.id}?freigaben">{TEXTS.shares(shared)}</a>{/if}
    {/if}
  </p>
</div>

<p role="status">{(form?.what === 'ban' && data.bans) || (form?.what === 'guest' && data.circle?.guests) ? '' : form?.message ?? ''}</p>

{#if data.room && data.sharing}
  <Shares shares={data.shares} {inPlace} />
{:else if data.room}
  {const { id, kind, executor, silent, unproven, characters, leads, name: called } = $derived(data.room)}
  {const circle = $derived(data.circle)}
  <div class="board">
    <div class="side">
      {@render window('own', TEXTS.may, highest ? RIGHTS[highest] : TEXTS.onlyReading, asks, own)}
      {#snippet own()}
        {#if joined.length === 0}<p><strong>{TEXTS.reading}</strong></p>{#if kind === 'friends'}<p>{TEXTS.strange}</p>{/if}{/if}
        <ul>
          {#each characters as { id, name, right, joined, offered, isModerator } (id)}
            {#if joined}
              <li>
                <p>
                  <strong>{name}</strong> <span class="right">{RIGHTS[right]}</span> ({why(kind, right)}). {MAY[right]}
                  {#if isModerator && right !== 'lead'}<span class="right">{RIGHTS.moderator}</span> ({why(kind, 'moderator')}). {MAY.moderator}{/if}
                </p>
              </li>
            {:else}
              <li class="line">
                <p><strong>{name}</strong> {TEXTS.onlyReads}{#if offered}{' '}{TEXTS.wouldLead}{/if}</p>
                <form method="post" action="?/join" {@attach enhance(inPlace)}>
                  <input type="hidden" name="character" value={id} />
                  <button class={offered ? '' : 'quiet'}>{offered ? ROOM_TEXTS.takeLead : ROOM_TEXTS.takePart}<span class="hidden">: {name}</span></button>
                </form>
              </li>
            {/if}
          {/each}
        </ul>
        {#if joined.length < characters.length}<p>{ROOM_TEXTS.seen}</p>{/if}
        {#if circle?.offered?.mine}
          <form method="post" action="?/answer" {@attach enhance(inPlace)}>
            <p><strong>{ROOM_TEXTS.offer.strong}</strong> {ROOM_TEXTS.offer.rest(circle.offered.name)}</p>
            <button name="accept" value="yes">{ROOM_TEXTS.offer.accept}</button>
            <button name="accept" value="no" class="danger">{ROOM_TEXTS.offer.decline}</button>
          </form>
        {/if}
        {#if !circle?.invitations}<p>{leaders(kind, executor, circle?.led)}</p>{/if}
        {#if circle?.choice && !circle.led}<Lead {id} name={called} choice={circle.choice} />{/if}
        {#if unproven}
          <p>
            <strong>{TEXTS.unproven.strong}</strong> {TEXTS.unproven.rest}
          </p>
        {/if}
        {#if silent}
          <p>
            <strong>{ROOM_TEXTS.notAnswering}</strong> {TEXTS.silent(timeText(silent.checked), timeText(silent.until))}
          </p>
        {/if}
      {/snippet}

      {#if circle?.invitations}
        {const invitations = $derived(circle.invitations)}
        <!-- A new circle has nobody else yet. -->
        {@render window('invite', TEXTS.invite, TEXTS.stillOpen(invitations.length), !!form?.link || data.members?.length === 1, invite)}
        {#snippet invite()}
          <p>{TEXTS.validity}</p>
          {#if form?.link}
            {#key form.link}<CopyLink link={form.link} label={TEXTS.newLink(timeText(form.until!))} />{/key}
          {/if}
          {#if circle.local}<p>{ROOM_TEXTS.onlyHere}</p>{/if}
          <form method="post" action="?/invite" {@attach enhance(inPlace)}><button>{TEXTS.makeLink}</button></form>
          {#if invitations.length > 0}
            <details>
              <summary>{TEXTS.open(invitations.length)}</summary>
              <ul class="open">
                {#each circle.invitations as { id, made, until }, index (id)}
                  <li class="line">
                    <p>{TEXTS.openSince(timeText(made), timeText(until))}</p>
                    <form method="post" action="?/withdraw" {@attach enhance(inPlace)}>
                      <input type="hidden" name="invitation" value={id} />
                      <button class="danger">{TEXTS.withdraw}<span class="hidden">: {TEXTS.invitation(index + 1, timeText(made))}</span></button>
                    </form>
                  </li>
                {/each}
              </ul>
            </details>
          {/if}
        {/snippet}
      {/if}
    </div>

    {#if data.members}
      <div class="side">
        {const all = $derived(data.members)}
        {@render window('members', TEXTS.members(all.length), data.bans ? TEXTS.banned(data.bans.length) : '', givers.length > 0 || form?.what === 'ban', members)}
        {#snippet members()}
          <p>{TEXTS.staysOut}</p>
          {#each givers as [id, name] (id)}
            <form method="post" action="?/dismissAllBy" {@attach enhance(inPlace)}>
              <input type="hidden" name="by" value={id} />
              <button class="danger">{TEXTS.endAll(name)}</button>
            </form>
          {/each}
          <RoleTips><ul>
            {#each all as { id, name, isLead, isModerator, appointments } (id)}
              <li class="line">
                <strong>{name}</strong>
                <div class="roles">
                  {#if isLead}<span class="right" data-role="lead">{RIGHTS.lead}</span>{/if}
                  {#if isModerator && appointments.length === 0}<span class="right" data-role="moderator">{RIGHTS.moderator}</span>{/if}
                  {#each ['fc', 'manager', 'moderator'] as const as role (role)}
                    {const has = $derived(appointments.find((one) => one.role === role))}
                    {const by = $derived(has && TEXTS.appointedBy(has.by?.name ?? ROOM_TEXTS.gone, has.byLeft && has.by !== null))}
                    {#if leads && (has || !isLead)}
                      <form method="post" action={has ? '?/dismiss' : '?/appoint'} {@attach enhance(inPlace)}>
                        <input type="hidden" name="character" value={id} />
                        <input type="hidden" name="role" value={role} />
                        <button class={has ? 'has' : 'quiet'} data-role={role} data-by={by} aria-describedby="role-{id}-{role}" aria-label="{has ? TEXTS.dismiss[role] : TEXTS.appoint[role]}: {name}">{has ? '✓ ' : ''}{TEXTS.roles[role]}</button>
                        <span hidden id="role-{id}-{role}">{TIPS[role]} {by}</span>
                      </form>
                    {:else if has}
                      <span class="right" data-role={role} data-by={by}>{TEXTS.roles[role]}</span>
                    {/if}
                  {/each}
                  {#if !isLead && (leads || !isModerator)}
                    <form method="post" action="?/ban" {@attach enhance(inPlace)}>
                      <input type="hidden" name="character" value={id} />
                      <button class="danger">{TEXTS.ban}<span class="hidden">: {name}</span></button>
                    </form>
                  {/if}
                </div>
              </li>
            {/each}
          </ul></RoleTips>
          {#if data.without > 0}<p>{TEXTS.without(data.without)}</p>{/if}
          {#if data.bans}
            <details open={form?.what === 'ban'}>
              <summary>{TEXTS.bans(data.bans.length)}</summary>
              <p>{TEXTS.staysOut} {TEXTS.banRules.all} {#if kind !== 'friends' || leads}{TEXTS.banRules[kind]}{' '}{/if}{TEXTS.banRules.lead}</p>
              <Named what="ban" rows={data.bans} form={form?.what === 'ban' ? form : null} {inPlace} />
            </details>
          {/if}
        {/snippet}
        {#if circle?.guests}
          {const rows = $derived(circle.guests)}
          {@render window('guests', TEXTS.guests(rows.length), '', form?.what === 'guest', guests)}
          {#snippet guests()}
            <p>{TEXTS.guestRules}</p>
            <Named what="guest" {rows} form={form?.what === 'guest' ? form : null} {inPlace} />
          {/snippet}
        {/if}
      </div>
    {/if}

    {#if data.log}
      {const entries = $derived(data.log)}
      <div class="side">
        {#if circle?.invitations}
          {@render window('manage', TEXTS.manage, '', circle.offered !== null, manage)}
          {#snippet manage()}
            <details>
              <summary>{TEXTS.rename}</summary>
              <form method="post" action="?/rename" class="fields" {@attach enhance(inPlace)}>
                <label>{TEXTS.name} <input name="name" required maxlength="100" autocomplete="off" value={called} /></label>
                <button>{TEXTS.save}</button>
              </form>
            </details>
            {#if circle.choice && circle.choice.characters.length > 0}
              <details>
                <summary>{TEXTS.otherLead}</summary>
                <Lead {id} name={called} choice={circle.choice} />
                <p>{TEXTS.otherLeadEnds}</p>
              </details>
            {/if}
            <details open={circle.offered !== null}>
              <summary>{TEXTS.handOver}</summary>
              {#if circle.offered}
                <form method="post" action="?/offer" class="fields" {@attach enhance(inPlace)}>
                  <p>{TEXTS.offeredTo.before} <strong>{circle.offered.name}</strong>{TEXTS.offeredTo.after}</p>
                  <input type="hidden" name="character" value="" />
                  <button class="danger">{TEXTS.offerBack}</button>
                </form>
              {:else if heirs.length > 0}
                <form method="post" action="?/offer" class="fields" {@attach enhance(inPlace)}>
                  <label>{TEXTS.to} <select name="character">{#each heirs as { id, name } (id)}<option value={id}>{name}</option>{/each}</select></label>
                  <button>{TEXTS.offer}</button>
                </form>
                <p>{TEXTS.afterOffer}</p>
              {:else}
                <p>{TEXTS.alone}</p>
              {/if}
            </details>
            <details>
              <summary>{TEXTS.delete}</summary>
              <form method="post" action="?/delete" class="fields">
                <p>{TEXTS.deletes}</p>
                <button class="danger">{TEXTS.deleteForGood}</button>
              </form>
            </details>
          {/snippet}
        {/if}
        {@render window('log', TEXTS.log, entries.acts[0] ? TEXTS.last(timeText(entries.acts[0].at)) : '', false, log)}
        {#snippet log()}
          <h3>{TEXTS.acts}</h3>
          <ul>
            {#each entries.acts as { at, text }, index (index)}<li><span class="at">{timeText(at)}</span> {text}</li>{:else}<li>{TEXTS.nothing}</li>{/each}
          </ul>
          {#if entries.bans.length > 0}
            <h3>{TEXTS.bansLog}</h3>
            <ul>
              {#each entries.bans as { at, text }, index (index)}<li><span class="at">{timeText(at)}</span> {text}</li>{/each}
            </ul>
          {/if}
          <h3>{TEXTS.moves}</h3>
          <ul>
            {#each entries.moves as { at, text }, index (index)}<li><span class="at">{at}</span> {text}</li>{:else}<li>{TEXTS.nothing}</li>{/each}
          </ul>
          <p>{TEXTS.logKept}{#if entries.more}{' '}{TEXTS.logMore}{/if}</p>
        {/snippet}
      </div>
    {/if}

    <section class="card all" aria-label={TEXTS.doctrines}>
      <div class="head">
        <h2>{TEXTS.doctrines} ({doctrines.open.length})</h2>
        {#if writes}
          <form method="post" action="?/createDoctrine">
            <label>{TEXTS.newDoctrine} <input name="name" required maxlength="200" autocomplete="off" placeholder={TEXTS.name} /></label>
            <button>{TEXTS.create}</button>
          </form>
        {/if}
      </div>
      {#if doctrines.open.length > 0}{@render cards(doctrines.open)}{:else if !writes}<p>{TEXTS.none}</p>{/if}
      {#if doctrines.archived.length > 0}
        <details><summary>{TEXTS.archive(doctrines.archived.length)}</summary>{@render cards(doctrines.archived)}</details>
      {/if}
      {#if doctrines.deleted.length > 0}
        <details>
          <summary>{TEXTS.deleted(doctrines.deleted.length)}</summary>
          <p>{TEXTS.restorable(RESTORE_DAYS)}</p>
          <ul>
            {#each doctrines.deleted as { id, name, deletedAt } (id)}
              <li class="line">
                <p><strong>{name}</strong>, {TEXTS.deletedAt(timeText(deletedAt!))}</p>
                <form method="post" action="?/restoreDoctrine" {@attach enhance(inPlace)}>
                  <input type="hidden" name="doctrine" value={id} />
                  <button class="quiet">{TEXTS.restore}<span class="hidden">: {name}</span></button>
                </form>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </section>
  </div>
{/if}

<style>
  [role='status']:empty {
    margin: 0;
  }

  .board {
    align-items: start;
  }

  @media (min-width: 1200px) {
    .board {
      grid-template-columns: 3fr 5fr 4fr;
    }

    /* Alone, or beside the log. */
    .side:nth-child(2):nth-last-child(2) {
      grid-column: 2 / -1;
    }

    .side:first-child:nth-last-child(2) {
      grid-column: 1 / -1;
    }

    /* Those in one row end at the same height. */
    .side:not(:first-child:nth-last-child(2)) > .card > :is(.own, .members, .log) > .in {
      height: 236px;
    }
  }

  .side {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .card {
    display: grid;
    gap: 6px;
    align-content: start;
    font-size: 15px;
    line-height: 1.3;
  }

  .card :is(h2, h3, p) {
    margin: 0;
  }

  .card ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .all {
    grid-column: 1 / -1;
  }

  .head,
  .head form {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    align-items: center;
  }

  .head h2 {
    margin-right: auto;
  }

  .head input {
    width: 220px;
  }

  .card .doctrines {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr));
    gap: 10px;
  }

  .doctrines > li {
    display: grid;
    align-content: start;
    min-width: 0;
    padding: 2px 12px 10px;
    border: 2px solid var(--paper-line);
    border-radius: calc(8px * var(--round));
  }

  .card .ships {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
  }

  .ships li {
    display: flex;
    align-items: center;
    gap: 4px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .ships div {
    width: 48px;
  }

  .doctrines a {
    display: flex;
    align-items: center;
    min-height: 44px;
    font-size: 18px;
    font-weight: 700;
  }

  .right {
    padding: 1px 7px;
    font-weight: 600;
    white-space: nowrap;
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

  .line > :is(p, strong) {
    flex: 1 1 160px;
  }

  .open {
    max-height: 150px;
    overflow-y: auto;
  }

  .window > summary {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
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

  .window > summary span {
    margin-left: auto;
    font-weight: 400;
  }

  .in {
    display: grid;
    gap: 6px;
    align-content: start;
    max-height: 236px;
    margin-top: 12px;
    overflow-y: auto;
    /* Else the hidden words of the buttons lengthen the page. */
    position: relative;
  }

  /* What is opened inside needs room of its own. */
  .in.in:has(details[open]) {
    height: auto;
    max-height: 60vh;
  }

  .members > .in > ul > li {
    padding-bottom: 6px;
    border-bottom: 1px solid var(--paper-line);
  }

  summary {
    display: list-item;
    min-height: 44px;
    padding: 10px 0;
    font-weight: 600;
    cursor: pointer;
  }

  .fields {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 10px;
  }

  .fields label {
    flex: 1 1 140px;
  }

  .fields :is(input, select) {
    display: block;
    width: 100%;
  }

  .roles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .has,
  .has:hover {
    color: var(--cream);
    background: var(--wall);
    border-color: var(--wall);
  }

  .card button {
    padding: 4px 10px;
  }

  /* One in each row would shout. */
  .quiet {
    color: inherit;
    background: none;
    border: 2px solid;
  }

  .quiet:hover {
    text-decoration: underline;
  }

  .log ul {
    gap: 2px;
  }

  .at {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
</style>

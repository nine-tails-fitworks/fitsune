<!-- Whom a group has banned, or which corps and alliances read a circle: the list, and adding one by its exact name in EVE. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      kinds: { character: 'Charakter', corporation: 'Corp', alliance: 'Allianz' },
      search: 'Suchen', is: { character: 'ist ein Charakter', corporation: 'ist eine Corp', alliance: 'ist eine Allianz' },
      ban: { list: (count: number) => `Gesperrt (${count})`, end: 'Aufheben', add: 'Sperren' },
      guest: { list: (count: number) => `Eingeladen (${count})`, end: 'Beenden', add: 'Einladen' },
      name: 'Genauer Name in EVE',
      since: (at: string, by: string) => `gesperrt am ${at} von ${by}`,
      byLead: 'Nur die Leitung kann das aufheben.',
    },
    en: {
      kinds: { character: 'Character', corporation: 'Corp', alliance: 'Alliance' },
      search: 'Search', is: { character: 'is a character', corporation: 'is a corp', alliance: 'is an alliance' },
      ban: { list: (count) => `Banned (${count})`, end: 'Lift the ban', add: 'Ban' },
      guest: { list: (count) => `Invited (${count})`, end: 'End', add: 'Invite' },
      name: 'Exact name in EVE',
      since: (at, by) => `banned on ${at} by ${by}`,
      byLead: 'Only the lead can lift it.',
    },
  });
</script>

<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import { timeText } from '../clock.svelte.ts';
  import { enhance } from '../forms.ts';
  import { ROOM_TEXTS } from './texts.ts';

  type One = { kind: 'character' | 'corporation' | 'alliance'; id: number; name: string };
  let { what, rows, form, inPlace }: {
    what: 'ban' | 'guest';
    /** `mayLift` and `by` only for bans. */
    rows: (One & { at: Date; by?: string | null; mayLift?: boolean })[];
    /** What was answered to something in here: a search has found somebody. */
    form: { message: string; found?: One[] } | null;
    inPlace: SubmitFunction;
  } = $props();
  const actions = $derived(what === 'ban' ? { add: '?/ban', end: '?/lift' } : { add: '?/guest', end: '?/dropGuest' });
</script>

<form method="post" action="?/find" class="fields" {@attach enhance(inPlace)}>
  <input type="hidden" name="what" value={what} />
  <label>{TEXTS.name} <input name="name" required maxlength="100" autocomplete="off" /></label>
  <button class="quiet">{TEXTS.search}</button>
</form>
<p role="status">{form?.message ?? ''}</p>
{#each form?.found ?? [] as { kind, id, name } (`${kind} ${id}`)}
  <form method="post" action={actions.add} class="line" {@attach enhance(inPlace)}>
    <p><strong>{name}</strong> {TEXTS.is[kind]}.</p>
    <input type="hidden" name="target" value="{kind} {id} {name}" />
    <button class={what === 'ban' ? 'danger' : ''}>{TEXTS[what].add}<span class="hidden">: {name}</span></button>
  </form>
{/each}
{#if rows.length > 0}
  <h3>{TEXTS[what].list(rows.length)}</h3>
  <ul>
    {#each rows as { kind, id, name, at, by, mayLift = true } (`${kind} ${id}`)}
      <li class="line">
        <p>
          <strong>{name}</strong> ({TEXTS.kinds[kind]}){#if what === 'ban'}, {TEXTS.since(timeText(at), by ?? ROOM_TEXTS.gone)}.{#if !mayLift}{' '}{TEXTS.byLead}{/if}{/if}
        </p>
        {#if mayLift}
          <form method="post" action={actions.end} {@attach enhance(inPlace)}>
            <input type="hidden" name="target" value="{kind} {id} {name}" />
            <button class="quiet">{TEXTS[what].end}<span class="hidden">: {name}</span></button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  p {
    margin: 0;
  }

  h3 {
    margin: 6px 0;
    font-size: 15px;
  }

  ul {
    display: grid;
    gap: 6px;
    max-height: 340px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
    /* Else the hidden words of the buttons lengthen the page. */
    position: relative;
  }

  .fields,
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 10px;
  }

  .line {
    align-items: center;
    justify-content: space-between;
    gap: 2px 10px;
  }

  .line > p {
    flex: 1 1 160px;
    overflow-wrap: anywhere;
  }

  label {
    flex: 1 1 140px;
  }

  label input {
    display: block;
    width: 100%;
  }

  button {
    padding: 4px 10px;
  }

  .quiet {
    color: inherit;
    background: none;
    border: 2px solid;
  }

  .quiet:hover {
    text-decoration: underline;
  }
</style>

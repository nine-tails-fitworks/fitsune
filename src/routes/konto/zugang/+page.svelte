<!-- For the operator: who may log in. -->
<script module lang="ts">
  import { number } from '../../../lib/bench/format.ts';
  import { texts } from '../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Wer hinein darf',
      who: (accounts: number, characters: number, week: number) =>
        `Registriert: ${number(accounts)} ${accounts === 1 ? 'Konto' : 'Konten'} mit ${number(characters)} ${characters === 1 ? 'Charakter' : 'Charakteren'}. In den letzten 7 Tagen hier: ${number(week)} ${week === 1 ? 'Konto' : 'Konten'}.`,
      lists: { allowed: 'Darf hinein', blocked: 'Gesperrt' },
      name: 'Name', kind: 'Art', note: 'Notiz', since: 'Seit',
      now: (onlyListed: boolean) => `Zurzeit: ${onlyListed ? 'Nur, wer auf der Liste steht' : 'Alle'}`,
      closed: 'Hinein darf nur, wer unter „Darf hinein“ steht, und ohne Anmeldung sind nur Startseite, Anmeldung und Rechtliches offen.',
      open: 'Hinein darf jeder, der sich mit EVE anmeldet, und die Liste „Darf hinein“ zählt nicht.',
      always: 'Wer unter „Gesperrt“ steht, kommt nie hinein, und du selbst kommst immer hinein.',
      letAll: 'Alle hineinlassen',
      out: {
        before: (out: number) => `Schaltest du um auf „Nur, wer auf der Liste steht“, ${out === 1 ? 'wäre' : 'wären'}`,
        count: (out: number, all: number) => `${number(out)} von ${number(all)} ${all === 1 ? 'Konto' : 'Konten'}`,
        after: 'draußen.',
      },
      yes: 'Ja, umschalten', onlyListed: 'Nur, wer auf der Liste steht', no: 'Nein', noMore: ', alle weiter hineinlassen',
      add: 'Eintragen', exact: 'Genauer Name in EVE', search: 'Suchen',
      exactHint: 'Ein Charakter, eine Corporation oder eine Allianz. Nimm den ganzen Namen und nicht das Kürzel. Mehrere gehen auch: einer pro Zeile, höchstens 50.',
      noteLabel: 'Notiz, nur für dich (freiwillig)', let: 'Hineinlassen', block: 'Sperren',
      several: 'Bei mehreren Charakteren in einem Konto reicht einer, der hinein darf. Ist einer gesperrt, ist das ganze Konto gesperrt.',
      nobody: 'Niemand.', count: (count: number, max: number) => `${number(count)} von höchstens ${number(max)} Einträgen`,
      remove: 'Entfernen', more: (left: number) => `Mehr zeigen, es fehlen noch ${number(left)} Zeilen`,
    },
    en: {
      title: 'Who may enter',
      who: (accounts, characters, week) =>
        `Registered: ${number(accounts)} ${accounts === 1 ? 'account' : 'accounts'} with ${number(characters)} ${characters === 1 ? 'character' : 'characters'}. Here in the last 7 days: ${number(week)} ${week === 1 ? 'account' : 'accounts'}.`,
      lists: { allowed: 'May enter', blocked: 'Blocked' },
      name: 'Name', kind: 'Kind', note: 'Note', since: 'Since',
      now: (onlyListed) => `Right now: ${onlyListed ? 'Only those on the list' : 'Everybody'}`,
      closed: 'Only those under “May enter” may enter, and without a login only the start page, the login and the legal pages are open.',
      open: 'Everybody who logs in with EVE may enter, and the list “May enter” does not count.',
      always: 'Those under “Blocked” never get in, and you yourself always get in.',
      letAll: 'Let everybody in',
      out: {
        before: () => 'If you switch to “Only those on the list”,',
        count: (out, all) => `${number(out)} of ${number(all)} ${all === 1 ? 'account' : 'accounts'}`,
        after: 'would be locked out.',
      },
      yes: 'Yes, switch', onlyListed: 'Only those on the list', no: 'No', noMore: ', keep letting everybody in',
      add: 'Add', exact: 'Exact name in EVE', search: 'Search',
      exactHint: 'A character, a corporation or an alliance. Use the full name and not the ticker. You can enter several: one per line, at most 50.',
      noteLabel: 'Note, only for you (optional)', let: 'Let in', block: 'Block',
      several: 'If an account has several characters, one that may enter is enough. If one is blocked, the whole account is blocked.',
      nobody: 'Nobody.', count: (count, max) => `${number(count)} of at most ${number(max)} entries`,
      remove: 'Remove', more: (left) => `Show more, ${number(left)} ${left === 1 ? 'row is' : 'rows are'} still missing`,
    },
  });
</script>

<script lang="ts">
  import FreshLogin from '../../../lib/FreshLogin.svelte';
  import type { SubmitFunction } from '$app/forms';
  import { page } from '$app/state';
  import { ADVISOR_TEXTS } from '../../../lib/advisor/texts.ts';
  import Said from '../../../lib/advisor/ui/Said.svelte';
  import { timeText } from '../../../lib/clock.svelte.ts';
  import { enhance } from '../../../lib/forms.ts';
  import { LAYOUT_TEXTS } from '../../../lib/layout-texts.ts';
  import type { Entry } from '../../../lib/server/access.ts';
  import Heads from '../../../lib/table/Heads.svelte';
  import { arrange, type Asked, type Column } from '../../../lib/table/rows.ts';

  type Data = { isFresh: boolean; onlyListed: boolean; entries: Entry[]; accounts: number; characters: number; week: number; out: number; max: number };
  type Form = { at: string; message: string; found?: { kind: Entry['kind']; id: number; name: string }[]; sure?: number } | null;
  let { data, form }: { data: Data; form: Form } = $props();

  const { kinds } = ADVISOR_TEXTS.sharing;
  const LISTS = TEXTS.lists;
  const columns: Column<Entry>[] = [
    { key: 'name', title: TEXTS.name, of: ({ name }) => name },
    { key: 'kind', title: TEXTS.kind, of: ({ kind }) => kinds[kind] },
    { key: 'note', title: TEXTS.note, of: ({ note }) => note },
    { key: 'at', title: TEXTS.since, of: ({ createdAt }) => createdAt.getTime(), shown: ({ createdAt }) => timeText(createdAt) },
  ];
  const NONE: Asked = { by: null, turned: false, filters: {} };
  let asked = $state({ allowed: NONE, blocked: NONE });
  /** Of each list, and with each click on the link below it. */
  const ROWS = 50;
  const parts = (list: Entry['list']) => Math.max(1, Math.trunc(Number(page.url.searchParams.get(list))) || 1);
  /** What the address keeps, with one part more of this list. */
  const shown = (more?: Entry['list']) => new URLSearchParams((['allowed', 'blocked'] as const).map((one) => [one, String(parts(one) + (one === more ? 1 : 0))]));
  /** The page goes to the address of a form that was sent. */
  const to = (action: string, at: string) => `?/${action}&${shown()}#said-${at}`;
  const said = (at: string) => (form?.at === at ? form.message : '');

  /** The button may be gone after it: then the message gets the focus, and not the start of the page. */
  const inPlace: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    await update({ reset: false, refreshAll: true });
    const message = document.querySelector<HTMLElement>('[role=status][tabindex]:not(:empty)');
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true });
    else message?.focus({ preventScroll: true });
    message?.scrollIntoView({ block: 'nearest' });
  };
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

<div class="top">
  <h1>{TEXTS.title}</h1>
  <p class="links"><a href="/konto">{LAYOUT_TEXTS.pages.account}</a></p>
</div>

<p id="who">{TEXTS.who(data.accounts, data.characters, data.week)}</p>

{#if !data.isFresh}<FreshLogin back="zugang" />{/if}

<section aria-labelledby="mode">
  <h2 id="mode">{TEXTS.now(data.onlyListed)}</h2>
  <p>
    {data.onlyListed ? TEXTS.closed : TEXTS.open}
    {TEXTS.always}
  </p>
  {#if data.onlyListed}
    <form method="post" action={to('open', 'mode')} {@attach enhance(inPlace)}><button>{TEXTS.letAll}</button></form>
  {:else}
    {const sure = $derived(form?.at === 'mode' ? form.sure : undefined)}
    <p id="out">
      {TEXTS.out.before(data.out)} <strong>{TEXTS.out.count(data.out, data.accounts)}</strong> {TEXTS.out.after}
    </p>
    <form method="post" action={to('close', 'mode')} {@attach enhance(inPlace)}>
      <button name="sure" value={sure ?? ''} aria-describedby="out">{sure ? TEXTS.yes : TEXTS.onlyListed}</button>
      {#if sure}<button name="sure" value="no">{TEXTS.no}<span class="hidden">{TEXTS.noMore}</span></button>{/if}
    </form>
  {/if}
  <Said id="said-mode" text={said('mode')} />
</section>

<section aria-labelledby="add">
  <h2 id="add">{TEXTS.add}</h2>
  <form method="post" action={to('search', 'search')} {@attach enhance(inPlace)}>
    <label>{TEXTS.exact} <textarea name="name" required rows="2" maxlength="10000" autocomplete="off" spellcheck="false" aria-describedby="exact"></textarea></label>
    <button>{TEXTS.search}</button>
  </form>
  <p id="exact">{TEXTS.exactHint}</p>
  <Said id="said-search" text={said('search')} />
  {#if form?.found}
    {const found = $derived(form.found)}
    <form class="found" method="post" action={to('add', 'search')} {@attach enhance(inPlace)}>
      {#each found as { kind, id, name } (`${kind} ${id}`)}
        {#snippet face()}<strong>{name}</strong> <span class="kind">{kinds[kind]}</span>{/snippet}
        {#if found.length === 1}
          <p>{@render face()}<input type="hidden" name="target" value="{kind} {id} {name}" /></p>
        {:else}
          <!-- Of two with the same name only one is meant. -->
          <label class="one"><input type="checkbox" name="target" value="{kind} {id} {name}" checked={found.filter((other) => other.name === name).length === 1} /> <span>{@render face()}</span></label>
        {/if}
      {/each}
      <label>{TEXTS.noteLabel} <input name="note" maxlength="200" autocomplete="off" /></label>
      <button name="list" value="allowed">{TEXTS.let}<span class="hidden">: {found.map(({ name }) => name).join(', ')}</span></button>
      <button class="danger" name="list" value="blocked">{TEXTS.block}<span class="hidden">: {found.map(({ name }) => name).join(', ')}</span></button>
    </form>
  {/if}
  <p>{TEXTS.several}</p>
</section>

<div class="lists">
  {#each ['allowed', 'blocked'] as const as list (list)}
    {const all = $derived(data.entries.filter((entry) => entry.list === list))}
    {const rows = $derived(arrange(all, columns, asked[list]))}
    <section aria-labelledby={list}>
      <h2 id={list}>{LISTS[list]}</h2>
      <Said id="said-{list}" text={said(list)} />
      {#if all.length === 0}
        <p>{TEXTS.nobody}</p>
      {:else}
        <p>{TEXTS.count(all.length, data.max)}</p>
        <table>
          <Heads {columns} rows={all} left={rows.length} bind:asked={asked[list]} />
          <tbody>
            {#each rows.slice(0, ROWS * parts(list)) as { id, kind, name, note, createdAt } (id)}
              <tr>
                <th scope="row">{name}</th>
                <td>{kinds[kind]}</td>
                <td class="note">{note}</td>
                <td>{timeText(createdAt)}</td>
                <td class="act">
                  <form method="post" action={to('remove', list)} {@attach enhance(inPlace)}>
                    <input type="hidden" name="entry" value={id} />
                    <input type="hidden" name="list" value={list} />
                    <button class="danger">{TEXTS.remove}<span class="hidden">: {name}</span></button>
                  </form>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if rows.length > ROWS * parts(list)}<p class="links"><a href="?{shown(list)}" data-sveltekit-reset="false">{TEXTS.more(rows.length - ROWS * parts(list))}<span class="hidden">: {LISTS[list]}</span></a></p>{/if}
      {/if}
    </section>
  {/each}
</div>

<style>
  section {
    margin-bottom: 12px;
    padding: 10px 14px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  section > p {
    max-width: 100ch;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: end;
  }

  label {
    min-width: 0;
    font-size: 15px;
  }

  :is(input:not([type='checkbox']), textarea) {
    display: block;
    margin-top: 4px;
    background: var(--wall);
  }

  .found {
    margin: 8px 0;
    padding: 6px 12px 12px;
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  .found :is(p, .one) {
    flex: 0 0 100%;
    margin: 0;
  }

  .one {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 44px;
  }

  .kind {
    padding: 1px 7px;
    font-weight: 600;
    background: var(--wall);
    border-radius: calc(6px * var(--round));
  }

  .lists {
    display: grid;
    gap: 0 16px;
    align-items: start;
  }

  .lists > section {
    min-width: 0;
  }

  table {
    width: 100%;
    font-size: 15px;
    line-height: 1.3;
    border-collapse: collapse;
  }

  tbody tr {
    border-top: 1px solid #ffffff2e;
  }

  :is(tbody th, td) {
    padding: 4px 12px 4px 0;
    font-weight: 400;
    text-align: start;
  }

  tbody th {
    font-weight: 600;
  }

  /* Only names and notes may break inside a word. */
  td:not(.note) {
    overflow-wrap: normal;
    word-break: normal;
  }

  .note {
    overflow-wrap: anywhere;
  }

  .act {
    padding-right: 0;
  }

  .act form {
    justify-content: end;
  }

  @media (min-width: 1200px) {
    .lists {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 699.98px) {
    /* What can be done stands beside the name, the note below. */
    table,
    :is(tbody, table :global(thead)) {
      display: block;
    }

    table :global(thead tr) {
      display: flex;
      flex-wrap: wrap;
      gap: 0 12px;
    }

    tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      padding: 4px 0;
    }

    :is(.note, .act) {
      grid-column: 1 / -1;
    }

    .note:empty {
      display: none;
    }
  }
</style>

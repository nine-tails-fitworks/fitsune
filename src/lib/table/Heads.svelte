<!-- The heads of a small table. Each sorts its rows, and with many rows each has a filter. The table shows what `arrange` makes of `asked`. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      filter: (column: string, isOn: boolean) => `${column} filtern${isOn ? ', aktiv' : ''}`,
      contains: 'enthält', from: 'von', to: 'bis',
      noNumber: 'Das ist keine Zahl und filtert nichts.',
      left: (left: string, all: string) => `${left} von ${all}`,
      turned: (columns: string[]) => `. Bei ${columns.join(' und ')} ist „von“ größer als „bis“.`,
      all: 'Alle zeigen',
    },
    en: {
      filter: (column, isOn) => `Filter ${column}${isOn ? ', active' : ''}`,
      contains: 'contains', from: 'from', to: 'to',
      noNumber: 'This is not a number and filters nothing.',
      left: (left, all) => `${left} of ${all}`,
      turned: (columns) => `. “From” is larger than “to” for ${columns.join(' and ')}.`,
      all: 'Show all',
    },
  });
</script>

<script lang="ts" generics="Row">
  import Drop from '../bench/ui/Drop.svelte';
  import { number } from '../bench/format.ts';
  import Funnel from './Funnel.svelte';
  import Head from './Head.svelte';
  import { isFilled, isTurned, rises, sortedBy, unread, type Asked, type Column, type Wanted } from './rows.ts';

  let { columns, rows, left, asked = $bindable() }: { columns: Column<Row>[]; /** All of them. */ rows: Row[]; /** So many are left. */ left: number; asked: Asked } = $props();

  /** With more rows than this they are filtered. */
  const FEW = 10;
  const id = $props.id();
  const turned = $derived(columns.filter(({ key }) => isTurned(asked.filters[key])).map(({ title }) => title));
  const isFiltered = $derived(columns.some(({ key }) => isFilled(asked.filters[key])));
  const write = (key: string, name: keyof Wanted) => ({ currentTarget }: { currentTarget: HTMLInputElement }) =>
    (asked = { ...asked, filters: { ...asked.filters, [key]: { ...asked.filters[key], [name]: currentTarget.value } } });

  /** Only the browser sorts. */
  let live = $state(false);
  $effect(() => void (live = true));
</script>

{#snippet field(key: string, name: 'from' | 'to', title: string)}
  {const value = $derived(asked.filters[key]?.[name])}
  <label>
    {title}
    <input inputmode="decimal" autocomplete="off" maxlength="20" value={value ?? ''} oninput={write(key, name)} aria-invalid={unread(value)} aria-describedby={unread(value) ? `${id}-${key}` : undefined} />
  </label>
{/snippet}

<thead>
  <tr>
    {#each columns as column (column.key)}
      {const { key, title } = $derived(column)}
      {const wanted = $derived(asked.filters[key])}
      <Head {title} sorted={asked.by !== key ? undefined : rises(column, rows, asked.turned) ? 'ascending' : 'descending'} onsort={live ? () => (asked = sortedBy(asked, key)) : undefined}>
        {#if live && (rows.length > FEW || isFiltered)}
          <Drop kind="funnel" label={TEXTS.filter(title, isFilled(wanted))}>
            {#snippet face()}<Funnel on={isFilled(wanted)} />{/snippet}
            {#snippet children()}
              <div class="fields">
                {#if column.shown || rows.some((row) => typeof column.of(row) === 'string')}
                  <label class="whole">{TEXTS.contains} <input autocomplete="off" maxlength="100" value={wanted?.text ?? ''} oninput={write(key, 'text')} /></label>
                {:else}
                  {@render field(key, 'from', TEXTS.from)}
                  {@render field(key, 'to', TEXTS.to)}
                  {#if unread(wanted?.from) || unread(wanted?.to)}<p class="whole" id="{id}-{key}">{TEXTS.noNumber}</p>{/if}
                {/if}
              </div>
            {/snippet}
          </Drop>
        {/if}
      </Head>
    {/each}
  </tr>
  {#if isFiltered}
    <tr>
      <td colspan={columns.length}><div class="left"><span role="status">{TEXTS.left(number(left), number(rows.length))}{turned.length > 0 ? TEXTS.turned(turned) : ''}</span> <button type="button" onclick={() => (asked = { ...asked, filters: {} })}>{TEXTS.all}</button></div></td>
    </tr>
  {/if}
</thead>

<style>
  /* As in the library. */
  thead :global(th) {
    font-size: 14px;
  }

  /* Its sign stands nearer to the edge that the values have, and three of them fit on a phone. */
  thead :global(.funnel) {
    margin-right: -8px;
  }

  .fields {
    display: grid;
    grid-template-columns: repeat(2, 120px);
    gap: 4px 10px;
    padding: 2px 6px 6px;
  }

  .whole {
    grid-column: 1 / -1;
    margin: 0;
  }

  label {
    font-size: 14px;
    line-height: 18px;
  }

  input {
    display: block;
    width: 100%;
    /* For the ring when it has the focus. */
    margin-top: 4px;
    background: var(--wall);
  }

  .left {
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: flex-start;
  }

  .left button {
    color: inherit;
    text-decoration: underline;
    background: none;
    border: 0;
  }
</style>

<!-- One key and with whom it is shared: the shares, a search for more, who has used it, and what has happened. -->
<script module lang="ts">
  import { texts as inBoth } from '../../i18n.ts';

  const TEXTS = inBoth({
    de: {
      for: 'Für', kind: 'Art', perMonth: 'Fragen je Person im Monat', character: 'Charakter', questions: 'Fragen', costs: 'Kosten', when: 'Wann', what: 'Was', by: 'Von',
      used: ['Diesen Monat verbraucht:', (limit: string) => ` von ${limit}.`] as [string, (limit: string) => string],
      share: 'Jemanden freigeben', name: 'Genauer Name in EVE', search: 'Suchen', nameHint: 'Ein Charakter, eine Corporation oder eine Allianz. Nimm den ganzen Namen und nicht das Kürzel.',
      grant: 'Freigeben', sharedWith: 'Freigegeben für', nobody: 'Niemanden.', perMonthFor: (name: string) => `Fragen je Person im Monat für ${name}`,
      change: 'Ändern', revoke: 'Entziehen', sure: 'Ja, entziehen', no: 'Nein', keep: (name: string) => `, ${name} behalten`,
      people: 'Wer diesen Monat gefragt hat', mostPeople: (count: number) => `Gezeigt sind die ${count} Charaktere mit den höchsten Kosten.`,
      log: 'Verlauf', mostLines: (count: number) => `Gezeigt sind die letzten ${count} Einträge. Alle stehen im Export auf der Seite`, account: 'Konto',
    },
    en: {
      for: 'For', kind: 'Kind', perMonth: 'Questions per person per month', character: 'Character', questions: 'Questions', costs: 'Cost', when: 'When', what: 'What', by: 'By',
      used: ['Used this month:', (limit) => ` of ${limit}.`],
      share: 'Share with somebody', name: 'Exact name in EVE', search: 'Search', nameHint: 'A character, a corporation or an alliance. Use the full name and not the ticker.',
      grant: 'Share', sharedWith: 'Shared with', nobody: 'Nobody.', perMonthFor: (name) => `Questions per person per month for ${name}`,
      change: 'Change', revoke: 'Revoke', sure: 'Yes, revoke', no: 'No', keep: (name) => `, keep ${name}`,
      people: 'Who has asked this month', mostPeople: (count) => `Shown are the ${count} characters with the highest cost.`,
      log: 'History', mostLines: (count) => `Shown are the last ${count} entries. All of them are in the export on the page`, account: 'Account',
    },
  });
</script>

<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import type { Snippet } from 'svelte';
  import { number } from '../../bench/format.ts';
  import { timeText } from '../../clock.svelte.ts';
  import { enhance } from '../../forms.ts';
  import Heads from '../../table/Heads.svelte';
  import { arrange, type Asked, type Column } from '../../table/rows.ts';
  import type { Giving, Target } from '../../server/advisor/giving.ts';
  import { cents, MAX_LINES, MAX_PEOPLE, QUESTION_NANO, usd } from '../money.ts';
  import { ADVISOR_TEXTS } from '../texts.ts';
  import Said from './Said.svelte';

  /** `at`: what the message is about, see +page.server.ts. `sure`: when it was asked whether that should end. */
  type Form = { message: string; at: string; by: string; search?: { operator: boolean; found: Target[] }; sure?: number } | null;
  let { giving, canShare, operator, title, form, inPlace, children }: {
    giving: Giving;
    /** Whether its provider allows it. */
    canShare: boolean;
    /** The key of the operator, and not the own one. */
    operator: boolean;
    title: string;
    form: Form;
    inPlace: SubmitFunction;
    /** What pays, and how much. */
    children: Snippet;
  } = $props();

  type Share = Giving['shares'][number];
  type Person = Giving['people'][number];
  type Line = Giving['log'][number];
  const texts = ADVISOR_TEXTS.sharing;
  const id = $props.id();
  const by = $derived(operator ? 'operator' : 'own');
  const found = $derived(form?.search?.operator === operator ? form.search.found : []);
  const NONE: Asked = { by: null, turned: false, filters: {} };
  let [askedShares, askedPeople, askedLog] = $state.raw([NONE, NONE, NONE]);

  const shareColumns: Column<Share>[] = [
    { key: 'name', title: TEXTS.for, of: ({ name }) => name },
    { key: 'kind', title: TEXTS.kind, of: ({ kind }) => texts.kinds[kind] },
    { key: 'perMonth', title: TEXTS.perMonth, of: ({ perMonth }) => perMonth },
  ];
  const nameOf = ({ name }: Person) => name ?? texts.gone;
  const peopleColumns: Column<Person>[] = [
    { key: 'name', title: TEXTS.character, of: nameOf },
    { key: 'used', title: TEXTS.questions, of: ({ used }) => used },
    { key: 'spent', title: TEXTS.costs, of: ({ spent }) => cents(spent), round: (value) => value },
  ];
  const logColumns: Column<Line>[] = [
    { key: 'at', title: TEXTS.when, of: ({ at }) => at.getTime(), shown: ({ at }) => timeText(at) },
    { key: 'name', title: TEXTS.for, of: ({ name }) => name },
    { key: 'what', title: TEXTS.what, of: texts.happened },
    { key: 'actor', title: TEXTS.by, of: texts.actor },
  ];
  const shares = $derived(arrange(giving.shares, shareColumns, askedShares));
  const people = $derived(arrange(giving.people, peopleColumns, askedPeople));
  /** What the message in this part is about. A share that is not in the list any more has it above the list. */
  const at = $derived(form?.by !== by || ['key', 'limit', 'taking'].includes(form.at) ? null : form.at === 'search' || shares.some(({ id }) => id === form.at) ? form.at : 'shares');
  const log = $derived(arrange(giving.log, logColumns, askedLog));
</script>

<section aria-labelledby={id}>
  <h2 {id}>{title}</h2>
  {@render children()}

  {#if giving.limit > 0 || giving.used > 0}
    <p>{TEXTS.used[0]} <strong>{usd(giving.used)}</strong>{TEXTS.used[1](usd(giving.limit))}</p>
  {/if}

  {#if canShare && giving.limit >= QUESTION_NANO}
    <h3>{TEXTS.share}</h3>
    <form method="post" action="?/search#said-{by}-search" class="line" {@attach enhance(inPlace)}>
      <input type="hidden" name="by" value={by} />
      <label>{TEXTS.name} <input name="name" required maxlength="100" autocomplete="off" aria-describedby="{id}-name" /></label>
      <button>{TEXTS.search}</button>
    </form>
    <p id="{id}-name">{TEXTS.nameHint}</p>
    <Said id="said-{by}-search" text={at === 'search' ? form!.message : ''} />
    {#each found as { kind, id: eveId, name, problem } (`${kind} ${eveId}`)}
      <div class="found">
        <p><strong>{name}</strong> <span class="kind">{texts.kinds[kind]}</span> {#if problem}{texts.problems[problem]}{/if}</p>
        {#if !problem}
          <p>{texts.meant[kind]}</p>
          <form method="post" action="?/grant#said-{by}-search" class="line" {@attach enhance(inPlace)}>
            <input type="hidden" name="by" value={by} />
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="id" value={eveId} />
            <input type="hidden" name="name" value={name} />
            <label>{TEXTS.perMonth} <input type="number" name="perMonth" min="1" max="1000" value="10" required /></label>
            <button>{TEXTS.grant}<span class="hidden">: {texts.kinds[kind]} {name}</span></button>
          </form>
        {/if}
      </div>
    {/each}
  {/if}

  <h3>{TEXTS.sharedWith}</h3>
  <Said id="said-{by}-shares" text={at === 'shares' ? form!.message : ''} />
  {#if giving.shares.length === 0}
    <p>{TEXTS.nobody}</p>
  {:else}
    <table class="shares">
      <Heads columns={shareColumns} rows={giving.shares} left={shares.length} bind:asked={askedShares} />
      <tbody>
        {#each shares as share (share.id)}
          {const sure = $derived(at === share.id ? form?.sure : undefined)}
          <tr>
            <th scope="row">{share.name}</th>
            <td>{texts.kinds[share.kind]}</td>
            <td class="acts">
              <form method="post" action="?/change#said-{share.id}" {@attach enhance(inPlace)}>
                <input type="hidden" name="by" value={by} />
                <input type="hidden" name="share" value={share.id} />
                <input type="number" name="perMonth" min="1" max="1000" value={share.perMonth} required aria-label={TEXTS.perMonthFor(share.name)} />
                <button>{TEXTS.change}<span class="hidden">: {share.name}</span></button>
              </form>
              <!-- The same button asks and does it, so that the focus stays. The server does not count what comes as fast as a double click. -->
              <form method="post" action="?/revoke#said-{sure ? `${by}-shares` : share.id}" {@attach enhance(inPlace)}>
                <input type="hidden" name="by" value={by} />
                <input type="hidden" name="share" value={share.id} />
                <button class="danger" name="sure" value={sure ?? ''}>{sure ? TEXTS.sure : TEXTS.revoke}<span class="hidden">: {share.name}</span></button>
                {#if sure}<button name="sure" value="no">{TEXTS.no}<span class="hidden">{TEXTS.keep(share.name)}</span></button>{/if}
              </form>
              <Said id="said-{share.id}" text={at === share.id ? form!.message : ''} />
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}

  {#if giving.people.length > 0}
    <h3>{TEXTS.people}</h3>
    <table class="people">
      <Heads columns={peopleColumns} rows={giving.people} left={people.length} bind:asked={askedPeople} />
      <tbody>
        {#each people as person (person.id)}
          <tr><th scope="row">{nameOf(person)}</th><td>{number(person.used)}</td><td>{usd(person.spent)}</td></tr>
        {/each}
      </tbody>
    </table>
    {#if giving.people.length >= MAX_PEOPLE}<p>{TEXTS.mostPeople(MAX_PEOPLE)}</p>{/if}
  {/if}

  {#if giving.log.length > 0}
    <details class="log">
      <summary>{TEXTS.log}</summary>
      <table>
        <Heads columns={logColumns} rows={giving.log} left={log.length} bind:asked={askedLog} />
        <tbody>
          {#each log as line (line.id)}
            <tr><td>{timeText(line.at)}</td><th scope="row">{line.name}</th><td>{texts.happened(line)}</td><td>{texts.actor(line)}</td></tr>
          {/each}
        </tbody>
      </table>
      {#if giving.log.length >= MAX_LINES}<p>{TEXTS.mostLines(MAX_LINES)} <a href="/konto">{TEXTS.account}</a>.</p>{/if}
    </details>
  {/if}
</section>

<style>
  section {
    padding: 10px 14px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  p {
    line-height: 1.35;
  }

  h3 {
    margin: 14px 0 4px;
  }

  /* The form in the snippet too. */
  section :global(input) {
    background: var(--wall);
  }

  section :global(input[type='number']) {
    width: 92px;
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: end;
  }

  .line label {
    min-width: 0;
    font-size: 15px;
  }

  .line input {
    display: block;
    margin-top: 4px;
  }

  .found {
    margin: 8px 0;
    padding: 6px 12px 12px;
    border: 2px solid var(--lamp);
    border-radius: calc(10px * var(--round));
  }

  .found p {
    margin: 4px 0;
  }

  .kind {
    padding: 1px 7px;
    font-weight: 600;
    background: var(--wall);
    border-radius: calc(6px * var(--round));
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

  /* The kind: one word, which the wide message beside it would break. */
  .shares tbody th + td {
    white-space: nowrap;
  }

  .people :is(td, :global(th:not(:first-child))) {
    font-variant-numeric: tabular-nums;
  }

  .acts,
  .acts form {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    align-items: center;
  }

  summary {
    min-height: 44px;
    margin-top: 6px;
    align-content: center;
    font-weight: 600;
    cursor: pointer;
  }

  @media (max-width: 699.98px) {
    /* What can be done stands below the name. */
    :is(.shares, .log table),
    :is(.shares, .log) :is(tbody, :global(thead)) {
      display: block;
    }

    :is(.shares, .log) :global(thead tr) {
      display: flex;
      flex-wrap: wrap;
      gap: 0 12px;
    }

    :is(.shares, .log) tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      padding: 4px 0 8px;
    }

    .acts {
      grid-column: 1 / -1;
      padding-right: 0;
    }

    .log table {
      font-size: 14px;
    }

    .log :is(th, td) {
      padding-right: 6px;
    }
  }
</style>

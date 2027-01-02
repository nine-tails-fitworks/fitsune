<!-- One form for everything, so that each button also saves what is typed. It works without scripts. -->
<script module lang="ts">
  import { MAX_ALTERNATIVES, MAX_COUNT } from '../../../../lib/doctrine/types.ts';
  import { texts } from '../../../../lib/i18n.ts';

  const TEXTS = texts({
    de: {
      title: (name: string) => `${name} bearbeiten`,
      draftAfter: (version: number) => `Entwurf nach Version ${version}`,
      stateOf: (version: number) => `Stand von Version ${version}`,
      view: 'Ansehen', save: 'Entwurf speichern', refused: 'Das ging nicht:',
      positions: 'Positionen und Fits',
      columns: { position: 'Position, Anzahl und Rolle', fit: 'Fit' },
      note: 'Notiz', belongsTo: 'Gehört zu', order: 'Reihenfolge', remove: 'Entfernen', position: 'Position',
      positionNumber: (position: number) => `Position ${position}`,
      countIn: (position: number) => `Anzahl in Position ${position}, höchstens ${MAX_COUNT}`,
      roleOf: (position: number) => `Rolle von Position ${position}`,
      required: 'Pflicht', or: 'oder',
      nameOf: (fit: string) => `Name von ${fit}`,
      /** After the note itself. */
      about: (fit: string) => `zu ${fit}`,
      andFittings: ', Fittings',
      noteOn: (fit: string) => `Notiz zu ${fit}`,
      renew: 'Aus meinen Fittings neu übernehmen',
      fitBelongsTo: (fit: string) => `${fit} gehört zu`,
      ownPosition: 'eigene Position',
      orderOf: (fit: string) => `Reihenfolge von ${fit} in seiner Position`,
      removeFit: (fit: string) => `${fit} entfernen`,
      refits: (names: string[]) => `${names.length === 1 ? 'Refit' : 'Refits'}: ${names.join(', ')}`, withoutRefits: 'ohne Refits', withoutRefitsOf: (fit: string) => `${fit} ohne Refits`,
      alternatives: `Fits in derselben Position sind Alternativen, höchstens ${MAX_ALTERNATIVES}. Der erste zählt für Flotte und Einkauf.`,
      empty: 'Noch ist kein Fit dabei. Nimm welche aus deinen Fittings oder füge sie als Text ein.',
      addFits: 'Fits dazunehmen', withoutNotes: 'Refits aus deinen Fittings kommen mit, Notizen und Tags nicht.',
      fromFittings: 'Aus deinen Fittings', find: 'Fittings filtern', found: (count: number, all: number) => `${count} von ${all} Fittings. Was angekreuzt ist, bleibt zu sehen.`, withTag: 'Alle mit dem Tag', asText: 'Als Text, auch viele auf einmal (EFT)', asFile: 'Als Datei aus dem Spiel (XML), höchstens 500 KB', add: 'Dazunehmen',
      aboutIt: 'Über die Doktrin', name: 'Name',
      publish: 'Veröffentlichen',
      others: 'Das macht ein Doktrin-Manager oder die Leitung. Bis dahin sehen nur FCs den Entwurf.',
      change: 'Was ist anders?', saveAndPublish: 'Speichern und veröffentlichen',
      visible: { all: 'Danach sichtbar für alle.', fcs: 'Danach sichtbar nur für FCs.' },
      fixed: 'Eine veröffentlichte Version ändert sich nicht mehr.',
    },
    en: {
      title: (name) => `Edit ${name}`,
      draftAfter: (version) => `Draft after version ${version}`,
      stateOf: (version) => `State of version ${version}`,
      view: 'View', save: 'Save draft', refused: 'This did not work:',
      positions: 'Positions and fits',
      columns: { position: 'Position, number and role', fit: 'Fit' },
      note: 'Note', belongsTo: 'Belongs to', order: 'Order', remove: 'Remove', position: 'Position',
      positionNumber: (position) => `Position ${position}`,
      countIn: (position) => `Number in position ${position}, at most ${MAX_COUNT}`,
      roleOf: (position) => `Role of position ${position}`,
      required: 'Required', or: 'or',
      nameOf: (fit) => `Name of ${fit}`,
      about: (fit) => `on ${fit}`,
      andFittings: ', fittings',
      noteOn: (fit) => `Note on ${fit}`,
      renew: 'Fetch again from my fittings',
      fitBelongsTo: (fit) => `${fit} belongs to`,
      ownPosition: 'its own position',
      orderOf: (fit) => `Order of ${fit} in its position`,
      removeFit: (fit) => `Remove ${fit}`,
      refits: (names) => `${names.length === 1 ? 'Refit' : 'Refits'}: ${names.join(', ')}`, withoutRefits: 'without refits', withoutRefitsOf: (fit) => `${fit} without refits`,
      alternatives: `Fits in the same position are alternatives, at most ${MAX_ALTERNATIVES}. The first one counts for fleet and shopping.`,
      empty: 'There is no fit in it yet. Take some from your fittings or paste them as text.',
      addFits: 'Add fits', withoutNotes: 'Refits from your fittings are copied too, notes and tags are not.',
      fromFittings: 'From your fittings', find: 'Filter fittings', found: (count, all) => `${count} of ${all} fittings. What is ticked stays in view.`, withTag: 'All with the tag', asText: 'As text, also many at once (EFT)', asFile: 'As a file from the game (XML), at most 500 KB', add: 'Add',
      aboutIt: 'About the doctrine', name: 'Name',
      publish: 'Publish',
      others: 'A doctrine manager or the lead does this. Until then only FCs see the draft.',
      change: 'What is different?', saveAndPublish: 'Save and publish',
      visible: { all: 'After that everybody can see it.', fcs: 'After that only FCs can see it.' },
      fixed: 'A published version never changes again.',
    },
  });
</script>

<script lang="ts">
  import ShipImage from '../../../../lib/art/ShipImage.svelte';
  import { DOCTRINE_TEXTS, ROLES, roleText, type Role } from '../../../../lib/doctrine/types.ts';
  import { KINDS, type RoomKind } from '../../../../lib/rooms/texts.ts';

  type Fit = { key: string; name: string; note: string; ship: string; shipTypeId: number; refits: string[]; own: string | null };
  type Doctrine = {
    id: string; roomId: string; room: string; kind: RoomKind; name: string; note: string; visibility: 'all' | 'fcs'; revision: number;
    hasDraft: boolean; versions: number[]; right: 'read' | 'fc' | 'manager' | 'lead';
    positions: { role: Role; count: number; required: boolean; fits: Fit[] }[];
  };
  let { data, form }: {
    data: { doctrine: Doctrine | null; fittings: { id: string; name: string; tags: string[] }[]; tags: string[] };
    form: {
      message?: string; published?: boolean; text?: string;
      /** What was entered, when it could not be saved. */
      values?: Record<string, string>;
      refused?: { name: string; reason: string }[];
      incomplete?: { name: string; missing: string }[];
    } | null;
  } = $props();

  /** Every word has to be in the name, the ship or a tag. */
  let wanted = $state('');
  const words = $derived(wanted.toLowerCase().split(/\s+/).filter(Boolean));
  const fits = (one: { name: string; tags: string[] }) => {
    const text = [one.name, ...one.tags].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  /** Only the browser filters. */
  let live = $state(false);
  $effect(() => void (live = true));

  const given = (name: string, stored: string | number) => form?.values?.[name] ?? String(stored);
  /** What is not ticked is not sent. A position that was not there yet stays as it is stored. */
  const ticked = (name: string, stored: boolean, known: string) => (form?.values && known in form.values ? name in form.values : stored);
</script>

<svelte:head>
  <title>{data.doctrine ? TEXTS.title(data.doctrine.name) : DOCTRINE_TEXTS.title} – Fitsune</title>
</svelte:head>

<div class={['top', { bar: data.doctrine }]}>
  <h1>{data.doctrine ? TEXTS.title(data.doctrine.name) : DOCTRINE_TEXTS.title}</h1>
  {#if data.doctrine}
    {const { id, roomId, kind, room, hasDraft, versions } = $derived(data.doctrine)}
    <p>{versions.length === 0 ? DOCTRINE_TEXTS.draft : hasDraft ? TEXTS.draftAfter(versions[0]!) : TEXTS.stateOf(versions[0]!)}</p>
    <p class="links"><a href="/doktrin/{id}">{TEXTS.view}</a> <a href="/gruppen/{roomId}">{KINDS[kind]} {room}</a></p>
    <!-- The first button of the form, so that Enter in a field saves. -->
    <button class="save" form="draft" formaction="?/save">{TEXTS.save}</button>
  {/if}
</div>

<div role="status">
  {#if form?.message}
    <p>{form.message}</p>
    {#if form.incomplete?.length}<ul>{#each form.incomplete as { name, missing }, i (i)}<li><strong>{name}:</strong> {missing}</li>{/each}</ul>{/if}
    {#if form.refused?.length}
      <p>{TEXTS.refused}</p>
      <ul>{#each form.refused as { name, reason }, i (i)}<li><strong>{name}:</strong> {reason}</li>{/each}</ul>
    {/if}
  {/if}
</div>

{#if data.doctrine}
  {const { positions, right, revision, visibility, name, note } = $derived(data.doctrine)}
  <form id="draft" method="post" enctype="multipart/form-data" class="board">
    <input type="hidden" name="revision" value={revision} />
    <section class="card" aria-labelledby="fits">
      <h2 id="fits">{TEXTS.positions}</h2>
      {#if positions.length > 0}
        <table>
          <thead><tr><th scope="col">{TEXTS.columns.position}</th><th scope="col">{TEXTS.columns.fit}</th><th scope="col">{TEXTS.note}</th><th scope="col">{TEXTS.belongsTo}</th><th scope="col">{TEXTS.order}</th><th scope="col">{TEXTS.remove}</th></tr></thead>
          {#each positions as { role, count, required, fits }, index (fits[0]!.key)}
            {const lead = $derived(fits[0]!.key)}
            <tbody>
              {#each fits as fit, place (fit.key)}
                {const note = $derived(given(`note.${fit.key}`, fit.note))}
                <tr>
                  {#if place === 0}
                    <th scope="rowgroup" class="position">
                      <span class="number"><span class="hidden">{TEXTS.position}</span> {index + 1}</span>
                      <input name="count.{lead}" inputmode="numeric" size="3" required value={given(`count.${lead}`, count)} aria-label={TEXTS.countIn(index + 1)} /> ×
                      <select name="role.{lead}" value={given(`role.${lead}`, role)} aria-label={TEXTS.roleOf(index + 1)}>{#each ROLES as one (one)}<option value={one} selected={one === given(`role.${lead}`, role)}>{roleText(one)}</option>{/each}</select>
                      <label><input type="checkbox" name="required.{lead}" checked={ticked(`required.${lead}`, required, `count.${lead}`)} /> {TEXTS.required}<span class="hidden">: {TEXTS.positionNumber(index + 1)}</span></label>
                    </th>
                  {:else}
                    <td class="or">{TEXTS.or}</td>
                  {/if}
                  <td class="fit">
                    <input type="hidden" name="key" value={fit.key} />
                    <input type="hidden" name="was.{fit.key}" value={lead} />
                    <div class="picture"><ShipImage typeId={fit.shipTypeId} name="" size={128} /></div>
                    <strong>{fit.ship}</strong>
                    <input name="name.{fit.key}" required maxlength="200" autocomplete="off" value={given(`name.${fit.key}`, fit.name)} aria-label={TEXTS.nameOf(fit.name)} />
                    {#if fit.refits.length > 0}
                      <p class="refits">{TEXTS.refits(fit.refits)} <label><input type="checkbox" name="norefits.{fit.key}" checked={ticked(`norefits.${fit.key}`, false, `name.${fit.key}`)} aria-label={TEXTS.withoutRefitsOf(fit.name)} /> {TEXTS.withoutRefits}</label></p>
                    {/if}
                  </td>
                  <td class="more">
                    <details>
                      <summary>{note || TEXTS.note}<span class="hidden">{' '}{TEXTS.about(fit.name)}</span>{fit.own && !note ? TEXTS.andFittings : ''}</summary>
                      <textarea name="note.{fit.key}" rows="3" maxlength="500" aria-label={TEXTS.noteOn(fit.name)} value={note}></textarea>
                      {#if fit.own}<button class="quiet" formaction="?/renew" name="renew" value="{fit.key} {fit.own}">{TEXTS.renew}<span class="hidden">: {fit.name}</span></button>{/if}
                    </details>
                  </td>
                  <td>
                    <span class="narrow" aria-hidden="true">{TEXTS.belongsTo}</span>
                    <select name="at.{fit.key}" aria-label={TEXTS.fitBelongsTo(fit.name)}>
                      {#each positions as { fits }, other (other)}
                        <option value={fits[0]!.key} selected={given(`at.${fit.key}`, lead) === fits[0]!.key}>{TEXTS.positionNumber(other + 1)}</option>
                      {/each}
                      {#if place > 0}<option value={fit.key} selected={given(`at.${fit.key}`, lead) === fit.key}>{TEXTS.ownPosition}</option>{/if}
                    </select>
                  </td>
                  <td><span class="narrow" aria-hidden="true">{TEXTS.order}</span><input name="place.{fit.key}" inputmode="numeric" size="2" value={given(`place.${fit.key}`, place + 1)} aria-label={TEXTS.orderOf(fit.name)} /></td>
                  <td><label><span class="narrow" aria-hidden="true">{TEXTS.remove}</span><input type="checkbox" name="gone.{fit.key}" checked={ticked(`gone.${fit.key}`, false, `name.${fit.key}`)} aria-label={TEXTS.removeFit(fit.name)} /></label></td>
                </tr>
              {/each}
            </tbody>
          {/each}
        </table>
        <p>{TEXTS.alternatives}</p>
      {:else}
        <p>{TEXTS.empty}</p>
      {/if}
    </section>

    <div class="side">
      <section class="card" aria-labelledby="add">
        <h2 id="add">{TEXTS.addFits}</h2>
        <p><strong>{DOCTRINE_TEXTS.belongs}</strong> {TEXTS.withoutNotes}</p>
        {#if data.fittings.length > 0}
          <fieldset>
            <legend>{TEXTS.fromFittings}</legend>
            <!-- Enter would save the draft. It has no name, so nothing of it is sent. -->
            {#if live}<input type="search" autocomplete="off" maxlength="100" aria-label={TEXTS.find} placeholder={TEXTS.find} bind:value={wanted} onkeydown={(event) => event.key === 'Enter' && event.preventDefault()} />{/if}
            <ul class="own">
              {#each data.fittings as one (one.id)}<li class={{ out: !fits(one) }}><label><input type="checkbox" name="fit" value={one.id} /> {one.name}</label></li>{/each}
            </ul>
            <p role="status">{words.length > 0 ? TEXTS.found(data.fittings.filter(fits).length, data.fittings.length) : ''}</p>
          </fieldset>
        {/if}
        {#if data.tags.length > 0}
          <label>{TEXTS.withTag} <select name="tag"><option value="">–</option>{#each data.tags as tag (tag)}<option>{tag}</option>{/each}</select></label>
        {/if}
        <label>{TEXTS.asText} <textarea name="text" rows="4" autocomplete="off" value={form?.text ?? form?.values?.text ?? ''}></textarea></label>
        <label>{TEXTS.asFile} <input type="file" name="file" accept=".xml" onchange={({ currentTarget }) => currentTarget.setCustomValidity((currentTarget.files?.[0]?.size ?? 0) > 500_000 ? TEXTS.asFile : '')} /></label>
        <button class="quiet" formaction="?/add">{TEXTS.add}</button>
      </section>

      <section class="card" aria-labelledby="about">
        <h2 id="about">{TEXTS.aboutIt}</h2>
        <label>{TEXTS.name} <input name="name" required maxlength="200" autocomplete="off" value={given('name', name)} /></label>
        <label>{TEXTS.note} <textarea name="note" rows="4" maxlength="5000" value={given('note', note)}></textarea></label>
      </section>

      <section class="card" aria-labelledby="publish">
        <h2 id="publish">{TEXTS.publish}</h2>
        {#if right === 'fc'}
          <p>{TEXTS.others}</p>
        {:else}
          <label>{TEXTS.change} <textarea name="change" rows="2" maxlength="500" value={given('change', '')}></textarea></label>
          <button formaction="?/publish">{TEXTS.saveAndPublish}</button>
          <p>{TEXTS.visible[visibility]} {TEXTS.fixed}</p>
        {/if}
      </section>
    </div>
  </form>
{:else}
  <p>{DOCTRINE_TEXTS.unknown}</p>
{/if}

<style>
  [role='status'] :is(p, ul) {
    margin: 4px 0;
  }

  .board {
    align-items: start;
  }

  @media (min-width: 1200px) {
    .board {
      grid-template-columns: 3fr 1fr;
    }
  }

  @media (min-width: 1600px) {
    .board {
      grid-template-columns: 9fr 4fr;
    }
  }

  .side {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .card {
    display: grid;
    gap: 8px;
    align-content: start;
    line-height: 1.3;
  }

  .card :is(h2, p) {
    margin: 0;
  }

  .card textarea {
    color: var(--cream);
  }

  fieldset {
    min-width: 0;
    padding: 0;
    margin: 0;
    border: 0;
  }

  .own {
    max-height: 240px;
    padding: 0;
    margin: 4px 0;
    overflow-y: auto;
    list-style: none;
    /* Else the boxes lengthen the page. */
    position: relative;
  }

  .own label {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 44px;
    overflow-wrap: anywhere;
  }

  .out:not(:has(:checked)) {
    display: none;
  }

  .side :is(input:not([type='checkbox']), select, textarea),
  .more textarea {
    display: block;
    width: 100%;
  }

  /* Whatever is edited, saving stays in view. */
  .bar {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 4px 0;
    background: var(--wall);
  }

  .save {
    margin-left: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  :is(td, th) {
    padding: 3px 5px;
    text-align: left;
  }

  tbody {
    border-top: 2px solid var(--paper-line);
  }

  .position {
    white-space: nowrap;
  }

  .position > * {
    vertical-align: middle;
  }

  .position label {
    display: inline-flex;
    margin-left: 6px;
  }

  .number {
    display: inline-block;
    min-width: 20px;
  }

  .position input:not([type='checkbox']) {
    width: 60px;
  }

  thead {
    white-space: nowrap;
  }

  .or {
    text-align: right;
  }

  .fit {
    width: 63%;
  }

  .fit strong {
    display: block;
  }

  .fit > input {
    width: calc(100% - 66px);
  }

  .refits {
    font-size: 15px;
    overflow-wrap: anywhere;
  }

  .refits label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    min-height: 44px;
    margin-left: 6px;
  }

  .picture {
    float: left;
    width: 44px;
    margin: 8px 10px 0 0;
  }

  .more {
    width: 12%;
    max-width: 0;
  }

  summary {
    position: relative;
    min-height: 44px;
    padding: 10px 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }

  td label {
    justify-content: center;
    min-width: 44px;
  }

  .quiet {
    padding: 4px 10px;
    color: inherit;
    background: none;
    border-color: currentcolor;
  }

  .quiet:hover {
    text-decoration: underline;
  }

  .narrow {
    display: none;
  }

  /* One line for each fit. */
  @media (min-width: 1600px) {
    .more {
      width: 30%;
    }

    .fit strong {
      display: inline-block;
      width: 120px;
      vertical-align: middle;
    }

    .fit > input {
      width: calc(100% - 190px);
    }

    .picture {
      margin-top: 4px;
    }
  }

  /* No room for columns: each fit is a block of its own, with what the head of the table says at each field. */
  @media (max-width: 899.98px) {
    thead {
      display: none;
    }

    table,
    tbody {
      display: block;
    }

    .narrow {
      display: inline;
      margin-right: 6px;
      font-size: 15px;
    }

    .position {
      white-space: normal;
    }

    tr {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      padding: 4px 0;
    }

    :is(td, th):is(.position, .or, .fit, .more) {
      flex: 1 1 100%;
      width: auto;
      max-width: none;
      text-align: left;
    }
  }

  /* Only the button stays, the name of the doctrine may need three lines. */
  @media (max-width: 699.98px) {
    .bar {
      display: contents;
    }

    .save {
      position: sticky;
      top: 4px;
      z-index: 2;
      display: block;
      margin: 4px 0 8px auto;
    }
  }
</style>

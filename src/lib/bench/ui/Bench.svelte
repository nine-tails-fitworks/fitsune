<!-- The workbench: shows one fit. What the server has calculated stays until the engine of the browser takes over. -->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { beforeNavigate, goto } from '$app/navigation';
  import type { Engine } from '../../sim/engine.browser.ts';
  import { outdatedPart, type Fit } from '../../sim/engine.ts';
  import { skillPlan } from '../../sim/skills.ts';
  import type { FitStats } from '../../sim/stats.ts';
  import { timeText } from '../../clock.svelte.ts';
  import { sendAgain } from '../../forms.ts';
  import { partsOf } from '../../market/parts.ts';
  import { Bench } from '../bench.svelte.ts';
  import { costs } from '../costs.svelte.ts';
  import { addTo } from '../edit.ts';
  import type { LimitKey, Remedy } from '../implants.ts';
  import { isOver } from '../limits.ts';
  import { keepTalk, talkOf } from '../talk.ts';
  import { sourceText, type Clone, type PilotChoice, type Source } from '../pilot.ts';
  import { remember, remembered } from '../remember.ts';
  import { Saving, type Origin } from '../saving.svelte.ts';
  import type { Sheet } from '../sheet.ts';
  import { PANELS, Tabs, type PanelName } from '../tabs.svelte.ts';
  import { importProblem, TEXTS, type Said } from '../texts.ts';
  import AllValues from './AllValues.svelte';
  import CoreValues from './CoreValues.svelte';
  import CostPanel from './Costs.svelte';
  import CostSign from './CostSign.svelte';
  import Damage from './Damage.svelte';
  import Dialog from './Dialog.svelte';
  import Editing from './Editing.svelte';
  import type { Explain } from './explain.ts';
  import Fold from './Fold.svelte';
  import Holds from './Holds.svelte';
  import Icon from './Icon.svelte';
  import Panel from './Panel.svelte';
  import Pilot from './Pilot.svelte';
  import TabList from './TabList.svelte';
  import type { Extra } from './tools.ts';

  let {
    engine,
    fit,
    origin,
    start,
    name,
    characters,
    tails,
    stamp,
    served = null,
    unsaved = $bindable(false),
    extra,
    onleave,
    children,
  }: {
    engine: Engine | null;
    /** A new one starts over with it. Null: the browser cannot read it, or not yet. */
    fit: Fit | null;
    /** Where it comes from and how it is saved. Read when a fit starts, so a new version of it starts nothing over. */
    origin: Origin;
    /** Whose skills and implants it begins with, when the server has not calculated it. */
    start?: PilotChoice | null;
    /** Instead of the name and the ship of the fit. */
    name?: string;
    characters: { id: number; name: string }[];
    tails: number;
    /** Another one when there are new skills or implants. */
    stamp: string;
    /** What the server has calculated for this fit, and the form to ask it for another pilot. */
    served?: {
      read: { stats: FitStats; sheet: Sheet } | null;
      /** Why there is no `read`. */
      problem: string | null;
      choice: PilotChoice;
      clones: Clone[];
      source: Source;
      hint: string | null;
      form: { action: string; version: number | null };
    } | null;
    /** There are changes that the saved version does not have. */
    unsaved?: boolean;
    extra: Extra;
    /** Leads to where the fit has come from. */
    onleave: () => void;
    /** Below the head. */
    children?: Snippet;
  } = $props();

  let bench = $state.raw<Bench | null>(null);
  let saving = $state.raw<Saving | null>(null);
  let broken = $state(false);
  let pilotFailed = $state(false);
  /** Counts what was asked for. An answer to anything but the last one is outdated. */
  let turn = 0;
  // Taken apart, so that the page can load its data again without starting the workbench over.
  const pilot = $derived(served?.choice.pilot ?? start?.pilot ?? 'all5');
  const implants = $derived(served?.choice.implants ?? start?.implants ?? '');
  let chosen = $derived<PilotChoice>({ pilot, implants });
  /** What the form shows. While the skills of a pilot load it is ahead of the values. */
  let picked = $derived<PilotChoice>(bench?.choice ?? chosen);
  let editing = $state<Editing>();
  let damage = $state<Damage>();
  let copies = $state(false);
  let trains = $state(false);
  let asked = $state.raw<Parameters<Explain>[0] | null>(null);
  /** The part somebody looks for something else for. */
  let other = $state.raw<{ typeId: number; only?: { index: number; slot: string } } | null>(null);
  let fills = $state(false);
  /** Whatever says that a limit is exceeded has `data-over`. The first one somebody points at loads the window with the implants, which then looks after all of them. */
  let over = $state.raw<HTMLElement | null>(null);
  /** It did not load and that was said. From then on only a click asks for it, or giving the focus back would open the message again. */
  let refused = false;
  function wantImplants({ target, type }: Event) {
    if (over || !bench || (refused && type !== 'click')) return;
    over = target instanceof Element ? target.closest<HTMLElement>('[data-over]') : null;
  }
  const focusValue = (limit: LimitKey) => void tick().then(() => document.querySelector<HTMLElement>(`[data-limit=${limit}] button`)?.focus({ preventScroll: true }));
  // What says that a limit is exceeded goes when it is kept again. Here, because this runs before the board changes, and also while the window still loads.
  $effect.pre(() => {
    if (!bench) return;
    const { resources } = bench.stats;
    const limit = (document.activeElement as HTMLElement | null)?.dataset['over'] as LimitKey | undefined;
    if (limit && !isOver(resources[limit])) focusValue(limit);
  });
  /** In one step. The button that has opened the window may be gone with the part, and undo brings it back. */
  function swapped(next: Fit, said: Said) {
    [other, fills] = [null, false];
    // The second half of a double click would reach what was behind the window.
    const stop = (event: MouseEvent) => event.detail > 1 && (event.stopPropagation(), event.preventDefault());
    addEventListener('click', stop, true);
    setTimeout(() => removeEventListener('click', stop, true), 1000);
    editing?.replace(next, said);
    void tick().then(() => document.activeElement === document.body && editing?.focusUndo());
  }

  /** Two fits can have the same text, and then `fit` stays the same. */
  const place = $derived(served && `${served.form.action} ${served.form.version}`);

  $effect(() => {
    void [fit, place];
    pilotFailed = false;
    broken = false;
  });
  $effect(() => {
    void place;
    if (!engine || !fit) return;
    const wanted = chosen;
    const before = untrack(() => stamp);
    let gone = false;
    // Later, because an effect takes the errors of what is calculated in a workbench made in it, and nobody could catch them.
    void Promise.resolve().then(async () => {
      if (gone) return;
      try {
        const next = new Bench(engine, fit);
        if (!(await choose(next, wanted))) return;
        // Asked for here, because an error while the page is drawn would take the page away.
        void next.sheet;
        const keeper = new Saving(next, origin, {
          say: (text, seen) => bench === next && editing?.say(text, seen),
          replace: (fit, said) => bench === next && editing?.replace(fit, said),
        });
        bench = next;
        saving = keeper;
        broken = false;
        if (stamp !== before) reloadPilot();
        await tick();
        if (!gone) keeper.opened();
      } catch (error) {
        console.error(error);
        broken = true;
      }
    });
    return () => {
      gone = true;
      turn++;
      saving?.close();
      saving = null;
      bench = null;
      asked = null;
      [other, fills, over] = [null, false, null];
      [copies, trains] = [false, false];
    };
  });

  $effect(() => {
    if (!bench || !saving) return;
    void bench.fit;
    untrack(() => saving?.changed());
  });
  function reloadPilot() {
    bench?.reloadPilot().catch((error: unknown) => console.error(error));
  }
  $effect(() => {
    void stamp;
    untrack(reloadPilot);
  });
  $effect(() => {
    unsaved = saving?.unsaved ?? false;
  });

  /** Whether nothing would be lost now. If something would, `go` waits until somebody has decided. */
  export function mayGo(go: () => void): boolean {
    saving?.flush();
    if (!saving?.homeless) return true;
    saving.leave(go);
    return false;
  }
  beforeNavigate((way) => {
    const { type, to } = way;
    // The link in the header leaves a new fit where it is, and no entry in the history that would not know it.
    if (type === 'link' && location.pathname === '/werkbank' && to?.url.pathname === '/werkbank' && !to.url.search) return way.cancel();
    const go = () => (type === 'popstate' ? history.go(way.delta) : void goto(to!.url));
    if (!way.willUnload) return void (mayGo(go) || way.cancel());
    // Out of the page only the browser can ask, and only when the last change could not be written down.
    saving?.flush();
    if (!saving?.homeless) return;
    way.cancel();
    // Whoever stays can press the same button again.
    sendAgain();
  });
  /** What the pasted text had and the fit has not is closed. */
  export const closedMissing = () => saving?.closed();

  function discard() {
    saving?.discard();
    // Its button is gone, and this one brings the draft back.
    if (saving) void tick().then(() => editing?.focusUndo());
  }

  /** Whether `on` has this choice now. */
  async function choose(on: Bench, choice: PilotChoice): Promise<boolean> {
    const mine = ++turn;
    picked = choice;
    try {
      await on.setPilot(choice);
      if (mine !== turn) return false;
      pilotFailed = false;
      return true;
    } catch (error) {
      if (mine !== turn) return false;
      console.error(error);
      // Without a workbench the page still shows what the server has calculated for its choice.
      picked = bench?.choice ?? { pilot, implants };
      pilotFailed = true;
      return false;
    }
  }

  /** Refused on pasting and saving. A draft is kept all the same, because nothing else has what is in it. */
  const outdated = $derived(bench && saving?.savable ? outdatedPart(bench.fit, bench.sde) : null);
  const shown = $derived(bench ?? served?.read ?? null);
  const hint = $derived.by(() => {
    if (!bench) return served?.hint ?? null;
    const { choice, pilot } = bench;
    const character = characters.find(({ id }) => String(id) === choice.pilot);
    return character && !pilot ? TEXTS.pilot.noData(character.name) : null;
  });
  const tabs = new Tabs(() => (!shown ? ['pilot'] : tabs.works ? ['work', ...PANELS] : PANELS));
  $effect(() => tabs.start());

  /** The adviser works for whoever is logged in. */
  const asks = $derived(characters.length > 0);
  const key = $derived(origin.talk ?? origin.key);
  /** It was opened with a click, so it takes the focus. */
  let called = $state(false);
  // Open again after the page was loaded once more.
  $effect(() => {
    const isOpen = asks && talkOf(key)?.open === true;
    untrack(() => {
      called = false;
      // The talk may only have come along to another place.
      if (!isOpen) tabs.close();
      else if (!tabs.works) tabs.open();
    });
  });
  let tries = $state(0);
  /** The adviser could not be loaded, and the button that has opened it is gone. */
  function unloaded(words: HTMLElement) {
    if (untrack(() => called)) words.focus({ preventScroll: true });
    const again = () => tries++;
    addEventListener('online', again);
    return () => removeEventListener('online', again);
  }
  /** Its own button to close it goes with it. */
  function closeAdviser() {
    openAdviser(false);
    void tick().then(() => [...document.querySelectorAll<HTMLElement>('button.adviser')].find((button) => button.checkVisibility())?.focus());
  }
  function openAdviser(open: boolean) {
    keepTalk({ id: null, ...talkOf(key), key, open });
    called = open;
    if (open) tabs.open();
    else tabs.close();
  }
  let costPanel = $state<CostPanel>();
  $effect(() => costs.start());
  $effect(() => {
    // The implants of the fit itself: those of the pilot are bought already.
    const parts = bench && partsOf(bench.fit, bench.calc, bench.sde);
    untrack(() => costs.show(parts));
  });
  function showCosts() {
    tabs.choose('costs');
    void tick().then(() => costPanel?.focus());
  }
  // It says why the values are not those of the pilot, and must not wait behind another tab.
  $effect(() => {
    if (!pilotFailed && !hint) return;
    const goes = untrack(() => tabs.on) && document.activeElement?.closest('.panel:not(#panel-pilot)');
    tabs.show('pilot');
    if (goes) void tick().then(() => document.getElementById('tab-pilot')?.focus());
  });
  /** What the engine calculates has not come yet, or never will. */
  const waits = $derived(
    broken || (engine && !fit) ? TEXTS.engine.notReadable : pilotFailed ? TEXTS.panels.waitsForPilot : TEXTS.panels.waits,
  );
  const wrong = $derived<PanelName[]>([
    ...(shown && shown.sheet.violations.length > 0 ? (['values'] as const) : []),
    ...(shown?.sheet.holds.some(({ parts }) => parts.some(({ problems }) => problems.length > 0)) ? (['holds'] as const) : []),
  ]);

  /** Null until the page runs: the server does not know what this browser remembers. */
  let hintsOn = $state<boolean | null>(null);
  $effect(() => {
    hintsOn = remembered('hints') !== 'off';
  });
  function switchHints() {
    hintsOn = !hintsOn;
    remember('hints', hintsOn ? 'on' : 'off');
  }
  /** The hint stands where nothing comes after it that it could move: at the slots, or before the part that needs the engine. */
  const beside = new MediaQuery('(min-width: 1000px)');
  let marked = $state.raw<string[]>([]);
  const about = $derived(shown ? { stats: shown.stats, mayRun: bench?.freed ?? shown.sheet.mayRun, gaps: bench && costs.shown ? { count: costs.shown.missing, place: costs.placeName } : undefined } : null);
  /** By the type that needs them. */
  const lacking = $derived.by(() => {
    const types = new Map<number, string[]>();
    for (const { target, rule } of bench?.calc.violations ?? []) {
      if (rule.type !== 'skill' || target.type === 'ship') continue;
      const item = bench!.flown.items[target.index]!;
      const type = target.type === 'charge' ? item.charge!.type_id : item.type_id;
      const name = `${bench!.sde.type(rule.type_id)?.name ?? rule.type_id} ${rule.required}`;
      if (!types.get(type)?.includes(name)) types.set(type, [...(types.get(type) ?? []), name]);
    }
    return types;
  });

  const useFitImplants = async () => bench && choose(bench, { ...picked, implants: 'fit' });
  function wear({ parts }: Remedy) {
    const { fit, sde } = bench!;
    const texts = TEXTS.implants;
    editing?.replace(
      parts.reduce((next, { typeId }) => addTo(next, sde, 'implant', typeId, 1), fit),
      [texts.put(parts.map(({ name }) => name)), texts.gone(parts.flatMap(({ replaces }) => replaces ?? []))],
    );
  }

  const explain = $derived<Explain | null>(bench && ((value) => (asked = value)));
</script>

<!-- On its way out the page may not come to its timers any more. -->
<svelte:window onpointermove={wantImplants} onfocusin={wantImplants} onclick={wantImplants} onpagehide={() => saving?.flush()} onstorage={(event) => saving?.changedElsewhere(event)} />
<svelte:document onvisibilitychange={() => document.hidden && saving?.flush()} />

{#snippet core()}
  {#if shown}
    {const { sheet, stats } = $derived(shown)}
    <CoreValues name={name ?? (bench?.fit.name || sheet.ship.name)} ship={sheet.ship.name} {stats} withoutVolley={sheet.withoutVolley.length > 0} notes={sheet.notes} {explain}>
      <CostSign cost={costs.shown} place={costs.placeName} without={costs.without} rest={costs.useStock && costs.stock !== null} onopen={showCosts} />
    </CoreValues>
  {/if}
{/snippet}
{#snippet notes()}
  {#if saving && (saving.waiting || saving.gone)}{#await import('./Waiting.svelte') then { default: Waiting }}<Waiting {saving} />{:catch}{/await}{/if}
  {#if !shown && name}<h1>{name}</h1>{/if}
  {@render children?.()}
  {#if served?.problem}
    <p>{#if !shown}<strong>{TEXTS.values.missing}</strong> {/if}{served.problem}</p>
  {/if}
  {#if broken || (engine && !fit && shown)}<p role="alert">{TEXTS.engine.notReadable} {served?.read ? TEXTS.engine.fromServer : ''}</p>{/if}
  {#if saving && (saving.outdated || saving.lost.length > 0 || outdated)}
    {const texts = $derived(TEXTS.save)}
    <section class="draft" aria-label={texts.notes}>
      {#if saving.loaded && saving.outdated}<p>{texts.outdated(saving.loaded.base!, saving.version!)} {texts.outdatedMore}</p>{/if}
      {#if outdated}<p role="alert"><strong>{importProblem(outdated)}</strong></p>{/if}
      {#if saving.lost.length > 0}<p><strong>{texts.draftLoses(saving.lost)}</strong> {texts.lostHintHere}</p>{/if}
    </section>
  {/if}
{/snippet}
{#snippet says()}{#await import('./Hints.svelte') then { default: Hints }}<Hints {about} {tails} on={hintsOn === true} onswitch={switchHints} onswitchon={bench && ((index) => editing?.switchOnThere(index))} onfill={bench && (() => (fills = true))} />{:catch}{/await}{/snippet}

<Editing
  bind:this={editing}
  {bench}
  {saving}
  {tabs}
  sheet={shown?.sheet ?? null}
  stats={shown?.stats ?? null}
  {explain}
  {core}
  {notes}
  says={hintsOn !== null && beside.current ? says : null}
  ondiscard={discard}
  onleave={() => (saving ? saving.leave(onleave) : onleave())}
  onfitimplants={useFitImplants}
  onammo={(index) => damage?.showAmmo(index)}
  share={(index) => damage?.shareAt(index) ?? null}
  onother={(typeId, only) => (other = only ? { typeId, only } : { typeId })}
  {marked}
  extra={{ ...extra, adviser: asks ? { open: tabs.works, run: () => openAdviser(!(tabs.works && tabs.sees('work'))) } : undefined, tools: [...(bench ? [{ label: TEXTS.copy.title, icon: 'copy' as const, run: () => (copies = true) }, { label: TEXTS.training.title, icon: 'training' as const, run: () => (trains = true) }] : []), ...extra.tools] }}
>
  {#snippet children(edit)}
    <div class="side">
      <TabList {tabs} {wrong} />
      {#if asks && !tabs.works}
        <button type="button" class={['ask adviser', { gone: !bench }]} aria-expanded="false" onclick={() => openAdviser(true)}><Icon name="adviser" />{TEXTS.panels.adviser}</button>
      {/if}
      {#if bench && tabs.works}
        <Panel name="work" {tabs}>
          {#await (void tries, import('../../advisor/ui/Work.svelte')) then { default: Work }}
            {#key origin.key}<Work {bench} {name} talkKey={key} fitId={origin.version === null ? null : origin.key} place={costs.place} crew={tails} takesFocus={called} onpick={swapped} onclose={closeAdviser} />{/key}
          {:catch}<div class="draft"><p role="alert" tabindex="-1" {@attach unloaded}>{TEXTS.alternatives.notLoaded}</p><button type="button" onclick={() => location.reload()}>{TEXTS.alternatives.reload}</button> <button type="button" onclick={closeAdviser}>{TEXTS.sources.close}</button></div>{/await}
        </Panel>
      {/if}
      <Panel name="pilot" {tabs}>
        <Pilot
          {characters}
          choice={picked}
          clones={(bench ? bench.pilot?.clones : served?.clones) ?? []}
          source={bench ? sourceText(bench.choice, bench.pilot, timeText) : (served?.read ? sourceText(served.choice, served.source, timeText) : null)}
          {hint}
          problem={pilotFailed ? `${TEXTS.pilot.failed} ${bench ? TEXTS.pilot.kept : served?.read ? TEXTS.engine.fromServer : ''}` : null}
          onretry={bench ? null : () => (chosen = { ...chosen })}
          form={served && { action: served.form.action, fields: served.form.version === null ? {} : { version: String(served.form.version) } }}
          live={bench !== null}
          onchoose={(wanted) => (bench ? void choose(bench, wanted) : (chosen = wanted))}
        />
      </Panel>
      <div class={['rest', { runs: tabs.started, folded: shown && tabs.isFolded('values') }]}>
        {#if shown}
          <Fold column="values" {tabs} wrong={wrong.length > 0} />
          <Panel name="values" {tabs}>
            <AllValues sheet={shown.sheet} stats={shown.stats} {explain} plan={bench ? skillPlan(bench.stats.missingSkills, bench.pilot?.skills ?? {}, bench.sde) : []} />
          </Panel>
          <Panel name="holds" {tabs}><Holds sheet={shown.sheet} drones={shown.stats.drones} {edit} /></Panel>
        {/if}
      </div>
      <!-- Last, so that nothing in the workbench moves when it comes. -->
      <div class="late">
        {#if hintsOn !== null && !beside.current && shown}{@render says()}{/if}
        {#if bench && engine}
          <Panel name="costs" {tabs}><CostPanel bind:this={costPanel} {costs} sde={bench.sde} {lacking} onother={(typeId) => (other = { typeId })} onfill={() => (fills = true)} /></Panel>
          <Damage
            bind:this={damage}
            {bench}
            {tabs}
            version={engine.version}
            hasFits={characters.length > 0}
            onload={(indexes, typeId) => editing?.load(indexes, typeId)}
            onchosen={(slots) => (marked = slots)}
          />
        {:else if shown}
          {#each ['costs', 'target', 'ammo'] as const as name (name)}
            <Panel {name} {tabs}><p class="waits">{waits}</p></Panel>
          {/each}
        {/if}
      </div>
    </div>
  {/snippet}
</Editing>
<!-- Loaded when somebody opens them, so that the first visit stays small. -->
{#if bench && over}
  {#await import('./Implants.svelte') then { default: Implants }}
    <Implants {bench} {costs} {explain} first={over} onput={wear} onkept={focusValue} onfitimplants={useFitImplants} />
  {:catch}{@render notLoaded(() => ([over, refused] = [null, true]), TEXTS.implants.title)}{/await}
{/if}
{#if bench && copies}
  {#await import('./Export.svelte') then { default: Export }}
    <Export {bench} name={name ?? (bench.fit.name || bench.sheet.ship.name)} onclose={() => (copies = false)} />
  {:catch}{@render notLoaded(() => (copies = false), TEXTS.copy.title)}{/await}
{/if}
{#if bench && trains}
  {#await import('./Training.svelte') then { default: Training }}
    <Training {bench} pilot={characters.find(({ id }) => String(id) === bench?.choice.pilot)?.name ?? null} title={TEXTS.training.title} onclose={() => (trains = false)} />
  {:catch}{@render notLoaded(() => (trains = false), TEXTS.training.title)}{/await}
{/if}
{#if bench && other}
  {#await import('./Alternatives.svelte') then { default: Alternatives }}
    <Alternatives {bench} {costs} {...other} onpick={swapped} onclose={() => (other = null)} />
  {:catch}{@render notLoaded(() => (other = null))}{/await}
{/if}
{#if bench && fills}
  {#await import('./FillGaps.svelte') then { default: FillGaps }}
    <FillGaps {bench} {costs} onpick={swapped} onclose={() => (fills = false)} />
  {:catch}{@render notLoaded(() => (fills = false))}{/await}
{/if}
{#snippet notLoaded(onclose: () => void, title: string = TEXTS.alternatives.open)}<Dialog {title} {onclose}><p role="alert">{TEXTS.alternatives.notLoaded}</p><button type="button" onclick={() => location.reload()}>{TEXTS.alternatives.reload}</button></Dialog>{/snippet}
{#if bench && asked}
  {#await import('./Sources.svelte') then { default: Sources }}
    <Sources {bench} {...asked} onclose={() => (asked = null)} />
  {:catch}{@render notLoaded(() => (asked = null), asked.label)}{/await}
{/if}

<style>
  /* Below that the bar has no room for it. */
  .ask {
    display: flex;
    gap: 8px;
    align-items: center;
    align-self: start;
    justify-self: start;
    margin-bottom: 6px;
  }

  .gone {
    visibility: hidden;
  }

  @media (min-width: 1800px) {
    .ask {
      display: none;
    }
  }

  .side,
  .rest,
  .late {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    align-content: start;
    min-width: 0;
  }

  /* From 1000 px on one panel beside the slots, chosen by its tab. From 1800 px on there is room for all of them. */
  @media (min-width: 1000px) and (max-width: 1799.98px) {
    .side {
      gap: 0;
    }

    /* Above the tabs and the panel that is shown, which are brought forward, too. */
    .ask {
      order: -3;
    }

    .rest,
    .late {
      display: contents;
    }
  }
  /* The columns are those of Editing.svelte. */
  @media (min-width: 1800px) {
    .side,
    .late {
      display: contents;
    }

    .side :global(#panel-costs) {
      grid-area: 2 / 1;
    }

    .side :global(#panel-pilot) {
      grid-area: 2 / 2;
    }

    .rest {
      grid-area: 1 / 3 / 3;
    }

    .side :global(#panel-target) {
      grid-area: 1 / 4 / 3;
    }

    .side :global(#panel-work) {
      grid-area: 1 / 5 / 3;
    }

    .side :global(:is(#panel-target, #panel-ammo)) {
      /* For the button that folds it. */
      position: relative;
    }

    .side :global(.folded) {
      align-self: stretch;
      align-content: stretch;
    }

    .folded > :global(.panel) {
      display: none;
    }

    /* A line of text gets no longer than is good to read. */
    .side :global(.panel p) {
      max-width: 75ch;
    }

    .side :global(#panel-ammo) {
      grid-area: 1 / 5 / 3;
    }
  }

  @media (scripting: enabled) and (min-width: 1800px) and (min-height: 800px) {
    .rest,
    .side :global(.panel:is(#panel-costs, #panel-pilot, #panel-target, #panel-ammo, #panel-work)) {
      /* What is only read out in it is positioned, and would make the page longer. */
      position: relative;
      max-height: 100%;
      overflow-y: auto;
    }

    /* The tip makes it longer, and nothing may move sideways when the bar comes with it. */
    .side :global(#panel-target) {
      scrollbar-gutter: stable;
    }
  }

  /* Which columns are folded away is only known here. Usually it runs at once, and then nobody sees them go. Not longer, because on a slow line everybody waits for it. */
  @media (scripting: enabled) and (min-width: 1800px) {
    .rest:not(.runs),
    .side :global(.panel:is(#panel-target, #panel-ammo):not(.runs)) {
      /* Nothing moves here, so it also counts for those who want less motion. */
      animation: wait 0.3s !important;
    }
  }

  @keyframes wait {
    from,
    to {
      visibility: hidden;
    }
  }

  .waits {
    display: none;
    margin: 0;
    padding: 10px 12px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  @media (scripting: enabled) and (min-width: 1000px) {
    .waits {
      display: block;
    }
  }

  .draft {
    margin: 0 0 8px;
    padding: 6px 12px;
    background: var(--floor);
    border-left: 5px solid var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  .draft p {
    margin: 0;
  }
</style>

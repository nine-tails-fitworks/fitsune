<!-- The board and everything that changes what is on it. Without a `bench` it only shows what the server has calculated. -->
<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { abyssOf } from '../../sim/abyss.ts';
  import { FITTING_ATTR } from '../../sim/attributes.ts';
  import { calculateFit, FitImportError, type Calculation, type Fit, type State } from '../../sim/engine.ts';
  import type { FitStats } from '../../sim/stats.ts';
  import type { Bench } from '../bench.svelte.ts';
  import { catalogOf, type Part as Found } from '../catalog.ts';
  import { addReady, addTo, copyInto, fillSlots, freeSlots, launchable, launchFighters, loopState, moveDrones, putModule, recallFighters, removeItem, setCharge, setMode, setQuantity, statesOf, switchTo, tubes, type Rack } from '../edit.ts';
  import type * as Facts from '../facts.ts';
  import { number } from '../format.ts';
  import type { Saving } from '../saving.svelte.ts';
  import { AROUND, type Hold, type Part, type Sheet } from '../sheet.ts';
  import { COLUMNS, type Tabs } from '../tabs.svelte.ts';
  import { limitText, stepName, TEXTS, type Said } from '../texts.ts';
  import type { Problem } from './amount.ts';
  import Board from './Board.svelte';
  import Dialog from './Dialog.svelte';
  import type { Edit, Share } from './edit.ts';
  import type { Explain } from './explain.ts';
  import Icon from './Icon.svelte';
  import type PartSearch from './PartSearch.svelte';
  import SaveBar from './SaveBar.svelte';
  import type SlotMenu from './SlotMenu.svelte';
  import type { Entry } from './SlotMenu.svelte';
  import Steps from './Steps.svelte';
  import Tools from './Tools.svelte';
  import type { Extra } from './tools.ts';

  let {
    bench,
    saving,
    tabs,
    sheet,
    stats,
    explain,
    core,
    notes,
    says,
    ondiscard,
    onleave,
    onfitimplants,
    onammo,
    share,
    onother,
    marked,
    extra,
    children,
  }: {
    bench: Bench | null;
    /** Null together with `bench`. */
    saving: Saving | null;
    tabs: Tabs;
    /** Null together with `stats`: there is no board yet. */
    sheet: Sheet | null;
    stats: FitStats | null;
    explain: Explain | null;
    /** Name and core values, in the head. */
    core: Snippet;
    /** Between the head and the board. */
    notes: Snippet;
    /** At the board, null when it stands somewhere else. */
    says: Snippet | null;
    ondiscard: () => void;
    /** Closes the workbench. */
    onleave: () => void;
    onfitimplants: () => Promise<unknown>;
    /** Shows the charges for the module at `index`. */
    onammo: (index: number) => void;
    /** For the module at `index`: only this one or all of its kind. */
    share: (index: number) => Share | null;
    /** Shows what can take the place of a part, only in this slot or everywhere. */
    onother: (typeId: number, only?: { index: number; slot: string }) => void;
    /** The slots a charge would go into, as `slotKey` names them. */
    marked: string[];
    extra: Extra;
    /** Beside the board. */
    children: Snippet<[Edit | null]>;
  } = $props();

  /** A place on the board. In a hold without slots it is the type that says which one, and the state if several have changed. `index` counts in the fit of an open window. `elsewhere`: the change was made at another part of the page, and the focus stays there. */
  type Spot = { place: Rack | 'fighter_tube' | Hold | 'mode'; slot?: number; typeId?: number; state?: State; index?: number; elsewhere?: true | undefined };
  type Menu = Pick<Parameters<typeof SlotMenu>[1], 'title' | 'facts' | 'states' | 'amounts' | 'choices' | 'actions'>;
  /** `replaces`: the index of what makes room for the new part. */
  type Search = { title: string; place: Found['place'] | 'cargo'; withAmount: boolean; replaces?: number; fill?: number; onpick: (part: Found, amount: number, all: boolean) => void };
  type Window = { spot: Spot } & ({ menu: Menu } | { search: Search } | { abyss: number });

  const texts = TEXTS.edit;
  const NOWHERE: Spot = { place: 'mode', elsewhere: true };
  /** Where the change was that has led to a fit, for undo and redo. */
  const spots = new WeakMap<Fit, Spot>();
  let root: HTMLElement;
  /** Where they are a part of the head, else last, for the keyboard too. The server does not know which. Moved and not drawn anew, or a click while the page starts is lost. */
  const wide = new MediaQuery('(min-width: 1000px)', true);
  function inPlace(tools: HTMLElement) {
    const head = tools.parentElement!;
    $effect(() => {
      const to = wide.current ? head : head.parentElement!;
      if (tools.parentElement === to) return;
      // Older browsers close an open menu with it.
      if ('moveBefore' in to) to.moveBefore(tools, null);
      else (to as HTMLElement).append(tools);
    });
    return () => tools.remove();
  }
  /** Room in the head for the way to the comparison. */
  const roomy = new MediaQuery('(min-width: 1200px)', true);
  // All of them belong to one workbench.
  let shown = $derived.by<Window | null>(() => (void bench, null));
  // An object, so that the same words twice are two messages.
  let message = $derived.by<{ text: string; /** What of it is in sight. All of it is read out. */ seen: string }>(() => (void bench, { text: '', seen: '' }));
  let problem = $state.raw<Problem | null>(null);
  let words = $state<HTMLElement>();
  let windowSize = $state.raw({ width: 0, height: 0 });
  /** The head has too little room for its words. */
  let cut = $state(false);
  let readsAll = $state(false);
  const notFitting = $derived(sheet && sheet.violations.length > 0 ? texts.notFitting(sheet.violations) : '');
  $effect(() => {
    void [message, notFitting, saving?.note, windowSize];
    cut = [...(words?.querySelectorAll('p:not(.hidden)') ?? [])].some((p) => p.scrollHeight > p.clientHeight + 2);
  });

  const slotName = (rack: Rack | 'fighter_tube', slot: number) => `${TEXTS.board.slots[rack]} ${slot + 1}`;
  const nameOf = (typeId: number) => bench!.sde.type(typeId)?.name ?? '';
  const many = (amount: number, name: string) => `${number(amount)} × ${name}`;
  /** Where something is in the fit of now. Of several there it is the one that was not in the fit `before`. */
  function indexAt({ place, slot, typeId, state }: Spot, before?: Fit): number {
    const { items } = bench!.fit;
    const there = items.flatMap((item, i) =>
      item.slot.type === place && (slot === undefined ? item.type_id === typeId : 'index' in item.slot && item.slot.index === slot) ? [i] : [],
    );
    const changed = there.filter((i) => !before?.items.includes(items[i]!));
    return changed.find((i) => items[i]!.state === state) ?? changed[0] ?? there[0] ?? -1;
  }

  function show(next: Window) {
    problem = null;
    shown = next;
  }

  /**
   * What is there now, else the empty slot, else where something can be added.
   * Implants that do not count cannot be opened, but there is a button to make them count.
   */
  async function focusOn(spot: Spot, at = spot.index ?? indexAt(spot)) {
    if (spot.place !== 'mode' && !AROUND.some((rack) => rack === spot.place)) tabs.show('holds');
    await tick();
    const places = [...root.querySelectorAll<HTMLElement>(`:is(button, select)[data-place=${spot.place}]`)];
    const index = String(at);
    const place =
      places.find(({ dataset }) => dataset['item'] === index) ??
      places.find(({ dataset }) => spot.slot !== undefined && dataset['slot'] === String(spot.slot)) ??
      places.find(({ dataset }) => !('item' in dataset || 'slot' in dataset)) ??
      places.at(-1) ??
      (spot.place === 'implant' ? root.querySelector<HTMLElement>('.note button') : null);
    (place ?? root.querySelector<HTMLElement>('.tools button'))?.focus();
  }

  /** Changes the fit. `amount` was asked for, up to `most`. `said` gives what has happened, from where in the fit it is now. A problem leaves everything as it was. */
  function change(edit: (fit: Fit) => Fit, spot: Spot, said: Said | ((index: number) => Said), amount?: number, most = 2 ** 32 - 1) {
    const before = bench!.fit;
    try {
      bench!.change(edit(before));
    } catch (error) {
      if (error instanceof RangeError) problem = { text: Number.isNaN(amount) || amount! > most ? texts.badAmount(most) : texts.tooMany, amount: true };
      else {
        const full = error instanceof FitImportError && error.code === 'TOO_LARGE';
        if (!full) console.error(error);
        problem = { text: full ? texts.full : texts.failed, amount: false };
      }
      // The windows show it themselves.
      if (!shown) message = { text: problem.text, seen: problem.text };
      return;
    }
    const index = indexAt(spot, before);
    const all = typeof said === 'function' ? said(index) : said;
    const [done, more] = typeof all === 'string' ? [all, ''] : [all[0], all[1].trim()];
    message = { text: more ? `${done} ${more}` : done, seen: more };
    bench!.name(done);
    spots.set(bench!.fit, spot);
    shown = null;
    if (!spot.elsewhere) void focusOn(spot, index);
  }

  /** Something has happened that is no change of the fit here. */
  export function say(text: string, seen = text) {
    message = { text, seen };
  }

  /** Another fit in one step. An open window belongs to the one before. */
  export function replace(fit: Fit, said: Said) {
    shown = null;
    change(() => fit, NOWHERE, said);
  }

  /** For a button that is gone after it was pressed. */
  export function focusUndo() {
    root.querySelector<HTMLElement>('.tools button')?.focus();
  }

  /** Loads the charge into these modules, null unloads them. */
  export function load(indexes: number[], typeId: number | null) {
    const { type_id, slot } = bench!.fit.items[indexes[0]!]!;
    const [old, ...others] = new Set(indexes.map((index) => bench!.fit.items[index]!.charge?.type_id ?? null));
    if ((old === typeId && others.length === 0) || !('index' in slot)) return;
    const name = typeId === null && others.length > 0 ? TEXTS.ammo.title : nameOf(typeId ?? old!);
    const said = (typeId === null ? TEXTS.ammo.out : TEXTS.ammo.put)(name, TEXTS.ammo.modules(indexes.length, nameOf(type_id), slotName(slot.type as Rack, slot.index)));
    change((fit) => setCharge(fit, indexes, typeId), { place: slot.type as Rack, slot: slot.index, elsewhere: true }, said);
  }

  /** With the keys the focus goes to the place. A button keeps it, so that it can be pressed again. */
  function step(by: 'undo' | 'redo', count: number, byKey = false) {
    const names = (by === 'undo' ? bench?.past : bench?.future) ?? [];
    const last = names[count - 1];
    if (!bench || last === undefined) return;
    const before = bench.fit;
    bench[by](count);
    message = { text: count === 1 ? TEXTS.steps[by].done(last || `${TEXTS.steps.unnamed}.`) : TEXTS.steps[by].doneMany(number(count), stepName(last)), seen: '' };
    const spot = spots.get(by === 'undo' ? before : bench.fit);
    if (byKey && spot && !spot.elsewhere) void focusOn(spot, indexAt(spot, before));
  }

  function onkeydown(event: KeyboardEvent) {
    if (!bench || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    // What is typed in has an undo of its own, and an open window was made for the fit of now.
    if (event.target instanceof Element && event.target.closest('input:not([type=range], [type=checkbox], [type=radio]), textarea, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    event.preventDefault();
    step(key === 'y' || event.shiftKey ? 'redo' : 'undo', 1, true);
  }

  function search(spot: Spot, options: Pick<Search, 'title' | 'place' | 'onpick'> & Partial<Search>) {
    show({ spot, search: { withAmount: false, ...options } });
  }

  /** What an open search adds to. The skills can still arrive while it is open. */
  const target = $derived.by<{ fit: Fit; calc: Calculation } | null>(() => {
    if (!bench || !shown || !('search' in shown)) return null;
    const { replaces } = shown.search;
    if (replaces === undefined) return { fit: bench.flown, calc: bench.calc };
    const fit = removeItem(bench.flown, replaces);
    return { fit, calc: calculateFit(fit) };
  });

  /** With `all` into every slot that is still free, beginning with this one. */
  function put(rack: Rack, slot: number, typeId: number, old?: Part, all = false) {
    const { sde, flown, calc } = bench!;
    const free = all ? freeSlots(flown, calc, sde, rack, typeId) : [];
    const slots = [slot, ...free.filter((other) => other !== slot)].slice(0, Math.max(1, free.length));
    const loaded = bench!.fit.items.filter((item) => item.type_id === typeId && item.slot.type === rack && item.charge);
    const source = new Set(loaded.map(({ charge }) => charge!.type_id)).size > 1 ? loaded[0]!.slot : null;
    change(
      (fit) => (old ? putModule(fit, sde, rack, slot, typeId, old.index) : fillSlots(fit, sde, rack, slots, typeId)),
      { place: rack, slot },
      (index) => {
        const { state, charge } = bench!.fit.items[index]!;
        const name = nameOf(typeId);
        const put = slots.length > 1 ? texts.filled(slots.length, name, TEXTS.board.racks[rack]) : texts.put(name, slotName(rack, slot), old?.name);
        const more =
          (old ? alsoGone(old, charge !== undefined) : charge ? texts.loadedToo(nameOf(charge.type_id), source && 'index' in source ? slotName(rack, source.index) : null) : '');
        if (slots.length > 1) return [put, more + someHeldBack(rack, slots)];
        if (old?.state === 'overload' && state === 'active') return [put, more + texts.noHeat(name)];
        if (state === 'active') return [put, more];
        const why = partAt(index)?.heldBack;
        if (why) return [put, `${more} ${texts.heldBack(state, why)}`];
        return [put, state === 'online' && bench!.calc.items[index]!.max_state !== 'online' ? `${more} ${texts.notActive}` : more];
      },
    );
  }

  /** How many of the modules in these slots the ship does not let run. */
  function someHeldBack(rack: Rack, slots: number[]) {
    const held = bench!.fit.items.flatMap(({ slot }, i) => (slot.type === rack && slots.includes(slot.index) ? (partAt(i)?.heldBack ?? []) : []));
    return held.length > 0 ? texts.someHeldBack(held.length, held[0]!) : '';
  }

  const partAt = (index: number) => bench!.sheet.racks.flatMap(({ slots }) => slots).find(({ part }) => part?.index === index)?.part;

  /** `why` ends the message. */
  function setStateOf(index: number, state: State, elsewhere?: true, why = '') {
    const { items } = bench!.fit;
    const { type_id, slot } = items[index]!;
    if (!('index' in slot)) return;
    const spot = { place: slot.type as Rack, slot: slot.index, index, elsewhere };
    change((fit) => switchTo(fit, bench!.sde, index, state), spot, () => {
      const stopped = bench!.fit.items.findIndex((item, i) => i !== index && item.state !== items[i]!.state);
      return [texts.stateNow(nameOf(type_id), slotName(spot.place, spot.slot), texts.states[state]), why + (stopped < 0 ? '' : texts.madeWay(nameOf(items[stopped]!.type_id)))];
    });
  }

  /** From somewhere else on the page, which keeps the focus. */
  const switchOn = (index: number) => setStateOf(index, 'active', true);
  /** From a button that goes with what it says. */
  export function switchOnThere(index: number) {
    const { slot } = bench!.fit.items[index]!;
    switchOn(index);
    if ('index' in slot) void focusOn({ place: slot.type as Rack, slot: slot.index, index });
  }

  /** From the buttons at the slot, which keep the focus. What the ship refuses is skipped, and the message says why. */
  function turn({ index, name, state }: Part, back: boolean) {
    const { slot, type_id } = bench!.fit.items[index]!;
    if (!('index' in slot)) return;
    const next = loopState(bench!.flown, bench!.calc, bench!.sde, index, back);
    const why = next.refused && limitText(next.refused.allowed, bench!.sde.group(bench!.sde.type(type_id)!.groupId)?.name ?? '', next.refused.limit);
    if (next.state !== state) return setStateOf(index, next.state, true, why ? ` ${why}.` : '');
    const text = `${texts.stays(name, slotName(slot.type as Rack, slot.index), texts.states[state])}${why ? ` ${why}.` : ''}`;
    message = { text, seen: text };
  }

  function replaceIn(rack: Rack, part: Part, slot: number) {
    search({ place: rack, slot, index: part.index }, {
      title: texts.replaceIn(slotName(rack, slot), part.name),
      place: rack,
      replaces: part.index,
      onpick: ({ typeId }) => put(rack, slot, typeId, part),
    });
  }

  function open(rack: Rack | 'fighter_tube', part: Part | null, slot: number, noPlace: boolean) {
    if (rack === 'fighter_tube') return openTube(part, slot);
    if (part) return part.loadable ? onammo(part.index) : replaceIn(rack, part, slot);
    // Every subsystem is another one.
    const fill = rack === 'subsystem' ? 0 : bench!.sheet.racks.find((shown) => shown.rack === rack)!.slots.filter((other) => !other.part).length;
    search({ place: rack, slot }, { title: texts.fillSlot(slotName(rack, slot)), place: rack, fill, onpick: ({ typeId }, _, all) => put(rack, slot, typeId, undefined, all) });
  }

  function more(rack: Rack, part: Part, slot: number, noPlace: boolean) {
    const spot = { place: rack, slot, index: part.index };
    const where = slotName(rack, slot);
    const { index, name, state, loadable, charge, mutated, problems, heldBack } = part;
    const states = statesOf(bench!.flown, bench!.calc, index);
    const free = freeSlots(bench!.flown, bench!.calc, bench!.sde, rack, part.typeId);
    const same = bench!.fit.items.flatMap((item, i) => (item.type_id === part.typeId && item.slot.type === rack ? [i] : []));
    show({
      spot,
      menu: {
        title: `${where}: ${name}`,
        facts: [charge ?? (loadable ? TEXTS.board.noCharge : null), mutated, noPlace ? TEXTS.board.noPlace : null, heldBack, ...problems].filter((fact) => fact !== null),
        states: states.length < 2 ? undefined : states.map((next) => ({
          label: texts.states[next],
          current: next === state,
          run: () => (next === state ? close() : setStateOf(index, next)),
        })),
        actions: [
          ...(loadable
            ? [{ label: TEXTS.ammo.open, run: () => ((shown = null), void tick().then(() => onammo(index))) }]
            : []),
          ...(states.length > 1 && same.length > 1
            ? [{ label: texts.sameState(same.length, texts.states[state]), run: () => change((fit) => same.reduce((all, i) => switchTo(all, bench!.sde, i, state), fit), spot, texts.sameStateNow(same.length, name, texts.states[state])) }]
            : []),
          { label: texts.replace, run: () => replaceIn(rack, part, slot) },
          others(part, where),
          ...abyss(part, spot),
          ...(free.length > 0
            ? [{
                label: texts.copyInto(free.length),
                run: () => change((fit) => copyInto(fit, bench!.sde, index, free), { place: rack, slot: free[0]! }, () => [texts.filled(free.length, name, TEXTS.board.racks[rack]), someHeldBack(rack, free)]),
              }]
            : []),
          removal(part, { place: rack, slot }, where),
        ],
      },
    });
  }

  /** For what is mutated, or can be. */
  function abyss({ typeId, index, mutation }: Part, spot: Spot): Entry[] {
    if (mutation ? !abyssOf(bench!.sde, typeId) : bench!.sde.mutaplasmidsFor(typeId).length === 0) return [];
    return [{ label: mutation ? texts.abyss : texts.mutate, run: () => show({ spot, abyss: index }) }];
  }

  /** What is chosen there changes the fit, and then the focus is where that is said. */
  function others({ typeId, index }: Part, slot?: string): Entry {
    return { label: TEXTS.alternatives.open, run: () => ((shown = null), void tick().then(() => onother(typeId, slot === undefined ? undefined : { index, slot }))) };
  }

  const alsoGone = ({ name, charge, roll }: Part, chargeStays = false) => texts.alsoGone(name, chargeStays ? null : charge, roll !== null);

  function removal(part: Part, spot: Spot, where?: string): Entry {
    const said: Said = [texts.removed(part.name, where), alsoGone(part)];
    return { label: texts.remove, danger: true, run: () => change((fit) => removeItem(fit, part.index), spot, said) };
  }

  function openTube(part: Part | null, slot: number) {
    const { sde, fit } = bench!;
    const spot = { place: 'fighter_tube' as const, slot };
    const where = slotName('fighter_tube', slot);
    if (part) {
      const what = many(part.quantity, part.name);
      const recall = () => change((fit) => recallFighters(fit, part.index), spot, texts.recalled(what, where));
      return show({ spot, menu: { title: `${where}: ${what}`, actions: [{ label: texts.recall, run: recall }, others(part), removal(part, spot, where)] } });
    }
    const searchFighter = () =>
      search(spot, {
        title: texts.launchInto(where),
        place: 'fighter_bay',
        onpick: ({ typeId }) => {
          const inBay = (fit: Fit) => fit.items.findIndex((item) => item.slot.type === 'fighter_bay' && item.type_id === typeId);
          const squadron = sde.type(typeId)?.attributes.get(FITTING_ATTR.fighterSquadronMaxSize) ?? 1;
          launch(slot, (fit) => {
            const stocked = inBay(fit) < 0 ? addTo(fit, sde, 'fighter_bay', typeId, squadron) : fit;
            return launchFighters(stocked, sde, inBay(stocked), slot);
          });
        },
      });
    const docked = fit.items.flatMap((item, index) => (item.slot.type === 'fighter_bay' ? [{ ...item, index }] : []));
    if (docked.length === 0) return searchFighter();
    show({
      spot,
      menu: {
        title: texts.launchInto(where),
        choices: {
          title: texts.inBay,
          entries: docked.map(({ type_id, quantity = 1, index }) => ({
            label: many(quantity, nameOf(type_id)),
            run: () => launch(slot, (fit) => launchFighters(fit, sde, index, slot)),
          })),
        },
        actions: [{ label: texts.otherFighter, run: searchFighter }],
      },
    });
  }

  function launch(slot: number, edit: (fit: Fit) => Fit) {
    const spot = { place: 'fighter_tube' as const, slot };
    change(edit, spot, (index) => {
      const { type_id, quantity = 1 } = bench!.fit.items[index]!;
      return texts.launched(many(quantity, nameOf(type_id)), slotName('fighter_tube', slot));
    });
  }

  const withAmountOf = (hold: Hold): hold is 'drone_bay' | 'fighter_bay' | 'cargo' => hold !== 'implant' && hold !== 'booster';

  function openHold(hold: Hold, part: Part | null) {
    const { sde, fit, flown, calc } = bench!;
    if (!part) {
      const withAmount = withAmountOf(hold);
      return search({ place: hold }, {
        title: texts.add[hold],
        place: hold,
        withAmount,
        onpick: ({ typeId, name }, amount) => add(hold, typeId, name, withAmount ? amount : 1),
      });
    }
    const { index, typeId, name, quantity, state } = part;
    const slot = fit.items[index]!.slot;
    const spot: Spot = { place: hold, typeId, slot: 'index' in slot ? slot.index : undefined };
    const menu: Menu = { title: name, actions: [others(part), ...(hold === 'drone_bay' ? abyss(part, spot) : []), removal(part, spot)] };
    if (withAmountOf(hold)) {
      menu.amounts = [
        {
          label: texts.amount,
          start: quantity,
          button: texts.setAmount,
          run: (amount) =>
            amount === quantity
              ? close()
              : change((fit) => setQuantity(fit, index, amount), spot, () => texts.amountNow(name, number(amount)), amount),
        },
      ];
    }
    if (hold === 'drone_bay') {
      const launched = state === 'active';
      const next = launched ? 'offline' : 'active';
      const start = launched ? quantity : launchable(flown, calc, index);
      menu.amounts!.unshift({
        label: launched ? texts.howManyRecall : texts.howManyLaunch,
        hint: start < quantity ? texts.canLaunch(start) : undefined,
        start,
        button: launched ? texts.recall : texts.launch,
        run: (amount) =>
          change(
            (fit) => moveDrones(fit, index, amount, next),
            { ...spot, state: next },
            () => (launched ? texts.recalled : texts.launched)(many(amount, name)),
            amount,
            quantity,
          ),
      });
    }
    if (hold === 'fighter_bay') {
      menu.choices = {
        title: texts.launchFrom,
        entries: tubes(flown, calc).map((inTube, slot) => ({
          label: slotName('fighter_tube', slot),
          detail: inTube === null ? TEXTS.board.empty : nameOf(flown.items[inTube]!.type_id),
          run: () => launch(slot, (fit) => launchFighters(fit, sde, index, slot)),
        })),
      };
      if (menu.choices.entries.length === 0) delete menu.choices;
    }
    show({ spot: { ...spot, index }, menu });
  }

  function add(hold: Hold, typeId: number, name: string, amount: number) {
    const { sde, flown } = bench!;
    const old = bench!.fit;
    const spot: Spot = { place: hold, typeId };
    const isBay = hold === 'drone_bay' || hold === 'fighter_bay';
    const count = (fit: Fit, running?: true) =>
      fit.items.reduce((sum, { type_id, slot, state, quantity = 1 }) =>
        type_id === typeId && (slot.type === hold || (hold === 'fighter_bay' && slot.type === 'fighter_tube')) && (!running || state === 'active') ? sum + quantity : sum, 0);
    change((fit) => (isBay ? addReady(fit, sde, hold, typeId, amount, flown.character) : addTo(fit, sde, hold, typeId, amount)), spot, (index) => {
      const { fit } = bench!;
      if (withAmountOf(hold)) {
        const started = isBay ? count(fit, true) - count(old, true) : 0;
        return [texts.added[hold](many(amount, name)) + (count(old) === 0 ? '.' : texts.total(number(count(fit)))), started > 0 ? texts.startedToo(number(started)) : ''];
      }
      const { slot } = fit.items[index]!;
      spot.slot = 'index' in slot ? slot.index : undefined;
      const replaced = old.items.find((item) => item.slot.type === hold && 'index' in item.slot && item.slot.index === spot.slot);
      return texts.worn(name, replaced && replaced.type_id !== typeId ? nameOf(replaced.type_id) : undefined);
    }, amount);
  }

  function close() {
    const { spot } = shown!;
    shown = null;
    // The browser gives the focus back, but not to a menu that has made way for the search.
    void tick().then(() => (document.activeElement === document.body ? focusOn(spot) : undefined));
  }

  /** For the overlays at the slots. Loaded with the first fit, so that the first visit stays small, and tried again with each change. */
  let facts = $state.raw<typeof Facts | 'loading' | 'failed'>('loading');
  /** Once it is there it opens within the click: whoever types at once would lose the first letters otherwise. */
  // svelte-ignore non_reactive_update
  let searchWindow: typeof PartSearch | undefined;
  const loadSearch = async () => (searchWindow = (await import('./PartSearch.svelte')).default);
  $effect(() => {
    if (bench?.fit && untrack(() => typeof facts === 'string')) {
      // For the first menu, so that it opens at once.
      import('./SlotMenu.svelte').catch(() => {});
      loadSearch().catch(() => {});
      // Saving has to work also when the connection has gone since.
      import('./Asks.svelte').catch(() => {});
      import('../facts.ts').then((module) => (facts = module), (error: unknown) => {
        console.error(error);
        facts = 'failed';
      });
    }
  });

  /** So long the page may stand still for the heat. */
  const SLICE_MS = 10;
  /** Counts what has been worked out, for the facts that wait for it. */
  let heated = $state(0);

  const edit = $derived<Edit | null>(
    bench && {
      implants: bench.implants,
      open,
      more,
      replace: replaceIn,
      remove: (rack, part, slot) => removal(part, { place: rack, slot }, slotName(rack, slot)).run(),
      turn: (part) => (statesOf(bench.flown, bench.calc, part.index).length > 1 ? (back) => turn(part, back) : null),
      ammo: ({ index }) => onammo(index),
      share: ({ index }) => share(index),
      setRunning: (index, on) => setStateOf(index, on ? 'active' : 'online', true),
      facts: ({ index }) => {
        void heated;
        return typeof facts === 'string' ? facts : [...facts.factsOf(bench.flown, bench.calc, bench.sde, index), ...facts.heatOf(bench.flown, bench.calc, index).lines];
      },
      heat: ({ index }) => {
        if (typeof facts === 'string') return () => {};
        const { heatOf, workOn } = facts;
        const heat = heatOf(bench.flown, bench.calc, index);
        if (!heat.steps) return () => {};
        let timer: ReturnType<typeof setTimeout>;
        const step = () => (workOn(heat, SLICE_MS) ? heated++ : (timer = setTimeout(step)));
        // After the frame with the other values.
        const frame = requestAnimationFrame(() => (timer = setTimeout(step)));
        return () => {
          cancelAnimationFrame(frame);
          clearTimeout(timer);
        };
      },
      openHold,
      setMode: (typeId) => change((fit) => setMode(fit, typeId), { place: 'mode' }, texts.modeNow(nameOf(typeId))),
      useFitImplants: () => void onfitimplants().then(() => focusOn({ place: 'implant' })),
    },
  );
</script>

<svelte:window {onkeydown} onresize={() => (windowSize = { width: innerWidth, height: innerHeight })} />

{#snippet menu(tools: Extra['tools'])}{#if tools.length > 0}<Tools {tools} />{/if}{/snippet}
{#snippet leave()}<button type="button" class="leave" title={texts.leave} aria-label={texts.leave} onclick={onleave}><Icon name="close" /><span class="word">{TEXTS.sources.close}</span></button>{/snippet}
{#snippet tools()}
  {const { compare, adviser } = $derived(extra)}
  <div class="tools" {@attach inPlace}>
    <div class="buttons">
      <!-- Keeps its room without the engine, so that nothing moves when it takes over. -->
      <div class={['buttons', { gone: !bench }]}>
        <Steps way="undo" steps={bench?.past ?? []} ongo={(count) => step('undo', count)} />
        <Steps way="redo" steps={bench?.future ?? []} ongo={(count) => step('redo', count)} />
        <SaveBar {saving} />
        {#if saving?.discards}<button type="button" class="danger" title={TEXTS.save.discard} aria-label={TEXTS.save.discard} onclick={ondiscard}><Icon name="discard" /></button>{/if}
      </div>
      {#if adviser}
        <button type="button" class={['adviser', { gone: !bench }]} aria-expanded={adviser.open} onclick={adviser.run}>
          <Icon name="adviser" />{TEXTS.panels.adviser}
        </button>
      {/if}
      <!-- A narrow bar has no room for it. There it is in the menu. -->
      {#if compare}<a class="button compare" href={compare} title={TEXTS.compare.withOther} aria-label={TEXTS.compare.withOther}><Icon name="compare" /></a>{/if}
      {@render menu(compare && !roomy.current ? [{ label: TEXTS.compare.withOther, icon: 'compare', run: () => void goto(compare) }, ...extra.tools] : extra.tools)}
      {@render leave()}
    </div>
    <div class={['words', { gone: !bench }]} bind:this={words}>
      <div>
        {#if cut}<button type="button" class="more" aria-label={texts.moreLabel} onclick={() => (readsAll = true)}>{texts.more}</button>{/if}
        <div aria-live="polite">
          <!-- Only a new element is read out for sure. -->
          {#key message}<p class="hidden">{message.text}</p>{/key}
          {#if notFitting}<p class="problem" title={notFitting}>{notFitting}</p>{/if}
          {#if message.seen}<p aria-hidden="true" title={message.seen}>{message.seen}</p>{/if}
        </div>
        <!-- Keeps its line while there is nothing to say. -->
        <p class="note" title={saving?.note || undefined}>{saving?.note || '\u00a0'}</p>
      </div>
    </div>
  </div>
{/snippet}

<div class="work" bind:this={root}>
  {#if sheet}
    <div class="head">
      {@render core()}
      {@render tools()}
    </div>
  {:else}
    <!-- Also a fit that cannot be shown can be changed, or left. -->
    <div class="buttons">{@render menu(extra.tools)}{@render leave()}</div>
  {/if}
  <div>{@render notes()}</div>
  <div class={['bench', COLUMNS.filter((column) => tabs.isFolded(column)).map((column) => `no-${column}`)]}>
    {#if sheet && stats}<Board {sheet} {stats} {explain} {edit} {says} {marked} />{/if}
    {@render children(edit)}
  </div>
</div>

{#if readsAll}
  <Dialog title={texts.moreTitle} onclose={() => (readsAll = false)}>
    <div class="all">
      {#each [message.text, notFitting, saving?.note].filter(Boolean) as text, i (i)}<p>{text}</p>{/each}
    </div>
  </Dialog>
{/if}

{#if bench && shown}
  {#if 'menu' in shown}
    {#await import('./SlotMenu.svelte') then { default: SlotMenu }}
      <SlotMenu {...shown.menu} {problem} onclose={close} />
    {:catch}<Dialog title={shown.menu.title} onclose={close}><p role="alert">{TEXTS.alternatives.notLoaded}</p></Dialog>{/await}
  {:else if 'abyss' in shown}
    {const { spot, abyss } = $derived(shown)}
    {#await import('./Abyss.svelte') then { default: Abyss }}
      <Abyss {bench} index={abyss} {problem} onapply={(edit, typeId, said) => change(edit, { ...spot, typeId }, said)} onclose={close} />
    {:catch}<Dialog title={texts.abyss} onclose={close}><p role="alert">{TEXTS.alternatives.notLoaded}</p></Dialog>{/await}
  {:else if target}
    {#await searchWindow ?? loadSearch() then PartSearch}
      <PartSearch {...shown.search} {...target} catalog={catalogOf(bench.sde)} {problem} onclose={close} />
    {:catch}<Dialog title={shown.search.title} onclose={close}><p role="alert">{TEXTS.alternatives.notLoaded}</p></Dialog>{/await}
  {/if}
{/if}

<style>
  /*
   * In a narrow window one below the other: the core values stay at the top, the buttons at the bottom.
   * From 1000 px on both are one slim head.
   */
  .work {
    display: flex;
    flex-direction: column;
  }

  .head {
    display: contents;
  }

  .bench {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    align-items: start;
  }

  /* What gets the focus must not end up below the bar with the buttons. */
  :global(html:has(.tools)) {
    scroll-padding-bottom: 224px;
  }

  /* In sight as long as the workbench is, because the changes are made all over it. */
  .tools {
    position: sticky;
    bottom: 28px;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    /* Also before the page runs. */
    order: 1;
    align-items: center;
    gap: 6px 16px;
    margin: 10px 0;
    padding: 6px 10px;
    background: var(--floor);
    border: 3px solid var(--line);
    border-radius: calc(10px * var(--round));
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .all {
    display: grid;
    gap: 14px;
    padding: 14px 16px 18px;
    overflow-y: auto;
  }

  /* As high as its line. What can be hit is larger and reaches up to the name of the fit, which is no button. */
  .more {
    position: relative;
    flex: none;
    align-self: start;
    min-width: 44px;
    min-height: 0;
    padding: 0 8px;
    font-size: 15px;
    line-height: 1.2;
    border-width: 1px;
  }

  .more::after {
    position: absolute;
    right: -1px;
    bottom: -1px;
    left: -1px;
    height: 44px;
    content: '';
  }

  .buttons > :global(button),
  .button {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    padding: 4px 8px;
    line-height: 1.15;
  }

  /* A link that looks like the buttons beside it. */
  .button {
    min-height: 44px;
    color: var(--ink);
    background: var(--lamp);
    border-radius: calc(8px * var(--round));
  }

  /* There Bench.svelte has it beside or below the board. */
  @media (max-width: 1799.98px) {
    .buttons .adviser {
      display: none;
    }
  }

  /* As in `roomy`. */
  @media (max-width: 1199.98px) {
    .compare {
      display: none;
    }
  }

  .button:hover {
    background: var(--cream);
  }

  .buttons :global(button[aria-disabled='true']) {
    color: var(--muted);
    background: var(--wall);
    border-color: var(--outline);
    border-style: dashed;
    cursor: default;
  }

  .words {
    flex: 1 1 240px;
    min-width: 0;
  }

  p {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
  }

  .words p:empty {
    display: none;
  }

  .problem {
    padding-left: 8px;
    border-left: 5px solid var(--coral);
  }

  .note {
    font-weight: 400;
  }

  .gone {
    visibility: hidden;
  }

  /* The name of the button stays, its word needs the room of others. */
  @media (max-width: 1599.98px) {
    .buttons > :global(button:not(.save) .word) {
      display: none;
    }
  }

  @media (max-width: 1365.98px) {
    .buttons > :global(button .word) {
      display: none;
    }
  }

  /* Without scripts everything in them stands below the workbench. */
  @media (scripting: none) {
    .buttons {
      display: none;
    }
  }

  /* The words need more lines there. */
  @media (max-width: 560px) {
    /* From edge to edge, so that all buttons of a fit that is only looked at have room in one line. */
    .tools {
      margin-inline: -16px;
      border-inline: 0;
      border-radius: 0;
    }

    /* With the one that throws the draft away there is no room for the last one. It goes beside the words. */
    .tools:has(:global(.danger)) :global(.leave) {
      position: absolute;
      right: 10px;
      bottom: 6px;
    }

    .tools:has(:global(.danger)) .words {
      min-height: 44px;
      padding-right: 52px;
    }

    :global(html:has(.tools)) {
      scroll-padding-bottom: 264px;
    }
  }

  /* On a low screen the bar would leave too little of the board. */
  @media (max-height: 640px) {
    :global(html:has(.tools)) {
      scroll-padding-bottom: 32px;
    }

    .tools {
      position: static;
    }
  }

  @media (min-width: 1000px) {
    .work {
      /* How much room there is for the words. */
      --lines: 2;
      --words: 42px;
      /* What the ring may take of the height: the rest is the header of the page, the head, and the edges. */
      --tall: calc(100vh - 224px - var(--words));
      --column: clamp(554px, var(--tall) + 48px, 688px);
    }

    .head {
      position: sticky;
      top: 0;
      z-index: 3;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: 48px var(--words);
      gap: 0 16px;
      margin: -8px -16px 6px;
      padding: 0 16px;
      background: var(--floor);
      border-bottom: 3px solid var(--line);
    }

    .tools {
      display: contents;
    }

    .buttons {
      align-items: center;
    }

    .words {
      grid-column: 1 / -1;
    }

    .words > div,
    .words [aria-live] {
      display: flex;
      gap: 4px 24px;
      min-width: 0;
    }

    .words > div {
      justify-content: space-between;
      padding: 2px 0;
    }

    /* Nothing below may move or be covered. All of it is in the title, and what does not fit also in the panel with the values. */
    .words p {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--lines);
      line-clamp: var(--lines);
    }

    .note {
      flex: none;
      max-width: 40%;
    }

    .bench {
      /* Below 1800 px the corners need more, for what the ship has to offer. */
      grid-template-columns: min(max(var(--column), 590px), 100% - 322px) minmax(0, 1fr);
    }

    :global(html:has(.tools)) {
      scroll-padding-bottom: 32px;
    }
  }

  /* Long names of ships need the room of its word, */
  @media (max-width: 1899.98px) {
    .leave .word {
      display: none;
    }
  }

  /* then some of that between the buttons, */
  @media (min-width: 1200px) and (max-width: 1365.98px) {
    .head {
      column-gap: 10px;
    }

    .buttons {
      gap: 3px;
    }
  }

  /* and here all of it. The words are always two lines high. */
  @media (min-width: 1000px) and (max-width: 1199.98px) {
    .leave {
      position: absolute;
      right: 16px;
      bottom: -1px;
    }

    .words {
      padding-right: 52px;
    }
  }

  /* The width is there, the height is not: what the ship has to offer stands beside the ring, see Board.svelte. */
  @media (min-width: 1200px) and (max-width: 1799.98px) {
    .work {
      --tall: calc(100vh - 194px - var(--words));
    }

    .bench {
      grid-template-columns: min(var(--column) + 272px, 100% - 350px) minmax(0, 1fr);
    }
  }

  @media (min-width: 1200px) and (max-width: 1799.98px) and (max-height: 749.98px) {
    .work {
      --tall: calc(100vh - 176px - var(--words));
      /* The smallest ring whose places still have 44 px. */
      --column: clamp(544px, var(--tall) + 48px, 688px);
    }
  }

  /* All of it at once: below the board the costs and the pilot, beside it values and holds, the target, and the ammunition. */
  @media (min-width: 1800px) {
    .work {
      --lines: 1;
      --words: 24px;
      --tall: calc(100vh - 401px - var(--words));
    }

    .bench {
      --values: minmax(0, 1fr);
      --target: minmax(0, 1fr);
      --ammo: minmax(0, 1fr);
      grid-template-columns: 510px 343px var(--values) var(--target) var(--ammo);
      grid-template-rows: auto minmax(0, 1fr);
    }

    /* A column that is folded away leaves its room to the others, and the last one to the board. */
    .no-values {
      --values: 44px;
    }

    .no-target {
      --target: 44px;
    }

    .no-ammo {
      --ammo: 44px;
    }

    .no-values.no-target.no-ammo {
      grid-template-columns: minmax(510px, 3fr) minmax(343px, 2fr) repeat(3, 44px);
    }

    .bench > :global(:first-child) {
      grid-column: 1 / 3;
    }
  }

  /* What is longer than the window scrolls in its own column, and the page does not. */
  /* Without scripts the page scrolls as a whole. */
  @media (scripting: enabled) and (min-width: 1800px) and (min-height: 800px) {
    .bench {
      height: calc(100vh - 160px);
    }
  }

  @media (min-width: 1200px) and (max-height: 749.98px) {
    .work {
      --lines: 1;
      --words: 19px;
    }

    .head {
      margin-bottom: 0;
    }

    /* Below the ring the board is empty, and that part may lie under the line at the lower edge of the window. */
    .bench {
      margin-bottom: -14px;
    }
  }
</style>

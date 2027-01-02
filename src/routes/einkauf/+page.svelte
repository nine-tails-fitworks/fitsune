<script module lang="ts">
  import { number } from '../../lib/bench/format.ts';
  import { texts } from '../../lib/i18n.ts';
  import type { Reason } from '../../lib/market/price.ts';
  import type { Plan } from '../../lib/market/plan.ts';

  type Variant = keyof ShownPlans['plans'];

  const TEXTS = texts({
    de: {
      title: 'Einkauf',
      toPlaces: 'Handelsplätze und Transportkosten', toPlan: 'Zum Plan', toLists: 'Listen und Hinzufügen', toList: 'Zur Liste',
      unknownPlace: 'Unbekannter Ort',
      // What is done with a list.
      sure: (name: string) => `Die Liste „${name}“ löschen?`, sureForGood: (name: string) => `Die Liste „${name}“ löschen? Das lässt sich nicht rückgängig machen.`, yes: 'Ja, löschen', no: 'Nein, behalten',
      yours: 'Deine Listen', lists: 'Listen', empty: 'leer', bought: 'alles gekauft', parts: (count: number) => `${number(count)} ${count === 1 ? 'Teil' : 'Teile'}`, open: (open: number, all: number) => `noch ${open} von ${all}`,
      add: 'Hinzufügen', target: 'Auf die Liste', newList: 'Neue Liste', newName: 'Name der neuen Liste, wenn du willst', fit: 'Fit', noFit: 'Keiner', count: 'Anzahl',
      worn: 'Mit Implantaten und Boostern (gilt nur für den gewählten Fit)', text: 'Text aus dem Spiel oder EFT',
      delete: 'Liste löschen', listEmpty: 'Die Liste ist leer.', allBought: 'Alles gekauft.', tick: 'Tippe an, was du gekauft hast. Der Plan lässt es dann weg.',
      edit: 'Liste bearbeiten', name: 'Name', rename: 'Umbenennen', save: 'Speichern', quantityOf: (name: string) => `: Menge von ${name}`, remove: 'Entfernen',
      // What is there already.
      have: 'Habe ich schon', at: (place: string) => `, Bauort ${place}`, newerLoads: 'Neuerer Stand lädt', stockFailed: 'Dein Bestand ließ sich nicht laden.', stockLoads: 'Dein Bestand lädt …',
      noStock: 'Für deinen Bestand fehlt die Freigabe oder die Antwort von EVE.', toGrants: 'Zu den Freigaben', notAllNew: 'Nicht alles davon ließ sich neu laden.', stockAgain: 'Bestand neu laden',
      subtract: 'Bestand abziehen', fitted: 'Verbautes zählt mit', eachList: 'Jede Liste rechnet mit deinem ganzen Bestand.', apply: 'Anwenden', haveAll: 'Du hast schon alles, was noch offen ist.',
      // For the game.
      multibuy: 'Für den Mehrfachkauf im Spiel', missing: 'Was noch fehlt', onMarket: 'Was es am Markt gibt', whole: 'Die ganze Liste', contracts: 'Nicht im Text, nur über Verträge:',
      copy: 'Kopieren', asText: 'Als Text', whatAsText: (what: string) => `${what} als Text`,
      copied: (what: string) => `${what} ist kopiert. Füge es im Spiel bei „Mehrfachkauf“ ein.`, notCopied: 'Der Browser erlaubt das Kopieren nicht. Der Text ist markiert, kopiere ihn von Hand.',
      // The plan.
      plan: 'Einkaufsplan', pricesAgain: 'Preise neu laden', pricesLoad: 'Preise laden', noPlaces: 'Du hast keine Handelsplätze.', choosePlaces: 'Wähle welche aus',
      loading: 'Die Preise laden …', failed: 'Die Preise ließen sich nicht laden.', tooMany: 'Das waren zu viele Abfragen in kurzer Zeit. Warte 1 Minute.', asksAgain: 'Fitsune fragt gleich von selbst noch einmal.', again: 'Wird neu gerechnet …',
      forNow: 'Der Plan ist vorläufig:', incomplete: (count: number) => `Für ${number(count)} ${count === 1 ? 'Ort' : 'Orte'} fehlen Preise oder sind abgelaufen, er kann sich ändern.`,
      usedUp: 'Die Abfragen sind gerade aufgebraucht. In spätestens 15 Minuten geht es weiter, lade die Preise dann neu.',
      unpacked: (count: number) => `Für ${number(count)} ${count === 1 ? 'Teil' : 'Teile'} fehlt das Packvolumen, gerechnet ist mit dem größeren unverpackten.`,
      noVolume: (count: number) => `Der Transport von ${number(count)} ${count === 1 ? 'Teil' : 'Teilen'} ist nicht eingerechnet, das Volumen ist unbekannt.`,
      places: 'Handelsplätze in deiner Reihenfolge', haul: (isk: string) => `${isk} ISK je m³`, noHaul: 'ohne Transportkosten', pricesFrom: (time: string) => `, Preise vom ${time}`,
      unknown: (count: number) => `${number(count)} ${count === 1 ? 'Preis' : 'Preise'} unbekannt.`, old: (count: number) => `${number(count)} ${count === 1 ? 'Preis' : 'Preise'} abgelaufen.`, asking: 'EVE wird noch gefragt.',
      why: {
        eve: 'EVE antwortet gerade nicht.',
        limit: 'Die Abfragen sind gerade aufgebraucht.',
        type: 'Für manche Teile kennt Fitsune keinen Markt.',
        access: 'Kein Zugang, darum zählt dieser Ort nicht mit.',
      } satisfies Record<Reason, string>,
      variants: { one: 'Alles an einem Ort', cheapest: 'Am billigsten', local: 'Vor Ort zuerst' } satisfies Record<Variant, string>,
      cheapestKnown: 'Am günstigsten, soweit bekannt', least: 'mindestens ', about: 'etwa ',
      noPrice: 'kein Preis', withoutMissing: ', ohne die fehlenden Teile', withoutOpen: ', ohne die Teile mit offenem Preis',
      goods: (isk: string) => `Waren ${isk} ISK`, transport: (isk: string) => `Transport ${isk} ISK`, stops: (count: number) => `${number(count)} ${count === 1 ? 'Ort' : 'Orte'}`,
      lacks: (count: number) => `${number(count)} ${count === 1 ? 'Teil fehlt' : 'Teile fehlen'}`, unpriced: (count: number) => `${number(count)} ${count === 1 ? 'Teil' : 'Teile'} ohne Preis`, complete: 'alles zu haben',
      missingThere: 'Fehlt dort:', nowhere: 'Nirgends zu haben:', onlyContracts: 'Nur über Verträge:', notEverywhere: 'Preis nicht überall bekannt:', volumeUnknown: 'Volumen unbekannt, darum ohne Transport:',
      purchase: (place: string) => `Der Einkauf in ${place}`,
    },
    en: {
      title: 'Shopping',
      toPlaces: 'Trading places and transport costs', toPlan: 'To the plan', toLists: 'Lists and adding', toList: 'To the list',
      unknownPlace: 'Unknown place',
      sure: (name) => `Delete the list “${name}”?`, sureForGood: (name) => `Delete the list “${name}”? This cannot be undone.`, yes: 'Yes, delete', no: 'No, keep it',
      yours: 'Your lists', lists: 'Lists', empty: 'empty', bought: 'all bought', parts: (count) => `${number(count)} ${count === 1 ? 'part' : 'parts'}`, open: (open, all) => `${open} of ${all} left`,
      add: 'Add', target: 'To the list', newList: 'New list', newName: 'Name of the new list, if you like', fit: 'Fit', noFit: 'None', count: 'Quantity',
      worn: 'With implants and boosters (only for the chosen fit)', text: 'Text from the game or EFT',
      delete: 'Delete list', listEmpty: 'The list is empty.', allBought: 'All bought.', tick: 'Tap what you have bought. The plan then leaves it out.',
      edit: 'Edit list', name: 'Name', rename: 'Rename', save: 'Save', quantityOf: (name) => `: quantity of ${name}`, remove: 'Remove',
      have: 'What I already have', at: (place) => `, build site ${place}`, newerLoads: 'Loading newer data', stockFailed: 'Your assets could not be loaded.', stockLoads: 'Loading your assets …',
      noStock: 'The permission for your assets or the answer from EVE is missing.', toGrants: 'To the permissions', notAllNew: 'Not all of it could be loaded again.', stockAgain: 'Load assets again',
      subtract: 'Subtract what I own', fitted: 'Count fitted items', eachList: 'Every list counts with all of your assets.', apply: 'Apply', haveAll: 'You already have everything that is still open.',
      multibuy: 'For the multibuy in the game', missing: 'What is still missing', onMarket: 'What the market has', whole: 'The whole list', contracts: 'Not in the text, only in contracts:',
      copy: 'Copy', asText: 'As text', whatAsText: (what) => `${what} as text`,
      copied: (what) => `Copied: ${what}. Paste it into “Multibuy” in the game.`, notCopied: 'The browser does not allow copying. The text is selected, copy it by hand.',
      plan: 'Shopping plan', pricesAgain: 'Load prices again', pricesLoad: 'Load prices', noPlaces: 'You have no trading places.', choosePlaces: 'Choose some',
      loading: 'Loading prices …', failed: 'The prices could not be loaded.', tooMany: 'Those were too many requests in a short time. Wait 1 minute.', asksAgain: 'Fitsune will ask again by itself in a moment.', again: 'Calculating again …',
      forNow: 'The plan is provisional:', incomplete: (count) => `Prices for ${number(count)} ${count === 1 ? 'place' : 'places'} are missing or out of date, so it can change.`,
      usedUp: 'The requests are used up right now. It goes on in 15 minutes at the latest, load the prices again then.',
      unpacked: (count) => `The packaged volume of ${number(count)} ${count === 1 ? 'part' : 'parts'} is missing, so the larger assembled volume is used.`,
      noVolume: (count) => `The transport of ${number(count)} ${count === 1 ? 'part' : 'parts'} is not included, the volume is unknown.`,
      places: 'Trading places in your order', haul: (isk) => `${isk} ISK per m³`, noHaul: 'no transport costs', pricesFrom: (time) => `, prices from ${time}`,
      unknown: (count) => `${number(count)} ${count === 1 ? 'price' : 'prices'} unknown.`, old: (count) => `${number(count)} ${count === 1 ? 'price' : 'prices'} out of date.`, asking: 'Still asking EVE.',
      why: {
        eve: 'EVE is not answering right now.',
        limit: 'The requests are used up right now.',
        type: 'Fitsune knows no market for some parts.',
        access: 'No access, so this place does not count.',
      },
      variants: { one: 'Everything in one place', cheapest: 'Cheapest', local: 'Local first' },
      cheapestKnown: 'Cheapest, as far as known', least: 'at least ', about: 'about ',
      noPrice: 'no price', withoutMissing: ', without the missing parts', withoutOpen: ', without the parts whose price is open',
      goods: (isk) => `Goods ${isk} ISK`, transport: (isk) => `Transport ${isk} ISK`, stops: (count) => `${number(count)} ${count === 1 ? 'place' : 'places'}`,
      lacks: (count) => `${number(count)} ${count === 1 ? 'part' : 'parts'} missing`, unpriced: (count) => `${number(count)} ${count === 1 ? 'part' : 'parts'} without a price`, complete: 'everything available',
      missingThere: 'Missing there:', nowhere: 'Not available anywhere:', onlyContracts: 'Only in contracts:', notEverywhere: 'Price not known everywhere:', volumeUnknown: 'Volume unknown, so without transport:',
      purchase: (place) => `The purchase in ${place}`,
    },
  });
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { SubmitFunction } from '$app/forms';
  import { copyText } from '../../lib/copy.ts';
  import { enhance } from '../../lib/forms.ts';
  import { isk, iskShort, localTime } from '../../lib/bench/format.ts';
  import { timeText } from '../../lib/clock.svelte.ts';
  import Items from '../../lib/market/Items.svelte';
  import { writeMultibuy } from '../../lib/market/list-text.ts';
  import { page } from '$app/state';
  import { OwnStockLoader } from '../../lib/market/own-stock.svelte.ts';
  import { leftToBuy, stock, type OwnStock } from '../../lib/market/stock.ts';
  import { ageText, countText, haveText, loadingText, placeText, withoutText } from '../../lib/market/stock-text.ts';
  import type { Need } from '../../lib/market/loader.ts';
  import { UNNAMED } from '../../lib/market/type-names.ts';
  import { AGAIN_MS } from '../../lib/market/price.ts';
  import type { ShownPlans } from '../../lib/market/shown-plans.ts';
  import type { ListEntry, ListItem } from '../../lib/server/lists.ts';

  let { data, form }: {
    data: {
      lists: ListEntry[];
      list: { id: string; name: string; items: (ListItem & { name: string; isShip: boolean; /** Without a market: others sell it in contracts only. */ contracts: boolean })[] } | null;
      places: { id: string; name: string; short: string; iskPerM3: number }[];
      fits: { id: string; name: string }[];
      plans: ShownPlans | null;
      own: OwnStock | null;
      /** From the address. */
      use: { stock: boolean; fitted: boolean };
    };
    form: { message: string; text?: string; saved?: string; sure?: { id: string; name: string } } | null;
  } = $props();

  /** After a change this long nothing else has to happen. */
  const REST_MS = 600;
  const VARIANTS = ['one', 'cheapest', 'local'] as const;

  const list = $derived(data.list);
  const open = $derived(list?.items.filter(({ done }) => !done) ?? []);
  const names = $derived(new Map(list?.items.map(({ type, name }) => [type, name])));
  const loader = new OwnStockLoader();
  $effect(() => {
    const [needs, stamp] = [list?.items ?? [], String(page.data['stamp'] ?? '')];
    untrack(() => loader.want(needs, stamp));
  });
  $effect(() => () => loader.clear());
  /** The stored one until the browser has asked itself for all of this list. */
  const answered = $derived((list?.items ?? []).every(({ type }) => loader.has(type)));
  const own = $derived(answered ? loader.known : data.own);
  /** What a fit is put into, as in the workbench. With several nobody knows which. */
  const hull = $derived.by(() => {
    const ships = list?.items.filter(({ isShip }) => isShip) ?? [];
    return ships.length === 1 ? ships[0]!.type : null;
  });
  /** Of what is ticked off too, so that no line changes its height with a tick. */
  const all = $derived(own?.at && list ? stock(own.assets, list.items, { hull, fitted: data.use.fitted }) : null);
  const haves = $derived(new Map(all?.parts.map((have) => [have.type, have])));
  const mine = $derived(all && { at: all.at, parts: open.map(({ type }) => haves.get(type)!) });
  const left = $derived(data.use.stock && mine ? leftToBuy(mine.parts) : open);
  const inContracts = $derived(new Set(list?.items.flatMap(({ type, contracts }) => (contracts ? type : []))));
  /** The game cannot buy anything else in its window. */
  const onMarket = $derived(left.filter(({ type }) => !inContracts.has(type)));
  const others = $derived(left.filter(({ type }) => inContracts.has(type)));
  /** Goes along with everything that comes back to this list. */
  const kept = $derived(`${data.use.stock ? '&bestand=ab' : ''}${data.use.fitted ? '&verbaut=mit' : ''}`);
  /** Everything the plan depends on. A text, so that loading the same again asks for nothing. */
  const key = $derived(list ? JSON.stringify([list.id, left.map(({ type, quantity }) => [type, quantity]), data.places.map(({ id, iskPerM3 }) => [id, iskPerM3])]) : '');

  /** Only the browser loads by itself. */
  let live = $state(false);
  /** For the age of the stock. */
  let now = $state(Date.now());
  $effect(() => {
    const clock = setInterval(() => (now = Date.now()), 20_000);
    return () => clearInterval(clock);
  });
  $effect(() => void (live = true));
  let loaded = $state.raw<{ list: string; key: string; plans: ShownPlans } | null>(null);
  const known = $derived(loaded && loaded.list === list?.id ? loaded : null);
  const shown = $derived(known?.plans ?? data.plans);
  const stale = $derived(known !== null && known.key !== key);
  let phase = $state<'loading' | 'waiting' | 'done'>('loading');
  let problem = $state('');
  /** Counts the clicks on the button that asks again. */
  let asked = $state(0);

  $effect(() => {
    const [wanted, id] = [key, untrack(() => list?.id)];
    void asked;
    if (!id || untrack(() => left.length === 0)) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (tries: number) => {
      phase = 'loading';
      let answer: ShownPlans | null = null;
      let said = TEXTS.failed;
      try {
        const response = await fetch(`/einkauf/${id}/plan${untrack(() => kept).replace('&', '?')}`, { signal: stop.signal, redirect: 'error' });
        if (response.ok) answer = (await response.json()) as ShownPlans;
        else if (response.status === 429) said = TEXTS.tooMany;
      } catch {
        // Says so below.
      }
      if (stop.signal.aborted) return;
      problem = answer ? '' : said;
      if (answer) loaded = { list: id, key: wanted, plans: answer };
      const again = !answer || answer.pending ? AGAIN_MS[tries] : undefined;
      phase = again === undefined ? 'done' : 'waiting';
      if (again !== undefined) timer = setTimeout(() => load(tries + 1), again);
    };
    // Whoever ticks off one thing after another does not ask each time.
    timer = setTimeout(() => load(0), untrack(() => known) ? REST_MS : 0);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  });

  const reachable = $derived(shown?.places.filter(({ why }) => why !== 'access') ?? []);
  /** What has no market here will not get one by asking again. */
  const incomplete = $derived(reachable.filter(({ unknown, old, why }) => old > 0 || (unknown > 0 && why !== 'type')).length);
  const hauls = $derived(reachable.map(({ id }) => data.places.find((place) => place.id === id)?.iskPerM3 ?? 0));
  /** A haul that is in no plan could make another place the cheapest one, unless all of them cost the same. */
  const unsure = $derived((shown?.noVolume.length ?? 0) > 0 && new Set(hauls).size > 1);
  const isUnpacked = (plan: Plan) => plan.stops.some(({ items }) => items.some(({ type }) => shown!.unpacked.includes(type)));
  const shortOf = (place: string) => data.places.find(({ id }) => id === place)?.short ?? TEXTS.unknownPlace;
  const listed = (types: number[]) => types.map((type) => names.get(type) ?? UNNAMED.type(type)).join(', ');
  const counted = (needs: Need[]) => needs.map(({ type, quantity }) => `${number(quantity)} × ${names.get(type) ?? UNNAMED.type(type)}`).join(', ');
  const cubic = (volume: number) => `${number(volume, volume < 100 && !Number.isInteger(volume) ? 2 : 0)} m³`;
  const multibuy = (needs: Need[]) => writeMultibuy(needs.map(({ type, quantity }) => ({ name: names.get(type) ?? UNNAMED.type(type), quantity })));
  const hasGaps = (plan: Plan) => plan.missing.length + plan.unknown.length > 0;
  /** `is`: a haul is not in it. `about`: calculated with something that is too much. Gaps are neither: the total says that they are not in it. */
  const least = (is: boolean, about = false) => (about ? TEXTS.about : is ? TEXTS.least : '');
  function titleOf(variant: Variant, plan: Plan): string {
    const title = TEXTS.variants[variant];
    if (variant === 'cheapest') return unsure ? TEXTS.cheapestKnown : title;
    const place = variant === 'one' ? plan.stops[0]?.place : reachable[0]?.id;
    return place ? `${title}: ${shortOf(place)}` : title;
  }

  /** Without a new page, so that the focus stays on the button. */
  const inPlace: SubmitFunction = () => async ({ update }) => {
    const focused = document.activeElement;
    await update({ reset: false });
    if (!(focused instanceof HTMLElement)) return;
    // The button of an item that has been removed is gone.
    (focused.isConnected ? focused : editing)?.focus({ preventScroll: true });
  };
  let editing = $state<HTMLElement>();
  /** Counts what went onto a list. Each time the form starts anew: what is left in it would be added twice. */
  let added = $state(0);
  const adding: SubmitFunction = ({ formData }) => {
    // A list without a name gets the time, and only the browser knows the one of the player.
    formData.set('now', localTime(new Date()));
    return async ({ result, update }) => {
      await update({ reset: false });
      if (result.type === 'redirect' || result.type === 'success') added++;
    };
  };
  /** Asks before a list goes. Without scripts the page asks. */
  const really: SubmitFunction = ({ cancel, formData }) => {
    if (confirm(TEXTS.sure(list!.name))) formData.set('sure', 'yes');
    else cancel();
  };

  let copied = $state({ text: '' });
  async function copy(event: MouseEvent, text: string, what: string) {
    const fold = (event.currentTarget as HTMLElement).parentElement!.querySelector('details')!;
    if (await copyText(text)) {
      copied = { text: TEXTS.copied(what) };
    } else {
      fold.open = true;
      fold.querySelector('textarea')!.select();
      copied = { text: TEXTS.notCopied };
    }
  }
</script>

<svelte:head>
  <title>{TEXTS.title} – Fitsune</title>
</svelte:head>

{#snippet exported(needs: Need[], what: string)}
  <div class="export">
    {#if live}<button type="button" onclick={(event) => copy(event, multibuy(needs), what)}>{TEXTS.copy}<span class="hidden">: {what}</span></button>{/if}
    <details>
      <summary>{TEXTS.asText}<span class="hidden">: {what}</span></summary>
      <textarea readonly rows="4" autocomplete="off" aria-label={TEXTS.whatAsText(what)} value={multibuy(needs)}></textarea>
    </details>
  </div>
{/snippet}

<div class="top links">
  <h1>{TEXTS.title}</h1>
  <a href="/einkauf/plaetze">{TEXTS.toPlaces}</a>
  {#if list}<span class="jump links">{#if left.length > 0}<a href="#plan">{TEXTS.toPlan}</a> {/if}<a href="#listen">{TEXTS.toLists}</a></span>{/if}
</div>

<div role="status">
  {#if form?.message}
    <p class="links">{form.message}{#if form.saved && form.saved !== list?.id}&nbsp;<a href="/einkauf?liste={form.saved}">{TEXTS.toList}</a>{/if}</p>
  {/if}
  {#if form?.sure}
    <form method="post" action="?liste={form.sure.id}{kept}&/delete" class="sure" {@attach enhance(inPlace)}>
      <p>{TEXTS.sureForGood(form.sure.name)}</p>
      <input type="hidden" name="list" value={form.sure.id} />
      <button class="danger" name="sure" value="yes">{TEXTS.yes}</button>
      <span class="links"><a href="/einkauf?liste={form.sure.id}{kept}">{TEXTS.no}</a></span>
    </form>
  {/if}
  {#key copied}{#if copied.text}<p>{copied.text}</p>{/if}{/key}
</div>

<div class={['columns', { empty: !list }]}>
  <div class="side" id="listen">
    {#if data.lists.length > 0}
      <nav aria-label={TEXTS.yours}>
        <h2>{TEXTS.lists}</h2>
        <ul>
          {#each data.lists as { id, name, count, open } (id)}
            <li>
              <a href="/einkauf?liste={id}" aria-current={id === list?.id ? 'page' : undefined}>
                <span>{name}</span>
                <small>{count === 0 ? TEXTS.empty : open === 0 ? TEXTS.bought : open === count ? TEXTS.parts(count) : TEXTS.open(open, count)}</small>
              </a>
            </li>
          {/each}
        </ul>
      </nav>
    {/if}

    <section aria-labelledby="add">
      <h2 id="add">{TEXTS.add}</h2>
      {#key `${list?.id} ${added}`}
        <form method="post" action="{list ? `?liste=${list.id}${kept}&` : '?'}/add" class="add" {@attach enhance(adding)}>
          {#if data.lists.length > 0}
            <label>{TEXTS.target}
              <select name="target">
                <option value="">{TEXTS.newList}</option>
                {#each data.lists as { id, name } (id)}<option value={id} selected={id === (form?.saved ?? list?.id)}>{name}</option>{/each}
              </select>
            </label>
          {/if}
          <label class="new">{TEXTS.newName} <input name="name" maxlength="100" autocomplete="off" /></label>
          {#if data.fits.length > 0}
            <div class="fit">
              <label>{TEXTS.fit}
                <select name="fit">
                  <option value="">{TEXTS.noFit}</option>
                  {#each data.fits as { id, name } (id)}<option value={id}>{name}</option>{/each}
                </select>
              </label>
              <label>{TEXTS.count} <input name="count" inputmode="numeric" maxlength="4" autocomplete="off" value="1" /></label>
            </div>
            <label><input type="checkbox" name="worn" />{TEXTS.worn}</label>
          {/if}
          <label>{TEXTS.text}
            <textarea name="text" rows="2" maxlength="65536" autocomplete="off" placeholder="Warrior II 5" value={form?.text ?? ''}></textarea>
          </label>
          <button>{TEXTS.add}</button>
        </form>
      {/key}
    </section>
  </div>

  {#if list}
    <section aria-labelledby="list" class="list">
      <div class="head">
        <h2 id="list">{list.name}</h2>
        <form method="post" action="?liste={list.id}{kept}&/delete" {@attach enhance(really)}>
          <input type="hidden" name="list" value={list.id} />
          <button class="danger">{TEXTS.delete}</button>
        </form>
      </div>
      <p>{list.items.length === 0 ? TEXTS.listEmpty : open.length === 0 ? TEXTS.allBought : TEXTS.tick}</p>
      <form method="post" action="?liste={list.id}{kept}&/tick" {@attach enhance(inPlace)}>
        <input type="hidden" name="list" value={list.id} />
        <ul class="items">
          {#each list.items as { type, name, quantity, done } (type)}
            <li>
              <button name="item" value="{type}:{!done}" aria-pressed={done} class={{ done }}>
                <span class="box" aria-hidden="true">{done ? '✓' : ''}</span>
                <span class="name">{number(quantity)} × {name}{#if own && haves.has(type)}{const text = $derived(haveText(haves.get(type)!, own))}{#if text}<small>{text}</small>{/if}{/if}</span>
                <!-- Nothing comes or goes with the tick: a line could wrap, and the next click would hit another item. -->
              </button>
            </li>
          {/each}
        </ul>
      </form>
      {#if open.length > 0}
        <h3>{TEXTS.have}</h3>
        <p class="links">
          {#if mine && own?.at}
            {countText(mine.parts)}{#if mine.at}{TEXTS.at(placeText(own, mine.at))}{/if}. <small>{[ageText(own.at, now), ...(live && !answered && !loader.ended ? [TEXTS.newerLoads] : [loadingText(own), withoutText(own)])].filter(Boolean).join('. ')}</small>
          {:else if loader.failed}{TEXTS.stockFailed}
          {:else if live && !loader.ended && (!answered || own?.pending)}{TEXTS.stockLoads}
          {:else}{TEXTS.noStock} <a href="/crew">{TEXTS.toGrants}</a>{/if}
          {#if loader.ended}{#if mine}{TEXTS.notAllNew}{' '}{/if}<button type="button" onclick={() => loader.retry()}>{TEXTS.stockAgain}</button>{/if}
        </p>
        {#if mine}
          <form method="get" action="/einkauf" class="use" data-sveltekit-reset="false" data-sveltekit-replacestate onchange={(event) => event.currentTarget.requestSubmit()}>
            <input type="hidden" name="liste" value={list.id} />
            <label><input type="checkbox" name="bestand" value="ab" checked={data.use.stock} />{TEXTS.subtract}</label>
            <label><input type="checkbox" name="verbaut" value="mit" checked={data.use.fitted} />{TEXTS.fitted}</label>
            <small>{TEXTS.eachList}</small>
            <noscript><button>{TEXTS.apply}</button></noscript>
          </form>
        {/if}
        {#if left.length > 0}
          <h3>{TEXTS.multibuy}</h3>
          {#if onMarket.length > 0}{@render exported(onMarket, data.use.stock ? TEXTS.missing : others.length > 0 ? TEXTS.onMarket : TEXTS.whole)}{/if}
          {#if others.length > 0}<p><strong>{TEXTS.contracts}</strong> {counted(others)}</p>{/if}
        {:else}
          <p>{TEXTS.haveAll}</p>
        {/if}
      {/if}
      <details class="fold edit">
        <summary bind:this={editing}>{TEXTS.edit}</summary>
        <form method="post" action="?liste={list.id}{kept}&/rename" {@attach enhance(inPlace)}>
          <input type="hidden" name="list" value={list.id} />
          <label for="rename">{TEXTS.name}</label>
          <input id="rename" name="name" maxlength="100" autocomplete="off" required value={list.name} />
          <button>{TEXTS.rename}</button>
        </form>
        <ul>
          {#each list.items as { type, name, quantity } (type)}
            <li>
              <form method="post" action="?liste={list.id}{kept}&/quantity" {@attach enhance(inPlace)}>
                <input type="hidden" name="list" value={list.id} />
                <input type="hidden" name="type" value={type} />
                <label for="quantity-{type}">{name}</label>
                <input id="quantity-{type}" name="quantity" inputmode="numeric" maxlength="13" autocomplete="off" required value={quantity} />
                <button>{TEXTS.save}<span class="hidden">{TEXTS.quantityOf(name)}</span></button>
                <button class="danger" formaction="?liste={list.id}{kept}&/remove" formnovalidate>{TEXTS.remove}<span class="hidden">: {name}</span></button>
              </form>
            </li>
          {/each}
        </ul>
      </details>
    </section>

    {#if left.length > 0}
      <section aria-labelledby="plan" class="plan" aria-busy={live && (phase === 'loading' || stale)}>
        <div class="head">
          <h2 id="plan">{TEXTS.plan}</h2>
          {#if live}
            <button type="button" disabled={phase === 'loading'} onclick={() => asked++}>{TEXTS.pricesAgain}</button>
          {:else}
            <noscript>
              <form method="get" action="/einkauf">
                <input type="hidden" name="liste" value={list.id} />
                {#if data.use.stock}<input type="hidden" name="bestand" value="ab" />{/if}
                {#if data.use.fitted}<input type="hidden" name="verbaut" value="mit" />{/if}
                <button name="preise" value="1">{shown ? TEXTS.pricesAgain : TEXTS.pricesLoad}</button>
              </form>
            </noscript>
          {/if}
        </div>
        {#if data.places.length === 0}
          <p>{TEXTS.noPlaces} <a href="/einkauf/plaetze">{TEXTS.choosePlaces}</a>.</p>
        {:else}
          <p role="status">
            {#if live && !shown && !problem}{TEXTS.loading}
            {:else if problem}{problem}{#if phase === 'waiting'} {TEXTS.asksAgain}{/if}
            {:else if stale}{TEXTS.again}
            {:else if incomplete > 0}
              <strong>{TEXTS.forNow}</strong> {TEXTS.incomplete(incomplete)}{#if phase === 'waiting'} {TEXTS.asksAgain}{/if}
            {/if}
          </p>
          {#if shown}
            {#if shown.places.some(({ why }) => why === 'limit')}
              <p>{TEXTS.usedUp}</p>
            {/if}
            {#if shown.unpacked.length > 0 && hauls.some((haul) => haul > 0)}
              <p><strong>{TEXTS.forNow}</strong> {TEXTS.unpacked(shown.unpacked.length)}</p>
            {/if}
            {#if shown.noVolume.length > 0}
              <p>{TEXTS.noVolume(shown.noVolume.length)}</p>
            {/if}
            <ol class="places" aria-label={TEXTS.places}>
              {#each data.places as { id, name, short, iskPerM3 } (id)}
                {const place = $derived(shown.places.find((place) => place.id === id))}
                <li title={name}>
                  <b>{short}</b>
                  <span>{iskPerM3 > 0 ? TEXTS.haul(isk(iskPerM3)) : TEXTS.noHaul}{#if place?.at}{TEXTS.pricesFrom(timeText(place.at))}{/if}</span>
                  {#if place && place.unknown + place.old > 0}
                    <strong>{#if place.why !== 'access'}{#if place.unknown > 0}{TEXTS.unknown(place.unknown)}{' '}{/if}{#if place.old > 0}{TEXTS.old(place.old)}{' '}{/if}{/if}{place.why ? TEXTS.why[place.why] : place.pending ? TEXTS.asking : ''}</strong>
                  {/if}
                </li>
              {/each}
            </ol>
            {#each VARIANTS as variant (variant)}
              {const plan = $derived(shown.plans[variant])}
              {const gaps = $derived(hasGaps(plan))}
              {const nowhere = $derived(plan.missing.filter(({ type }) => !inContracts.has(type)))}
              {const contracts = $derived(plan.missing.filter(({ type }) => inContracts.has(type)))}
              {const floor = $derived(plan.noVolume.length > 0)}
              {const about = $derived(isUnpacked(plan))}
              {const aboutHaul = $derived(about && plan.haul > 0)}
              <details class="fold">
                <summary>
                  <span class="title">{titleOf(variant, plan)}</span>
                  <b class="total">{#if plan.stops.length === 0}{TEXTS.noPrice}{:else}{least(floor, aboutHaul)}{iskShort(plan.goods + plan.haul, floor && !aboutHaul)} ISK{#if gaps}<small>{plan.missing.length > 0 ? TEXTS.withoutMissing : TEXTS.withoutOpen}</small>{/if}{/if}</b>
                  <span class="figures">
                    {#if plan.stops.length > 0}
                      <span>{TEXTS.goods(isk(plan.goods))}</span>
                      <span>{TEXTS.transport(`${least(floor, aboutHaul)}${isk(plan.haul)}`)}</span>
                      <span>{least(floor, about)}{cubic(plan.volume)}</span>
                      <span>{TEXTS.stops(plan.stops.length)}</span>
                    {/if}
                    {#if plan.missing.length > 0}<strong>{TEXTS.lacks(plan.missing.length)}</strong>{/if}
                    {#if plan.unknown.length > 0}<strong>{TEXTS.unpriced(plan.unknown.length)}</strong>{/if}
                    {#if !gaps}<span>{TEXTS.complete}</span>{/if}
                  </span>
                </summary>
                {#if nowhere.length > 0}<p><strong>{variant === 'one' ? TEXTS.missingThere : TEXTS.nowhere}</strong> {counted(nowhere)}</p>{/if}
                {#if contracts.length > 0}<p><strong>{TEXTS.onlyContracts}</strong> {counted(contracts)}</p>{/if}
                {#if plan.unknown.length > 0}<p><strong>{TEXTS.notEverywhere}</strong> {listed(plan.unknown)}</p>{/if}
                {#if plan.noVolume.length > 0}<p><strong>{TEXTS.volumeUnknown}</strong> {listed(plan.noVolume)}</p>{/if}
                {#each plan.stops as { place, items } (place)}
                  <h3>{shortOf(place)}: {isk(items.reduce((sum, { total }) => sum + total, 0))} ISK</h3>
                  <Items {items} {names} />
                  {@render exported(items, TEXTS.purchase(shortOf(place)))}
                {/each}
              </details>
            {/each}
          {/if}
        {/if}
      </section>
    {/if}
  {/if}
</div>

<style>
  .columns {
    display: grid;
    gap: 12px 16px;
    align-items: start;
  }

  .columns > * {
    min-width: 0;
  }

  .jump {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
  }

  .side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  ul,
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  p {
    margin: 0 0 6px;
  }

  nav ul {
    /* Three of them. */
    max-height: 138px;
    overflow-y: auto;
  }

  nav a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: 4px 10px;
    color: inherit;
    text-decoration: none;
    border-left: 4px solid transparent;
  }

  nav a:focus-visible {
    outline-offset: -3px;
  }

  nav a:hover span {
    text-decoration: underline;
  }

  nav a[aria-current] {
    font-weight: 600;
    background: var(--floor);
    border-color: var(--lamp);
  }

  nav small {
    flex: none;
  }

  .add {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .add :is(select, textarea, input:not([type='checkbox'])) {
    width: 100%;
  }

  /* Only a new list needs a name. */
  .add:has([name='target'] option:checked:not([value=''])) .new {
    display: none !important;
  }

  .add label:not(:has([type='checkbox'])) {
    display: grid;
  }

  .fit {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 80px;
    gap: 8px;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 12px;
    margin-bottom: 6px;
  }

  .head h2 {
    flex: 1 1 160px;
    margin: 0;
  }

  .items {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
    gap: 6px;
  }

  .items button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 100%;
    padding: 4px 10px;
    font-weight: 400;
    line-height: 1.2;
    color: var(--cream);
    text-align: left;
    background: var(--floor);
    border-color: transparent;
  }

  .items button:hover {
    border-color: var(--lamp);
  }

  .items .name {
    flex: 1;
  }

  .items .done .name {
    text-decoration: line-through;
  }

  .edit {
    margin-top: 8px;
  }

  .edit form,
  .sure {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-bottom: 6px;
  }

  .edit li label {
    flex: 1 1 110px;
  }

  #rename {
    flex: 1 1 160px;
  }

  .edit li input {
    width: 90px;
  }

  .box {
    flex: none;
    width: 22px;
    height: 22px;
    font-weight: 700;
    line-height: 18px;
    color: var(--lamp);
    text-align: center;
    border: 2px solid var(--outline);
    border-radius: calc(4px * var(--round));
  }

  .items .name small {
    display: block;
    overflow-wrap: anywhere;
  }

  .use {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 16px;
  }

  .export {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: 6px 12px;
  }

  .export details {
    flex: 1 1 140px;
  }

  .export summary {
    min-height: 44px;
    padding: 10px 0;
    cursor: pointer;
  }

  .export textarea {
    width: 100%;
  }

  .plan {
    display: grid;
    gap: 8px;
  }

  .plan > * {
    min-width: 0;
    margin: 0;
  }

  .plan > p:empty {
    display: none;
  }

  .places {
    font-size: 14px;
    line-height: 1.35;
  }

  .fold > summary {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 12px;
    align-items: baseline;
    list-style: none;
  }

  .fold > summary::-webkit-details-marker {
    display: none;
  }

  .title::before {
    display: inline-block;
    width: 18px;
    content: '▸';
  }

  .fold[open] .title::before {
    content: '▾';
  }

  .total {
    font: 700 21px / 1.2 var(--numbers);
    color: var(--lamp);
  }

  .figures {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    gap: 0 14px;
    font-size: 14px;
    font-weight: 400;
  }

  .figures strong {
    font-weight: 700;
  }

  @media (max-width: 599.98px) {
    .fold > summary {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (min-width: 1100px) {
    .jump {
      display: none;
    }

    .columns {
      grid-template-columns: 290px minmax(0, 1fr) minmax(0, 1.15fr);
    }

    .columns.empty {
      grid-template-columns: minmax(0, 560px);
    }
  }

  /* On a phone the plan is wanted before the form. */
  @media (max-width: 1099.98px) {
    .side {
      order: 1;
    }
  }
</style>

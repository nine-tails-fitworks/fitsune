import type { Added } from '../market/alternatives.ts';
import { PriceLoader, type Asked, type Need } from '../market/loader.ts';
import { OwnStockLoader } from '../market/own-stock.svelte.ts';
import { costOf, wanted, type Answered, type Cost, type Part } from '../market/parts.ts';
import { HUBS, type OwnPlace } from '../market/places.ts';
import { priceFor, walk, type Prices } from '../market/price.ts';
import type { Have } from '../market/stock.ts';
import { remember, remembered } from './remember.ts';

/** `refused`: EVE lets nobody of this account see the market there, so it is not asked. */
type Place = Pick<OwnPlace, 'id' | 'name' | 'refused'>;
export const TRADE_HUBS: Place[] = HUBS.map(({ id, system }) => ({ id: `station:${id}`, name: system, refused: false }));
const isHub = (id: string) => TRADE_HUBS.some((hub) => hub.id === id);
const ANSWER_MS = 20_000;
const REFUSED: Answered = { offer: walk(null, 1), at: null, why: 'access', again: false };
/** Nothing is left to buy. */
const NOTHING: Answered = { offer: { state: 'available', found: 0, total: 0 }, at: null, why: null, again: false };

/** What the fit in the workbench costs. */
export class Costs {
  /** Never empty. In the order of whoever has chosen them. */
  places = $state.raw(TRADE_HUBS);
  place = $state(TRADE_HUBS[0]!.id);
  withWorn = $state(false);
  /** For the age of the prices. */
  now = $state(Date.now());
  resting = $state(false);
  /** Only what is not there already is bought. Off, because buying something twice is less bad than missing it. */
  useStock = $state(false);
  /** What is in the slots of other ships counts too. */
  withFitted = $state(false);
  readonly own = new OwnStockLoader();
  /** Null for a visitor, who has no stock. */
  #stamp = $state.raw<string | null>(null);
  #parts: Part[] | null = $state.raw(null);
  /** What might take the place of a part. */
  #maybe: Need[] = $state.raw([]);
  /** No more prices for these for now, so that the fit itself can still ask. */
  enough = $state(false);
  /** After too many questions it goes on then, in ms. 0 without a pause. */
  pausedUntil = $state(0);
  /** The comparison is in sight. */
  #seen = false;
  /** A place has been chosen for this visit. */
  #started = false;
  #answers = $state(0);
  readonly #loader = new PriceLoader(askServer, () => {
    this.#answers++;
    this.resting = this.#loader.resting;
    this.enough = this.#loader.enough;
    this.now = Date.now();
    this.pausedUntil = this.#loader.pausedUntil > this.now ? this.#loader.pausedUntil : 0;
  });
  /** What was shown before a change. */
  #last: { place: string; cost: Cost } | null = null;
  #lastWhole: { place: string; cost: Cost } | null = null;
  /** `whole` is looked at, so its prices are asked for too. */
  #wantsWhole = false;

  readonly #positions = $derived(this.#parts && wanted(this.#parts, this.withWorn));
  /** No mutated ones: each is different, and the type does not say how. */
  readonly #countable = $derived(this.#positions?.filter(({ unbuyable }) => unbuyable !== 'mutated') ?? null);
  /** What the account has of them. */
  readonly stock = $derived(this.#countable && this.own.of(this.#countable, this.#parts![0]?.type ?? null, this.withFitted));
  /** For so many of them nobody has said yet whether the account has them. */
  readonly unasked = $derived(this.#countable?.filter(({ type }) => !this.own.has(type)).length ?? 0);
  /** It is still on its way, all of it or that of some characters. */
  readonly stockWaits = $derived.by(() => {
    const { known, ended } = this.own;
    return this.#stamp !== null && !ended && (this.unasked > 0 || (known !== null && (known.loading.length > 0 || (known.pending && !known.at))));
  });
  readonly #missing = $derived(new Map(this.stock?.parts.map(({ type, missing }) => [type, missing])));
  /** What has to be bought. */
  readonly #needed = $derived(
    this.useStock ? this.#positions?.flatMap((part) => ((this.#missing.get(part.type) ?? 1) > 0 ? { ...part, quantity: this.#missing.get(part.type) ?? part.quantity } : [])) : this.#positions,
  );
  /** Of the implants and boosters. */
  readonly worn = $derived(this.#parts?.filter(({ worn }) => worn).length ?? 0);
  /** So many of them are not counted. */
  readonly without = $derived(this.withWorn ? 0 : this.worn);
  readonly #isRefused = $derived(this.places.find(({ id }) => id === this.place)?.refused ?? false);
  readonly placeName = $derived(this.places.find(({ id }) => id === this.place)?.name ?? '');
  /** The whole fit at each place, null without a fit. */
  readonly compared = $derived.by(() => {
    void this.#answers;
    const positions = this.#needed;
    if (!positions) return null;
    return this.places.map((place) => ({ ...place, cost: costOf(positions, (part) => (place.refused ? REFUSED : this.#loader.answer(place.id, part))) }));
  });
  /** At the chosen place. After a change it stays the one before until the new prices are there, so that no number jumps to nothing. */
  readonly shown = $derived.by<Cost | null>(() => {
    const cost = this.compared?.find(({ id }) => id === this.place)?.cost;
    if (!cost) return (this.#last = null);
    if (cost.state === 'first') return this.#last?.place === this.place ? { ...this.#last.cost, state: 'first' } : cost;
    this.#last = { place: this.place, cost };
    return cost;
  });

  /** Like `shown`, but whatever the account has already. */
  readonly whole = $derived.by<Cost | null>(() => {
    void this.#answers;
    if (!this.useStock) return this.shown;
    if (!this.#positions) return (this.#lastWhole = null);
    const cost = costOf(this.#positions, (part) => (this.#isRefused ? REFUSED : this.#loader.answer(this.place, part)));
    if (cost.state === 'first' && this.#lastWhole?.place === this.place) return this.#lastWhole.cost;
    this.#lastWhole = { place: this.place, cost };
    return cost;
  });

  /** Asks what these cost at the chosen place, too, the first ones first. Only while somebody looks at them: [] ends it. */
  consider(needs: Need[]): void {
    this.#maybe = needs;
    this.#want();
  }

  /** Whether it is known what the account has of these, or will not be known. */
  knowsStock(needs: Need[]): boolean {
    const { known, failed } = this.own;
    return this.#stamp === null || failed || (known !== null && (known.at === null || this.own.of(needs, null, false)!.parts.length === needs.length));
  }

  /** `have`: what the account has of it, null when that is not known. `toBuy`: so many of it are bought, as in the fit itself. */
  #counted(need: Need): { have: Have | null; toBuy: number } {
    const have = this.own.of([need], null, this.withFitted, this.stock?.at ?? undefined)?.parts[0] ?? null;
    return { have, toBuy: this.useStock && have ? have.missing : need.quantity };
  }

  /** `answer`: for what is bought of it at the chosen place, undefined until there is one. `guess`: until then from the offer for more of it, if there is one. */
  about(need: Need, guess = false): { answer: Answered | undefined; have: Have | null; toBuy: number } {
    void this.#answers;
    const { have, toBuy } = this.#counted(need);
    const wanted = { type: need.type, quantity: toBuy };
    const exact = toBuy === 0 ? NOTHING : this.#isRefused ? REFUSED : this.#loader.answer(this.place, wanted);
    const isOpen = !exact || (exact.offer.state === 'unknown' && !this.#isRefused);
    return { answer: (guess && isOpen && this.#loader.guess(this.place, wanted)) || exact, have, toBuy };
  }

  /** Like `about`, for all the fit needs of it then. `price`: ISK for what it needs more of than now, null while that is not known or not to be had. `counted`: what of it is in a sum, `about` when that is an estimate. */
  added({ type, quantity, had }: Added, guess = false): ReturnType<Costs['about']> & { price: number | null; counted: number; about: boolean } {
    const { answer, have, toBuy } = this.about({ type, quantity }, guess);
    const now = had > 0 ? this.about({ type, quantity: had }, guess) : null;
    const before = now ? now.answer?.offer : { state: 'available' as const, found: 0, total: 0 };
    const counted = answer && before && before.state !== 'unknown' ? Math.max(0, priceFor(answer.offer, toBuy) - priceFor(before, now?.toBuy ?? 0)) : 0;
    const isKnown = answer?.offer.state === 'available' && before?.state === 'available';
    return { answer, have, toBuy, price: isKnown ? Math.max(0, answer.offer.total - before.total) : null, counted, about: counted > 0 && (!isKnown || !!answer.guessed || !!now?.answer?.guessed) };
  }

  /** Until the returned function is called. */
  start(): () => void {
    const clock = setInterval(() => (this.now = Date.now()), 20_000);
    const back = () => {
      this.now = Date.now();
      if (!document.hidden) this.#want();
    };
    const online = () => this.#loader.retry('failed');
    document.addEventListener('visibilitychange', back);
    addEventListener('online', online);
    return () => {
      clearInterval(clock);
      document.removeEventListener('visibilitychange', back);
      removeEventListener('online', online);
      this.#loader.stop();
      // The next fit is another one.
      [this.#parts, this.#maybe, this.#last, this.#lastWhole, this.#seen, this.withWorn, this.useStock, this.withFitted] = [null, [], null, null, false, false, false, false];
    };
  }

  /** `own`: the places of the account. Null for a visitor, who chooses among the trade hubs in this browser. */
  offer(own: OwnPlace[] | null): void {
    const chosen = own ? null : remembered('hubs')?.split(',');
    const hubs = TRADE_HUBS.filter(({ id }) => !chosen || chosen.includes(id));
    // The name of a hub is as short as everybody calls it.
    this.#set(own?.length ? own.map((place) => TRADE_HUBS.find(({ id }) => id === place.id) ?? place) : hubs.length > 0 ? hubs : TRADE_HUBS);
  }

  /** `stamp`: another one when the characters of the account have changed. */
  account(stamp: string | null): void {
    this.#stamp = stamp;
    if (stamp === null) this.own.clear();
    this.#want();
  }

  countStock(on: boolean, fitted: boolean): void {
    [this.useStock, this.withFitted] = [on, fitted];
    this.#want();
  }

  /** For a visitor. The last one stays. */
  chooseHub(id: string, on: boolean): void {
    const places = TRADE_HUBS.filter((hub) => (hub.id === id ? on : this.places.includes(hub)));
    if (places.length === 0) return;
    remember('hubs', places.map(({ id }) => id).join());
    this.#set(places);
  }

  #set(places: Place[]): void {
    this.places = places;
    const has = (id: string | null) => places.some((place) => place.id === id);
    const last = remembered('place');
    if (this.#started && has(this.place)) return this.#want();
    this.#started = true;
    this.place = has(last) ? last! : places[0]!.id;
    this.#want();
  }

  /** `whole`: that is looked at as well. */
  show(parts: Part[] | null, whole = false): void {
    [this.#parts, this.#wantsWhole] = [parts, whole];
    this.#want();
  }

  choose(place: string): void {
    this.place = place;
    // One of the account is not for the next who uses this browser.
    remember('place', isHub(place) ? place : '');
    this.#want();
  }

  countWorn(on: boolean): void {
    this.withWorn = on;
    this.#want();
  }

  see(seen: boolean): void {
    this.#seen = seen;
    if (seen) this.#want();
  }

  /** Everything once more, whether it has a price or not. */
  retry(): void {
    this.now = Date.now();
    this.#loader.retry();
  }

  #want(): void {
    if (this.#stamp !== null && this.#positions) this.own.want([...this.#positions, ...this.#maybe], this.#stamp);
    const items = this.#needed?.flatMap(({ type, quantity, unbuyable }) => (unbuyable ? [] : { type, quantity })) ?? [];
    const covered = this.#wantsWhole && this.useStock ? (this.#positions ?? []).flatMap(({ type, quantity, unbuyable }) => (unbuyable ? [] : { type, quantity })) : [];
    const maybe = this.#maybe.flatMap((need) => {
      const { toBuy } = this.#counted(need);
      return toBuy > 0 ? { type: need.type, quantity: toBuy } : [];
    });
    const open = this.places.filter(({ refused }) => !refused).map(({ id }) => id);
    this.#loader.want([...open.filter((id) => id === this.place), ...(this.#seen ? open.filter((id) => id !== this.place) : [])], items, open.includes(this.place) ? [...covered, ...maybe] : []);
  }
}

/** One for the page: choosing another fit must not forget the prices, nor how many questions were asked. Only effects change it, so the server has nothing in it. */
export const costs = new Costs();

async function askServer(place: string, items: Need[]): Promise<Asked> {
  try {
    const response = await fetch('/preise', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ places: [place], items }),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (response.status === 429) return { problem: 'busy', waitMs: (Number(response.headers.get('retry-after')) || 60) * 1000 };
    if (!response.ok) return { problem: 'failed' };
    const [answer] = ((await response.json()) as Prices).places;
    // The clock of this computer may be wrong.
    const ahead = Date.now() - Date.parse(response.headers.get('date') ?? '') || 0;
    return { ...answer!, at: answer!.at === null ? null : Date.parse(answer!.at) + ahead };
  } catch {
    return { problem: 'failed' };
  }
}

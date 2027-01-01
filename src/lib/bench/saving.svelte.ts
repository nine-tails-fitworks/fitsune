import { FitImportError, importFit, oneLine, outdatedPart, type Fit } from '../sim/engine.ts';
import { allSkills } from '../sim/skills.ts';
import type { Bench } from './bench.svelte.ts';
import { bringBack, draftTime, dropDraft, loadDraft, mayKeep, nameOf, rawDraft, saveDraft, type Draft } from './draft.ts';
import { readBack, type ReadBack } from './readback.ts';
import { oneDrive, TEXTS, type Said } from './texts.ts';
import { thrown, type Thrown } from './thrown.svelte.ts';

/** For a new fit `key` is where its drafts are from now on. `after` leads away from the workbench. */
export type Answer = { version: number; message: string; /** The message says no more than that it is saved. */ plain: boolean; key?: string; after?: () => unknown } | { problem: string };
/** What a page says about the fit it gives to the workbench. */
export type Origin = {
  /** The id of the fit, or `neu`. */
  key: string;
  /** Under which its talk with the adviser is kept, when that is not the key. */
  talk?: string;
  /** What the fit is, null for one that was never saved. */
  version: number | null;
  /** It is not the newest: no draft is loaded or written until it has become that by saving. */
  old: boolean;
  /** The mark of the session, null without one. */
  login: string | null;
  /** Something about the fit to say at the start. */
  said?: string;
  /** What the pasted text had and the fit has not. Goes with the draft until the page has closed it. */
  missing?: { it: Draft['missing'] };
  /** Where a new fit comes from. Goes with the draft. */
  from?: { it: Draft['origin'] | undefined; back?: string | undefined };
  /** The address of the page brings this fit again, so it becomes a draft only with the first change. What to say when it is again as it was there. */
  given?: string | undefined;
  /** `base` is null for the first save. After it `key` is the id of the fit. */
  save: (text: string, base: number | null, key: string) => Promise<Answer>;
  /** Saves the draft that waits as a fit of its own. */
  store?: (text: string, from: Draft['origin']) => Promise<Answer>;
  /** Goes on with the draft that waits. */
  goOn?: () => void;
  /** Whether the fit of now is the draft. */
  onkept?: (isKept: boolean) => void;
  /** It was saved, but nobody was at the workbench any more. */
  onlate?: (message: string) => void;
  /** For a fit that was never saved there is nothing to go back to. */
  onthrown?: (fit: Fit, gone: Thrown | null) => void;
};
/** Another draft in the place, beside which this fit is open. `text`: what is saved of it, null when it cannot be. */
export type Waiting = { raw: string; at: number; name: string; text: string | null; from: Draft['origin'] };
/** What only the workbench can do: say something, and change the fit with a step to undo. */
export type Act = {
  /** `seen` is what of it has to be in sight. The rest is only read out, because the page shows it somewhere else. */
  say: (text: string, seen?: string) => void; 
  replace: (fit: Fit, said: Said) => void;
};

/** So long a change waits before it is written down. */
const WAIT_MS = 400;

/**
 * Keeps the fit of a workbench as a draft and saves it. One per workbench.
 *
 * A place for a draft belongs to this workbench while it is empty or holds exactly `#raw`, which is what was written or
 * loaded here last, or what is the same as the fit that was opened. Anything else in it is of somebody else, and only the
 * person decides about that: by the question about the other tab, or by the one that comes with the first change of a new
 * fit beside a draft that waits.
 *
 * What another tab does leads to a write here only when it has left the place empty. So two tabs never answer each other.
 */
export class Saving {
  /** The one that was opened last in this page. */
  static #latest: Saving;
  readonly #bench: Bench;
  readonly #origin: Origin;
  readonly #act: Act;
  /** Where the draft is, null while none is kept. */
  #key: string | null;
  /** Whether that draft has been of this workbench at any time. Until then another one in the place is no other state of this fit. */
  #owned = false;
  /** The last saved state, or the one its address brings again, and its text. */
  #saved: { fit: Fit; text: string } | null = null;
  /** The version the changes are based on. */
  #base: number | null;
  /** The same for the states that undo and redo bring back. */
  #bases = new WeakMap<Fit, number | null>();
  #raw: string | null = null;
  /** A draft that is the same as what was opened. It may go, too. */
  #same: string | null = null;
  /** A guest has to log in to save it: then it is a draft without a change, too. */
  #wanted = false;
  /** Leads away once it is saved. */
  #go: (() => void) | null = null;
  /** The new fit and what saving has made of it, which are no edits. */
  readonly #unedited = new WeakSet<Fit>();
  #closed = false;
  #seen: Fit;
  #timer: ReturnType<typeof setTimeout> | undefined;

  version: number | null = $state(null);
  unsaved = $state(false);
  /** The time of the draft that holds the fit of now. */
  kept: number | null = $state(null);
  /** What draft and saving cannot hold. */
  lost: string[] = $state.raw([]);
  /** Where the fit has come from, until it is saved or thrown away. */
  loaded: { at: number; base: number | null } | null = $state.raw(null);
  /** The draft beside which a new fit was begun. The first change asks whether to take its place. */
  waiting: Waiting | null = $state.raw(null);
  /** What has just been thrown away of it, until the fit is changed. */
  gone: Waiting | null = $state.raw(null);
  /** Why no draft is kept. */
  trouble: 'blocked' | 'other' | 'unwritable' | null = $state(null);
  busy = $state(false);
  /** Why the last attempt to save has failed. */
  problem = $state('');
  /** What the person has to decide. */
  asks: 'lost' | 'login' | 'name' | 'other' | 'replace' | 'leave' | null = $state(null);
  /** The name for a new fit while it is asked for. Here, because the window starts over when the page changes its layout. */
  typed = $state('');

  /** Loads the draft into the workbench. `opened` says so, once somebody can hear it. */
  constructor(bench: Bench, origin: Origin, act: Act) {
    this.#bench = bench;
    this.#origin = origin;
    this.#act = act;
    Saving.#latest = this;
    this.#key = origin.old ? null : origin.key;
    this.#base = this.version = origin.version;
    if (origin.version !== null || origin.given) this.#saved = { fit: bench.fit, text: this.#read(bench.fit)?.text ?? '' };
    this.#seen = bench.fit;
    this.#bases.set(bench.fit, this.#base);
    if (origin.version === null) this.#unedited.add(bench.fit);
    this.#open();
    this.#bases.set(bench.fit, this.#base);
    this.unsaved = this.#saved === null || this.loaded !== null;
  }

  get guest(): boolean {
    return this.#origin.login === null;
  }

  /** Whether the fit is no draft because another one waits. */
  get beside(): boolean {
    return this.waiting !== null && this.#unedited.has(this.#bench.fit);
  }

  /** A new fit can be saved as it is. */
  get savable(): boolean {
    return this.unsaved || this.version === null;
  }

  /** Whether something is written down nowhere and nobody has been asked about it. Whoever logs in to save it was told so, and what was only pasted beside a draft is no loss. */
  get homeless(): boolean {
    return this.unsaved && this.kept === null && !this.beside && this.asks !== 'replace' && this.asks !== 'login';
  }

  /** Whether there is something to throw away. */
  get discards(): boolean {
    return this.loaded !== null || (this.unsaved && this.version === null && this.#saved !== null);
  }

  get name(): string {
    const { fit, sde } = this.#bench;
    return fit.name || (sde.type(fit.ship.type_id)?.name ?? '');
  }

  /** Whether the draft is made to a version that is no longer the newest. */
  get outdated(): boolean {
    return this.loaded !== null && this.loaded.base !== null && this.loaded.base !== this.version;
  }

  /** One line about where the fit is now. */
  get note(): string {
    if (this.busy) return TEXTS.save.saving;
    if (!this.unsaved) return this.version === null ? '' : TEXTS.save.saved(this.version);
    const what = this.problem ? TEXTS.save.notWorked : TEXTS.save.unsaved;
    if (this.trouble) return `${what} ${TEXTS.save.trouble[this.trouble]}`;
    if (this.#key === null) return `${what} ${TEXTS.save.oldVersion}`;
    return this.kept === null ? what : `${what} ${TEXTS.save.draft(draftTime(this.kept))}`;
  }

  #greeting = '';
  /** What the import of the draft has switched to online. */
  #stopped = '';
  opened(): void {
    const said = [this.#greeting, this.#origin.said, this.#stopped].filter(Boolean).join(' ');
    // The draft was a step of its own.
    if (this.loaded) this.#bench.name(this.#greeting);
    // When the draft is from stands in the note.
    if (said) this.#act.say(said, this.loaded ? said.slice(this.#greeting.length).trim() : said);
    if (this.version === null && this.unsaved) this.#wait(0);
  }

  #open(): void {
    if (this.#key === null) return;
    const draft = loadDraft(this.#key);
    if (!draft) return;
    const { fit: read, said } = (draft !== 'damaged' && this.#import(draft.esf)) || { fit: null, said: '' };
    if (draft === 'damaged' || !read) {
      dropDraft(this.#key);
      this.#greeting = TEXTS.save.damaged;
      return;
    }
    const there = rawDraft(this.#key);
    const isSame = this.#read(this.#bench.fit)?.text === this.#read(read)?.text;
    // Nothing would be lost with it.
    if (this.#origin.given && isSame) {
      this.#raw = this.#same = there;
      return;
    }
    if (this.version !== null) {
      if (draft.esf === this.#saved?.text) return dropDraft(this.#key);
      try {
        this.#bench.change(read);
      } catch (error) {
        console.error(error);
        dropDraft(this.#key);
        this.#greeting = TEXTS.save.damaged;
        return;
      }
      this.#base = draft.base ?? this.#base;
    } else if (!isSame) {
      this.waiting = this.#other();
      return;
    }
    this.#raw = there;
    this.#owned = true;
    this.#stopped = said;
    this.#seen = this.#bench.fit;
    this.loaded = draft;
    this.kept = draft.at;
    this.#greeting = TEXTS.save.loaded(draftTime(draft.at));
  }

  /** After every change of the fit. */
  changed(): void {
    const { fit } = this.#bench;
    if (fit === this.#seen) return;
    this.#seen = fit;
    const base = this.#bases.get(fit);
    if (base === undefined) this.#bases.set(fit, this.#base);
    else this.#base = base;
    this.problem = '';
    this.kept = null;
    this.gone = null;
    this.unsaved = fit !== this.#saved?.fit;
    this.#wait(this.waiting ? 0 : WAIT_MS);
  }

  /** The draft of somebody else in the place. One that cannot be read goes. */
  #other(): Waiting | null {
    const draft = loadDraft(this.#key!);
    if (!draft || draft === 'damaged') return null;
    const fit = this.#import(draft.esf)?.fit;
    if (!fit) {
      dropDraft(this.#key!);
      return null;
    }
    const { sde } = this.#bench;
    const name = fit.name || (sde.type(fit.ship.type_id)?.name ?? '');
    return { raw: rawDraft(this.#key!)!, at: draft.at, name, text: outdatedPart(fit, sde) ? null : (this.#read({ ...fit, name })?.text ?? null), from: draft.origin };
  }

  #wait(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#keep(), ms);
  }

  /** `missing` has been closed. */
  closed(): void {
    if (this.unsaved) this.#keep();
  }

  /** Writes down now what still waits: the page may be gone in a moment. */
  flush(): void {
    if (this.#timer !== undefined) this.#keep();
  }

  /** The workbench is gone. An answer may still be on its way. */
  close(): void {
    this.flush();
    clearTimeout(this.#timer);
    this.#closed = true;
  }

  #keep(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const { fit } = this.#bench;
    if (this.beside) return;
    if (this.waiting) return this.#ask('replace');
    const read = this.#read(fit);
    if (!read) {
      this.lost = [];
      this.trouble = 'unwritable';
      return;
    }
    const { text, lost } = read;
    const isNews = lost.length > 0 && String(lost) !== String(this.lost);
    this.lost = lost;
    this.unsaved = this.#wanted || text !== this.#saved?.text || lost.length > 0;
    if (!this.unsaved) {
      this.#dropOwn();
      this.#base = this.version;
      this.#bases.set(fit, this.#base);
      this.loaded = null;
      return this.#settle(null);
    }
    if (this.#key === null) return;
    const there = rawDraft(this.#key);
    const draft = loadDraft(this.#key);
    const missing = this.#origin.missing?.it;
    if (draft && draft !== 'damaged') {
      const isOther = there !== this.#raw;
      if (isOther && draft.esf !== text) {
        if (this.version === null && !this.#owned) this.waiting = this.#other();
        if (this.waiting) return this.beside ? undefined : this.#ask('replace');
        this.trouble = 'other';
        return this.#ask('other');
      }
      if (isOther || (draft.esf === text && draft.base === this.#base && JSON.stringify(draft.missing) === JSON.stringify(missing))) {
        // The same fit. With another base it is taken as it is.
        this.#raw = there;
        this.#owned = true;
        this.#base = draft.base;
        this.#bases.set(fit, draft.base);
        return this.#settle(draft.at);
      }
    }
    const at = Date.now();
    const { login, from } = this.#origin;
    try {
      if (!mayKeep(login)) throw new Error('The drafts belong to nobody or to another login.');
      saveDraft(this.#key, { esf: text, base: this.#base, at, ...(login === null && { guest: true }), ...(missing && { missing }), ...(from?.it && { origin: from.it }), ...(from?.back && { back: from.back }) });
    } catch {
      if (this.trouble !== 'blocked') this.#act.say(TEXTS.save.blocked);
      this.#settle(null);
      this.trouble = 'blocked';
      return;
    }
    this.#raw = rawDraft(this.#key);
    this.#owned = true;
    if (thrown.it?.key === this.#key) thrown.it = null;
    if (this.trouble === 'other') this.#act.say(TEXTS.save.otherGone);
    this.#settle(at);
    if (isNews) this.#act.say(TEXTS.save.draftLoses(lost));
  }

  /** Nobody else's draft is in the way any more. */
  #settle(kept: number | null): void {
    this.kept = kept;
    this.trouble = null;
    if (this.asks === 'other') this.asks = null;
    if (this.version === null) this.#origin.onkept?.(kept !== null);
  }

  #ask(what: 'other' | 'replace'): void {
    if (this.asks === what) return;
    // The window that is open belongs to the fit of now.
    if (document.querySelector('dialog[open]')) this.#wait(WAIT_MS);
    else this.asks = what;
  }

  /** Another tab has written, thrown away or saved something. */
  changedElsewhere({ key, oldValue, newValue }: StorageEvent): void {
    if (this.#key === null || (key !== null && key !== nameOf(this.#key))) return;
    const there = rawDraft(this.#key);
    if (this.version === null && !this.#owned) {
      if (there === (this.waiting?.raw ?? this.#raw)) return;
      [this.#raw, this.gone] = [null, null];
      this.waiting = this.#other();
      if (this.waiting || !this.unsaved) return;
      // The place is free, and nobody has to be asked any more.
      if (this.asks === 'replace') this.asks = null;
      return this.#keep();
    }
    if (there !== null) {
      if (there === this.#raw) return;
      if (this.unsaved) this.#keep();
      else this.#act.say(TEXTS.save.other);
      return;
    }
    // Somebody has thrown away or saved the draft of this very state, or cleared everything. That is no reason to write.
    const isOurs = newValue === null && (key === null || oldValue === this.#raw);
    this.#raw = null;
    this.kept = null;
    // Otherwise another draft was in the place for a while, perhaps before this tab has heard of it.
    if (isOurs || !this.unsaved) return;
    this.trouble = 'other';
    this.#keep();
  }

  /** The draft of the other tab instead of the fit here, as a step to undo. */
  takeOther(): void {
    this.asks = null;
    const draft = this.#key === null ? null : loadDraft(this.#key);
    const fit = draft && draft !== 'damaged' ? this.#import(draft.esf)?.fit : null;
    if (!draft || draft === 'damaged' || !fit) {
      if (draft) dropDraft(this.#key!);
      return this.#keep();
    }
    const before = this.#bench.fit;
    this.#act.replace(fit, TEXTS.save.taken);
    // It could not be calculated, and then nothing has been decided.
    if (this.#bench.fit === before) return;
    if (this.#origin.missing) this.#origin.missing.it = draft.missing;
    if (this.#origin.from) [this.#origin.from.it, this.#origin.from.back] = [draft.origin, draft.back];
    this.#raw = rawDraft(this.#key!);
    this.#owned = true;
    this.#base = draft.base;
    this.#bases.set(this.#bench.fit, draft.base);
    this.trouble = null;
  }

  keepThis(): void {
    this.asks = null;
    this.trouble = null;
    if (this.#key !== null) this.#raw = rawDraft(this.#key);
    this.#keep();
  }

  /** The change takes the place of the draft that waits. */
  replaceWaiting(): void {
    this.asks = null;
    [this.#raw, this.waiting] = [this.waiting!.raw, null];
    this.#keep();
  }

  /** The same, once that draft is saved. */
  async saveWaiting(): Promise<void> {
    const { waiting } = this;
    if (this.busy || !waiting?.text) return;
    this.problem = '';
    this.busy = true;
    const answer = await this.#origin.store!(waiting.text, waiting.from);
    this.busy = false;
    if ('problem' in answer) {
      this.problem = answer.problem;
      return;
    }
    if (rawDraft(this.#key!) === waiting.raw) dropDraft(this.#key!);
    if (this.waiting?.raw !== waiting.raw) return;
    [this.asks, this.waiting] = [null, null];
    this.#act.say(TEXTS.save.storedFirst(waiting.name));
    this.#keep();
  }

  /** Nothing is decided. A change beside a draft goes back, because only one of both can stay. */
  dismiss(): void {
    const { asks, waiting } = this;
    this.asks = this.#go = null;
    if (asks !== 'replace') return;
    this.problem = '';
    while (this.#bench.past.length > 0 && !this.#unedited.has(this.#bench.fit)) this.#bench.undo();
    this.#act.say(TEXTS.save.notChanged(waiting?.name ?? ''));
  }

  /** Throws the draft away that waits. `bringBack` takes that back until the fit is changed. */
  dropWaiting(): void {
    const { waiting } = this;
    if (!waiting) return;
    if (rawDraft(this.#key!) === waiting.raw) dropDraft(this.#key!);
    [this.waiting, this.gone] = [null, waiting];
    this.#keep();
  }

  bringBack(): void {
    const { gone } = this;
    if (!gone) return;
    this.#dropOwn();
    this.gone = this.kept = null;
    bringBack(this.#key!, gone.raw, this.#origin.login);
    this.waiting = this.#other();
  }

  /** Goes on with the draft that waits instead of this fit. */
  goOn(): void {
    this.#origin.goOn?.();
  }

  /** Somebody closes the workbench: at once when nothing would be lost. */
  leave(go: () => void): void {
    this.flush();
    if (this.asks) return;
    if (!this.unsaved) return go();
    this.#go = go;
    if (!this.busy) this.asks = 'leave';
  }

  /** The draft stays where it is. */
  leaveIt(): void {
    const go = this.#go;
    this.dismiss();
    go?.();
  }

  /** The draft goes, too. The next page offers it once more. */
  leaveWithout(): void {
    const go = this.#go;
    this.dismiss();
    thrown.it = this.#throwOut();
    go?.();
  }

  /** Throws the draft away and goes back to what is saved, or to how the fit was where it has come from. */
  discard(): void {
    if (!this.#saved) return this.#origin.onthrown?.(this.#bench.fit, this.#throwOut());
    this.#dropOwn();
    this.loaded = null;
    this.#wanted = false;
    this.#bases.set(this.#saved.fit, this.version);
    this.#act.replace(this.#saved.fit, this.version === null ? this.#origin.given! : TEXTS.save.discarded(this.version));
    // At once: loaded again now, the page would look for the draft.
    this.#keep();
  }

  /** The page takes the workbench away, and nothing may be written on the way. Gives what was in the place of the draft. */
  #throwOut(): Thrown | null {
    this.flush();
    const isOwn = this.#owned && this.#raw !== null && rawDraft(this.#key!) === this.#raw;
    const gone = isOwn ? { key: this.#key!, raw: this.#raw!, name: this.name } : null;
    this.#dropOwn();
    this.unsaved = false;
    this.asks = this.loaded = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#key = null;
    return gone;
  }

  /** Goes on until it needs a decision: `lossy` says that something may get lost, `name` is for a new fit. */
  async save({ lossy = false, name }: { lossy?: boolean; name?: string } = {}): Promise<void> {
    if (this.busy || !this.savable) return;
    this.problem = '';
    if (this.asks === 'leave') this.asks = null;
    if (this.guest) {
      this.#wanted = !this.beside;
      this.#keep();
      this.asks = 'login';
      return;
    }
    const read = this.#read(this.#bench.fit);
    if (!read) return this.#failed(TEXTS.save.trouble.unwritable);
    if (read.lost.length > 0) {
      if (!lossy) {
        this.lost = read.lost;
        this.asks = 'lost';
        return;
      }
      // What is on the bench has to be what is saved.
      this.#prepare(() => this.#act.replace(read.fit, TEXTS.save.without(read.lost)));
    }
    if (this.version === null && name === undefined) {
      this.typed = this.name;
      this.asks = 'name';
      return;
    }
    if (name !== undefined && oneLine(name) !== this.#bench.fit.name) {
      this.#prepare(() => {
        this.#bench.change({ ...this.#bench.fit, name: oneLine(name) });
        this.#bench.name(TEXTS.steps.renamed(oneLine(name)));
      });
    }
    const { fit } = this.#bench;
    const text = this.#read(fit)?.text;
    if (text === undefined) return this.#failed(TEXTS.save.trouble.unwritable);

    this.busy = true;
    const answer = await this.#origin.save(text, this.#base, this.#key ?? this.#origin.key);
    this.busy = false;
    if (!this.#closed) return 'problem' in answer ? this.#failed(answer.problem) : this.#accept(answer, { fit, text });
    // The draft is still there. It may also be thrown away by now, or be another one.
    if ('problem' in answer || this.#key === null || rawDraft(this.#key) !== this.#raw) return;
    const next = Saving.#latest;
    if (this.#raw !== null && !next.#closed && next.#key === this.#key && next.#raw === this.#raw) {
      // It goes on in the workbench that has loaded it, unless that one is saving it, too.
      if (!next.busy) next.#accept(answer, { fit, text });
      return;
    }
    this.#accept(answer, { fit, text });
    this.#origin.onlate?.(answer.message);
  }

  #accept(answer: Exclude<Answer, { problem: string }>, saved: { fit: Fit; text: string }): void {
    this.#saved = saved;
    this.#base = this.version = answer.version;
    // From here on the person knows about all versions, whatever undo brings back.
    this.#bases = new WeakMap([[this.#bench.fit, this.#base]]);
    if (answer.key !== undefined) {
      this.#dropOwn();
      this.waiting = this.gone = null;
      this.#key = answer.key;
    }
    this.#key ??= this.#origin.key;
    this.asks = null;
    this.loaded = null;
    // That it is saved stands in the note, but not that somebody else has saved, too.
    this.#act.say(answer.message, answer.plain ? '' : answer.message);
    // It may have been changed while the answer was on its way.
    this.#keep();
    // Not away from something that is written down nowhere.
    if (!this.#closed && (!this.unsaved || (this.kept !== null && this.lost.length === 0))) (this.#go ?? answer.after)?.();
    this.#go = null;
  }

  /** A change that belongs to saving. */
  #prepare(change: () => void): void {
    const { beside } = this;
    change();
    if (beside) this.#unedited.add(this.#bench.fit);
  }

  #failed(problem: string): void {
    this.problem = problem;
    // The window for the name is still open.
    if (this.asks === null) this.#go = null;
    this.#act.say(`${TEXTS.save.unsaved} ${problem}`);
    this.#keep();
  }

  /** Only what this workbench has written or loaded, not one whose place could not be taken: that is another fit. */
  #dropOwn(): void {
    if ((this.#owned || this.#raw === this.#same) && this.#key !== null && this.#raw !== null && rawDraft(this.#key) === this.#raw) dropDraft(this.#key);
    this.#raw = null;
    this.#owned = false;
  }

  #read(fit: Fit): ReadBack | null {
    try {
      return readBack(fit, this.#bench.sde);
    } catch (error) {
      if (!(error instanceof FitImportError)) console.error(error);
      return null;
    }
  }

  /** `said`: what the import has switched to online. */
  #import(esf: string): { fit: Fit; said: string } | null {
    try {
      const { fit, stopped } = importFit(esf, allSkills(this.#bench.sde, 5));
      return { fit, said: oneDrive(stopped, this.#bench.sde) };
    } catch (error) {
      if (!(error instanceof FitImportError)) console.error(error);
      return null;
    }
  }
}

import type { Sde } from '@eveshipfit/sde-loader';
import type { Engine } from '../sim/engine.browser.ts';
import { calculateFit, withImplants, withPilot, type Calculation, type Fit } from '../sim/engine.ts';
import { allSkills, type SkillLevels } from '../sim/skills.ts';
import { statsFrom, type FitStats } from '../sim/stats.ts';
import { freed, heldBack, runs, type Rack } from './edit.ts';
import { History } from './history.ts';
import { cloneOf, usedImplants, type Implants, type Pilot, type PilotChoice } from './pilot.ts';
import { sheetOf, type Fitted, type Sheet } from './sheet.ts';

/** The state of the workbench. Everything calculated follows from the fit and the pilot, once per change. */
export class Bench {
  readonly sde: Sde;
  readonly #all5: SkillLevels;
  readonly #history: History;
  #choices = 0;
  /** Reloads asked for, and the newest one whose answer has come. */
  #reloads = [0, 0];

  /** The fit that is edited, with its own implants. They come last, so that `flown` has the same indexes for all else. */
  fit: Fit = $state.raw()!;
  /** The steps that undo takes back and redo does again, the nearest first. */
  past: string[] = $state.raw([]);
  future: string[] = $state.raw([]);
  choice: PilotChoice = $state.raw({ pilot: 'all5', implants: '' });
  /** Null for a choice without a character, or when there is no data about them. Never leaves the memory of the page. */
  pilot: Pilot | null = $state.raw(null);

  implants: Implants = $derived(usedImplants(this.choice.implants, this.pilot !== null));
  /** The fit with the chosen skills and implants. `calc` belongs to this one. */
  flown: Fit = $derived(this.fly(this.fit));
  calc: Calculation = $derived(calculateFit(this.flown, { validate: true }));
  stats: FitStats = $derived(statsFrom(this.flown, this.calc));
  sheet: Sheet = $derived.by(() => sheetOf(this.flown, this.calc, this.sde, this.stats));

  /** What a change has made room for. */
  #freed: Fit['items'][number] | null = $state.raw(null);
  /** The same as long as it is there, does not run and still could. */
  freed: Fitted | null = $derived.by(() => {
    const index = this.#freed ? this.fit.items.indexOf(this.#freed) : -1;
    const slot = this.fit.items[index]?.slot;
    if (!slot || !('index' in slot) || runs(this.calc.items[index]!.state) || heldBack(this.flown, this.calc, this.sde, index)) return null;
    return { index, name: this.sde.type(this.#freed!.type_id)!.name, rack: slot.type as Rack, number: slot.index + 1 };
  });

  constructor({ sde }: Engine, fit: Fit) {
    this.sde = sde;
    this.#all5 = allSkills(sde, 5);
    this.#history = new History(implantsLast(fit));
    this.#show();
  }

  /** Any fit with the chosen skills and implants. */
  fly(fit: Fit): Fit {
    const skills = this.pilot?.skills ?? (this.choice.pilot === 'none' ? {} : this.#all5);
    const flown = withPilot(fit, this.#all5, skills);
    return this.implants === 'fit' ? flown : withImplants(flown, this.implants === 'pilot' ? (cloneOf(this.choice.implants, this.pilot!.clones) ?? this.pilot!).implants : [], this.sde);
  }

  /** Throws when the fit cannot be calculated, and then everything stays as it was. */
  change(fit: Fit): void {
    const before = this.fit;
    const old = { fit: this.flown, calc: this.calc };
    this.fit = implantsLast(fit);
    try {
      void this.sheet;
    } catch (error) {
      this.fit = before;
      throw error;
    }
    const index = freed(old, { fit: this.flown, calc: this.calc }, this.sde);
    if (index !== null) this.#freed = this.fit.items[index]!;
    this.#history.push(this.fit);
    this.#show();
  }

  /** Says what the last change was, unless that is known. */
  name(text: string): void {
    this.#history.name(text);
    this.#show();
  }

  undo(count = 1): void {
    this.#history.undo(count);
    this.#show();
  }

  redo(count = 1): void {
    this.#history.redo(count);
    this.#show();
  }

  /** Throws when the skills could not be loaded, and then the choice stays as it was. The last call wins. */
  async setPilot(choice: PilotChoice): Promise<void> {
    const mine = ++this.#choices;
    let pilot = choice.pilot === this.choice.pilot ? this.pilot : null;
    if (choice.pilot !== this.choice.pilot && isCharacter(choice.pilot)) {
      try {
        pilot = await loadPilot(choice.pilot);
      } catch (error) {
        if (mine === this.#choices) throw error;
      }
    }
    if (mine !== this.#choices) return;
    this.choice = choice;
    this.pilot = pilot;
  }

  /** Fetches the chosen pilot again, because there may be newer skills. When that fails, the known ones stay. */
  async reloadPilot(): Promise<void> {
    const [mine, id] = [this.#choices, this.choice.pilot];
    if (!isCharacter(id)) return;
    const turn = ++this.#reloads[0]!;
    const pilot = await loadPilot(id);
    if (mine !== this.#choices || id !== this.choice.pilot || turn < this.#reloads[1]!) return;
    this.#reloads[1] = turn;
    this.pilot = pilot;
  }

  #show(): void {
    this.fit = this.#history.fit;
    this.past = this.#history.past;
    this.future = this.#history.future;
  }
}

/** The same fit when they already are, because History takes that for no change. */
function implantsLast(fit: Fit): Fit {
  const isImplant = ({ slot }: Fit['items'][number]) => slot.type === 'implant';
  const items = [...fit.items.filter((item) => !isImplant(item)), ...fit.items.filter(isImplant)];
  return items.every((item, i) => item === fit.items[i]) ? fit : { ...fit, items };
}

const isCharacter = (choice: string) => /^\d+$/.test(choice);

/** Null when nothing is stored about this character. */
export async function loadPilot(id: string): Promise<Pilot | null> {
  // A session that has ended answers with a redirect.
  const response = await fetch(`/pilot/${id}`, { redirect: 'error', headers: { accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The pilot did not load: ${response.status}`);
  return (await response.json()) as Pilot;
}

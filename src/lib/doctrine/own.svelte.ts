// What a doctrine is for one pilot of the account. Calculated in the browser, and nobody else gets it.
import type { Sde } from '@eveshipfit/sde-loader';
import type { Pilot } from '../bench/pilot.ts';
import { withoutValues } from '../bench/sheet.ts';
import { reasonText } from '../bench/texts.ts';
import { texts } from '../i18n.ts';
import { canFly, LEVELS, type Fly } from '../library/fly.ts';
import { partsOf, type Part } from '../market/parts.ts';
import { calculateFit, importFit } from '../sim/engine.ts';
import { allSkills, skillPlan } from '../sim/skills.ts';
import { statsFrom, type FitStats } from '../sim/stats.ts';
import type { DoctrineFit } from './types.ts';

const TEXTS = texts({
  de: {
    type: (id: number) => `Typ ${id}`,
    group: (id: number) => `Gruppe ${id}`,
    skill: (name: string, required: string, level: string) => `${name} ${required} (du hast ${level})`,
  },
  en: { type: (id) => `Type ${id}`, group: (id) => `Group ${id}`, skill: (name, required, level) => `${name} ${required} (you have ${level})` },
});

/** `lacks` says in words why it cannot be flown, the skills first. */
export type OwnRow = { stats: FitStats; fly: Fly; lacks: string[]; /** What is to be trained, for the game. */ plan: string[]; parts: Part[]; withoutValues: string[] };

/** With the skills of the pilot, and the implants of the fit: that is what the doctrine asks for. Throws when it cannot be read. */
export function ownRow(esf: string, { skills }: Pick<Pilot, 'skills'>, sde: Sde): OwnRow {
  const { fit } = importFit(esf, allSkills(sde, 5), skills);
  const calc = calculateFit(fit, { validate: true });
  const stats = statsFrom(fit, calc);
  const nameOf = (id: number) => sde.type(id)?.name ?? TEXTS.type(id);
  const groupOf = (id: number) => sde.group(id)?.name ?? TEXTS.group(id);
  const lacks = [
    ...stats.missingSkills.map(({ typeId, required, level }) => TEXTS.skill(nameOf(typeId), LEVELS[required]!, LEVELS[level]!)),
    ...stats.violations.map(({ target, rule }) => `${target.type === 'ship' ? '' : `${nameOf(fit.items[target.index]!.type_id)}: `}${reasonText(rule, nameOf, groupOf)}`),
  ];
  return { stats, fly: canFly(stats), lacks: [...new Set(lacks)], plan: skillPlan(stats.missingSkills, skills, sde), parts: partsOf(fit, calc, sde), withoutValues: withoutValues(fit, sde) };
}

/** One fit after the other, so that the page answers meanwhile. */
export class OwnState {
  readonly #sde: Sde;
  /** Another one for each run, so that an old one ends. */
  #turn = 0;
  /** By the id of the fit. Null for one that cannot be read. */
  rows = $state.raw(new Map<string, OwnRow | null>());
  done = $state(0);

  constructor(sde: Sde) {
    this.#sde = sde;
  }

  start(doctrine: { positions: { fits: Pick<DoctrineFit, 'id' | 'esf'>[] }[] }, pilot: Pick<Pilot, 'skills'>): void {
    this.stop();
    [this.rows, this.done] = [new Map(), 0];
    void this.#run(doctrine.positions.flatMap(({ fits }) => fits), pilot, this.#turn);
  }

  stop(): void {
    this.#turn++;
  }

  async #run(fits: { id: string; esf: string }[], pilot: Pick<Pilot, 'skills'>, turn: number): Promise<void> {
    for (const { id, esf } of fits) {
      // First, so that what has started this is drawn before.
      await new Promise((go) => setTimeout(go));
      if (turn !== this.#turn) return;
      let row: OwnRow | null = null;
      try {
        row = ownRow(esf, pilot, this.#sde);
      } catch (error) {
        console.error(error);
      }
      this.rows = new Map(this.rows).set(id, row);
      this.done = this.rows.size;
    }
  }
}

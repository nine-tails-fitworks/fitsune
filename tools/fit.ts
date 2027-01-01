// Fit report on the command line, see README.de.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { text as readAll } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { calculateFit, FitImportError, importFit } from '../src/lib/sim/engine.ts';
import { initEngineFromFiles } from '../src/lib/sim/engine.node.ts';
import { allSkills } from '../src/lib/sim/skills.ts';
import { statsFrom, type FitStats, type Layer } from '../src/lib/sim/stats.ts';
import { dpsCurve, TARGETS } from '../src/lib/sim/target.ts';
import { readSdeState } from '../src/worker/sde-update.ts';

const number = (value: number, digits = 0) =>
  value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (share: number) => `${number(share * 100)} %`;
/** Fits come from strangers: control characters could steer the terminal. */
const printable = (text: string) => text.replaceAll(/\s+/g, ' ').replaceAll(/\p{C}/gu, '');
const line = (label: string, value: string) => console.log(label.padEnd(16) + value);

function parseSkillLevel(value: string): 0 | 1 | 2 | 3 | 4 | 5 {
  if (!/^[0-5]$/.test(value)) throw new Error('--skills braucht eine Stufe von 0 bis 5.');
  return Number(value) as 0 | 1 | 2 | 3 | 4 | 5;
}

function parseTarget(value: string): (typeof TARGETS)[keyof typeof TARGETS] {
  if (!Object.hasOwn(TARGETS, value)) throw new Error(`Unbekanntes Ziel. Möglich sind: ${Object.keys(TARGETS).join(', ')}`);
  return TARGETS[value as keyof typeof TARGETS];
}

function explain(error: unknown): string {
  if (error instanceof FitImportError) {
    switch (error.code) {
      case 'EMPTY':
        return 'Der Text ist leer.';
      case 'TOO_LARGE':
        return 'Der Text ist zu groß für einen Fit (höchstens 64 KB, 1000 Zeilen und 512 Teile).';
      case 'UNKNOWN_TYPE':
        return `Unbekanntes Teil: ${error.typeName}`;
      case 'NOT_A_FIT':
        return `Das ist kein Fit in einem bekannten Format (${error.message}).`;
      case 'TIMEOUT':
        return 'Das Lesen des Fits hat zu lange gedauert.';
    }
  }
  return error instanceof Error ? error.message : String(error);
}

function printStats(stats: FitStats): void {
  const layer = (l: Layer) =>
    `${number(l.ehp).padStart(9)}   EM ${percent(l.resist.em)}, Therm ${percent(l.resist.thermal)}, ` +
    `Kin ${percent(l.resist.kinetic)}, Exp ${percent(l.resist.explosive)}`;
  const { repair, capacitor, resources } = stats;
  const left = ({ used, total }: { used: number; total: number }) =>
    `${number(total - used, 1)} frei von ${number(total, 1)}${used > total ? '  ZU VIEL' : ''}`;

  line('DPS', `${number(stats.dps.total, 1)} (mit Nachladen ${number(stats.dps.withReload, 1)}, Drohnen ${number(stats.dps.drones, 1)})`);
  line('Volley', number(stats.volley.total));
  line('EHP', number(stats.ehp));
  line('  Schild', layer(stats.shield));
  line('  Panzer', layer(stats.armor));
  line('  Hülle', layer(stats.hull));
  line(
    'Rep (EHP/s)',
    `Schild ${number(repair.shieldBoost.effective, 1)}, Panzer ${number(repair.armor.effective, 1)}, ` +
      `Hülle ${number(repair.hull.effective, 1)}, Schild passiv ${number(repair.shieldPassive.effective, 1)}`,
  );
  line(
    'Cap',
    capacitor.stable
      ? `stabil bei ${number(capacitor.stablePercent ?? 0, 1)} %`
      : `leer nach ${number(capacitor.lastsSeconds ?? 0)} s`,
  );
  line('Geschwindigkeit', `${number(stats.speed)} m/s, Align ${number(stats.alignTime, 1)} s, Signatur ${number(stats.signature)} m`);
  line('CPU', left(resources.cpu));
  line('Powergrid', left(resources.powergrid));
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      skills: { type: 'string', default: '5' },
      target: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });
  const [file] = positionals;
  if (!file || positionals.length > 1) {
    throw new Error('Aufruf: npm run fit -- <datei|-> [--skills 0..5] [--target <ziel>] [--json]');
  }
  const level = parseSkillLevel(values.skills);
  const target = values.target === undefined ? null : parseTarget(values.target);
  const text = file === '-' ? await readAll(process.stdin) : readFileSync(file, 'utf8');

  // The folder that sde:update writes.
  const dataDir = process.env.DATA_DIR || 'data';
  const state = await readSdeState(dataDir);
  const { build, sde } = initEngineFromFiles(state ? join(dataDir, 'sde', state.current) : undefined);
  const { fit } = importFit(text, allSkills(sde, 5), allSkills(sde, level));
  const calc = calculateFit(fit, { validate: true });
  const stats = statsFrom(fit, calc);
  if (values.json) return console.log(JSON.stringify(stats, null, 2));

  const typeName = (id: number) => sde.type(id)?.name ?? `Typ ${id}`;
  console.log(`${typeName(fit.ship.type_id)} „${printable(fit.name ?? '')}“, alle Skills auf ${level}\n`);
  printStats(stats);

  if (target) {
    const curve = dpsCurve(fit, calc, target);
    console.log(`\nGegen: ${target.name} (Momentaufnahme, kein ganzer Kampf)`);
    line('Beste Entfernung', ` ${number(curve.best.distance / 1000, 1)} km mit ${number(curve.best.dps, 1)} DPS`);
    if (curve.dronesEstimated) console.log('Drohnen sind geschätzt, ohne Flugzeit zum Ziel.');
    for (const index of curve.notCalculated) {
      console.log(`Nicht gegen das Ziel berechnet: ${typeName(fit.items[index]!.type_id)}`);
    }
  }
  if (stats.violations.length > 0) {
    console.log('\nDieser Fit verstößt gegen Regeln im Spiel:');
    for (const { target: where, rule } of stats.violations) {
      const item = where.type === 'ship' ? 'Schiff' : typeName(fit.items[where.index]!.type_id);
      console.log(`- ${item}: ${rule.type === 'resource' ? `${rule.resource} reicht nicht` : rule.type}`);
    }
  }
  if (stats.missingSkills.length > 0) {
    console.log('\nFehlende Skills:');
    for (const skill of stats.missingSkills) console.log(`- ${typeName(skill.typeId)} ${skill.required} (hat ${skill.level})`);
  }
  console.log(`\nDatenstand: EVE-Build ${build}`);
}

try {
  await main();
} catch (error) {
  console.error(printable(explain(error)));
  process.exitCode = 1;
}

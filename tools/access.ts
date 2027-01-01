// Who may log in, for a server without an operator in the pages and as the way out: npm run access
import { parseArgs } from 'node:util';
import { addEntries, entrySchema, outside, readAccess, removeEntry, setOnlyListed, type Entry } from '../src/lib/server/access.ts';
import { findNamed } from '../src/lib/server/advisor/giving.ts';
import { ADVISOR_TEXTS } from '../src/lib/advisor/texts.ts';
import { getConfig } from '../src/lib/server/config.ts';
import { connect } from '../src/lib/server/db.ts';
import { EsiError } from '../src/lib/server/esi.ts';

const HELP = `npm run access                              zeigt, was gilt
npm run access -- erlauben <Name>           setzt auf die Liste, wer hinein darf
npm run access -- sperren <Name>            sperrt
npm run access -- entfernen <Name>          nimmt von der Liste
npm run access -- schliessen --ja           nur noch, wer auf der Liste steht
npm run access -- oeffnen                   alle außer den Gesperrten

--art=charakter, --art=corporation oder --art=allianz, wenn mehrere so heißen
--notiz="..." für erlauben und sperren`;

const { kinds } = ADVISOR_TEXTS.sharing;
const describe = ({ id, list, kind, name, note }: Entry) => `${list === 'allowed' ? 'darf hinein' : 'gesperrt   '}  ${kinds[kind]} ${name}${note ? ` (${note})` : ''}  ${id}`;
const loggedOut = (accounts: number) => `Damit abgemeldete Konten: ${accounts}.`;

/** What to say. Throws a Refusal for what does not work. */
class Refusal extends Error {}

async function run(): Promise<string> {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { art: { type: 'string' }, notiz: { type: 'string' }, ja: { type: 'boolean' } } });
  } catch {
    throw new Refusal(HELP);
  }
  const { positionals: [command = 'zeigen', ...words], values: { art, notiz, ja } } = parsed;
  const name = words.join(' ').trim();
  const { onlyListed, entries } = await readAccess(sql);

  if (command === 'zeigen') return [onlyListed ? 'Hinein darf nur, wer auf der Liste steht.' : 'Hinein dürfen alle außer den Gesperrten.', ...entries.map(describe)].join('\n');
  if (command === 'oeffnen' || command === 'öffnen') {
    await setOnlyListed(sql, false);
    return 'Jetzt darf jeder hinein, der nicht gesperrt ist.';
  }
  if (command === 'schliessen' || command === 'schließen') {
    if (!ja) {
      const { accounts, out } = await outside(sql);
      throw new Refusal(`${out} von ${accounts} Konten wären dann draußen. Wiederhole den Befehl mit --ja.`);
    }
    return `Jetzt darf nur noch hinein, wer auf der Liste steht. ${loggedOut(Number(await setOnlyListed(sql, true)))}`;
  }
  const isKind = ({ kind }: Pick<Entry, 'kind'>) => art === undefined || kinds[kind].toLowerCase() === art.toLowerCase();
  if (command === 'entfernen' && name) {
    const hits = entries.filter((entry) => isKind(entry) && (entry.id === name || entry.name.toLowerCase() === name.toLowerCase()));
    if (hits.length === 0) throw new Refusal(`Auf keiner Liste steht ${name}.`);
    if (hits.length > 1) throw new Refusal(`Mehrere Einträge heißen so. Nimm die Nummer am Ende der Zeile statt des Namens:\n${hits.map(describe).join('\n')}`);
    return `${name} ist entfernt. ${loggedOut(Number(await removeEntry(sql, hits[0]!.id)))}`;
  }
  if ((command === 'erlauben' || command === 'sperren') && name) {
    const found = (await findNamed('operator', [name])).filter(isKind);
    if (found.length === 0) throw new Refusal(ADVISOR_TEXTS.sharing.nothing(name));
    if (found.length > 1) throw new Refusal(`Mehrere heißen so: ${found.map(({ kind }) => kinds[kind]).join(', ')}. Sag mit --art, wen du meinst.`);
    const { kind, id: eveId, name: known } = found[0]!;
    const entry = entrySchema.safeParse({ list: command === 'erlauben' ? 'allowed' : 'blocked', kind, eveId, name: known, note: notiz });
    if (!entry.success) throw new Refusal('Eine Notiz hat höchstens 200 Zeichen.');
    const result = await addEntries(sql, [entry.data]);
    if (result === 'EXISTS') throw new Refusal(`${known} steht schon auf dieser Liste.`);
    if (result === 'FULL') throw new Refusal('Diese Liste ist voll. Entferne zuerst einen Eintrag.');
    return `${kinds[kind]} ${known} ${command === 'erlauben' ? 'steht auf der Liste, wer hinein darf' : 'ist gesperrt'}. ${loggedOut(result.ended)}`;
  }
  throw new Refusal(HELP);
}

// The lines of the log are for the server.
console.info = () => {};
const sql = connect(getConfig().databaseUrl, 2);
try {
  console.log(await run());
  if (getConfig().ai.owner === null) console.log('Achtung: Hier steht keine OWNER_CHARACTER_ID. Darum gelten Modus und Listen auch für dich.');
} catch (error) {
  // Errors of postgres.js carry the parameters.
  if (error instanceof Refusal) console.error(error.message);
  else if (error instanceof EsiError) console.error('EVE antwortet gerade nicht. Versuche es gleich noch einmal.');
  else console.error(`failed: ${(error as { code?: string }).code ?? 'UNKNOWN'}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}

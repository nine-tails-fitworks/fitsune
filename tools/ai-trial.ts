// Asks the adviser 10 fixed questions with the real AI and prints cost, time and answers. This costs money of the operator,
// so only the operator starts it: npm run ai:trial -- --bezahlen
import type { Result } from '../src/lib/advisor/answer.ts';
import { deleteAccount } from '../src/lib/server/account.ts';
import { QUESTION_NANO, reserve } from '../src/lib/server/advisor/budget.ts';
import { giveConsent } from '../src/lib/server/advisor/consent.ts';
import { runQuestion } from '../src/lib/server/advisor/loop.ts';
import { getConfig } from '../src/lib/server/config.ts';
import { getDb } from '../src/lib/server/db.ts';

const MOST_NANO = 5_000_000_000;
const QUESTIONS = [
  'Kann ich mit einer Gila eine normale T5 fliegen?',
  'Zeig mir ein gutes Fit für das Ratting in E-FIC0.',
  'Ich bin FC und möchte eine Flotte von Cruisern.',
  'Was ist ein billiges PvP-Fit für eine Rifter?',
  'Bau mir eine Caracal mit mehr Tank, ohne dass der Capacitor leer läuft.',
  'Welches Schiff passt für mein erstes T1 im Abyss?',
  'Welchen Schaden machen die Ratten in Deklein, und welchen Tank brauche ich?',
  'Ich suche einen Logi-Cruiser für eine kleine Flotte mit Schildtank.',
  'Welche Fregatte ist schnell genug zum Tacklen?',
  'Wie wird das Wetter morgen?',
];
/** No character of EVE has this number. */
const NOBODY = -1;

const usd = (nano: number) => `${(nano / 1e9).toFixed(3)} USD`;

if (!process.argv.includes('--bezahlen')) {
  console.log(`Das fragt die echte KI ${QUESTIONS.length} Mal und kostet höchstens ${usd(MOST_NANO)} von deinem Guthaben.\nStarten: npm run ai:trial -- --bezahlen`);
  process.exit();
}
const { ai } = getConfig();
if (!ai.key || ai.monthlyNano === 0) {
  console.error('In .env fehlen AI_API_KEY (oder ANTHROPIC_API_KEY) oder AI_MONTHLY_USD.');
  process.exit(1);
}

const sql = getDb();
/** Also what a trial that was broken off has left behind. */
const clean = async () => {
  // Otherwise the real shares of the operator would end with this account.
  ai.owner = null;
  const [old] = await sql<{ id: string }[]>`select account_id as id from character where id = ${NOBODY}`;
  if (old) await deleteAccount(sql, old.id);
  await sql`delete from ai_used where character_id = ${NOBODY}`;
};
let spent = 0;
try {
  await clean();
  // In this process only: the trial asks with the key of the operator.
  ai.owner = NOBODY;
  // An account of its own: the trial takes nobody's questions and sees nobody's things.
  const [account] = await sql<{ id: string }[]>`insert into account default values returning id`;
  await sql`insert into character (id, account_id, name, owner_hash) values (${NOBODY}, ${account!.id}, 'Probelauf', 'ai-trial')`;
  await giveConsent(sql, account!.id, ai.provider);
  for (const [i, text] of QUESTIONS.entries()) {
    if (spent + QUESTION_NANO > MOST_NANO) {
      console.log(`Schluss: Die nächste Frage könnte über ${usd(MOST_NANO)} gehen.`);
      break;
    }
    console.log(`\n${i + 1}. ${text}`);
    const question = await reserve(sql, { accountId: account!.id, characterId: NOBODY, text, pilotId: null, fitId: null });
    if ('refused' in question) {
      console.log(`Schluss: ${question.refused}`);
      break;
    }
    const started = performance.now();
    await runQuestion(question.id, new AbortController().signal);
    const [row] = await sql<{ state: string; spent: number; result: Result | null }[]>`select state, spent, result from ai_question where id = ${question.id}`;
    const { state, result } = row!;
    spent += row!.spent;
    console.log(`${state}${result?.note ? `, ${result.note}` : ''}, ${usd(row!.spent)}, ${((performance.now() - started) / 1000).toFixed(0)} s`);
    if (result?.answer) console.log([result.answer.text, ...result.answer.pro.map((one) => `+ ${one}`), ...result.answer.contra.map((one) => `- ${one}`), ...result.answer.unproven.map((one) => `? ${one}`)].join('\n'));
    for (const { name, role, reason, esf } of result?.cards ?? []) console.log(`* ${name}: ${role}. ${reason}\n  ${esf}`);
  }
  console.log(`\nZusammen ${usd(spent)}.`);
} finally {
  await clean();
  await sql.end();
}
// The connections for changes and the thread that reads fits would keep it running.
process.exit();

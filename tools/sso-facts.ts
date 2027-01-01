// Facts about a real login, for docs/eve-app-einrichten.md. Prints no token, owner, id or answer.
// npm run sso:facts -- "<character name>" [--widerruf], while npm run dev runs.
import { parseArgs } from 'node:util';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import { z } from 'zod';
import { getSso, SsoError } from '../src/lib/server/auth/sso.ts';
import { getConfig } from '../src/lib/server/config.ts';
import { connect, type Sql } from '../src/lib/server/db.ts';
import { esi, EsiError } from '../src/lib/server/esi.ts';
import { errorCode } from '../src/lib/server/log.ts';
import { GROUPS } from '../src/lib/server/scopes.ts';
import { accessToken, decryptToken, takeToken } from '../src/lib/server/tokens.ts';

// The log of the app names character ids. Only the word of a refused check gets through.
for (const level of ['info', 'warn', 'error'] as const) {
  console[level] = (line: unknown) => {
    const check = /"check":"([a-z, ]+)"/.exec(String(line))?.[1];
    if (check) console.log(`Token abgelehnt, Prüfung: ${check}`);
  };
}

type Character = { id: number; accountId: string; scopes: string[] };

const USAGE = 'Aufruf: npm run sso:facts -- "Name des Charakters" [--widerruf]';

/** Revokes a token that is stored nowhere any more. False, and said, when EVE did not confirm it. */
async function endAtEve(token: string): Promise<boolean> {
  try {
    await getSso().revoke(token);
    return true;
  } catch {
    console.log(
      'Achtung: Ein Token ließ sich nicht widerrufen, es kann noch gültig sein. Entferne Fitsune in deinem EVE-Konto auf der Seite ' +
        '„Third-Party Applications“.',
    );
    process.exitCode = 1;
    return false;
  }
}

async function storedToken(sql: Sql, id: number): Promise<string | null> {
  const [row] = await sql<{ ciphertext: Buffer; keyId: string }[]>`
    select ciphertext, key_id as "keyId" from character_token where character_id = ${id}`;
  return row ? decryptToken(row, id, getConfig().tokenKeys) : null;
}

/** What ESI says to this access token, with the first permission that can be read. */
async function askEsi({ id, accountId, scopes }: Character, token: string): Promise<string> {
  const what = scopes.includes(GROUPS.skills.scopes[0]) ? 'skills' : scopes.includes(GROUPS.fitsRead.scopes[0]) ? 'fittings' : null;
  if (!what) return 'nicht geprüft (keine Leseberechtigung)';
  try {
    const schema: z.ZodType = what === 'skills' ? z.object({ skills: z.array(z.unknown()) }) : z.array(z.unknown());
    await esi({ path: `/characters/${id}/${what}`, schema, group: 'char-detail' }, { token, characterId: id, accountId, granted: async () => {} });
    return 'angenommen';
  } catch (error) {
    if (!(error instanceof EsiError)) throw error;
    return error.code === 'FORBIDDEN' ? 'abgelehnt' : `nicht klar (${error.code})`;
  }
}

/**
 * Revokes the stored token and reports how EVE treats it afterwards. Every line states only what was seen: without a
 * confirmed revocation there is no "afterwards", and an outage is no answer.
 */
async function revocation(sql: Sql, character: Character, access: string): Promise<void> {
  // A refusal afterwards only means something when ESI accepted the token before.
  const esiBefore = await askEsi(character, access);
  // As the app does it, and this way the revoked token is exactly the one that is tried afterwards.
  const taken = await sql.begin((tx) => takeToken(tx, character.id));
  if (!taken) throw new Error('Es ist kein Token mehr gespeichert. Nichts widerrufen.');
  const token = decryptToken(taken, character.id, getConfig().tokenKeys);
  if (!(await endAtEve(token))) {
    console.log('Widerruf von EVE nicht bestätigt. Über die Wirkung eines Widerrufs sagt dieser Lauf nichts.');
    return;
  }
  console.log('Widerruf von EVE bestätigt');

  const esiAfter = esiBefore === 'angenommen' ? await askEsi(character, access) : null;
  if (esiAfter === 'angenommen' || esiAfter === 'abgelehnt') console.log(`Access-Token nach dem Widerruf bei ESI ${esiAfter}`);
  else console.log(`Access-Token bei ESI nicht prüfbar: ${esiAfter ?? `vor dem Widerruf ${esiBefore}`}`);

  const sso = getSso();
  let alive = null as string | null;
  try {
    ({ refreshToken: alive } = await sso.refresh(token, async (rotated) => void (alive = rotated)));
  } catch (error) {
    if (!(error instanceof SsoError)) throw error;
    // INVALID_TOKEN: EVE did give tokens, only the check refused them.
    if (error.code === 'INVALID_TOKEN') alive ??= token;
    else if (error.code !== 'INVALID_GRANT' && alive === null) {
      console.log(`Nicht klar: Erneuern nach dem Widerruf fehlgeschlagen (${error.code})`);
      return;
    }
  }
  if (alive !== null) {
    console.log('Erneuern nach dem Widerruf klappt noch: der Widerruf wirkt nicht sofort');
    await endAtEve(alive);
    return;
  }
  console.log('Erneuern mit totem Token: invalid_grant');
  const again = await sso.revoke(token).then(() => 'ohne Fehler', () => 'nicht klar (Fehler oder EVE nicht erreicht)');
  console.log(`Widerruf eines toten Tokens: ${again}`);
}

function readArguments() {
  try {
    return parseArgs({ allowPositionals: true, options: { widerruf: { type: 'boolean' } } });
  } catch {
    throw new Error(USAGE);
  }
}

async function main(): Promise<void> {
  // Without "--" npm takes an option for itself, and the tool would run without it.
  if (Object.keys(process.env).some((name) => /^npm_config_wid/i.test(name))) throw new Error(USAGE);
  const { values, positionals } = readArguments();
  const [name] = positionals;
  if (!name || positionals.length > 1) throw new Error(USAGE);
  if (values.widerruf) {
    console.log('Achtung: Dieses Token wird widerrufen. Der Charakter hat danach in Fitsune keine Berechtigungen mehr.');
  }
  const sql = connect(getConfig().databaseUrl);
  try {
    const [character] = await sql<Character[]>`
      select character.id, account_id as "accountId", scopes
      from character join character_token on character_id = character.id where name = ${name}`;
    if (!character) {
      throw new Error('Für diesen Namen ist kein gespeichertes Token da. Prüfe den Namen und die Berechtigungen auf „Crew“.');
    }
    const before = await storedToken(sql, character.id);
    const access = await accessToken(sql, character.accountId, character.id, character.scopes[0]!);
    const { iss, scp } = decodeJwt(access);
    // Renewing has checked signature, issuer and owner.
    console.log(`Algorithmus ${decodeProtectedHeader(access).alg}`);
    console.log(`Aussteller ${iss}`);
    console.log('owner vorhanden');
    console.log(`Berechtigungen im Token: ${[scp].flat().join(', ')}`);
    console.log('redirect_uri beim Code-Tausch nicht nötig: die Anmeldung hat ohne geklappt');
    console.log(`Refresh-Token ${before === (await storedToken(sql, character.id)) ? 'ist gleich geblieben' : 'hat gewechselt'}`);
    if (values.widerruf) await revocation(sql, character, access);
  } finally {
    await sql.end();
  }
}

try {
  await main();
} catch (error) {
  // Own messages only: others can quote values.
  const own = error instanceof Error && error.constructor === Error && !('code' in error);
  console.log(own ? error.message : `Fehlgeschlagen (${errorCode(error)}). Läuft "npm run dev"?`);
  process.exitCode = 1;
}

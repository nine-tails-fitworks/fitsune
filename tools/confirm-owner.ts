// Says that whoever has the character of OWNER_CHARACTER_ID now is the owner, after a sale or a move to another EVE account: npm run owner:confirm
import { acceptOwner } from '../src/lib/server/advisor/shares.ts';
import { getConfig } from '../src/lib/server/config.ts';
import { connect } from '../src/lib/server/db.ts';

const sql = connect(getConfig().databaseUrl, 1);
try {
  const name = await acceptOwner(sql);
  if (name === null) {
    console.error('In .env fehlt OWNER_CHARACTER_ID, oder dieser Charakter ist nicht in Fitsune. Melde dich zuerst mit ihm an.');
    process.exitCode = 1;
  } else console.log(`Wer jetzt mit ${name} in Fitsune angemeldet ist, ist der Besitzer und fragt mit deinem Schlüssel. Beendete Freigaben musst du neu erteilen.`);
} catch (error) {
  // Errors of postgres.js carry the parameters.
  console.error(`failed: ${(error as { code?: string }).code ?? 'UNKNOWN'}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}

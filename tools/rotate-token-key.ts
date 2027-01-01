// Moves all stored refresh tokens and own keys of players to the first key of TOKEN_KEYS: node tools/rotate-token-key.ts
import { getConfig } from '../src/lib/server/config.ts';
import { connect } from '../src/lib/server/db.ts';
import { keyContext } from '../src/lib/server/advisor/key.ts';
import { seal, tokenContext, unseal, type SealContext, type StoredToken } from '../src/lib/server/tokens.ts';

/** Every table with secrets, the column that names its row, and what binds a secret to that row. */
const TABLES = [
  { table: 'character_token', column: 'character_id', context: (id: string) => tokenContext(Number(id)) },
  { table: 'ai_key', column: 'account_id', context: keyContext },
] satisfies { table: string; column: string; context: (id: string) => SealContext }[];

async function main(): Promise<void> {
  const { databaseUrl, tokenKeys } = getConfig();
  const active = tokenKeys[0]!.id;
  const sql = connect(databaseUrl);
  try {
    let [moved, left] = [0, 0];
    for (const { table, column, context } of TABLES) {
      for (const { id } of await sql<{ id: string }[]>`select ${sql(column)}::text as id from ${sql(table)} where key_id <> ${active}`) {
        // One short transaction per row, so that running servers never wait long.
        moved += await sql.begin(async (tx) => {
          const [row] = await tx<StoredToken[]>`
            select ciphertext, key_id as "keyId" from ${tx(table)} where ${tx(column)} = ${id} and key_id <> ${active} for update`;
          if (!row) return 0;
          let secret: string;
          try {
            secret = unseal(row, context(id), tokenKeys);
          } catch {
            return 0;
          }
          const { ciphertext, keyId } = seal(secret, context(id), tokenKeys);
          // updated_at stays: the token is the same, and servers bind their access tokens to it.
          await tx`update ${tx(table)} set ciphertext = ${ciphertext}, key_id = ${keyId} where ${tx(column)} = ${id}`;
          return 1;
        });
      }
      // Counted at the end, so that a row a server wrote with an old key in the meantime is noticed too.
      const [row] = await sql<{ left: number }[]>`select count(*)::int as left from ${sql(table)} where key_id <> ${active}`;
      left += row!.left;
    }
    // In a container that was only restarted this is still the old one.
    console.log(`active key: ${active}, re-encrypted: ${moved}, still on another key: ${left}`);
    if (left > 0) process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

try {
  await main();
} catch (error) {
  // Errors of postgres.js carry the parameters. Those of the settings name only the setting.
  const { code, message } = error as { code?: string; message: string };
  console.error(code ? `failed: ${code}` : message);
  process.exitCode = 1;
}

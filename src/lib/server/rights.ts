import type { Sql } from './db.ts';

/** What the app tidies up by itself after large changes. Without the right PostgreSQL would skip it and only say so. */
const TIDIED = ['library_fit', 'library_sighting'];

/**
 * Gives the login of the running app its rights: it reads and writes rows, and can change, empty or delete no table. Runs
 * after every migration, because new tables and a restored database have none yet. With a password the role is made when
 * it is missing, and gets this password; that needs the right to make roles.
 */
export async function giveRights(sql: Sql, role: string, password?: string): Promise<void> {
  await sql.begin(async (tx) => {
    const [found] = await tx<{ strong: boolean }[]>`
      select rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls or pg_has_role(oid, current_user::regrole, 'member') as strong
      from pg_roles where rolname = ${role}`;
    if (!found && !password) throw new Error(`Den Datenbankbenutzer ${role} aus DATABASE_APP_ROLE gibt es nicht. Lege ihn an, siehe docs/betrieb/e-server-ohne-container.md.`);
    if (found?.strong) throw new Error(`Der Datenbankbenutzer ${role} aus DATABASE_APP_ROLE darf zu viel. Fitsune braucht dafür einen eigenen ohne besondere Rechte.`);
    if (password) {
      // These commands take no parameters, so PostgreSQL itself puts the quotes.
      const [row] = await tx<{ command: string }[]>`select format(${found ? 'alter role %I login password %L' : 'create role %I login password %L'}, ${role}::text, ${password}::text) as command`;
      await tx.unsafe(row!.command);
    }
    // A careful administrator has taken this from everybody.
    const [here] = await tx<{ name: string }[]>`select current_database() as name`;
    await tx`grant connect on database ${tx(here!.name)} to ${tx(role)}`;
    await tx`revoke all on all tables in schema public from ${tx(role)}`;
    await tx`grant select, insert, update, delete on all tables in schema public to ${tx(role)}`;
    await tx`revoke insert, update, delete on migration from ${tx(role)}`;
    await tx`grant maintain on ${tx(TIDIED)} to ${tx(role)}`;
    await tx`grant usage, select on all sequences in schema public to ${tx(role)}`;
  });
}

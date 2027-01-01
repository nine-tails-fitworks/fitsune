// The file .env: read, written and completed. Without the database, so that the image for servers can use it.
import { existsSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { normalize } from 'node:path';
import { parseEnv } from 'node:util';

/** A problem the player can solve: shown as it is, without a stack trace. */
export class DevError extends Error {}

export const parseEnvText = (text: string) => parseEnv(text.replace(/^\uFEFF/, ''));

/** The command for the backups as this copy of Fitsune can run it: a finished package brings Node, but no npm. */
export function backupCommand(what: 'list' | 'restore'): string {
  const node = ['node/node.exe', 'node/node'].find((path) => existsSync(path));
  if (node) return `${normalize(node)} --env-file-if-exists=.env ${normalize('tools/backup.ts')} ${what}`;
  return what === 'list' ? 'npm run backup:list' : 'npm run backup:restore --';
}

/** Anything but UTF-8 would be rewritten with characters lost, so it stops here. */
export function readEnvText(bytes: Buffer): string {
  let text: string | null = null;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    // Said below.
  }
  // UTF-16 without a mark reads as UTF-8 full of zeros.
  if (text !== null && !text.includes('\0')) return text;
  throw new DevError(
    'Die Datei .env ist nicht als UTF-8 gespeichert. Speichere sie im Editor mit „Speichern unter“ und der Codierung ' +
      '„UTF-8“. Sie wurde nicht verändert.',
  );
}

/** Never a half-written file: it may hold the player's secret, and no copy of it stays behind. */
export async function writeEnv(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  // The mode only counts for a new file.
  await rm(temporary, { force: true });
  try {
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Appends what is missing. Existing lines stay; an empty one is only filled when its name is in `generated`, which nobody types by hand. */
export function fillEnv(text: string, wanted: Record<string, string>, generated: string[]): string {
  const present = parseEnvText(text);
  let result = text;
  for (const [name, value] of Object.entries(wanted)) {
    if (present[name] === undefined) {
      if (result && !result.endsWith('\n')) result += '\n';
      result += `${name}=${value}\n`;
    } else if (!present[name] && generated.includes(name)) {
      const empty = new RegExp(`^(\\uFEFF?[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=)[ \\t]*(?:""|'')?[ \\t]*(?=\\r?$)`, 'gm');
      result = result.replace(empty, (_, start: string) => start + value);
    }
  }
  return result;
}

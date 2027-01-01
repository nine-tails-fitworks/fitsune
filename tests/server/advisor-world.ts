// A full account, a small library and the fake AI, for the tests of the adviser. The questions run in the process of the test.
import { vi } from 'vitest';
import type { Result } from '../../src/lib/advisor/answer.ts';
import type { Activity } from '../../src/lib/library/activity.ts';
import { coreOf } from '../../src/lib/library/fly.ts';
import { syncAssets } from '../../src/lib/server/assets.ts';
import { reserve, type About } from '../../src/lib/server/advisor/budget.ts';
import { giveConsent } from '../../src/lib/server/advisor/consent.ts';
import { runQuestion } from '../../src/lib/server/advisor/loop.ts';
import { getConfig } from '../../src/lib/server/config.ts';
import { getDb, type Sql } from '../../src/lib/server/db.ts';
import { readPasted } from '../../src/lib/server/fits/reader.ts';
import { createFit } from '../../src/lib/server/fits/store.ts';
import type { NpcCount } from '../../src/lib/server/library/npcs.ts';
import { storeDay, type LibraryFit } from '../../src/lib/server/library/store.ts';
import { expedite, syncAccount } from '../../src/lib/server/sync.ts';
import { startFakeAi, type FakeAi, type FakeTurn } from '../../tools/fake-ai/server.ts';
import { startFakeEve, type FakeEve } from '../../tools/fake-eve/server.ts';
import { OWNER, shareOperator } from './ai-payers.ts';
import { testDatabase, type TestDatabase } from './database.ts';
import { gameData, type GameData } from './game-data.ts';
import { startApp, type App, type Client } from './harness.ts';

export * from '../advisor-turns.ts';
export const ASK = 'POST /v1/messages';
export const COUNT = 'POST /v1/messages/count_tokens';
export const [MARA, ALPHA] = [90000001, 90000002];
export const [DEKLEIN, EFIC0, GURISTAS] = [10000035, 30002922, 500010];
export const KEY = 'sk-ant-operator';

export const RIFTER = `[Rifter, Rifter]
Damage Control II
Gyrostabilizer II

5MN Microwarpdrive II
Warp Scrambler II

200mm AutoCannon II, EMP S
200mm AutoCannon II, EMP S
200mm AutoCannon II, EMP S`;
export const CARACAL = `[Caracal, Caracal]
Damage Control II
Ballistic Control System II

10MN Afterburner II
Large Shield Extender II

Heavy Missile Launcher II, Scourge Heavy Missile
Heavy Missile Launcher II, Scourge Heavy Missile`;
export const THORAX = `[Thorax, Thorax]
Damage Control II
Magnetic Field Stabilizer II

10MN Afterburner II
Warp Scrambler II

Heavy Electron Blaster II, Antimatter Charge M
Heavy Electron Blaster II, Antimatter Charge M`;
/** Eight guns of battleships on a frigate. */
export const IMPOSSIBLE = `[Rifter, Rifter]
800mm Repeating Cannon II
800mm Repeating Cannon II
800mm Repeating Cannon II`;

export type World = Awaited<ReturnType<typeof startWorld>>;

export async function startWorld() {
  const [eve, ai, database, data]: [FakeEve, FakeAi, TestDatabase, GameData] = await Promise.all([startFakeEve(), startFakeAi(), testDatabase(), gameData()]);
  const env = {
    DATABASE_URL: database.url, EVE_CLIENT_ID: 'test-client', EVE_CLIENT_SECRET: 'test-client-secret-0001', ESI_CONTACT: 'test@fitsune.invalid',
    TOKEN_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, EVE_SSO_URL: eve.url, EVE_ESI_URL: eve.url, DATA_DIR: data.dir, AI_URL: ai.url, ANTHROPIC_API_KEY: KEY, AI_MONTHLY_USD: '20', OWNER_CHARACTER_ID: String(OWNER),
  };
  for (const [name, value] of Object.entries({ ...env, ORIGIN: 'http://127.0.0.1:1' })) vi.stubEnv(name, value);
  getConfig();
  const app: App = await startApp(env);
  const { sql }: { sql: Sql } = database;
  return {
    eve, ai, sql, app, database,
    async stop() {
      vi.unstubAllEnvs();
      await app.stop();
      await getDb().end();
      await database.drop();
      await Promise.all([eve.stop(), ai.stop(), data.remove()]);
    },
    async reset() {
      for (const table of ['account', 'ai_month', 'ai_used', 'ai_share', 'ai_owner', 'library_fit', 'library_day', 'npc_seen', 'market_orders']) await sql`delete from ${sql(table)}`;
      eve.requests.length = 0;
      ai.requests.length = 0;
      ai.answers.clear();
      ai.rejected.clear();
      ai.script([]);
    },
    /** A player who has agreed and may ask 10 questions at the cost of the operator, logged in with this character. */
    async player(characterId = MARA): Promise<{ browser: Client; accountId: string; characterId: number }> {
      const browser = await app.loginAs(characterId);
      const accountId = (await sql`select account_id from character where id = ${characterId}`)[0]!.account_id as string;
      expedite(characterId);
      await syncAccount(sql, accountId);
      await syncAssets(sql, accountId);
      await giveConsent(sql, accountId, 'anthropic');
      await shareOperator(sql, characterId);
      return { browser, accountId, characterId };
    },
    async fit(accountId: string, text: string, { name, note = '' }: { name?: string; note?: string } = {}): Promise<string> {
      const read = await readPasted(text);
      return (await createFit(sql, accountId, { ...read, ...(name !== undefined && { name }) }, { origin: 'text', note })).fitId;
    },
    /** Fits of the library, the most frequent first. */
    async library(fits: { text: string; activity?: Activity; region?: number | null; tier?: number | null; faction?: number | null }[], npcs: NpcCount[] = []) {
      const rows: LibraryFit[] = [];
      for (const { text } of fits) {
        const { esf, shipTypeId, build, stats, library } = await readPasted(text, { library: true });
        const { capStable, ...values } = coreOf(stats);
        const { fingerprint, ...facts } = library!;
        rows.push({ ...facts, ...values, fingerprint: `${rows.length} ${fingerprint}`, ship_type_id: shipTypeId, esf, cap_stable: capStable, fits_all5: stats.violations.length === 0, build });
      }
      let ref = 0;
      const sightings = fits.flatMap(({ activity = 'npc', region = DEKLEIN, tier = null, faction = null }, i) =>
        Array.from({ length: fits.length - i }, () => ({ fingerprint: rows[i]!.fingerprint, ref: String(++ref), system: EFIC0, region, activity, faction, tier })));
      await storeDay(sql, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), sightings.length, rows, sightings, npcs);
    },
    /** Asks, lets the AI answer with these turns, and gives how the question has ended. */
    async ask({ accountId, characterId }: { accountId: string; characterId: number }, turns: FakeTurn[], more: Partial<About> & { text?: string; payer?: string; signal?: AbortSignal } = {}) {
      const { text = 'Welches Fit passt?', signal = new AbortController().signal, ...about } = more;
      const reserved = await reserve(sql, { accountId, characterId, text, pilotId: null, fitId: null, ...about });
      if ('refused' in reserved) throw new Error(`Refused: ${reserved.refused}`);
      ai.script(turns);
      await runQuestion(reserved.id, signal);
      const [row] = await sql<{ id: string; state: string; counts: boolean; spent: number; result: Result }[]>`select id, state, counts, spent, result from ai_question where id = ${reserved.id}`;
      return row!;
    },
    asked: () => ai.requests.filter(({ route }) => route === ASK).map(({ body }) => JSON.parse(body) as Sent),
    /** What the tools have answered, in order. */
    results(): { error?: string; [field: string]: any }[] {
      const last = this.asked().at(-1)!;
      return last.messages.flatMap(({ content }) => (Array.isArray(content) ? content : [])).filter(({ type }) => type === 'tool_result').map(({ content }) => JSON.parse(content) as object);
    },
  };
}
type Sent = { max_tokens: number; messages: { role: string; content: any }[]; tools: { name: string; strict: boolean; input_schema: unknown }[]; tool_choice: { type: string }; output_config: any; [field: string]: unknown };

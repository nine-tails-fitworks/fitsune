import { readAccess } from './access.ts';
import type { Content } from './assets.ts';
import { abortFor } from './advisor/budget.ts';
import { endShares, ownerAccount, pinOwner } from './advisor/shares.ts';
import { recordEvent, type EventKind } from './events.ts';
import type { Query, Sql } from './db.ts';
import { createdDoctrines, readDoctrine, type SeenDoctrine } from './doctrines/store.ts';
import { errorCode, log } from './log.ts';
import { exportRooms, lockRoomsOf, notesFor, writeNotes, type ExportedRooms } from './rooms/membership.ts';
import { forgetNames } from './market/names.ts';
import { revokeTaken, takeToken, type StoredToken } from './tokens.ts';

const REVOKE_MS = 10_000;

/** The JSON of the export: everything the account holds. No tokens, owner values, hashes, key ids, state values or etags. */
export type AccountExport = {
  account: { id: string; mainCharacterId: number | null; language: string; settings: unknown; createdAt: Date; lastVisitAt: Date };
  characters: {
    id: number;
    name: string;
    loginAllowed: boolean;
    grantWithdrawn: boolean;
    /** The groups of permissions that are switched off, see scopes.ts. */
    groupsOff: string[];
    linkedAt: Date;
    /** Where EVE says it belongs, see rooms/affiliation.ts. */
    corporationId: number | null;
    allianceId: number | null;
    corporationSince: Date | null;
    affiliationCheckedAt: Date | null;
    affiliationFailedAt: Date | null;
    ownerConfirmedAt: Date | null;
    /** What EVE has granted. */
    scopes: string[];
    permissionsUpdatedAt: Date | null;
    data: { kind: string; data: unknown; fetchedAt: Date; expiresAt: Date }[];
    /** What it owns, summed up per place. */
    assets: { typeId: number; place: string; quantity: number; fitted: boolean; blueprintCopy: boolean; assembled: boolean }[];
    /** Its ships that are unpacked and at hand, with the rigs in them. */
    ships: { shipTypeId: number; rigs: number[]; count: number }[];
    /** The same ships one by one, also those out of reach, with what is in them. */
    ownShips: { itemId: number; shipTypeId: number; place: string; name: string | null; content: Content[]; leftOut: number }[];
    /** Names of the places of its assets and clones, null for one that EVE has refused. */
    placeNames: { kind: string; place: string; name: string | null; systemId: number | null; askedAt: Date }[];
    /** Structures in whose market it may trade, as far as Fitsune has asked. */
    structures: { structureId: number; name: string; provedAt: Date | null; refused: boolean }[];
    /** Rooms of corporations, alliances and friends this character is in, and those it is not in any more. */
    rooms: ExportedRooms;
  }[];
  /** The trade places in their order. Empty: the trade hubs. A structure has its name at the characters. */
  places: { kind: string; placeId: number; position: number; iskPerM3: number; name: string | null; regionId: number | null }[];
  /** Shopping lists, their items in order. */
  lists: { id: string; name: string; createdAt: Date; updatedAt: Date; items: { typeId: number; position: number; quantity: number; done: boolean }[] }[];
  fits: {
    id: string;
    name: string;
    shipTypeId: number;
    note: string;
    tags: string[];
    origin: string;
    /** The fit it is a refit of. */
    refitOf: string | null;
    createdAt: Date;
    updatedAt: Date;
    versions: { number: number; shipTypeId: number; esf: string; createdAt: Date }[];
    /** Copies that whoever has the link can read. */
    links: { name: string; shipTypeId: number; esf: string; createdAt: Date; expiresAt: Date }[];
  }[];
  /** To what is sent to the AI. */
  aiConsent: { provider: string; version: number; agreedAt: Date }[];
  /** That there is one, and nothing of the key itself. */
  aiKey: { storedAt: Date; provider: string; /** What its shares may cost in a month, in nano-USD. */ shareNano: number | null } | null;
  /** The shares this account has given, those with the key of the operator too when it is the owner. */
  aiShares: { kind: string; eveId: number; name: string; perMonth: number; operator: boolean; /** Whom those see who get it. */ giverName: string | null; createdAt: Date; changedAt: Date; endedAt: Date | null; log: { at: string; kind: string; why: string | null; perMonth: number | null; actorId: number | null }[] }[];
  /** The shares of others the account has been told of. */
  aiReached: { giverName: string; kind: string; name: string; perMonth: number }[];
  /** From whom no questions are taken. */
  aiRefusals: { giverName: string; at: Date }[];
  aiNotices: { at: Date; readAt: Date | null; kind: string; why: string | null; operator: boolean; giverName: string | null; shareKind: string | null; name: string | null; perMonth: number | null; month: Date | null }[];
  /** What the own key has paid for others, in nano-USD. */
  aiPaid: { month: Date; spent: number }[];
  /** Questions to the AI that somebody else has paid, per character and payer, with their cost in nano-USD. The numbers stay until the month is over, also without the account. */
  freeQuestions: { characterId: number; month: Date; used: number; spent: number }[];
  questions: {
    id: string;
    /** The same for all questions of one talk. */
    talkId: string;
    text: string | null;
    /** Of the answer. */
    locale: string;
    pilotId: number | null;
    fitId: string | null;
    /** The fit that was worked on, as it was then. */
    esf: string | null;
    noSkills: boolean;
    implants: string | null;
    /** The character that was logged in. */
    characterId: number | null;
    /** The trade place whose prices counted, null for the standard one. */
    place: string | null;
    /** Paid with the own key. */
    own: boolean;
    state: string;
    /** Used up a question of a share. */
    counts: boolean;
    /** In nano-USD. */
    spent: number;
    result: unknown;
    createdAt: Date;
    endedAt: Date | null;
  }[];
  /** Own circles of friends with their open invitations, and whom the owner has invited and banned by name. Nothing about others in them. */
  circles: { id: string; name: string; createdAt: Date; leadCharacterId: number | null; offered: boolean; invitations: { createdAt: string; expiresAt: string }[]; invited: { kind: string; name: string; at: string }[]; banned: { kind: string; name: string; at: string }[] }[];
  /** Circles of others that were opened or hidden, see circle_seen. The name only while they can be read. */
  invitedCircles: { roomId: string; name: string | null; hidden: boolean }[];
  /** What the characters have begun in rooms they may still read: the newest version, and the draft for who may see it. */
  doctrines: { characterId: number; createdAt: Date; state: DoctrineState; draft: DoctrineState | null }[];
  /** Only for the operator: who may log in. */
  access: Awaited<ReturnType<typeof readAccess>> | null;
  sessions: { id: string; characterId: number; device: string | null; createdAt: Date; lastSeenAt: Date }[];
  events: { kind: EventKind; at: Date }[];
};

type Fit = AccountExport['fits'][number];
type Question = AccountExport['questions'][number];
type DoctrineState = Omit<SeenDoctrine, 'right' | 'hasDraft' | 'versions'>;

/**
 * The AccountExport as JSON, read while it is taken: first everything but doctrines, fits and questions, then those one
 * after the other, so that a slow download holds neither them in memory nor a connection. There is no single state of all
 * parts: a fit deleted meanwhile is left out. The stream fails when the account is deleted meanwhile.
 */
export async function exportAccount(sql: Sql, accountId: string): Promise<ReadableStream<Uint8Array>> {
  // Before the answer starts, so that a failure here is still answered properly.
  const { created, unproven, fitIds, questionIds, ...head } = await readHead(sql, accountId);
  async function* json() {
    const encoder = new TextEncoder();
    // These come last, so that everything read at the start is sent before anything can happen to the account.
    yield encoder.encode(`${JSON.stringify(head).slice(0, -1)},"doctrines":[`);
    const kinds: [(() => Promise<object | null>)[], string][] = [
      [created.map((one) => () => readOneDoctrine(sql, accountId, one, unproven)), '],"fits":['],
      [fitIds.map((id) => () => readOneFit(sql, accountId, id)), '],"questions":['],
      [questionIds.map((id) => () => readOneQuestion(sql, accountId, id)), ']}'],
    ];
    let before = '';
    for (const [reads, end] of kinds) {
      for (const read of reads) {
        const one = await read();
        if (!one) continue;
        yield encoder.encode(before + JSON.stringify(one));
        before = ',';
      }
      before = (before === ',' ? '' : before) + end;
    }
    yield encoder.encode(before);
  }
  const parts = json();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await parts.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          // The answer has started, so nothing else would notice.
          log('error', 'export failed', { reason: errorCode(error) });
          throw error;
        }
      },
      async cancel() {
        await parts.return();
      },
    },
    // Nothing is read before the reader asks for it.
    { highWaterMark: 0 },
  );
}

type Created = Awaited<ReturnType<typeof createdDoctrines>>;

/** One state of the database. */
async function readHead(sql: Sql, accountId: string): Promise<Omit<AccountExport, 'doctrines' | 'fits' | 'questions'> & Created & { fitIds: string[]; questionIds: string[] }> {
  // Before the transaction, because EVE may be asked who still leads.
  const { created, unproven } = await createdDoctrines(sql, accountId);
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const [account] = await tx<AccountExport['account'][]>`
      select id, main_character_id as "mainCharacterId", language, settings, created_at as "createdAt",
        last_visit_at as "lastVisitAt"
      from account where id = ${accountId}`;
    const characters = await tx<Omit<AccountExport['characters'][number], 'data' | 'structures' | 'assets' | 'ships' | 'ownShips' | 'placeNames' | 'rooms'>[]>`
      select id, name, login_allowed as "loginAllowed", grant_withdrawn as "grantWithdrawn",
        groups_off as "groupsOff", linked_at as "linkedAt",
        corporation_id as "corporationId", alliance_id as "allianceId", corporation_since as "corporationSince",
        affiliation_checked_at as "affiliationCheckedAt", affiliation_failed_at as "affiliationFailedAt", owner_confirmed_at as "ownerConfirmedAt",
        coalesce(scopes, '{}') as scopes, updated_at as "permissionsUpdatedAt"
      from character left join character_token on character_id = id
      where account_id = ${accountId} order by id`;
    const data = await tx<(AccountExport['characters'][number]['data'][number] & { characterId: number })[]>`
      select character_id as "characterId", kind, data, fetched_at as "fetchedAt", expires_at as "expiresAt"
      from character_data join character on character.id = character_id
      where account_id = ${accountId} order by character_id, kind`;
    const structures = await tx<(AccountExport['characters'][number]['structures'][number] & { characterId: number })[]>`
      select character_id as "characterId", structure_id as "structureId", structure_access.name, proved_at as "provedAt", refused
      from structure_access join character on character.id = character_id
      where account_id = ${accountId} order by character_id, structure_id`;
    const rooms = await exportRooms(tx, accountId);
    const circles = await tx<AccountExport['circles']>`
      select id, name, created_at as "createdAt", lead_character_id as "leadCharacterId", offered_to is not null as offered,
        (select coalesce(json_agg(json_build_object('createdAt', created_at, 'expiresAt', expires_at) order by created_at, id), '[]')
          from invitation where room_id = room.id and expires_at > now()) as invitations,
        (select coalesce(json_agg(json_build_object('kind', kind, 'name', name, 'at', at) order by at, eve_id), '[]') from room_guest where room_id = room.id) as invited,
        (select coalesce(json_agg(json_build_object('kind', kind, 'name', name, 'at', at) order by at, eve_id), '[]') from room_ban where room_id = room.id) as banned
      from room where account_id = ${accountId} order by created_at, id`;
    const invitedCircles = await tx<AccountExport['invitedCircles']>`
      select room_id as "roomId", hidden, case when exists (select from room_access where room_access.room_id = room.id and room_access.account_id = ${accountId}) then room.name end as name
      from circle_seen join room on room.id = room_id where circle_seen.account_id = ${accountId} order by room_id`;
    // shortcut: all in memory, some MB for a character with 50000 rows. Send them in parts like the fits when that is too much
    const assets = await tx<(AccountExport['characters'][number]['assets'][number] & { characterId: number })[]>`
      select character_id as "characterId", type_id as "typeId", place, quantity, fitted, copy as "blueprintCopy", assembled
      from asset join character on character.id = character_id
      where account_id = ${accountId} order by character_id, type_id, place, fitted, copy, assembled`;
    const ships = await tx<(AccountExport['characters'][number]['ships'][number] & { characterId: number })[]>`
      select character_id as "characterId", ship_type_id as "shipTypeId", rigs, count
      from built_ship join character on character.id = character_id
      where account_id = ${accountId} order by character_id, ship_type_id, rigs`;
    const ownShips = await tx<(AccountExport['characters'][number]['ownShips'][number] & { characterId: number })[]>`
      select character_id as "characterId", item_id as "itemId", ship_type_id as "shipTypeId", place, own_ship.name, content, left_out as "leftOut"
      from own_ship join character on character.id = character_id
      where account_id = ${accountId} order by character_id, item_id`;
    const placeNames = await tx<(AccountExport['characters'][number]['placeNames'][number] & { characterId: number })[]>`
      select character_id as "characterId", kind, place, place_name.name, system_id as "systemId", asked_at as "askedAt"
      from place_name join character on character.id = character_id
      where account_id = ${accountId} order by character_id, kind, place`;
    const places = await tx<AccountExport['places']>`
      select kind, place_id as "placeId", position, isk_per_m3 as "iskPerM3", name, region_id as "regionId"
      from market_place where account_id = ${accountId} order by position`;
    const lists = await tx<Omit<AccountExport['lists'][number], 'items'>[]>`
      select id, name, created_at as "createdAt", updated_at as "updatedAt"
      from shopping_list where account_id = ${accountId} order by created_at, id`;
    const items = await tx<(AccountExport['lists'][number]['items'][number] & { listId: string })[]>`
      select list_id as "listId", type_id as "typeId", position, quantity, done
      from shopping_item join shopping_list on id = list_id where account_id = ${accountId} order by list_id, position`;
    const fits = await tx<{ id: string }[]>`select id from fit where account_id = ${accountId} order by created_at, id`;
    const aiConsent = await tx<AccountExport['aiConsent']>`
      select provider, version, agreed_at as "agreedAt" from ai_consent where account_id = ${accountId} order by provider`;
    const [aiKey] = await tx<NonNullable<AccountExport['aiKey']>[]>`
      select stored_at as "storedAt", provider, share_nano as "shareNano" from ai_key where account_id = ${accountId}`;
    const aiShares = await tx<AccountExport['aiShares']>`
      select kind, eve_id as "eveId", name, per_month as "perMonth", giver_id is null as operator, giver_name as "giverName", created_at as "createdAt", changed_at as "changedAt", ended_at as "endedAt",
        (select coalesce(json_agg(json_build_object('at', at, 'kind', kind, 'why', why, 'perMonth', per_month, 'actorId', actor_id) order by id), '[]')
          from ai_share_log where share_id = ai_share.id) as log
      from ai_share where giver_id = ${accountId} or giver_id is null and ${(await ownerAccount(tx)) === accountId}::boolean order by created_at, id`;
    const aiReached = await tx<AccountExport['aiReached']>`
      select giver_name as "giverName", kind, name, per_month as "perMonth" from ai_reached where account_id = ${accountId} order by giver_name, name`;
    const aiRefusals = await tx<AccountExport['aiRefusals']>`select giver_name as "giverName", at from ai_refusal where account_id = ${accountId} order by at, id`;
    const aiNotices = await tx<AccountExport['aiNotices']>`
      select at, read_at as "readAt", kind, why, operator, giver_name as "giverName", share_kind as "shareKind", name, per_month as "perMonth", month
      from ai_notice where account_id = ${accountId} order by at, id`;
    const aiPaid = await tx<AccountExport['aiPaid']>`select month, spent from ai_month where payer_id = ${accountId} order by month`;
    const freeQuestions = await tx<AccountExport['freeQuestions']>`
      select character_id as "characterId", month, used, spent from ai_used join character on character.id = character_id and character.owner_hash = ai_used.owner_hash
      where account_id = ${accountId} order by month, character_id, payer_id`;
    const questions = await tx<{ id: string }[]>`select id from ai_question where account_id = ${accountId} order by created_at, id`;
    const access = (await ownerAccount(tx)) === accountId ? await readAccess(tx) : null;
    const sessions = await tx<AccountExport['sessions']>`
      select id, character_id as "characterId", device, created_at as "createdAt", last_seen_at as "lastSeenAt"
      from session where account_id = ${accountId} order by created_at`;
    const events = await tx<AccountExport['events']>`
      select kind, at from security_event where account_id = ${accountId} order by id`;

    const dataOf = Map.groupBy(data, ({ characterId }) => characterId);
    const structuresOf = Map.groupBy(structures, ({ characterId }) => characterId);
    const assetsOf = Map.groupBy(assets, ({ characterId }) => characterId);
    const shipsOf = Map.groupBy(ships, ({ characterId }) => characterId);
    const ownShipsOf = Map.groupBy(ownShips, ({ characterId }) => characterId);
    const placeNamesOf = Map.groupBy(placeNames, ({ characterId }) => characterId);
    const itemsOf = Map.groupBy(items, ({ listId }) => listId);
    return {
      account: account!,
      characters: characters.map((character) => ({
        ...character,
        data: (dataOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        assets: (assetsOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        ships: (shipsOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        ownShips: (ownShipsOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        placeNames: (placeNamesOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        structures: (structuresOf.get(character.id) ?? []).map(({ characterId: _, ...row }) => row),
        rooms: rooms.get(character.id) ?? { memberships: [], endedMemberships: [], bannedFrom: [], declined: [] },
      })),
      places: [...places],
      circles: [...circles],
      invitedCircles: [...invitedCircles],
      lists: lists.map((list) => ({ ...list, items: (itemsOf.get(list.id) ?? []).map(({ listId: _, ...item }) => item) })),
      aiConsent: [...aiConsent],
      aiKey: aiKey ?? null,
      aiShares: [...aiShares],
      aiReached: [...aiReached],
      aiRefusals: [...aiRefusals],
      aiNotices: [...aiNotices],
      aiPaid: [...aiPaid],
      freeQuestions: [...freeQuestions],
      access,
      sessions: [...sessions],
      events: [...events],
      created,
      unproven,
      fitIds: fits.map(({ id }) => id),
      questionIds: questions.map(({ id }) => id),
    };
  });
}

const stateOf = ({ right: _, hasDraft: __, versions: ___, ...state }: SeenDoctrine): DoctrineState => state;

/** Null for one that is gone or that the account may not see any more. Throws when the whole account is gone. */
async function readOneDoctrine(sql: Sql, accountId: string, { id, characterId, createdAt }: Created['created'][number], unproven: string[]): Promise<AccountExport['doctrines'][number] | null> {
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const seen = await readDoctrine(tx, accountId, id, unproven);
    if (!seen) return requireAccount(tx, accountId);
    const draft = seen.hasDraft && seen.version !== null ? await readDoctrine(tx, accountId, id, unproven, 'draft') : null;
    return { characterId, createdAt, state: stateOf(seen), draft: draft && stateOf(draft) };
  });
}

/** Null for a fit that is gone. Throws when the whole account is. */
async function readOneFit(sql: Sql, accountId: string, fitId: string): Promise<Fit | null> {
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const [fit] = await tx<Omit<Fit, 'versions' | 'links'>[]>`
      select id, name, ship_type_id as "shipTypeId", note, tags, origin, parent_id as "refitOf", created_at as "createdAt", updated_at as "updatedAt"
      from fit where id = ${fitId} and account_id = ${accountId}`;
    if (!fit) return requireAccount(tx, accountId);
    const versions = await tx<Fit['versions']>`
      select number, fit_version.ship_type_id as "shipTypeId", esf, fit_version.created_at as "createdAt"
      from fit_version join fit on fit.id = fit_id where fit_id = ${fitId} and account_id = ${accountId} order by number`;
    const links = await tx<Fit['links']>`
      select name, ship_type_id as "shipTypeId", esf, created_at as "createdAt", expires_at as "expiresAt"
      from fit_link where fit_id = ${fitId} and account_id = ${accountId} and expires_at > now() order by created_at, id`;
    return { ...fit, versions: [...versions], links: [...links] };
  });
}

/** Null for a question that is gone. Throws when the whole account is. */
async function readOneQuestion(sql: Sql, accountId: string, id: string): Promise<Question | null> {
  const [question] = await sql<Question[]>`
    select id, talk_id as "talkId", text, locale, pilot_id as "pilotId", fit_id as "fitId", esf, no_skills as "noSkills", implants, character_id as "characterId", place, own, state, counts, spent, result, created_at as "createdAt", ended_at as "endedAt"
    from ai_question where id = ${id} and account_id = ${accountId}`;
  return question ?? requireAccount(sql, accountId);
}

async function requireAccount(sql: Query, accountId: string): Promise<null> {
  const account = await sql`select from account where id = ${accountId}`;
  if (account.length === 0) throw new Error('The account was deleted during its export');
  return null;
}

type RevokeOptions = { signal?: AbortSignal; anonymous?: boolean; onRevocation?: (confirmed: boolean) => void };

/**
 * Ends taken tokens at EVE side by side. For each whether EVE confirmed in time; `signal` ends the wait early.
 * `onRevocation` hears the same for each token there was, in the order of the answers.
 */
export async function revokeAll(
  taken: { id: number; token: StoredToken | null }[],
  { signal, anonymous, onRevocation }: RevokeOptions = {},
): Promise<boolean[]> {
  const timeout = AbortSignal.timeout(REVOKE_MS);
  const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const late = new Promise<false>((resolve) => {
    if (limit.aborted) resolve(false);
    limit.addEventListener('abort', () => resolve(false), { once: true });
  });
  return Promise.all(
    taken.map(async ({ id, token }) => {
      const confirmed = await Promise.race([revokeTaken(token, id, anonymous), late]);
      if (token) onRevocation?.(confirmed);
      return confirmed;
    }),
  );
}

/**
 * Deletes the account with everything in it, then ends its tokens at EVE. With `inactiveSince` only an account that
 * has not been visited since then, checked under its lock, and the log names no character. `notRevoked` names the
 * characters whose token EVE did not confirm as ended in time. A lock that is not free in time throws, and nothing
 * has happened.
 */
export async function deleteAccount(
  sql: Sql,
  accountId: string,
  { inactiveSince, signal, onRevocation }: { inactiveSince?: Date } & Omit<RevokeOptions, 'anonymous'> = {},
): Promise<{ deleted: boolean; notRevoked: string[] }> {
  const found = await sql.begin(async (tx) => {
    // Account, character, token like everywhere. The advisory locks of logins are not needed: whoever adds to an
    // account locks its row first and finds it gone after this, and this never waits for another account.
    const inactive = inactiveSince ? tx`and last_visit_at < ${inactiveSince}` : tx``;
    const found = await tx`select from account where id = ${accountId} ${inactive} for update`;
    if (found.length === 0) return null;
    const characters = await tx<{ id: number; name: string }[]>`
      select id, name from character where account_id = ${accountId} order by id`;
    const tokens = [];
    for (const character of characters) tokens.push({ ...character, token: await takeToken(tx, character.id) });
    await lockRoomsOf(tx, characters.map(({ id }) => id));
    const notes = await notesFor(tx, accountId);
    for (const { id } of characters) await pinOwner(tx, id);
    // Before they go with the account.
    await endShares(tx, tx`giver_id = ${accountId} or giver_id is null and ${(await ownerAccount(tx)) === accountId}::boolean`, 'account');
    await abortFor(tx, accountId);
    await tx`delete from account where id = ${accountId}`;
    await recordEvent(tx, null, 'account_deleted');
    return { tokens, notes };
  });
  if (!found) return { deleted: false, notRevoked: [] };
  forgetNames(accountId);
  const { tokens: taken, notes } = found;
  await writeNotes(sql, notes).catch((error: unknown) => log('warn', 'room notes failed', { reason: errorCode(error) }));
  const confirmed = await revokeAll(taken, { signal, onRevocation, anonymous: inactiveSince !== undefined });
  return { deleted: true, notRevoked: taken.filter((_, index) => !confirmed[index]).map(({ name }) => name).toSorted() };
}

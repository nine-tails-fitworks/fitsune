import { error, fail, isActionFailure, redirect, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../../lib/i18n.ts';
import { actText, moveText, ROOM_TEXTS, shownDay } from '../../../lib/rooms/texts.ts';
import { listCharacters } from '../../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../../lib/server/auth/login.ts';
import { MAX_DOCTRINES } from '../../../lib/doctrine/types.ts';
import { requireSession } from '../../../lib/server/auth/sessions.ts';
import { getConfig, isLocal } from '../../../lib/server/config.ts';
import { findNamed } from '../../../lib/server/advisor/giving.ts';
import { getDb } from '../../../lib/server/db.ts';
import { CHANGES as DOCTRINES, refreshRooms, refuse as refuseDoctrine } from '../../../lib/server/doctrines/pages.ts';
import { askedOf, setSharing, sharedOf, sharingOf } from '../../../lib/server/doctrines/readiness.ts';
import { createDoctrine, doctrinesIn, restore } from '../../../lib/server/doctrines/store.ts';
import { EsiError } from '../../../lib/server/esi.ts';
import { explain, refuse as refuseFit } from '../../../lib/server/fits/requests.ts';
import { shipNames } from '../../../lib/server/fits/ships.ts';
import { requireTake } from '../../../lib/server/limits.ts';
import { leadIsProven, membersOf, roomsOf } from '../../../lib/server/rooms/access.ts';
import { appoint, dismiss, dismissAllBy, type AppointmentRefusal } from '../../../lib/server/rooms/appointments.ts';
import { ban, bansOf, guestsOf, inviteGroup, liftBan, MAX_BANS, MAX_GUESTS, moderates, removeGroup, type Named, type NamedGroup } from '../../../lib/server/rooms/bans.ts';
import { answerOffer, chooseLead, circlesOf, deleteCircle, leadChoice, offerCircle, openedCircle, renameCircle } from '../../../lib/server/rooms/circles.ts';
import { CHECK_MS } from '../../../lib/server/rooms/deadlines.ts';
import { invitationsOf, invite, withdrawInvitation } from '../../../lib/server/rooms/invitations.ts';
import { LOG_ROWS, readLog } from '../../../lib/server/rooms/log.ts';
import { join } from '../../../lib/server/rooms/pages.ts';
import { allows, GROUPS } from '../../../lib/server/scopes.ts';
import { oneLine } from '../../../lib/sim/engine.ts';

/** Each adds a line to the log of the room. */
const CHANGES = { name: 'appointments', max: 60, windowMs: 600_000 };
/** Each asks EVE. */
const NAMES = { name: 'group names', max: 60, windowMs: 600_000 };

const TEXTS = texts({
  de: {
    full: `Hier sind schon ${MAX_DOCTRINES} Doktrinen. Lösche eine, bevor du eine neue anlegst.`,
    shown: 'FCs sehen das ab jetzt.',
    hidden: 'Das ist aus. Die Antworten dazu sind gelöscht.',
    appointed: 'Die Ernennung gilt ab sofort.',
    dismissed: 'Die Ernennung ist beendet.',
    allDismissed: (count: number) => (count === 1 ? '1 Ernennung ist beendet.' : `${count} Ernennungen sind beendet.`),
    restored: 'Die Doktrin ist wieder da.',
    invited: 'Die Einladung ist erstellt. Ihren Link siehst du nur jetzt.',
    manyOpen: 'Es sind schon 20 Einladungen offen. Nimm eine zurück, dann geht wieder eine neue.',
    manyToday: 'Du hast heute schon 20 Einladungen erstellt. Morgen geht es weiter.',
    noInvitation: 'Diese Einladung gibt es nicht mehr.',
    withdrawn: 'Die Einladung ist zurückgenommen. Ihr Link gilt nicht mehr.',
    open: (count: number) => (count === 1 ? 'Es ist noch eine Einladung offen. Wer den Link hat, kann mitmachen.' : `Es sind noch ${count} Einladungen offen. Wer einen Link hat, kann mitmachen.`),
    renamed: 'Der Name ist geändert.',
    offerBack: 'Das Angebot ist zurückgenommen.',
    offered: 'Das Angebot steht. Bis es angenommen ist, leitest du weiter.',
    accepted: 'Der Kreis gehört jetzt dir.',
    declined: 'Du hast abgelehnt.',
    onlyLead: 'Das darf nur die Leitung dieser Gruppe.',
    mayAlready: 'Wer leitet, darf das alles schon.',
    searches: 'Suchen',
    badName: 'Gib einen Namen mit höchstens 100 Zeichen ein.',
    found: 'Gefunden. Prüfe, ob es stimmt.',
    nothing: (name: string) => `EVE kennt nichts, das genau „${name}“ heißt. Prüfe die Schreibweise.`,
    noCorp: (name: string) => `EVE kennt keine Corp und keine Allianz, die genau „${name}“ heißt. Prüfe die Schreibweise.`,
    noCharacter: (name: string) => `EVE kennt keinen Charakter, der genau „${name}“ heißt. Prüfe die Schreibweise.`,
    banned: (name: string) => `${name} ist gesperrt.`,
    lifted: 'Die Sperre ist aufgehoben.',
    noBan: 'Diese Sperre gibt es nicht mehr.',
    bannedAlready: (name: string) => `${name} ist hier schon gesperrt.`,
    bansFull: `Hier sind schon ${MAX_BANS} Sperren. Hebe eine auf, bevor du eine neue setzt.`,
    bansLead: 'Wer leitet, kann nicht gesperrt werden.',
    bansModerator: 'Einen Moderator kann nur die Leitung sperren.',
    onlyModerators: 'Das dürfen nur die Leitung und Moderatoren.',
    byLead: 'Diese Sperre hat die Leitung gesetzt. Nur sie kann sie aufheben.',
    groupInvited: (name: string) => `${name} ist eingeladen. Wer dort ist, liest hier ab jetzt mit.`,
    invitedAlready: (name: string) => `${name} ist schon eingeladen.`,
    guestsFull: `Es sind schon ${MAX_GUESTS} Corps und Allianzen eingeladen. Beende eine Einladung, dann geht wieder eine neue.`,
    npc: 'Das ist eine NPC-Corp. Du kannst sie nicht einladen.',
    liftFirst: (name: string) => `${name} ist hier gesperrt. Hebe zuerst die Sperre auf.`,
    guestGone: 'Die Einladung ist beendet. Wer nur darüber hier war, ist nicht mehr dabei.',
    noGuest: 'Diese Corp oder Allianz ist nicht mehr eingeladen.',
  },
  en: {
    full: `There are already ${MAX_DOCTRINES} doctrines here. Delete one before you create a new one.`,
    shown: 'FCs see this from now on.',
    hidden: 'This is off. The answers about it are deleted.',
    appointed: 'The appointment takes effect at once.',
    dismissed: 'The appointment has ended.',
    allDismissed: (count) => (count === 1 ? '1 appointment has ended.' : `${count} appointments have ended.`),
    restored: 'The doctrine is back.',
    invited: 'The invitation is created. You see its link only now.',
    manyOpen: 'There are already 20 open invitations. Withdraw one, then you can create a new one.',
    manyToday: 'You have already created 20 invitations today. You can go on tomorrow.',
    noInvitation: 'This invitation no longer exists.',
    withdrawn: 'The invitation is withdrawn. Its link is no longer valid.',
    open: (count) => (count === 1 ? 'One invitation is still open. Whoever has the link can take part.' : `${count} invitations are still open. Whoever has a link can take part.`),
    renamed: 'The name is changed.',
    offerBack: 'The offer is withdrawn.',
    offered: 'The offer stands. Until it is accepted, you go on leading.',
    accepted: 'The circle now belongs to you.',
    declined: 'You have declined.',
    onlyLead: 'Only the lead of this group may do that.',
    mayAlready: 'Whoever leads may already do all of that.',
    searches: 'searches',
    badName: 'Enter a name with at most 100 characters.',
    found: 'Found. Check whether it is right.',
    nothing: (name) => `EVE knows nothing with exactly the name “${name}”. Check the spelling.`,
    noCorp: (name) => `EVE knows no corp and no alliance with exactly the name “${name}”. Check the spelling.`,
    noCharacter: (name) => `EVE knows no character with exactly the name “${name}”. Check the spelling.`,
    banned: (name) => `${name} is banned.`,
    lifted: 'The ban is lifted.',
    noBan: 'This ban no longer exists.',
    bannedAlready: (name) => `${name} is already banned here.`,
    bansFull: `There are already ${MAX_BANS} bans here. Lift one before you add a new one.`,
    bansLead: 'Whoever leads cannot be banned.',
    bansModerator: 'Only the lead can ban a moderator.',
    onlyModerators: 'Only the lead and moderators may do that.',
    byLead: 'The lead has set this ban. Only the lead can lift it.',
    groupInvited: (name) => `${name} is invited. Its characters can read here from now on.`,
    invitedAlready: (name) => `${name} is already invited.`,
    guestsFull: `There are already ${MAX_GUESTS} corps and alliances invited. End an invitation, then you can invite a new one.`,
    npc: 'This is an NPC corp. You cannot invite it.',
    liftFirst: (name) => `${name} is banned here. Lift the ban first.`,
    guestGone: 'The invitation has ended. Whoever was here only because of it is no longer in the group.',
    noGuest: 'This corp or alliance is no longer invited.',
  },
});

const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
/** What is left of it on a page. */
const nameSchema = z.string().max(1000).transform(oneLine).pipe(z.string().min(1).max(100));
const roleSchema = z.enum(['fc', 'manager', 'moderator']);
const eveNameSchema = z.string().max(400).transform((text) => oneLine(text).replace(/\s+/g, ' ').trim()).pipe(z.string().min(1).max(100));
/** As the page has written it for each that was found, and for each ban and each guest. */
const targetSchema = z.string().max(400).regex(/^\w+ [1-9]\d{0,14} ./)
  .transform((text) => { const [kind, id, ...name] = text.split(' '); return { kind, id: Number(id), name: name.join(' ') }; })
  .pipe(z.object({ kind: z.enum(['character', 'corporation', 'alliance']), id: z.int(), name: eveNameSchema }));
const isGroup = (one: Named): one is NamedGroup => one.kind !== 'character';
/** Empty: all those that are gone. */
const giverSchema = z.union([z.literal('').transform(() => null), characterSchema]);

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { room: null, circle: null, doctrines: [], members: null, without: 0, bans: null, log: null, shares: [], sharing: false };
  const { accountId } = requireSession(event);
  const roomId = roomOf(event);
  // All characters, whether or not one of them is in it: so a room that bans them takes as long as one that never was.
  await refreshRooms(accountId);
  const proven = await leadIsProven(getDb(), accountId, roomId);
  const found = (await roomsOf(getDb(), accountId)).find(({ id }) => id === roomId);
  const characters = (found?.characters ?? []).flatMap(({ joined, right, ...one }) => (
    // `offered`: it would lead if it took part. Until then it only reads.
    right ? [{ ...one, joined, right: joined ? right : 'read' as const, offered: !joined && right === 'lead' }] : []));
  // The same for a room that never was, a foreign one and one that has just ended.
  if (!found || characters.length === 0) error(404, ROOM_TEXTS.unknownRoom);
  const { kind, name, executor } = found;
  const oldest = characters.reduce((a, b) => ((a.until?.getTime() ?? 0) <= (b.until?.getTime() ?? 0) ? a : b));
  const silent = oldest.checkedAt !== null && oldest.checkedAt.getTime() < Date.now() - CHECK_MS;
  const rights = characters.map(({ right }) => right);
  // Both ask for the right again, in the very query that reads.
  const leads = rights.includes('lead') && proven;
  const isModerator = characters.some((one) => one.isModerator && one.right !== 'lead');
  // Who leads and is not proven sees no more than a moderator, if one of the characters is one.
  const all = leads || isModerator ? (await membersOf(getDb(), accountId, roomId)).map((one) => ({ ...one, appointments: leads ? one.appointments : [] })) : null;
  // Further characters of somebody would only fill the list of a corporation. Whoever has a role stays in it, or nobody could end that.
  const members = all && all.filter((one) => kind === 'friends' || one.hasLogin || one.isLead || one.isModerator || one.appointments.length > 0)
    .map(({ hasLogin: _, ...one }) => one);
  const bans = members && (await bansOf(getDb(), accountId, roomId)).map((one) => ({ ...one, mayLift: leads || !one.byLead }));
  const log = leads || rights.includes('manager') ? await readLog(getDb(), accountId, roomId) : null;
  const nameOf = await shipNames();
  /** A page of its own, because it is about the player and not about the room. */
  const sharing = event.url.searchParams.has('freigaben') && characters.some(({ joined }) => joined);
  const doctrines = (await doctrinesIn(getDb(), accountId, roomId)).map(({ ships, ...doctrine }) => ({
    ...doctrine,
    // Each hull once, whatever its fits are.
    ships: [...Map.groupBy(ships, ({ typeId }) => typeId)].map(([typeId, same]) => ({ typeId, name: nameOf(typeId), count: same.reduce((sum, { count }) => sum + count, 0) })),
  }));
  const circle = kind === 'friends' ? (await circlesOf(getDb(), accountId)).find(({ id }) => id === roomId) : undefined;
  // Not after an action: one that was refused changes nothing.
  if (circle?.invited === 'new' && event.request.method === 'GET' && !(await openedCircle(getDb(), accountId, roomId))) error(404, ROOM_TEXTS.unknownRoom);
  return {
    circle: circle ? {
      own: circle.own, led: circle.led, offered: circle.offered,
      choice: circle.own ? await leadChoice(getDb(), accountId, roomId) : null,
      invitations: leads ? (await invitationsOf(getDb(), accountId, roomId)).map(({ id, createdAt, expiresAt }) => ({ id, made: createdAt, until: expiresAt })) : null,
      guests: leads ? await guestsOf(getDb(), accountId, roomId) : null,
      local: isLocal(getConfig().origin),
    } : null,
    doctrines,
    shares: await sharesOf(accountId, roomId, characters, sharing),
    sharing,
    room: {
      id: roomId, kind, name, executor,
      silent: silent ? { checked: oldest.checkedAt!, until: oldest.until! } : null,
      unproven: rights.includes('lead') && !proven,
      characters: characters.map(({ id, name, right, joined, offered, isModerator }) => ({ id, name, right, joined, offered, isModerator })),
      leads,
    },
    members, bans,
    without: all && members ? all.length - members.length : 0,
    log: log && {
      more: Math.max(log.acts.length, log.bans.length, log.moves.length) === LOG_ROWS,
      acts: log.acts.map((act) => ({ at: act.at, text: actText(act) })),
      bans: log.bans.map((act) => ({ at: act.at, text: actText(act) })),
      moves: log.moves.map((move) => ({ at: shownDay(move.day), text: moveText(move) })),
    },
  };
}) satisfies ServerLoad;

/** What each of the own characters shares here. `whole`: also what an FC sees of it and has asked before, which can be much. */
async function sharesOf(accountId: string, roomId: string, characters: { id: number; name: string }[], whole: boolean) {
  const nameOf = await shipNames();
  const [all, grants] = [await sharingOf(getDb(), accountId, roomId), await listCharacters(getDb(), accountId)];
  return Promise.all(all.flatMap(({ id, fly, ready }) => {
    const [character, grant] = [characters.find((one) => one.id === id), grants.find((one) => one.id === id)];
    if (!character || !grant) return [];
    const [lines, asked] = whole ? [sharedOf(getDb(), accountId, roomId, id), askedOf(getDb(), accountId, roomId, id)] : [[], []];
    return [Promise.all([lines, asked]).then(([lines, asked]) => ({
      id, name: character.name, fly, ready,
      skills: allows(grant, GROUPS.skills.scopes[0]), assets: allows(grant, GROUPS.assets.scopes[0]),
      asked,
      lines: lines.map(({ doctrineId, doctrine, fitId, fit, shipTypeId, fly, ready, at }) => ({ doctrineId, doctrine, fitId, fit, ship: nameOf(shipTypeId), fly, ready, at })),
    }))];
  }));
}

/** Its message stands at the list it is about. */
const about = <T extends object>(what: 'ban' | 'guest', answer: T): T => {
  Object.assign((isActionFailure(answer) ? answer.data : answer) as unknown as object, { what });
  return answer;
};

export const actions = {
  async join(event) {
    const { accountId } = requireSession(event);
    const character = characterSchema.safeParse((await event.request.formData()).get('character'));
    if (!character.success) error(400, ROOM_TEXTS.invalid);
    return join(event, accountId, roomOf(event), character.data);
  },

  /** Whom a name means, for a ban and for an invitation. Asks EVE and says nothing of what Fitsune knows. */
  async find(event) {
    const { accountId } = requireSession(event);
    const roomId = roomOf(event);
    const form = await event.request.formData();
    const what = z.enum(['ban', 'guest']).safeParse(form.get('what'));
    if (!what.success) error(400, ROOM_TEXTS.invalid);
    const role = await roleOf(accountId, roomId);
    if (role === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (role === 'STALE') return about(what.data, refuse(role));
    if (role === 'FORBIDDEN') return about(what.data, fail(403, { message: TEXTS.onlyModerators }));
    const { kind } = (await roomsOf(getDb(), accountId)).find(({ id }) => id === roomId) ?? error(404, ROOM_TEXTS.unknownRoom);
    const inviting = what.data === 'guest';
    if (inviting && role !== 'lead') return about(what.data, fail(403, { message: TEXTS.onlyLead }));
    if (inviting && kind !== 'friends') error(404, ROOM_TEXTS.unknownRoom);
    const name = eveNameSchema.safeParse(form.get('name'));
    if (!name.success) return about(what.data, fail(400, { message: TEXTS.badName }));
    requireTake(NAMES, accountId, event, TEXTS.searches);
    const all = await named(accountId, name.data);
    if (!Array.isArray(all)) return about(what.data, all);
    const found = all.filter((one) => (inviting ? isGroup(one) : one.kind === 'character' || (kind === 'friends' && role === 'lead')));
    if (found.length > 0) return about(what.data, { message: TEXTS.found, found });
    return about(what.data, fail(404, { message: inviting ? TEXTS.noCorp(name.data) : kind === 'friends' && role === 'lead' ? TEXTS.nothing(name.data) : TEXTS.noCharacter(name.data) }));
  },

  /** `character`: from the list of those who take part. `target`: found by name. */
  async ban(event) {
    const { accountId, roomId, form } = await readChange(event);
    const role = await roleOf(accountId, roomId);
    if (role === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (role === 'STALE') return about('ban', refuse(role));
    if (role === 'FORBIDDEN') return about('ban', fail(403, { message: TEXTS.onlyModerators }));
    const one = await wanted(event, accountId, form, roomId);
    if (!('kind' in one)) return about('ban', one);
    const result = await ban(getDb(), accountId, roomId, one);
    if (result === true) {
      // Another character of the same player could still come in by one of them. None for a moderator.
      const open = (await invitationsOf(getDb(), accountId, roomId)).length;
      return about('ban', { message: open === 0 ? TEXTS.banned(one.name) : `${TEXTS.banned(one.name)} ${TEXTS.open(open)}` });
    }
    if (result === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (result === 'FORBIDDEN') return about('ban', fail(403, { message: role === 'lead' ? TEXTS.onlyModerators : TEXTS.onlyLead }));
    return about('ban', fail(409, { message: { STALE: ROOM_TEXTS.stale, EXISTS: TEXTS.bannedAlready(one.name), FULL: TEXTS.bansFull, LEADS: TEXTS.bansLead, MODERATES: TEXTS.bansModerator }[result] }));
  },

  async lift(event) {
    const { accountId, roomId, form } = await readChange(event);
    const target = targetSchema.safeParse(form.get('target'));
    if (!target.success) error(400, ROOM_TEXTS.invalid);
    const roles = await moderates(getDb(), accountId, roomId);
    const result = await liftBan(getDb(), accountId, roomId, target.data);
    if (result === true) return about('ban', { message: TEXTS.lifted });
    if (result === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (result === 'UNKNOWN') return about('ban', fail(404, { message: TEXTS.noBan }));
    return about('ban', result === 'FORBIDDEN' ? fail(403, { message: roles.includes('moderator') ? TEXTS.byLead : TEXTS.onlyModerators }) : fail(409, { message: ROOM_TEXTS.stale }));
  },

  async guest(event) {
    const { accountId, roomId, form } = await readChange(event);
    const role = await mayInvite(accountId, roomId);
    if (role !== true) return about('guest', refuse(role));
    const one = await wanted(event, accountId, form, null);
    if (!('kind' in one)) return about('guest', one);
    if (!isGroup(one)) error(400, ROOM_TEXTS.invalid);
    const result = await inviteGroup(getDb(), accountId, roomId, one);
    if (result === true) return about('guest', { message: TEXTS.groupInvited(one.name) });
    if (result === 'NOT_FOUND' || result === 'FORBIDDEN' || result === 'STALE') return about('guest', refuse(result));
    return about('guest', fail(409, { message: { EXISTS: TEXTS.invitedAlready(one.name), FULL: TEXTS.guestsFull, NPC: TEXTS.npc, UNSURE: ROOM_TEXTS.stale, BANNED: TEXTS.liftFirst(one.name) }[result] }));
  },

  async dropGuest(event) {
    const { accountId, roomId, form } = await readChange(event);
    const target = targetSchema.safeParse(form.get('target'));
    if (!target.success || !isGroup(target.data)) error(400, ROOM_TEXTS.invalid);
    const result = await removeGroup(getDb(), accountId, roomId, target.data);
    if (result === 'UNKNOWN') return about('guest', fail(404, { message: TEXTS.noGuest }));
    return about('guest', result === true ? { message: TEXTS.guestGone } : refuse(result));
  },

  async share(event) {
    const { accountId, roomId, characterId, form } = await readCharacter(event);
    const [what, on] = [z.enum(['fly', 'ready']).safeParse(form.get('what')), z.enum(['true', 'false']).safeParse(form.get('on'))];
    if (!what.success || !on.success) error(400, ROOM_TEXTS.invalid);
    const result = await setSharing(getDb(), accountId, roomId, characterId, { [what.data]: on.data === 'true' });
    if (result !== true) return refuse(result);
    return { message: on.data === 'true' ? TEXTS.shown : TEXTS.hidden };
  },

  async appoint(event) {
    const { accountId, roomId, characterId, role } = await readForm(event);
    const result = await appoint(getDb(), accountId, roomId, characterId, role);
    return result === true ? { message: TEXTS.appointed } : refuse(result);
  },

  async dismiss(event) {
    const { accountId, roomId, characterId, role } = await readForm(event);
    const result = await dismiss(getDb(), accountId, roomId, characterId, role);
    return result === true ? { message: TEXTS.dismissed } : refuse(result);
  },

  async dismissAllBy(event) {
    const { accountId } = requireSession(event);
    const by = giverSchema.safeParse((await event.request.formData()).get('by'));
    if (!by.success) error(400, ROOM_TEXTS.invalid);
    requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
    const result = await dismissAllBy(getDb(), accountId, roomOf(event), by.data);
    if (typeof result === 'string') return refuse(result);
    return { message: TEXTS.allDismissed(result) };
  },

  async createDoctrine(event) {
    const { accountId } = requireSession(event);
    const roomId = roomOf(event);
    const name = z.string().safeParse((await event.request.formData()).get('name'));
    if (!name.success) error(400, ROOM_TEXTS.invalid);
    requireTake(DOCTRINES, accountId, event, ROOM_TEXTS.changes);
    const result = await createDoctrine(getDb(), accountId, roomId, name.data).catch((problem: unknown) => ({ problem }));
    if (typeof result === 'object' && 'problem' in result) return refuseFit(result.problem, {});
    if (typeof result === 'object') redirect(303, `/doktrin/${result.id}/bearbeiten`);
    return result === 'FULL' ? fail(409, { message: TEXTS.full }) : result === 'NOT_FOUND' ? refuse(result) : refuseDoctrine(result);
  },

  async restoreDoctrine(event) {
    const { accountId } = requireSession(event);
    roomOf(event);
    const id = z.uuid().safeParse((await event.request.formData()).get('doctrine'));
    requireTake(DOCTRINES, accountId, event, ROOM_TEXTS.changes);
    const result = id.success ? await restore(getDb(), accountId, id.data) : 'NOT_FOUND';
    return result === true ? { message: TEXTS.restored } : result === 'FULL' ? fail(409, { message: TEXTS.full }) : refuseDoctrine(result);
  },

  async invite(event) {
    const { accountId } = requireSession(event);
    const result = await invite(getDb(), accountId, roomOf(event));
    if (typeof result === 'object') {
      return { message: TEXTS.invited, link: `${getConfig().origin.origin}/einladung/${result.token}`, until: result.expiresAt };
    }
    if (result === 'FULL') return fail(409, { message: TEXTS.manyOpen });
    if (result === 'TOO_MANY') return fail(429, { message: TEXTS.manyToday });
    return refuse(result);
  },

  async withdraw(event) {
    const { accountId } = requireSession(event);
    const id = z.uuid().safeParse((await event.request.formData()).get('invitation'));
    const result = id.success ? await withdrawInvitation(getDb(), accountId, roomOf(event), id.data) : 'UNKNOWN';
    if (result === 'UNKNOWN') error(404, TEXTS.noInvitation);
    return result === true ? { message: TEXTS.withdrawn } : refuse(result);
  },

  async rename(event) {
    const { accountId } = requireSession(event);
    const name = nameSchema.safeParse((await event.request.formData()).get('name'));
    if (!name.success) return fail(400, { message: ROOM_TEXTS.circleName });
    requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
    const result = await renameCircle(getDb(), accountId, roomOf(event), name.data);
    return result === true ? { message: TEXTS.renamed } : refuse(result);
  },

  async lead(event) {
    const { accountId, roomId, characterId, form } = await readCharacter(event);
    const result = await chooseLead(getDb(), accountId, roomId, characterId, form.get('knowingly') === 'yes');
    if (result === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (result === 'NO_CHARACTER') error(404, LOGIN_TEXTS.unknownCharacter);
    // Not a fail: who is not in the circle has no page here to read it on.
    if (result === 'FULL') error(409, ROOM_TEXTS.circleFull);
    if (result === 'OUTSIDE') error(409, ROOM_TEXTS.outside);
    if (result === 'REVEALS') error(409, ROOM_TEXTS.reveals);
    redirect(303, `/gruppen/${roomId}`);
  },

  async offer(event) {
    const { accountId } = requireSession(event);
    const character = z.union([z.literal('').transform(() => null), characterSchema]).safeParse((await event.request.formData()).get('character'));
    if (!character.success) error(400, ROOM_TEXTS.invalid);
    requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
    const result = await offerCircle(getDb(), accountId, roomOf(event), character.data);
    if (result !== true) return refuse(result);
    return { message: character.data === null ? TEXTS.offerBack : TEXTS.offered };
  },

  async answer(event) {
    const { accountId } = requireSession(event);
    const accept = z.enum(['yes', 'no']).safeParse((await event.request.formData()).get('accept'));
    if (!accept.success) error(400, ROOM_TEXTS.invalid);
    const result = await answerOffer(getDb(), accountId, roomOf(event), accept.data === 'yes');
    if (result === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
    if (result === 'FULL') return fail(409, { message: ROOM_TEXTS.circlesFull });
    return { message: accept.data === 'yes' ? TEXTS.accepted : TEXTS.declined };
  },

  async delete(event) {
    const { accountId } = requireSession(event);
    const result = await deleteCircle(getDb(), accountId, roomOf(event));
    if (result !== true) return refuse(result);
    redirect(303, '/gruppen');
  },
} satisfies Actions;

function refuse(reason: AppointmentRefusal) {
  if (reason === 'NOT_FOUND') error(404, ROOM_TEXTS.unknownRoom);
  if (reason === 'NO_MEMBER') error(404, ROOM_TEXTS.unknownMember);
  if (reason === 'FORBIDDEN') return fail(403, { message: TEXTS.onlyLead });
  return fail(409, { message: reason === 'STALE' ? ROOM_TEXTS.stale : TEXTS.mayAlready });
}

function roomOf({ params }: Pick<RequestEvent, 'params'>): string {
  const id = z.uuid().safeParse(params.id);
  if (!id.success) error(404, ROOM_TEXTS.unknownRoom);
  return id.data.toLowerCase();
}

async function readChange(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const roomId = roomOf(event);
  const form = await event.request.formData();
  requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
  return { accountId, roomId, form };
}

/** With an old proof of the lead nobody is one, see leadIsProven, but a moderator can still be one. STALE: EVE has not answered. */
async function roleOf(accountId: string, roomId: string) {
  const proven = await leadIsProven(getDb(), accountId, roomId);
  const roles = await moderates(getDb(), accountId, roomId);
  if (typeof roles === 'string') return roles;
  return roles.find((role) => role !== 'lead' || proven) ?? 'STALE';
}

/** Before EVE is asked about a name. No room of a corporation is a circle, which looks like none. */
async function mayInvite(accountId: string, roomId: string): Promise<true | 'NOT_FOUND' | 'FORBIDDEN' | 'STALE'> {
  const role = await roleOf(accountId, roomId);
  if (role === 'NOT_FOUND' || role === 'STALE') return role;
  if (role !== 'lead') return 'FORBIDDEN';
  return (await circlesOf(getDb(), accountId)).some(({ id }) => id === roomId) || 'NOT_FOUND';
}

/** What EVE knows by exactly this name, or why it does not say it. */
const named = (accountId: string, name: string) => findNamed(accountId, [name]).catch((problem: unknown) => {
  if (!(problem instanceof EsiError)) throw problem;
  const { status, message } = explain(problem);
  return fail(status, { message });
});

/** The one a form names, by the name EVE knows it by. `roomId`: also somebody of the list of who takes part there. */
async function wanted(event: RequestEvent, accountId: string, form: FormData, roomId: string | null): Promise<Named | ReturnType<typeof fail<{ message: string }>>> {
  const character = characterSchema.safeParse(form.get('character'));
  if (roomId && character.success) {
    const one = (await membersOf(getDb(), accountId, roomId)).find(({ id }) => id === character.data);
    return one ? { kind: 'character', id: one.id, name: one.name } : error(404, ROOM_TEXTS.unknownMember);
  }
  const target = targetSchema.safeParse(form.get('target'));
  if (!target.success) error(400, ROOM_TEXTS.invalid);
  requireTake(NAMES, accountId, event, TEXTS.searches);
  // Once more, because what is stored must be the name EVE knows it by.
  const found = await named(accountId, target.data.name);
  if (!Array.isArray(found)) return found;
  const { kind, id, name } = target.data;
  return found.find((one) => one.kind === kind && one.id === id) ?? fail(404, { message: TEXTS.nothing(name) });
}

async function readCharacter(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const roomId = roomOf(event);
  const form = await event.request.formData();
  const character = characterSchema.safeParse(form.get('character'));
  if (!character.success) error(400, ROOM_TEXTS.invalid);
  requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
  return { accountId, roomId, characterId: character.data, form };
}

/** Only who and as what. Who asks comes from the session, and what it may do from the database. */
async function readForm(event: RequestEvent) {
  const { accountId } = requireSession(event);
  const roomId = roomOf(event);
  const form = await event.request.formData();
  const [character, role] = [characterSchema.safeParse(form.get('character')), roleSchema.safeParse(form.get('role'))];
  if (!character.success || !role.success) error(400, ROOM_TEXTS.invalid);
  requireTake(CHANGES, accountId, event, ROOM_TEXTS.changes);
  return { accountId, roomId, characterId: character.data, role: role.data };
}

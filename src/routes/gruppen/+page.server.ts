import { error, fail, redirect, type Actions, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { texts } from '../../lib/i18n.ts';
import { ROOM_TEXTS } from '../../lib/rooms/texts.ts';
import { setSharing, sharingAnywhere } from '../../lib/server/doctrines/readiness.ts';
import { listCharacters } from '../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS } from '../../lib/server/auth/login.ts';
import { requireSession } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { requireTake } from '../../lib/server/limits.ts';
import { dismissEnded, endedOf, inGameCorporation, roomsOf } from '../../lib/server/rooms/access.ts';
import { refreshRooms } from '../../lib/server/doctrines/pages.ts';
import { belongings } from '../../lib/server/rooms/affiliation.ts';
import { circlesOf, createCircle, hideCircle, leadChoice } from '../../lib/server/rooms/circles.ts';
import { CHECK_MS } from '../../lib/server/rooms/deadlines.ts';
import { join, JOINS } from '../../lib/server/rooms/pages.ts';
import { leaveRoom, openRoom } from '../../lib/server/rooms/rooms.ts';
import { stateOf } from '../../lib/server/scopes.ts';
import { oneLine } from '../../lib/sim/engine.ts';

const TEXTS = texts({
  de: {
    onlyLead: 'Öffnen kann die Gruppe nur, wer laut EVE leitet.',
    left: 'Der Charakter hat die Gruppe verlassen. Was er dort durfte, ist beendet.',
    staysOut: 'Der Charakter liest nur mit. Niemand sieht seinen Namen.',
    hidden: 'FCs sehen von diesem Charakter nichts mehr. Die Antworten sind gelöscht.',
    circleHidden: 'Die Gruppe ist ausgeblendet. An deinen Rechten ändert das nichts.',
    circleShown: 'Die Gruppe steht wieder bei den anderen.',
    noNotice: 'Diesen Hinweis gibt es nicht.',
    dismissed: 'Der Hinweis ist weg.',
  },
  en: {
    onlyLead: 'Only somebody who leads according to EVE can open the group.',
    left: 'The character has left the group. What it was allowed to do there has ended.',
    staysOut: 'The character only reads. Nobody sees its name.',
    hidden: 'FCs no longer see anything of this character. The answers are deleted.',
    circleHidden: 'The group is hidden. Your rights stay the same.',
    circleShown: 'The group is back with the others.',
    noNotice: 'This notice does not exist.',
    dismissed: 'The notice is gone.',
  },
});

const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
/** What is left of it on a page. */
const nameSchema = z.string().max(1000).transform(oneLine).pipe(z.string().min(1).max(100));
const kindSchema = z.enum(['corporation', 'alliance']);

/** Why a character cannot be in a room: `login`: EVE is not asked without a new grant, `eve`: no answer from EVE, `npc`: a corporation of the game. */
type Problem = 'unknown' | 'login' | 'eve' | 'npc';

export const load = (async (event) => {
  // An action may have ended with the session. Then nothing of the account is shown.
  if (event.request.method === 'POST' && !event.locals.session) return { rooms: [], strange: [], hidden: [], ended: [], others: [], own: [] };
  const { accountId } = requireSession(event);
  const characters = await listCharacters(getDb(), accountId);
  await refreshRooms(accountId);
  const [found, ended, facts, npc, circles] = await Promise.all([roomsOf(getDb(), accountId), endedOf(getDb(), accountId), belongings(getDb(), accountId), inGameCorporation(getDb(), accountId), circlesOf(getDb(), accountId)]);
  // Also those it owns without a character in them.
  found.push(...circles.filter(({ id }) => !found.some((room) => room.id === id)).map(({ id, name }) => ({ id, name, kind: 'friends' as const, executor: null, characters: [] })));
  // Anybody can invite a whole corporation. Such a circle stands apart until it was opened, and nowhere once it is hidden.
  const invited = (state: 'new' | 'hidden') => circles.filter((one) => one.invited === state).map(({ id, name }) => ({ id, name }));
  const [strange, hidden] = [invited('new'), invited('hidden')];
  const apart = new Set([...strange, ...hidden].map(({ id }) => id));
  // Whoever has no leader in it needs one.
  const choices = new Map(await Promise.all(circles.filter(({ own, led }) => own && !led).map(async ({ id }) => [id, await leadChoice(getDb(), accountId, id)] as const)));
  const ownOf = new Map(characters.map((character) => [character.id, character]));
  const factsOf = new Map(facts.map((fact) => [fact.id, fact]));
  const sharing = await sharingAnywhere(getDb(), accountId);
  const withoutGrant = (id: number) => ownOf.get(id)?.scopes.length === 0;
  /** All that the account could read it with are banned. Then it learns nothing but that, and the room is a 404 for it. */
  const isLocked = (own: { banned: boolean }[]) => own.length > 0 && own.every(({ banned }) => banned);
  const rooms = found.filter(({ id }) => !apart.has(id ?? '')).map(({ characters: own, ...room }) => ({
    ...room,
    id: isLocked(own) ? null : room.id,
    locked: isLocked(own),
    circle: circles.find(({ id }) => id === room.id) ?? null,
    choice: choices.get(room.id ?? '') ?? null,
    // Older than an hour although it has just been asked for.
    silent: own.some(({ right, checkedAt }) => right && checkedAt !== null && checkedAt.getTime() < Date.now() - CHECK_MS),
    characters: own.map(({ id, name, joined, comes, right, isModerator, banned, checkedAt, until }) => ({
      id, name, joined, comes, right, isModerator, banned,
      shares: sharing.some((one) => one.roomId === room.id && one.characterId === id),
      login: withoutGrant(id),
      checked: checkedAt,
      until,
      // Only a director misses something without it, and only the player knows that. Said once, at the corporation.
      hint: banned || right === 'lead' || room.kind !== 'corporation' ? null
        : factsOf.get(id)?.director === 'waiting' ? 'waiting' as const
        : ownOf.has(id) && stateOf(ownOf.get(id)!, 'corporation') !== 'on' ? 'off' as const : null,
    })),
  }));
  const shown = new Set(found.filter(({ kind }) => kind !== 'friends').flatMap(({ characters: own }) => own.map(({ id }) => id)));
  const others = characters.filter(({ id }) => !shown.has(id)).map(({ id, name }): { id: number; name: string; problem: Problem } => {
    const fact = factsOf.get(id);
    return { id, name: oneLine(name), problem: npc.includes(id) ? 'npc' : fact && !fact.corporation ? 'unknown' : withoutGrant(id) ? 'login' : 'eve' };
  });
  return { rooms, strange, hidden, ended, others, own: characters.map(({ id, name }) => ({ id, name: oneLine(name) })) };
}) satisfies ServerLoad;

export const actions = {
  async open(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const kind = kindSchema.safeParse(form.get('kind'));
    if (!kind.success) error(400, ROOM_TEXTS.invalid);
    const characterId = characterOf(form);
    requireTake(JOINS, accountId, event, ROOM_TEXTS.joins);
    const result = await openRoom(getDb(), accountId, characterId, kind.data);
    if (typeof result === 'object') redirect(303, `/gruppen/${result.roomId}`);
    if (result === 'NOT_FOUND') error(404, LOGIN_TEXTS.unknownCharacter);
    return result === 'FORBIDDEN' ? fail(403, { message: TEXTS.onlyLead }) : fail(409, { message: ROOM_TEXTS.stale });
  },

  async create(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const characterId = characterOf(form);
    const name = nameSchema.safeParse(form.get('name'));
    if (!name.success) return fail(400, { message: ROOM_TEXTS.circleName });
    requireTake(JOINS, accountId, event, ROOM_TEXTS.joins);
    const result = await createCircle(getDb(), accountId, name.data, characterId);
    if (result === 'NO_CHARACTER') error(404, LOGIN_TEXTS.unknownCharacter);
    if (result === 'FULL') return fail(409, { message: ROOM_TEXTS.circlesFull });
    redirect(303, `/gruppen/${result.roomId}`);
  },

  async join(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    const [roomId, characterId] = [roomOf(form), characterOf(form)];
    return join(event, accountId, roomId, characterId);
  },

  async leave(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    if (!(await leaveRoom(getDb(), accountId, roomOf(form), characterOf(form)))) error(404, ROOM_TEXTS.unknownRoom);
    return { message: form.has('comes') ? TEXTS.staysOut : TEXTS.left };
  },

  /** Works also while the room itself is closed to the player, because EVE does not answer. */
  async hide(event) {
    const { accountId } = requireSession(event);
    const form = await event.request.formData();
    if ((await setSharing(getDb(), accountId, roomOf(form), characterOf(form), { fly: false, ready: false })) !== true) error(404, ROOM_TEXTS.unknownRoom);
    return { message: TEXTS.hidden };
  },

  async hideCircle(event) {
    const { accountId } = requireSession(event);
    if (!(await hideCircle(getDb(), accountId, roomOf(await event.request.formData()), true))) error(404, ROOM_TEXTS.unknownRoom);
    return { message: TEXTS.circleHidden };
  },

  async showCircle(event) {
    const { accountId } = requireSession(event);
    if (!(await hideCircle(getDb(), accountId, roomOf(await event.request.formData()), false))) error(404, ROOM_TEXTS.unknownRoom);
    return { message: TEXTS.circleShown };
  },

  async dismissEnded(event) {
    const { accountId } = requireSession(event);
    const id = z.uuid().safeParse((await event.request.formData()).get('ended'));
    if (!id.success || !(await dismissEnded(getDb(), accountId, id.data))) error(404, TEXTS.noNotice);
    return { message: TEXTS.dismissed };
  },
} satisfies Actions;

function roomOf(form: FormData): string {
  const id = z.uuid().safeParse(form.get('room'));
  if (!id.success) error(404, ROOM_TEXTS.unknownRoom);
  return id.data;
}

function characterOf(form: FormData): number {
  const id = characterSchema.safeParse(form.get('character'));
  if (!id.success) error(404, LOGIN_TEXTS.unknownCharacter);
  return id.data;
}

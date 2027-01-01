import { error, fail, type Actions, type RequestEvent, type ServerLoad } from '@sveltejs/kit';
import { z } from 'zod';
import { syncAssets } from '../../lib/server/assets.ts';
import { endGrant, listCharacters, setLoginAllowed, setMain, switchGroup, unlinkCharacter, type Refusal } from '../../lib/server/auth/characters.ts';
import { LOGIN_TEXTS, redirectToEve } from '../../lib/server/auth/login.ts';
import { COOKIE_OPTIONS, isFresh, readSession, requireSession, SESSION_COOKIE } from '../../lib/server/auth/sessions.ts';
import { getDb } from '../../lib/server/db.ts';
import { GRANT } from '../../lib/grant.ts';
import { requireTake } from '../../lib/server/limits.ts';
import { loadPilot, type Pilot } from '../../lib/server/pilot.ts';
import { belongings, MAX_TOKENS, refreshFacts } from '../../lib/server/rooms/affiliation.ts';
import { CHECK_MS, UNKNOWN_MS } from '../../lib/server/rooms/deadlines.ts';
import { GROUPS, GROUP_IDS, groupSchema, stateOf, type GroupId, type GroupState } from '../../lib/server/scopes.ts';
import { syncAccount } from '../../lib/server/sync.ts';
import { PILOTS } from '../../lib/sync.ts';
import { tag, texts } from '../../lib/i18n.ts';

const LINK_STARTS = { name: 'link start', max: 100, windowMs: 600_000 };
const REFRESHES = { name: 'skill refresh', max: 10, windowMs: 60_000 };
const CHECKS = { name: 'affiliation checks', max: 1, windowMs: 60_000 };
// Some of them write a security event. A crew of 50 can switch everything off and on again in one go.
const CHANGES = { name: 'crew changes', max: 1200, windowMs: 3_600_000 };

const TEXTS = texts({
  de: {
    changes: 'Änderungen', checks: 'Prüfungen', refreshes: 'Aktualisierungen',
    notRevoked: 'EVE hat den Widerruf der Freigaben aber nicht bestätigt. Entferne Fitsune in deinem EVE-Konto auf der Seite „Third-Party Applications“.',
    noMain: 'Dein Main ist nicht mehr da. Wähle zuerst einen neuen Main.',
    loggedOut: 'Du bist jetzt abgemeldet.',
    invalid: 'Diese Eingabe ist ungültig.',
    mainMayLogin: 'Der Main darf sich immer anmelden.',
    loginRight: (allowed: boolean): string => (allowed ? 'Der Charakter darf sich jetzt anmelden.' : 'Der Charakter darf sich nicht mehr anmelden.'),
    otherMain: 'Dein Main hat sich inzwischen geändert. Prüfe die Auswahl und versuche es noch einmal.',
    mainChanged: 'Dein Main ist geändert.',
    on: (label: string) => `Eingeschaltet: ${label}.`,
    off: (label: string, deleted: boolean) => `Ausgeschaltet: ${label}. Fitsune benutzt das nicht mehr${deleted ? ' und hat die Daten dazu gelöscht' : ''}.`,
    noGrant: 'Hier ist keine Freigabe mehr gespeichert. Ob EVE noch eine hat, siehst du in deinem EVE-Konto auf der Seite „Third-Party Applications“. Dort kannst du Fitsune entfernen.',
    grantEnded: 'Alle Freigaben sind bei EVE beendet und die Daten dazu hier gelöscht.',
    grantDeleted: 'Die Freigaben und die Daten dazu sind hier gelöscht.',
    fresh: 'Die Skills sind so aktuell, wie EVE sie herausgibt.',
    refused: (names: string) => `Nicht aktualisiert: ${names}. EVE antwortet gerade nicht oder verweigert den Zugriff. `,
    behind: 'Noch nicht alle Charaktere waren an der Reihe. ',
    again: 'Versuche es in 1 Minute noch einmal.',
    checked: 'Corp und Allianz sind geprüft. Ob ein Charakter Direktor ist, prüft Fitsune nur mit der Freigabe „Corporation“.',
    notChecked: 'EVE hat noch nicht für alle Charaktere geantwortet. Lade die Seite gleich neu oder versuche es in 1 Minute noch einmal.',
    restChecks: (max: number) => ` Direktoren prüft Fitsune für höchstens ${max} Charaktere auf einmal. Drücke für die anderen in 1 Minute noch einmal.`,
    mainStays: 'Der Main lässt sich nicht lösen. Wähle zuerst einen anderen Main oder lösche dein Konto.',
    unlinked: 'Der Charakter ist gelöst.',
    unlinkedHere: 'Der Charakter ist gelöst und seine Daten sind hier gelöscht.',
  },
  en: {
    changes: 'changes', checks: 'checks', refreshes: 'updates',
    notRevoked: 'But EVE has not confirmed that the permissions are revoked. Remove Fitsune in your EVE account on the page “Third-Party Applications”.',
    noMain: 'Your main is gone. Choose a new main first.',
    loggedOut: 'You are logged out now.',
    invalid: 'This input is not valid.',
    mainMayLogin: 'The main may always log in.',
    loginRight: (allowed) => (allowed ? 'The character may log in now.' : 'The character may no longer log in.'),
    otherMain: 'Your main has changed in the meantime. Check your choice and try again.',
    mainChanged: 'Your main is changed.',
    on: (label) => `Switched on: ${label}.`,
    off: (label, deleted) => `Switched off: ${label}. Fitsune no longer uses this${deleted ? ' and has deleted the data that belongs to it' : ''}.`,
    noGrant: 'No permission is stored here any more. You can see whether EVE still has one in your EVE account on the page “Third-Party Applications”. There you can remove Fitsune.',
    grantEnded: 'All permissions are ended at EVE, and the data that belongs to them is deleted here.',
    grantDeleted: 'The permissions and the data that belongs to them are deleted here.',
    fresh: 'The skills are as current as EVE provides them.',
    refused: (names) => `Not updated: ${names}. EVE is not answering right now or refuses access. `,
    behind: 'Not all characters have had their turn yet. ',
    again: 'Try again in 1 minute.',
    checked: 'Corp and alliance are checked. Fitsune checks whether a character is a director only with the permission “Corporation”.',
    notChecked: 'EVE has not answered for all characters yet. Reload the page in a moment or try again in 1 minute.',
    restChecks: (max) => ` Fitsune checks directors for at most ${max} characters at a time. Press again in 1 minute for the others.`,
    mainStays: 'The main cannot be unlinked. Choose another main first or delete your account.',
    unlinked: 'The character is unlinked.',
    unlinkedHere: 'The character is unlinked, and its data is deleted here.',
  },
});

const characterSchema = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);
const mainSchema = z.object({
  // Empty: the page showed no main.
  shownMain: z.union([z.literal('').transform(() => null), characterSchema]),
  keepLogin: z.literal('on').nullable(),
});
const allowedSchema = z.enum(['true', 'false']).transform((value) => value === 'true');
const switchSchema = z.object({ group: groupSchema, on: allowedSchema });

export const load = (async (event) => {
  event.depends(PILOTS);
  // An action may have ended this session. Its message is still shown, but nothing of the account.
  if (event.request.method === 'POST' && !event.locals.session) return { characters: [], current: null, groups: [] };
  const { accountId, characterId } = requireSession(event);
  const list = await listCharacters(getDb(), accountId);
  // Only what is stored: opening the page must not start up to 50 refreshes.
  const pilots = await Promise.all(list.map(({ id }) => loadPilot(getDb(), accountId, id, false)));
  const places = new Map((await belongings(getDb(), accountId)).map(({ id, checkedAt, ...place }) => [id, { ...place, at: checkedAt }]));
  const characters = list.map(({ scopes, off, ...character }, index) => {
    const states = Object.fromEntries(GROUP_IDS.map((id) => [id, stateOf({ scopes, off }, id)])) as Record<GroupId, GroupState>;
    const pilot = pilots[index];
    return { ...character, states, granted: scopes.length > 0, skills: pilot ? shownSkills(pilot) : null, place: places.get(character.id) ?? null };
  });
  return { characters, current: characterId, groups: GROUP_IDS.map((id) => ({ id, label: GROUPS[id].label, text: GROUPS[id].text, used: GROUPS[id].used })) };
}) satisfies ServerLoad;

export const actions = {
  async link(event) {
    const { accountId } = requireSession(event);
    requireTake(LINK_STARTS, accountId, event);
    return redirectToEve(event.cookies, { purpose: 'link', accountId });
  },

  async loginRight(event) {
    const { accountId, characterId, form } = await readForm(event);
    const allowed = allowedSchema.safeParse(form.get('allowed'));
    if (!allowed.success) invalid();
    if (allowed.data && !(await isFresh(getDb(), requireSession(event)))) return stale();
    const result = await setLoginAllowed(getDb(), accountId, characterId, allowed.data);
    if (!result) notFound();
    if (result !== true) return refuse(result, TEXTS.mainMayLogin);
    return done(event, TEXTS.loginRight(allowed.data));
  },

  async main(event) {
    const { accountId, characterId, form } = await readForm(event);
    const choice = mainSchema.safeParse({ shownMain: form.get('shownMain'), keepLogin: form.get('keepLogin') });
    if (!choice.success) invalid();
    if (!(await isFresh(getDb(), requireSession(event)))) return stale();
    const { shownMain, keepLogin } = choice.data;
    const result = await setMain(getDb(), accountId, characterId, keepLogin === 'on', shownMain);
    if (!result) notFound();
    if (result === 'OTHER_MAIN') {
      return fail(409, { message: TEXTS.otherMain });
    }
    return done(event, TEXTS.mainChanged);
  },

  /** Asks EVE for everything once more, for exactly this character. */
  async renew(event) {
    const { accountId, characterId } = await readForm(event);
    requireTake(LINK_STARTS, accountId, event);
    return redirectToEve(event.cookies, { purpose: 'scopes', accountId, characterId });
  },

  async switch(event) {
    const { accountId, characterId, form } = await readForm(event);
    const choice = switchSchema.safeParse({ group: form.get('group'), on: form.get('on') });
    if (!choice.success) invalid();
    const { group, on } = choice.data;
    if (!(await switchGroup(getDb(), accountId, characterId, group, on))) notFound();
    const { label, data } = GROUPS[group];
    return {
      message: on ? TEXTS.on(label) : TEXTS.off(label, data.length > 0),
      open: characterId,
    };
  },

  async endGrant(event) {
    const { accountId, characterId } = await readForm(event);
    const result = await endGrant(getDb(), accountId, characterId);
    if (!result) notFound();
    if (result.revoked === null) return { message: TEXTS.noGrant };
    const ended = result.revoked ? TEXTS.grantEnded : `${TEXTS.grantDeleted} ${TEXTS.notRevoked}`;
    return { message: `${ended} ${GRANT.again}` };
  },

  /** For pages without JavaScript. The others do this by themselves, see /sync. */
  async refresh(event) {
    const { accountId } = requireSession(event);
    requireTake(REFRESHES, accountId, event, TEXTS.refreshes);
    void syncAssets(getDb(), accountId);
    const { failed, behind } = await syncAccount(getDb(), accountId);
    if (failed.length === 0 && !behind) return { message: TEXTS.fresh };
    const refused = failed.length > 0 ? TEXTS.refused(new Intl.ListFormat(tag()).format(failed)) : '';
    return { message: `${refused}${behind ? TEXTS.behind : ''}${TEXTS.again}` };
  },

  /** Where all characters of the account belong, by the facts that are older than an hour. */
  async affiliation(event) {
    const { accountId } = requireSession(event);
    requireTake(CHECKS, accountId, event, TEXTS.checks);
    const ids = (await listCharacters(getDb(), accountId)).map(({ id }) => id);
    await refreshFacts(getDb(), accountId, ids);
    const current = (await belongings(getDb(), accountId)).filter(
      // Whom EVE does not know is asked about more rarely.
      ({ checkedAt, corporation }) => checkedAt.getTime() > Date.now() - (corporation ? CHECK_MS : UNKNOWN_MS),
    );
    const rest = ids.length > MAX_TOKENS ? TEXTS.restChecks(MAX_TOKENS) : '';
    return {
      message: `${current.length >= ids.length ? TEXTS.checked : TEXTS.notChecked}${rest}`,
    };
  },

  async unlink(event) {
    const { accountId, characterId } = await readForm(event);
    const result = await unlinkCharacter(getDb(), accountId, characterId);
    if (!result) notFound();
    if (typeof result === 'string') {
      return fail(409, { message: result === 'NO_MAIN' ? TEXTS.noMain : TEXTS.mainStays, account: result === 'MAIN' });
    }
    return done(event, result.revoked ? TEXTS.unlinked : `${TEXTS.unlinkedHere} ${TEXTS.notRevoked}`);
  },
} satisfies Actions;

function shownSkills({ skills, implants, fetchedAt, stale }: Pilot) {
  const minutes = Math.floor((Date.now() - fetchedAt.getTime()) / 60_000);
  const [value, unit] =
    minutes < 60 ? ([minutes, 'minute'] as const)
    : minutes < 1440 ? ([Math.floor(minutes / 60), 'hour'] as const)
    : ([Math.floor(minutes / 1440), 'day'] as const);
  return {
    skills: Object.keys(skills).length,
    implants: implants.length,
    at: fetchedAt,
    age: new Intl.RelativeTimeFormat(tag()).format(-value, unit),
    stale,
  };
}

async function readForm(event: RequestEvent) {
  const { accountId } = requireSession(event);
  requireTake(CHANGES, accountId, event, TEXTS.changes);
  const form = await event.request.formData();
  const character = characterSchema.safeParse(form.get('character'));
  if (!character.success) notFound();
  return { accountId, characterId: character.data, form };
}

function invalid(): never {
  error(400, TEXTS.invalid);
}

function notFound(): never {
  error(404, LOGIN_TEXTS.unknownCharacter);
}

const stale = () => fail(403, { message: LOGIN_TEXTS.stale, stale: true });
const refuse = (reason: Refusal, message: string) => fail(409, { message: reason === 'NO_MAIN' ? TEXTS.noMain : message });

/** The change may have ended the session that made it. */
async function done({ cookies, locals }: RequestEvent, message: string) {
  locals.session = await readSession(getDb(), cookies.get(SESSION_COOKIE)!);
  if (locals.session) return { message };
  cookies.delete(SESSION_COOKIE, COOKIE_OPTIONS);
  return { message: `${message} ${TEXTS.loggedOut}` };
}

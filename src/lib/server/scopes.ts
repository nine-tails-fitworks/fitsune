import { z } from 'zod';
import { texts } from '../i18n.ts';

type Group = {
  /** Read anew each time, in the language of whoever asks. */
  readonly label: string;
  /** What for, in one sentence for the player. */
  readonly text: string;
  scopes: readonly [string, ...string[]];
  /** What goes when the group is switched off: kinds of character_data, and `structures` for the access to them. */
  data: readonly string[];
  /** Something in Fitsune needs it already. */
  used: boolean;
};

const TEXTS = texts({
  de: {
    skills: { label: 'Skills und Implantate', text: 'Berechnet Fits mit den Skills und Implantaten dieses Charakters. Zeigt auch deine Sprungklone. Die Skillqueue kommt später.' },
    fitsRead: { label: 'Fits lesen', text: 'Zeigt in den Fittings die Fits, die im Spiel gespeichert sind.' },
    fitsWrite: { label: 'Fits ins Spiel speichern', text: 'Legt einen Fit im Spiel ab, wenn du es bestätigst.' },
    assets: { label: 'Besitz und Verträge', text: 'Sieht nach, welche Schiffe und Teile du hast und wo sie liegen. Verträge kommen später.' },
    markets: { label: 'Märkte in Strukturen', text: 'Findet Preise in Spielerstrukturen, in denen du handeln darfst.' },
    corporation: { label: 'Corporation', text: 'Sieht nur nach, ob der Charakter Direktor seiner Corporation ist, und merkt sich Ja oder Nein. Andere Rollen, Titel, Mitglieder, Hangars und Besitz der Corporation benutzt Fitsune nicht.' },
    contacts: { label: 'Kontakte und Standings', text: 'Erkennt, wer für dich, deine Corporation und deine Allianz Freund ist.' },
    fleet: { label: 'Flotte und Standort', text: 'Sieht deine Flotte, deinen Standort, dein aktuelles Schiff und ob du online bist.' },
    killmails: { label: 'Killmails', text: 'Liest deine Killmails und die der Corporation.' },
    client: { label: 'Fenster und Wegpunkte im Spiel', text: 'Öffnet im Spiel ein Fenster oder setzt einen Wegpunkt, wenn du es anklickst.' },
  },
  en: {
    skills: { label: 'Skills and implants', text: 'Calculates fits with the skills and implants of this character. Also shows your jump clones. The skill queue comes later.' },
    fitsRead: { label: 'Read fits', text: 'Shows on the page “Fittings” the fits that are saved in the game.' },
    fitsWrite: { label: 'Save fits to the game', text: 'Saves a fit in the game when you confirm it.' },
    assets: { label: 'Assets and contracts', text: 'Looks up which ships and parts you have and where they are. Contracts come later.' },
    markets: { label: 'Markets in structures', text: 'Finds prices in player structures where you are allowed to trade.' },
    corporation: { label: 'Corporation', text: 'Only looks up whether the character is a director of its corporation and remembers yes or no. Fitsune does not use other roles, titles, members, hangars or assets of the corporation.' },
    contacts: { label: 'Contacts and standings', text: 'Recognizes who is a friend to you, your corporation and your alliance.' },
    fleet: { label: 'Fleet and location', text: 'Sees your fleet, your location, your current ship and whether you are online.' },
    killmails: { label: 'Killmails', text: 'Reads your killmails and those of the corporation.' },
    client: { label: 'Windows and waypoints in the game', text: 'Opens a window or sets a waypoint in the game when you click it.' },
  },
});

/**
 * Every login asks EVE for all of these at once. The player switches single groups off here, see `allows`. The ids are
 * stored in character.groups_off.
 */
export const GROUPS = {
  skills: {
    get label() { return TEXTS.skills.label; },
    get text() { return TEXTS.skills.text; },
    scopes: [
      'esi-skills.read_skills.v1',
      'esi-clones.read_implants.v1',
      'esi-skills.read_skillqueue.v1',
      'esi-clones.read_clones.v1',
    ],
    data: ['skills', 'implants', 'clones'],
    used: true,
  },
  fitsRead: {
    get label() { return TEXTS.fitsRead.label; },
    get text() { return TEXTS.fitsRead.text; },
    scopes: ['esi-fittings.read_fittings.v1'],
    data: [],
    used: true,
  },
  fitsWrite: {
    get label() { return TEXTS.fitsWrite.label; },
    get text() { return TEXTS.fitsWrite.text; },
    scopes: ['esi-fittings.write_fittings.v1'],
    data: [],
    used: true,
  },
  assets: {
    get label() { return TEXTS.assets.label; },
    get text() { return TEXTS.assets.text; },
    scopes: [
      'esi-assets.read_assets.v1',
      'esi-contracts.read_character_contracts.v1',
      'esi-contracts.read_corporation_contracts.v1',
    ],
    data: ['assets'],
    used: true,
  },
  markets: {
    get label() { return TEXTS.markets.label; },
    get text() { return TEXTS.markets.text; },
    scopes: ['esi-markets.structure_markets.v1', 'esi-universe.read_structures.v1', 'esi-search.search_structures.v1'],
    data: ['structures'],
    used: true,
  },
  corporation: {
    get label() { return TEXTS.corporation.label; },
    get text() { return TEXTS.corporation.text; },
    scopes: [
      'esi-characters.read_corporation_roles.v1',
      'esi-characters.read_titles.v1',
      'esi-corporations.read_corporation_membership.v1',
      'esi-corporations.read_titles.v1',
      'esi-corporations.read_divisions.v1',
      'esi-corporations.read_structures.v1',
      'esi-assets.read_corporation_assets.v1',
    ],
    data: ['director'],
    used: true,
  },
  contacts: {
    get label() { return TEXTS.contacts.label; },
    get text() { return TEXTS.contacts.text; },
    scopes: ['esi-characters.read_contacts.v1', 'esi-corporations.read_contacts.v1', 'esi-alliances.read_contacts.v1'],
    data: [],
    used: false,
  },
  fleet: {
    get label() { return TEXTS.fleet.label; },
    get text() { return TEXTS.fleet.text; },
    scopes: [
      'esi-fleets.read_fleet.v1',
      'esi-location.read_location.v1',
      'esi-location.read_ship_type.v1',
      'esi-location.read_online.v1',
    ],
    data: [],
    used: false,
  },
  killmails: {
    get label() { return TEXTS.killmails.label; },
    get text() { return TEXTS.killmails.text; },
    scopes: ['esi-killmails.read_killmails.v1', 'esi-killmails.read_corporation_killmails.v1'],
    data: [],
    used: false,
  },
  client: {
    get label() { return TEXTS.client.label; },
    get text() { return TEXTS.client.text; },
    scopes: ['esi-ui.open_window.v1', 'esi-ui.write_waypoint.v1'],
    data: [],
    used: false,
  },
} as const satisfies Record<string, Group>;

export type GroupId = keyof typeof GROUPS;
export const GROUP_IDS = Object.keys(GROUPS) as GroupId[];
export const groupSchema = z.enum(GROUP_IDS);

/** What every login asks for. */
export const SCOPES: string[] = GROUP_IDS.flatMap((id) => [...GROUPS[id].scopes]);
const groupOf = new Map<string, GroupId>(GROUP_IDS.flatMap((id) => GROUPS[id].scopes.map((scope) => [scope, id] as const)));

/** `scopes` is what the stored token can do, `off` the groups the player has switched off. */
export type Grant = { scopes: string[]; off: string[] };

/** Whether Fitsune may use this scope. One without a group could not be switched off, so it is never used. */
export function allows({ scopes, off }: Grant, scope: string): boolean {
  const group = groupOf.get(scope);
  return group !== undefined && scopes.includes(scope) && !off.includes(group);
}

export type GroupState = 'on' | 'off' | 'missing';
/** `missing`: wanted, but the token lacks at least one of its scopes. */
export function stateOf(grant: Grant, id: GroupId): GroupState {
  if (grant.off.includes(id)) return 'off';
  return GROUPS[id].scopes.every((scope) => grant.scopes.includes(scope)) ? 'on' : 'missing';
}

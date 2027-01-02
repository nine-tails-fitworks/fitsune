// What the pages about rooms say. A room is called "Gruppe" or "group" there.
import { locale, tag, texts } from '../i18n.ts';

export type RoomKind = 'corporation' | 'alliance' | 'friends';
export type Right = 'read' | 'fc' | 'manager' | 'moderator' | 'lead';
/** What can be appointed. Leading comes from EVE, or from owning the circle. */
export type Role = 'fc' | 'manager' | 'moderator';

export const ROOM_TEXTS = texts({
  de: {
    unknownRoom: 'Diese Gruppe gibt es nicht.',
    unknownMember: 'Diesen Charakter gibt es in der Gruppe nicht.',
    /** Its account is deleted, or it is not linked with one any more. */
    gone: '(Charakter entfernt)',
    seen: 'Machst du mit, sehen Leitung, Moderatoren und Doktrin-Manager den Namen und FCs auch, was er fliegen kann (abschaltbar). Im Protokoll stehen Name und Tag bis zu 12 Monate, auch danach. Welche Charaktere noch dir gehören, zeigt Fitsune niemandem.',
    /** Without who has done it and why. */
    banned: (name: string) => `Für ${name} ist diese Gruppe gesperrt.`,
    takePart: 'Mitmachen', takeLead: 'Mitmachen und leiten',
    takesPart: 'Der Charakter macht jetzt mit.',
    /** Too many of them. */
    joins: 'Beitritte',
    /** While nobody leads: see leadChoice. */
    reveals: 'Mit dem Charakter, der zuletzt geleitet hat, geht es nicht mehr, oder Fitsune weiß nicht mehr, wer es war. Wer jetzt übernimmt, zeigt den anderen womöglich, dass er zu dem gehört, der zuletzt geleitet hat.',
    outside: 'Solange niemand leitet, geht das nur mit dem Charakter, der zuletzt geleitet hat. Hast du ihn nicht mehr, dann mit einem, der im Kreis ist. An jedem anderen könnten die anderen sehen, dass er dir gehört.',
    circleFull: 'Der Kreis ist voll: Mehr als 100 Charaktere können nicht dabei sein.',
    circlesFull: 'Du hast schon 10 Freundeskreise. Mehr gehen nicht.',
    circleName: 'Ein Freundeskreis braucht einen Namen mit höchstens 100 Zeichen.',
    onlyHere: 'Fitsune läuft gerade nur auf diesem Rechner, deshalb funktioniert der Link auch nur hier.',
    operator: 'Wer Fitsune betreibt, kann Gruppen, ihre Mitglieder und ihre Doktrinen in der Datenbank lesen.',
    stale: 'Fitsune konnte das gerade nicht bei EVE prüfen, deshalb ist nichts geändert. Versuche es gleich noch einmal.',
    invalid: 'Diese Eingabe ist ungültig.',
    /** Too many of them. */
    changes: 'Änderungen',
    offer: { strong: 'Dir wird die Leitung dieses Kreises angeboten,', rest: (name: string) => `mit ${name}. Danach gehört er dir.`, accept: 'Annehmen', decline: 'Ablehnen' },
    notAnswering: 'EVE antwortet gerade nicht.',
  },
  en: {
    unknownRoom: 'This group does not exist.',
    unknownMember: 'This character is not in the group.',
    gone: '(character removed)',
    seen: 'If you take part, the lead, the moderators and the doctrine managers see the name, and FCs also what it can fly (you can switch that off). The log keeps name and day for up to 12 months, also after it leaves. Fitsune shows nobody which other characters are yours.',
    banned: (name) => `${name} is banned from this group.`,
    takePart: 'Take part', takeLead: 'Take part and lead',
    takesPart: 'The character now takes part.',
    joins: 'attempts to take part',
    reveals: 'It no longer works with the character that led last, or Fitsune no longer knows which one that was. A character that takes over now may show the others that it belongs to whoever led last.',
    outside: 'As long as nobody leads, this only works with the character that led last. If you no longer have it, use one that is in the circle. With any other character, the others could see that it is yours.',
    circleFull: 'The circle is full: it cannot have more than 100 characters.',
    circlesFull: 'You already have 10 circles of friends. You cannot have more.',
    circleName: 'A circle of friends needs a name with at most 100 characters.',
    onlyHere: 'Fitsune only runs on this computer right now, so the link only works here too.',
    operator: 'Whoever runs Fitsune can read groups, their members and their doctrines in the database.',
    stale: 'Fitsune could not check this with EVE just now, so nothing has changed. Try again in a moment.',
    invalid: 'This input is not valid.',
    changes: 'changes',
    offer: { strong: 'You are offered the lead of this circle,', rest: (name) => `with ${name}. After that it belongs to you.`, accept: 'Accept', decline: 'Decline' },
    notAnswering: 'EVE is not answering right now.',
  },
});

export const KINDS: Record<RoomKind, string> = texts({
  de: { corporation: 'Corp', alliance: 'Allianz', friends: 'Freundeskreis' },
  en: { corporation: 'Corp', alliance: 'Alliance', friends: 'Circle of friends' },
});
export const RIGHTS: Record<Right, string> = texts({
  de: { read: 'Mitglied', fc: 'FC', manager: 'Doktrin-Manager', moderator: 'Moderator', lead: 'Leitung' },
  en: { read: 'Member', fc: 'FC', manager: 'Doctrine manager', moderator: 'Moderator', lead: 'Lead' },
});

/** What the right is good for. */
export const MAY: Record<Right, string> = texts({
  de: {
    read: 'Liest Doktrinen, die für alle bestimmt sind.',
    fc: 'Liest auch Doktrinen nur für FCs und schreibt Entwürfe.',
    manager: 'Darf alles, was ein FC darf, veröffentlicht und löscht Doktrinen und sieht das Protokoll.',
    moderator: 'Sieht, wer mitmacht, und sperrt Charaktere.',
    lead: 'Darf alles, auch ernennen und jede Sperre aufheben.',
  },
  en: {
    read: 'Reads doctrines that are meant for everybody.',
    fc: 'Also reads doctrines for FCs only, and writes drafts.',
    manager: 'May do everything an FC may do, publishes and deletes doctrines and sees the log.',
    moderator: 'Sees who takes part and bans characters.',
    lead: 'May do everything, including appointing people and lifting every ban.',
  },
});

/** The same in short, beside the buttons that give a role. */
export const TIPS: Record<Exclude<Right, 'read'>, string> = texts({
  de: {
    fc: 'Plant die Fits und sieht, wer sie fliegen kann.',
    manager: 'Wie ein FC, entscheidet aber zusätzlich, welche Doktrin gilt.',
    moderator: 'Kümmert sich nur um die Leute, nicht um Doktrinen. Andere Moderatoren und die Leitung kann er nicht sperren. Sperren der Leitung kann er auch nicht aufheben.',
    lead: 'In der Corp der CEO und die Direktoren, in der Allianz CEO und Direktoren der führenden Corp, im Freundeskreis der Ersteller. Sie darf alles.',
  },
  en: {
    fc: 'Plans the fits and sees who can fly them.',
    manager: 'Like an FC, and also decides which doctrine is valid.',
    moderator: 'Looks after the people only, not after doctrines. Cannot ban other moderators or the lead, and cannot lift a ban of the lead.',
    lead: 'In a corp the CEO and the directors, in an alliance the CEO and directors of the executor corp, in a circle of friends whoever made it. May do everything.',
  },
});

const LEADS = texts({
  de: {
    why: {
      joined: 'macht mit', appointed: 'von der Leitung ernannt',
      corporation: 'laut EVE CEO oder Direktor', alliance: 'laut EVE CEO oder Direktor der führenden Corp', friends: 'dir gehört der Kreis',
    },
    owner: 'Es leitet, wem der Kreis gehört.',
    nobody: 'Zurzeit leitet niemand. Alles andere geht weiter.',
    corporation: 'Es leiten der CEO und die Direktoren der Corp.',
    noExecutor: 'Diese Allianz hat in EVE keine führende Corp. Bis sie eine hat, kann niemand ernennen. Alles andere geht weiter.',
    executor: (name: string) => `Es leiten der CEO und die Direktoren ${name ? `von ${name}` : 'der führenden Corp'}. Diese Corp führt die Allianz in EVE.`,
  },
  en: {
    why: {
      joined: 'takes part', appointed: 'appointed by the lead',
      corporation: 'CEO or director according to EVE', alliance: 'CEO or director of the executor corp according to EVE', friends: 'the circle belongs to you',
    },
    owner: 'Whoever owns the circle leads it.',
    nobody: 'Nobody leads right now. Everything else goes on.',
    corporation: 'The CEO and the directors of the corp lead.',
    noExecutor: 'This alliance has no executor corp in EVE. Until it has one, nobody can appoint anyone. Everything else goes on.',
    executor: (name) => `The CEO and the directors of ${name || 'the executor corp'} lead. This corp leads the alliance in EVE.`,
  },
});

/** Where the right comes from. */
export function why(kind: RoomKind, right: Right): string {
  if (right === 'read') return LEADS.why.joined;
  return right === 'lead' ? LEADS.why[kind] : LEADS.why.appointed;
}

/**
 * `executor` is the corporation that leads an alliance: null when there is none, empty while its name is not known.
 * `led`: of a circle of friends, whether somebody leads it now.
 */
export function leaders(kind: RoomKind, executor: string | null, led = true): string {
  if (kind === 'friends') return led ? LEADS.owner : LEADS.nobody;
  if (kind === 'corporation') return LEADS.corporation;
  return executor === null ? LEADS.noExecutor : LEADS.executor(executor);
}

const LOG = texts({
  de: {
    opened: (who: string) => `${who} hat die Gruppe geöffnet.`,
    appointed: (who: string, whom: string, role: Role | null) => `${who} hat ${whom} zum ${RIGHTS[role ?? 'fc']} ernannt.`,
    dismissed: (who: string, whom: string, role: Role | null) => `${who} hat ${whom} als ${RIGHTS[role ?? 'fc']} abberufen.`,
    published: (who: string) => `${who} hat eine Doktrin veröffentlicht.`,
    visibility: (who: string) => `${who} hat geändert, wer eine Doktrin sieht.`,
    archived: (who: string) => `${who} hat eine Doktrin archiviert.`,
    deleted: (who: string) => `${who} hat eine Doktrin gelöscht.`,
    restored: (who: string) => `${who} hat eine Doktrin wiederhergestellt.`,
    handedOver: (who: string, whom: string) => `${who} hat die Leitung an ${whom} übergeben.`,
    leads: (whom: string) => `${whom} leitet jetzt.`,
    banned: (who: string, whom: string) => `${who} hat ${whom} gesperrt.`,
    unbanned: (who: string, whom: string) => `${who} hat die Sperre für ${whom} aufgehoben.`,
    invited: (who: string, whom: string) => `${who} hat ${whom} eingeladen.`,
    uninvited: (who: string, whom: string) => `${who} hat die Einladung für ${whom} beendet.`,
    joined: (who: string) => `${who} macht jetzt mit.`,
    left: (who: string) => `${who} hat die Gruppe verlassen.`,
    ended: (who: string) => `${who} ist nicht mehr dabei.`,
  },
  en: {
    opened: (who) => `${who} opened the group.`,
    appointed: (who, whom, role) => `${who} appointed ${whom} as ${{ fc: 'FC', manager: 'doctrine manager', moderator: 'moderator' }[role ?? 'fc']}.`,
    dismissed: (who, whom, role) => `${who} dismissed ${whom} as ${{ fc: 'FC', manager: 'doctrine manager', moderator: 'moderator' }[role ?? 'fc']}.`,
    published: (who) => `${who} published a doctrine.`,
    visibility: (who) => `${who} changed who can see a doctrine.`,
    archived: (who) => `${who} archived a doctrine.`,
    deleted: (who) => `${who} deleted a doctrine.`,
    restored: (who) => `${who} restored a doctrine.`,
    handedOver: (who, whom) => `${who} handed the lead over to ${whom}.`,
    leads: (whom) => `${whom} leads now.`,
    banned: (who, whom) => `${who} banned ${whom}.`,
    unbanned: (who, whom) => `${who} lifted the ban for ${whom}.`,
    invited: (who, whom) => `${who} invited ${whom}.`,
    uninvited: (who, whom) => `${who} ended the invitation for ${whom}.`,
    joined: (who) => `${who} takes part now.`,
    left: (who) => `${who} left the group.`,
    ended: (who) => `${who} is no longer in the group.`,
  },
});

type Act = { kind: string; actor: string | null; subject: string | null; hasSubject: boolean; role: Role | null };
/** One line of the log. Nobody can write anything into it but names. */
export function actText({ kind, actor, subject, role }: Act): string {
  const [who, whom] = [actor ?? ROOM_TEXTS.gone, subject ?? ROOM_TEXTS.gone];
  switch (kind) {
    case 'appointed':
    case 'dismissed': return LOG[kind](who, whom, role);
    case 'banned':
    case 'unbanned':
    case 'invited':
    case 'uninvited': return LOG[kind](who, whom);
    case 'opened':
    case 'published':
    case 'visibility':
    case 'archived':
    case 'deleted':
    case 'restored': return LOG[kind](who);
    case 'handed_over': return actor === null ? LOG.leads(whom) : LOG.handedOver(who, whom);
    default: return `${who}: ${kind}`;
  }
}

/** By day only, see readLog. */
export function moveText({ kind, name }: { kind: string; name: string | null }): string {
  return LOG[kind === 'joined' || kind === 'left' ? kind : 'ended'](name ?? ROOM_TEXTS.gone);
}

/** 2026-12-26 as 26.12.2026 or 26 Dec 2026. */
export const shownDay = (day: string) => (locale() === 'de' ? day.split('-').reverse().join('.') : new Date(day).toLocaleDateString(tag(), { dateStyle: 'medium', timeZone: 'UTC' }));

// What each of the cast gets from each route about a room. A new route or action about rooms needs an entry here, and
// isolation.test.ts fails without one.
import { FOREIGN, GUESTS, KEY, type Cast, type Kind, type Who } from './room-cast.ts';

type Entry = {
  route: string;
  path?(cast: Cast, who: Who): string;
  /** Who tries, and the notice that `former` has got. */
  fields?(cast: Cast, own: number, ended: string): Record<string, string>;
  /** Status by kind of room. */
  expected: Record<Kind, Record<Who, number>>;
};

type Rest = Partial<Record<Who, number>>;
const all = (status: number, rest: Rest = {}): Record<Who, number> => ({
  guest: 303, foreign: status, former: status, banned: status, reader: status, moderator: status, member: status, fc: status, manager: status, formerLead: status, lead: status, otherLead: status, friend: status, ...rest,
});
/** `inside` for all who are in the room, and 404 for the others: the same as for a room that does not exist. An old proof is good for nothing: `formerLead` gets what a plain member gets, and so do a moderator and who only reads. */
const inside = (status: number, rest: Rest = {}): Entry['expected'] => {
  const plain = rest.member ?? status;
  const joined = { reader: plain, member: status, moderator: plain, fc: status, manager: status, formerLead: plain, lead: status, ...rest };
  return { corporation: all(404, joined), alliance: all(404, { ...joined, otherLead: joined.member }), friends: all(404, { ...joined, friend: joined.member }) };
};
/** Only for who leads a circle. Somebody else in it may not, and in a corporation nobody can, not even who leads it. */
const circle = (status: number): Entry['expected'] => ({ ...inside(403, { lead: 404 }), friends: all(404, { reader: 403, member: 403, moderator: 403, fc: 403, manager: 403, formerLead: 403, friend: 403, lead: status }) });
const same = (each: Record<Who, number>): Entry['expected'] => ({ corporation: each, alliance: each, friends: each });
const inDoctrine = (which: keyof Cast['doctrines'], rest = '') => ({ doctrines }: Cast) => `/doktrin/${doctrines[which].id}${rest}`;
const FCS = { member: 404 };
/** What the form of the editor sends. Nobody has seen this revision, so nothing is saved, see doctrines.test.ts. */
const draft = () => ({ revision: '0', name: 'x', note: '', key: KEY, [`role.${KEY}`]: 'damage', [`count.${KEY}`]: '1', [`name.${KEY}`]: 'x' });
const inRoom = (action: string) => ({ roomId }: Cast) => `/gruppen/${roomId}?/${action}`;

export const ROOM_ROUTES: Entry[] = [
  { route: 'GET /gruppen', expected: same(all(200)) },
  // Opens with the character of the lead, whoever asks.
  {
    route: 'POST /gruppen?/open',
    fields: ({ ids }) => ({ kind: 'corporation', character: String(ids.lead) }),
    expected: same(all(404, { lead: 303 })),
  },
  {
    route: 'POST /gruppen?/join',
    fields: ({ roomId }, own) => ({ room: roomId, character: String(own) }),
    // Into a circle of friends only who is in an invited corporation. Who is banned in the own corporation is told so.
    expected: { corporation: { ...inside(200).corporation, banned: 403 }, alliance: { ...inside(200).alliance, banned: 403 }, friends: all(404, { reader: 200 }) },
  },
  { route: 'POST /gruppen?/leave', fields: ({ roomId }, own) => ({ room: roomId, character: String(own) }), expected: inside(200, { reader: 404 }) },
  { route: 'POST /gruppen?/hide', fields: ({ roomId }, own) => ({ room: roomId, character: String(own) }), expected: inside(200, { reader: 404 }) },
  // Only who reads a circle of friends by an invitation, and nobody else learns that there is one.
  ...(['hideCircle', 'showCircle'] as const).map((action) => ({ route: `POST /gruppen?/${action}`, fields: ({ roomId }: Cast) => ({ room: roomId }), expected: { ...same(all(404)), friends: all(404, { reader: 200 }) } })),
  { route: 'POST /gruppen?/dismissEnded', fields: (_, __, ended) => ({ ended }), expected: same(all(404, { former: 200 })) },
  { route: 'GET /gruppen/[id]', path: ({ roomId }) => `/gruppen/${roomId}`, expected: inside(200) },
  { route: 'GET /gruppen/[id]', path: ({ roomId }) => `/gruppen/${roomId}?freigaben`, expected: inside(200) },
  { route: 'POST /gruppen/[id]?/share', path: inRoom('share&freigaben'), fields: (_, own) => ({ character: String(own), what: 'fly', on: 'true' }), expected: inside(200, { reader: 404 }) },
  // For somebody else, whoever that is.
  { route: 'POST /gruppen/[id]?/share', path: inRoom('share'), fields: ({ ids }, own) => ({ character: String(own === ids.member ? ids.lead : ids.member), what: 'fly', on: 'true' }), expected: inside(404) },
  {
    route: 'POST /gruppen/[id]?/appoint',
    path: inRoom('appoint'),
    fields: ({ ids }) => ({ character: String(ids.member), role: 'fc' }),
    expected: inside(403, { lead: 200 }),
  },
  {
    route: 'POST /gruppen/[id]?/dismiss',
    path: inRoom('dismiss'),
    fields: ({ ids }) => ({ character: String(ids.manager), role: 'manager' }),
    expected: inside(403, { lead: 200 }),
  },
  { route: 'POST /gruppen/[id]?/dismissAllBy', path: inRoom('dismissAllBy'), fields: ({ ids }) => ({ by: String(ids.lead) }), expected: inside(403, { lead: 200 }) },
  { route: 'POST /gruppen/[id]?/join', path: inRoom('join'), fields: (_, own) => ({ character: String(own) }), expected: { ...inside(200), friends: all(404, { reader: 200 }) } },
  { route: 'POST /gruppen/[id]?/find', path: inRoom('find'), fields: () => ({ what: 'ban', name: 'Gero Testpilot' }), expected: inside(403, { moderator: 200, lead: 200 }) },
  { route: 'POST /gruppen/[id]?/find', path: inRoom('find'), fields: () => ({ what: 'guest', name: 'Gästeliste' }), expected: circle(200) },
  // Each somebody else, because nobody is on the list any more after the first.
  { route: 'POST /gruppen/[id]?/ban', path: inRoom('ban'), fields: ({ ids }, own) => ({ character: String(own === ids.lead ? ids.fc : ids.member) }), expected: inside(403, { moderator: 200, lead: 200 }) },
  // The lead has set it.
  { route: 'POST /gruppen/[id]?/lift', path: inRoom('lift'), fields: ({ ids }) => ({ target: `character ${ids.banned} x` }), expected: inside(403, { lead: 200 }) },
  { route: 'POST /gruppen/[id]?/guest', path: inRoom('guest'), fields: () => ({ target: `corporation ${FOREIGN} Attrappe Fremde` }), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/dropGuest', path: inRoom('dropGuest'), fields: () => ({ target: `corporation ${GUESTS} x` }), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/createDoctrine', path: inRoom('createDoctrine'), fields: () => ({ name: 'Neue Doktrin' }), expected: { ...inside(303, { member: 403, formerLead: 409 }), friends: inside(303, { member: 403 }).friends } },
  { route: 'POST /gruppen/[id]?/restoreDoctrine', path: inRoom('restoreDoctrine'), fields: ({ doctrines }) => ({ doctrine: doctrines.deleted.id }), expected: inside(404, { lead: 200 }) },
  { route: 'GET /doktrin/[id]', path: inDoctrine('open'), expected: inside(200) },
  { route: 'GET /doktrin/[id]', path: inDoctrine('open', '?fassung=1'), expected: inside(200) },
  { route: 'GET /doktrin/[id]', path: inDoctrine('hidden'), expected: inside(200, FCS) },
  { route: 'GET /doktrin/[id]', path: inDoctrine('hidden', '?fassung=1'), expected: inside(200, FCS) },
  { route: 'GET /doktrin/[id]', path: inDoctrine('deleted'), expected: inside(404) },
  // Who gets no answers is told the same as about one that does not exist.
  { route: 'GET /doktrin/[id]/stand', path: inDoctrine('open', '/stand'), expected: inside(200, FCS) },
  { route: 'GET /doktrin/[id]/stand', path: inDoctrine('hidden', '/stand'), expected: inside(404) },
  { route: 'GET /doktrin/[id]/stand', path: inDoctrine('deleted', '/stand'), expected: inside(404) },
  { route: 'GET /doktrin/[id]/text', path: inDoctrine('open', '/text'), expected: inside(200) },
  { route: 'GET /doktrin/[id]/text', path: inDoctrine('hidden', '/text?einkauf=1'), expected: inside(200, FCS) },
  { route: 'GET /werkbank', path: ({ doctrines }) => `/werkbank?doktrin=${doctrines.open.fit}`, expected: inside(200) },
  { route: 'GET /werkbank', path: ({ doctrines }) => `/werkbank?doktrin=${doctrines.hidden.fit}`, expected: inside(200, FCS) },
  { route: 'GET /flotte', path: ({ doctrines }) => `/flotte?doktrin=${doctrines.open.id}`, expected: inside(200) },
  { route: 'GET /flotte', path: ({ doctrines }) => `/flotte?doktrin=${doctrines.hidden.id}`, expected: inside(200, FCS) },
  { route: 'POST /doktrin/[id]?/visibility', path: inDoctrine('open', '?/visibility'), fields: () => ({ visibility: 'all' }), expected: inside(403, { manager: 200, lead: 200 }) },
  { route: 'POST /doktrin/[id]?/visibility', path: inDoctrine('hidden', '?/visibility'), fields: () => ({ visibility: 'fcs' }), expected: inside(200, { member: 404, fc: 403 }) },
  { route: 'POST /doktrin/[id]?/archive', path: inDoctrine('open', '?/archive'), fields: () => ({ archived: 'yes' }), expected: inside(403, { manager: 200, lead: 200 }) },
  // Each another one, because it is gone after the first.
  { route: 'POST /doktrin/[id]?/delete', path: (cast, who) => inDoctrine(who === 'lead' ? 'hidden' : 'open', '?/delete')(cast), expected: inside(403, { manager: 303, lead: 303 }) },
  { route: 'POST /doktrin/[id]?/copy', path: inDoctrine('open', '?/copy'), fields: ({ roomId }) => ({ room: roomId }), expected: inside(303, { member: 403 }) },
  { route: 'POST /doktrin/[id]?/list', path: inDoctrine('open', '?/list'), expected: inside(303) },
  { route: 'POST /doktrin/[id]?/list', path: inDoctrine('hidden', '?/list'), expected: inside(303, FCS) },
  { route: 'GET /doktrin/[id]/bearbeiten', path: inDoctrine('open', '/bearbeiten'), expected: inside(200, FCS) },
  ...(['save', 'add', 'renew'] as const).map((action) => ({ route: `POST /doktrin/[id]/bearbeiten?/${action}`, path: inDoctrine('open', `/bearbeiten?/${action}`), fields: draft, expected: inside(409, FCS) })),
  { route: 'POST /doktrin/[id]/bearbeiten?/save', path: inDoctrine('hidden', '/bearbeiten?/save'), fields: draft, expected: inside(409, FCS) },
  { route: 'POST /doktrin/[id]/bearbeiten?/publish', path: inDoctrine('open', '/bearbeiten?/publish'), fields: draft, expected: inside(409, { member: 404, fc: 403 }) },
  { route: 'POST /gruppen?/create', fields: (_, own) => ({ name: 'Neuer Kreis', character: String(own) }), expected: same(all(303)) },
  { route: 'POST /gruppen/[id]?/invite', path: inRoom('invite'), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/withdraw', path: inRoom('withdraw'), fields: ({ invitation }) => ({ invitation }), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/rename', path: inRoom('rename'), fields: () => ({ name: 'Neuer Name' }), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/offer', path: inRoom('offer'), fields: ({ ids }) => ({ character: String(ids.fc) }), expected: circle(200) },
  { route: 'POST /gruppen/[id]?/delete', path: inRoom('delete'), expected: circle(303) },
  // The owner, and the one who is asked to take it over. The others do not learn that there is anything to answer.
  {
    route: 'POST /gruppen/[id]?/lead',
    path: inRoom('lead'),
    fields: (_, own) => ({ character: String(own) }),
    expected: { ...same(all(404)), friends: all(404, { lead: 303 }) },
  },
  { route: 'POST /gruppen/[id]?/answer', path: inRoom('answer'), fields: () => ({ accept: 'no' }), expected: { ...same(all(404)), friends: all(404, { member: 200 }) } },
  // Good ones are in invitations.test.ts: whoever has the link may read it.
  { route: 'GET /einladung/[token]', path: () => `/einladung/${'A'.repeat(43)}`, expected: same(all(404, { guest: 200 })) },
  { route: 'POST /einladung/[token]?/accept', path: () => `/einladung/${'A'.repeat(43)}?/accept`, fields: (_, own) => ({ character: String(own) }), expected: same(all(404)) },
];

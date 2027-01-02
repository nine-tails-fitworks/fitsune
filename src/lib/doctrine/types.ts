import { ROLES as NAMES, type RoleName } from '../fleet/roles.ts';
import { texts } from '../i18n.ts';

export type Role = RoleName;
export const ROLES = Object.keys(NAMES) as Role[];
export const roleText = (role: Role) => NAMES[role];

/** Another way to fit the same ship, which its pilot can change to. It counts nowhere as a fit of its own. */
export type DoctrineRefit = { id: string; name: string; esf: string };
/** `key` stays the same from version to version, `id` is new in each. */
export type DoctrineFit = { id: string; key: string; name: string; shipTypeId: number; esf: string; note: string; refits: DoctrineRefit[] };
/** The first fit is the one that is counted, the others can be flown instead of it. */
export type Position = { role: Role; count: number; required: boolean; fits: DoctrineFit[] };
export type Doctrine = {
  id: string;
  roomId: string;
  name: string;
  note: string;
  visibility: 'all' | 'fcs';
  archived: boolean;
  /** Null: the draft. */
  version: number | null;
  publishedAt: Date | null;
  /** What the one who has published it says about the difference. */
  change: string;
  positions: Position[];
};

export const MAX_DOCTRINES = 100;
export const MAX_PUBLICATIONS = 20;
export const MAX_VERSIONS = 20;
export const MAX_POSITIONS = 20;
export const MAX_ALTERNATIVES = 5;
export const MAX_FITS = 40;
export const MAX_COUNT = 256;
export const RESTORE_DAYS = 30;
/** Of one room. */
export const MAX_DELETED = 100;

export const DOCTRINE_TEXTS = texts({
  de: {
    unknown: 'Diese Doktrin gibt es nicht.',
    /** Shown before anything is added. */
    belongs: 'Das gehört danach der Gruppe und bleibt, auch wenn du gehst.',
    noFit: 'In dieser Doktrin ist noch kein Fit.',
    /** Before the page knows which one. */
    title: 'Doktrin',
    draft: 'Entwurf, noch nicht veröffentlicht',
  },
  en: {
    unknown: 'This doctrine does not exist.',
    belongs: 'After that it belongs to the group and stays, even if you leave.',
    noFit: 'This doctrine has no fit yet.',
    title: 'Doctrine',
    draft: 'Draft, not published yet',
  },
});
export const VISIBLE: Record<Doctrine['visibility'], string> = texts({ de: { all: 'für alle', fcs: 'nur für FCs' }, en: { all: 'for everybody', fcs: 'for FCs only' } });

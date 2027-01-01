/** What a page depends on that shows skills, implants or what a character has granted. */
export const PILOTS = 'fitsune:pilots';
/** For the search of the library alone. */
export const SEARCH = 'fitsune:search';
/** The own fits, on their page. */
export const FITS = 'fitsune:fits';
/** What a page depends on that shows what the account owns. */
export const STOCK = 'fitsune:stock';

/** The answer of /sync. */
export type Synced = {
  /** Changes with everything a page with PILOTS shows, and says nothing about what that is. */
  stamp: string;
  /** When the oldest skills of the account came from EVE. */
  at: string | null;
  /** At least one character has no newer data although it is due, or gets none any more. */
  failed: boolean;
  /** There are characters that were never loaded and not tried. Only for them an open page asks again by itself. */
  more: boolean;
  /** There are characters that are due and have not had their turn. */
  behind: boolean;
};

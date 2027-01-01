// How long a fact from EVE counts, in ms. The views in migrations/021_rooms.sql have the same numbers, and a test compares them.
/** After this it is asked for again. ESI keeps its answers as long. */
export const CHECK_MS = 3_600_000;
/** A change needs a confirmation that is not older. */
export const CHANGE_MS = 10_800_000;
/** Reading ends this long after the last confirmation. */
export const READ_MS = 86_400_000;
/** The owner of a character has to be confirmed within this time, and after the last change of its corporation. */
export const OWNER_MS = 86_400_000;
/**
 * EVE does not say which corporation a role is about, and both answers can be CHECK_MS old. So a role counts only once
 * this long after it was first seen the same corporation is named and EVE says yes to the role again.
 */
export const PROOF_MS = CHECK_MS;
/** Whom EVE does not know is asked about again after this, in case that was wrong. */
export const UNKNOWN_MS = 21_600_000;

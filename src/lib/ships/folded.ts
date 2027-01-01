// Which groups of a list are folded away, kept in this browser. It names places somebody uses, so it belongs to a login like
// the drafts of the workbench, and claimDrafts takes it away with them.
import { dropDraft, mayKeep, nameOf, rawDraft } from '../bench/draft.ts';

const KEY = 'zugeklappt';

/** Each as the name of its list and its own key. What cannot be read counts as nothing. */
export function loadFolded(): string[] {
  try {
    const folded: unknown = JSON.parse(rawDraft(KEY) ?? '[]');
    return Array.isArray(folded) && folded.every((one) => typeof one === 'string') ? folded : [];
  } catch {
    return [];
  }
}

/** Without a storage, or when the login has ended, it is only not remembered. */
export function saveFolded(folded: string[], login: string | null): void {
  if (!mayKeep(login)) return;
  try {
    if (folded.length === 0) dropDraft(KEY);
    else localStorage.setItem(nameOf(KEY), JSON.stringify(folded));
  } catch {
    // Blocked or full.
  }
}

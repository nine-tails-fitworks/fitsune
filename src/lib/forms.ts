import { enhance as enhanced, type SubmitFunction } from '$app/forms';
import type { Attachment } from 'svelte/attachments';

/** What each button sent last, while there is no answer to it. Outlives an attachment: that one is made anew when its data changes. */
const waiting = new WeakMap<HTMLElement, { data: string }>();

/**
 * Sends a form without leaving the page. Until the answer is there the same button does not send the same again: a double click would do it
 * twice. Something else goes, because then an input has been corrected.
 */
export function enhance(submit?: SubmitFunction): Attachment<HTMLFormElement> {
  return enhanced(async (input) => {
    const pressed = input.submitter ?? input.formElement;
    const now = { data: JSON.stringify([...input.formData].map(([name, value]) => [name, typeof value === 'string' ? value : value.name])) };
    if (waiting.get(pressed)?.data === now.data) return input.cancel();
    waiting.set(pressed, now);
    const end = () => void (waiting.get(pressed) === now && waiting.delete(pressed));
    const done = await submit?.({ ...input, cancel: () => (end(), input.cancel()) });
    return async (answer) => {
      try {
        await (done ?? (() => answer.update()))(answer);
      } finally {
        end();
      }
    };
  });
}

/** So long a form that loads the next page is blocked, if that page never comes: it was stopped, or the answer was a file. */
const GIVE_UP_MS = 30_000;
let sent = new WeakSet<HTMLElement>();

/** The same for all forms that load the next page. Belongs to the window, after what the forms do themselves. */
export function sendOnce(event: SubmitEvent) {
  const form = event.target as HTMLFormElement;
  const { submitter } = event as { submitter: HTMLButtonElement | null };
  if (event.defaultPrevented || (submitter?.formMethod || form.method) !== 'post') return;
  const pressed = submitter ?? form;
  if (sent.has(pressed)) return event.preventDefault();
  const now = sent.add(pressed);
  setTimeout(() => now.delete(pressed), GIVE_UP_MS);
}

/** The browser brings a page back as it was left. */
export const sendAgain = () => void (sent = new WeakSet());

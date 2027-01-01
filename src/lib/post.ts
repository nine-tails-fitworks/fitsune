import { deserialize } from '$app/forms';
import { TEXTS } from './bench/texts.ts';

type Result = { data: Record<string, unknown> } | { location: string } | { problem: string };

/** Sends a form to an action without leaving the page. `unclear` is said when it may have worked. */
export async function post(action: string, fields: Record<string, string>, unclear: string): Promise<Result> {
  try {
    const response = await fetch(action, {
      method: 'POST',
      headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
      body: new URLSearchParams(fields),
      cache: 'no-store',
      redirect: 'manual',
    });
    if (response.type === 'opaqueredirect') return { problem: TEXTS.save.loggedOut };
    const result = deserialize(await response.text());
    if (result.type === 'success') return { data: result.data ?? {} };
    // Without a session every action leads to the start page.
    if (result.type === 'redirect') return result.location === '/' ? { problem: TEXTS.save.loggedOut } : { location: result.location };
    const message: unknown = result.type === 'failure' ? result.data?.['message'] : result.error?.message;
    return { problem: typeof message === 'string' ? message : unclear };
  } catch {
    return { problem: unclear };
  }
}

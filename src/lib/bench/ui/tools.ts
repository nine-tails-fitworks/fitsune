import type { IconName } from './Icon.svelte';

/** One entry of the menu "Werkzeuge". `danger` takes something away for good and stands apart. */
export type Tool = { label: string; icon: IconName; run: () => void; danger?: true };

/** What the page of a fit adds to the head. `compare` is an address. */
export type Extra = { tools: Tool[]; compare?: string; /** Only for somebody who is logged in. */ adviser?: { open: boolean; run: () => void } | undefined };

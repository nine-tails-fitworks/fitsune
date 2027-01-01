/** A draft that was thrown away when its workbench was closed. */
export type Thrown = { key: string; raw: string; name: string };
/** The page that comes next offers it once more. Only in the memory: the next login loads the page anew. */
export const thrown = $state<{ it: Thrown | null }>({ it: null });

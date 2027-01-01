/** The build of the game data the engine in this page has started with. Null on the server and until the engine is there. */
export const gameData = $state<{ build: number | null }>({ build: null });

/** A limit in ms as it holds here. The old processor of our own test machine needs longer; what gets slow with the length of a text takes minutes, and is still found. */
export const within = (ms: number) => (process.env.SLOW_COMPUTER ? ms * 3 : ms);

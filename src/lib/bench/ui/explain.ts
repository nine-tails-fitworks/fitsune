/** Asks for the sources of a value of the ship. `about` says what the value means. */
export type Explain = (value: { label: string; value: string; of: number[]; about?: string }) => void;

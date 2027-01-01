// The days the library is searched over, and how far the worker is with those that are missing.

/** zKillboard gives whole days only, so 1 is the last day that is over. */
export const PERIODS = [1, 7, 30] as const;
export type Period = (typeof PERIODS)[number];

/** Days are written like 2026-12-24. */
export type LibraryState = {
  contact: boolean;
  /** It shows finds from videos. */
  videos: boolean;
  /** The newest day that is there. */
  newest: string | null;
  /** The last day that is over. */
  last: string;
  /** What is shown begins here. When every day of the period is missing, it is the newest one that is there. */
  since: string;
  /** So many days of the period are not there and may be loaded. */
  missing: number;
  /** Those that zKillboard does not have, oldest first. */
  absent: string[];
};

export type Work = {
  /** New days come by themselves. */
  keeps: boolean;
  /** A worker is there. */
  alive: boolean;
  /** Null when no day is waited for. */
  loading: {
    /** Somebody has asked for these. Otherwise they are new ones. */
    asked: boolean;
    done: number;
    left: number;
    /** Null as long as none is being read. */
    reading: string | null;
    /** For all that are left. */
    minutes: number;
    /** Why none is being read: zKillboard wants a pause, it does not answer, what is left could not be read, or zKillboard does not have it yet. */
    waits: { why: 'paused' | 'unreachable' | 'failed' | 'later'; minutes: number } | null;
  } | null;
};

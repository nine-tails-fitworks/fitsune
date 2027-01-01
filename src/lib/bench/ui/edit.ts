import type { Fact } from '../facts.ts';
import type { Rack } from '../edit.ts';
import type { Implants } from '../pilot.ts';
import type { Hold, Part } from '../sheet.ts';

/** What the board can ask for while the engine runs. */
/** `loading` and `failed`: the part of the page that knows them. */
export type ShownFacts = Fact[] | 'loading' | 'failed';

/** `label` says what the next press does, `count` how many are chosen then. */
export type Share = { label: string; count: number; run: () => void };

export type Edit = {
  /** Which implants count. Those of the fit can only be changed when they do. */
  implants: Implants;
  /** What a click on a slot does, counted from 0. Without a part it is empty. `noPlace` as on the sheet. */
  open: (rack: Rack | 'fighter_tube', part: Part | null, slot: number, noPlace: boolean) => void;
  /** Everything that can be done with the module in this slot. */
  more: (rack: Rack, part: Part, slot: number, noPlace: boolean) => void;
  replace: (rack: Rack, part: Part, slot: number) => void;
  remove: (rack: Rack, part: Part, slot: number) => void;
  /** Null for a module that has only one state. The focus stays where it is. */
  turn: (part: Part) => ((back: boolean) => void) | null;
  ammo: (part: Part) => void;
  /** Switches between loading only this weapon and all of its kind. Null when it is the only one. */
  share: (part: Part) => Share | null;
  /** Switches a module on from somewhere else on the page. */
  setRunning: (index: number, on: boolean) => void;
  /** What the module does, from the engine. */
  facts: (part: Part) => ShownFacts;
  /** Works out what the facts say only later. Gives what stops it. */
  heat: (part: Part) => () => void;
  /** Without a part one is to be added. */
  openHold: (hold: Hold, part: Part | null) => void;
  setMode: (typeId: number) => void;
  useFitImplants: () => void;
};

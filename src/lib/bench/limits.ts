import { ATTR } from '../sim/attributes.ts';
import type { FitStats, Load } from '../sim/stats.ts';
import type { LimitKey } from './implants.ts';
import { TEXTS, UNITS } from './texts.ts';

/** `of`: the attributes of the ship that make up the value. */
export type Limit = { label: string; load: Load; unit: string; of: number[] };

/** What the ship has to offer. */
export const limitsOf = ({ resources }: Pick<FitStats, 'resources'>): Record<LimitKey, Limit> => ({
  cpu: { label: TEXTS.board.resources.cpu, load: resources.cpu, unit: UNITS.cpu, of: [ATTR.cpuOutput, ATTR.cpuLoad] },
  powergrid: { label: TEXTS.board.resources.powergrid, load: resources.powergrid, unit: UNITS.powergrid, of: [ATTR.powerOutput, ATTR.powerLoad] },
  calibration: { label: TEXTS.board.resources.calibration, load: resources.calibration, unit: UNITS.calibration, of: [ATTR.upgradeCapacity, ATTR.upgradeLoad] },
  droneBay: { label: TEXTS.board.bays.droneBay, load: resources.droneBay, unit: UNITS.droneBay, of: [ATTR.droneCapacity, ATTR.droneCapacityLoad] },
  droneBandwidth: { label: TEXTS.board.bays.droneBandwidth, load: resources.droneBandwidth, unit: UNITS.droneBandwidth, of: [ATTR.droneBandwidth, ATTR.droneBandwidthLoad] },
});

export const isOver = ({ used, total }: Load) => used > total + 1e-6;

// The fits of the measured fleet, for the tests of the fleet view.
const times = (count: number, line: string) => Array<string>(count).fill(line).join('\n');

export const CARACAL = `[Caracal, Caracal]
Damage Control II
Ballistic Control System II

Large Shield Extender II
Large Shield Extender II
50MN Microwarpdrive II
Multispectrum Shield Hardener II

${times(2, 'Rapid Light Missile Launcher II, Scourge Fury Light Missile')}`;

export const SCIMITAR = `[Scimitar, Scimitar]
Damage Control II

Large Shield Extender II

${times(4, 'Large Remote Shield Booster II')}`;

const claymore = (name: string, charges: string[]) => `[Claymore, ${name}]
Damage Control II

Large Shield Extender II

${charges.map((charge) => `Shield Command Burst II, ${charge}`).join('\n')}`;
/** For the EHP, and for the repair. */
export const CLAYMORE = claymore('Claymore', ['Shield Harmonizing Charge', 'Shield Extension Charge']);
export const CLAYMORE_ACTIVE = claymore('Claymore aktiv', ['Active Shielding Charge', 'Shield Extension Charge']);

export const GOLEM = `[Golem, Golem]

Large Shield Extender II

Bastion Module I`;

export const HUGINN = `[Huginn, Huginn]

Stasis Webifier II
Target Painter II`;

export const GUARDIAN = `[Guardian, Guardian]
Damage Control II
1600mm Steel Plates II

Large Shield Extender II

${times(2, 'Large Remote Armor Repairer II')}
Large Remote Capacitor Transmitter II`;

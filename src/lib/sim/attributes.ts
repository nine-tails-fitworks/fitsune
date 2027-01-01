/** Attribute IDs of the EVE SDE, by their EVE name. */
export const ATTR_BY_EVE_NAME = {
  hp: 9,
  powerOutput: 11,
  powerLoad: 15,
  maxVelocity: 37,
  cpuOutput: 48,
  cpuLoad: 49,
  maxRange: 54,
  rechargeRate: 55,
  maxTargetRange: 76,
  kineticDamageResonance: 109,
  thermalDamageResonance: 110,
  explosiveDamageResonance: 111,
  emDamageResonance: 113,
  emDamage: 114,
  explosiveDamage: 116,
  kineticDamage: 117,
  thermalDamage: 118,
  falloff: 158,
  trackingSpeed: 160,
  radius: 162,
  shieldCapacity: 263,
  armorHP: 265,
  armorEmDamageResonance: 267,
  armorExplosiveDamageResonance: 268,
  armorKineticDamageResonance: 269,
  armorThermalDamageResonance: 270,
  shieldEmDamageResonance: 271,
  shieldExplosiveDamageResonance: 272,
  shieldKineticDamageResonance: 273,
  shieldThermalDamageResonance: 274,
  explosionDelay: 281,
  droneCapacity: 283,
  droneControlDistance: 458,
  capacitorCapacity: 482,
  entityCruiseSpeed: 508,
  signatureRadius: 552,
  scanResolution: 564,
  optimalSigRadius: 620,
  aoeVelocity: 653,
  aoeCloudSize: 654,
  upgradeCapacity: 1132,
  upgradeLoad: 1152,
  droneBandwidth: 1271,
  droneBandwidthLoad: 1273,
  aoeDamageReductionFactor: 1353,
} as const;

/** Which part goes where. Not in ATTR, because sde-check.ts asks for a check fit that uses each one there. */
export const FITTING_ATTR = {
  lowSlots: 12,
  medSlots: 13,
  hiSlots: 14,
  launcherSlotsLeft: 101,
  turretSlotsLeft: 102,
  speedFactor: 20,
  /** In milliseconds between two shots. */
  speed: 51,
  /** In milliseconds, without the wait until it can be used again. */
  duration: 73,
  mass: 4,
  capacity: 38,
  agility: 70,
  miningAmount: 77,
  /** Together with the base below. */
  warpSpeedMultiplier: 600,
  baseWarpSpeed: 1281,
  chargeSize: 128,
  implantness: 331,
  maxActiveDrones: 352,
  chargeGroup1: 604,
  chargeGroup2: 605,
  chargeGroup3: 606,
  chargeGroup4: 609,
  chargeGroup5: 610,
  metaLevelOld: 633,
  /** What an armor plate gives. */
  armorHPBonusAdd: 1159,
  maxGroupActive: 763,
  maxGroupFitted: 1544,
  /** So many of the charge are used up by one cycle. */
  chargeRate: 56,
  /** Wait until the module can be started again. */
  moduleReactivationDelay: 669,
  /** What a charge of a capacitor booster gives. */
  capacitorBonus: 67,
  power: 30,
  cpu: 50,
  maxGroupOnline: 978,
  disallowRepeatingActivation: 1014,
  reloadTime: 1795,
  boosterness: 1087,
  rigSlots: 1137,
  upgradeCost: 1153,
  droneBandwidthUsed: 1272,
  subSystemSlot: 1366,
  maxSubSystems: 1367,
  fitsToShipType: 1380,
  rigSize: 1547,
  isCapitalSize: 1785,
  fighterCapacity: 2055,
  serviceSlots: 2056,
  fighterSquadronMaxSize: 2215,
  fighterTubes: 2216,
  /** From the end of the range to where half arrives, of what is aimed at a ship. */
  falloffEffectiveness: 2044,
  /** The skill a part needs first. */
  requiredSkill1: 182,
} as const;

/** What overheating does. Not in ATTR for the same reason. */
export const HEAT_ATTR = {
  /** Of a module: what heat takes away. */
  hp: 9,
  /** So much a rack gets hotter each second, for a hull with the multiplier 1. */
  heatAbsorbtionRateModifier: 1180,
  /** Of one hit, with the skills. */
  heatDamage: 1211,
  heatGenerationMultiplier: 1224,
  heatAttenuationHi: 1259,
  heatAttenuationMed: 1261,
  heatAttenuationLow: 1262,
} as const;

/** The dogma-engine adds its own attributes under negative IDs, see https://sde.eveship.fit/. */
export const ATTR = {
  ...ATTR_BY_EVE_NAME,
  alignTime: -1,
  capacitorPeakDelta: -5,
  capacitorDepletesIn: -7,
  /** How many charges a full magazine holds, with a fraction. */
  magazine: -8,
  /** In milliseconds, with that wait. */
  cycleTime: -3,
  /** Of a weapon that gets stronger with every shot, at its strongest. */
  spoolMultiplier: -63,
  dps: -12,
  dpsWithReload: -13,
  droneDps: -14,
  /** Per item and per drone. The value on the ship leaves drones out. */
  volley: -21,
  droneActive: -22,
  droneCapacityLoad: -24,
  armorEhp: -28,
  hullEhp: -29,
  shieldEhp: -30,
  ehp: -43,
  armorRepairRate: -45,
  hullRepairRate: -46,
  shieldBoostRate: -47,
  armorEffectiveRepairRate: -48,
  hullEffectiveRepairRate: -49,
  shieldEffectiveBoostRate: -50,
  passiveShieldRechargeRate: -51,
  passiveShieldEffectiveRechargeRate: -52,
  fighterCapacityLoad: -57,
  fighterDps: -58,
  maxTargets: -70,
  sensorStrength: -53,
  /** Of what the capacitor gives back at best. */
  capacitorPeakPercent: -6,
  /** What an active module takes. */
  capacitorUse: -4,
  capacitorStablePercentage: -72,
} as const;

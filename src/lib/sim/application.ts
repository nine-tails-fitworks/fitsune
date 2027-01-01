// How much of the paper damage reaches a target.
// Formulas: https://wiki.eveuniversity.org/Turret_mechanics and https://wiki.eveuniversity.org/Missile_mechanics

/** Chance that a turret shot hits, 0..1. Angular speed in rad/s, everything else in metres. */
export function turretHitChance(p: {
  angular: number;
  tracking: number;
  turretSignature: number;
  targetSignature: number;
  distance: number;
  optimal: number;
  falloff: number;
}): number {
  const tracking =
    p.angular === 0 ? 0 : (p.angular * p.turretSignature) / (p.tracking * p.targetSignature);
  const beyondOptimal = Math.max(0, p.distance - p.optimal);
  const range = beyondOptimal === 0 ? 0 : beyondOptimal / p.falloff;
  return 0.5 ** (tracking ** 2 + range ** 2);
}

/** Average damage per shot as a share of the paper damage, misses included. */
export function turretDamageFactor(hitChance: number): number {
  // The best 1 % of all rolls are wrecking hits for 300 %. A normal hit deals its roll + 49 %.
  const wrecking = Math.min(hitChance, 0.01);
  const averageNormalHit = 0.49 + (0.01 + hitChance) / 2;
  return 3 * wrecking + (hitChance - wrecking) * averageNormalHit;
}

export function missileDamageFactor(p: {
  targetSignature: number;
  targetSpeed: number;
  explosionRadius: number;
  explosionVelocity: number;
  reductionFactor: number;
}): number {
  if (p.explosionRadius === 0) return 1;
  const size = p.targetSignature / p.explosionRadius;
  if (p.targetSpeed === 0) return Math.min(1, size);
  return Math.min(1, size, ((size * p.explosionVelocity) / p.targetSpeed) ** p.reductionFactor);
}

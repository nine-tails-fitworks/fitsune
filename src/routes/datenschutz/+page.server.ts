import type { ServerLoad } from '@sveltejs/kit';
import { getConfig, isLocal } from '../../lib/server/config.ts';

/** Only what is switched on here is named as somebody who gets data. */
export const load = (() => {
  const { operator, origin, zkill, youtube } = getConfig();
  return { operator, local: isLocal(origin), zkill: zkill !== null, youtube: youtube !== null };
}) satisfies ServerLoad;

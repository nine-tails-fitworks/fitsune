import type { ServerLoad } from '@sveltejs/kit';
import { getConfig, isLocal } from '../../../lib/server/config.ts';
import { shipNames } from '../../../lib/server/fits/ships.ts';
import { sharedFit } from '../../../lib/server/fits/view.ts';

export const load = (async (event) => {
  const fit = await sharedFit(event, event.params.token);
  return { fit, ship: (await shipNames())(fit.shipTypeId), local: isLocal(getConfig().origin) };
}) satisfies ServerLoad;

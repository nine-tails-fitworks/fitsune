/** It has one market for all of EVE: in the orders of a region it would look like sold nowhere. */
export const PLEX = 44992;

/** What a page shows of a trade place an account has chosen. */
export type OwnPlace = {
  /** station:<id> or structure:<id>, as POST /preise takes it. */
  id: string;
  /** Text of strangers for a structure. */
  name: string;
  iskPerM3: number;
  /** EVE has refused the market, or no character may be asked any more: POST /preise answers with the reason `access` for this place. */
  refused: boolean;
};

/** The trade hubs, the first one is the default. Orders come from the region and count only at the station. */
export const HUBS: { id: number; region: number; system: string; name: string }[] = [
  { id: 60003760, region: 10000002, system: 'Jita', name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant' },
  { id: 60008494, region: 10000043, system: 'Amarr', name: 'Amarr VIII (Oris) - Emperor Family Academy' },
  { id: 60011866, region: 10000032, system: 'Dodixie', name: 'Dodixie IX - Moon 20 - Federation Navy Assembly Plant' },
  { id: 60004588, region: 10000030, system: 'Rens', name: 'Rens VI - Moon 8 - Brutor Tribe Treasury' },
  { id: 60005686, region: 10000042, system: 'Hek', name: 'Hek VIII - Moon 12 - Boundless Creation Factory' },
];

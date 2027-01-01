import { texts } from './i18n.ts';

const off = {
  de: (where: string) => `Einzelnes schaltest du danach ${where} ab. Abschalten gilt nur in Fitsune. Bei EVE endet die Freigabe erst mit „Alle Freigaben bei EVE beenden“.`,
  en: (where: string) => `Afterwards you can switch off single items ${where}. That applies only to Fitsune. At EVE the permission ends only with “End all permissions at EVE”.`,
};
/** What a login shares and how that ends. For every place where somebody decides about it. */
export const GRANT = texts({
  de: {
    login: `Beim Anmelden gibst du Fitsune alles auf einmal frei: Skills und Implantate, Fits lesen und ins Spiel schreiben, Besitz, Verträge, Märkte, Corporation, Kontakte, Flotte und Standort, Killmails, Fenster und Wegpunkte im Spiel. In der Gruppe deiner Corporation macht dein Charakter von selbst mit: Die Leitung sieht seinen Namen und FCs, welche Fits er fliegen kann. Das schaltest du auf der Seite „Gruppen“ ab. ${off.de('auf der Seite „Crew“')}`,
    link: `Beim Verknüpfen gibst du alles auf einmal frei, auch Fits schreiben, Verträge und Wegpunkte. ${off.de('hier')}`,
    again: 'Meldest du diesen Charakter wieder an, gibst du bei EVE wieder alles frei. Was hier aus ist, bleibt aus.',
  },
  en: {
    login: `Logging in gives Fitsune every permission at once: skills and implants, reading fits and writing them into the game, assets, contracts, markets, corporation, contacts, fleet and location, killmails, windows and waypoints in the game. In the group of your corporation your character takes part automatically: the lead sees its name, and FCs see which fits it can fly. You switch that off on the page “Groups”. ${off.en('on the page “Crew”')}`,
    link: `Linking gives every permission at once, including writing fits, contracts and waypoints. ${off.en('here')}`,
    again: 'If you log in with this character again, you give every permission at EVE again. What is off here stays off.',
  },
});

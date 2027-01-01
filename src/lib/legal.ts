import { texts } from './i18n.ts';

/** The notice at the lower edge of every page. The licence for developers wants the one with the old name, too. */
export const LEGAL = texts({
  de: {
    line: 'EVE Online, Namen, Daten und Bilder: Fenris Creations (früher CCP Games). Fitsune gehört nicht dazu.',
    /** Where the line has no room. */
    short: 'EVE Online: Fenris Creations',
    title: 'Rechtliches',
    full: 'EVE Online und Fenris Creations sowie alle zugehörigen Logos und Bilder sind Marken von Fenris Creations, Reykjavík, früher CCP Games. Hinweis nach der Entwicklerlizenz: © CCP hf. Alle Rechte vorbehalten. „EVE“, „EVE Online“, „CCP“ und alle zugehörigen Logos und Bilder sind Marken oder eingetragene Marken von CCP hf. Fitsune ist ein nicht kommerzielles Projekt von Spielern und steht in keiner Verbindung zu Fenris Creations.',
  },
  en: {
    line: 'EVE Online, names, data and pictures: Fenris Creations (formerly CCP Games). Fitsune is not part of it.',
    short: 'EVE Online: Fenris Creations',
    title: 'Legal',
    full: 'EVE Online, Fenris Creations and all related logos and images are trademarks of Fenris Creations, Reykjavík, formerly CCP Games. Notice required by the developer license: © CCP hf. All rights reserved. “EVE”, “EVE Online”, “CCP” and all related logos and images are trademarks or registered trademarks of CCP hf. Fitsune is a non-commercial project by players and is not affiliated with Fenris Creations.',
  },
});

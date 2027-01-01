import { texts } from './i18n.ts';

/** What visitors read about who may use this Fitsune. It names no list and no reason. */
export const ACCESS_TEXTS = texts({
  de: {
    notWelcome: 'Dieses Fitsune ist nur für ausgewählte Spieler. Frag den, der es betreibt.',
    ended: 'Hast du deine Freigabe beendet, wirst du nach spätestens 24 Stunden abgemeldet und meldest dich neu an.',
  },
  en: {
    notWelcome: 'This Fitsune is only for selected players. Ask whoever runs it.',
    ended: 'If you have ended your permission at EVE, you are logged out within 24 hours and log in again.',
  },
});

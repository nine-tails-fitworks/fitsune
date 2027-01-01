import { texts } from '../i18n.ts';

/** What the page with the own fits says about links to killmails and videos. */
export const LINK_TEXTS = texts({
  de: {
    label: ({ kills, videos }: { kills: boolean; videos: boolean }) =>
      `Fit als Text (EFT, DNA, esf/1 oder JSON aus ESI) oder ein Link zu ${[kills && 'einem Killmail bei zKillboard', videos && 'einem Video bei YouTube'].filter(Boolean).join(' oder ')}`,
    /** In the note of the fit. */
    note: (kill: number) => `Aus einem Killmail: https://zkillboard.com/kill/${kill}/`,
    notOneKill: 'Fitsune liest von zKillboard nur Links zu einem einzelnen Killmail, zum Beispiel https://zkillboard.com/kill/123456789/.',
    notOneVideo: 'Fitsune liest von YouTube nur Links zu einem einzelnen Video.',
    tooMany: 'Das waren viele Links auf einmal. Warte 10 Minuten und versuche es dann noch einmal.',
    oneAtATime: 'Es wird schon ein Link von dir gelesen. Versuche es gleich noch einmal.',
    problems: {
      zkill: {
        OFF: 'Links zu zKillboard gehen hier noch nicht: es fehlt ZKILL_CONTACT, das trägt der Betreiber ein. Füge den Fit als Text ein.',
        UNAVAILABLE: 'zKillboard antwortet gerade nicht. Versuche es später noch einmal oder füge den Fit als Text ein.',
        BUSY: 'Gerade werden viele Links gelesen. Versuche es gleich noch einmal.',
        NOT_FOUND: 'Diesen Killmail kennt zKillboard nicht. Einen ganz neuen zeigt es erst nach ein paar Minuten, und Fitsune fragt nach demselben höchstens einmal in der Stunde.',
        NO_FIT: 'An diesem Killmail hängt kein Fit: Es ist kein Schiff, oder es hatte keine Module.',
        UNREADABLE: 'Mit dem, was zu diesem Killmail zurückkam, kann Fitsune nichts anfangen. Füge den Fit als Text ein.',
      },
      youtube: {
        OFF: 'Fitsune öffnet keine Links zu anderen Seiten. Kopiere dort den Fit als Text und füge ihn hier ein.',
        UNAVAILABLE: 'YouTube antwortet gerade nicht. Versuche es später noch einmal oder füge den Fit als Text ein.',
        BUSY: 'Gerade werden viele Links gelesen. Versuche es gleich noch einmal.',
        NOT_FOUND: 'Dieses Video gibt es bei YouTube nicht.',
        NO_FIT: 'In der Beschreibung dieses Videos steht kein Fit.',
        UNREADABLE: 'Mit der Antwort von YouTube kann Fitsune nichts anfangen. Füge den Fit als Text ein.',
      },
    },
    noneInVideo: 'In der Beschreibung dieses Videos hat Fitsune keinen Fit gefunden, den es ganz lesen kann, oder es gibt das Video nicht. Nach demselben Video fragt es höchstens einmal in der Stunde.',
    inVideo: (count: number) => `${count === 1 ? 'Ein Fit' : `${count} Fits`} aus der Beschreibung des Videos. ${count === 1 ? 'Er steht' : 'Sie stehen'} jetzt in der Bibliothek, für deine Fittings öffne und speichere ${count === 1 ? 'ihn' : 'sie'}.`,
    openFit: (ship: string) => `${ship} öffnen`,
  },
  en: {
    label: ({ kills, videos }) =>
      `Fit as text (EFT, DNA, esf/1 or JSON from ESI) or a link to ${[kills && 'a killmail on zKillboard', videos && 'a video on YouTube'].filter(Boolean).join(' or ')}`,
    note: (kill) => `From a killmail: https://zkillboard.com/kill/${kill}/`,
    notOneKill: 'From zKillboard Fitsune only reads links to a single killmail, for example https://zkillboard.com/kill/123456789/.',
    notOneVideo: 'From YouTube Fitsune only reads links to a single video.',
    tooMany: 'Those were many links at once. Wait 10 minutes and then try again.',
    oneAtATime: 'One of your links is already being read. Try again in a moment.',
    problems: {
      zkill: {
        OFF: 'Links to zKillboard do not work here yet: ZKILL_CONTACT is missing, the operator has to enter it. Paste the fit as text.',
        UNAVAILABLE: 'zKillboard is not answering right now. Try again later or paste the fit as text.',
        BUSY: 'Many links are being read right now. Try again in a moment.',
        NOT_FOUND: 'zKillboard does not know this killmail. It shows a brand new one only after a few minutes, and Fitsune asks for the same one at most once an hour.',
        NO_FIT: 'This killmail has no fit: it is not a ship, or it had no modules.',
        UNREADABLE: 'Fitsune cannot read what came back for this killmail. Paste the fit as text.',
      },
      youtube: {
        OFF: 'Fitsune does not open links to other sites. Copy the fit as text there and paste it here.',
        UNAVAILABLE: 'YouTube is not answering right now. Try again later or paste the fit as text.',
        BUSY: 'Many links are being read right now. Try again in a moment.',
        NOT_FOUND: 'YouTube does not have this video.',
        NO_FIT: 'There is no fit in the description of this video.',
        UNREADABLE: 'Fitsune cannot read the answer of YouTube. Paste the fit as text.',
      },
    },
    noneInVideo: 'Fitsune found no fit in the description of this video that it can read completely, or the video does not exist. It asks for the same video at most once an hour.',
    inVideo: (count) => (count === 1
      ? 'One fit from the description of the video. It is in the library now. Open and save it to add it to your fittings.'
      : `${count} fits from the description of the video. They are in the library now. Open and save them to add them to your fittings.`),
    openFit: (ship) => `Open ${ship}`,
  },
});

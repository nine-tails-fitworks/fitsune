import { lowered, number, sumText } from '../bench/format.ts';
import { tag, texts } from '../i18n.ts';
import type { Activity } from '../library/activity.ts';
import type { Reason } from '../market/price.ts';
import type { Giving, Offer, Target } from '../server/advisor/giving.ts';
import type { Notice } from '../server/advisor/notices.ts';
import type { Result } from './answer.ts';
import type { Price } from './card.ts';
import { PROVIDERS, type ProviderId } from './explain.ts';
import { MOST_QUESTIONS, MOST_SHARED_NANO, QUESTION_NANO, usd } from './money.ts';
import type { Refusal, State } from '../server/advisor/budget.ts';
import type { Stage } from '../server/advisor/tools.ts';

const month = (until: Date) => new Date(until.getTime() - 1).toLocaleDateString(tag(), { month: 'long', timeZone: 'UTC' });
const day = (until: Date) => until.toLocaleDateString(tag(), { day: 'numeric', month: 'long', timeZone: 'UTC' });
const minutes = (until: Date) => Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));

const OFF = { de: 'Für deine Fragen zahlt gerade niemand.', en: 'Nobody pays for your questions right now.' };
const LONG = {
  de: `Dieses Gespräch hat ${MOST_QUESTIONS} Fragen, mehr gehen nicht. Beginne ein neues.`,
  en: `This conversation has ${MOST_QUESTIONS} questions, more are not possible. Start a new one.`,
};
const NONE = {
  de: (until: Date) => `In diesem Monat ist keine Frage mehr frei. Neue gibt es am ${day(until)}.`,
  en: (until: Date) => `There is no question left this month. You get new ones on ${day(until)}.`,
};
const TIGHT = {
  de: 'Gerade läuft noch eine andere Frage. Bis sie fertig ist, reicht der freigegebene Betrag für keine zweite. Versuche es in ein paar Minuten noch einmal.',
  en: 'Another question is still running. Until it is finished, the shared amount is not enough for a second one. Try again in a few minutes.',
};

export type ShareKind = 'character' | 'corporation' | 'alliance';
const KINDS: Record<'de' | 'en', Record<ShareKind, string>> = {
  de: { character: 'Charakter', corporation: 'Corporation', alliance: 'Allianz' },
  en: { character: 'Character', corporation: 'Corporation', alliance: 'Alliance' },
};

/** Parts of the sentences below. */
const PIECES = texts({
  de: {
    somebody: 'Jemand',
    operator: (giver: string) => `${giver} (Betreiber)`,
    target: (kind: ShareKind, name: string) => `${KINDS.de[kind]} ${name}`,
    questions: (count: number) => (count === 1 ? '1 Frage' : `${number(count)} Fragen`),
    noneLeft: (day: string) => `keine Frage mehr frei bis zum ${day}`,
    broke: (day: string) => `der freigegebene Betrag ist aufgebraucht bis zum ${day}`,
    tight: TIGHT.de,
    left: (left: number | null, perMonth: number | null, month: string, confirmed: boolean) => `noch ${left} von ${perMonth} Fragen im ${month}${confirmed ? '' : '. EVE hat gerade nicht bestätigt, dass du noch dazugehörst'}`,
    others: (count: number) => `${count} weitere`,
    minutes: (count: number) => (count === 1 ? '1 Minute' : `${count} Minuten`),
    seconds: (count: number) => (count === 1 ? '1 Sekunde' : `${count} Sekunden`),
    checked: 'Diese Fits hat Fitsune bis dahin geprüft.',
    askAgain: 'Frag noch einmal, am besten genauer.',
  },
  en: {
    somebody: 'Somebody',
    operator: (giver) => `${giver} (operator)`,
    target: (kind, name) => `the ${lowered(KINDS.en[kind])} ${name}`,
    questions: (count) => (count === 1 ? '1 question' : `${number(count)} questions`),
    noneLeft: (day) => `no question left until ${day}`,
    broke: (day) => `the shared amount is used up until ${day}`,
    tight: TIGHT.en,
    left: (left, perMonth, month, confirmed) => `${left} of ${perMonth} questions left in ${month}${confirmed ? '' : '. EVE has not confirmed just now that you still belong to it'}`,
    others: (count) => `${count} more`,
    minutes: (count) => (count === 1 ? '1 minute' : `${count} minutes`),
    seconds: (count) => (count === 1 ? '1 second' : `${count} seconds`),
    checked: 'Fitsune had checked these fits by then.',
    askAgain: 'Ask again, preferably in more detail.',
  },
});
const giverOf = ({ giver, operator }: Pick<NonNullable<Offer['share']>, 'giver' | 'operator'>) => (operator ? PIECES.operator(giver || PIECES.somebody) : giver || PIECES.somebody);
const targetOf = ({ kind, name }: { kind: ShareKind; name: string }) => PIECES.target(kind, name);
const questions = (count: number) => PIECES.questions(count);
const leftOf = ({ left, broke, tight, confirmed, perMonth, until }: Offer) => {
  if (left === 0) return PIECES.noneLeft(day(until));
  if (broke) return PIECES.broke(day(until));
  if (tight) return PIECES.tight;
  return PIECES.left(left, perMonth, month(until), confirmed);
};
/** Whether it can pay for a question now. What EVE has not confirmed may be right when somebody asks. */
const pays = ({ left, broke }: Offer) => left !== 0 && !broke;
/** The first giver, whether there is another one, and where their keys are from. */
function whoPays(offers: Offer[]) {
  const [name, more] = new Set(offers.flatMap(({ share }) => (share ? giverOf(share) : [])));
  const providers = new Intl.ListFormat(tag(), { type: 'disjunction' }).format(new Set(offers.flatMap(({ share, provider }) => (share ? PROVIDERS[provider].name : []))));
  return { name, more, providers };
}

/** Everything the pages of the adviser say. */
export const ADVISOR_TEXTS = texts({
  de: {
    agreed: 'Du hast dem KI-Berater zugestimmt.',
    notAgreed: 'Lies die Liste und bestätige, dass du mindestens 18 bist. Der Berater bleibt aus.',
    get lowLimit() {
      return `Gib mindestens ${usd(QUESTION_NANO)} und höchstens ${usd(MOST_SHARED_NANO)} ein. So viel kann eine einzige Frage kosten: ${usd(QUESTION_NANO)}.`;
    },
    badQuestion: 'Schreib eine Frage mit höchstens 1.000 Zeichen.',
    /** What there were too many of, for the limits. */
    calls: { questions: 'Fragen', keys: 'Schlüssel', changes: 'Änderungen', searches: 'Suchen', lookups: 'Abfragen' },
    noQuestion: 'Diese Frage gibt es nicht.',
    noProposal: 'Diesen Vorschlag gibt es nicht.',
    fake: { name: 'KI-Attrappe:', says: 'Hier antwortet keine echte KI, und nichts kostet Geld.' },
    off: OFF.de,
    doctrine: 'Dieser Fit stammt aus einer Doktrin.',
    none: NONE.de,
    pays,
    /** `payer`: who pays when the player chooses nobody. */
    payer: (payer: Offer | null, paid: boolean) => {
      if (!payer) return paid ? 'Für dich gelten mehrere Freigaben.' : OFF.de;
      if (payer.id === 'own') return 'Deine Fragen bezahlt dein eigener Schlüssel.';
      if (!payer.share) return `Deine Fragen bezahlt der Schlüssel des Betreibers${payer.broke ? `: ${leftOf(payer)}.` : payer.tight ? `. ${TIGHT.de}` : '.'}`;
      return `${giverOf(payer.share)} bezahlt deine Fragen: ${leftOf(payer)}`;
    },
    /** Behind an offer whose provider the player has not agreed to. */
    agreeFirst: (provider: ProviderId) => `Stimme dafür zuerst unten den Fragen an ${PROVIDERS[provider].name} zu.`,
    /** One of several to choose from. */
    offer: (offer: Offer) => {
      if (offer.id === 'own') return { who: 'Dein eigener Schlüssel', what: `von ${PROVIDERS[offer.provider].name}, je Frage höchstens ${usd(QUESTION_NANO)}` };
      if (!offer.share) return { who: 'Der Schlüssel des Betreibers', what: offer.broke || offer.tight ? leftOf(offer) : 'du bist der Besitzer' };
      return { who: giverOf(offer.share), what: `freigegeben für ${targetOf(offer.share)}, ${leftOf(offer)}` };
    },
    /** What whoever asks at the cost of these has to know. */
    through: (offers: Offer[]) => {
      const { name, more, providers } = whoPays(offers);
      const whose = more ? 'Bezahlt jemand anders, läuft deine Frage über sein Konto' : `Bezahlt ${name}, läuft deine Frage über das Konto von ${name}`;
      return `${whose} bei ${providers}. Je nach Einstellungen kann man sie dort womöglich sehen. In Fitsune sieht der Geber nur den Charakter, für den die Freigabe gilt, die Zahl der Fragen und ihre Kosten. Deine anderen Charaktere und den Text sieht er nie.`;
    },
    notices: {
      done: 'Die Hinweise sind gelesen.',
      unknown: 'Diesen Hinweis gibt es nicht oder nicht mehr.',
      text: ({ kind, why, share, operator, perMonth, month }: Notice): string => {
        if (share) {
          const [giver, target] = [giverOf(share), targetOf(share)];
          if (kind === 'granted') return `${giver} hat dir Fragen an den Berater freigegeben: bis zu ${questions(perMonth!)} im Monat, für ${target}.`;
          // Of another character of the same giver, which is not named.
          if (kind === 'changed' && !share.giver) return `Für dich gilt jetzt eine andere Freigabe: ${questions(perMonth!)} im Monat, für ${target}.`;
          if (kind === 'changed') return `Die Freigabe von ${giver} hat sich geändert: jetzt ${questions(perMonth!)} im Monat, freigegeben für ${target}.`;
          const reasons = {
            revoked: 'Sie wurde entzogen.',
            gone: 'Den Schlüssel dafür gibt es nicht mehr.',
            sold: 'Ein Charakter hat einen neuen Besitzer.',
            left: share.kind === 'character' ? 'Der Charakter ist nicht mehr in deinem Konto.' : 'Keiner deiner Charaktere gehört noch dazu.',
          };
          return `Die Freigabe von ${giver} für ${target} ist beendet. ${reasons[why!]}`;
        }
        const key = operator ? 'Schlüssel des Betreibers' : 'Schlüssel';
        if (kind === 'refused') return `Der Anbieter der KI lehnt ${operator ? 'den' : 'deinen'} ${key} ab. Bis du ihn ersetzt, bekommt niemand eine Antwort, der damit fragt.`;
        if (kind === 'empty') return `Beim Anbieter der KI ist für ${operator ? 'den' : 'deinen'} ${key} kein Guthaben mehr da, oder eine Grenze dort ist erreicht. Bis du das dort änderst, bekommt niemand eine Antwort, der damit fragt.`;
        const whose = `${month!.toLocaleDateString(tag(), { month: 'long', timeZone: 'UTC' })}, den ${operator ? 'der' : 'dein'} ${key} ${operator ? 'bezahlt' : 'für andere bezahlt'},`;
        if (kind === 'used80') return `Mindestens 80 % des Betrags für ${whose} sind verbraucht.`;
        return `Der Betrag für ${whose} reicht für keine Frage mehr. Dafür müssen noch ${usd(QUESTION_NANO)} übrig sein.`;
      },
    },
    /** For what lets others spend money, see isFresh. */
    stale: 'Dafür muss deine Anmeldung bei EVE frisch sein. Melde dich oben auf dieser Seite noch einmal an und mach es dann noch einmal.',
    /** What a player does not want to have from others. */
    taking: {
      giver: giverOf,
      refused: (giver: string) => `${giver} ist abgelehnt. Von dort bezahlt niemand mehr deine Fragen, auch nicht über spätere Freigaben.`,
      allowed: 'Die Ablehnung ist zurückgenommen.',
      unknown: 'Diese Ablehnung gibt es nicht oder nicht mehr.',
    },
    /** With an own key, who shares it, and what is said about that. */
    sharing: {
      kinds: KINDS.de,
      /** For whom a share is, said before it is given. */
      meant: {
        character: 'Die Freigabe gilt für den Spieler, dem der Charakter jetzt gehört. Ist er gerade in keinem Konto bei Fitsune, gilt sie für den, der sich als Erster mit ihm anmeldet. Wird er vorher verkauft, ist das der Käufer.',
        corporation: 'Jedes Mitglied dieser Corporation darf dann so viele Fragen im Monat stellen, auch wer später eintritt.',
        alliance: 'Jedes Mitglied jeder Corporation in dieser Allianz darf dann so viele Fragen im Monat stellen, auch wer später eintritt.',
      } satisfies Record<ShareKind, string>,
      problems: { npc: 'gehört zum Spiel und nicht zu Spielern. Eine Freigabe hätte keine Wirkung.', own: 'ist dein eigener Charakter. Du brauchst dafür keine Freigabe.' } satisfies Record<NonNullable<Target['problem']>, string>,
      badName: 'Gib einen Namen mit höchstens 100 Zeichen ein.',
      badNumber: 'Gib 1 bis 1.000 Fragen im Monat ein, ohne Komma.',
      nothing: (name: string) => `EVE kennt nichts, das genau „${name}“ heißt. Prüfe die Schreibweise.`,
      found: (found: Target[]) => `Gefunden: ${found.map(targetOf).join(', ')}.`,
      granted: (name: string, count: number) => `${name} darf jetzt auf deine Kosten fragen, ${questions(count)} je Person im Monat.`,
      changed: (name: string, count: number) => `Für ${name} gilt ab der nächsten Frage: ${questions(count)} je Person im Monat.`,
      sure: (name: string) => `Soll die Freigabe für ${name} enden? Drücke „Ja, entziehen“.`,
      /** `others`: the shares that go on for this character. Null: not known for whom they are. */
      revoked: (name: string, others: string[] | null) => {
        const go = others === null ? ' Wer auch zu einer anderen deiner Freigaben gehört, darf darüber weiter fragen.' : others.length > 0 ? ` Weiter fragen darf er über deine Freigabe für ${new Intl.ListFormat(tag()).format(others)}.` : '';
        return `Die Freigabe für ${name} ist entzogen. Eine laufende Frage wird noch fertig.${go}`;
      },
      kept: (name: string) => `Die Freigabe für ${name} bleibt.`,
      refused: {
        NO_LIMIT: 'Lege zuerst fest, wie viel alle Freigaben zusammen im Monat kosten dürfen.',
        EXISTS: 'Dafür gibt es schon eine Freigabe. Ändere sie in der Liste.',
        PROVIDER: 'Ein Schlüssel von diesem Anbieter bezahlt nur für seinen Besitzer. Du kannst ihn nicht freigeben.',
        FULL: 'Mehr als 100 Freigaben gehen nicht. Entziehe zuerst eine.',
      },
      unknown: 'Diese Freigabe gibt es nicht oder nicht mehr.',
      gone: 'ein Charakter, der nicht mehr in Fitsune ist',
      /** Who has done it. What ends by itself has nobody. */
      actor: ({ actor, what, why }: Giving['log'][number]) => actor ?? (what === 'ended' && why !== 'revoked' ? 'niemand' : 'ein Charakter, der nicht mehr in deinem Konto ist'),
      happened: ({ what, why, perMonth }: Giving['log'][number]) => {
        if (what === 'granted') return `freigegeben, ${questions(perMonth!)}`;
        if (what === 'changed') return `geändert auf ${questions(perMonth!)}`;
        return { revoked: 'entzogen', key: 'beendet, den Schlüssel gibt es nicht mehr', account: 'beendet, das Konto des Besitzers wurde gelöscht', sold: 'beendet, der Charakter hat einen neuen Besitzer' }[why!];
      },
    },
    refused: {
      NONE: () => `${OFF.de} Mit einem eigenen Schlüssel kannst du trotzdem fragen.`,
      GONE: () => 'Darüber kannst du nicht oder nicht mehr fragen. Deine Frage ist nicht gestellt. Sieh oben nach, wer jetzt bezahlt.',
      CHOOSE: () => 'Für dich gelten mehrere Freigaben. Wähle zuerst, welche deine Frage bezahlt.',
      UNCONFIRMED: () => 'EVE hat gerade nicht bestätigt, dass du noch zu der Corporation oder Allianz dieser Freigabe gehörst. Versuche es in ein paar Minuten noch einmal.',
      CONSENT: () => 'Stimme zuerst zu, dass deine Frage an den Anbieter geht, bei dem sie bezahlt wird.',
      TALK: () => 'Dieses Gespräch gibt es nicht mehr.',
      LONG: () => LONG.de,
      QUOTA: NONE.de,
      MONTH: (until) => `Der Betrag, der für diesen Monat freigegeben ist, ist aufgebraucht. Weiter geht es am ${day(until)}. Mit einem eigenen Schlüssel kannst du trotzdem fragen.`,
      TIGHT: () => TIGHT.de,
      RUNNING: () => 'Deine letzte Frage läuft noch. Warte, bis sie fertig ist.',
      BUSY: () => 'Gerade fragen zu viele auf einmal. Versuche es in 1 Minute noch einmal.',
      HOURLY: (until) => `Das waren viele Fragen in einer Stunde. Weiter geht es in ${minutes(until) === 1 ? '1 Minute' : `${minutes(until)} Minuten`}.`,
      PAUSED: () => 'Heute hat die KI schon mehrere deiner Fragen abgelehnt. Weiter geht es morgen ab 0 Uhr UTC.',
    } satisfies Record<Refusal, (until: Date) => string>,
    examples: [
      { text: 'Kann ich mit dem Schiff eine normale T5 fliegen?', gets: 'Was dafür und dagegen spricht, was niemand belegen kann, und Fits, die im Abyss geflogen werden. Wähl dazu oben dein Fit.' },
      { text: 'Zeig mir ein gutes Fit für das Ratting in E-FIC0.', gets: 'Fits gegen die Ratten dieser Region, gerechnet mit deinen Skills, mit Preis und dem, was dir noch fehlt.' },
      { text: 'Ich bin FC und möchte eine Flotte von Cruisern.', gets: 'Schiffe mit ihren Rollen nebeneinander und den Preis für so viele, wie du willst.' },
    ],
    /** To go on with an answer that has proposals: what is on the button, and what it writes. */
    more: [
      { chip: 'günstiger', text: 'Geht das auch günstiger?' },
      { chip: 'mehr Tank', text: 'Ich möchte mehr Tank.' },
      { chip: 'mehr Schaden', text: 'Ich möchte mehr Schaden.' },
      { chip: 'nur, was ich fliegen kann', text: 'Zeig mir nur, was ich mit meinen Skills fliegen kann.' },
    ],
    /** Always in sight where somebody asks. The rest is behind a click. */
    get ai() {
      return `Eine KI antwortet, kein Mensch. Sie erfährt auch, mit welchen Implantaten gerechnet wird. Eine Frage kostet höchstens ${usd(QUESTION_NANO)}.`;
    },
    goes: 'Deine Frage geht so an sie, wie du sie schreibst: Lass Namen und Geheimnisse weg. Fitsune rechnet jeden Vorschlag nach und löscht Frage und Antwort nach 90 Tagen, dazu den Fit von der Werkbank und die Wahl der Implantate. An die KI gehen auch die Implantate, mit denen gerechnet wird, also die deines Charakters oder des gewählten Jump Clones, ohne seinen Namen.',
    long: LONG.de,
    fresh: 'Neues Gespräch',
    followUp: 'Auch die letzten Fragen und Antworten dieses Gesprächs gehen an die KI. Eine Nachfrage zählt wie jede Frage.',
    /** What the values are calculated with. */
    skills: { of: (pilot: string) => `mit den Skills von ${pilot}`, none: 'ohne Skills', all5: 'mit Alles V' },
    /** What it is about without being chosen again. `skills` is one of those above. */
    stays: ({ skills, place, fit, isDraft }: { skills: string; place: string; fit: string | null; isDraft: boolean }) =>
      `Gerechnet wird ${skills} und Preisen in ${place}.${isDraft ? ' Es geht um den Fit, wie er bei der letzten Frage auf der Werkbank lag.' : fit ? ` Es geht um den Fit „${fit}“.` : ''} Einen anderen Piloten wählst du in einer neuen Frage.`,
    /** Beside the fit on the workbench. */
    work: {
      title: 'Mit dem Berater umbauen',
      question: 'Was soll anders werden?',
      ask: 'Fragen',
      chips: [
        { chip: 'mehr EM-Resistenz', text: 'Ich möchte mehr EM-Resistenz.' },
        { chip: 'mehr Tank', text: 'Ich möchte mehr Tank.' },
        { chip: 'mehr Schaden', text: 'Ich möchte mehr Schaden.' },
        { chip: 'Capacitor stabil', text: 'Der Capacitor soll stabil bleiben.' },
        { chip: 'schneller', text: 'Das Schiff soll schneller sein.' },
        { chip: 'günstiger', text: 'Der Fit soll günstiger werden.' },
        { chip: 'nur, was ich fliegen kann', text: 'Nimm nur Teile, die ich mit meinen Skills fliegen kann.' },
      ],
      goes: 'Dazu gehen die Teile und Werte des Fits an die KI, wie er gerade auf der Werkbank liegt, auch ungespeichert, und die Implantate, die du dort gewählt hast. Fitsune hebt beides mit der Frage 90 Tage auf. Der Name des Fits geht nicht mit.',
      loading: 'Einen Moment …',
      noState: 'Der Berater lässt sich gerade nicht laden.',
      unclear: 'Fitsune hat nicht geantwortet. Vielleicht läuft deine Frage trotzdem. Sieh auf der Seite „Berater“ unter „Meine Fragen“ nach.',
      again: 'Noch einmal versuchen',
      unreadable: 'Dieser Fit lässt sich nicht als Text schreiben. Darum kann der Berater nicht damit arbeiten.',
      consent: 'Bevor der Berater dir helfen kann, musst du lesen und bestätigen, was an die KI geht.',
      agree: 'Berater einschalten',
      key: 'Eigenen Schlüssel eintragen',
      all: (count: number) => (count > 1 ? `Ganzes Gespräch mit ${count} Fragen` : 'Ganze Antwort'),
      close: 'Berater schließen',
      proposal: (number: number, name: string) => `Vorschlag ${number}: ${name}`,
      out: 'Raus',
      in: 'Rein',
      otherShip: (ship: string) => `${ship}, anderes Schiff`,
      price: (isk: string, isMore: boolean, place: string) => `Preis: ${isk} ISK ${isMore ? 'mehr' : 'weniger'} in ${place}.`,
      priceLater: 'Den neuen Preis siehst du nach dem Übernehmen.',
      nothing: 'Die Teile bleiben gleich.',
      sameValues: 'Die Werte bleiben gleich.',
      take: 'Übernehmen',
      there: 'Liegt auf der Werkbank',
      taken: (number: number, ship: string | null) => `Vorschlag ${number} des Beraters übernommen${ship ? `, das Schiff ist jetzt: ${ship}` : ''}.`,
      keepsName: (name: string) => `Der Fit heißt weiter „${name}“.`,
      unsaved: 'Gespeichert ist er erst, wenn du speicherst.',
      changed: 'Auf der Werkbank liegt nicht mehr der Fit von deiner Frage. Verglichen wird mit dem, der jetzt dort liegt. Übernehmen ersetzt ihn ganz, Rückgängig holt ihn zurück.',
      changedSince: 'Du hast den Fit auf der Werkbank geändert, seit du mit dem Vorschlag hergekommen bist. Übernehmen ersetzt ihn ganz, auch deine Änderungen. Rückgängig holt ihn zurück.',
      otherPilot: 'Du hast inzwischen einen anderen Piloten oder andere Implantate gewählt. Die Werte sind mit der Wahl von jetzt gerechnet. Was die KI schreibt, meint noch die von deiner Frage.',
      lacks: (skills: string[]) => `Dafür fehlen Skills: ${skills.join(', ')}.`,
      breaks: 'Passt noch nicht',
    },
    asked: questions,
    proposals: (count: number) => (count === 0 ? 'ohne Vorschlag' : count === 1 ? '1 Vorschlag' : `${count} Vorschläge`),
    /** Beside the button that deletes a talk of so many questions. */
    forget: (count: number) => (count === 1 ? 'Frage und Antwort sind dann sofort weg. Als Frage dieses Monats zählt sie weiter.' : `Alle ${count} Fragen und Antworten dieses Gesprächs sind dann sofort weg. Als Fragen dieses Monats zählen sie weiter.`),
    states: { running: 'läuft', done: 'fertig', refused: 'abgelehnt', unreachable: 'nicht erreicht', aborted: 'abgebrochen' } satisfies Record<State, string>,
    sent: 'Deine Frage ist unterwegs. Gleich siehst du hier, was der Berater tut.',
    /** Who works while it runs. */
    stages: {
      start: 'Fitsune holt zusammen, was die KI für die Antwort braucht.',
      search: 'Fitsune sucht für die KI.',
      calculate: 'Fitsune rechnet für die KI.',
      prices: 'Fitsune holt für die KI Preise.',
      write: 'Gerade arbeitet die KI. Das dauert am längsten, und so lange kommt kein neuer Schritt.',
      wait: 'Die KI antwortet gerade nicht. Fitsune wartet und fragt dann noch einmal.',
    } satisfies Record<Stage, string>,
    /** What it does, one after the other. Names only from the game data. */
    steps: {
      start: 'Bereitet deine Frage vor',
      earlier: 'Rechnet die Fits aus eurem Gespräch noch einmal nach',
      think: 'Denkt über deine Frage nach',
      results: 'Denkt über das Ergebnis nach',
      better: 'Bessert die Antwort nach, weil sie die Prüfung nicht bestanden hat',
      wait: 'Wartet, weil die KI gerade nicht antwortet',
      repeat: 'Fragt die KI noch einmal',
      activities: { abyss: 'Abyss', npc: 'Ratting', pvp: 'PvP', other: '' } satisfies Record<Activity, string>,
      tier: (tier: number) => `Abyss T${tier}`,
      fits: (names: (string | null | undefined)[]) => about('Sucht geflogene Fits', names.filter(Boolean).join(', ')),
      look: (ship?: string) => about('Sieht sich einen Fit genau an', ship),
      ships: (ship?: string) => about('Sucht Schiffe', ship),
      parts: (part?: string) => about('Sucht Teile', part),
      change: (added: string[], removed: string[]) => {
        const what = [added.length > 0 && `${some(added)} rein`, removed.length > 0 && `${some(removed)} raus`].filter(Boolean).join(', ');
        return what ? `Baut um: ${what}` : 'Baut einen Fit um';
      },
      build: (ship: string | undefined, parts: string[]) => (ship ? `Baut neu: ${ship}${parts.length > 0 ? `, dazu ${some(parts)}` : ''}` : 'Baut einen neuen Fit'),
      prices: (ship?: string) => about('Fragt Preise ab', ship),
      pirates: (place: string | null | undefined) => `Liest nach, welche Piraten ${place ? `in ${place}` : 'dort'} sind`,
      abyss: (tier: number) => `Liest nach, welche Gegner im Abyss T${tier} sind`,
    },
    done: ({ step, fits }: { step: number; fits: number }) => `Schritt ${step}${fits > 0 ? `, ${fits === 1 ? '1 Fit' : `${fits} Fits`} gerechnet` : ''}`,
    /** What a screen reader calls the list of steps. */
    doing: 'Was der Berater tut',
    /** Since it was asked, in seconds. */
    clock: (seconds: number) =>
      `Der Berater arbeitet seit ${duration(seconds)}${seconds < 60 ? ', meist dauert es etwa eine halbe Minute, höchstens 3 Minuten.' : seconds < 180 ? '. Das ist länger als meist, höchstens dauert es 3 Minuten.' : '. Die Zeit ist um, Fitsune schließt die Frage gleich ab.'}`,
    /** While Fitsune does not answer. */
    heard: (seconds: number) => `Zuletzt gemeldet hat er sich ${duration(seconds)} nach deiner Frage.`,
    failed: 'hat nicht geklappt',
    noAnswer: 'Der Stand lässt sich gerade nicht laden. Fitsune fragt weiter nach.',
    gone: 'Der Berater arbeitet nicht mehr an dieser Frage. Wahrscheinlich ist Fitsune neu gestartet. Spätestens 10 Minuten nach deiner Frage kannst du noch einmal fragen.',
    ended: {
      done: 'Die Antwort ist da.',
      refused: 'Darauf antwortet der Berater nicht. Er hilft bei Fits, Flotten und Gegnern in EVE.',
      unreachable: 'Der Berater ist gerade nicht erreichbar oder überlastet. Versuche es gleich noch einmal.',
      aborted: 'Die Frage wurde abgebrochen, bevor sie fertig war.',
    } satisfies Record<Exclude<State, 'running'>, string>,
    key: {
      unknown: 'Das ist kein Schlüssel, den Fitsune kennt. Es wurde nichts gespeichert und nichts verschickt.',
      noProvider: 'Wähle zuerst den Anbieter. Es wurde nichts gespeichert und nichts verschickt.',
      other: (chosen: ProviderId, found: ProviderId) => `Du hast ${PROVIDERS[chosen].name} gewählt, aber so beginnt ein Schlüssel von ${PROVIDERS[found].name}. Es wurde nichts gespeichert und nichts verschickt.`,
      refused: (provider: ProviderId) => `${PROVIDERS[provider].name} lehnt diesen Schlüssel ab. Es wurde nichts gespeichert.`,
      silent: (provider: ProviderId) => `${PROVIDERS[provider].name} antwortet gerade nicht. Der Schlüssel ist nicht geprüft und nicht gespeichert. Versuche es später noch einmal.`,
      dearer: (provider: ProviderId) => `Der Preis des Modells bei ${PROVIDERS[provider].name} ist nicht mehr der, mit dem Fitsune rechnet. Darum kann es nicht versprechen, was eine Frage höchstens kostet. Der Schlüssel wurde nicht verschickt und nicht gespeichert.`,
      sure: (shares: number) => `Soll dein Schlüssel gelöscht werden? ${shares === 0 ? '' : shares === 1 ? 'Damit endet 1 Freigabe. ' : `Damit enden ${shares} Freigaben. `}Drücke „Ja, löschen“.`,
      kept: 'Dein Schlüssel bleibt.',
      none: 'Du hast keinen Schlüssel gespeichert.',
      dropped: 'Dein Schlüssel ist gelöscht. Auch deine Freigaben sind beendet. Beim Anbieter gilt er weiter, bis du ihn dort löschst.',
      saved: 'Dein Schlüssel ist gespeichert.',
      limitSaved: 'Der Betrag ist gespeichert.',
      first: 'Trage zuerst einen eigenen Schlüssel ein.',
    },
    ownKey: 'Bleibt das so, prüfe deinen Schlüssel auf der Seite „KI-Freigaben“ und dein Guthaben beim Anbieter.',
    free: 'Die Frage zählt nicht.',
    basis: 'Einschätzung der KI, die Werte in den Karten sind gerechnet',
    /** Above what is left when the text is missing. */
    notes: {
      text_dropped: (cards): string => (cards ? 'Der Text der KI war nicht brauchbar und fehlt hier. Die Fits sind geprüft.' : 'Die KI hat keine brauchbare Antwort gegeben. Frag noch einmal, am besten genauer.'),
      budget: (cards) => `Die Frage wurde zu umfangreich. Fitsune hat aufgehört, damit sie sicher höchstens ${usd(QUESTION_NANO)} kostet. ${left(cards)}`,
      rounds: (cards) => `Die Frage brauchte zu viele Schritte. ${left(cards)}`,
      time: (cards) => `Die Frage war nach 3 Minuten nicht fertig. ${left(cards)}`,
      none_fits: () => 'Ich habe keinen Fit gefunden, der passt.',
      no_credit: () => 'Dein Konto beim Anbieter der KI hat kein Guthaben mehr, oder ein Ausgabenlimit dort ist erreicht. Lade dort Guthaben auf oder erhöhe das Limit. Danach kannst du wieder fragen.',
      no_fit: () => 'Fitsune konnte deinen Fit nicht lesen, zum Beispiel weil es ein Teil seit dem letzten Update nicht mehr gibt. Die KI wurde nicht gefragt, und es hat nichts gekostet. Öffne den Fit auf der Werkbank, ersetze, was fehlt, und frag von dort noch einmal.',
      payer_empty: () => 'Der Schlüssel, der diese Frage bezahlt, kann gerade nicht bezahlen. Sag dem Geber Bescheid, oder wähle beim nächsten Mal, dass jemand anders bezahlt.',
    } satisfies Record<NonNullable<Result['note']>, (cards: boolean) => string>,
    reason: (reason: string) => `Am häufigsten lag es daran: ${reason.replace(/\.$/, '')}.`,
    unproven: 'Fitsune kennt nur Verluste aus Killmails. Wie oft ein Fit gewinnt oder heimkommt, weiß es nicht.',
    unreadable: 'Dieser Fit lässt sich nicht mehr rechnen, zum Beispiel weil es ein Teil nicht mehr gibt.',
    tanks: { shield: 'Schild', armor: 'Panzer', hull: 'Hülle' },
    price: ({ total, about, left, unknown, loading }: Price) => (loading ? 'noch offen' : total === null ? 'unbekannt' : sumText({ total, about, left, unknown })),
    /** Why it is not the whole price, empty when it is. */
    lacks: ({ missing, unknown, loading }: Price) =>
      loading ? '' : [missing > 0 && (missing === 1 ? '1 Teil fehlt' : `${missing} Teile fehlen`), unknown > 0 && (unknown === 1 ? '1 Teil ohne Preis' : `${unknown} Teile ohne Preis`)].filter(Boolean).join(', '),
    /** `isSure`: the orders of all parts are known. */
    enough: ({ ships, part }: { ships: number; part: string }, count: number, place: string, isSure: boolean) => `reicht in ${place} ${isSure ? '' : 'höchstens '}für ${number(ships)} von ${number(count)}, es fehlt: ${part}`,
    prices: {
      loading: 'Preise laden noch. Fitsune fragt gleich von selbst noch einmal.',
      /** After asking a few times. */
      stuck: 'EVE hat noch nicht für alle Teile geantwortet.',
      eve: 'EVE antwortet gerade nicht. Darum fehlen Preise.',
      limit: 'Das waren zu viele Preisabfragen. In spätestens 15 Minuten geht es weiter.',
      type: 'Für manche Teile kennt Fitsune keinen Markt.',
      access: 'Du hast an diesem Ort keinen Zugang zum Markt. Darum fehlen die Preise.',
    } satisfies Record<Reason | 'loading' | 'stuck', string>,
    range: (metres: number) => (metres > 0 ? `${number(metres / 1000)} km` : 'keine'),
    note: (role: string, reason: string) => ['Vorschlag des KI-Beraters.', role && `Rolle: ${role}`, reason].filter(Boolean).join('\n'),
    saved: 'Der Fit liegt in deinen Fittings.',
    savedAll: (tag: string) => `Alle Fits liegen in deinen Fittings, mit dem Tag „${tag}“.`,
    noTag: 'Gib einen Tag mit höchstens 50 Zeichen ein.',
  },
  en: {
    agreed: 'You have agreed to the AI adviser.',
    notAgreed: 'Read the list and confirm that you are at least 18. The adviser stays switched off.',
    get lowLimit() {
      return `Enter at least ${usd(QUESTION_NANO)} and at most ${usd(MOST_SHARED_NANO)}. A single question can cost this much: ${usd(QUESTION_NANO)}.`;
    },
    badQuestion: 'Write a question of at most 1,000 characters.',
    /** What there were too many of, for the limits. */
    calls: { questions: 'questions', keys: 'keys', changes: 'changes', searches: 'searches', lookups: 'requests' },
    noQuestion: 'This question does not exist.',
    noProposal: 'This proposal does not exist.',
    fake: { name: 'Fake AI:', says: 'No real AI answers here, and nothing costs money.' },
    off: OFF.en,
    doctrine: 'This fit comes from a doctrine.',
    none: NONE.en,
    pays,
    payer: (payer, paid) => {
      if (!payer) return paid ? 'Several shares apply to you.' : OFF.en;
      if (payer.id === 'own') return 'Your own key pays for your questions.';
      if (!payer.share) return `The key of the operator pays for your questions${payer.broke ? `: ${leftOf(payer)}.` : payer.tight ? `. ${TIGHT.en}` : '.'}`;
      return `${giverOf(payer.share)} pays for your questions: ${leftOf(payer)}`;
    },
    agreeFirst: (provider) => `To use it, first agree below to questions to ${PROVIDERS[provider].name}.`,
    offer: (offer) => {
      if (offer.id === 'own') return { who: 'Your own key', what: `from ${PROVIDERS[offer.provider].name}, at most ${usd(QUESTION_NANO)} per question` };
      if (!offer.share) return { who: 'The key of the operator', what: offer.broke || offer.tight ? leftOf(offer) : 'you are the owner' };
      return { who: giverOf(offer.share), what: `shared with ${targetOf(offer.share)}, ${leftOf(offer)}` };
    },
    through: (offers) => {
      const { name, more, providers } = whoPays(offers);
      const whose = more ? 'If somebody else pays, your question goes through their account' : `If ${name} pays, your question goes through the account of ${name}`;
      return `${whose} at ${providers}. Depending on the settings it may be possible to see it there. In Fitsune the giver sees only the character the share is for, the number of questions and what they cost. They never see your other characters or the text.`;
    },
    notices: {
      done: 'The notices are read.',
      unknown: 'This notice does not exist, or not any more.',
      text: ({ kind, why, share, operator, perMonth, month }) => {
        if (share) {
          const [giver, target] = [giverOf(share), targetOf(share)];
          if (kind === 'granted') return `${giver} shares questions to the adviser with you: up to ${questions(perMonth!)} per month, for ${target}.`;
          if (kind === 'changed' && !share.giver) return `A different share applies to you now: ${questions(perMonth!)} per month, for ${target}.`;
          if (kind === 'changed') return `The share from ${giver} has changed: now ${questions(perMonth!)} per month, shared with ${target}.`;
          const reasons = {
            revoked: 'It was revoked.',
            gone: 'The key for it no longer exists.',
            sold: 'A character has a new owner.',
            left: share.kind === 'character' ? 'The character is no longer in your account.' : 'None of your characters belongs to it any more.',
          };
          return `The share from ${giver} for ${target} has ended. ${reasons[why!]}`;
        }
        if (kind === 'refused') return `The provider of the AI refuses ${operator ? 'the key of the operator' : 'your key'}. Until you replace it, nobody who asks with it gets an answer.`;
        if (kind === 'empty') return `At the provider of the AI there is no credit left for ${operator ? 'the key of the operator' : 'your key'}, or a limit there is reached. Until you change that there, nobody who asks with it gets an answer.`;
        const amount = `the amount for ${month!.toLocaleDateString(tag(), { month: 'long', timeZone: 'UTC' })} that ${operator ? 'the key of the operator pays' : 'your key pays for others'}`;
        if (kind === 'used80') return `At least 80% of ${amount} is used up.`;
        return `What is left of ${amount} is not enough for another question. That needs at least ${usd(QUESTION_NANO)}.`;
      },
    },
    stale: 'This needs a fresh login at EVE. Log in once more at the top of this page and then do it again.',
    taking: {
      giver: giverOf,
      refused: (giver) => `${giver} is refused. Nobody there pays for your questions any more, not through later shares either.`,
      allowed: 'The refusal is withdrawn.',
      unknown: 'This refusal does not exist, or not any more.',
    },
    sharing: {
      kinds: KINDS.en,
      meant: {
        character: 'The share is for the player who owns the character now. If the character is not in any account at Fitsune right now, it is for whoever logs in with it first. If it is sold before that, this is the buyer.',
        corporation: 'Every member of this corporation may then ask this many questions per month, also those who join later.',
        alliance: 'Every member of every corporation in this alliance may then ask this many questions per month, also those who join later.',
      },
      problems: { npc: 'belongs to the game and not to players. A share would have no effect.', own: 'is your own character. You do not need a share for it.' },
      badName: 'Enter a name of at most 100 characters.',
      badNumber: 'Enter 1 to 1,000 questions per month, without decimals.',
      nothing: (name) => `EVE knows nothing that is called exactly “${name}”. Check the spelling.`,
      found: (found) => `Found: ${found.map(targetOf).join(', ')}.`,
      granted: (name, count) => `${name} may now ask at your expense, ${questions(count)} per person per month.`,
      changed: (name, count) => `From the next question on, this applies to ${name}: ${questions(count)} per person per month.`,
      sure: (name) => `Do you want to end the share for ${name}? Press “Yes, revoke”.`,
      revoked: (name, others) => {
        const go = others === null ? ' Whoever also belongs to another of your shares can keep asking through that one.' : others.length > 0 ? ` This character can keep asking through your share for ${new Intl.ListFormat(tag()).format(others)}.` : '';
        return `The share for ${name} is revoked. A question that is already running will still be finished.${go}`;
      },
      kept: (name) => `The share for ${name} stays.`,
      refused: {
        NO_LIMIT: 'First set how much all shares together may cost per month.',
        EXISTS: 'There is already a share for this. Change it in the list.',
        PROVIDER: 'A key from this provider pays only for its owner. You cannot share it.',
        FULL: 'You cannot have more than 100 shares. Revoke one first.',
      },
      unknown: 'This share does not exist, or not any more.',
      gone: 'a character that is no longer in Fitsune',
      actor: ({ actor, what, why }) => actor ?? (what === 'ended' && why !== 'revoked' ? 'nobody' : 'a character that is no longer in your account'),
      happened: ({ what, why, perMonth }) => {
        if (what === 'granted') return `shared, ${questions(perMonth!)}`;
        if (what === 'changed') return `changed to ${questions(perMonth!)}`;
        return { revoked: 'revoked', key: 'ended, the key no longer exists', account: 'ended, the account of the owner was deleted', sold: 'ended, the character has a new owner' }[why!];
      },
    },
    refused: {
      NONE: () => `${OFF.en} You can still ask with your own key.`,
      GONE: () => 'You cannot ask through this, or not any more. Your question has not been asked. Look above to see who pays now.',
      CHOOSE: () => 'Several shares apply to you. First choose which one pays for your question.',
      UNCONFIRMED: () => 'EVE has not confirmed just now that you still belong to the corporation or alliance of this share. Try again in a few minutes.',
      CONSENT: () => 'First agree that your question goes to the provider where it is paid for.',
      TALK: () => 'This conversation no longer exists.',
      LONG: () => LONG.en,
      QUOTA: NONE.en,
      MONTH: (until) => `The amount shared for this month is used up. You can go on from ${day(until)}. You can still ask with your own key.`,
      TIGHT: () => TIGHT.en,
      RUNNING: () => 'Your last question is still running. Wait until it is finished.',
      BUSY: () => 'Too many people are asking at once right now. Try again in 1 minute.',
      HOURLY: (until) => `That was a lot of questions in one hour. You can go on in ${minutes(until) === 1 ? '1 minute' : `${minutes(until)} minutes`}.`,
      PAUSED: () => 'The AI has already declined several of your questions today. You can go on tomorrow from 0:00 UTC.',
    },
    examples: [
      { text: 'Can I fly a normal T5 with this ship?', gets: 'What speaks for and against it, what nobody can prove, and fits that are flown in the Abyss. Choose your fit above for this.' },
      { text: 'Show me a good fit for ratting in E-FIC0.', gets: 'Fits against the rats of this region, calculated with your skills, with the price and what you still lack.' },
      { text: 'I am an FC and want a fleet of cruisers.', gets: 'Ships side by side with their roles, and the price for as many as you want.' },
    ],
    more: [
      { chip: 'cheaper', text: 'Is there a cheaper way?' },
      { chip: 'more tank', text: 'I want more tank.' },
      { chip: 'more damage', text: 'I want more damage.' },
      { chip: 'only what I can fly', text: 'Show me only what I can fly with my skills.' },
    ],
    get ai() {
      return `An AI answers, not a person. It also learns which implants are used in the calculation. A question costs at most ${usd(QUESTION_NANO)}.`;
    },
    goes: 'Your question goes to it exactly as you write it: leave out names and secrets. Fitsune recalculates every proposal and deletes question and answer after 90 days, along with the fit from the workbench and the choice of implants. The implants used in the calculation also go to the AI, so those of your character or of the chosen jump clone, without its name.',
    long: LONG.en,
    fresh: 'New conversation',
    followUp: 'The last questions and answers of this conversation also go to the AI. A follow-up counts like any question.',
    skills: { of: (pilot) => `with the skills of ${pilot}`, none: 'without skills', all5: 'with all skills at V' },
    stays: ({ skills, place, fit, isDraft }) =>
      `The calculation is done ${skills}, with prices in ${place}.${isDraft ? ' It is about the fit as it was on the workbench at the last question.' : fit ? ` It is about the fit “${fit}”.` : ''} To choose another pilot, ask a new question.`,
    work: {
      title: 'Rebuild with the adviser',
      question: 'What should be different?',
      ask: 'Ask',
      chips: [
        { chip: 'more EM resistance', text: 'I want more EM resistance.' },
        { chip: 'more tank', text: 'I want more tank.' },
        { chip: 'more damage', text: 'I want more damage.' },
        { chip: 'capacitor stable', text: 'The capacitor should stay stable.' },
        { chip: 'faster', text: 'The ship should be faster.' },
        { chip: 'cheaper', text: 'The fit should be cheaper.' },
        { chip: 'only what I can fly', text: 'Use only parts that I can fly with my skills.' },
      ],
      goes: 'The parts and values of the fit also go to the AI, as it is on the workbench right now, even unsaved, and the implants you have chosen there. Fitsune keeps both with the question for 90 days. The name of the fit is not sent.',
      loading: 'One moment …',
      noState: 'The adviser cannot be loaded right now.',
      unclear: 'Fitsune has not answered. Your question may be running anyway. Look on the page “Adviser” under “My questions”.',
      again: 'Try again',
      unreadable: 'This fit cannot be written as text. That is why the adviser cannot work with it.',
      consent: 'Before the adviser can help you, you have to read and confirm what goes to the AI.',
      agree: 'Switch on the adviser',
      key: 'Enter your own key',
      all: (count) => (count > 1 ? `Whole conversation with ${count} questions` : 'Whole answer'),
      close: 'Close the adviser',
      proposal: (number, name) => `Proposal ${number}: ${name}`,
      out: 'Out',
      in: 'In',
      otherShip: (ship) => `${ship}, another ship`,
      price: (isk, isMore, place) => `Price: ${isk} ISK ${isMore ? 'more' : 'less'} in ${place}.`,
      priceLater: 'You will see the new price after you apply it.',
      nothing: 'The parts stay the same.',
      sameValues: 'The values stay the same.',
      take: 'Apply',
      there: 'Is on the workbench',
      taken: (number, ship) => `Proposal ${number} of the adviser applied${ship ? `, the ship is now: ${ship}` : ''}.`,
      keepsName: (name) => `The fit is still called “${name}”.`,
      unsaved: 'It is only saved once you save it.',
      changed: 'The fit from your question is no longer on the workbench. The comparison is with the one that is there now. Applying a proposal replaces it completely, and undo brings it back.',
      changedSince: 'You have changed the fit on the workbench since you came here with the proposal. Applying it replaces the fit completely, including your changes. Undo brings it back.',
      otherPilot: 'You have chosen another pilot or other implants in the meantime. The values are calculated with your current choice. What the AI writes still refers to the one from your question.',
      lacks: (skills) => `You lack skills for this: ${skills.join(', ')}.`,
      breaks: 'Does not fit yet',
    },
    asked: questions,
    proposals: (count) => (count === 0 ? 'no proposal' : count === 1 ? '1 proposal' : `${count} proposals`),
    forget: (count) => (count === 1 ? 'Question and answer are then gone at once. It still counts as a question of this month.' : `All ${count} questions and answers of this conversation are then gone at once. They still count as questions of this month.`),
    states: { running: 'running', done: 'finished', refused: 'declined', unreachable: 'not reached', aborted: 'aborted' },
    sent: 'Your question is on its way. In a moment you will see here what the adviser is doing.',
    stages: {
      start: 'Fitsune is gathering what the AI needs for the answer.',
      search: 'Fitsune is searching for the AI.',
      calculate: 'Fitsune is calculating for the AI.',
      prices: 'Fitsune is getting prices for the AI.',
      write: 'The AI is working right now. This takes the longest, and no new step appears during that time.',
      wait: 'The AI is not answering right now. Fitsune waits and then asks once more.',
    },
    steps: {
      start: 'Prepares your question',
      earlier: 'Recalculates the fits from your conversation',
      think: 'Thinks about your question',
      results: 'Thinks about the result',
      better: 'Improves the answer because it did not pass the check',
      wait: 'Waits because the AI is not answering right now',
      repeat: 'Asks the AI once more',
      activities: { abyss: 'Abyss', npc: 'Ratting', pvp: 'PvP', other: '' },
      tier: (tier) => `Abyss T${tier}`,
      fits: (names) => about('Searches flown fits', names.filter(Boolean).join(', ')),
      look: (ship) => about('Looks closely at a fit', ship),
      ships: (ship) => about('Searches ships', ship),
      parts: (part) => about('Searches parts', part),
      change: (added, removed) => {
        const what = [added.length > 0 && `adds ${some(added)}`, removed.length > 0 && `removes ${some(removed)}`].filter(Boolean).join(', ');
        return what ? `Changes the fit: ${what}` : 'Changes a fit';
      },
      build: (ship, parts) => (ship ? `Builds a new one: ${ship}${parts.length > 0 ? ` with ${some(parts)}` : ''}` : 'Builds a new fit'),
      prices: (ship) => about('Asks for prices', ship),
      pirates: (place) => `Looks up which pirates are ${place ? `in ${place}` : 'there'}`,
      abyss: (tier) => `Looks up which enemies are in the Abyss at T${tier}`,
    },
    done: ({ step, fits }) => `Step ${step}${fits > 0 ? `, ${fits === 1 ? '1 fit' : `${fits} fits`} calculated` : ''}`,
    clock: (seconds) =>
      `The adviser has been working for ${duration(seconds)}${seconds < 60 ? ', usually it takes about half a minute, at most 3 minutes.' : seconds < 180 ? '. That is longer than usual, it takes at most 3 minutes.' : '. The time is up, Fitsune will close the question in a moment.'}`,
    heard: (seconds) => `The adviser was last heard from ${duration(seconds)} after your question.`,
    doing: 'What the adviser is doing',
    failed: 'did not work',
    noAnswer: 'The progress cannot be loaded right now. Fitsune keeps asking.',
    gone: 'The adviser is no longer working on this question. Fitsune was probably restarted. You can ask again 10 minutes after your question at the latest.',
    ended: {
      done: 'The answer is there.',
      refused: 'The adviser does not answer this. It helps with fits, fleets and enemies in EVE.',
      unreachable: 'The adviser cannot be reached right now or is overloaded. Try again in a moment.',
      aborted: 'The question was aborted before it was finished.',
    },
    key: {
      unknown: 'This is not a key that Fitsune knows. Nothing was saved and nothing was sent.',
      noProvider: 'Choose the provider first. Nothing was saved and nothing was sent.',
      other: (chosen, found) => `You have chosen ${PROVIDERS[chosen].name}, but this is how a key from ${PROVIDERS[found].name} begins. Nothing was saved and nothing was sent.`,
      refused: (provider) => `${PROVIDERS[provider].name} refuses this key. Nothing was saved.`,
      silent: (provider) => `${PROVIDERS[provider].name} is not answering right now. The key is not checked and not saved. Try again later.`,
      dearer: (provider) => `The price of the model at ${PROVIDERS[provider].name} is no longer the one Fitsune calculates with. That is why it cannot promise what a question costs at most. The key was not sent and not saved.`,
      sure: (shares) => `Do you want to delete your key? ${shares === 0 ? '' : shares === 1 ? 'This ends 1 share. ' : `This ends ${shares} shares. `}Press “Yes, delete”.`,
      kept: 'Your key stays.',
      none: 'You have no saved key.',
      dropped: 'Your key is deleted. Your shares have ended, too. At the provider it stays valid until you delete it there.',
      saved: 'Your key is saved.',
      limitSaved: 'The amount is saved.',
      first: 'First enter a key of your own.',
    },
    ownKey: 'If this continues, check your key on the page “AI shares” and your credit at the provider.',
    free: 'The question does not count.',
    basis: 'Assessment by the AI, the values on the cards are calculated',
    notes: {
      text_dropped: (cards) => (cards ? 'The text of the AI was not usable and is missing here. The fits are checked.' : 'The AI did not give a usable answer. Ask again, preferably in more detail.'),
      budget: (cards) => `The question became too extensive. Fitsune stopped so that it is certain to cost at most ${usd(QUESTION_NANO)}. ${left(cards)}`,
      rounds: (cards) => `The question needed too many steps. ${left(cards)}`,
      time: (cards) => `The question was not finished after 3 minutes. ${left(cards)}`,
      none_fits: () => 'I have not found a fit that suits.',
      no_credit: () => 'Your account at the provider of the AI has no credit left, or a spending limit there is reached. Top up your credit there or raise the limit. After that you can ask again.',
      no_fit: () => 'Fitsune could not read your fit, for example because a part no longer exists since the last update. The AI was not asked, and it cost nothing. Open the fit on the workbench, replace what is missing and ask again from there.',
      payer_empty: () => 'The key that pays for this question cannot pay right now. Tell the giver, or choose next time that somebody else pays.',
    },
    reason: (reason) => `The most frequent reason: ${reason.replace(/\.$/, '')}.`,
    unproven: 'Fitsune only knows losses from killmails. It does not know how often a fit wins or comes home.',
    unreadable: 'This fit can no longer be calculated, for example because a part no longer exists.',
    tanks: { shield: 'Shield', armor: 'Armor', hull: 'Hull' },
    price: ({ total, about, left, unknown, loading }) => (loading ? 'still open' : total === null ? 'unknown' : sumText({ total, about, left, unknown })),
    lacks: ({ missing, unknown, loading }) =>
      loading ? '' : [missing > 0 && (missing === 1 ? '1 part is missing' : `${missing} parts are missing`), unknown > 0 && (unknown === 1 ? '1 part without a price' : `${unknown} parts without a price`)].filter(Boolean).join(', '),
    enough: ({ ships, part }, count, place, isSure) => `enough in ${place} for ${isSure ? '' : 'at most '}${number(ships)} of ${number(count)}, too few of: ${part}`,
    prices: {
      loading: 'Prices are still loading. Fitsune will ask again by itself in a moment.',
      stuck: 'EVE has not answered for all parts yet.',
      eve: 'EVE is not answering right now. That is why prices are missing.',
      limit: 'Those were too many price requests. It goes on in 15 minutes at the latest.',
      type: 'Fitsune knows no market for some parts.',
      access: 'You have no access to the market at this place. That is why the prices are missing.',
    },
    range: (metres) => (metres > 0 ? `${number(metres / 1000)} km` : 'none'),
    note: (role, reason) => ['Proposal of the AI adviser.', role && `Role: ${role}`, reason].filter(Boolean).join('\n'),
    saved: 'The fit is in your fittings.',
    savedAll: (tag) => `All fits are in your fittings, with the tag “${tag}”.`,
    noTag: 'Enter a tag of at most 50 characters.',
  },
});

const about = (what: string, name?: string) => (name ? `${what}: ${name}` : what);
/** The first three, each once. */
function some(names: string[]): string {
  const all = [...new Set(names)];
  return new Intl.ListFormat(tag()).format(all.length > 3 ? [...all.slice(0, 3), PIECES.others(all.length - 3)] : all);
}
function duration(seconds: number): string {
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60];
  return [minutes > 0 && PIECES.minutes(minutes), (rest > 0 || minutes === 0) && PIECES.seconds(rest)].filter(Boolean).join(' ');
}

function left(cards: boolean): string {
  return cards ? PIECES.checked : PIECES.askAgain;
}

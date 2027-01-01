// What a key is, what sharing it means, and where that comes from. All facts about a provider stand here, so that another
// one is another entry.
import { texts } from '../i18n.ts';
import { QUESTION_NANO, usd } from './money.ts';

/** When somebody last read the pages in `sources`. */
export const factsFrom = () => TEXTS.factsFrom;

/** What pays for no question at any of them. */
export const paysNot = () => TEXTS.paysNot;

export type ProviderId = 'anthropic' | 'openai' | 'openrouter' | 'eurouter';

type Provider = {
  name: string;
  /** How its keys begin, for the player. */
  begins: string;
  what: string[];
  /** One after the other. */
  steps: string[];
  console: { text: string; href: string };
  plan: { title: string; points: string[] };
  sources: { text: string; href: string }[];
  terms: { text: string; href: string };
  /** Why a player cannot share a key of it. Null: one can. */
  alone: string | null;
};

const SHOWN_ONCE = {
  de: 'Zeig deinen Schlüssel niemandem. Fitsune speichert ihn verschlüsselt und zeigt ihn nie wieder ganz. Warst du 90 Tage nicht hier, löscht es ihn.',
  en: 'Show your key to nobody. Fitsune saves it encrypted and never shows it in full again. If you have not been here for 90 days, it deletes it.',
};

export const PROVIDERS = texts<Record<ProviderId, Provider>>({
  de: {
    anthropic: {
      name: 'Anthropic',
      begins: 'sk-ant-',
      get what() {
        return [
          `Ein Schlüssel (API-Key) ist ein langer Text. Damit fragt Fitsune die KI auf deine Rechnung bei Anthropic. Jede Frage wird einzeln bezahlt und kostet höchstens ${usd(QUESTION_NANO)}.`,
          'Ein Abo wie Claude Pro oder Max ist kein Schlüssel. Mit der Anmeldung deines Abos kann Fitsune nicht fragen.',
          'Zeig deinen Schlüssel niemandem. Fitsune speichert ihn verschlüsselt und zeigt ihn nie wieder ganz. Warst du 90 Tage nicht hier, löscht es ihn, und deine Freigaben enden.',
        ];
      },
      steps: [
        'Öffne die Claude Console. Das ist eine andere Seite als claude.ai.',
        'Lege dort einen eigenen Workspace nur für Fitsune an. Das ist ein abgetrennter Bereich mit eigenen Schlüsseln. Setze ihm ein Ausgabenlimit. Das ist eine zweite Bremse neben der von Fitsune.',
        'Kaufe Guthaben, oder nimm das aus deinem Max-Abo, siehe unten. Ohne Guthaben beantwortet Anthropic keine Frage, auch wenn Fitsune den Schlüssel gespeichert hat. Den kleinsten Betrag nennt dir Anthropic dort.',
        'Erzeuge in diesem Workspace einen Schlüssel. Er beginnt mit „sk-ant-“.',
        'Trage ihn hier ein. Fitsune prüft ihn, das kostet nichts.',
      ],
      console: { text: 'Claude Console öffnen', href: 'https://platform.claude.com' },
      plan: {
        title: 'Ich habe Claude Max. Kann das bezahlen?',
        points: [
          'Ja, über sein Guthaben für die API, also für Fragen, die ein Programm wie Fitsune stellt: Max enthält 100 US-Dollar im Monat, Ultra 200 US-Dollar. Pro enthält keines.',
          'Verknüpfe es auf claude.ai unter „Settings“ und „Billing“ mit einer Organisation der Claude Console. So heißt dort das Konto, dem Schlüssel und Guthaben gehören. Wähle sie mit Bedacht: Ändern kann das nur der Support.',
          'Erzeuge den Schlüssel dann in genau dieser Organisation.',
          'Was du nicht verbrauchst, verfällt am Ende des Abrechnungszeitraums.',
          'Ist das Guthaben leer, hört die KI einfach auf. Mehr kostet es nur, wenn du Guthaben kaufst oder das automatische Aufladen einschaltest.',
        ],
      },
      sources: [
        { text: 'Guthaben für die API', href: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans' },
        { text: 'Regeln zur Anmeldung', href: 'https://code.claude.com/docs/en/legal-and-compliance' },
      ],
      terms: { text: 'Geschäftsbedingungen von Anthropic', href: 'https://www.anthropic.com/legal/commercial-terms' },
      alone: null,
    },
    openai: {
      name: 'OpenAI',
      begins: 'sk-',
      get what() {
        return [
          `Mit einem Schlüssel von OpenAI fragt Fitsune das Modell GPT-6.2 Sol auf deine Rechnung. Jede Frage wird einzeln bezahlt und kostet höchstens ${usd(QUESTION_NANO)}.`,
          'ChatGPT und die API sind bei OpenAI zwei getrennte Dinge. ChatGPT Plus bezahlt keine Frage hier.',
          SHOWN_ONCE.de,
        ];
      },
      steps: [
        'Öffne die API-Plattform von OpenAI. Das ist eine andere Seite als chatgpt.com.',
        'Lege dort ein eigenes Projekt nur für Fitsune an. Lass die Region bei „Global“: Mit Schlüsseln aus einem Projekt für Europa oder eine andere Region kann Fitsune nicht fragen. Setze dem Projekt ein Ausgabenlimit. Das ist eine zweite Bremse neben der von Fitsune.',
        'Kaufe Guthaben, oder nimm das aus ChatGPT Pro, siehe unten. Ohne Guthaben beantwortet OpenAI keine Frage, auch wenn Fitsune den Schlüssel gespeichert hat.',
        'Erzeuge in diesem Projekt einen Schlüssel. Er beginnt mit „sk-“. Schränkst du seine Rechte ein, muss er Modelle auflisten und die „Responses“ nutzen dürfen.',
        'Wähle hier OpenAI und trage ihn ein. Fitsune prüft ihn, das kostet nichts.',
      ],
      console: { text: 'API-Plattform von OpenAI öffnen', href: 'https://platform.openai.com/api-keys' },
      plan: {
        title: 'Ich habe ChatGPT Pro. Kann das bezahlen?',
        points: [
          'Ja, über das Guthaben für die API, das bei Pro dabei ist: 100, 200 oder 500 US-Dollar im Monat, so viel wie dein Pro-Abo kostet. Plus enthält keines.',
          'Schalte es in den Einstellungen von ChatGPT unter „Billing“ frei. Das Abo muss dafür mindestens 7 Tage alt sein. Im ersten Monat bekommst du nur den Teil für die restlichen Tage.',
          'Es gilt nur für die eine Organisation, die du dabei auswählst. Sie muss dir gehören, unter derselben E-Mail-Adresse wie ChatGPT. Erzeuge den Schlüssel dort.',
          'Was du nicht verbrauchst, verfällt am Ende des Abrechnungszeitraums.',
        ],
      },
      sources: [
        { text: 'Guthaben für die API', href: 'https://developers.openai.com/api/docs/guides/chatgpt-api-credits' },
        { text: 'Wer das Guthaben bekommt', href: 'https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions' },
        { text: 'Regionen', href: 'https://developers.openai.com/api/docs/guides/data-residency' },
        { text: 'Preise', href: 'https://developers.openai.com/api/docs/pricing' },
      ],
      terms: { text: 'Bedingungen von OpenAI', href: 'https://openai.com/policies/services-agreement/' },
      alone: 'Einen Schlüssel von OpenAI kannst du nur für deine eigenen Fragen nutzen. Seine Bedingungen verbieten, einen Schlüssel an andere weiterzugeben, und ob eine Freigabe darunter fällt, ist nicht klar.',
    },
    openrouter: {
      name: 'OpenRouter',
      begins: 'sk-or-v1-',
      get what() {
        return [
          `OpenRouter ist ein Vermittler: ein Konto für die Modelle vieler Anbieter. Fitsune fragt darüber GPT-6.2 Sol. Eine Frage kostet höchstens ${usd(QUESTION_NANO)}, die Gebühr von 5,5 % beim Kauf von Guthaben ist darin schon enthalten.`,
          'Du musst dafür mindestens 18 sein, das verlangt OpenRouter.',
          SHOWN_ONCE.de,
        ];
      },
      steps: [
        'Lege ein Konto bei OpenRouter an.',
        'Kaufe Guthaben. Die Gebühr beträgt mindestens 0,80 US-Dollar. Bei weniger als etwa 15 US-Dollar auf einmal zahlst du also mehr als 5,5 % dazu.',
        'Erzeuge einen Schlüssel nur für Fitsune und setze ihm ein Limit. Das ist eine zweite Bremse neben der von Fitsune. Er beginnt mit „sk-or-v1-“.',
        'Wähle hier OpenRouter und trage ihn ein. Fitsune prüft ihn und vergleicht den Preis des Modells, das kostet nichts.',
      ],
      console: { text: 'Schlüssel bei OpenRouter öffnen', href: 'https://openrouter.ai/settings/keys' },
      plan: {
        title: 'Bezahlt mein Abo woanders das mit?',
        points: ['Nein. Weder ein Abo von ChatGPT oder Claude noch GitHub Copilot bezahlt Fragen über OpenRouter. Du brauchst Guthaben bei OpenRouter selbst.'],
      },
      sources: [
        { text: 'Gebühren und häufige Fragen', href: 'https://openrouter.ai/docs/faq' },
        { text: 'Wer nichts speichert', href: 'https://openrouter.ai/docs/guides/features/zdr' },
      ],
      terms: { text: 'Bedingungen von OpenRouter', href: 'https://openrouter.ai/terms' },
      alone: 'Einen Schlüssel von OpenRouter kannst du nur für deine eigenen Fragen nutzen. Seine Bedingungen verbieten, den Zugang weiterzuverkaufen, und ob eine Freigabe erlaubt ist, ist nicht klar.',
    },
    eurouter: {
      name: 'EUrouter',
      begins: 'eur_',
      get what() {
        return [
          'EUrouter ist nur für Firmen und Selbstständige. Als Privatperson darfst du es nach seinen Bedingungen nicht nutzen.',
          `Es ist ein Vermittler aus den Niederlanden, der Fragen in Rechenzentren in der EU schickt. Fitsune fragt darüber Claude Sonnet 5.5. Eine Frage kostet höchstens ${usd(QUESTION_NANO)}, die Gebühr von bis zu 15 % beim Kauf von Guthaben ist darin schon enthalten. Dazu kommen die Mehrwertsteuer und Extras, die du in deinem Konto bei EUrouter einschaltest, zum Beispiel das Verbergen persönlicher Daten. Die sieht Fitsune nicht.`,
          SHOWN_ONCE.de,
        ];
      },
      steps: [
        'Lege ein Konto für deine Firma bei EUrouter an und kaufe Guthaben.',
        'Erzeuge einen Schlüssel nur für Fitsune und setze ihm ein Limit. Das ist eine zweite Bremse neben der von Fitsune. Er beginnt mit „eur_“. Einen für die Verwaltung („eur_mgmt_“) nimmt Fitsune nicht.',
        'Wähle hier EUrouter und trage ihn ein. Fitsune prüft ihn und vergleicht den Preis des Modells, das kostet nichts.',
      ],
      console: { text: 'EUrouter öffnen', href: 'https://www.eurouter.ai/dashboard' },
      plan: {
        title: 'Bezahlt mein Abo woanders das mit?',
        points: [
          'Nein. Du brauchst Guthaben bei EUrouter selbst.',
          'EUrouter bucht in Euro ab. Fitsune rechnet in US-Dollar, wie die Preisliste. Nennt EUrouter die Kosten einer Antwort nicht in US-Dollar, zählt Fitsune das Höchste, was sie kosten konnte.',
        ],
      },
      sources: [
        { text: 'Preise und Gebühren', href: 'https://www.eurouter.ai/pricing' },
        { text: 'Guthaben', href: 'https://www.eurouter.ai/docs/concepts/credits' },
      ],
      terms: { text: 'Bedingungen von EUrouter', href: 'https://www.eurouter.ai/legal/terms' },
      alone: 'Einen Schlüssel von EUrouter kannst du nur für deine eigenen Fragen nutzen. Seine Bedingungen verbieten, den Zugang ohne schriftliche Erlaubnis weiterzugeben.',
    },
  },
  en: {
    anthropic: {
      name: 'Anthropic',
      begins: 'sk-ant-',
      get what() {
        return [
          `A key (API key) is a long text. With it Fitsune asks the AI at your expense at Anthropic. Every question is paid for individually and costs at most ${usd(QUESTION_NANO)}.`,
          'A subscription such as Claude Pro or Max is not a key. Fitsune cannot ask with the login of your subscription.',
          'Show your key to nobody. Fitsune saves it encrypted and never shows it in full again. If you have not been here for 90 days, it deletes it, and your shares end.',
        ];
      },
      steps: [
        'Open the Claude Console. This is a different site from claude.ai.',
        'Create a workspace there just for Fitsune. This is a separate area with its own keys. Set a spending limit for it. This is a second brake beside the one of Fitsune.',
        'Buy credit, or use the credit from your Max subscription, see below. Without credit Anthropic answers no question, even if Fitsune has saved the key. Anthropic tells you the smallest amount there.',
        'Create a key in this workspace. It begins with “sk-ant-”.',
        'Enter it here. Fitsune checks it, which costs nothing.',
      ],
      console: { text: 'Open the Claude Console', href: 'https://platform.claude.com' },
      plan: {
        title: 'I have Claude Max. Can it pay for this?',
        points: [
          'Yes, through its credit for the API, meaning for questions asked by a program such as Fitsune: Max includes 100 US dollars per month, Ultra 200 US dollars. Pro includes none.',
          'Link it on claude.ai under “Settings” and “Billing” with an organization of the Claude Console. That is the name there for the account that owns keys and credit. Choose it carefully: only support can change this.',
          'Then create the key in exactly this organization.',
          'What you do not use expires at the end of the billing period.',
          'When the credit is used up, the AI simply stops. It costs more only if you buy credit or switch on automatic top-ups.',
        ],
      },
      sources: [
        { text: 'Credit for the API', href: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans' },
        { text: 'Rules for the login', href: 'https://code.claude.com/docs/en/legal-and-compliance' },
      ],
      terms: { text: 'Commercial terms of Anthropic', href: 'https://www.anthropic.com/legal/commercial-terms' },
      alone: null,
    },
    openai: {
      name: 'OpenAI',
      begins: 'sk-',
      get what() {
        return [
          `With a key from OpenAI Fitsune asks the model GPT-6.2 Sol at your expense. Every question is paid for individually and costs at most ${usd(QUESTION_NANO)}.`,
          'ChatGPT and the API are two separate things at OpenAI. ChatGPT Plus pays for no question here.',
          SHOWN_ONCE.en,
        ];
      },
      steps: [
        'Open the API platform of OpenAI. This is a different site from chatgpt.com.',
        'Create a project there just for Fitsune. Leave the region at “Global”: Fitsune cannot ask with keys from a project for Europe or another region. Set a spending limit for the project. This is a second brake beside the one of Fitsune.',
        'Buy credit, or use the credit from ChatGPT Pro, see below. Without credit OpenAI answers no question, even if Fitsune has saved the key.',
        'Create a key in this project. It begins with “sk-”. If you restrict its permissions, it must be allowed to list models and use the “Responses”.',
        'Choose OpenAI here and enter it. Fitsune checks it, which costs nothing.',
      ],
      console: { text: 'Open the API platform of OpenAI', href: 'https://platform.openai.com/api-keys' },
      plan: {
        title: 'I have ChatGPT Pro. Can it pay for this?',
        points: [
          'Yes, through the credit for the API that comes with Pro: 100, 200 or 500 US dollars per month, as much as your Pro subscription costs. Plus includes none.',
          'Activate it in the settings of ChatGPT under “Billing”. The subscription must be at least 7 days old for this. In the first month you get only the part for the remaining days.',
          'It is valid only for the one organization you choose there. It must belong to you, under the same email address as ChatGPT. Create the key there.',
          'What you do not use expires at the end of the billing period.',
        ],
      },
      sources: [
        { text: 'Credit for the API', href: 'https://developers.openai.com/api/docs/guides/chatgpt-api-credits' },
        { text: 'Who gets the credit', href: 'https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions' },
        { text: 'Regions', href: 'https://developers.openai.com/api/docs/guides/data-residency' },
        { text: 'Prices', href: 'https://developers.openai.com/api/docs/pricing' },
      ],
      terms: { text: 'Terms of OpenAI', href: 'https://openai.com/policies/services-agreement/' },
      alone: 'You can use a key from OpenAI only for your own questions. Its terms forbid passing a key on to others, and it is not clear whether a share counts as that.',
    },
    openrouter: {
      name: 'OpenRouter',
      begins: 'sk-or-v1-',
      get what() {
        return [
          `OpenRouter is an intermediary: one account for the models of many providers. Through it Fitsune asks GPT-6.2 Sol. A question costs at most ${usd(QUESTION_NANO)}, which already includes the fee of 5.5% for buying credit.`,
          'You must be at least 18 for this, OpenRouter requires it.',
          SHOWN_ONCE.en,
        ];
      },
      steps: [
        'Create an account at OpenRouter.',
        'Buy credit. The fee is at least 0.80 US dollars. If you buy less than about 15 US dollars at once, you therefore pay more than 5.5% on top.',
        'Create a key just for Fitsune and set a limit for it. This is a second brake beside the one of Fitsune. It begins with “sk-or-v1-”.',
        'Choose OpenRouter here and enter it. Fitsune checks it and compares the price of the model, which costs nothing.',
      ],
      console: { text: 'Open the keys at OpenRouter', href: 'https://openrouter.ai/settings/keys' },
      plan: {
        title: 'Does my subscription elsewhere pay for this?',
        points: ['No. Neither a subscription to ChatGPT or Claude nor GitHub Copilot pays for questions through OpenRouter. You need credit at OpenRouter itself.'],
      },
      sources: [
        { text: 'Fees and frequent questions', href: 'https://openrouter.ai/docs/faq' },
        { text: 'Who stores nothing', href: 'https://openrouter.ai/docs/guides/features/zdr' },
      ],
      terms: { text: 'Terms of OpenRouter', href: 'https://openrouter.ai/terms' },
      alone: 'You can use a key from OpenRouter only for your own questions. Its terms forbid reselling the access, and it is not clear whether a share is allowed.',
    },
    eurouter: {
      name: 'EUrouter',
      begins: 'eur_',
      get what() {
        return [
          'EUrouter is only for companies and the self-employed. As a private person you may not use it according to its terms.',
          `It is an intermediary from the Netherlands that sends questions to data centers in the EU. Through it Fitsune asks Claude Sonnet 5.5. A question costs at most ${usd(QUESTION_NANO)}, which already includes the fee of up to 15% for buying credit. On top come VAT and extras that you switch on in your account at EUrouter, for example hiding personal data. Fitsune does not see those.`,
          SHOWN_ONCE.en,
        ];
      },
      steps: [
        'Create an account for your company at EUrouter and buy credit.',
        'Create a key just for Fitsune and set a limit for it. This is a second brake beside the one of Fitsune. It begins with “eur_”. Fitsune does not take one for administration (“eur_mgmt_”).',
        'Choose EUrouter here and enter it. Fitsune checks it and compares the price of the model, which costs nothing.',
      ],
      console: { text: 'Open EUrouter', href: 'https://www.eurouter.ai/dashboard' },
      plan: {
        title: 'Does my subscription elsewhere pay for this?',
        points: [
          'No. You need credit at EUrouter itself.',
          'EUrouter charges in euros. Fitsune calculates in US dollars, like the price list. If EUrouter does not give the cost of an answer in US dollars, Fitsune counts the most it could have cost.',
        ],
      },
      sources: [
        { text: 'Prices and fees', href: 'https://www.eurouter.ai/pricing' },
        { text: 'Credit', href: 'https://www.eurouter.ai/docs/concepts/credits' },
      ],
      terms: { text: 'Terms of EUrouter', href: 'https://www.eurouter.ai/legal/terms' },
      alone: 'You can use a key from EUrouter only for your own questions. Its terms forbid passing the access on without written permission.',
    },
  },
});

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

const TEXTS = texts({
  de: {
    factsFrom: '29.12.2026',
    paysNot: 'Ein Abo ist kein Schlüssel: ChatGPT Plus und GitHub Copilot bezahlen hier nichts. Bei Claude Max und ChatGPT Pro ist Guthaben für Schlüssel dabei, das du erst freischalten musst. Wie das geht, steht unten beim Anbieter.',
    sharing: (provider: string) => [
      'Du teilst nie den Schlüssel, nur das Recht, über Fitsune damit zu fragen. Niemand sieht ihn.',
      `Eine Frage kostet dich höchstens ${usd(QUESTION_NANO)}. Alle Freigaben zusammen kosten im Monat nie mehr als dein Betrag. Sind 80 % davon verbraucht oder reicht der Rest für keine Frage mehr, sagt Fitsune es dir auf dieser Seite. Unter ${usd(5 * QUESTION_NANO)} kommt nur der zweite Hinweis.`,
      'Die Zahl der Fragen gilt je Person im Monat. Als eine Person zählen alle Charaktere, die in Fitsune zu einem Konto gehören. Wer sich mit mehreren getrennten Konten anmeldet, hat mehrmals so viele Fragen. Fest ist nur dein Betrag in US-Dollar.',
      'Bei einer Corporation oder Allianz darf jedes Mitglied so viele Fragen stellen. Eine einzelne Person kannst du nicht ausschließen.',
      'Gelten mehrere deiner Freigaben für jemanden, zählt nur die engste: zuerst die für den Charakter, dann die für die Corporation, dann die für die Allianz.',
      'Du siehst hier, für welche Charaktere wie viele Fragen gestellt wurden und was sie gekostet haben. Es ist immer der Charakter, für den deine Freigabe gilt, auch wenn der Spieler mit einem anderen angemeldet war. Den Text zeigt Fitsune dir nie.',
      `Die Fragen laufen aber über dein Konto bei ${provider}. Je nach deinen Einstellungen kannst du sie dort womöglich sehen. Das sagt Fitsune jedem, der über dich fragt.`,
      'Wer über dich fragt, sieht den Namen des Charakters, mit dem du die Freigabe erteilt hast, auch wenn er nicht mehr in deinem Konto ist. Deine anderen Charaktere sieht er nie. Gibst du mit mehreren Charakteren frei, kann jemand, für den mehrere dieser Freigaben gelten, merken, dass sie zusammengehören.',
      'Entziehen gilt ab der nächsten Frage. Eine laufende wird noch fertig und bezahlt. Andere Freigaben von dir gelten weiter, auch für dieselbe Person.',
      'Verlässt jemand die Corporation oder Allianz, endet sein Recht von selbst, sobald Fitsune es von EVE erfährt. Das dauert bis zu 2 Stunden, und bis zu 4 Stunden, wenn EVE nicht antwortet. Schneller geht es nur, wenn du die ganze Freigabe entziehst.',
      'Für eine Freigabe darf niemand Geld oder ISK nehmen.',
    ],
  },
  en: {
    factsFrom: '29 December 2026',
    paysNot: 'A subscription is not a key: ChatGPT Plus and GitHub Copilot pay for nothing here. Claude Max and ChatGPT Pro include credit for keys, which you have to activate first. How that works is written below at the provider.',
    sharing: (provider) => [
      'You never share the key, only the right to ask with it through Fitsune. Nobody sees it.',
      `A question costs you at most ${usd(QUESTION_NANO)}. All shares together never cost more per month than your amount. When 80% of it is used up or the rest is not enough for another question, Fitsune tells you on this page. Below ${usd(5 * QUESTION_NANO)} only the second notice comes.`,
      'The number of questions is per person per month. All characters that belong to one account in Fitsune count as one person. Whoever logs in with several separate accounts has several times as many questions. Only your amount in US dollars is fixed.',
      'With a corporation or alliance, every member may ask this many questions. You cannot exclude a single person.',
      'If several of your shares apply to somebody, only the narrowest counts: first the one for the character, then the one for the corporation, then the one for the alliance.',
      'Here you see for which characters how many questions were asked and what they cost. It is always the character your share is for, even if the player was logged in with another one. Fitsune never shows you the text.',
      `But the questions go through your account at ${provider}. Depending on your settings, you may be able to see them there. Fitsune tells this to everybody who asks through you.`,
      'Whoever asks through you sees the name of the character you gave the share with, even if it is no longer in your account. They never see your other characters. If you share with several characters, somebody to whom several of these shares apply can notice that they belong together.',
      'Revoking applies from the next question on. One that is already running will still be finished and paid for. Other shares of yours stay valid, also for the same person.',
      'If somebody leaves the corporation or alliance, their right ends by itself as soon as Fitsune learns of it from EVE. That takes up to 2 hours, and up to 4 hours if EVE does not answer. It only goes faster if you revoke the whole share.',
      'Nobody may take money or ISK for a share.',
    ],
  },
});
/** What somebody has to know before sharing. `provider`: its name. */
export const sharing = (provider: string) => TEXTS.sharing(provider);

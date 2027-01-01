import { texts } from '../i18n.ts';
import type { ProviderId } from './explain.ts';

/** Counts up whenever what CONSENT or KEEPS says changes: then every player is asked again before the next question. All languages say the same, so a consent holds for all of them. */
export const CONSENT_VERSION = 4;

/** What a player agrees to before the first question to a provider, with what `KEEPS` says about it. */
export const CONSENT = texts({
  de: {
    goes: [
      'deine Frage und was du davor in diesem Gespräch geschrieben und bekommen hast',
      'Teile und Werte der Fits, um die es geht',
      'die Implantate, mit denen gerechnet wird: die dein Charakter trägt, oder die des Jump Clones, den du wählst. Ohne den Namen des Charakters',
      'welche Skills dafür fehlen',
      'Preise und zu welchen Teilen du Bestand hast',
      'System oder Region aus deiner Frage',
    ],
    never: [
      'Name und ID deines Charakters, deiner Corporation und deiner Allianz',
      'deine Skill-Liste und deine Besitzliste',
      'wo dein Besitz liegt und wie Strukturen heißen',
      'Zugänge zu EVE und deine IP-Adresse',
    ],
    there: [
      'Fitsune speichert deine Fragen und die Antworten höchstens 90 Tage, dazu den Fit von der Werkbank und welche Implantate du gewählt hast. Mit deinem Konto wird das alles sofort gelöscht.',
      'Bezahlt jemand anders deine Frage, läuft sie über sein Konto beim Anbieter, mit dem, was davor im Gespräch steht. Je nach seinen Einstellungen kann er sie dort womöglich sehen.',
      'Fitsune zeigt ihm den Charakter, für den seine Freigabe gilt, wie viele Fragen es waren und was sie gekostet haben. Deine anderen Charaktere und den Text zeigt es ihm nie.',
      'Diese beiden Zahlen bleiben bis zum Monatsende, auch ohne Konto. Sonst gäbe es mit einem neuen Konto neue Fragen.',
    ],
  },
  en: {
    goes: [
      'your question and what you have written and received before in this conversation',
      'parts and values of the fits it is about',
      'the implants used in the calculation: those your character wears, or those of the jump clone you choose. Without the name of the character',
      'which skills are missing for it',
      'prices and for which parts you have stock',
      'system or region from your question',
    ],
    never: [
      'name and ID of your character, your corporation and your alliance',
      'your list of skills and your list of assets',
      'where your assets are and what structures are called',
      'your access to EVE and your IP address',
    ],
    there: [
      'Fitsune stores your questions and the answers for at most 90 days, along with the fit from the workbench and which implants you have chosen. All of it is deleted at once with your account.',
      'If somebody else pays for your question, it goes through their account at the provider, with what comes before it in the conversation. Depending on their settings, they may be able to see it there.',
      'Fitsune shows them the character their share is for, how many questions there were and what they cost. It never shows them your other characters or the text.',
      'These two numbers stay until the end of the month, even without an account. Otherwise a new account would give new questions.',
    ],
  },
});

/** Who the provider is, where, what it keeps for how long, and whether it trains on it. Read on 29.12.2026, sources in explain.ts and in the report of the task. */
export const KEEPS = texts<Record<ProviderId, string[]>>({
  de: {
    anthropic: [
      'Der Anbieter ist Anthropic aus den USA. Er löscht Fragen und Antworten in der Regel nach 30 Tagen, von seinen Sicherheitsfiltern markierte erst nach bis zu 2 Jahren.',
      'Für das Training verwendet er sie nicht, außer der Besitzer des Schlüssels erlaubt es ihm ausdrücklich.',
    ],
    openai: [
      'Der Anbieter ist OpenAI aus den USA. Er behält Fragen und Antworten in der Regel bis zu 30 Tage, um Missbrauch zu erkennen, und länger nur, wenn ein Gesetz es verlangt.',
      'Für das Training verwendet er sie nicht, außer der Besitzer des Schlüssels erlaubt es ihm ausdrücklich.',
    ],
    openrouter: [
      'Der Anbieter ist OpenRouter aus den USA. Er gibt deine Frage an eine Firma weiter, bei der das Modell läuft, zum Beispiel Microsoft, Google, Amazon oder OpenAI.',
      'Fitsune verlangt bei jeder Frage eine Firma, die nach den Angaben von OpenRouter nichts speichert und nicht damit trainiert. Je nach Einstellungen des Kontos dürfen sie und OpenRouter Fragen trotzdem behalten, aber nur gegen Missbrauch.',
      'Sonst speichert OpenRouter den Text nur, wenn der Besitzer des Schlüssels es einschaltet oder wenn ein Filter darin Kindesmissbrauch vermutet. Dann können Menschen ihn prüfen und Behörden melden.',
      'Von einem kleinen Teil der Fragen hält OpenRouter das Thema fest, ohne Verbindung zum Konto, außer der Besitzer des Schlüssels erlaubt OpenRouter mehr. Wann gefragt wurde, mit welchem Modell und was es gekostet hat, speichert es.',
    ],
    eurouter: [
      'Der Anbieter ist EUrouter aus den Niederlanden. Er gibt deine Frage an ein Rechenzentrum in der EU weiter, bei dem das Modell läuft, zurzeit an Amazon.',
      'Fitsune verlangt bei jeder Frage eine Firma, die nach den Angaben von EUrouter nichts speichert und nicht damit trainiert.',
      'EUrouter selbst speichert den Text nicht. Wann gefragt wurde, mit welchem Modell und was es gekostet hat, behält es in der Regel 12 Monate.',
    ],
  },
  en: {
    anthropic: [
      'The provider is Anthropic from the USA. It usually deletes questions and answers after 30 days, those flagged by its safety filters only after up to 2 years.',
      'It does not use them for training, unless the owner of the key explicitly allows it.',
    ],
    openai: [
      'The provider is OpenAI from the USA. It usually keeps questions and answers for up to 30 days to detect abuse, and longer only if a law requires it.',
      'It does not use them for training, unless the owner of the key explicitly allows it.',
    ],
    openrouter: [
      'The provider is OpenRouter from the USA. It passes your question on to a company that runs the model, for example Microsoft, Google, Amazon or OpenAI.',
      'With every question Fitsune demands a company that, according to OpenRouter, stores nothing and does not train with it. Depending on the settings of the account, that company and OpenRouter may still keep questions, but only against abuse.',
      'Otherwise OpenRouter stores the text only if the owner of the key switches this on or if a filter suspects child abuse in it. Then people can review it and report it to authorities.',
      'For a small part of the questions OpenRouter records the topic, without a link to the account, unless the owner of the key allows OpenRouter more. It stores when a question was asked, with which model and what it cost.',
    ],
    eurouter: [
      'The provider is EUrouter from the Netherlands. It passes your question on to a data center in the EU that runs the model, currently to Amazon.',
      'With every question Fitsune demands a company that, according to EUrouter, stores nothing and does not train with it.',
      'EUrouter itself does not store the text. It usually keeps for 12 months when a question was asked, with which model and what it cost.',
    ],
  },
});

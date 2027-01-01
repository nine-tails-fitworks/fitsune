# Die KI einrichten und freigeben

*[English](ki-einrichten.en.md)*

Für dich als Besitzer. Danach fragst du den Berater mit deinem Schlüssel und entscheidest, wer es noch darf. Die Angaben zu den Anbietern sind vom 29.12.2026.

## Vorweg

- Ein Abo ist kein Schlüssel. ChatGPT Plus und GitHub Copilot bezahlen hier nichts. Bei Claude Max und ChatGPT Pro ist Guthaben für Schlüssel dabei, das du erst freischalten musst.
- Den Schlüssel gibst du **niemandem**, auch keiner KI im Chat. Er steht nur in der Datei `.env`.
- Eine Frage kostet höchstens 0,50 US-Dollar, bei jedem Anbieter. Eine Nachfrage in einem Gespräch zählt und kostet wie jede Frage. Mit ihr geht auch das an die KI, was davor im Gespräch steht. Mehr als 30 Fragen in der Stunde und 100 am Tag kann niemand stellen. Dazu kommen können die Mehrwertsteuer und Extras, die du in deinem Konto bei EUrouter einschaltest.

## Welcher Anbieter?

Du brauchst nur einen. Fitsune erkennt ihn am Anfang des Schlüssels.

| Anbieter | Schlüssel | Modell, wenn du keines wählst | Für andere freigeben |
|---|---|---|---|
| Anthropic | `sk-ant-…` | Claude Opus 5.6 | ja |
| OpenAI | `sk-…` | GPT-6.2 Sol | ja |
| OpenRouter, ein Vermittler, ab 18 | `sk-or-v1-…` | GPT-6.2 Sol | geht, aber ob es erlaubt ist, ist nicht klar: Seine Bedingungen verbieten, den Zugang weiterzuverkaufen |
| EUrouter, ein Vermittler in der EU, **nur für Firmen** | `eur_…` | Claude Sonnet 5.5 | nein, seine Bedingungen verbieten es |

Andere Spieler können auf der Seite „KI-Freigaben“ einen Schlüssel von jedem der vier eintragen. Freigeben können sie nur einen von Anthropic. Mit ihren Schlüsseln fragt Fitsune immer das Modell aus der Tabelle, auch wenn du in `AI_MODEL` ein anderes einträgst: Das gilt nur für deinen Schlüssel.

Die Schritte 1 und 2 gelten für Anthropic. Für die anderen:

- **OpenAI:** Öffne die [API-Plattform](https://platform.openai.com/api-keys), lege ein Projekt nur für Fitsune mit Ausgabenlimit an, kaufe Guthaben und erzeuge darin einen Schlüssel. Lass die Region des Projekts bei „Global“: Mit Schlüsseln aus einem Projekt für Europa oder eine andere [Region](https://developers.openai.com/api/docs/guides/data-residency) kann Fitsune nicht fragen. ChatGPT Pro enthält Guthaben dafür: 100, 200 oder 500 US-Dollar im Monat, je nach Abo. Schalte es in ChatGPT unter „Settings“ und „Billing“ für die Organisation frei, in der du den Schlüssel erzeugst. Sie muss dir gehören, unter derselben E-Mail-Adresse wie ChatGPT, und das Abo muss 7 Tage alt sein. Im ersten Monat bekommst du nur den Teil für die restlichen Tage. Quellen: [Guthaben für die API](https://developers.openai.com/api/docs/guides/chatgpt-api-credits), [wer es bekommt](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)
- **OpenRouter:** Kaufe [Guthaben](https://openrouter.ai/settings/credits) und erzeuge einen [Schlüssel](https://openrouter.ai/settings/keys) mit Limit. Die Gebühr ist 5,5 %, mindestens 0,80 US-Dollar. Die 5,5 % rechnet Fitsune mit. Kaufst du weniger als etwa 15 US-Dollar auf einmal, zahlst du mehr. Quelle: [häufige Fragen](https://openrouter.ai/docs/faq)
- **EUrouter:** Kaufe im [Konto deiner Firma](https://www.eurouter.ai/dashboard) Guthaben und erzeuge einen Schlüssel mit Limit, keinen für die Verwaltung. Die Gebühr von bis zu 15 % rechnet Fitsune mit. Extras, die du dort einschaltest, zum Beispiel das Verbergen persönlicher Daten, kosten zusätzlich, und Fitsune sieht sie nicht. Quelle: [Preise](https://www.eurouter.ai/pricing)

Bei OpenRouter und EUrouter vergleicht Fitsune die Preisliste, bevor es fragt. Ist das Modell teurer geworden, fragt es nicht mehr, bis Fitsune den neuen Preis kennt.


## 1. Anthropic mit einem Max-Abo: das Guthaben verknüpfen

Claude Max enthält 100 US-Dollar Guthaben für die API im Monat, Ultra 200, Pro keines. Ohne ein solches Abo überspringst du diesen Schritt und kaufst Guthaben in der Claude Console.

1. Öffne claude.ai und dort „Settings“, dann „Billing“.
2. Verknüpfe das Guthaben mit einer Organisation der Claude Console. **Wähle sie mit Bedacht:** Ändern kann das nur der Support.
3. Was du nicht verbrauchst, verfällt am Ende des Abrechnungszeitraums.
4. Ohne gekauftes Guthaben und ohne automatisches Aufladen hört die KI einfach auf, wenn es leer ist.

Quelle: [Guthaben für die API](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)

## 2. Den Schlüssel bei Anthropic erzeugen

1. Öffne die Claude Console, bei einem Max-Abo in der Organisation aus Schritt 1.
2. Lege einen Workspace nur für Fitsune an und setze ein Ausgabenlimit. Es ist die zweite Bremse neben der von Fitsune.
3. Erzeuge darin einen Schlüssel. Er beginnt mit `sk-ant-`.

## 3. In `.env` eintragen

| Zeile | Was hinein muss |
|---|---|
| `AI_API_KEY=` | der Schlüssel. Steht er schon bei `ANTHROPIC_API_KEY=`, lass ihn dort. Beide zugleich gehen nicht |
| `AI_MONTHLY_USD=20` | so viele US-Dollar im Monat bezahlst du höchstens, für dich und alle anderen zusammen |
| `OWNER_CHARACTER_ID=` | die ID deines Charakters in EVE. Suche ihn auf [zKillboard](https://zkillboard.com): Die Zahl in der Adresse seiner Seite ist die ID. Ohne sie bezahlt der Schlüssel für niemanden |

Starte Fitsune neu und melde dich mit diesem Charakter an. In Containern startest du es mit `docker compose up -d`, denn `docker compose restart` liest `.env` nicht neu.

## 4. Freigeben

1. Öffne „Konto“ und dort „Eigener Schlüssel und KI-Freigaben“. Nur du siehst den Teil „Schlüssel des Betreibers“.
2. Gib den genauen Namen ein. Fitsune zeigt, was EVE dazu findet: Charakter, Corporation oder Allianz.
3. Wähle, wie viele Fragen jede Person im Monat stellen darf, und drücke „Freigeben“. Als eine Person zählen alle Charaktere in einem Fitsune-Konto. Wer mehrere Konten hat, hat mehrmals so viele Fragen. Fest ist nur der Betrag in US-Dollar. Sind 80 % davon verbraucht oder reicht der Rest für keine Frage mehr, siehst du einen Hinweis in Fitsune. Unter 2,50 US-Dollar kommt nur der zweite. Erhöhst du `AI_MONTHLY_USD` mitten im Monat, kommt ein Hinweis, den du schon hattest, erst im nächsten Monat wieder.
4. Entziehen braucht zwei Klicks und gilt ab der nächsten Frage. Andere Freigaben gelten weiter, auch für dieselbe Person.
5. Wer die Corporation oder Allianz verlässt, kann noch bis zu 2 Stunden fragen, und bis zu 4 Stunden, wenn EVE nicht antwortet.

Gib einen Charakter erst frei, wenn er in einem Konto bei Fitsune ist. Sonst gilt die Freigabe für den, der sich als Erster mit ihm anmeldet, nach einem Verkauf also für den Käufer.

Du siehst, für welche Charaktere wie viele Fragen gestellt wurden und was sie gekostet haben, aber nie den Text. Es ist immer der Charakter, für den deine Freigabe gilt, nie ein anderer desselben Spielers. Die Fragen laufen über dein Konto beim Anbieter. Je nach Einstellungen sind sie dort womöglich zu sehen, und Fitsune sagt das jedem vorher.

Für eine Freigabe darf niemand Geld oder ISK nehmen: Weiterverkaufen verbieten die Bedingungen von [Anthropic](https://www.anthropic.com/legal/commercial-terms), [OpenAI](https://openai.com/policies/services-agreement/) und [OpenRouter](https://openrouter.ai/terms).

Wechselst du den Anbieter, fragt Fitsune jeden Spieler vor seiner nächsten Frage neu, ob er zustimmt, auch mitten in einem Gespräch. Deine Freigaben bleiben, ruhen aber, solange der Schlüssel von EUrouter ist.

## Offen bis zur Veröffentlichung

Ob auch andere Spieler ihren eigenen Schlüssel so für andere freigeben dürfen, steht in den Bedingungen nicht eindeutig. Das wird vorher geprüft.

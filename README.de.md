# <img src="static/favicon.svg" alt="" width="36" height="36"> Fitsune

[English](README.md)

Werkstatt für EVE-Online-Fittings im Browser. Du kannst sie selbst starten, für dich allein oder für deine Corp: [so geht es](docs/betrieb/README.md). Fertige Pakete liegen bei den [Veröffentlichungen](https://github.com/nine-tails-fitworks/fitsune/releases). Die Oberfläche gibt es auf Deutsch und Englisch. Das geht schon:

- Fits bauen und die Werte sofort sehen, mit den Slots als Ring um das Schiff oder als Liste
- Munition vergleichen, gegen ein Ziel und auf einen Abstand
- zwei gespeicherte Fits vergleichen
- sehen, was ein Fit kostet und wo es alles gibt: in den Handelszentren, an eigenen Stationen und in Spielerstrukturen
- Einkaufslisten aus Fits und Text, mit Einkaufsplan samt Transport und dem Text für den Mehrfachkauf im Spiel
- den eigenen Bestand abziehen, Alternativen für fehlende Teile finden und alle Lücken auf einmal füllen
- bei zu viel CPU oder Powergrid die Implantate finden, die es lösen
- mehrere Fits als Flotte zusammenrechnen, mit Boosts und Fernreparatur
- Gruppen für die eigene Corp, die Allianz und Freunde; wer eine Corp-Gruppe leitet, sagt EVE
- Doktrinen mit Rollen, Alternativen und Versionen; jeder sieht, was ihm dafür fehlt, und FCs sehen nur, was jemand selbst freigibt
- eine Bibliothek mit Fits aus echten Verlusten, auf Wunsch gerechnet mit den eigenen Skills (die ersten 500 Treffer) und verglichen mit dem eigenen Bestand; zu einer Region oder Abyss-Stufe auch, was die Ratten dort machen
- den Berater fragen: eine KI sucht und baut Fits oder baut den Fit auf der Werkbank um, und Fitsune rechnet jede Zahl nach
- mit EVE anmelden, mehrere Charaktere verknüpfen, mit eigenen Skills und Implantaten rechnen
- Fits aus dem Spiel holen und nach einer Bestätigung hineinschreiben
- EFT, DNA und esf/1 lesen und kopieren

Ohne Anmeldung geht alles auf der Werkbank außer Speichern, eigenen Skills, eigenen Handelsplätzen und Bestand, und die Suche in der Bibliothek (`/bibliothek`). Einkaufslisten, Gruppen und Doktrinen brauchen eine Anmeldung. Gruppen, Doktrinen, Bibliothek und Berater sind bisher vor allem gegen Attrappen geprüft.

## Starten

Welcher Weg zu dir passt, vom eigenen Rechner bis zum Server, steht in [docs/betrieb](docs/betrieb/README.md). Hier geht es um den Start zum Entwickeln.

Benötigt Node 24.2 oder neuer.

```bash
npm ci
npm run dev
```

Danach <http://localhost:5173> öffnen, beenden mit Strg+C. Beim ersten Start entstehen `.env` mit zufälligen lokalen Geheimnissen, eine Datenbank und, falls noch keine da sind, die Spieldaten aus dem installierten Paket.

Ohne `EVE_CLIENT_ID` in `.env` läuft eine EVE-Attrappe mit acht erfundenen Charakteren. Für das echte EVE siehe [docs/eve-app-einrichten.md](docs/eve-app-einrichten.md). `.env` gibst du niemandem.

Das echte EVE und die Attrappe haben je eine eigene Datenbank, `data/postgres` und `data/postgres-attrappe`, mit demselben Passwort aus `.env`. Beim Wechsel ist nichts zu löschen.

**Lokale Datenbank zurücksetzen:** `npm run dev` beenden, den Ordner `data/postgres` (oder `data/postgres-attrappe`) löschen, neu starten. Konten und Fits darin sind dann weg. Die Zeile `DATABASE_URL` in `.env` bleibt, wie sie ist.

## Sicherung

Solange `npm run dev` oder `npm start` läuft, sichert Fitsune seine Datenbank von selbst: einmal am Tag und vor jedem Umbau der Datenbank. Die Dateien liegen in `data/sicherung`. Fitsune prüft jede nach dem Schreiben und hebt die der letzten 7 Tage auf, dann je Woche eine, dazu die letzten 3 vor einem Umbau. Ältere als 4 Wochen löscht es, aber erst, wenn eine gute neuere seit mindestens einer Woche da ist. So bleiben die alten auch nach einer langen Pause liegen. Fängst du mit einer neuen, leeren Datenbank an, hast du mindestens eine Woche, um eine alte zurückzuspielen. Solange es kein Konto gibt, sichert Fitsune nicht von selbst und löscht auch keine alten Sicherungen: Wer das letzte Konto löscht, steht noch in ihnen, bis sich wieder jemand anmeldet und danach eine gute Sicherung eine Woche alt ist. Wer das nicht will, löscht die Dateien von Hand.

| Befehl | Zweck |
|---|---|
| `npm run backup` | jetzt sichern, braucht ein laufendes `npm run dev` |
| `npm run backup:list` | alle Sicherungen zeigen und prüfen |
| `npm run backup:restore -- <Datei>` | eine Sicherung zurückspielen, `npm run dev` muss dafür beendet sein |

**Auf einen USB-Stick gehören zwei Dinge:** der Ordner `data/sicherung` und die Datei `.env`. In den Sicherungen steht `.env` nie. Mit `BACKUP_DIR=E:\Fitsune` in `.env` (ohne Anführungszeichen) sichert Fitsune gleich auf den Stick. Steckt er gerade nicht, landet die Sicherung in `data/sicherung`, und im Terminal steht ein Hinweis. `.env` kopierst du immer selbst. Wer den Stick hat, kann deine Fits lesen und mit `.env` auch deine EVE-Anmeldung benutzen, also pass gut auf ihn auf.

**Zurückspielen, Schritt für Schritt:**

1. `npm run dev` mit Strg+C beenden.
2. Nur auf einem neuen Rechner: Fitsune holen, `npm ci` ausführen und die alte `.env` in den Ordner von Fitsune legen. Tu das immer vor dem Zurückspielen, nicht danach: Das Passwort der Datenbank steht darin. Hast du sie nicht mehr, geht es auch ohne, siehe unten.
3. `npm run backup:list` zeigt die Sicherungen. Liegt deine auf einem Stick, nimm ihren ganzen Pfad, bei Leerzeichen in Anführungszeichen.
4. `npm run backup:restore -- <Datei>` ausführen und warten, bis „Fertig“ da steht.
5. Lesen, was darunter steht. Fehlt etwas in `.env`, sagt es die Ausgabe dort.
6. `npm run dev` starten und neu anmelden.

Die bisherige Datenbank wird dabei nicht überschrieben. Sie liegt danach in einem Ordner daneben, `data/postgres-alt-` mit Datum, und die Ausgabe nennt ihn. Bricht etwas ab, bleibt alles, wie es war, und du startest das Zurückspielen noch einmal.

Fits, Listen, Gruppen, Doktrinen, Fragen an den Berater und Einstellungen sind dann wieder auf dem Stand der Sicherung. Auch ein Konto, das seitdem gelöscht wurde, ist wieder da. Skills, Bestand, Preise und die Bibliothek holt Fitsune neu. Eine Einladung, die seitdem benutzt wurde, und ein Link auf einen Fit, den du seitdem gelöscht hast, gelten wieder bis zu ihrem Ablauf. Was der Berater seit der Sicherung gekostet hat, zählt nicht mehr mit: `AI_MONTHLY_USD` kann in diesem Monat um so viel überschritten werden.

**Ohne die alte `.env`** kommen die Fits auch zurück. Bevor du sie siehst, musst du in der neuen `.env` die Zeilen `EVE_CLIENT_ID`, `EVE_CLIENT_SECRET` und `ESI_CONTACT` ausfüllen, wie in [docs/eve-app-einrichten.md](docs/eve-app-einrichten.md) beschrieben. Vorher zeigt Fitsune nur die EVE-Attrappe mit ihrer eigenen Datenbank. Danach meldest du jeden Charakter bei EVE neu an und trägst einen eigenen Schlüssel für den Berater neu ein. Findest du die alte `.env` später doch, hebe die neue unter einem anderen Namen auf, lege die alte in den Ordner und spiele die Sicherung noch einmal zurück. Was du nach dem ersten Zurückspielen gemacht hast, ist dann nicht dabei: Es liegt nur noch im Ordner `data/postgres-alt-…`, und dessen Passwort steht in der `.env`, die du aufgehoben hast.

Zurückspielen geht nur in die Datenbank, die Fitsune selbst anlegt, nicht in eine eigene aus `DATABASE_URL`.

## Benutzen

```bash
npm run fit -- mein-fit.eft
npm run fit -- mein-fit.eft --skills 3 --target cruiserAb
npm run fit -- mein-fit.eft --json
```

`-` statt eines Dateinamens liest den Fit von der Standardeingabe. Gelesen werden EFT, DNA, esf/1, ESI-Fittings und ESI-Killmails.

Ziele: `frigate`, `frigateAb`, `cruiser`, `cruiserAb`, `battleship`, `battleshipAb`. „Ab“ heißt mit Afterburner in Bewegung.

| Befehl | Zweck |
|---|---|
| `npm start` | Fitsune für dich allein, mit dem echten EVE, siehe [docs/betrieb](docs/betrieb/a-eigener-rechner.md) |
| `npm run build`, `npm run web` | die App bauen und nur den Webserver starten |
| `node tools/try-containers.ts docker` | baut das Containerbild und probiert die Container aus, auch mit `podman` |
| `npm test` | alle Tests außer denen im Browser, auch der Vergleich mit Pyfa |
| `npm run test:browser` | Tests im Browser, braucht Microsoft Edge und mit `-- --workers=1` etwa 12 Minuten |
| `npm run typecheck` | Typprüfung |
| `npm run worker` | Hintergrundprozess: holt neue Spieldaten, sobald sie 7 Tage alt sind, füllt die Fit-Bibliothek und löscht alte Daten |
| `npm run sde:update` | die neuesten Spieldaten holen, die mindestens 7 Tage alt sind, prüfen und umschalten |
| `npm run sde:rollback` | zum vorigen Datenstand zurück |
| `npm run sde:status` | aktueller Datenstand |
| `npm run db:migrate` | Datenbank auf den neuesten Stand bringen (`npm run dev` tut das selbst) |
| `npm run tokens:rotate` | Schlüssel wechseln, siehe `.env.example` |
| `npm run owner:confirm` | bestätigt nach einem Umzug auf ein anderes EVE-Konto, dass der Charakter aus `OWNER_CHARACTER_ID` noch dir gehört, siehe „Berater“ |
| `npm run ai:trial -- --bezahlen` | stellt der echten KI zehn feste Fragen und zeigt Kosten, Dauer und Antworten, kostet höchstens 5 US-Dollar |
| `npm run sso:facts -- "Name"` | nachsehen, wie sich EVE beim Login verhält |

`worker`, `db:migrate`, `tokens:rotate`, `owner:confirm`, `ai:trial` und `sso:facts` brauchen die laufende Datenbank, also ein laufendes `npm run dev`. `worker` braucht außerdem die echten EVE-Angaben in `.env`. Die Bibliothek füllt er nur, wenn dort auch `ZKILL_CONTACT` steht, sonst fragt Fitsune zKillboard nie und EVE nicht nach den Durchschnittspreisen, mit denen die Bibliothek schätzt. Von selbst lädt er nur den letzten ganzen Tag, 7 oder 30 Tage auf Wunsch über einen Knopf auf der Seite. Fits aus Videobeschreibungen liest er nur mit `YOUTUBE_API_KEY`. Mit der EVE-Attrappe füllt `npm run dev -- --bibliothek` die Bibliothek einmal mit erfundenen Verlusten.

Systeme, Regionen und Fraktionen stehen in `src/lib/server/library/universe.json`. `node tools/universe.ts` baut die Datei aus der öffentlichen EVE-Schnittstelle neu. Das dauert über eine halbe Stunde, ist nur nach neuen Systemen in EVE nötig und lässt sich jederzeit abbrechen und fortsetzen.

Wie genau die Werte sind, steht in [docs/accuracy.md](docs/accuracy.md).

## Berater

Die Seite `/berater` fragt eine KI von Anthropic, OpenAI, OpenRouter oder EUrouter. Was du dafür in `.env` einträgst:

| Einstellung | Zweck |
|---|---|
| `AI_API_KEY` | dein Schlüssel, am besten einer nur für Fitsune mit Ausgabenlimit. Den Anbieter erkennt Fitsune am Anfang des Schlüssels |
| `ANTHROPIC_API_KEY` | der alte Name dafür, nur für Anthropic. Er gilt weiter, aber nicht beide zugleich |
| `AI_MONTHLY_USD` | so viele US-Dollar im Monat bezahlt dieser Schlüssel für dich und alle, für die du ihn freigibst, zusammen, leer oder 0 heißt keine Frage |
| `OWNER_CHARACTER_ID` | die ID deines Charakters in EVE, die Zahl in der Adresse seiner Seite auf zKillboard: Wer ihn in Fitsune hat, ist der Besitzer und fragt mit diesem Schlüssel. Leer heißt, der Schlüssel bezahlt für niemanden. Verkaufst du ihn, siehe unten |
| `AI_MODEL` | das Modell für deinen Schlüssel, nicht für die der Spieler, leer heißt das starke deines Anbieters, bei Anthropic `claude-opus-5-6`. Alle stehen in `.env.example` |

Der Schlüssel bezahlt nur für den Besitzer und für alle, für die er ihn freigibt. Freie Fragen für jeden gibt es nicht. Auf der Seite „KI-Freigaben“ (`/konto/ki`) gibst du ihn für Charaktere, Corporations und Allianzen frei. Einer von EUrouter bezahlt nur deine eigenen Fragen. Dort kann auch jeder Spieler einen eigenen Schlüssel von jedem der vier eintragen, freigeben aber nur einen von Anthropic. Schritt für Schritt, auch mit dem Guthaben eines Abos: [docs/ki-einrichten.md](docs/ki-einrichten.md). Eine Frage kostet höchstens 0,50 US-Dollar, eine Nachfrage im selben Gespräch ist eine neue Frage. Ohne Schlüssel startet `npm run dev` eine KI-Attrappe, und auf einem Server erklärt die Seite nur den eigenen Schlüssel. Alles andere geht ohne den Berater. Fragen und Antworten löscht der Worker nach 90 Tagen.

Fitsune merkt sich, wem der Charakter aus `OWNER_CHARACTER_ID` gehört, sobald er sich damit anmeldet. Verkaufst du ihn oder ziehst du ihn auf ein anderes EVE-Konto um, ist niemand mehr der Besitzer: Alle Freigaben deines Schlüssels enden, und er bezahlt für niemanden. Der Käufer bekommt nichts. Danach gibt es zwei Wege:

- Trage in `.env` die ID eines anderen Charakters von dir ein und starte Fitsune neu.
- Gehört der Charakter noch dir, melde dich mit ihm an und starte `npm run owner:confirm`. Das macht den zum Besitzer, der den Charakter jetzt in Fitsune hat. Starte es nie nach einem Verkauf.

Eine Sicherung bringt auch KI-Freigaben zurück, die danach beendet wurden. Sieh sie nach dem Zurückspielen durch.

## Von wem

Die EVE-Corporation [Nine Tails Fitworks](https://evewho.com/corporation/98852071) (Kürzel -9T-) entwickelt Fitsune. Willst du danken, schicke ihr im Spiel ISK. Das ist freiwillig und bringt keine Vorteile. Bitte schicke kein echtes Geld.

## Lizenz

Fitsune ist freie Software unter der [GNU Affero General Public License](LICENSE), Version 3 oder neuer. Du darfst es nach ihren Regeln benutzen, ändern und weitergeben.

Betreibst du eine geänderte Fassung, die andere über ein Netz benutzen? Dann musst du ihnen deren Quellcode anbieten. Trage die Adresse deines Quellcodes in [src/lib/source.ts](src/lib/source.ts) ein, dann verlinkt ihn die Seite „Über Fitsune“.

Zusätzliche Erlaubnis nach Abschnitt 7 der GNU AGPL Version 3: Du darfst Fitsune oder eine geänderte Fassung davon mit den Spieldaten von EVE Online verbinden, auch so, wie sie in `@eveshipfit/sde` stecken, und mit den Paketen, die es benutzt, und das Ergebnis weitergeben. Die Lizenz von Fitsune muss für diese Teile nicht gelten, für sie gelten ihre eigenen Bedingungen. Aus deiner Fassung darfst du diese Erlaubnis entfernen. Im Zweifel gilt der englische Text in der [README.md](README.md).

Die Lizenz gilt nur für den Code von Fitsune. Daten, Namen und Bilder aus EVE gehören Fenris Creations und stehen unter deren Entwicklerlizenz. Pakete und Schriften behalten ihre eigenen Lizenzen.

## Rechte

EVE Online und Fenris Creations sowie alle zugehörigen Logos und Bilder sind Marken von Fenris Creations, Reykjavík, früher CCP Games. Hinweis nach der Entwicklerlizenz: © CCP hf. Alle Rechte vorbehalten. „EVE“, „EVE Online“, „CCP“ und alle zugehörigen Logos und Bilder sind Marken oder eingetragene Marken von CCP hf. Fitsune ist ein nicht kommerzielles Projekt von Spielern und steht in keiner Verbindung zu Fenris Creations. Es gilt das [Developer License Agreement](https://developers.eveonline.com/license-agreement).

`@eveshipfit/dogma-engine` und `@eveshipfit/sde-loader` stehen unter der MIT-Lizenz, die Spieldaten in `@eveshipfit/sde` unter der Entwicklerlizenz von Fenris Creations (früher CCP Games, in der Lizenz CCP hf.). Die Schriften Barlow und Barlow Condensed stehen unter der OFL-1.1. `tools/pyfa-ref/reference.py` ist ein Entwicklungswerkzeug unter GPL-3.0-or-later.

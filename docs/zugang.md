# Wer hinein darf

*[English](zugang.en.md)*

Als Betreiber entscheidest du, welche Charaktere, Corporations und Allianzen sich bei deinem Fitsune anmelden dürfen. Betreiber ist, wessen Charakter in `.env` bei `OWNER_CHARACTER_ID` steht. Du findest die Seite unter „Konto“, „Wer hinein darf“. Für alle anderen gibt es sie nicht.

## Zwei Listen

- **Darf hinein** zählt nur, wenn du auf „Nur, wer auf der Liste steht“ umschaltest. Vorgabe ist „Alle“. Vor dem Umschalten zeigt die Seite, wie viele Konten dann draußen wären.
- **Gesperrt** gilt immer. Steht jemand auf beiden Listen, ist er gesperrt.

Jede Liste fasst 500 Einträge. Du kannst bis zu 50 Namen auf einmal suchen und eintragen, einen pro Zeile. Die Notiz siehst nur du.

Ein Konto kann mehrere Charaktere haben. Ist einer davon gesperrt, auch über seine Corporation oder Allianz, ist das ganze Konto gesperrt. Zum Hineinkommen reicht einer, der auf der Liste steht. Du selbst kommst immer hinein.

Ein Eintrag für einen Charakter geht mit, wenn der Charakter verkauft wird: Auf „Darf hinein“ kommt dann der Käufer hinein, auf „Gesperrt“ ist er gesperrt. Entferne den Eintrag, wenn du das nicht willst. Für das Konto des Verkäufers zählt der Charakter nicht mehr, sobald EVE Fitsune den neuen Besitzer nennt. Fitsune fragt danach bei jeder Anmeldung, die von einem anderen Charakter des Kontos abhängt.

Nennt EVE keinen Besitzer mehr, weil die Freigabe des Charakters beendet ist, bleibt es bei Nein: Er sperrt das Konto weiter, wenn er gesperrt ist, und bringt nach spätestens 24 Stunden niemanden mehr hinein. Ist der Spieler zu Unrecht draußen, nimm den Eintrag von der Liste.

## Was passiert

- Eine Änderung gilt sofort. Wer nicht mehr hinein darf, ist beim nächsten Klick abgemeldet. Sein Konto und seine Daten bleiben, bis er sie löscht oder die Frist für unbenutzte Konten abläuft.
- Wer abgelehnt wird, erfährt keinen Grund. Hat er hier noch ein Konto, kann er es auf derselben Seite löschen.
- Bei „Nur, wer auf der Liste steht“ sieht ein Gast nur Startseite, Anmeldung und Rechtliches. Auch geteilte Links gehen dann nur nach der Anmeldung auf.
- Steht eine Corporation oder Allianz auf einer Liste, fragt Fitsune EVE bei jeder Anmeldung und einmal in der Stunde für alle Konten, wo die Charaktere sind. Dafür muss der Worker laufen. EVE gibt eine Änderung bis zu eine Stunde später weiter.
- Antwortet EVE nicht, kommt niemand neu hinein, für den eine Corporation oder Allianz zählt. Wer schon angemeldet ist, bleibt höchstens 24 Stunden drin.
- Trägst du zum ersten Mal eine Corporation oder Allianz ein, während EVE nicht antwortet, sind alle abgemeldet, von denen Fitsune die Corporation nicht kennt. Sie können sich wieder anmelden, sobald EVE antwortet.

## Befehl auf dem Server

Der Befehl geht auch ohne Betreiber in `.env` und hilft, wenn du nicht mehr hineinkommst. Das kann passieren, wenn dein Charakter auf ein anderes EVE-Konto umgezogen ist.

```
npm run access                                  zeigt, was gilt
npm run access -- erlauben Name der Corp        setzt auf die Liste, wer hinein darf
npm run access -- sperren Name --notiz="Grund"  sperrt
npm run access -- entfernen Name                nimmt von der Liste
npm run access -- schliessen --ja               nur noch, wer auf der Liste steht
npm run access -- oeffnen                       alle außer den Gesperrten
```

Läuft Fitsune in Containern, heißt der Befehl `docker compose exec worker node tools/access.ts`, mit denselben Wörtern dahinter.

Heißen ein Charakter und eine Corporation gleich, sag mit `--art=corporation`, wen du meinst. Zeigen, Entfernen und Öffnen gehen auch, wenn EVE nicht antwortet.

App, Worker und Befehl müssen dieselbe `OWNER_CHARACTER_ID` haben. Sonst meldet der Worker dich ab.

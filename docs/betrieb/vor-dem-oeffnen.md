# Checkliste, bevor Fremde hineindürfen

## Geht es?

- [ ] `https://deine-adresse/health` zeigt `"worker":"ok"`.
- [ ] Du kannst dich mit EVE an- und abmelden, auch vom Handy über das Mobilfunknetz.
- [ ] Auf der Seite „Bibliothek“ siehst du die Knöpfe zum Laden. Ein zweites Konto sieht sie nicht.
- [ ] Nach einem Neustart des Servers läuft alles von selbst wieder.

## Ist es dicht?

- [ ] Von einem anderen Netz aus antworten nur 80, 443 und dein SSH: `nmap -Pn deine-adresse`. Auf 5173, 3000 und 5432 antwortet nichts.
- [ ] SSH geht nur mit Schlüssel, nicht mit Passwort. Der Server holt Sicherheitsupdates von selbst.
- [ ] Fitsune läuft mit dem Datenbankbenutzer `fitsune_app`, der keine Tabellen ändern kann. Ohne ihn steht im Protokoll von `migrate` oder `fitsune-umbau` ein Hinweis auf `DATABASE_APP_ROLE`.
- [ ] `.env` gehört nur dir (`chmod 600 .env`). Eine Kopie liegt an einem sicheren Ort.
- [ ] Im Protokoll von Caddy stehen verschiedene gekürzte Adressen und keine Anmeldecodes: `docker compose logs caddy | grep callback`.
- [ ] Du hast entschieden, [wer hinein darf](../zugang.md): alle außer den Gesperrten oder nur, wer auf deiner Liste steht.

## Kommst du nach einem Ausfall zurück?

- [ ] `BACKUP_PUBLIC_KEY` ist gesetzt, und die versiegelten Kopien kommen jeden Tag woanders an.
- [ ] Du hast eine davon auf einem anderen Rechner geöffnet und zurückgespielt.
- [ ] Der private Schlüssel liegt an zwei Orten und auf keinem Server.
- [ ] Ein Wächter von außen meldet sich, wenn du Fitsune zur Probe beendest.

## Bist du bereit dafür?

- [ ] `OPERATOR_NAME` und `OPERATOR_CONTACT` sind ausgefüllt, und du hast die Seite `/datenschutz` gelesen. Sie beschreibt, was Fitsune technisch tut. Ob du mehr brauchst, etwa ein Impressum, hängt von deinem Land ab.
- [ ] Du hast mit deinem Hoster und dem Anbieter des Speichers für die Sicherungen einen Vertrag zur Auftragsverarbeitung, falls du ihn brauchst.
- [ ] Du hältst dich an das Developer License Agreement von EVE: Fitsune darf kein Geld verlangen.
- [ ] Ist ein KI-Schlüssel eingetragen, hat er beim Anbieter ein Ausgabenlimit, und `AI_MONTHLY_USD` ist so klein, dass es dich nicht schmerzt.
- [ ] Du weißt, wer sich kümmert, wenn du im Urlaub bist.

Öffne nicht für alle auf einmal. Eine Woche mit ein paar Leuten aus der Corp findet mehr als jede Liste.

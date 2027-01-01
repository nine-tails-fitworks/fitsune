# Die EVE-Anwendung einrichten und zum ersten Mal echt anmelden

Damit Fitsune beim echten EVE anmelden darf, brauchst du bei CCP eine eigene „Anwendung“. Das dauert ein paar Minuten und kostet nichts.

CCPs Seite ändert sich gelegentlich. Was mit **(unsicher)** markiert ist, weiß ich nicht sicher: Dort kann der Knopf oder das Feld etwas anders heißen.

## Vorweg: was niemand sehen darf

- Das **Client-Secret** (auf CCPs Seite „Secret Key“) und die Datei **`.env`** schickst du **niemandem**: nicht per Mail, nicht per Discord, nicht als Bildschirmfoto und **auch nicht in den Chat mit Claude**.
- Du trägst beides selbst ein. Niemand muss die Werte dafür sehen.
- Auch kopierte Adressen mit `code=` und Tokens gehören nirgendwohin.

## 1. Anwendung anlegen

1. Öffne <https://developers.eveonline.com> und melde dich mit deinem EVE-Konto an.
2. Stimme, falls gefragt, dem Developer License Agreement zu. Lies es vorher; diese Entscheidung triffst nur du.
3. Öffne oben „Applications“ und dort „My Applications“ (<https://developers.eveonline.com/applications>) und klicke auf „Create New Application“ **(unsicher)**.
4. Fülle aus:
   - **Name**: zum Beispiel `Fitsune`
   - **Description**: ein Satz, zum Beispiel `Fitting tool, not affiliated with CCP`
   - **Connection Type** **(unsicher)**: `Authentication & API Access`, also nicht „Authentication Only“
   - **Permissions** / **Scopes**: alle aus der Liste unten
   - **Callback URL**: genau `http://localhost:5173/auth/callback` (mit `http`, ohne Schrägstrich am Ende)

Die 30 Scopes, auch schon für die späteren Teile von Fitsune:

```
esi-skills.read_skills.v1
esi-skills.read_skillqueue.v1
esi-clones.read_clones.v1
esi-clones.read_implants.v1
esi-fittings.read_fittings.v1
esi-fittings.write_fittings.v1
esi-assets.read_assets.v1
esi-assets.read_corporation_assets.v1
esi-universe.read_structures.v1
esi-markets.structure_markets.v1
esi-search.search_structures.v1
esi-contracts.read_character_contracts.v1
esi-contracts.read_corporation_contracts.v1
esi-characters.read_corporation_roles.v1
esi-characters.read_titles.v1
esi-corporations.read_corporation_membership.v1
esi-corporations.read_titles.v1
esi-corporations.read_divisions.v1
esi-corporations.read_structures.v1
esi-characters.read_contacts.v1
esi-corporations.read_contacts.v1
esi-alliances.read_contacts.v1
esi-fleets.read_fleet.v1
esi-location.read_location.v1
esi-location.read_ship_type.v1
esi-location.read_online.v1
esi-killmails.read_killmails.v1
esi-killmails.read_corporation_killmails.v1
esi-ui.open_window.v1
esi-ui.write_waypoint.v1
```

| Wofür | Scopes |
|---|---|
| Skills, Skillqueue, alle Klone mit Implantaten | `skills`, `clones` |
| Fits lesen und ins Spiel speichern | `fittings` |
| Besitz, Verträge und Märkte, auch in Spielerstrukturen | `assets`, `contracts`, `markets`, `universe`, `search` |
| Rollen, Titel, Mitglieder, Hangars und Strukturen der Corp | `read_corporation_roles`, `read_titles`, `corporations` |
| Freunde und Standings | `read_contacts` |
| Flotte, Standort und aktuelles Schiff | `fleets`, `location` |
| Killmails | `killmails` |
| Marktfenster öffnen und Wegpunkt setzen (Einkaufsliste) | `ui` |

Steht auf der Seite auch `publicData`, wähle es als Reserve mit aus. Fitsune fragt nicht danach.

Corp und Allianz eines Charakters sind bei EVE öffentlich, dafür gibt es keinen Scope. Mails, Wallet, Kontakte ändern und Flotte steuern fehlen mit Absicht.

Trage wirklich alle 30 ein: Fitsune fragt bei jeder Anmeldung und jedem Verknüpfen nach allen auf einmal. Fehlt einer in der Anwendung, lehnt EVE die Anmeldung mit `invalid_scope` ab und nennt ihn. Trage ihn nach, warte ein paar Minuten und klicke in Fitsune noch einmal auf „Mit EVE anmelden“. Was du nicht willst, schaltest du danach in Fitsune auf „Crew“ einzeln ab.

5. Speichern. Auf der Seite der Anwendung stehen jetzt **Client ID** und **Secret Key**.

## 2. In `.env` eintragen

1. Falls es im Projektordner noch keine Datei `.env` gibt: einmal `npm run dev` starten und mit Strg+C wieder beenden. Dabei wird sie angelegt.
2. Öffne `.env` mit einem Texteditor und fülle diese drei Zeilen aus, ohne Leerzeichen um das `=`:

```
EVE_CLIENT_ID=
EVE_CLIENT_SECRET=
ESI_CONTACT=
```

- `EVE_CLIENT_ID`: die Client ID
- `EVE_CLIENT_SECRET`: der Secret Key
- `ESI_CONTACT`: wie CCP dich erreichen kann, zum Beispiel deine E-Mail-Adresse. Nur Buchstaben ohne Umlaute. Diese Angabe geht mit jeder Anfrage an CCP.

Die anderen Zeilen lässt du, wie sie sind.

## 3. Die erste echte Sitzung

Geh der Reihe nach vor, dann musst du nichts zweimal machen. Du brauchst drei Charaktere: deinen **Main**, einen **Test-Alt**, der zwischendurch seine Berechtigungen verliert, und einen **zweiten Alt**. Trage die Ergebnisse gleich in die Tabelle ganz unten ein, denn am Ende löschst du das Konto in Fitsune wieder.

### Anmelden und Alts verknüpfen

1. `npm run dev` starten. Im Fenster steht „Angemeldet wird beim echten EVE.“ Hast du vorher mit der EVE-Attrappe probiert, musst du nichts löschen: Das echte EVE hat eine eigene Datenbank.
2. Im Browser (Firefox, Chrome oder Edge) <http://localhost:5173> öffnen. Nimm genau diese Adresse, nicht `127.0.0.1`.
3. „Mit EVE anmelden“ und den Main wählen. Der Hinweis „EVE-Attrappe“ darf **nicht** zu sehen sein. EVE zeigt alle 30 Berechtigungen auf einer Seite. Steht im Fenster von `npm run dev` danach `login without a usable grant`, hat EVE keine dauerhafte Freigabe mitgeschickt. „Crew“ sagt dann, was fehlt.
4. Auf „Crew“ zweimal „Alt verknüpfen“: einmal für den Test-Alt, einmal für den zweiten Alt.

### Berechtigungen des Mains

5. Auf „Crew“ steht beim Main „Freigaben: 10 von 10 an“. Klappe die Liste auf, schalte „Killmails“ aus und wieder an. Das geht ohne neue Anmeldung bei EVE.
6. Skills und Implantate holt Fitsune von selbst. Warte, bis beim Main ihre Zahl mit einer Uhrzeit steht.

### Werte eines eigenen Fits mit dem Spiel vergleichen

7. Melde dich im Spiel mit dem Main an. Nimm einen einfachen Fit mit geladener Munition, am besten ohne Drohnen, und speichere ihn im Spiel als persönlichen Fit.
8. In Fitsune: „Fittings“. Bei „Aus dem Spiel holen“ stehen die Fits des Mains von selbst, dort den Fit holen. Steht er noch nicht da, warte 5 Minuten.
9. Wähle auf der Seite des Fits bei „Skills“ den **Main** und bei „Implantate“ **„vom Piloten“** und klicke auf „Berechnen“. Darunter muss „Skills: (Name des Mains) … Implantate: vom Piloten.“ stehen.
10. Prüfe unter „Als EFT“, ob dieselbe Munition dabei ist wie im Spiel. Fehlt sie: im Spiel den Fit in die Zwischenablage kopieren, in Fitsune bei „Neuer Fit“ einfügen und mit diesem Fit weitermachen.
11. Öffne im Spiel das Fitting-Fenster (Alt+F) und dort denselben Fit als Simulation **(unsicher, wie der Knopf heißt)**. Alle Module müssen eingeschaltet sein, aber nicht überhitzt. Es dürfen keine Booster und keine Flottenboni wirken. Der Main steckt in dem Klon, dessen Implantate Fitsune geholt hat.
12. Vergleiche. Die Bereiche stehen im Fitting-Fenster rechts, ihre Namen können etwas anders lauten **(unsicher)**:

| In Fitsune | Im Fitting-Fenster |
|---|---|
| DPS, Alpha (im Spiel auch „Volley“) | Angriff („Offense“) |
| EHP | Verteidigung („Defense“) |
| Capacitor | Capacitor: „stabil“ mit Prozent oder die Zeit, bis er leer ist |
| Geschwindigkeit, Align-Zeit | Navigation |
| CPU, Powergrid | die zwei Balken am Schiff: frei und gesamt |

Bis 1 % Abweichung ist in Ordnung. Beim Capacitor können es ein paar Prozentpunkte oder Sekunden sein. Notiere größere Abweichungen mit beiden Zahlen und dem Schiffstyp.

### Fits ins Spiel schreiben

13. Gib dem Fit aus dem Vergleich in Fitsune diesen Namen aus genau 50 Umlauten und klicke auf „Angaben speichern“:

```
ääääääääääääääääääääääääääääääääääääääääääääääääää
```

14. „Ins Spiel schreiben“: den Main wählen, prüfen, bestätigen. Sieh im Spiel nach, ob der Name ganz ankommt und ob die Munition dabei ist.
15. Füge den Inhalt von `tests/fits/mutated-abaddon.esf` bei „Neuer Fit“ ein und schreibe auch ihn ins Spiel. Sieh dort nach, was aus dem mutierten Modul geworden ist.

Fitsune löscht im Spiel nichts. Die beiden Fits entfernst du dort selbst.

### Nachsehen, wie sich EVE verhält

Das betrifft nur den **Test-Alt**. Der Befehl beendet seine ganze Freigabe.

16. Öffne ein zweites PowerShell-Fenster im Projektordner, während `npm run dev` läuft. Tippe den Befehl genau so: mit den zwei Strichen `--` vor dem Namen und dem Namen in Anführungszeichen. Die Ausgabe enthält keine Geheimnisse und keine persönlichen Werte.

```powershell
npm run sso:facts -- "Name des Test-Alts" --widerruf
```

Der Befehl zeigt Algorithmus, Aussteller und das Verhalten beim Erneuern. Danach prüft er, ob ein Widerruf sofort wirkt und was EVE dann antwortet.

17. Lade „Crew“ neu. Beim Test-Alt steht jetzt „Neu freigeben“. Klicke darauf und wähle bei EVE den Test-Alt. Danach sind seine Gruppen wieder an.

### Aufräumen

18. Löse auf „Crew“ den Test-Alt. Er verschwindet, der Main und der zweite Alt bleiben.
19. **Ganz zum Schluss**, wenn die Tabelle ausgefüllt ist: „Konto“, den angezeigten Namen eintippen, „Konto endgültig löschen“. Es muss „Dein Konto ist gelöscht.“ erscheinen, ohne Hinweis auf einen fehlenden Widerruf. Fits und Charaktere in Fitsune sind damit weg.
20. Sieh in deinem EVE-Konto auf der Seite „Third-Party Applications“ **(unsicher)** nach, ob Fitsune dort beim Main verschwunden ist.

Willst du Fitsune danach weiter benutzen, melde dich einfach neu an.

## Wenn etwas nicht klappt

- **Anmeldung abgelehnt:** Im Fenster von `npm run dev` steht `token refused` mit `check` (`signature`, `algorithm`, `issuer`, `audience`, `expiry`, `subject`, `owner`, `name`). Nur dieses Wort weitergeben. Bei `owner`: **anhalten**, das muss erst entschieden werden.
- **CCP meldet eine falsche Callback-Adresse:** Sie muss in der Anwendung genau wie oben stehen.
- **`npm run dev` nennt fehlende Angaben:** die genannten Zeilen in `.env` ausfüllen.

## Wenn das Secret doch nach außen gelangt ist

1. Auf <https://developers.eveonline.com> bei deiner Anwendung ein neues Secret erzeugen **(unsicher, ob es den Knopf gibt)**. Gibt es ihn nicht: Anwendung löschen und wie oben neu anlegen, dann ändern sich Client ID und Secret.
2. Die neuen Werte in `.env` eintragen und `npm run dev` neu starten.
3. In deinem EVE-Konto auf der Seite „Third-Party Applications“ **(unsicher)** die alte Freigabe für Fitsune entfernen.
4. War die ganze `.env` betroffen, sind auch `TOKEN_KEYS` und das Datenbankpasswort bekannt: `npm run dev` beenden, die Zeilen leeren (`TOKEN_KEYS=` und, für die lokale Datenbank, `DATABASE_URL=`), die Ordner `data/postgres` und `data/postgres-attrappe` löschen und neu starten. Konten und Fits der lokalen Datenbanken sind dann weg. Hast du eine eigene Datenbank, gib ihr dort ein neues Passwort und trage die neue Adresse ein.

## Befunde

Ohne persönliche Werte ausfüllen.

| Frage | Befund |
|---|---|
| Algorithmus des Tokens | RS256 |
| Aussteller | `https://login.eveonline.com` |
| Ist `owner` vorhanden? | ja |
| Refresh-Token auch ohne Scopes? | ja |
| Wechselt das Refresh-Token beim Erneuern? | nein, bei einer Erneuerung blieb es gleich |
| Wirkt der Widerruf sofort? | für das Refresh-Token ja. Das Access-Token nahm ESI direkt danach noch an, es läuft von selbst ab |
| Beendet der Widerruf eines Tokens die ganze Freigabe? | ja, auch neuere Token desselben Charakters gelten nicht mehr. Fitsune beachtet das |
| Antwort auf ein totes Token | Erneuern: `invalid_grant`. Widerruf: ohne Fehler |
| Lassen sich Scopes nur teilweise erteilen? | nein, EVE zeigt sie als „Required scopes“ ohne Auswahl |
| Geht der Code-Tausch ohne `redirect_uri`? | ja |
| Wie zählt EVE die Länge von Namen? | in Zeichen: 50 Zeichen mit 34 Umlauten (84 Bytes) kamen ganz an |
| Zwei Alts verknüpft? | nur einer: das EVE-Konto hat keinen dritten Charakter |
| Werte eines eigenen Fits wie im Spiel? Sonst: welcher Wert, beide Zahlen, Schiffstyp | ja (Tornado, mit eigenen Skills und Implantaten). Das Spiel zeigt bei CPU und Powergrid den freien Rest, Fitsune jetzt auch |
| Ist die Munition in einem Fit aus dem Spiel dabei? | ja. Mutierte Module kommen ohne ihre Werte, Fitsune nennt sie |
| Mutierter Fit echt ins Spiel geschrieben | ja. Das mutierte Modul bleibt als Typ erhalten, seine Werte nicht. Zurückgelesen über ESI, im Spiel noch nicht angesehen |
| Fit mit Munition echt ins Spiel geschrieben | ja, die Munition steht in jedem Geschütz mit Menge 1. Zurückgelesen über ESI, im Spiel noch nicht angesehen |
| Einen Alt gelöst, der Rest bleibt? | ja, Berechtigungen, Skills und Fits des Mains blieben |
| Konto gelöscht, ohne Hinweis auf einen fehlenden Widerruf? | ja. Konto, Charaktere, Token, Fits und Sitzungen sind weg, das Protokoll bleibt ohne Kontobezug höchstens 90 Tage |
| Fitsune danach bei „Third-Party Applications“ verschwunden? | |
| 500 echte Fits gelesen und berechnet (nicht gespeichert) | 494 gelesen, 6 abgelehnt: Teile, die es seit Änderungen an EVE so nicht mehr gibt |

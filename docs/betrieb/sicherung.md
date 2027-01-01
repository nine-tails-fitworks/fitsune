# Sicherung auf dem Server

Der Dienst `backup` schreibt einmal am Tag eine Sicherung, und vor jedem Umbau der Datenbank entsteht eine weitere. Fitsune prüft jede nach dem Schreiben und hebt sie auf: 7 Tage lang alle, dann je Woche eine, nach 4 Wochen in der Regel keine mehr. Gibt es noch kein Konto, sichert es nicht.

Diese Dateien liegen auf demselben Server. Geht er verloren, sind sie mit weg. Deshalb die nächsten Schritte.

Die Befehle auf dem Server sind für eine Shell unter Linux. Für [Weg E](e-server-ohne-container.md#sicherung-und-zurück) steht dort, was anders ist.

## 1. Schlüssel anlegen, auf deinem eigenen Rechner

Dafür brauchst du Fitsune auch dort, in einer dieser Formen:

| Was du hast | Befehl |
|---|---|
| das [fertige Paket](b-fertiges-paket.md), entpackt, unter Windows | `node\node.exe tools\server.ts keys fitsune-privat.pem` |
| das fertige Paket unter Linux oder macOS | `node/node tools/server.ts keys fitsune-privat.pem` |
| den [Quelltext mit Node](a-eigener-rechner.md), nach `npm ci --omit=dev` | `node tools/server.ts keys fitsune-privat.pem` |
| Docker und ein hier gebautes Image | `docker run --rm -u 0 -v "${PWD}:/w" -w /w localhost/fitsune node /app/tools/server.ts keys fitsune-privat.pem` |

Heb das Paket oder den Quelltext auf. Du brauchst es wieder an dem Tag, an dem der Server weg ist. Bei Docker unter Linux gehört die Datei danach root: `sudo chown "$USER" fitsune-privat.pem`. Das gilt später auch für jede Sicherung, die du mit Docker öffnest.

- Die Datei `fitsune-privat.pem` öffnet die Sicherungen. **Sie kommt nie auf den Server.** Hebe sie an zwei Orten auf, zum Beispiel im Passwortmanager und auf einem Stick. Ohne sie sind die versiegelten Sicherungen wertlos.
- Die Zeile `BACKUP_PUBLIC_KEY=…` kommt in die `.env` des Servers, an die Stelle der leeren. Dann `docker compose up -d`, denn `docker compose restart` liest `.env` nicht neu. Zeig auch sie nicht herum: Wer sie kennt und an deinen Speicher kommt, könnte dir dort eine gefälschte Sicherung unterschieben. Vergleiche vor dem Zurückspielen Namen und Datum mit den anderen Dateien.

Ab jetzt entsteht zu jeder Sicherung eine versiegelte Kopie. Lesen kann sie nur, wer den privaten Schlüssel hat, auch der Server nicht.

`.env` steht in keiner Sicherung. Hebe eine Kopie davon neben dem privaten Schlüssel auf: Ohne `TOKEN_KEYS` muss sich nach dem Zurückspielen jeder neu anmelden.

## 2. Jeden Tag woandershin bringen

`deploy/sicherung-hinaus.sh` holt die versiegelten Dateien aus dem Container und schickt sie weiter. Jeder Server braucht am Ziel einen eigenen Ordner, auch ein neuer, der einen alten ersetzt: Das Skript löscht dort Kopien, die es auf seinem Server nicht gibt. Der Server braucht dafür `rsync` oder `rclone` und `cron`, unter Debian `sudo apt install rsync cron`. Probiere es einmal von Hand und trage es dann mit `crontab -e` ein.

Mit `rsync`, zum Beispiel auf eine Hetzner Storage Box. Lege dafür einen SSH-Schlüssel an, der nur dort gilt. Nachts tippt niemand etwas ein: Deshalb hat er kein Passwort, und das Ziel muss schon bekannt sein. Mach das als der Benutzer, dessen `crontab` das Skript startet:

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/fitsune
ssh-copy-id -s -i ~/.ssh/fitsune.pub -p 23 u123456@u123456.your-storagebox.de      # -s nur für eine Storage Box
printf 'Host u123456.your-storagebox.de\n  IdentityFile ~/.ssh/fitsune\n' >> ~/.ssh/config
```

Der zweite Befehl fragt, ob du dem Ziel vertraust: Vergleiche den Fingerabdruck mit dem, den dein Anbieter nennt. In den `crontab` kommt dann:

```
30 5 * * * /home/du/fitsune/deploy/sicherung-hinaus.sh ssh://u123456@u123456.your-storagebox.de:23/./fitsune
```

Mit `rclone`, für fast jeden anderen Speicher (vorher `rclone config`):

```
30 5 * * * /home/du/fitsune/deploy/sicherung-hinaus.sh speicher:fitsune
```

Beide löschen am Ziel, was älter als etwa 4 Wochen ist. Das steht so auf der Seite „Datenschutz“: Wer sein Konto löscht, soll irgendwann wirklich weg sein. Bringst du die Dateien anders weg, lösche dort selbst.

Schalte am Ziel Schnappschüsse ein, die der Server nicht löschen kann, und lass auch sie nach 4 Wochen ablaufen. Wer in den Server einbricht, könnte sonst auch dort löschen.

### Oder dein PC holt sie ab

`tools/fetch-backups.ts` läuft auf deinem eigenen Rechner. Es braucht dort den Quelltext mit Node, nach `npm ci --omit=dev`. Wer in den Server einbricht, kommt so nicht an die Kopien heran.

```
node tools/fetch-backups.ts <Ordner> --melden -- ssh -p 22 -i <Schlüssel> -o BatchMode=yes <Benutzer>@<Server>
```

Hinter `--` steht der Befehl, der den Ordner `versiegelt` des Servers als tar-Archiv ausgibt. Lege dafür einen eigenen SSH-Schlüssel an, der nur das darf: `ssh-keygen -t ed25519 -f <Schlüssel>`, mit leerem Passwort, weil niemand da ist, der es eintippt. Seine öffentliche Hälfte kommt auf dem Server in `authorized_keys` dieses Benutzers, als eine Zeile:

| Weg | Benutzer | Zeile |
|---|---|---|
| D | der, der `docker compose` startet | `restrict,command="cd /home/du/fitsune && docker compose exec -T backup tar -C /versiegelt --exclude='*.tmp' -cf - ." ssh-ed25519 …` |
| [E](e-server-ohne-container.md) | `root`, sonst darf niemand den Ordner lesen | `restrict,command="tar -C /var/lib/fitsune/versiegelt --exclude='*.tmp' -cf - ." ssh-ed25519 …` |

Für `root` muss `sshd_config` die Anmeldung mit Schlüssel erlauben: `PermitRootLogin prohibit-password`. War dieser Rechner noch nie mit dem Server verbunden, tu das einmal von Hand mit `ssh -p 22 <Benutzer>@<Server>` und bestätige den Schlüssel des Servers. Das Programm kann dich nicht fragen.

Lass es jeden Tag laufen, unter Windows mit der Aufgabenplanung. `--melden` zeigt dort ein Fenster, wenn die neueste Kopie älter als drei Tage ist oder mit einer etwas nicht stimmt.

Das Programm liest jede Datei nach dem Schreiben noch einmal, ersetzt nach einem Absturz beschädigte Kopien und löscht nach 4 Wochen.

## 3. Zurückspielen

Auf deinem Rechner öffnen, mit dem Befehl aus der Tabelle oben und `unseal` statt `keys`:

```bash
node tools/server.ts unseal <Datei>.versiegelt fitsune-privat.pem
```

Ist der Server neu, richte ihn erst wie in [D](d-container-server.md#einrichten) ein, aber starte noch nichts. Lege statt einer neuen `.env` die aufgehobene hinein, mit `chmod 600 .env`. Das muss vor `up -d db` geschehen: Die Datenbank behält das Passwort ihres ersten Starts, und ohne die alten `TOKEN_KEYS` meldet sich jeder neu an.

Dann bringst du die geöffnete Datei von deinem Rechner in den Ordner von Fitsune auf dem Server:

```bash
scp <Datei> name@server:fitsune/
```

Und auf dem Server:

```bash
docker compose down
docker compose up -d db
docker compose run --rm --no-deps -T backup dd of=/data/sicherung/<Datei> < <Datei>
docker compose run --rm --no-deps migrate node tools/server.ts restore <Datei>
docker compose up -d
```

`up -d db` legt die Datenbank an, wenn der Server neu ist. **Liegen dort schon Konten, hält der Befehl an und ändert nichts.** Soll die Sicherung wirklich an ihre Stelle, starte ihn noch einmal mit `--ersetzen` dahinter. Auch dann ist die alte nicht weg: Sie heißt danach `fitsune_alt_` mit Datum. Stimmt alles, löschst du sie, denn darin stehen auch Konten, die gelöscht sein sollten:

```bash
docker compose exec db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -U fitsune -d postgres -c "drop database fitsune_alt_20270101120000"'
```

Nach dem Zurückspielen sind Konten wieder da, die seit der Sicherung gelöscht wurden. Lösche sie noch einmal. Lösche auch die geöffnete Datei auf deinem Rechner und auf dem Server.

## 4. Üben

**Eine Sicherung, die du nie zurückgespielt hast, ist nur eine Hoffnung.** Übe vor dem Öffnen und danach alle paar Monate, am besten auf deinem eigenen Rechner. Du merkst dabei auch, ob der private Schlüssel noch da ist.

Du brauchst dort den Ordner und das Image aus [Weg C](c-container-rechner.md). **`-p fitsune-probe` gehört in jeden dieser Befehle.** Damit bekommt die Übung eigene Container und eine eigene Datenbank, und dein echtes Fitsune bleibt, wie es ist:

```bash
docker compose -p fitsune-probe up -d db
docker compose -p fitsune-probe run --rm --no-deps -T backup dd of=/data/sicherung/<Datei> < <Datei>
docker compose -p fitsune-probe run --rm --no-deps migrate node tools/server.ts restore <Datei>
```

In der alten PowerShell gibt es `<` nicht. Setze dort die zweite Zeile so in Anführungszeichen: `cmd /c "docker compose … < <Datei>"`.

Steht am Ende „Fertig“, hat es geklappt. Meldet der Befehl, dass dort schon Konten liegen, hast du `-p fitsune-probe` vergessen oder schon einmal geübt. Nimm dann nicht `--ersetzen`, sondern sieh nach.

Willst du es auch ansehen: Beende dein echtes Fitsune mit `docker compose down`, weil beide dieselbe Adresse nehmen. Dann startet `docker compose -p fitsune-probe up -d web` die Übung. Das `web` am Ende muss sein: Sonst läuft auch der Worker, und der kann die Anmeldungen echter Spieler bei EVE beenden.

Zum Schluss wegräumen. Der zweite Befehl nennt jedes Volume der Übung beim Namen, damit er nie dein echtes trifft:

```bash
docker compose -p fitsune-probe down
docker volume rm fitsune-probe_datenbank fitsune-probe_daten fitsune-probe_sicherungen fitsune-probe_versiegelt
```

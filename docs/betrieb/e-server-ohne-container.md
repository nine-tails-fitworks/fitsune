# E. Server ohne Container

*[English](e-server-ohne-container.en.md)*

Wie [D](d-container-server.md), aber mit PostgreSQL und Caddy des Systems und Diensten von systemd. Die Befehle sind für Debian 13 und laufen als root.

## Einrichten

1. Installiere `git`, `sudo`, `nano` und `curl` mit `apt install git sudo nano curl`. Dazu kommen PostgreSQL 18 aus dem [Repository von PostgreSQL](https://www.postgresql.org/download/linux/debian/), [Caddy](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) ab 2.10 und Node.js 24. Nimm es von [NodeSource](https://github.com/nodesource/distributions), denn die Dienste suchen `/usr/bin/node`:

   ```bash
   curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
   apt install nodejs
   ```
2. Benutzer, Datenbank und Programm:

   ```bash
   useradd --system --home-dir /opt/fitsune --shell /usr/sbin/nologin fitsune
   sudo -u postgres createuser --createdb --pwprompt fitsune
   sudo -u postgres createuser --pwprompt fitsune_app
   sudo -u postgres createdb --owner fitsune --encoding UTF8 --locale C --template template0 fitsune
   git clone https://github.com/nine-tails-fitworks/fitsune.git /opt/fitsune
   cd /opt/fitsune
   npm ci && npm run build
   ```

   Nimm zwei verschiedene Passwörter, nur aus Buchstaben und Ziffern, zum Beispiel zweimal aus `openssl rand -hex 24`. Zeichen wie `@`, `/` oder `#` machen die Adresse in Schritt 3 ungültig. Mit `fitsune_app` läuft Fitsune: Dieser Benutzer liest und schreibt, kann aber keine Tabelle ändern oder löschen. `fitsune` gehören die Tabellen, ihn nimmt nur der Umbau. `--createdb` braucht das Zurückspielen einer Sicherung. PostgreSQL darf nur auf `localhost` hören, das ist die Voreinstellung.
3. Einstellungen:

   ```bash
   mkdir -m 700 /etc/fitsune
   (set -C; umask 077; node tools/server.ts setup https://fits.example.org --zeigen > /etc/fitsune/env)
   ```

   Fülle die Datei aus wie in der [Tabelle bei D](d-container-server.md#einrichten). Lösche die Zeilen `POSTGRES_PASSWORD` und `POSTGRES_APP_PASSWORD` und schreibe dafür, mit dem Passwort von `fitsune_app`:

   ```
   DATABASE_URL=postgres://fitsune_app:PASSWORT@127.0.0.1:5432/fitsune
   ```

   Eine zweite Datei liest nur der Umbau. Lege sie mit `(umask 077; nano /etc/fitsune/umbau)` an, mit dem Passwort von `fitsune`:

   ```
   DATABASE_URL=postgres://fitsune:PASSWORT@127.0.0.1:5432/fitsune
   DATABASE_APP_ROLE=fitsune_app
   ```

4. Dienste:

   ```bash
   cp deploy/systemd/fitsune-*.service /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now fitsune-umbau fitsune-web fitsune-worker fitsune-sicherung
   systemctl status 'fitsune-*'
   ```

5. Caddy, außer du hast [einen eigenen Proxy](proxy.md): Kopiere `deploy/Caddyfile` nach `/etc/caddy/Caddyfile`. Mit `systemctl edit caddy` trägst du ein:

   ```ini
   [Service]
   Environment=DOMAIN=fits.example.org UPSTREAM=127.0.0.1:3000
   # Die Verwaltung von Caddy ist aus, deshalb gibt es kein Neuladen.
   ExecReload=
   ```

   Danach prüfen und starten:

   ```bash
   DOMAIN=fits.example.org UPSTREAM=127.0.0.1:3000 caddy validate --config /etc/caddy/Caddyfile
   systemctl restart caddy
   ```

Dann die [Checkliste](vor-dem-oeffnen.md).

## Aktualisieren

```bash
cd /opt/fitsune
systemctl stop fitsune-web fitsune-worker fitsune-sicherung
git pull && npm ci && npm run build
cp deploy/systemd/fitsune-*.service /etc/systemd/system/ && systemctl daemon-reload
systemctl restart fitsune-umbau
systemctl start fitsune-web fitsune-worker fitsune-sicherung
```

Meldet `git pull` einen Fehler, läuft danach die alte Fassung weiter. Nach einer Rückkehr zu einer vorigen Fassung hilft `git checkout main`.

Stehen in deinen Diensten eigene Änderungen, mach sie mit `systemctl edit`, dann überschreibt das Kopieren sie nicht.

## Sicherung und zurück

Die Sicherungen liegen in `/var/lib/fitsune/sicherung`, die versiegelten in `/var/lib/fitsune/versiegelt`. Befehle startest du als Benutzer `fitsune` mit denselben Einstellungen. Das Zurückspielen braucht dazu die zweite Datei, und `fitsune-umbau` gibt danach `fitsune_app` seine Rechte wieder:

```bash
systemctl stop fitsune-web fitsune-worker fitsune-sicherung
systemd-run --pipe --wait --uid=fitsune -p WorkingDirectory=/opt/fitsune -p EnvironmentFile=/etc/fitsune/env \
  -E DATA_DIR=/var/lib/fitsune node tools/server.ts backups
systemd-run --pipe --wait --uid=fitsune -p WorkingDirectory=/opt/fitsune -p EnvironmentFile=/etc/fitsune/env \
  -p EnvironmentFile=/etc/fitsune/umbau -E DATA_DIR=/var/lib/fitsune node tools/server.ts restore <Datei> --ersetzen
systemctl restart fitsune-umbau
systemctl start fitsune-web fitsune-worker fitsune-sicherung
```

Die alte Datenbank heißt danach `fitsune_alt_` mit Datum. Stimmt alles, lösche sie, denn darin stehen auch Konten, die gelöscht sein sollten:

```bash
sudo -u postgres dropdb fitsune_alt_20270101120000
```

Willst du zu einer vorigen Fassung zurück, hole sie vor dem Zurückspielen mit `git checkout <Nummer> && npm ci && npm run build` und nimm die Sicherung mit `migration` im Namen. Ob das nötig ist, sagt dir `systemctl restart fitsune-umbau`: Ist die Datenbank zu neu, bricht es ab und ändert nichts, der Grund steht in `journalctl -u fitsune-umbau`. Wieder vorwärts geht es mit `git checkout main` und dann wie unter [Aktualisieren](#aktualisieren).

Schlüssel, Öffnen und Üben stehen in [sicherung.md](sicherung.md). Anders ist hier: Die `.env` heißt `/etc/fitsune/env`, und nach einer Änderung daran startest du `systemctl restart fitsune-web fitsune-worker fitsune-sicherung`. Root bringt die versiegelten Kopien jeden Tag weg, mit `crontab -e`. Auch den SSH-Schlüssel dafür legst du als root an:

```
30 5 * * * FROM=/var/lib/fitsune/versiegelt /opt/fitsune/deploy/sicherung-hinaus.sh ssh://name@rechner:23/./fitsune
```

Und so kommt eine geöffnete Datei zurück an ihren Platz:

```bash
install -o fitsune -g fitsune -m 600 <Datei> /var/lib/fitsune/sicherung/
```

Protokolle: `journalctl -u 'fitsune-*' --since today`. Wie du ihre Größe begrenzt, steht in [ueberwachen.md](ueberwachen.md).

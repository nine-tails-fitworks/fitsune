# D. Container auf einem Server

*[English](d-container-server.en.md)*

Für deine Corp, deine Allianz oder alle. Davor steht Caddy und holt das Zertifikat für `https` von selbst. Hast du schon einen Proxy, nimm [diesen Weg](proxy.md).

## Was du brauchst

- einen Server mit Linux, 2 Kernen, 4 GB Arbeitsspeicher und 20 GB Platz, mit [Docker](https://docs.docker.com/engine/install/) ab Version 28. Ältere lassen Nachbarn im selben Netz an Ports, die nur für den Server selbst gedacht sind
- eine Adresse wie `fits.example.org`, deren DNS-Einträge (A und, falls vorhanden, AAAA) auf den Server zeigen
- eine Firewall, die nur SSH, 80 und 443 (auch UDP) hineinlässt

## Einrichten

```bash
git clone https://github.com/nine-tails-fitworks/fitsune.git
cd fitsune
docker build -f Containerfile -t localhost/fitsune .
(set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup https://fits.example.org --zeigen > .env)
```

Der letzte Befehl bricht ab, wenn es schon eine `.env` gibt: Darin steht, was die Anmeldungen aller Spieler und die Datenbank öffnet. Ist sie nach einem Fehler leer, lösche sie und starte ihn noch einmal. Trage darin ein:

| Zeile | Was |
|---|---|
| `EVE_CLIENT_ID`, `EVE_CLIENT_SECRET`, `ESI_CONTACT` | deine [EVE-Anwendung](eve-anwendung.md), mit der Callback URL dieser Adresse |
| `OWNER_CHARACTER_ID` | die ID deines Charakters, die Zahl in der Adresse seiner Seite auf zKillboard. Nur du lädst dann Tage der Bibliothek und hältst sie an |
| `OPERATOR_NAME`, `OPERATOR_CONTACT` | wer das hier betreibt. Steht auf der Seite „Datenschutz“ |
| `ZKILL_CONTACT` | freiwillig: wie zKillboard dich erreicht. Ohne sie bleibt die Bibliothek leer |
| `BACKUP_PUBLIC_KEY` | siehe [sicherung.md](sicherung.md) |
| `ALERT_DISCORD_WEBHOOK` | freiwillig, siehe [ueberwachen.md](ueberwachen.md) |

**Wichtig:** Hänge diese Zeile an `.env` an. Ohne sie startet Fitsune wie auf einem eigenen Rechner, ohne Caddy:

```
COMPOSE_FILE=compose.yaml:compose.server.yaml
```

Dann starten und zusehen:

```bash
docker compose up -d
docker compose logs -f
```

Nach etwa einer Minute antwortet `https://fits.example.org`. Melde dich als Erstes mit dem Charakter aus `OWNER_CHARACTER_ID` an und geh dann die [Checkliste](vor-dem-oeffnen.md) durch.

Die Datenbank ist von außen nicht erreichbar und kommt selbst nicht hinaus. Von anderen Rechnern erreicht man nur Caddy.

## Aktualisieren

```bash
git pull &&
docker build -f Containerfile -t localhost/fitsune . &&
docker compose down &&
docker compose up -d
```

Fitsune ist dabei etwa eine Minute weg. Vor einem Umbau der Datenbank schreibt es von selbst eine Sicherung. `docker compose down -v` löscht dagegen alles: nie benutzen.

Etwa einmal im Monat lohnt ein Blick, ob es neuere Bilder von PostgreSQL 18 und Caddy gibt. Sie stehen mit Nummer und Prüfsumme in `compose.yaml` und `compose.server.yaml`. Meist kommen neue mit `git pull`. Willst du nicht darauf warten, ändere diese beiden Dateien nicht, sonst scheitert das nächste `git pull`. Lege eine eigene Datei `compose.eigen.yaml` an, für Caddy mit `caddy` statt `db`:

```yaml
services:
  db:
    image: docker.io/library/postgres:<Nummer>@sha256:<Prüfsumme>
```

Hänge sie in `.env` an: `COMPOSE_FILE=compose.yaml:compose.server.yaml:compose.eigen.yaml`. Nennt `compose.yaml` später dasselbe oder ein neueres Bild, nimm deine Datei wieder heraus.

Eine neue Hauptversion von PostgreSQL liest die alten Dateien nicht und startet dann nicht. So wechselst du:

```bash
docker compose stop web worker                               # was Spieler nach der Sicherung speichern, wäre weg
docker compose exec backup node tools/server.ts backup
docker compose exec backup node tools/server.ts backups      # ist sie da und nicht beschädigt? Bring eine Kopie weg
docker compose down
docker volume rm fitsune_datenbank                           # nur dieses eine Volume
# jetzt in compose.eigen.yaml das neue Bild eintragen
docker compose up -d db
docker compose run --rm --no-deps migrate node tools/server.ts restore <Datei>
docker compose up -d
```

## Zurück zur vorigen Fassung

```bash
docker compose down
git log --oneline -20          # die Fassung suchen, die ging
git checkout <Nummer>
docker build -f Containerfile -t localhost/fitsune .
docker compose up -d
```

Endet das mit einem Fehler bei `migrate`, sieh nach mit `docker compose logs migrate`. Steht dort, dass die Datenbank von einem neueren Fitsune ist, dann hat es noch nichts geändert. Spiele die Sicherung zurück, die vor dem Umbau entstanden ist:

```bash
docker compose down
docker compose up -d db
docker compose run --rm --no-deps backup node tools/server.ts backups
docker compose run --rm --no-deps migrate node tools/server.ts restore <Datei mit migration im Namen> --ersetzen
docker compose up -d
```

Was seitdem dazukam, fehlt danach. Die neuere Datenbank bleibt unter einem anderen Namen liegen, siehe [Zurückspielen](sicherung.md#3-zurückspielen).

Solange du bei der alten Fassung bist, holt `git pull` nichts Neues. Willst du wieder vorwärts, starte zuerst `git checkout main` und aktualisiere dann wie oben.

## Einzelne Befehle

In den Containern gibt es kein npm. Nennt eine Meldung oder eine Anleitung einen dieser Befehle, heißt er hier so:

| Mit npm | Im Container |
|---|---|
| `npm run owner:confirm` | `docker compose exec worker node tools/confirm-owner.ts` |
| `npm run access` ([wer hinein darf](../zugang.md)) | `docker compose exec worker node tools/access.ts` |
| `npm run tokens:rotate` | `docker compose exec worker node tools/rotate-token-key.ts` |

Nach jeder Änderung an `.env` startest du `docker compose up -d`. `docker compose restart` liest die Datei nicht neu. Steht nach `tokens:rotate` hinter `active key` noch die alte Kennung, kennt der Container den neuen Schlüssel nicht. Entferne den alten dann auf keinen Fall aus `.env`: Ohne ihn öffnet niemand mehr die gespeicherten Anmeldungen.

## Mit Podman

`podman build -t localhost/fitsune .` und `podman compose` statt `docker compose`. Ohne Root kommt dazu:

- Die Ports 80 und 443 freigeben: `sudo sysctl net.ipv4.ip_unprivileged_port_start=80`, dauerhaft in `/etc/sysctl.d/`.
- Nennt `podman compose ps` keinen Dienst `caddy`, liest dein `podman compose` die Zeile `COMPOSE_FILE` nicht. Schreib dann jedes Mal `podman compose -f compose.yaml -f compose.server.yaml`.
- Damit es ohne Anmeldung weiterläuft: `loginctl enable-linger $USER` und `systemctl --user enable podman-restart.service`. Probiere es mit einem Neustart.
- **Prüfe, welche Adresse Caddy sieht:** `podman compose logs caddy`. Steht dort bei Besuchern von außen immer dieselbe interne Adresse, teilen sich alle Gäste eine Grenze und sperren sich gegenseitig aus. Nimm dann für eine öffentliche Seite Podman mit Root oder Docker.

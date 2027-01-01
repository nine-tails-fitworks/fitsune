# C. Container auf deinem Rechner

*[English](c-container-rechner.en.md)*

Für dich allein, mit Docker oder Podman. Nur dein Rechner erreicht Fitsune. Mit Podman schreibst du überall `podman` statt `docker`.

`podman compose` braucht dazu das Programm `docker-compose` und unter Linux ohne Root einmal `systemctl --user enable --now podman.socket`. Nimm nicht `podman-compose`: Das von Debian 13 startet den Worker und die Sicherung nicht.

## Einrichten

```bash
git clone https://github.com/nine-tails-fitworks/fitsune.git
cd fitsune
docker build -f Containerfile -t localhost/fitsune .
(set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup --zeigen > .env)
```

Der letzte Befehl schreibt eine neue `.env` mit zufälligen Passwörtern. Gibt es schon eine, bricht er ab: Darin steht, was deine Anmeldungen und deine Datenbank öffnet. Ist sie nach einem Fehler leer, lösche sie und starte ihn noch einmal. In der Windows PowerShell heißt er so:

```powershell
docker run --rm localhost/fitsune node tools/server.ts setup --zeigen | Out-File -NoClobber -Encoding ascii .env
```

Trage deine EVE-Anwendung in `.env` ein: [eve-anwendung.md](eve-anwendung.md). Dann:

```bash
docker compose up -d
```

Öffne <http://localhost:5173>. Benutzt du auch Weg A, beende ihn vorher: Beide nehmen dieselbe Adresse, haben aber getrennte Daten.

| Befehl | Zweck |
|---|---|
| `docker compose ps` | läuft alles? `migrate` ist mit Absicht beendet |
| `docker compose logs -f web worker` | was passiert gerade |
| `docker compose down` | beenden, die Daten bleiben |

**Nie `docker compose down -v`:** Das löscht die Datenbank und alle Sicherungen darin.

## Sicherung

Der Dienst `backup` sichert einmal am Tag, sobald sich jemand angemeldet hat. So kommen die Dateien auf deinen Rechner:

```bash
docker compose cp backup:/data/sicherung/. sicherung
```

Mit Podman nimmst du dafür `podman cp fitsune-backup-1:/data/sicherung/. sicherung`: `podman compose cp` meldet „Copied“ und kopiert nichts.

Hebe sie zusammen mit `.env` an einem anderen Ort auf. Zurückspielen:

```bash
docker compose down
docker compose up -d db
docker compose run --rm --no-deps backup node tools/server.ts backups
docker compose run --rm --no-deps migrate node tools/server.ts restore <Datei> --ersetzen
docker compose up -d
```

Ohne `--ersetzen` hält der Befehl an, sobald in der Datenbank schon Konten liegen. Willst du nur üben, tu das nie hier, sondern mit einem [eigenen Namen für die Übung](sicherung.md#4-üben). Dort steht auch, wie eine Datei von deinem Rechner wieder hineinkommt.

## Aktualisieren

```bash
git pull
docker build -f Containerfile -t localhost/fitsune .
docker compose down
docker compose up -d
```

Meldet `git pull` einen Fehler, hör dort auf: Sonst baust du die alte Fassung noch einmal. Vor einem Umbau der Datenbank schreibt Fitsune von selbst eine Sicherung.

## Zurück zur vorigen Fassung

```bash
docker compose down
git log --oneline -20          # die Fassung suchen, die ging
git checkout <Nummer>
docker build -f Containerfile -t localhost/fitsune .
docker compose up -d
```

Endet das mit einem Fehler bei `migrate`, sieh nach mit `docker compose logs migrate`. Steht dort, dass die Datenbank von einem neueren Fitsune ist, dann hat es noch nichts geändert. Spiele die Sicherung mit `migration` im Namen zurück, wie oben.

Solange du bei der alten Fassung bist, holt `git pull` nichts Neues. Willst du wieder vorwärts, starte zuerst `git checkout main` und aktualisiere dann wie oben.

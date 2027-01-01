# A. Fitsune auf deinem Rechner

*[English](a-eigener-rechner.en.md)*

Für dich allein, unter Windows, Linux oder macOS. Die Datenbank bringt Fitsune mit. Nur dein Rechner erreicht es.

## Einrichten

1. Installiere [Node.js 24](https://nodejs.org) (24.2 oder neuer) und [Git](https://git-scm.com).
2. Hole Fitsune und starte es einmal:

   ```bash
   git clone https://github.com/nine-tails-fitworks/fitsune.git
   cd fitsune
   npm ci --omit=dev
   npm start
   ```

   Fitsune legt die Datei `.env` an und sagt, dass noch deine EVE-Anwendung fehlt.
3. Lege sie an und trage sie ein: [eve-anwendung.md](eve-anwendung.md).
4. Starte wieder mit `npm start`. Beim ersten Mal baut es etwa eine Minute. Dann öffne <http://localhost:5173>.

Statt `npm start` geht auch ein Doppelklick auf `Fitsune starten.cmd` (Windows) oder `./fitsune.sh` (Linux, macOS).

**Beenden:** Strg+C im Fenster. Schließt du nur das Fenster, repariert sich die Datenbank beim nächsten Start.

**Bibliothek:** Sie füllt sich, wenn in `.env` auch `ZKILL_CONTACT` steht, eine Adresse, unter der zKillboard dich erreicht. Weitere Einstellungen erklärt [.env.example](../../.env.example).

## Sicherung

Fitsune sichert einmal am Tag nach `data/sicherung`. Kopiere diesen Ordner und die Datei `.env` ab und zu auf einen Stick.

| Befehl | Zweck |
|---|---|
| `npm run backup` | jetzt sichern, während Fitsune läuft |
| `npm run backup:list` | alle Sicherungen zeigen |
| `npm run backup:restore -- <Datei>` | zurückspielen, Fitsune muss beendet sein |

## Aktualisieren

Fitsune beenden, dann:

```bash
git pull
npm ci --omit=dev
npm start
```

## Zurück zur vorigen Fassung

Vor jedem Umbau der Datenbank schreibt Fitsune eine Sicherung, deren Name mit `-migration.sicherung` endet. Fitsune beenden, dann:

```bash
git log --oneline -20          # die Fassung suchen, die ging
git checkout <Nummer>
npm ci --omit=dev
npm start
```

Meldet Fitsune jetzt, dass die Datenbank von einem neueren Fitsune ist, dann hat es noch nichts geändert. Spiele zuerst die Sicherung zurück:

```bash
npm run backup:list
npm run backup:restore -- <Datei mit migration im Namen>
npm start
```

Was du seit der Sicherung gemacht hast, fehlt danach. Mit `git checkout main` geht es später wieder vorwärts.

## Wenn es nicht startet

- **„Der Port 5173 ist belegt“:** Fitsune läuft schon, vielleicht in einem anderen Fenster.
- **„Bitte nicht als root starten“ oder „Starte Fitsune nicht als Administrator oder root“:** Bist du unter Linux als root angemeldet, nimm einen normalen Benutzer und hole Fitsune mit ihm noch einmal. Als root läuft die Datenbank nicht.
- Sonst steht im Fenster, was zu tun ist. Lösche den Ordner `data` nicht: Darin liegen deine Fits.

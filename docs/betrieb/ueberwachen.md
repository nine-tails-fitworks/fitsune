# Merken, wenn etwas ausfällt

*[English](ueberwachen.en.md)*

## Ein Wächter von außen

Er muss woanders laufen als Fitsune, sonst fällt er mit aus. Geeignet sind [Uptime Kuma](https://github.com/louislam/uptime-kuma) zu Hause oder ein Dienst wie UptimeRobot. Lass ihn jede Minute diese Adresse abrufen:

```
https://fits.example.org/health
```

| Antwort | Bedeutung |
|---|---|
| `{"status":"ok","worker":"ok"}` | alles läuft |
| `{"status":"ok","worker":"missing"}` | Die Seiten gehen, aber der Hintergrunddienst fehlt seit über einer Minute. Bibliothek, Spieldaten und Aufräumen stehen still |
| Status 503 | keine Verbindung zur Datenbank |
| keine Antwort | Server, Caddy oder Webserver sind weg |

Prüfe auf das Wort `"worker":"ok"`, nicht nur auf den Status: So meldet er alle vier Fälle. Lass ihn auch warnen, wenn das Zertifikat bald abläuft.

## Der eigene Alarm auf Discord

Mit `ALERT_DISCORD_WEBHOOK` in `.env` schreibt Fitsune in einen Kanal,

- wenn seit über 26 Stunden keine neue Sicherung da ist, oder ihre versiegelte Kopie fehlt,
- wenn sich in 10 Minuten mindestens 10 Fehler häufen,
- wenn es neue Spieldaten ablehnt.

Dasselbe meldet es frühestens nach 6 Stunden wieder. In den Meldungen steht nie, wer betroffen ist. Fällt der ganze Server aus, kommt auch kein Alarm: Dafür ist der Wächter da.

Die Adresse bekommst du in Discord unter „Servereinstellungen“, „Integrationen“, „Webhooks“. Nimm einen Kanal, den nur du liest. **Die Adresse ist geheim:** Wer sie hat, kann dort schreiben. Fitsune nimmt nur Adressen, die mit `https://discord.com/api/webhooks/` beginnen, und schickt ohne diesen Eintrag nichts.

## Protokolle

Fitsune schreibt eine Zeile JSON je Ereignis, ohne Geheimnisse. Zeigt eine Seite „Interner Fehler (Nummer …)“, findest du sie über diese Nummer:

```bash
docker compose logs --since 24h web | grep '<Nummer>'
docker compose logs --since 24h | grep '"level":"error"'
```

- **Container:** Jeder Dienst hebt höchstens 20 MB auf, das steht in `compose.yaml`.
- **systemd:** Setze in `/etc/systemd/journald.conf` die Zeilen `SystemMaxUse=500M` und `MaxRetentionSec=1month`, dann `systemctl restart systemd-journald`.

Caddy kürzt Internetadressen und schreibt nichts mit, was hinter einem Fragezeichen steht. Dort steht beim Anmelden ein Code von EVE. Ein [eigener Proxy](proxy.md) sollte es auch so halten.

# Fitsune betreiben

*[English](README.en.md)*

Fitsune ist ein Programm, das du selbst startest, auf deinem Rechner oder auf einem Server. Such dir den Weg aus, der passt:

| Weg | Für wen | Was du brauchst |
|---|---|---|
| [A. Auf deinem Rechner](a-eigener-rechner.md) | nur für dich | Node.js 24 |
| [B. Fertiges Paket](b-fertiges-paket.md) | nur für dich, ohne etwas zu installieren | eine ZIP-Datei |
| [C. Container auf deinem Rechner](c-container-rechner.md) | nur für dich, wenn du Docker oder Podman schon hast | Docker oder Podman |
| [D. Container auf einem Server](d-container-server.md) | für deine Corp, Allianz oder alle | einen Server und eine Domain |
| [E. Server ohne Container](e-server-ohne-container.md) | wie D, wenn du systemd lieber magst | Linux mit PostgreSQL und Caddy |
| [F. Heimserver, nur für Freunde](f-privates-netz.md) | wenn nichts öffentlich im Internet stehen soll | ein privates Netz wie Tailscale |

**Unsicher?** Nimm B, wenn nur du es benutzt, und D, wenn andere mitmachen sollen. Die Pakete für B kommen mit der ersten Veröffentlichung. Bis dahin nimm A.

## Das gilt für jeden Weg

- **Du brauchst eine eigene EVE-Anwendung.** Sie kostet nichts: [eve-anwendung.md](eve-anwendung.md). Benutze nie die von jemand anderem, und gib Client-ID und Secret nie weiter.
- **Die Datei `.env` ist geheim.** Darin steht, womit die Anmeldungen aller Spieler verschlüsselt sind. Hebe eine Kopie an einem sicheren Ort auf.
- **Sicherungen** macht Fitsune jeden Tag und vor jedem Umbau der Datenbank. Kopiere sie auf ein zweites Gerät. Für Server: [sicherung.md](sicherung.md).

## Für Server

- [Hinter einem eigenen Proxy, zum Beispiel nginx oder OPNsense](proxy.md)
- [Wer hinein darf](../zugang.md) und [die KI einrichten](../ki-einrichten.md)
- [Sicherung verschlüsseln, wegbringen und zurückspielen](sicherung.md)
- [Merken, wenn etwas ausfällt](ueberwachen.md)
- [Checkliste, bevor Fremde hineindürfen](vor-dem-oeffnen.md)

Mehrere Webserver zugleich gehen nicht: Fitsune zählt Anfragen in seinem eigenen Speicher, und jeder weitere würde die Grenzen verdoppeln. Einer reicht für eine Allianz. Vorlagen für Kubernetes gibt es deshalb nicht.

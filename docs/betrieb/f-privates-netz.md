# F. Heimserver oder NAS, nur für Freunde

*[English](f-privates-netz.en.md)*

Nichts steht öffentlich im Internet, du öffnest keinen Port am Router. Deine Freunde kommen über ein privates Netz. Mit Tailscale ist das am einfachsten, weil es Adresse und Zertifikat mitbringt.

## Mit Tailscale

1. Installiere [Tailscale](https://tailscale.com/download) auf dem Heimserver. Schalte in seiner Verwaltung „MagicDNS“ und „HTTPS Certificates“ ein. Der Name deines Rechners sieht dann so aus: `nas.dein-netz.ts.net`.
2. Folge [Weg C](c-container-rechner.md), aber lege die `.env` für diese Adresse an:

   ```bash
   (set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup https://nas.dein-netz.ts.net --zeigen > .env)
   ```

3. Trage in deiner [EVE-Anwendung](eve-anwendung.md) `https://nas.dein-netz.ts.net/auth/callback` ein. EVE muss die Adresse nicht erreichen, nur der Browser deiner Freunde.
4. Starten und ins private Netz geben:

   ```bash
   docker compose up -d
   sudo tailscale serve --bg 5173
   ```

5. Lade deine Freunde in dein Netz ein oder teile nur diesen einen Rechner mit ihnen. **Nie `tailscale funnel`:** Das stellt ihn ins Internet.

`compose.server.yaml` und Caddy brauchst du hier nicht. Fitsune sieht dabei alle Freunde unter einer Adresse, sie teilen sich also die Grenze für Anmeldungen. Für ein paar Leute reicht sie.

## Mit NetBird oder WireGuard

Diese Netze bringen kein Zertifikat mit, und ohne `https` geht die Anmeldung nicht. Folge [Weg D](d-container-server.md) mit einem Namen, der auf die private Adresse des Servers zeigt, und gib Caddy eine eigene Einstellung. Ändere dafür nicht `deploy/Caddyfile`, sonst scheitert das nächste `git pull`:

1. `cp deploy/Caddyfile Caddyfile.eigen`
2. Ergänze in `Caddyfile.eigen` unter der Zeile `log` in dem Teil, der mit `{$DOMAIN}` beginnt, die Zeile `tls internal`.
3. Lege die Datei `compose.eigen.yaml` an:

   ```yaml
   services:
     caddy:
       volumes:
         - ./Caddyfile.eigen:/etc/caddy/Caddyfile:ro,z
   ```

4. In `.env` lautet die Zeile dann `COMPOSE_FILE=compose.yaml:compose.server.yaml:compose.eigen.yaml`.

Caddy stellt dann selbst ein Zertifikat aus. Sein Stammzertifikat muss jeder Freund einmal installieren. So bekommst du es:

```bash
docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt > fitsune-stamm.crt
```

Wer dieses Zertifikat installiert, vertraut deinem Server für jede Adresse. Bitte nur Leute darum, die dich kennen.

Lass in der Firewall 80 und 443 nur aus dem privaten Netz hinein. Docker umgeht `ufw`: Prüfe von außen, ob der Server wirklich nicht antwortet. Am Router öffnest du nichts.

## Auch hier

Sicherung und Aktualisieren gehen wie bei C und D. Der Heimserver kann ausfallen wie jeder andere: [Bring die Sicherungen woandershin](sicherung.md).

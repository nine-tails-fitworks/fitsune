# Hinter einem eigenen Proxy

*[English](proxy.en.md)*

Für dich, wenn auf deinem Server oder in deinem Netz schon ein Proxy mit Zertifikat steht, zum Beispiel nginx, Traefik oder eine OPNsense. Er ersetzt das Caddy aus [D](d-container-server.md) und [E](e-server-ohne-container.md).

## Was der Proxy tun muss

1. **`X-Real-IP` bei jeder Anfrage selbst setzen**, auf die Adresse des Besuchers. Was der Besucher unter diesem Namen mitschickt, muss er ersetzen. Sonst sucht sich jeder aus, unter welcher Adresse Fitsune ihn zählt, und die Grenzen für Anmeldungen und Suchen gelten nicht.
2. **Für alle anderen zu sein.** Den Port von Fitsune darf nur der Proxy erreichen.
3. `https` mit einem gültigen Zertifikat haben, und `http` dorthin weiterleiten.
4. Anfragen bis 1 MB durchlassen. Mehr nimmt Fitsune nicht.
5. Nichts zwischenspeichern.

Für nginx sieht das so aus:

```nginx
# Ohne das, was hinter dem Fragezeichen steht: Dort steht beim Anmelden ein Code von EVE.
log_format kurz '$time_iso8601 $request_method $uri $status $body_bytes_sent $request_time';

server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name fits.example.org;
  # ssl_certificate und ssl_certificate_key wie bei deinen anderen Seiten
  access_log /var/log/nginx/fitsune.log kurz;
  # Schon bei „error“ stünde die ganze Anfrage samt Code darin, wenn Fitsune gerade nicht antwortet.
  error_log /var/log/nginx/fitsune-error.log crit;
  client_max_body_size 1m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

Steht vor diesem Proxy noch einer, etwa Cloudflare, ist `$remote_addr` dessen Adresse. Dann muss dein Proxy zuerst die echte herausfinden, bei nginx mit `set_real_ip_from` und `real_ip_header`.

## Fitsune in Containern

Folge [D](d-container-server.md), aber schreibe diese Zeile in `.env` statt der mit `compose.server.yaml`:

```
COMPOSE_FILE=compose.yaml:compose.override.yaml:compose.proxy.yaml
```

Fitsune antwortet dann nur auf dem Server selbst, unter `127.0.0.1:5173`. Trage im Proxy `proxy_pass http://127.0.0.1:5173;` ein. Steht der Proxy auf einem anderen Rechner, nimm den Weg ohne Container oder einen Tunnel zwischen den beiden: Docker öffnet Ports an der Firewall vorbei.

## Fitsune ohne Container

Folge [E](e-server-ohne-container.md) und lass Schritt 5 aus. Der Proxy auf demselben Server nimmt `127.0.0.1:3000`, mehr ist nicht nötig.

Steht er auf einem anderen Rechner, zum Beispiel eine OPNsense:

1. `systemctl edit fitsune-web`:

   ```ini
   [Service]
   Environment=HOST=0.0.0.0
   ```

2. Nur den Proxy hereinlassen, hier `10.0.0.1`. Hast du schon eine Firewall, nimm sie dafür. Mit `ufw`, das sonst nichts hereinlässt, ist es dieser Befehl:

   ```bash
   ufw allow from 10.0.0.1 to any port 3000 proto tcp
   ```

   **Nur auf einem Server ohne andere Firewall** schreibst du stattdessen dies ans Ende von `/etc/nftables.conf`. Diese Datei löscht beim Laden die Regeln aller anderen, auch die von `ufw`:

   ```
   table inet fitsune {
     chain input {
       type filter hook input priority filter; policy accept;
       iif "lo" accept
       tcp dport 3000 ip saddr != 10.0.0.1 drop
       tcp dport 3000 meta nfproto ipv6 drop
     }
   }
   ```

   Danach lädst du sie mit `systemctl enable nftables && systemctl restart nftables`.

3. `systemctl restart fitsune-web`

Zwischen den beiden geht es ohne Verschlüsselung. Das ist nur in einem Netz in Ordnung, in dem niemand sonst mitliest.

## Prüfen

Beginne mehr Anmeldungen, als Fitsune erlaubt, jedes Mal mit einer anderen gefälschten Adresse:

```bash
for i in $(seq 1 25); do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: https://fits.example.org' -H "X-Real-IP: 203.0.113.$i" https://fits.example.org/auth/login; done | sort | uniq -c
```

Richtig ist höchstens 20-mal `303` und danach `429`. Kommt 25-mal `303`, ersetzt dein Proxy den Kopf nicht: Nimm die Seite vom Netz, bis das stimmt. Deine eigene Adresse kann sich nach 10 Minuten wieder anmelden.

Melde dich dann gleich über ein anderes Netz an, zum Beispiel mit dem Handy. Lehnt Fitsune auch das ab, sieht Fitsune alle Besucher unter einer Adresse.

Danach die [Checkliste](vor-dem-oeffnen.md).

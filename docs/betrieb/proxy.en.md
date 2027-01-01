# Behind a proxy of your own

*[Deutsch](proxy.md)*

For you if your server or network already has a proxy with a certificate, such as nginx, Traefik or an OPNsense. It replaces the Caddy of [D](d-container-server.en.md) and [E](e-server-ohne-container.en.md).

## What the proxy has to do

1. **Set `X-Real-IP` itself on every request**, to the address of the visitor. It has to replace what the visitor sends under this name. Otherwise everybody chooses the address that Fitsune counts, and the limits for logins and searches do not hold.
2. **Be the only way in.** Nobody but the proxy may reach the port of Fitsune.
3. Serve `https` with a valid certificate, and redirect `http` to it.
4. Let requests of up to 1 MB through. Fitsune takes no more.
5. Cache nothing.

For nginx it looks like this:

```nginx
# Without what follows the question mark: at a login there is a code from EVE.
log_format short '$time_iso8601 $request_method $uri $status $body_bytes_sent $request_time';

server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name fits.example.org;
  # ssl_certificate and ssl_certificate_key as for your other sites
  access_log /var/log/nginx/fitsune.log short;
  # At "error" it would already hold the whole request with the code when Fitsune does not answer.
  error_log /var/log/nginx/fitsune-error.log crit;
  client_max_body_size 1m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

If there is another proxy in front of this one, such as Cloudflare, `$remote_addr` is the address of that one. Your proxy then has to find the real one first, in nginx with `set_real_ip_from` and `real_ip_header`.

## Fitsune in containers

Follow [D](d-container-server.en.md), but put this line into `.env` instead of the one with `compose.server.yaml`:

```
COMPOSE_FILE=compose.yaml:compose.override.yaml:compose.proxy.yaml
```

Fitsune then answers only on the server itself, at `127.0.0.1:5173`. Use `proxy_pass http://127.0.0.1:5173;` in the proxy. If the proxy is on another machine, take the way without containers, or a tunnel between the two: Docker opens ports past the firewall.

## Fitsune without containers

Follow [E](e-server-ohne-container.en.md) and leave out step 5. A proxy on the same server uses `127.0.0.1:3000`, and that is all.

If it is on another machine, such as an OPNsense:

1. `systemctl edit fitsune-web`:

   ```ini
   [Service]
   Environment=HOST=0.0.0.0
   ```

2. Let only the proxy in, here `10.0.0.1`. If you have a firewall already, use that one. With `ufw` that lets nothing else in, it is this command:

   ```bash
   ufw allow from 10.0.0.1 to any port 3000 proto tcp
   ```

   **Only on a server without another firewall** add this to the end of `/etc/nftables.conf` instead. When that file is loaded, it deletes the rules of all others, also those of `ufw`:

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

   Then load it with `systemctl enable nftables && systemctl restart nftables`.

3. `systemctl restart fitsune-web`

Between the two there is no encryption. That is fine only in a network where nobody else listens.

## Check it

Start more logins than Fitsune allows, each time with another forged address:

```bash
for i in $(seq 1 25); do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Origin: https://fits.example.org' -H "X-Real-IP: 203.0.113.$i" https://fits.example.org/auth/login; done | sort | uniq -c
```

Right is `303` at most 20 times and `429` after that. If you get `303` 25 times, your proxy does not replace the header: take the site off the net until it does. Your own address can log in again after 10 minutes.

Then log in from another network right away, for example with your phone. If Fitsune refuses that as well, Fitsune sees all visitors under one address.

Then go through the [checklist](d-container-server.en.md#before-you-open-it-to-strangers).

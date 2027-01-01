# F. Home server or NAS, friends only

*[Deutsch](f-privates-netz.md)*

Nothing is on the public internet, and you open no port on your router. Your friends come through a private network. Tailscale is the easiest, because it brings an address and a certificate.

## With Tailscale

1. Install [Tailscale](https://tailscale.com/download) on the home server. Turn on "MagicDNS" and "HTTPS Certificates" in its administration. The name of your machine then looks like this: `nas.your-net.ts.net`.
2. Follow [way C](c-container-rechner.en.md), but make the `.env` for this address:

   ```bash
   (set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup https://nas.your-net.ts.net --zeigen > .env)
   ```

3. Enter `https://nas.your-net.ts.net/auth/callback` in your [EVE application](eve-anwendung.en.md). EVE does not have to reach the address, only the browsers of your friends do.
4. Start it and hand it to the private network:

   ```bash
   docker compose up -d
   sudo tailscale serve --bg 5173
   ```

5. Invite your friends into your network, or share only this one machine with them. **Never use `tailscale funnel`:** it puts the machine on the internet.

You do not need `compose.server.yaml` and Caddy here. Fitsune sees all friends under one address, so they share the limit for logins. It is enough for a few people.

## With NetBird or WireGuard

These networks bring no certificate, and without `https` the login does not work. Follow [way D](d-container-server.en.md) with a name that points to the private address of the server, and give Caddy settings of your own. Do not change `deploy/Caddyfile` for that, otherwise the next `git pull` fails:

1. `cp deploy/Caddyfile Caddyfile.eigen`
2. In `Caddyfile.eigen` add the line `tls internal` below the line `log`, in the part that begins with `{$DOMAIN}`.
3. Make the file `compose.eigen.yaml`:

   ```yaml
   services:
     caddy:
       volumes:
         - ./Caddyfile.eigen:/etc/caddy/Caddyfile:ro,z
   ```

4. In `.env` the line is then `COMPOSE_FILE=compose.yaml:compose.server.yaml:compose.eigen.yaml`.

Caddy then makes a certificate itself. Every friend has to install its root certificate once. You get it like this:

```bash
docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt > fitsune-root.crt
```

Whoever installs this certificate trusts your server for every address. Ask only people who know you.

Let 80 and 443 in from the private network only. Docker goes past `ufw`: check from outside that the server really does not answer. You open nothing on the router.

## Here, too

Backup and update work as in C and D. A home server can fail like any other: [take the backups elsewhere](d-container-server.en.md#sealed-backups).

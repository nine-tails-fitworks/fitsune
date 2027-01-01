# E. Server without containers

*[Deutsch](e-server-ohne-container.md)*

Like [D](d-container-server.en.md), but with the PostgreSQL and Caddy of the system and services of systemd. The commands are for Debian 13 and run as root.

## Set it up

1. Install `git`, `sudo`, `nano` and `curl` with `apt install git sudo nano curl`. Then install PostgreSQL 18 from the [PostgreSQL repository](https://www.postgresql.org/download/linux/debian/), [Caddy](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) 2.10 or newer and Node.js 24. Take it from [NodeSource](https://github.com/nodesource/distributions), because the services look for `/usr/bin/node`:

   ```bash
   curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
   apt install nodejs
   ```
2. User, database and program:

   ```bash
   useradd --system --home-dir /opt/fitsune --shell /usr/sbin/nologin fitsune
   sudo -u postgres createuser --createdb --pwprompt fitsune
   sudo -u postgres createuser --pwprompt fitsune_app
   sudo -u postgres createdb --owner fitsune --encoding UTF8 --locale C --template template0 fitsune
   git clone https://github.com/nine-tails-fitworks/fitsune.git /opt/fitsune
   cd /opt/fitsune
   npm ci && npm run build
   ```

   Use two different passwords of letters and digits only, for example `openssl rand -hex 24` twice. Characters such as `@`, `/` or `#` break the address in step 3. Fitsune runs with `fitsune_app`: this user reads and writes, but cannot change or delete a table. The tables belong to `fitsune`, which only the migration uses. Restoring a backup needs `--createdb`. PostgreSQL may listen on `localhost` only, which is the default.
3. Settings:

   ```bash
   mkdir -m 700 /etc/fitsune
   (set -C; umask 077; node tools/server.ts setup https://fits.example.org --zeigen > /etc/fitsune/env)
   ```

   Fill in the file as in the [table of D](d-container-server.en.md#set-it-up). Delete the lines `POSTGRES_PASSWORD` and `POSTGRES_APP_PASSWORD` and write this instead, with the password of `fitsune_app`:

   ```
   DATABASE_URL=postgres://fitsune_app:PASSWORD@127.0.0.1:5432/fitsune
   ```

   Only the migration reads a second file. Create it with `(umask 077; nano /etc/fitsune/umbau)`, with the password of `fitsune`:

   ```
   DATABASE_URL=postgres://fitsune:PASSWORD@127.0.0.1:5432/fitsune
   DATABASE_APP_ROLE=fitsune_app
   ```

4. Services (`umbau` is the migration, `sicherung` the backup):

   ```bash
   cp deploy/systemd/fitsune-*.service /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now fitsune-umbau fitsune-web fitsune-worker fitsune-sicherung
   systemctl status 'fitsune-*'
   ```

5. Caddy, unless you have [a proxy of your own](proxy.en.md): copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`. With `systemctl edit caddy` add:

   ```ini
   [Service]
   Environment=DOMAIN=fits.example.org UPSTREAM=127.0.0.1:3000
   # The administration of Caddy is off, so there is no reload.
   ExecReload=
   ```

   Then check and start:

   ```bash
   DOMAIN=fits.example.org UPSTREAM=127.0.0.1:3000 caddy validate --config /etc/caddy/Caddyfile
   systemctl restart caddy
   ```

Then go through the [checklist](d-container-server.en.md#before-you-open-it-to-strangers).

## Update

```bash
cd /opt/fitsune
systemctl stop fitsune-web fitsune-worker fitsune-sicherung
git pull && npm ci && npm run build
cp deploy/systemd/fitsune-*.service /etc/systemd/system/ && systemctl daemon-reload
systemctl restart fitsune-umbau
systemctl start fitsune-web fitsune-worker fitsune-sicherung
```

If `git pull` shows an error, the old version goes on running afterwards. After a return to an earlier version `git checkout main` helps.

Make changes of your own to the services with `systemctl edit`, so that the copy does not overwrite them.

## Backup and back

The backups are in `/var/lib/fitsune/sicherung`, the sealed ones in `/var/lib/fitsune/versiegelt`. Run commands as the user `fitsune` with the same settings. A restore also needs the second file, and `fitsune-umbau` gives `fitsune_app` its rights back afterwards:

```bash
systemctl stop fitsune-web fitsune-worker fitsune-sicherung
systemd-run --pipe --wait --uid=fitsune -p WorkingDirectory=/opt/fitsune -p EnvironmentFile=/etc/fitsune/env \
  -E DATA_DIR=/var/lib/fitsune node tools/server.ts backups
systemd-run --pipe --wait --uid=fitsune -p WorkingDirectory=/opt/fitsune -p EnvironmentFile=/etc/fitsune/env \
  -p EnvironmentFile=/etc/fitsune/umbau -E DATA_DIR=/var/lib/fitsune node tools/server.ts restore <file> --ersetzen
systemctl restart fitsune-umbau
systemctl start fitsune-web fitsune-worker fitsune-sicherung
```

The old database is called `fitsune_alt_` with a date afterwards. Delete it when all is well, because accounts that should be gone are still in it:

```bash
sudo -u postgres dropdb fitsune_alt_20270101120000
```

To go back to an earlier version, get it before the restore with `git checkout <number> && npm ci && npm run build`, and take the backup with `migration` in its name. `systemctl restart fitsune-umbau` tells you whether you need that: if the database is too new, it stops and changes nothing, and the reason is in `journalctl -u fitsune-umbau`. To go forward again, run `git checkout main` and then [update](#update).

Keys, opening and practising are in [D](d-container-server.en.md#sealed-backups). This is different here: the `.env` is `/etc/fitsune/env`, and after a change of it you run `systemctl restart fitsune-web fitsune-worker fitsune-sicherung`. Root takes the sealed copies away each day, with `crontab -e`. Make the SSH key for it as root, too:

```
30 5 * * * FROM=/var/lib/fitsune/versiegelt /opt/fitsune/deploy/sicherung-hinaus.sh ssh://user@host:23/./fitsune
```

And an opened file goes back to its place like this:

```bash
install -o fitsune -g fitsune -m 600 <file> /var/lib/fitsune/sicherung/
```

Logs: `journalctl -u 'fitsune-*' --since today`. How to limit their size is in [ueberwachen.en.md](ueberwachen.en.md).

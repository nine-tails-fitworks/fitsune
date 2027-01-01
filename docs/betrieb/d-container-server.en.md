# D. Containers on a server

*[Deutsch](d-container-server.md)*

For your corp, your alliance or everybody. Caddy stands in front and gets the certificate for `https` by itself. If you already have a proxy, see [behind a proxy of your own](proxy.en.md).

## What you need

- a Linux server with 2 cores, 4 GB of memory and 20 GB of space, with [Docker](https://docs.docker.com/engine/install/) 28 or newer. Older ones let neighbours in the same network reach ports that are meant for the server only
- an address such as `fits.example.org` whose DNS records (A and, if there is one, AAAA) point to the server
- a firewall that only lets in SSH, 80 and 443 (UDP, too)

## Set it up

```bash
git clone https://github.com/nine-tails-fitworks/fitsune.git
cd fitsune
docker build -f Containerfile -t localhost/fitsune .
(set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup https://fits.example.org --zeigen > .env)
```

The last command stops if there is an `.env` already: that file opens the logins of all players and the database. If it is empty after an error, delete it and run the command again. Fill in:

| Line | What |
|---|---|
| `EVE_CLIENT_ID`, `EVE_CLIENT_SECRET`, `ESI_CONTACT` | your [EVE application](eve-anwendung.en.md), with the callback URL of this address |
| `OWNER_CHARACTER_ID` | the ID of your character, the number in the address of its page on zKillboard. Then only you load days of the library or stop it |
| `OPERATOR_NAME`, `OPERATOR_CONTACT` | who runs this. Shown on the privacy page |
| `ZKILL_CONTACT` | optional: how zKillboard can reach you. Without it the library stays empty |
| `BACKUP_PUBLIC_KEY` | see below |
| `ALERT_DISCORD_WEBHOOK` | optional: a Discord webhook that hears of missing backups, many errors and refused game data. The address is a secret |

**Important:** append this line to `.env`. Without it Fitsune starts as on a computer of your own, without Caddy:

```
COMPOSE_FILE=compose.yaml:compose.server.yaml
```

Then start and watch:

```bash
docker compose up -d
docker compose logs -f
```

After about a minute `https://fits.example.org` answers. Log in first with the character of `OWNER_CHARACTER_ID`.

Nobody outside can reach the database, and it cannot get out. Other computers only reach Caddy.

## Sealed backups

One backup is written each day, as soon as somebody has logged in. To take copies elsewhere, make a pair of keys **on your own computer**, never on the server. You need Fitsune there as well, in one of these forms. Keep it: you need it again on the day the server is gone.

| What you have | Command |
|---|---|
| the [finished package](b-fertiges-paket.en.md) on Windows | `node\node.exe tools\server.ts keys fitsune-privat.pem` |
| the finished package on Linux or macOS | `node/node tools/server.ts keys fitsune-privat.pem` |
| the [source with Node](a-eigener-rechner.en.md), after `npm ci --omit=dev` | `node tools/server.ts keys fitsune-privat.pem` |
| Docker and an image built there | `docker run --rm -u 0 -v "${PWD}:/w" -w /w localhost/fitsune node /app/tools/server.ts keys fitsune-privat.pem` |

With Docker on Linux the file belongs to root afterwards: `sudo chown "$USER" fitsune-privat.pem`. The same goes for a backup you open with Docker later.

Put the line it prints into `.env` on the server, in place of the empty one, and run `docker compose up -d`. `docker compose restart` does not read `.env` again. From then on every backup gets a copy that only the private key opens. Keep the key in two places: without it the copies are useless. Do not show the public line around either: whoever knows it and gets at your storage could leave a forged backup there. Before a restore, compare its name and date with the other files.

`.env` is in no backup. Keep a copy beside the private key: without `TOKEN_KEYS` everybody has to log in again after a restore.

`deploy/sicherung-hinaus.sh` takes the copies to another machine. Every server needs a folder of its own there, also a new one that replaces an old one: the script deletes copies there that its own server does not have. The server needs `rsync` or `rclone` and `cron` for it, on Debian `sudo apt install rsync cron`. Try it once by hand, then add a line with `crontab -e`.

For `rsync` make an SSH key that is used only there. Nobody types anything at night, so it has no passphrase, and the target has to be known already. Do this as the user whose `crontab` runs the script:

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/fitsune
ssh-copy-id -i ~/.ssh/fitsune.pub -p 23 user@host        # for a Hetzner Storage Box add -s
printf 'Host host\n  IdentityFile ~/.ssh/fitsune\n' >> ~/.ssh/config
```

`host` is the name of the target in all three places. The second command asks whether you trust it: compare the fingerprint with the one your provider shows. For `rclone` run `rclone config` first.

One of these lines goes into the `crontab`, for `rsync` or for `rclone`:

```
30 5 * * * /home/you/fitsune/deploy/sicherung-hinaus.sh ssh://user@host:23/./fitsune
30 5 * * * /home/you/fitsune/deploy/sicherung-hinaus.sh storage:fitsune
```

Both delete there what is older than about 4 weeks. If you take the files away in another way, or keep snapshots, delete them yourself after 4 weeks: whoever deletes their account should really be gone one day.

Turn on snapshots at the target that the server cannot delete, and let them expire after 4 weeks, too. Otherwise whoever breaks into the server could delete there as well.

### Or your PC fetches them

`tools/fetch-backups.ts` runs on your own computer. It needs the source with Node there, after `npm ci --omit=dev`. Whoever breaks into the server cannot reach the copies this way.

```
node tools/fetch-backups.ts <folder> --melden -- ssh -p 22 -i <key> -o BatchMode=yes <user>@<server>
```

After `--` comes the command that gives out the folder `versiegelt` of the server as a tar archive. Make an SSH key for it that can do nothing else: `ssh-keygen -t ed25519 -f <key>`, with an empty passphrase, because nobody is there to type one. Put its public half into `authorized_keys` of this user on the server, as one line:

| Way | User | Line |
|---|---|---|
| D | the one that runs `docker compose` | `restrict,command="cd /home/you/fitsune && docker compose exec -T backup tar -C /versiegelt --exclude='*.tmp' -cf - ." ssh-ed25519 …` |
| [E](e-server-ohne-container.en.md) | `root`, nobody else can read the folder | `restrict,command="tar -C /var/lib/fitsune/versiegelt --exclude='*.tmp' -cf - ." ssh-ed25519 …` |

For `root`, `sshd_config` has to allow logins with a key: `PermitRootLogin prohibit-password`. If this computer has never connected to the server, do it once by hand with `ssh -p 22 <user>@<server>` and confirm the key of the server. The program cannot ask you.

Let it run every day, on Windows with the Task Scheduler. `--melden` shows a window there when the newest copy is more than three days old or something is wrong with one. It reads every file again after writing it, replaces copies that a crash has damaged, and deletes after 4 weeks.

### Open one and put it back

If the server is new, set it up [as above](#set-it-up), but do not start anything yet. Put the `.env` you have kept there instead of a new one, with `chmod 600 .env`. This has to come before `up -d db`: the database keeps the password of its first start, and without the old `TOKEN_KEYS` everybody has to log in again.

```bash
node tools/server.ts unseal <file>.versiegelt fitsune-privat.pem      # on your computer: the command of the table, with unseal
scp <file> user@server:fitsune/                                       # into the folder of Fitsune on the server
docker compose down                                                   # on the server from here on
docker compose up -d db
docker compose run --rm --no-deps -T backup dd of=/data/sicherung/<file> < <file>
docker compose run --rm --no-deps migrate node tools/server.ts restore <file>
docker compose up -d
```

If the database has accounts in it already, the restore stops and changes nothing. Run it again with `--ersetzen` (replace) after it if you mean it. The old database stays under the name `fitsune_alt_` with a date. Delete it when all is well:

```bash
docker compose exec db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -U fitsune -d postgres -c "drop database fitsune_alt_20270101120000"'
```

Accounts deleted since that backup are back after a restore. Delete them again, and delete the opened file as well, on your computer and on the server.

**Practise it** before you open the site, on your own computer with the image of [way C](c-container-rechner.en.md). Put `-p fitsune-probe` after every `docker compose`: that gives the practice containers and a database of its own, and your real one stays as it is. Remove it afterwards with `docker compose -p fitsune-probe down` and then `docker volume rm fitsune-probe_datenbank fitsune-probe_daten fitsune-probe_sicherungen fitsune-probe_versiegelt`. To look at it in the browser, stop your real one with `docker compose down` and start the practice with `docker compose -p fitsune-probe up -d web`. Without `web` the worker starts too, and it can end the logins of real players at EVE.

## Watching it

Point a service outside of your server, such as Uptime Kuma at home, at `https://fits.example.org/health`. All is well when the answer contains `"worker":"ok"`. More in [noticing when something fails](ueberwachen.en.md).

## Update

```bash
git pull &&
docker build -f Containerfile -t localhost/fitsune . &&
docker compose down &&
docker compose up -d
```

Fitsune is away for about a minute. Before it changes the database it writes a backup by itself. `docker compose down -v` deletes everything: never use it.

About once a month, look for newer images of PostgreSQL 18 and Caddy. They are named with number and digest in `compose.yaml` and `compose.server.yaml`. Mostly new ones come with `git pull`. If you do not want to wait for that, leave these two files as they are, otherwise the next `git pull` fails. Make a file of your own, `compose.eigen.yaml`, for Caddy with `caddy` instead of `db`:

```yaml
services:
  db:
    image: docker.io/library/postgres:<number>@sha256:<digest>
```

Add it in `.env`: `COMPOSE_FILE=compose.yaml:compose.server.yaml:compose.eigen.yaml`. Once `compose.yaml` names the same image or a newer one, take your file out again.

A new major version of PostgreSQL cannot read the old files and does not start with them. This is how you change:

```bash
docker compose stop web worker                               # what players save after the backup would be lost
docker compose exec backup node tools/server.ts backup
docker compose exec backup node tools/server.ts backups      # is it there and not "BESCHÄDIGT" (damaged)? Take a copy away
docker compose down
docker volume rm fitsune_datenbank                           # only this one volume
# now put the new image into compose.eigen.yaml
docker compose up -d db
docker compose run --rm --no-deps migrate node tools/server.ts restore <file>
docker compose up -d
```

## Back to the previous version

```bash
docker compose down
git log --oneline -20          # find the version that worked
git checkout <number>
docker build -f Containerfile -t localhost/fitsune .
docker compose up -d
```

If that ends with an error at `migrate`, look with `docker compose logs migrate`. If it says "Diese Datenbank ist von einem neueren Fitsune" (this database is of a newer version), it has changed nothing yet. Put back the backup from before the change:

```bash
docker compose down
docker compose up -d db
docker compose run --rm --no-deps backup node tools/server.ts backups
docker compose run --rm --no-deps migrate node tools/server.ts restore <file with migration in its name> --ersetzen
docker compose up -d
```

What came since then is gone afterwards. While you are on the old version, `git pull` brings nothing new. To go forward again, run `git checkout main` first and then update as above.

## Single commands

There is no npm in the containers. `npm run owner:confirm` is `docker compose exec worker node tools/confirm-owner.ts` here, `npm run access` (who may log in) is `docker compose exec worker node tools/access.ts`, and `npm run tokens:rotate` is `docker compose exec worker node tools/rotate-token-key.ts`.

After each change of `.env` run `docker compose up -d`. `docker compose restart` does not read the file again. If `tokens:rotate` still names the old key behind `active key`, the container does not know the new one. Never remove the old one from `.env` then: without it nobody can open the stored logins any more.

## Before you open it to strangers

- [ ] `https://fits.example.org/health` shows `"worker":"ok"`, and you can log in with EVE, also from a phone.
- [ ] After a restart of the server everything runs again by itself.
- [ ] From another network only 80, 443 and your SSH answer: `nmap -Pn fits.example.org`. Nothing on 5173, 3000 and 5432.
- [ ] SSH takes keys only, and the server installs security updates by itself.
- [ ] Fitsune runs with the database user `fitsune_app`, which cannot change tables. Without it the log of `migrate` or `fitsune-umbau` has a note about `DATABASE_APP_ROLE`.
- [ ] `.env` belongs only to you (`chmod 600 .env`). A copy is in a safe place.
- [ ] `docker compose logs caddy` shows different shortened addresses and no login codes.
- [ ] You have decided who may log in: everybody but those you block, or only characters, corporations and alliances on your list. See [who may enter](../zugang.en.md).
- [ ] The sealed copies arrive elsewhere every day, and you have opened one on another computer and put it back.
- [ ] The private key is in two places and on no server.
- [ ] A guard from outside reports when you stop Fitsune as a test.
- [ ] `OPERATOR_NAME` and `OPERATOR_CONTACT` are filled in, and you have read `/datenschutz`. Whether you need more, such as an imprint or contracts with your hoster, depends on your country.
- [ ] You keep to the Developer License Agreement of EVE: Fitsune must not charge money.
- [ ] An AI key, if there is one, has a spending limit at its provider, and `AI_MONTHLY_USD` is small enough not to hurt you.

## With Podman

Use `podman build -t localhost/fitsune .` and `podman compose`, with the `docker-compose` and the socket of [way C](c-container-rechner.en.md). Without root also:

- allow the ports 80 and 443: `sudo sysctl net.ipv4.ip_unprivileged_port_start=80`, permanently in `/etc/sysctl.d/`
- keep it running without a login: `loginctl enable-linger $USER` and `systemctl --user enable podman-restart.service`. Try it with a reboot
- **check which address Caddy sees:** `podman compose logs caddy`. If visitors from outside always have the same internal address, all guests share one limit and lock each other out. For a public site use Podman with root or Docker then.

# C. Containers on your computer

*[Deutsch](c-container-rechner.md)*

Just for you, with Docker or Podman. Only your computer can reach Fitsune. With Podman write `podman` instead of `docker` everywhere.

`podman compose` also needs the program `docker-compose`, and on Linux without root, once, `systemctl --user enable --now podman.socket`. Do not take `podman-compose`: the one of Debian 13 does not start the worker and the backup.

## Set it up

```bash
git clone https://github.com/nine-tails-fitworks/fitsune.git
cd fitsune
docker build -f Containerfile -t localhost/fitsune .
(set -C; umask 077; docker run --rm localhost/fitsune node tools/server.ts setup --zeigen > .env)
```

The last command writes a new `.env` with random passwords. If there is one already, it stops: that file opens your logins and your database. If it is empty after an error, delete it and run the command again. In Windows PowerShell it is:

```powershell
docker run --rm localhost/fitsune node tools/server.ts setup --zeigen | Out-File -NoClobber -Encoding ascii .env
```

Enter your EVE application in `.env`: [eve-anwendung.en.md](eve-anwendung.en.md). Then:

```bash
docker compose up -d
```

Open <http://localhost:5173>. If you also use way A, stop it first: both take the same address, but their data is separate.

| Command | What it does |
|---|---|
| `docker compose ps` | is everything running? `migrate` has ended on purpose |
| `docker compose logs -f web worker` | what is going on |
| `docker compose down` | stop, the data stays |

**Never `docker compose down -v`:** that deletes the database and all backups in it.

## Backup

The service `backup` writes one a day, as soon as somebody has logged in. This brings the files to your computer:

```bash
docker compose cp backup:/data/sicherung/. sicherung
```

With Podman use `podman cp fitsune-backup-1:/data/sicherung/. sicherung` instead: `podman compose cp` says "Copied" and copies nothing.

Keep them together with `.env` in another place. To put one back:

```bash
docker compose down
docker compose up -d db
docker compose run --rm --no-deps backup node tools/server.ts backups
docker compose run --rm --no-deps migrate node tools/server.ts restore <file> --ersetzen
docker compose up -d
```

Without `--ersetzen` (replace) the command stops as soon as the database has accounts in it. If you only want to practise, never do it here: put `-p fitsune-probe` after every `docker compose`, which gives the practice containers and a database of its own, and remove them afterwards with `docker compose -p fitsune-probe down` and then `docker volume rm fitsune-probe_datenbank fitsune-probe_daten fitsune-probe_sicherungen fitsune-probe_versiegelt`. To look at it in the browser, stop your real one with `docker compose down` and start the practice with `docker compose -p fitsune-probe up -d web`. Without `web` the worker starts too, and it can end the logins of real players at EVE. This is how a file from your computer gets in:

```bash
docker compose run --rm --no-deps -T backup dd of=/data/sicherung/<file> < sicherung/<file>
```

The old PowerShell has no `<`. Put the whole line in quotes there: `cmd /c "docker compose … < sicherung/<file>"`.

## Update

```bash
git pull
docker build -f Containerfile -t localhost/fitsune .
docker compose down
docker compose up -d
```

If `git pull` shows an error, stop there: otherwise you build the old version once more. Before it changes the database Fitsune writes a backup by itself.

## Back to the previous version

```bash
docker compose down
git log --oneline -20          # find the version that worked
git checkout <number>
docker build -f Containerfile -t localhost/fitsune .
docker compose up -d
```

If that ends with an error at `migrate`, look with `docker compose logs migrate`. If it says "Diese Datenbank ist von einem neueren Fitsune" (this database is of a newer version), it has changed nothing yet. Restore the backup with `migration` in its name, as above.

While you are on the old version, `git pull` brings nothing new. To go forward again, run `git checkout main` first and then update as above.

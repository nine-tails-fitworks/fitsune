# A. Fitsune on your computer

*[Deutsch](a-eigener-rechner.md)*

Just for you, on Windows, Linux or macOS. Fitsune brings its database along. Only your computer can reach it.

## Set it up

1. Install [Node.js 24](https://nodejs.org) (24.2 or newer) and [Git](https://git-scm.com).
2. Get Fitsune and start it once:

   ```bash
   git clone https://github.com/nine-tails-fitworks/fitsune.git
   cd fitsune
   npm ci --omit=dev
   npm start
   ```

   Fitsune creates the file `.env` and says that your EVE application is missing.
3. Create it and enter it: [eve-anwendung.en.md](eve-anwendung.en.md).
4. Run `npm start` again. The first time it builds for about a minute. Then open <http://localhost:5173>.

A double click on `Fitsune starten.cmd` (Windows) or `./fitsune.sh` (Linux, macOS) does the same as `npm start`.

**Stop it** with Ctrl+C in the window. If you only close the window, the database repairs itself at the next start.

**Library:** it fills once `.env` also has `ZKILL_CONTACT`, an address where zKillboard can reach you. [.env.example](../../.env.example) explains the other settings.

## Backup

Fitsune backs up once a day to `data/sicherung`. Copy that folder and the file `.env` to a USB stick now and then.

| Command | What it does |
|---|---|
| `npm run backup` | back up now, while Fitsune runs |
| `npm run backup:list` | show all backups |
| `npm run backup:restore -- <file>` | put one back, with Fitsune stopped |

## Update

Stop Fitsune, then:

```bash
git pull
npm ci --omit=dev
npm start
```

## Back to the previous version

Before each change of the database Fitsune writes a backup whose name ends in `-migration.sicherung`. Stop Fitsune, then:

```bash
git log --oneline -20          # find the version that worked
git checkout <number>
npm ci --omit=dev
npm start
```

If Fitsune now says "Diese Datenbank ist von einem neueren Fitsune" (this database is of a newer version), it has changed nothing yet. Put the backup back first:

```bash
npm run backup:list
npm run backup:restore -- <file with migration in its name>
npm start
```

What you did since that backup is gone afterwards. `git checkout main` takes you forward again.

## If it does not start

- **"Der Port 5173 ist belegt":** Fitsune is already running, perhaps in another window.
- **"Do not run this as root" or "Starte Fitsune nicht als Administrator oder root":** if you are logged in as root on Linux, take a normal user and get Fitsune again as that user. The database does not run as root.
- Otherwise the window says what to do. Do not delete the folder `data`: your fits are in it.

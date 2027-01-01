# B. The finished package

*[Deutsch](b-fertiges-paket.md)*

Just for you. Everything is inside, you install nothing. The packages come with the first release. If the page below is still empty, take [way A](a-eigener-rechner.en.md).

## Set it up

1. Download the package for your system from the [releases page](https://github.com/nine-tails-fitworks/fitsune/releases):

   | System | File |
   |---|---|
   | Windows | `fitsune-…-windows-x64.zip` |
   | Linux | `fitsune-…-linux-x64.tar.gz` |
   | Mac with an M chip | `fitsune-…-macos-arm64.tar.gz` |

2. Check that the file arrived whole. Beside it is one that ends in `.sha256`. Both numbers must be the same:

   ```powershell
   Get-FileHash .\fitsune-1.0.0-windows-x64.zip      # Windows
   ```
   ```bash
   sha256sum fitsune-1.0.0-linux-x64.tar.gz          # Linux
   shasum -a 256 fitsune-1.0.0-macos-arm64.tar.gz    # macOS
   ```

   The number only shows that the file is whole. Whether GitHub built the package from this source, you check with the program [`gh`](https://cli.github.com): `gh attestation verify <file> --repo nine-tails-fitworks/fitsune`.

3. Unpack it into a folder of its own, for example in "Documents". Not into one that OneDrive or another service syncs: that damages the database.
4. Start `Fitsune starten.cmd` (Windows) or `./fitsune.sh` in a terminal. The first time Fitsune creates the file `.env` and says that your EVE application is missing.
5. Create it and enter it: [eve-anwendung.en.md](eve-anwendung.en.md). Then start again and open <http://localhost:5173>.

Windows or macOS warn before the first start, because the package has no paid signature. Only start it when you have it from the page above and the number of step 2 is right. On macOS `xattr -dr com.apple.quarantine <folder>` lifts the block.

## Backup

Fitsune backs up once a day to `data/sicherung`. Copy that folder and the file `.env` to a USB stick now and then. To put one back, with Fitsune stopped:

```powershell
node\node.exe --env-file-if-exists=.env tools\backup.ts list
node\node.exe tools\backup.ts restore <file>
```

On Linux and macOS write `node/node` and `tools/backup.ts`.

## Update and back

1. Stop Fitsune.
2. Unpack the new package into a **new** folder.
3. **Copy** the file `.env` and the folder `data` from the old folder to the new one.
4. Start the new one.

If something does not work, stop it and start the old one: everything is still there as it was. Never run both at once.

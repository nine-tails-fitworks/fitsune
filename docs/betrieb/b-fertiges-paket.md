# B. Das fertige Paket

*[English](b-fertiges-paket.en.md)*

Für dich allein. Alles ist drin, du installierst nichts. Die Pakete kommen mit der ersten Veröffentlichung. Ist die Seite unten noch leer, nimm [Weg A](a-eigener-rechner.md).

## Einrichten

1. Lade von der [Seite der Veröffentlichungen](https://github.com/nine-tails-fitworks/fitsune/releases) das Paket für dein System:

   | System | Datei |
   |---|---|
   | Windows | `fitsune-…-windows-x64.zip` |
   | Linux | `fitsune-…-linux-x64.tar.gz` |
   | Mac mit M-Chip | `fitsune-…-macos-arm64.tar.gz` |

2. Prüfe, ob die Datei heil angekommen ist. Neben ihr liegt eine mit der Endung `.sha256`. Beide Zahlen müssen gleich sein:

   ```powershell
   Get-FileHash .\fitsune-1.0.0-windows-x64.zip      # Windows
   ```
   ```bash
   sha256sum fitsune-1.0.0-linux-x64.tar.gz          # Linux
   shasum -a 256 fitsune-1.0.0-macos-arm64.tar.gz    # macOS
   ```

   Die Zahl zeigt nur, dass die Datei ganz ist. Ob GitHub das Paket aus diesem Quelltext gebaut hat, prüfst du mit dem Programm [`gh`](https://cli.github.com): `gh attestation verify <Datei> --repo nine-tails-fitworks/fitsune`.

3. Entpacke sie in einen eigenen Ordner, zum Beispiel unter „Dokumente“. Nicht in einen, den OneDrive oder ein anderer Dienst abgleicht: Das beschädigt die Datenbank.
4. Starte `Fitsune starten.cmd` (Windows) oder im Terminal `./fitsune.sh`. Beim ersten Mal legt Fitsune die Datei `.env` an und sagt, dass deine EVE-Anwendung fehlt.
5. Lege sie an und trage sie ein: [eve-anwendung.md](eve-anwendung.md). Dann starte wieder und öffne <http://localhost:5173>.

Windows oder macOS warnen vor dem ersten Start, weil das Paket keine gekaufte Unterschrift hat. Starte es nur, wenn du es von der Seite oben hast und die Zahl aus Schritt 2 stimmt. Unter macOS hebt `xattr -dr com.apple.quarantine <Ordner>` die Sperre auf.

## Sicherung

Fitsune sichert einmal am Tag nach `data/sicherung`. Kopiere diesen Ordner und die Datei `.env` ab und zu auf einen Stick. Zurückspielen, während Fitsune beendet ist:

```powershell
node\node.exe --env-file-if-exists=.env tools\backup.ts list
node\node.exe tools\backup.ts restore <Datei>
```

Unter Linux und macOS schreibst du `node/node` und `tools/backup.ts`.

## Aktualisieren und zurück

1. Beende Fitsune.
2. Entpacke das neue Paket in einen **neuen** Ordner.
3. **Kopiere** die Datei `.env` und den Ordner `data` vom alten in den neuen Ordner.
4. Starte das neue.

Geht etwas nicht, beende es und starte das alte: Dort liegt noch alles, wie es war. Lass nie beide zugleich laufen.

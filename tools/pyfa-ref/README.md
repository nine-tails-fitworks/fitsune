# Vergleichswerte aus Pyfa

Entwicklungswerkzeug. Es gehört nicht zur Anwendung. `reference.py` importiert Pyfa und steht deshalb unter GPL-3.0-or-later. Pyfa selbst liegt außerhalb dieses Projekts.

## Einrichten (Git Bash, Python 3.14)

```bash
mkdir -p /c/tmp/fitsune-pyfa && cd /c/tmp/fitsune-pyfa
git clone --depth 1 --branch v2.71.0 https://github.com/pyfa-org/Pyfa.git pyfa
python -m venv venv
# Alle Pakete aus dependencies in pyfa/pyproject.toml, dazu wxPython==4.3.1:
venv/Scripts/python -m pip install --only-binary=:all: <pakete>
cd pyfa && ../venv/Scripts/python db_update.py
```

## Werte erzeugen (im Projektordner)

```bash
node tools/pyfa-ref/export-fits.ts \
  | /c/tmp/fitsune-pyfa/venv/Scripts/python tools/pyfa-ref/reference.py --pyfa C:/tmp/fitsune-pyfa/pyfa \
  | tr -d '\r' > tests/reference/pyfa-3798390.json
```

Beide Seiten rechnen denselben Fit: `export-fits.ts` übergibt Typ-IDs und Modulzustände, nicht den Text. Schadensprofil ist gleichmäßig, Nachladen zählt nicht, langsam hochfahrende Waffen gelten als voll hochgefahren. Hat Pyfa einen anderen Datenstand als die Fits, bricht das Skript ab.

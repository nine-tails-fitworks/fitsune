# Genauigkeit

Fitsune rechnet mit der `@eveshipfit/dogma-engine`. Diese Seite hält fest, wie gut die Werte mit Pyfa übereinstimmen.

**Stand:** 2026-12-31, dogma-engine 16.0.0 mit EVE-Build 3857798 gegen Pyfa v2.71.0 mit EVE-Build 3798390. Ein Pyfa mit dem neueren Build gibt es noch nicht. Bei den Referenz-Fits ändern die neuen Daten nichts über die erlaubte Abweichung hinaus. Die Zahlen unten stammen vom 2026-12-24, damals hatten beide Build 3798390.

## Ergebnis

32 Referenz-Fits, je mit allen Skills auf V und allen Skills auf III, also 64 Vergleiche. DPS, Volley, EHP, alle Reparaturwerte, Geschwindigkeit, CPU, Powergrid und Align-Zeit stimmen überein. Die größte Abweichung liegt bei 0,00002 %. Erlaubt ist 1 %. `tests/accuracy.test.ts` prüft das bei jedem Testlauf.

Bekannte Abweichungen über 1 % bei diesen Werten: keine.

## Capacitor

Ob ein Fit stabil ist, beantworten beide Programme in allen 64 Fällen gleich. Bei vier Fällen unterscheidet sich der genaue Wert um mehr als einen Punkt:

| Fit | Skills | Fitsune | Pyfa |
|---|---|---|---|
| ham-sacrilege | V | 51,3 % | 47,4 % |
| hybrid-long-cormorant | V | 50,6 % | 49,2 % |
| mixed-drones-gila | III | 46,5 % | 45,1 % |
| ancillary-armor-incursus | III | 15,3 s | 17,9 s |

Die Ursache ist nicht untersucht. Beide Programme simulieren den Verlauf selbst, EVE liefert diesen Wert nicht als Rohdaten. Der Wert ist eine gute Schätzung, keine Garantie auf die Sekunde.

## Überhitzen

`src/lib/sim/heat.ts` rechnet, wie lange ein Modul hält, bis es durchbrennt. Pyfa zeigt diesen Wert nicht, es gibt also keinen Vergleich mit einem anderen Programm. CCP hat die Formeln nie veröffentlicht. Sie stammen aus Messungen von Spielern:

- [EVE University Wiki, „Overheating“](https://wiki.eveuniversity.org/Overheating), Abschnitt „Heat mathematics“ (abgerufen am 2026-12-29)
- [pyfa-org/eos, Issue 12](https://github.com/pyfa-org/eos/issues/12) von DarkFenX, 2016, mit dem Text aus dem EVE-Forum von 2011
- [Kismeteer's Guide, „Overheat“](https://www.wckg.net/PVP/overheat): dieselben Regeln in Worten

| Was | Formel |
|---|---|
| Hitze der Slot-Reihe nach t Sekunden, ab kalt | `1 − e^(−t · heatGenerationMultiplier · Summe heatAbsorbtionRateModifier)`, Summe über alles Überhitzte in der Reihe |
| Chance auf Schaden am Ende jedes Zyklus eines überhitzten Moduls | `Hitze · Module online / (High + Mid + Low + Rig-Plätze) · heatAttenuation^Abstand` |
| Schaden bei einem Treffer | `heatDamage` des überhitzten Moduls, Thermodynamics und Schiffsboni sind schon darin |
| Durchgebrannt | wenn die Strukturpunkte (`hp`, bei allen Modulen 40) aufgebraucht sind |

Der Abstand ist 0 für das Modul selbst und 1 für den Slot daneben. Das erste und das letzte Modul einer Reihe sind keine Nachbarn. Jede Reihe heizt für sich. Module online zählen im ganzen Schiff, leere und ausgeschaltete Slots senken die Chance also gleich stark.

**Was die Quellen offenlassen:**

- In Issue 12 schreibt jemand vom Hörensagen und ohne Beleg, ausgeschaltete Module seien keine Wärmesenke mehr. Das Wiki sagt ausdrücklich, dass ausgeschaltete Module und leere Slots gleich gut wirken, und rechnet ein Beispiel mit einem leeren Slot vor. Fitsune folgt dem Wiki.
- Ob `heatCapacity` mitrechnet, weiß niemand: Alle Schiffe haben 100. Fitsune lässt es weg.
- Dass jeder Nachbar für sich ausgewürfelt wird, sagt nur Kismeteer's Guide ausdrücklich. Fitsune rechnet so.

**Was angezeigt wird:** eine Schätzung. Fitsune spielt die Reihe bis zu 2000-mal ab kalt durch, immer mit denselben Zufallszahlen, deshalb kommt beim selben Fit immer dasselbe heraus. Was durchgebrannt ist, heizt und trifft nicht mehr und gilt als ausgeschaltet. Gezeigt wird die Spanne, in der das Modul in etwa 8 von 10 Fällen durchbrennt. Ein Modul neben einem überhitzten hält oft länger als dieses. Dann steht da, in wie vielen von 10 Fällen es durchbrennt und nach welcher Zeit das meist erst geschieht: 9 von 10 dieser Fälle liegen danach. Nach einer Stunde hört die Rechnung auf.

**Eigene Prüfung:** Ein zweites, getrennt geschriebenes Programm spielt dieselben Regeln je 4000-mal durch (alle Skills auf V, 2026-12-29). Lange Zyklen machen die Spanne gröber, deshalb liegt oft etwas mehr als 80 % darin.

| Fit, was überhitzt ist | Modul | Anzeige | Anteil in der Spanne |
|---|---|---|---|
| Hurricane, 6 × 650mm Artillery | das erste Geschütz | 69 bis 171 s | 79 % |
| Rifter, MWD, Scrambler und Web | Warp Scrambler | 35 bis 110 s | 86 % |
| Maelstrom, 8 × 1400mm Artillery | das erste Geschütz | 198 bis 902 s | 81 % |
| Drake, 6 × Heavy Missile Launcher | der erste Launcher | 80 bis 200 s | 85 % |
| Cockroach, alle 8 Mid-Slots verschieden | Large Shield Booster | 45 bis 167 s | 80 % |
| Cockroach, 8 × 425mm AutoCannon | das erste Geschütz | 236 bis 412 s | 79 % |

Daneben, selbst nicht überhitzt:

| Fit, was überhitzt ist | Modul | Anzeige | Brennt durch (Prüfung) |
|---|---|---|---|
| Rifter, nur der MWD | Warp Scrambler daneben | 2 von 10 Fällen, meist erst nach 50 s | 19 %, davon 93 % nach 50 s |
| Rifter, nur der MWD | Web, zwei Slots weiter | hält in mehr als 9 von 10 Fällen | 4 % |
| Drake, Multispectrum Shield Hardener | Large Shield Extender daneben | 2 von 10 Fällen, meist erst nach 5 min | 15 %, davon 90 % nach 5 min |

**Vereinfacht:** Dass auch ein nicht überhitzter Nachbar durchbrennen und dann als ausgeschaltet gelten kann, zählt nur für das Modul, das man ansieht. Die Zeiten werden dadurch eher zu kurz als zu lang. Reparatur mit Nanite Repair Paste, Pausen zum Nachladen und Wurmloch-Effekte fehlen.

**Noch nicht geprüft:** der Vergleich mit dem Spiel selbst.

## Nicht abgedeckt

- **Reactive Armor Hardener:** Fitsune zeigt ihn wie das Spiel ohne Anpassung, Pyfa passt ihn an das Schadensprofil an. Ein Vergleich wäre nicht aussagekräftig.
- **Fighter und Breacher Pods:** DPS erscheint im Gesamtwert, aber ohne Aufteilung nach Schadensart.
- **Bomben:** zählen im Gesamtwert, aber nicht gegen ein Ziel. Sie fliegen eine feste Strecke und haben keine passende Formel.
- **Verlauf von Modulen, die langsam hochfahren:** DPS gilt voll hochgefahren, Volley für den ersten Schuss.
- **Vergleich mit dem Spiel selbst:** steht bei der Abnahme an.

## Neu erzeugen

Siehe `tools/pyfa-ref/README.md`.

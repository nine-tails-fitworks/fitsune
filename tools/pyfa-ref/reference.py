# SPDX-License-Identifier: GPL-3.0-or-later
"""Calculates the reference fits with Pyfa. Development tool only, not part of Fitsune. See README.md."""
import argparse
import json
import sys

parser = argparse.ArgumentParser()
parser.add_argument("--pyfa", required=True, help="path to a checkout of Pyfa with a built eve.db")
args = parser.parse_args()

sys.path.insert(0, args.pyfa)
sys._called_from_test = True  # makes Pyfa keep its user data in memory

import eos.config  # noqa: E402
import eos.db  # noqa: E402
from eos.const import FittingModuleState as S  # noqa: E402
from eos.saveddata.booster import Booster  # noqa: E402
from eos.saveddata.character import Character  # noqa: E402
from eos.saveddata.damagePattern import DamagePattern  # noqa: E402
from eos.saveddata.drone import Drone  # noqa: E402
from eos.saveddata.fit import Fit  # noqa: E402
from eos.saveddata.implant import Implant  # noqa: E402
from eos.saveddata.mode import Mode  # noqa: E402
from eos.saveddata.module import Module  # noqa: E402
from eos.saveddata.ship import Ship  # noqa: E402
from eos.utils.spoolSupport import SpoolOptions, SpoolType  # noqa: E402

STATES = {"offline": S.OFFLINE, "online": S.ONLINE, "active": S.ACTIVE, "overload": S.OVERHEATED}
FULL_SPOOL = SpoolOptions(SpoolType.SPOOL_SCALE, 1.0, True)
MODULE_SLOTS = {"high", "medium", "low", "rig", "subsystem"}

data = json.load(sys.stdin)
build = int(eos.config.gamedata_version)
if build != data["build"]:
    sys.exit(f"Pyfa has game data of build {build}, the fits need {data['build']}")

item = eos.db.getItem


def make_module(entry, mutaplasmid_id):
    mutation = entry.get("mutation")
    if mutation:
        module = Module(item(entry["type_id"]), item(mutation["base"]), eos.db.getDynamicItem(mutaplasmid_id))
        for attribute_id, value in mutation["attributes"].items():
            module.mutators[int(attribute_id)].value = value
    else:
        module = Module(item(entry["type_id"]))
    if entry.get("charge"):
        module.charge = item(entry["charge"]["type_id"])
    module.state = STATES[entry["state"]]
    return module


def make_fit(spec, level):
    fit = Fit(Ship(item(spec["ship"]["type_id"])), spec["name"])
    # Strategic cruisers get their slots from the subsystems, so those go first.
    entries = sorted(zip(spec["items"], spec["mutaplasmids"]), key=lambda e: e[0]["slot"]["type"] != "subsystem")
    for entry, mutaplasmid_id in entries:
        slot = entry["slot"]["type"]
        if slot in MODULE_SLOTS:
            module = make_module(entry, mutaplasmid_id)
            module.owner = fit
            fit.modules.append(module)
            if module not in fit.modules:
                sys.exit(f"{spec['name']}: Pyfa refused {module.item.name}")
        elif slot == "drone_bay":
            drone = Drone(item(entry["type_id"]))
            drone.amount = entry["quantity"]
            drone.amountActive = entry["quantity"] if entry["state"] == "active" else 0
            fit.drones.append(drone)
        elif slot == "implant":
            fit.implants.append(Implant(item(entry["type_id"])))
        elif slot == "booster":
            fit.boosters.append(Booster(item(entry["type_id"])))
        else:
            sys.exit(f"{spec['name']}: no support for slot {slot}")
    if spec["ship"].get("mode"):
        fit.mode = Mode(item(spec["ship"]["mode"]))
    fit.character = Character(f"All {level}", level)
    fit.damagePattern = DamagePattern(25, 25, 25, 25)
    fit.factorReload = False
    fit.clear()
    fit.calculateModifiedAttributes()
    return fit


def values(fit):
    return {
        "dps": fit.getTotalDps(spoolOptions=FULL_SPOOL).total,
        "volley": fit.getTotalVolley(spoolOptions=FULL_SPOOL).total,
        "ehp": sum(fit.ehp.values()),
        "shieldRep": fit.tank["shieldRepair"],
        "armorRep": fit.tank["armorRepair"],
        "hullRep": fit.tank["hullRepair"],
        "shieldPassive": fit.tank["passiveShield"],
        "speed": fit.maxSpeed,
        "cpuUsed": fit.cpuUsed,
        "pgUsed": fit.pgUsed,
        "alignTime": fit.alignTime,
        "capStable": bool(fit.capStable),
        "capState": fit.capState,
    }


result = {spec["name"]: {f"all{n}": values(make_fit(spec, n)) for n in (5, 3)} for spec in data["fits"]}
json.dump(result, sys.stdout, indent=1, sort_keys=True)
print()

# <img src="static/favicon.svg" alt="" width="36" height="36"> Fitsune

[Deutsch](README.de.md)

A fitting workshop for EVE Online that runs in your browser. You build a fit, see its values at once, find out what it costs and share it with your corporation.

You can run it yourself, alone or for your corporation. There is no release yet. It speaks German and English.

![The workbench with a Hurricane: slots around the ship, values and cost beside it](docs/bilder/werkbank.png)

## What it does

**Fits**

- Build fits with the slots as a ring around the ship or as a list. DPS, EHP, repair and capacitor update as you go.
- Compare ammunition against a target and at a distance, and compare two saved fits.
- Read and copy EFT, DNA and esf/1.
- Log in with EVE, link several characters, and calculate with their skills and implants.
- Fetch fits from the game, and write them back after you confirm.
- See the ships you own and open their fits.

**Market**

- See what a fit costs in the trade hubs, at stations you add and in player structures.
- Turn fits and text into a shopping list with a plan that includes transport.
- Subtract what you own, and find alternatives for missing parts.

**Groups**

- Add up several fits as a fleet, with boosts and remote repair.
- Open groups for a corporation, an alliance or friends.
- Keep doctrines with roles, alternatives and versions. Pilots see what they lack. FCs see only what a pilot shares.

**Library and adviser**

- Search fits taken from real losses on zKillboard.
- Ask an AI to find, build or change a fit. Fitsune calculates every number itself. This needs an API key from Anthropic, OpenAI, OpenRouter or EUrouter.

The workbench, the fleet page and the library search work without a login. Saving, your own skills, shopping lists, groups, doctrines and the adviser need one.

![The library with fits from losses](docs/bilder/bibliothek.png)

![The fleet page with three ships and the values of all together](docs/bilder/flotte.png)

The pictures come from the browser tests. Losses and prices in them are invented, and hexagons stand in for the icons of the modules.

## How exact the numbers are

A test compares 32 fits with Pyfa, each with all skills at V and at III. DPS, EHP, repair, speed, CPU, powergrid and align time match. The capacitor differs by more than one point in 4 of the 64 cases. Heat times are an estimate. Details, in German: [docs/accuracy.md](docs/accuracy.md).

Groups, doctrines, the library and the adviser have so far been tested with a fake EVE, a fake zKillboard and a fake AI.

## Run it

You need Node 24.2 or newer.

```bash
git clone https://github.com/nine-tails-fitworks/fitsune.git
cd fitsune
npm ci
npm run dev
```

Open <http://localhost:5173>. The first start creates `.env` with random local secrets and a database. Without an EVE application of your own, `npm run dev` uses a fake EVE and invented characters, so you can look around first.

To use it with the real EVE, pick one of these ways:

| Way | For whom |
|---|---|
| [On your computer](docs/betrieb/a-eigener-rechner.en.md) | just you, with `npm start` |
| [Finished package](docs/betrieb/b-fertiges-paket.en.md) | just you, without Node, once there is a release |
| [Containers on your computer](docs/betrieb/c-container-rechner.en.md) | just you, with Docker or Podman |
| [Containers on a server](docs/betrieb/d-container-server.en.md) | your corporation, your alliance or everybody |
| [Server without containers](docs/betrieb/e-server-ohne-container.en.md) | Linux with systemd, PostgreSQL and Caddy |
| [Home server in a private network](docs/betrieb/f-privates-netz.en.md) | friends only, nothing on the public internet |

Do you have a proxy such as nginx or an OPNsense already? See [behind a proxy of your own](docs/betrieb/proxy.en.md). [This guide](docs/betrieb/README.en.md) helps you choose. Whoever runs a copy needs their own EVE application. Never share its secret.

## Security

- You log in at EVE. Fitsune never sees your EVE password.
- EVE shows all 30 permissions at the login. You can switch groups of them off in Fitsune and delete your account at any time.
- The keys EVE gives out are encrypted in the database and never reach the browser.
- `.env` holds the secrets of a copy. Keep it to yourself.
- Your browser loads ship pictures from `images.evetech.net`. Pages load nothing else from other servers.
- The AI gets a question only after you agree to it and send one.

Found a hole? Please report it in private, see [SECURITY.md](SECURITY.md).

## Take part

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to report bugs, suggest changes and run the tests. [CHANGELOG.md](CHANGELOG.md) lists what changed.

## Author

The EVE corporation [Nine Tails Fitworks](https://evewho.com/corporation/98852071) (ticker -9T-) develops Fitsune.

If you want to say thanks, send ISK to the corporation in the game: search for the name, right-click the corporation and choose "Give Money". It is voluntary and gives you no advantages. Please send no real money.

## Licence

Fitsune is free software under the [GNU Affero General Public License](LICENSE), version 3 or later. You may use, change and share it under its terms.

Do you run a changed version that others use over a network? Then you must offer them its source. Put the address of your source into [src/lib/source.ts](src/lib/source.ts), and the page "About Fitsune" links to it.

Additional permission under section 7 of the GNU AGPL version 3: you may combine or link Fitsune, or a changed version of it, with the game data of EVE Online, also as it comes in `@eveshipfit/sde`, and with the packages it uses, and share the result. The licence of Fitsune does not have to cover those parts; their own terms apply to them. You may remove this permission from your own version.

The licence covers the code of Fitsune only. The data, names and pictures of EVE belong to Fenris Creations and are under its developer licence. Packages and fonts keep their own licences.

## Rights

EVE Online and Fenris Creations and all related logos and images are trademarks of Fenris Creations, Reykjavík, formerly CCP Games. Notice under the developer licence: © CCP hf. All rights reserved. "EVE", "EVE Online", "CCP" and all related logos and images are trademarks or registered trademarks of CCP hf. Fitsune is a non-commercial project by players and is not affiliated with Fenris Creations. The [Developer License Agreement](https://developers.eveonline.com/license-agreement) applies.

`@eveshipfit/dogma-engine` and `@eveshipfit/sde-loader` are under the MIT licence, the game data in `@eveshipfit/sde` under the developer licence. The fonts Barlow and Barlow Condensed are under OFL-1.1. `tools/pyfa-ref/reference.py` is a development tool under GPL-3.0-or-later.

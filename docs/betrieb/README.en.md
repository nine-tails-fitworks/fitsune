# Running Fitsune

*[Deutsch](README.md)*

Fitsune is a program you run yourself, on your computer or on a server. Its pages speak English and German. What the commands print is in German. Pick the way that fits:

| Way | For whom | What you need |
|---|---|---|
| [A. On your computer](a-eigener-rechner.en.md) | just you | Node.js 24 |
| [B. Finished package](b-fertiges-paket.en.md) | just you, with nothing to install | one ZIP file |
| [C. Containers on your computer](c-container-rechner.en.md) | just you, if you already have Docker or Podman | Docker or Podman |
| [D. Containers on a server](d-container-server.en.md) | your corp, your alliance or everybody | a server and a domain |
| [E. Server without containers](e-server-ohne-container.en.md) | like D, if you prefer systemd | Linux with PostgreSQL and Caddy |
| [F. Home server, friends only](f-privates-netz.en.md) | nothing on the public internet | a private network such as Tailscale |

**Not sure?** Take B if only you use it, and D if others should join. The packages for B come with the first release. Take A until then.

## True for every way

- **You need an EVE application of your own.** It is free: [eve-anwendung.en.md](eve-anwendung.en.md). Never use somebody else's, and never pass on the client ID and the secret.
- **The file `.env` is secret.** It holds the key that encrypts the logins of all players. Keep a copy in a safe place.
- **Backups** happen every day and before each change of the database. Copy them to a second device.

## For servers

- [Behind a proxy of your own, such as nginx or OPNsense](proxy.en.md)
- [Who may enter](../zugang.en.md) and [setting up the AI](../ki-einrichten.en.md)
- [Sealed backups, taking them away and putting them back](d-container-server.en.md#sealed-backups)
- [Noticing when something fails](ueberwachen.en.md)
- [Checklist before you open it to strangers](d-container-server.en.md#before-you-open-it-to-strangers)

You cannot run several web servers at once: Fitsune counts requests in its own memory, and each further one would double the limits. One is enough for an alliance.

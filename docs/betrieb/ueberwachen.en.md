# Noticing when something fails

*[Deutsch](ueberwachen.md)*

## A guard from outside

It has to run somewhere else than Fitsune, otherwise it fails together with it. [Uptime Kuma](https://github.com/louislam/uptime-kuma) at home or a service such as UptimeRobot will do. Let it ask for this address every minute:

```
https://fits.example.org/health
```

| Answer | Meaning |
|---|---|
| `{"status":"ok","worker":"ok"}` | everything runs |
| `{"status":"ok","worker":"missing"}` | The pages work, but the background service has been missing for over a minute. Library, game data and cleaning stand still |
| status 503 | no connection to the database |
| no answer | server, proxy or web server are gone |

Look for the words `"worker":"ok"` and not only for the status: then it reports all four. Let it also warn when the certificate is about to expire.

## The own alert on Discord

With `ALERT_DISCORD_WEBHOOK` in `.env` Fitsune writes into a channel

- when there has been no new backup for over 26 hours, or its sealed copy is missing,
- when at least 10 errors pile up within 10 minutes,
- when it refuses new game data.

It repeats the same message after 6 hours at the earliest. The messages never say who is affected. They are in German. If the whole server fails, no alert comes: that is what the guard is for.

You get the address in Discord under "Server Settings", "Integrations", "Webhooks". Use a channel that only you read. **The address is secret:** whoever has it can write there. Fitsune takes only addresses that begin with `https://discord.com/api/webhooks/`, and sends nothing without this entry.

## Logs

Fitsune writes one line of JSON per event, without secrets. If a page shows an internal error with a number, you find it by that number:

```bash
docker compose logs --since 24h web | grep '<number>'
docker compose logs --since 24h | grep '"level":"error"'
```

- **Containers:** every service keeps at most 20 MB, set in `compose.yaml`.
- **systemd:** set the lines `SystemMaxUse=500M` and `MaxRetentionSec=1month` in `/etc/systemd/journald.conf`, then `systemctl restart systemd-journald`.

Caddy shortens internet addresses and writes nothing down that follows a question mark. At a login there is a code from EVE. A [proxy of your own](proxy.en.md) should do the same.

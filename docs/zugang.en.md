# Who may enter

*[Deutsch](zugang.md)*

As the operator you decide which characters, corporations and alliances may log in to your Fitsune. The operator is whose character is at `OWNER_CHARACTER_ID` in `.env`. The page is under "Account", "Who may enter". For everybody else it does not exist.

## Two lists

- **May enter** counts only when you switch to "Only those on the list". The default is "Everybody". Before you switch, the page shows how many accounts would be locked out.
- **Blocked** always counts. Whoever is on both lists is blocked.

Each list holds 500 entries. You can search and add up to 50 names at once, one per line. Only you see the note.

An account can have several characters. If one of them is blocked, also through its corporation or alliance, the whole account is blocked. To get in, one on the list is enough. You yourself always get in.

An entry for a character goes with the character when it is sold: on "May enter" the buyer then gets in, on "Blocked" the buyer is blocked. Remove the entry if you do not want that. To list a corporation or alliance is the better choice then.

## What happens

- A change counts at once. Whoever may no longer enter is logged out with the next click. The account and its data stay until the player deletes them or the time for unused accounts is over.
- Whoever is refused is told no reason. With an account here, they can delete it on the same page.
- With "Only those on the list" a guest sees only the start page, the login and the legal pages. Shared links also open only after a login.
- With a corporation or alliance on a list, Fitsune asks EVE where the characters are, at every login and once an hour for all accounts. The worker has to run for that. EVE passes a change on up to an hour later.
- If EVE does not answer, nobody new gets in for whom a corporation or alliance counts. Whoever is logged in stays for at most 24 hours.

## Command on the server

The command also works without an operator in `.env`, and helps when you no longer get in. Its words are German.

```
npm run access                                  shows what counts
npm run access -- erlauben Name of the corp     adds to those who may enter
npm run access -- sperren Name --notiz="Why"    blocks
npm run access -- entfernen Name                removes from the list
npm run access -- schliessen --ja               only those on the list
npm run access -- oeffnen                       everybody but the blocked
```

In containers the command is `docker compose exec worker node tools/access.ts`, with the same words behind it.

If a character and a corporation have the same name, say which one you mean with `--art=charakter`, `--art=corporation` or `--art=allianz`.

App, worker and command need the same `OWNER_CHARACTER_ID`. Otherwise the worker logs you out.

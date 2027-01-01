# Taking part

English and German are both fine.

## Bugs and wishes

Open an [issue](https://github.com/nine-tails-fitworks/fitsune/issues/new/choose). For a wrong number, add the fit as EFT and the value the game shows. Leave out `.env`, tokens and links that contain `code=`.

Report security holes in private, see [SECURITY.md](SECURITY.md).

## Code

Fitsune is under the [AGPL](LICENSE), version 3 or later, and so is what you contribute. Please open an issue before a larger change.

Do you run a changed version for others? Put the address of your source into `src/lib/source.ts`. The page "About Fitsune" links to it, and section 13 of the AGPL asks you to offer the source to your users.

```bash
npm ci
npm run dev
npm run typecheck
npm test
npm run test:browser -- --workers=1
```

You need Node 24.2 or newer. The browser tests use the installed Microsoft Edge. All tests run against a fake EVE and a fake AI, and none needs a real account.

- Write a failing test first, then the smallest change that passes it.
- Names in the code and commit messages are in English. Texts for players are in German and English.
- Do not use real characters, fits or keys in tests, pictures or issues.
- Ask before you add a package. Versions are exact, and a new package is at least 7 days old.
- Pages work with the keyboard and from a width of 360 px.

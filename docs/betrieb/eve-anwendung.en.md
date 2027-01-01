# Your own EVE application

*[Deutsch](eve-anwendung.md)*

Players log in with EVE, and for that you need an "application" at EVE. Everybody who runs Fitsune makes their own.

1. Open <https://developers.eveonline.com/applications> and log in with your EVE account.
2. Read the Developer License Agreement. Whether you accept it is up to you.
3. Create a new application with access to the API ("Authentication & API Access").
4. Add all 30 scopes of [this list](../eve-app-einrichten.md#1-anwendung-anlegen) (the page is German, the list is not). If one is missing, EVE refuses every login with `invalid_scope`.
5. Enter the **callback URL**, without a slash at the end:

   | Way | Callback URL |
   |---|---|
   | A, B, C | `http://localhost:5173/auth/callback` |
   | D, E, F | `https://your-address.example/auth/callback` |

6. Save. Copy the **client ID** and the **secret key** into `.env`:

   ```
   EVE_CLIENT_ID=
   EVE_CLIENT_SECRET=
   ESI_CONTACT=
   ```

   `ESI_CONTACT` tells EVE how to reach you, for example your e-mail address. It goes along with every request to EVE.

**One application for each address.** If you try things on your computer and run a server, you need two.

**Never pass on the client ID and the secret.** Whoever has both can pose as your Fitsune, and EVE will come to you. If the secret got out, create a new one at EVE, enter it and restart Fitsune. In containers use `docker compose up -d` for that, because `docker compose restart` does not read `.env` again.

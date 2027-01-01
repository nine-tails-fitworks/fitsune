# Deine eigene EVE-Anwendung

*[English](eve-anwendung.en.md)*

Damit sich Spieler mit EVE anmelden können, brauchst du bei EVE eine „Anwendung“. Jeder, der Fitsune betreibt, legt seine eigene an.

1. Öffne <https://developers.eveonline.com/applications> und melde dich mit deinem EVE-Konto an.
2. Lies das Developer License Agreement. Ob du zustimmst, entscheidest du.
3. Lege eine neue Anwendung an, mit Zugriff auf die API („Authentication & API Access“).
4. Trage alle 30 Scopes aus [dieser Liste](../eve-app-einrichten.md#1-anwendung-anlegen) ein. Fehlt einer, lehnt EVE jede Anmeldung mit `invalid_scope` ab.
5. Trage die **Callback URL** ein, ohne Schrägstrich am Ende:

   | Weg | Callback URL |
   |---|---|
   | A, B, C | `http://localhost:5173/auth/callback` |
   | D, E, F | `https://deine-adresse.example/auth/callback` |

6. Speichere. Kopiere **Client ID** und **Secret Key** in die `.env`:

   ```
   EVE_CLIENT_ID=
   EVE_CLIENT_SECRET=
   ESI_CONTACT=
   ```

   `ESI_CONTACT` ist eine Adresse, unter der EVE dich erreicht, zum Beispiel deine E-Mail-Adresse. Sie geht mit jeder Anfrage an EVE.

**Für jede Adresse eine eigene Anwendung.** Probierst du auf dem Rechner und betreibst einen Server, brauchst du zwei.

**Gib Client-ID und Secret nie weiter.** Wer beides hat, kann sich gegenüber EVE als dein Fitsune ausgeben. EVE hält sich dann an dich. Ist das Secret nach außen gelangt, erzeuge bei EVE ein neues, trage es ein und starte Fitsune neu. In Containern geht das mit `docker compose up -d`, denn `docker compose restart` liest `.env` nicht neu.

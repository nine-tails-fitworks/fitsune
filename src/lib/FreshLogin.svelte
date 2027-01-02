<!-- Asks for a new login at EVE and comes back to the page it is on. -->
<script module lang="ts">
  import { texts } from './i18n.ts';

  const TEXTS = texts({
    de: {
      login: 'Neu bei EVE anmelden',
      why: 'Das geht nur in den ersten 15 Minuten nach einer Anmeldung bei EVE. So kann niemand dein Konto übernehmen, der nur an deinen offenen Browser kommt. Danach landest du wieder hier.',
    },
    en: {
      login: 'Log in again at EVE',
      why: 'This only works in the first 15 minutes after a login at EVE. So nobody who only gets to your open browser can take over your account. Afterwards you come back here.',
    },
  });
</script>

<script lang="ts">
  import type { Back } from './server/auth/login.ts';

  let { back, why = TEXTS.why }: { back: Back; why?: string } = $props();
</script>

<form method="post" action="/auth/login">
  <input type="hidden" name="back" value={back} />
  <p id="login-for">{why}</p>
  <button aria-describedby="login-for">{TEXTS.login}</button>
</form>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    align-items: center;
    margin: 8px 0 12px;
    padding: 8px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  p {
    flex: 1 1 320px;
    margin: 0;
  }
</style>

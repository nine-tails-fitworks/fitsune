<!-- What goes to the AI of one provider, and the click that agrees to it. The page it is on has the action. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      who: ['Im Berater liest und beantwortet kein Mensch deine Frage: eine KI antwortet. Sie kann sich irren. Hier geht es um Fragen an', 'Bezahlt ein Schlüssel eines anderen Anbieters, fragt Fitsune dich noch einmal.'],
      goes: 'Das geht an die KI', never: 'Das geht nie an die KI', yourself: 'Schreibst du so etwas selbst in deine Frage, geht es mit.', happens: 'Was damit geschieht',
      adult: 'Ich bin mindestens 18 Jahre alt.', agree: 'Zustimmen und Berater einschalten',
    },
    en: {
      who: ['In the adviser no person reads or answers your question: an AI answers. It can be wrong. This is about questions to', 'If a key of another provider pays, Fitsune asks you again.'],
      goes: 'This goes to the AI', never: 'This never goes to the AI', yourself: 'If you write such things into your question yourself, they go along with it.', happens: 'What happens to it',
      adult: 'I am at least 18 years old.', agree: 'Agree and switch on the adviser',
    },
  });
</script>

<script lang="ts">
  import { CONSENT, CONSENT_VERSION, KEEPS } from './consent.ts';
  import { PROVIDERS, type ProviderId } from './explain.ts';
  let { action, provider, agreed = false }: { action: string; provider: ProviderId; agreed?: boolean } = $props();
</script>

{#snippet list(title: string, points: string[])}
  <h3>{title}</h3>
  <ul>
    {#each points as point (point)}<li>{point}</li>{/each}
  </ul>
{/snippet}

<p>{TEXTS.who[0]} <strong>{PROVIDERS[provider].name}</strong>. {TEXTS.who[1]}</p>
<div class="lists">
  <div>{@render list(TEXTS.goes, CONSENT.goes)}</div>
  <div>
    {@render list(TEXTS.never, CONSENT.never)}
    <p>{TEXTS.yourself}</p>
  </div>
  <div>{@render list(TEXTS.happens, [...KEEPS[provider], ...CONSENT.there])}</div>
</div>
{#if !agreed}
  <form method="post" {action}>
    <input type="hidden" name="version" value={CONSENT_VERSION} />
    <input type="hidden" name="provider" value={provider} />
    <label><input type="checkbox" name="adult" value="yes" required /> {TEXTS.adult}</label>
    <button>{TEXTS.agree}</button>
  </form>
{/if}

<style>
  .lists {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
    gap: 0 24px;
  }

  h3 {
    margin: 8px 0 4px;
    font-size: 16px;
  }

  ul {
    margin: 0;
    padding-left: 20px;
  }

  p {
    margin: 8px 0;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    align-items: center;
    margin-top: 8px;
  }

  label {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 44px;
  }
</style>

<script lang="ts">
  import { page } from '$app/state';
  import Fox from '../lib/art/Fox.svelte';
  import Hall from '../lib/art/Hall.svelte';
  import { LAYOUT_TEXTS as texts } from '../lib/layout-texts.ts';

  const title = $derived(page.status === 404 ? texts.notFound : texts.wentWrong);
</script>

<svelte:head>
  <title>{title} – Fitsune</title>
</svelte:head>

<Hall low>
  <h1>{title}</h1>
  <Fox tails={page.data.crew ?? 1} />
</Hall>
{#if page.error?.message !== title}
  <p>{page.error?.message}</p>
{/if}
<p class="links">{#if page.url.pathname.startsWith('/einkauf')}<a href="/einkauf">{texts.toShopping}</a>{/if} <a href="/">{texts.home}</a></p>

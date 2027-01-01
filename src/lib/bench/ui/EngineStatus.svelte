<!-- Loads the engine and says what is wrong with it. Without a problem it shows nothing. -->
<script lang="ts">
  import { gameData } from '../../game-data.svelte.ts';
  import { loadEngine, type Engine } from '../../sim/engine.browser.ts';
  import { TEXTS } from '../texts.ts';

  /**
   * `version` is what the server has now. `engine` stays the one this page has started with, `failed` says that it could not be loaded.
   * `without` says what the page can do until the engine is there. Then loading is not worth a word.
   */
  let { version, engine = $bindable(null), failed = $bindable(false), without }: { version: string | null; engine?: Engine | null; failed?: boolean; without?: string } = $props();

  const texts = TEXTS.engine;
  // Not before the script runs: without one the page would say forever that it loads.
  let loading = $state(false);

  $effect(() => {
    if (version !== null && !engine) void load(version);
  });

  async function load(wanted: string) {
    loading = true;
    try {
      engine = await loadEngine(wanted);
      gameData.build = engine.build;
      failed = false;
    } catch (error) {
      console.error(error);
      failed = true;
    }
    loading = false;
  }
</script>

<div role="status">
  {#if engine}
    {#if version !== null && version !== engine.version}
      <p>{texts.newData} <button type="button" onclick={() => location.reload()}>{texts.reload}</button></p>
    {/if}
  {:else if version === null}
    <!-- With `without` the server has said so itself. -->
    {#if without === undefined}<p>{texts.noData}</p>{/if}
  {:else if failed || (loading && without === undefined)}
    <p>
      {loading ? texts.loading : `${texts.failed} ${without ?? ''}`}
      <!-- Stays during the next attempt, so that the keyboard does not lose its place. -->
      {#if failed}<button type="button" onclick={() => load(version)}>{texts.retry}</button>{/if}
    </p>
  {/if}
</div>

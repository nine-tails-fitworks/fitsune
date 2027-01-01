<script lang="ts">
  import Ship from './Ship.svelte';

  let { typeId, name, size = 512 }: { typeId: number; name: string; /** In pixels, one of those EVE has. */ size?: 128 | 512 } = $props();
  let failed = $state<number>();

  // Svelte would write an onerror attribute into the HTML, which the policy blocks. The picture may also have failed
  // before this script runs.
  function watch(image: HTMLImageElement) {
    const fail = () => (failed = typeId);
    image.addEventListener('error', fail);
    if (image.complete && image.naturalWidth === 0) fail();
    return () => image.removeEventListener('error', fail);
  }
</script>

<div>
  {#if failed === typeId}
    <Ship {name} />
  {:else}
    <img src="https://images.evetech.net/types/{typeId}/render?size={size}" alt={name} loading="lazy" {@attach watch} />
  {/if}
</div>

<style>
  div {
    display: grid;
    align-items: center;
    /* As the pictures of EVE are, so that they are shown whole. */
    aspect-ratio: 1;
    overflow: hidden;
    color: var(--cream);
    background: var(--wall);
    border-radius: 8px;
  }

  img {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    object-fit: contain;
  }
</style>

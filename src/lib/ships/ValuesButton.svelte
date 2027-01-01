<!-- For fingers, which cannot point at a ship, whatever the size of the window is: opens the box of Peek.svelte. -->
<script lang="ts">
  import { HANGAR_TEXTS as texts } from '../hangar/texts.ts';

  let { name }: { name: string } = $props();
</script>

<button type="button" class="values" aria-expanded="false" aria-label="{texts.values}: {name}">{texts.values}</button>

<style>
  button {
    display: none;
    align-self: center;
    padding: 4px 8px;
    font-size: 13px;
  }

  @media (scripting: enabled) and ((hover: none) or (any-pointer: coarse)) {
    button {
      display: block;
    }
  }
</style>

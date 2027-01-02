<!-- What none of the numbers takes into account. Always in the page. -->
<script lang="ts">
  import { FLEET_TEXTS } from '../texts.ts';

  const texts = FLEET_TEXTS.missing;
  const id = $props.id();
</script>

<section aria-labelledby="{id}-title">
  <h2 id="{id}-title">{texts.title}</h2>
  <ul>{#each texts.items as item (item)}<li>{item}</li>{/each}</ul>
  <p>{texts.repair}</p>
  <p>{texts.falloff}</p>
</section>

<style>
  section {
    padding: 8px 12px 10px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
    gap: 2px 28px;
    margin: 0;
    padding-left: 20px;
    line-height: 1.3;
  }

  p {
    margin: 6px 0 0;
    font-size: 15px;
    line-height: 1.3;
  }
</style>

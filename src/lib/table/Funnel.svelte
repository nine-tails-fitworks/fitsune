<!-- The sign on the button of a filter. Filled as long as it filters. -->
<script lang="ts">
  let { on }: { on: boolean } = $props();
</script>

<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" class={{ on }}><path d="M2 2.5h12L9.6 8.2v5.3l-3.2-1.7V8.2z" /></svg>

<style>
  svg {
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5;
    stroke-linejoin: round;
  }

  .on {
    color: var(--lamp);
    fill: currentcolor;
  }
</style>

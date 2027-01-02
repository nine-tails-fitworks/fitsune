<!-- What the page answers, beside the form that was sent. It is there from the start, empty, so that a screen reader reads it out. -->
<script lang="ts">
  let { id, text }: { /** For the address of the form: without scripts the browser goes here. */ id: string; text: string } = $props();
</script>

<p role="status" tabindex="-1" {id}>{text}</p>

<style>
  p {
    flex: 0 0 100%;
    margin: 8px 0;
    padding: 6px 12px;
    background: var(--wall);
    border-radius: calc(10px * var(--round));
    scroll-margin: 8px;
  }

  p:empty {
    margin: 0;
    padding: 0;
  }
</style>

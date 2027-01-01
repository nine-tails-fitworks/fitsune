<!-- Where a fit from a video comes from. YouTube wants all three links wherever something of it is shown. -->
<script lang="ts">
  import { LIBRARY_TEXTS } from './texts.ts';

  let { video }: { video: string } = $props();
  const texts = LIBRARY_TEXTS.video;
</script>

<span class="links">
  <a href="https://www.youtube.com/watch?v={video}" target="_blank" rel="noopener noreferrer">{texts.from}<span class="hidden">{LIBRARY_TEXTS.newTab}</span></a>
  <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" aria-label={texts.termsOf}>{texts.terms}</a>
  <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" aria-label={texts.privacyOf}>{texts.privacy}</a>
</span>

<style>
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    font-size: 14px;
    line-height: 1.25;
  }
</style>

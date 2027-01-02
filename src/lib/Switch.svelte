<!-- The button of a form that switches something on or off. It says so in words as well. -->
<script module lang="ts">
  import { texts } from './i18n.ts';

  const TEXTS = texts({ de: { on: 'an', off: 'aus' }, en: { on: 'on', off: 'off' } });
</script>

<script lang="ts">
  let { on, label }: { on: boolean; label: string } = $props();
</script>

<button role="switch" aria-checked={on} aria-label={label}><span></span>{on ? TEXTS.on : TEXTS.off}</button>

<style>
  button {
    padding: 4px 10px;
  }

  span {
    position: relative;
    display: inline-block;
    width: 34px;
    height: 18px;
    margin-right: 6px;
    vertical-align: -3px;
    border: 2px solid;
    border-radius: calc(10px * var(--round));
  }

  span::after {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    content: '';
    background: currentColor;
    border-radius: 50%;
  }

  [aria-checked='true'] span::after {
    left: 18px;
  }

  [aria-checked='false'] {
    color: var(--print);
    background: transparent;
    border-color: var(--print);
  }
</style>

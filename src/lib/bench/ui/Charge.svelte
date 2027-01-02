<!-- A sort of ammunition: its picture, its name, what damage it does and of what kind it is. The same wherever one is shown. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Charge } from '../charge.ts';
  import { DAMAGE, TEXTS } from '../texts.ts';

  let {
    charge,
    large = false,
    beside,
    below,
    children,
  }: {
    /** `kind` is null for one that does not belong into the module. */
    charge: Omit<Charge, 'kind'> & { kind: Charge['kind'] | null };
    large?: boolean;
    /** At the end of the line with the name. */
    beside?: Snippet;
    /** At the end of the second line. */
    below?: Snippet;
    /** After the kind. */
    children?: Snippet;
  } = $props();
</script>

<span class={['charge', { large }]}>
  <!-- No alternative text: the name follows. -->
  <img src="https://images.evetech.net/types/{charge.typeId}/icon?size={large ? 64 : 32}" alt="" width={large ? 44 : 32} height={large ? 44 : 32} loading="lazy" />
  <span>
    <span class="line"><span class="name">{charge.name}</span>{' '}{@render beside?.()}</span>
    <small class="line">
      <span>{#each charge.marks as mark (mark)}<b class={mark}>{DAMAGE[mark]}</b>{' '}{/each}{charge.kind ? TEXTS.ammo.kinds[charge.kind] : ''}{@render children?.()}</span>{' '}
      {@render below?.()}
    </small>
  </span>
</span>

<style>
  .charge {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    align-items: center;
    line-height: 1.15;
    text-align: start;
  }

  .line {
    display: flex;
    gap: 0 8px;
    justify-content: space-between;
  }

  .name {
    overflow-wrap: anywhere;
  }

  .large .name {
    font-size: 18px;
    font-weight: 700;
  }

  small {
    font-size: 14px;
    font-weight: 400;
  }

  /* The colours of the damage in the values, on dark ground. The word says it without them. */
  b {
    display: inline-block;
    padding: 0 4px;
    font-size: 12px;
    line-height: 15px;
    color: var(--mark);
    background: var(--dark);
    border: 1px solid var(--mark);
    border-radius: calc(4px * var(--round));
  }

  .em {
    --mark: #7fb8ff;
  }

  .thermal {
    --mark: #ff8f70;
  }

  .kinetic {
    --mark: #c9d3d6;
  }

  .explosive {
    --mark: #ffc04a;
  }
</style>

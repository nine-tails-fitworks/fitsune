<!-- What state a module is in, by shape and by brightness. The same at the slots, in the overlay and on the button. The words stand beside it. -->
<script lang="ts" module>
  import type { Part } from '../sheet.ts';

  export const SIGNS = {
    offline: 'M10 4.5v5M6.3 6.6a5 5 0 1 0 7.4 0M4 16.5 16 3.5',
    online: 'M7.5 6v8M12.5 6v8',
    passive: 'M5.5 10.5 9 14l6-7.5',
    active: 'M7 4.8 15.5 10 7 15.2z',
    docked: 'M10 4v7M7 8.5l3 3 3-3M5.5 15h9',
    overload: 'M10 2.5c1 3.2 4.4 4.7 4.4 8.6a4.4 4.4 0 0 1-8.8 0c0-1.6.8-2.7 1.9-3.6C8.4 8.3 10 6 10 2.5z',
    problem: 'M10 1 19.5 18.5H.5zM10 7v5M10 15v.6',
    mutated: 'M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z',
  };
  export type SignName = keyof typeof SIGNS;

  /** Being online is all a passive module can do, so it is not off. */
  export const stateSign = ({ state, maxState }: Pick<Part, 'state' | 'maxState'>): SignName => (state === 'online' && maxState === 'online' ? 'passive' : state);
</script>

<script lang="ts">
  let { name }: { name: SignName } = $props();
</script>

<svg class={['sign', name]} viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d={SIGNS[name]} /></svg>

<style>
  .sign {
    flex: none;
    fill: none;
    stroke: var(--cream);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    background: var(--dark);
    border: 1px solid var(--cream);
    border-radius: 50%;
  }

  .offline {
    stroke: #ffb39f;
    border-color: #ffb39f;
  }

  .passive {
    stroke: var(--live);
    border-color: var(--live);
  }

  .active {
    fill: var(--ink);
    stroke: var(--ink);
    background: var(--live);
    border-color: var(--ink);
  }

  .overload {
    fill: var(--ink);
    stroke: none;
    background: var(--lamp);
    border-color: var(--ink);
  }

  .problem {
    fill: var(--coral);
    stroke: var(--ink);
    background: none;
    border: 0;
    border-radius: 0;
  }

  .mutated {
    fill: var(--live);
    stroke: none;
  }
</style>

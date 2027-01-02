<!-- What the adviser does with a question, from the first moment on. Asks the server every second until it is over. -->
<script lang="ts">
  import Fox from '../../art/Fox.svelte';
  import type { Progress } from '../../server/advisor/loop.ts';
  import { ADVISOR_TEXTS as texts } from '../texts.ts';

  /** `progress`: null when nobody works on it any more. `ms`: since it was asked. `onover`: gets the answer. */
  let { id, progress, ms, crew, onover }: { id: string; progress: Progress | null; ms: number; crew: number; onover: () => Promise<unknown> } = $props();

  const EVERY_MS = 1000;
  /** A server that hangs is one that does not answer. */
  const PATIENCE_MS = 10_000;

  let now = $derived(progress);
  let seconds = $derived(Math.floor(ms / 1000));
  let isLost = $state(false);

  // Each answer of the server plans the next question, so a slow one is not asked twice.
  $effect(() => {
    let began = performance.now() - ms;
    const since = () => Math.floor((performance.now() - began) / 1000);
    let heard = since();
    let timer: ReturnType<typeof setTimeout>;
    let isOver = false;
    async function look() {
      if (!document.hidden) {
        try {
          const response = await fetch(`/berater/${id}/stand`, { redirect: 'manual', signal: AbortSignal.timeout(PATIENCE_MS) });
          // The session is over: the page leads to the start.
          if (response.type === 'opaqueredirect' && !isOver) return void (await onover());
          // Deleted in another window, which the page says itself.
          const told = response.status === 404 ? null : response.ok ? ((await response.json()) as { state: string; progress: Progress | null; ms: number }) : undefined;
          if (told === undefined) throw new Error(String(response.status));
          if (isOver) return;
          if (told) {
            now = told.progress ?? (told.state === 'running' ? null : now);
            // An answer comes later than it was written, never earlier. This is also right after the computer has slept.
            began = Math.min(began, performance.now() - told.ms);
            heard = since();
          }
          isLost = false;
          if (told?.state !== 'running') await onover();
        } catch {
          if (isOver) return;
          isLost = true;
          seconds = heard;
        }
      }
      if (!isOver) timer = setTimeout(look, EVERY_MS);
    }
    timer = setTimeout(look, EVERY_MS);
    const clock = setInterval(() => {
      if (!isLost) seconds = since();
    }, 250);
    return () => {
      isOver = true;
      clearTimeout(timer);
      clearInterval(clock);
    };
  });
</script>

<div class={['progress', { still: isLost || !now }]}>
  <div class="fox"><Fox tails={crew} /></div>
  <div>
    {#if now}
      <p class="clock" role="timer">{isLost ? texts.heard(seconds) : texts.clock(seconds)}</p>
      <p class="small">{texts.done(now)}.{#if !isLost}{' '}{texts.stages[now.stage]}{/if}</p>
    {/if}
    <!-- Reads out what is added, not the clock. -->
    <div role="log" aria-label={texts.doing}>
      {#if now}
        <ol>
          {#each now.steps as { text, done, failed }, i (now.step - now.steps.length + i)}
            <li class={{ done, failed }} aria-current={done ? undefined : 'step'}>{text}{#if failed}: {texts.failed}{/if}</li>
          {/each}
        </ol>
      {/if}
      {#if isLost}<p class="problem">{texts.noAnswer}</p>
      {:else if !now}<p class="problem">{texts.gone}</p>{/if}
    </div>
  </div>
</div>

<style>
  .progress {
    display: grid;
    grid-template-columns: 76px minmax(0, 1fr);
    gap: 12px;
    align-items: start;
    margin-bottom: 8px;
    padding: 10px 14px;
    background: var(--floor);
    border-radius: calc(10px * var(--round));
  }

  p {
    margin: 0;
  }

  .clock {
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }

  .small {
    margin: 2px 0 6px;
    font-size: 15px;
    line-height: 1.3;
  }

  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    position: relative;
    padding: 2px 0 2px 24px;
    font-weight: 600;
    line-height: 1.3;
  }

  li.done {
    font-weight: 400;
  }

  li::before {
    position: absolute;
    top: 8px;
    left: 4px;
    width: 10px;
    height: 10px;
    background: var(--lamp);
    border-radius: 50%;
    content: '';
  }

  li.done::before {
    top: 2px;
    left: 2px;
    width: auto;
    height: auto;
    color: var(--lamp);
    background: none;
    content: '✓' / '';
  }

  li.failed::before {
    content: '–' / '';
  }

  .problem {
    font-weight: 600;
  }

  .fox {
    animation: work 0.7s ease-in-out infinite alternate;
  }

  li:not(.done)::before {
    animation: beat 0.7s ease-in-out infinite alternate;
  }

  .still .fox,
  .still li:not(.done)::before {
    animation: none;
  }

  @keyframes work {
    from {
      transform: rotate(-3deg);
    }

    to {
      transform: translateY(-5px) rotate(3deg);
    }
  }

  @keyframes beat {
    to {
      opacity: 0.35;
      transform: scale(0.7);
    }
  }

  @media (max-width: 500px) {
    .progress {
      grid-template-columns: 56px minmax(0, 1fr);
      gap: 8px;
      padding: 10px;
    }

    /* The running one stays in sight. */
    li:nth-last-child(n + 5) {
      display: none;
    }
  }

  /* Without scripts nobody asks, so nothing pretends to run. */
  @media (scripting: none) {
    .fox,
    li:not(.done)::before {
      animation: none;
    }
  }
</style>

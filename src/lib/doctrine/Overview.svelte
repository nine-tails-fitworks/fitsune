<!-- Who can fly the doctrine, for FCs. Everything it shows, the members see about themselves too. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      nobody: 'Noch gibt niemand etwas frei. Wer in der Gruppe ist, entscheidet das selbst unter „Meine Freigaben“.',
      position: (role: string, ships: string) => `${role}: ${ships}`,
      fly: (fly: number, sharing: number) => `${fly} von ${sharing} ${fly === 1 ? 'kann' : 'können'} das fliegen`,
      ready: (ready: number) => `${ready} ${ready === 1 ? 'hat' : 'haben'} ein Schiff bereit`,
      noScript: 'Die Namen zeigt Fitsune nur mit JavaScript.',
      quiet: (count: number) => `${count === 1 ? '1 hat' : `${count} haben`} nichts freigegeben.`,
      means: 'Bereit heißt: Schiff und alle Teile gehören dem Charakter, egal wo sie liegen. Ein Strich heißt: nicht freigegeben.',
    },
    en: {
      nobody: 'Nobody shares anything yet. Whoever is in the group decides that for themselves under “What I share”.',
      position: (role, ships) => `${role}: ${ships}`,
      fly: (fly, sharing) => `${fly} of ${sharing} can fly this`,
      ready: (ready) => `${ready} ${ready === 1 ? 'has' : 'have'} a ship ready`,
      noScript: 'Fitsune shows the names only with JavaScript.',
      quiet: (count) => `${count === 1 ? '1 shares' : `${count} share`} nothing.`,
      means: 'Ready means: the ship and all parts belong to the character, wherever they are. A dash means: not shared.',
    },
  });
</script>

<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import Who from './Who.svelte';
  import { ANSWER_TEXTS, fitText, isWaiting, oneWeek, progressText, weekText, type Answers, type Progress } from './answers.ts';
  import { roleText, type Role } from './types.ts';

  type Position = { role: Role; fits: { id: string; name: string; ship: string }[] };
  type Overview = { joined: number; sharing: number; positions: { fly: number; ready: number }[]; members: { name: string; answers: Record<string, Answers> }[] } & Progress;
  let { id, overview, positions }: { id: string; overview: Overview; positions: Position[] } = $props();

  const ASK_MS = 2000;
  /** The names of a position are only on the page while it is open: 500 members with 40 fits are 20,000 lines. */
  const open = $state<boolean[]>([]);
  const week = $derived(oneWeek(overview.members.flatMap(({ answers }) => Object.values(answers))));
  /** Who can fly it comes first, then by name. */
  const sorted = (fit: string) => overview.members.toSorted((a, b) => Number(b.answers[fit]?.fly === 'yes') - Number(a.answers[fit]?.fly === 'yes'));
  /** Newer than what the page came with, as long as something is being calculated. */
  let asked = $state<Progress | null>(null);
  const progress = $derived(asked ?? overview);
  const quiet = $derived(overview.joined - overview.sharing);

  $effect(() => {
    if (!isWaiting(overview)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    let pause = ASK_MS;
    const ask = async () => {
      try {
        const response = await fetch(`/doktrin/${id}/stand`, { redirect: 'error', headers: { accept: 'application/json' } });
        // Not the business of this account any more, or logged out.
        if (over || response.status === 404 || response.status === 401) return;
        if (!response.ok) throw new Error();
        const answer = (await response.json()) as Progress;
        if (over) return;
        asked = answer;
        pause = ASK_MS;
        if (!isWaiting(answer)) return void invalidateAll();
      } catch {
        pause = Math.min(pause * 2, 60_000);
      }
      if (!over) timer = setTimeout(ask, pause);
    };
    timer = setTimeout(ask, ASK_MS);
    return () => {
      over = true;
      clearTimeout(timer);
      asked = null;
    };
  });
</script>

<div>
  {#if overview.sharing === 0}
    <p>{TEXTS.nobody}</p>
  {:else}
    <p role="status">{progressText(progress)}</p>
    <ul>
      {#each positions as { role, fits }, i (i)}
        {const { fly, ready } = $derived(overview.positions[i]!)}
        <li>
          <details bind:open={open[i]}>
            <summary>
              <strong>{TEXTS.position(roleText(role), [...new Set(fits.map(({ ship }) => ship))].join(', '))}</strong>
              <!-- Two positions can have the same ship. -->
              {#if fits.length === 1 && fits[0]!.name !== fits[0]!.ship}<span class="fit" title={fits[0]!.name}>{fits[0]!.name}</span>{/if}
              <span>{TEXTS.fly(fly, overview.sharing)}, {TEXTS.ready(ready)}</span>
            </summary>
            {#if open[i]}
              {#each fits as fit (fit.id)}
                {#if fits.length > 1}<h3>{fitText({ ship: fit.ship, fit: fit.name })}</h3>{/if}
                <Who rows={sorted(fit.id).map(({ name, answers }) => ({ name, answers: answers[fit.id] }))} label={fitText({ ship: fit.ship, fit: fit.name })} {week} />
              {/each}
            {:else}
              <noscript>{TEXTS.noScript}</noscript>
            {/if}
          </details>
        </li>
      {/each}
    </ul>
    <p>{TEXTS.quiet(quiet)} {TEXTS.means} {weekText(week)} {ANSWER_TEXTS.unknown}</p>
  {/if}
</div>

<style>
  div,
  ul {
    display: grid;
    gap: 6px;
    align-content: start;
    line-height: 1.3;
  }

  :is(h3, p, ul) {
    margin: 0;
    padding: 0;
  }

  [role='status']:empty {
    display: none;
  }

  li {
    list-style: none;
  }

  details {
    padding: 0 10px;
    border: 2px solid var(--paper-line);
    border-radius: calc(8px * var(--round));
  }

  summary {
    min-height: 44px;
    padding: 4px 0;
    cursor: pointer;
    outline-offset: -2px;
  }

  summary span {
    display: block;
    padding-left: 16px;
  }

  .fit {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>

<!-- What the chosen pilot has to train for the fit of now, and all it needs from zero. Both go into a skill plan of the game. -->
<script module lang="ts">
  import { texts } from '../../i18n.ts';

  const TEXTS = texts({
    de: {
      working: 'Wird gerechnet …',
      failed: 'Das ließ sich nicht rechnen.',
      forPilot: (name: string) => `Für ${name}`,
      untrained: 'Ohne Skills',
      noPilot: 'Für deinen Charakter',
      choose: 'Die Werte gelten gerade mit allen Skills auf V. Wähle unter „Pilot“ einen Charakter, dann steht hier, was ihm fehlt.',
      flies: 'Zum Fliegen fehlen:',
      fits: 'Damit CPU, Powergrid und der Rest reichen:',
      nothing: 'Es fehlt kein Skill. Der Fit lässt sich so fliegen.',
      ready: 'Zum Fliegen fehlt kein Skill.',
      never: 'CPU, Powergrid oder etwas anderes reicht auch mit besseren Skills nicht. Dafür muss sich der Fit ändern.',
      all: 'Alles von null an',
      allText: 'Jeder Skill, den die Teile dieses Fits brauchen, zum Beispiel für andere Piloten.',
      none: 'Dieser Fit braucht keine Skills.',
    },
    en: {
      working: 'Calculating …',
      failed: 'This could not be calculated.',
      forPilot: (name) => `For ${name}`,
      untrained: 'Without skills',
      noPilot: 'For your character',
      choose: 'The values are for all skills at V right now. Choose a character under “Pilot”, and you see here what they lack.',
      flies: 'Missing to fly it:',
      fits: 'To have enough CPU, powergrid and the rest:',
      nothing: 'No skill is missing. The fit can be flown like this.',
      ready: 'No skill is missing to fly it.',
      never: 'CPU, powergrid or something else is not enough even with better skills. The fit has to change for that.',
      all: 'Everything from zero',
      allText: 'Every skill the parts of this fit need, for other pilots for example.',
      none: 'This fit needs no skills.',
    },
  });
</script>

<script lang="ts">
  import { LEVELS } from '../../library/fly.ts';
  import SkillPlan from '../../SkillPlan.svelte';
  import { skillPlan } from '../../sim/skills.ts';
  import { neededFor, trainingFor } from '../../sim/training.ts';
  import type { Bench } from '../bench.svelte.ts';
  import Dialog from './Dialog.svelte';

  /** `pilot` is the name of the chosen character. */
  let { bench, pilot, title, onclose }: { bench: Bench; pilot: string | null; title: string; onclose: () => void } = $props();

  const id = $props.id();
  /** Null for all skills at V. */
  const have = $derived(bench.pilot?.skills ?? (bench.choice.pilot === 'none' ? {} : null));
  // The window is drawn first.
  const work = $derived.by(() => {
    const [fit, skills, sde] = [bench.flown, have, bench.sde];
    return new Promise<{ all: string[]; own: { flies: string[]; fits: string[] | null; plan: string[] } | null }>((done, fail) => setTimeout(() => {
      try {
        const all = skillPlan(neededFor(fit, sde), {}, sde);
        if (!skills) return done({ all, own: null });
        const { flies, fits } = trainingFor(fit, skills, sde);
        const named = ({ typeId, required }: { typeId: number; required: number }) => `${sde.type(typeId)!.name} ${LEVELS[required]}`;
        done({ all, own: { flies: flies.map(named), fits: fits && fits.map(named), plan: skillPlan([...flies, ...(fits ?? [])], skills, sde) } });
      } catch (error) {
        console.error(error);
        fail(error);
      }
    }, 30));
  });
</script>

{#snippet list(heading: string, skills: string[])}
  <p><strong>{heading}</strong></p>
  <ul>{#each skills as skill (skill)}<li>{skill}</li>{/each}</ul>
{/snippet}

<Dialog {title} {onclose}>
  <div class="training">
    {#await work}
      <p role="status">{TEXTS.working}</p>
    {:then { all, own }}
      <section aria-labelledby="{id}-own">
        <h3 id="{id}-own">{pilot && bench.pilot ? TEXTS.forPilot(pilot) : own ? TEXTS.untrained : TEXTS.noPilot}</h3>
        {#if !own}
          <p>{TEXTS.choose}</p>
        {:else}
          {#if own.flies.length > 0}{@render list(TEXTS.flies, own.flies)}{:else}<p>{own.fits ? TEXTS.ready : TEXTS.nothing}</p>{/if}
          {#if own.fits?.length}{@render list(TEXTS.fits, own.fits)}{:else if own.fits}<p>{TEXTS.never}</p>{/if}
          <SkillPlan plan={own.plan} about={pilot ?? TEXTS.untrained} />
        {/if}
      </section>
      <section aria-labelledby="{id}-all">
        <h3 id="{id}-all">{TEXTS.all}</h3>
        <p>{all.length > 0 ? TEXTS.allText : TEXTS.none}</p>
        <SkillPlan plan={all} about={TEXTS.all} />
      </section>
    {:catch}
      <p role="alert">{TEXTS.failed}</p>
    {/await}
  </div>
</Dialog>

<style>
  .training {
    padding: 4px 16px 18px;
    overflow-y: auto;
  }

  section + section {
    margin-top: 16px;
  }

  h3,
  p {
    margin: 4px 0;
  }

  ul {
    margin: 0;
    padding-left: 20px;
    columns: 2 220px;
  }
</style>

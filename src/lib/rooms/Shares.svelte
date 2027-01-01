<!-- What the own characters share with the FCs of a room, and what those see of it. -->
<script module lang="ts">
  import { texts } from '../i18n.ts';

  const TEXTS = texts({
    de: {
      title: 'Meine Freigaben',
      see: 'FCs, Doktrin-Manager und Leitung sehen den Namen des Charakters, zu jedem Fit nur ja, nein, unbekannt oder nicht freigegeben, und aus welcher Woche die Daten sind. Skills, Teile, Orte und Gründe sehen sie nicht, auch nicht, welche Charaktere zusammengehören.',
      off: '„Kann ich fliegen“ ist an, bis du es ausschaltest. „Habe ich bereit“ ist aus, bis du es einschaltest. Ausschalten löscht die Antworten sofort. Nach 90 Tagen ohne Besuch geht beides von selbst aus.',
      fly: { label: '„Kann ich fliegen“ zeigen', text: 'Ja oder Nein zu jedem Fit, nach deinen Skills.', lacks: '„Skills und Implantate“ fehlt' },
      ready: { label: '„Habe ich bereit“ zeigen', text: 'Ja, wenn Schiff und alle Teile diesem Charakter gehören, egal wo sie liegen.', lacks: '„Besitz und Verträge“ fehlt' },
      therefore: ', deshalb steht dort „unbekannt“.',
      crew: 'Zur Crew',
      now: 'Das sehen FCs gerade',
      when: 'Gerechnet wird, wenn ein FC die Doktrin öffnet.',
      nothingYet: 'Noch nichts: Es gibt keine veröffentlichte Doktrin für alle.',
      nothing: 'Nichts. Du zählst nur mit bei „haben nichts freigegeben“.',
      asked: (count: number) => `In den letzten 30 Tagen gefragt (${count})`,
      onlyYou: 'Nur du siehst das.',
    },
    en: {
      title: 'What I share',
      see: 'FCs, doctrine managers and the lead see the name of the character, for each fit only yes, no, unknown or not shared, and which week the data is from. They do not see skills, parts, places or reasons, nor which characters belong together.',
      off: '“I can fly it” is on until you switch it off. “I have it ready” is off until you switch it on. Switching off deletes the answers at once. After 90 days without a visit both switch off by themselves.',
      fly: { label: 'Show “I can fly it”', text: 'Yes or no for each fit, by your skills.', lacks: '“Skills and implants” is missing' },
      ready: { label: 'Show “I have it ready”', text: 'Yes if the ship and all parts belong to this character, wherever they are.', lacks: '“Assets and contracts” is missing' },
      therefore: ', so it says “unknown” there.',
      crew: 'To the crew',
      now: 'What FCs see right now',
      when: 'It is calculated when an FC opens the doctrine.',
      nothingYet: 'Nothing yet: there is no published doctrine for everybody.',
      nothing: 'Nothing. You are only counted among those who “share nothing”.',
      asked: (count) => `Asked in the last 30 days (${count})`,
      onlyYou: 'Only you see this.',
    },
  });
</script>

<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import { enhance } from '../forms.ts';
  import Switch from '../Switch.svelte';
  import { ANSWER_TEXTS, answerText, askedText, fitText, oneWeek, weekText, type Answers, type Asked } from '../doctrine/answers.ts';

  type Share = {
    id: number; name: string; fly: boolean; ready: boolean;
    /** Fitsune may read them. */
    skills: boolean; assets: boolean;
    lines: (Answers & { doctrineId: string; doctrine: string; fitId: string; fit: string; ship: string })[];
    asked: Asked[];
  };
  let { shares, inPlace }: { shares: Share[]; inPlace: SubmitFunction } = $props();

  const SWITCHES = [{ what: 'fly', needs: 'skills' }, { what: 'ready', needs: 'assets' }] as const;
</script>

<section class="card about" aria-labelledby="shares">
  <h2 id="shares">{TEXTS.title}</h2>
  <p>{TEXTS.see} {ANSWER_TEXTS.together}</p>
  <p>{ANSWER_TEXTS.risk}</p>
  <p>{TEXTS.off}</p>
</section>
{#each shares as share (share.id)}
  {const week = $derived(oneWeek(share.lines))}
  <section class="card share" aria-labelledby="share-{share.id}">
    <div>
      <h2 id="share-{share.id}">{share.name}</h2>
      {#each SWITCHES as { what, needs } (what)}
        {const { label, text, lacks } = $derived(TEXTS[what])}
        <div class="line">
          <p><strong>{label}.</strong> {text}{#if share[what] && !share[needs]}{' '}<strong>{lacks}</strong>{TEXTS.therefore} <a href="/crew">{TEXTS.crew}</a>{/if}</p>
          <form method="post" action="?/share&freigaben" {@attach enhance(inPlace)}>
            <input type="hidden" name="character" value={share.id} />
            <input type="hidden" name="what" value={what} />
            <input type="hidden" name="on" value={String(!share[what])} />
            <Switch on={share[what]} label="{label}: {share.name}" />
          </form>
        </div>
      {/each}
    </div>
    <div>
      <h3>{TEXTS.now}</h3>
      {#if share.lines.length > 0}
        <p>{weekText(week)} {ANSWER_TEXTS.unknown} {TEXTS.when}</p>
        <div class="doctrines">
          {#each Map.groupBy(share.lines, ({ doctrineId }) => doctrineId) as [id, lines] (id)}
            <section>
              <h4><a href="/doktrin/{id}">{lines[0]!.doctrine}</a></h4>
              <ul>
                {#each lines as line (line.fitId)}<li><strong>{fitText(line)}</strong> {answerText(line, week)}</li>{/each}
              </ul>
            </section>
          {/each}
        </div>
      {:else}
        <p>{share.fly || share.ready ? TEXTS.nothingYet : TEXTS.nothing}</p>
      {/if}
      {#if share.asked.length > 0}
        <details>
          <summary>{TEXTS.asked(share.asked.length)}</summary>
          <p>{TEXTS.onlyYou}</p>
          <ul>
            {#each share.asked as asked, i (i)}<li>{askedText(asked)}</li>{/each}
          </ul>
        </details>
      {/if}
    </div>
  </section>
{/each}

<style>
  .card,
  .card div:not(.line),
  .card ul {
    display: grid;
    gap: 6px;
    align-content: start;
    min-width: 0;
    line-height: 1.3;
  }

  .card {
    margin-bottom: 10px;
  }

  .card .doctrines {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    gap: 6px 24px;
  }

  /* The switches beside what they do. */
  @media (min-width: 1000px) {
    .share {
      grid-template-columns: 2fr 3fr;
      gap: 6px 32px;
    }
  }

  :is(h2, h3, h4, p, ul) {
    margin: 0;
    padding: 0;
  }

  li {
    list-style: none;
  }

  h4 a {
    display: flex;
    align-items: center;
    width: fit-content;
    min-width: 44px;
    min-height: 44px;
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 2px 10px;
  }

  .line > p {
    flex: 1 1 200px;
  }

  summary {
    min-height: 44px;
    padding: 10px 0;
    cursor: pointer;
  }
</style>

<script lang="ts">
  import type { MidiLayer } from '$lib/stores/rack';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import {
    noteFires,
    noteIsHighlighted,
    type ModuleTriggerSource
  } from '$lib/stores/midiTrigger';
  import { analyseMidiTiming, formatMidiTiming } from '$lib/stores/midiTiming';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';

  interface Props {
    color: string;
    midiLayer: MidiLayer;
    moduleId: string;
    source?: ModuleTriggerSource;
    density?: number;
    behavior?: 'trigger' | 'modulation';
    compact?: boolean;
  }

  let {
    color,
    midiLayer,
    moduleId,
    source = 'audio',
    density = 100,
    behavior = 'trigger',
    compact = false
  }: Props = $props();

  const td = $derived($transportDisplay);
  const bpm = $derived(td.bpm);
  const windowSize = 8;
  const windowStart = $derived(td.time - windowSize / 2);

  // Index is carried through the filter because DENSITY is keyed on a note's
  // position in the part, not on its time — dropping it here would make the
  // lane dim a different set of notes than the engine actually skips.
  // Retained notes keep their identity as the time window moves.
  const indexedNotes = $derived(midiLayer.notes.map((note, index) => ({ note, index })));
  const visibleNotes = $derived(
    indexedNotes.filter(
        ({ note }) =>
          note.time >= windowStart - 0.1 && note.time <= windowSize / 2 + td.time + 0.1
      )
  );

  const active = $derived(source === 'midi');

  /**
   * What the part looks like on the way in. Strictly a readout -- nothing here
   * touches a note. Recomputed only when the part or the beat grid changes,
   * not per frame: it walks every note in the file.
   */
  const timing = $derived(analyseMidiTiming(midiLayer, $analysisBeatGrid, bpm));
  const timingLabel = $derived(formatMidiTiming(timing));
</script>

<div
  class="module-midi-lane"
  title={compact ? `${midiLayer.name} · AS IMPORTED ${timingLabel} · ${timing.noteCount} notes` : undefined}
  data-midi-identity={midiLayer.identity ?? midiLayer.name}
  data-midi-source={source}
  data-midi-kept={midiLayer.notes.filter((note, index) => noteFires(index, note.velocity, density / 100)).length}
  data-midi-total={midiLayer.notes.length}
  data-midi-density={Math.round(density)}
>
{#if !compact}
<div class="midi-timing-bar">
  <span class="midi-trigger-label">AS IMPORTED</span>
  <span
    class="midi-timing"
    class:is-loose={!timing.quantised}
    title="How this part arrived: the grid it fits, the share of notes on it, and the median distance from it{timing.swingRatio !==
    null
      ? `, swing ${Math.round(timing.swingRatio * 100)}%`
      : ''}. Read-only — notes are never altered. Measured against the transport tempo, so a part written at another BPM reads loose."
  >
    {timingLabel}
  </span>
  <span class="midi-timing-count">{timing.noteCount} notes</span>
</div>
{/if}

<div
  style="position:relative;flex:1;min-height:0;background:#08090a;border-bottom:1px solid #0d0e0f;overflow:hidden;box-shadow:inset 0 2px 6px rgba(0,0,0,0.8)"
>
  <div
    style="position:absolute;left:50%;top:0;bottom:0;width:1px;background:{color};box-shadow:0 0 6px {color}88,0 0 12px {color}44;z-index:5"
  ></div>
  <div
    style="position:absolute;left:calc(50% - 12px);top:0;bottom:0;width:24px;background:radial-gradient(ellipse at center,{color}15,transparent 70%);z-index:1;pointer-events:none"
  ></div>
  <!-- Move one track on the song clock; each retained note keeps its static
       position. The track has the viewport's width, so percentages stay exact. -->
  <div style="position:absolute;inset:0;z-index:2" style:transform={`translateX(${-windowStart / windowSize * 100}%)`}>
  {#each visibleNotes as { note, index } (note.time + '-' + note.note + '-' + index)}
    {@const pct = (note.time / windowSize) * 100}
    {@const fires = !active || noteFires(index, note.velocity, density / 100)}
    {@const opacity = Math.min(1, note.velocity / 127)}
    {@const glow = noteIsHighlighted(note.time, td.time, midiLayer.duration, td.playing) && fires}
    <!-- Notes DENSITY drops are drawn faint rather than hidden, so turning the
         dial shows which hits were thinned out instead of silently shortening
         the lane. -->
    <div
      style="position:absolute;left:{pct}%;top:2px;bottom:2px;width:{glow ? 2 : 1}px;background:{fires
        ? color
        : '#3a4050'};opacity:{glow ? 1 : fires ? opacity * 0.7 + 0.15 : 0.25};box-shadow:{glow
        ? `0 0 6px ${color}`
        : 'none'};z-index:2"
    ></div>
  {/each}
  </div>
</div>
</div>

<style>
  .module-midi-lane {
    flex-shrink: 0;
    height: var(--module-midi-lane-height, 46px);
    min-height: var(--module-midi-lane-height, 46px);
    max-height: var(--module-midi-lane-height, 46px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .midi-trigger-label {
    font-family: var(--font-ui);
    font-size: 6.5px;
    font-weight: 500;
    letter-spacing: 0.1em;
    color: #3a4050;
    flex-shrink: 0;
  }

  /* Amber for a loose part, dim for a tight one: the interesting case is the
     one that did not arrive on a grid. */
  .midi-timing-bar {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 1px 6px 2px;
    background: #0b0c0e;
    border-bottom: 1px solid #0d0e0f;
    flex-shrink: 0;
  }

  .midi-timing-count {
    font-family: var(--font-mono);
    font-size: 6.5px;
    color: #3a4050;
    margin-left: auto;
    flex-shrink: 0;
  }

  .midi-timing {
    font-family: var(--font-mono);
    font-size: 6.5px;
    color: #4a5260;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: help;
  }

  .midi-timing.is-loose {
    color: #8a6a3a;
  }
</style>

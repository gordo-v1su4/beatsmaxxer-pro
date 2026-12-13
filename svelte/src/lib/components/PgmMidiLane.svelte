<script lang="ts">
  import { midiChannels, pgmMidiChannelIds, addMidiChannels } from '$lib/stores/midiChannels';
  import { transportDisplay } from '$lib/stores/transportDisplay';

  const parts = $derived($midiChannels.filter(part => $pgmMidiChannelIds.includes(part.id)));
  const start = $derived($transportDisplay.time - 4);
  let midiInput=$state<HTMLInputElement>();
  let loading=$state(false);
  let error=$state('');
  async function loadMidi(event:Event) {
    const input=event.currentTarget as HTMLInputElement;
    const files=[...(input.files??[])];input.value='';
    if(!files.length)return;
    loading=true;error='';
    try {
      const added=await addMidiChannels(files);
      if(!added.length)error='No MIDI notes found. Existing parts are unchanged.';
    } catch(cause) {error=cause instanceof Error?cause.message:'Could not load MIDI.';}
    finally {loading=false;}
  }
</script>

<div class="pgm-midi-input" aria-label="Global MIDI input" data-song-time={$transportDisplay.time}>
  <div class="label">CUT MIDI · {parts.length}/{$midiChannels.length}</div>
  <input bind:this={midiInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" multiple hidden onchange={loadMidi} aria-label="Global cut MIDI files" />
  <button type="button" disabled={loading} onclick={()=>midiInput?.click()} aria-label="Load global cut MIDI">{loading?'LOADING…':'LOAD MIDI'}</button>
  {#if error}<div class="empty" role="alert">{error}</div>{/if}
  {#if parts.length}
    <svg viewBox="0 0 800 120" role="img" aria-label="Selected MIDI parts scrolling past the playhead">
      <title>{parts.map(part=>part.name).join(' + ')} · input notes; cuts also follow accent and effect timing</title>
      {#each parts as part, row (part.id)}
        {#each part.onsets.filter(time=>time>=start && time<=start+8) as time (time)}
          <line x1={(time-start)*100} x2={(time-start)*100} y1={row*120/parts.length+5} y2={(row+1)*120/parts.length-5} stroke={part.color} stroke-width="4" />
        {/each}
      {/each}
      <line x1="400" x2="400" y1="0" y2="120" stroke="#c4e6de" stroke-width="3" />
    </svg>
  {:else}
    <div class="empty">{$midiChannels.length?'SELECT CUT PARTS IN TOP MIDI MENU':'NO CUT PARTS'}</div>
  {/if}
</div>

<style>
  .pgm-midi-input {
    display: grid;
    grid-template-columns: minmax(0,1fr) auto;
    align-items: center;
    gap: 4px;
    font: 500 9px/1.3 var(--font-ui);
    letter-spacing: .04em;
    color: var(--ink-dim);
  }
  .label { text-align: left; font-variant-numeric: tabular-nums; }
  svg, .empty { grid-column: 1 / -1; background: #090c0d; border-radius: var(--control-radius); }
  svg { display: block; width: 100%; height: 32px; }
  .empty { padding: 5px 4px; }
  button { min-inline-size: 74px; margin: 0; cursor: pointer; }
  button:focus-visible { outline-offset: -2px; }
</style>

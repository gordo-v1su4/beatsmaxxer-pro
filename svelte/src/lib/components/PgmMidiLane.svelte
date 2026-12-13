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
  <div class="label">CUT MIDI · {parts.length}/{$midiChannels.length} PARTS</div>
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
  .pgm-midi-input { flex-shrink:0; border:1px solid #222a2d; background:#090c0d; border-radius:2px; overflow:hidden; }
  .label { padding:3px 4px; font:7px var(--font-mono); color:#6c9b90; }
  svg { display:block; width:100%; height:32px; }
  .empty { padding:5px 4px; font:7px var(--font-mono); color:#6a7a8a; }
  button { margin:2px 4px; padding:3px 5px; border:0; border-radius:2px; background:var(--surface-raised); color:#6c9b90; font:7px var(--font-mono); cursor:pointer; }
  button:focus-visible { outline:1px solid #6c9b90; outline-offset:2px; }
</style>

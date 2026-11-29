import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { audioEngine } from '$lib/audio';
import { importTimingFiles, timingInput } from '$lib/stores/timingSignals';
import { activeChannelId, clearMidiChannels, midiChannels, pgmMidiChannelIds } from '$lib/stores/midiChannels';
import { timingSettings } from '$lib/stores/timing';

function part(name: string) {
  const track = [0,255,81,3,7,83,0, 131,96,144,60,100, 0,255,81,3,9,39,192, 131,96,144,62,80, 0,255,47,0];
  return new File([Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,0,track.length,...track])], `Redline (Remastered) (${name}).mid`);
}

beforeEach(() => {
  vi.restoreAllMocks();
  clearMidiChannels();
  timingInput.set(null);
});

describe('shared user MIDI import', () => {
  it('makes all nine imported parts available to Timing and Perform with the original tempo-map seconds', async () => {
    await importTimingFiles(['Bass','Drums','Vocals','Synth','Backing Vocals','FX','Guitar','Keyboard','Percussion'].map(part));
    const timing = get(timingInput)!, perform = get(midiChannels);
    expect(timing.midi).toHaveLength(9);
    expect(perform).toHaveLength(9);
    expect(timing.midi.map(channel => channel.name)).toEqual(perform.map(channel => channel.name));
    expect(perform[0]!.name).toBe('BASS');
    expect(perform[0]!.notes?.map(note => note.time)).toEqual([0.48,1.08]);
    expect(perform[0]!.notes).toBe(timing.midi[0]!.notes);
    expect(perform[0]!.identity).toContain('Redline (Remastered) (Bass).mid');
  });

  it('replaces a reimported set without duplicates and preserves selected parts by name', async () => {
    await importTimingFiles([part('Bass'),part('Synth')]);
    const oldBass = get(midiChannels)[0]!;
    pgmMidiChannelIds.set([oldBass.id]); activeChannelId.set(oldBass.id);
    await importTimingFiles([part('Synth'),part('Bass'),part('Vocals')]);
    const channels = get(midiChannels), bass = channels.find(channel => channel.name === 'BASS')!;
    expect(channels).toHaveLength(3);
    expect(get(pgmMidiChannelIds)).toEqual([bass.id]);
    expect(get(activeChannelId)).toBe(bass.id);
  });

  it('preserves both previous sets when a file is malformed or the song changes during parsing', async () => {
    await importTimingFiles([part('Bass')]);
    const before = { timing: get(timingInput), perform: get(midiChannels) };
    await expect(importTimingFiles([part('Synth'),new File(['bad'],'broken.mid')])).rejects.toThrow();
    expect(get(timingInput)).toBe(before.timing); expect(get(midiChannels)).toBe(before.perform);
    vi.spyOn(audioEngine,'getUploadedTrackLoadGeneration').mockReturnValueOnce(1).mockReturnValue(2);
    await expect(importTimingFiles([part('Vocals')])).rejects.toThrow('Song changed during import');
    expect(get(timingInput)).toBe(before.timing); expect(get(midiChannels)).toBe(before.perform);
  });

  it('migrates existing global and deck filename selections when part labels normalize', async () => {
    const previous = get(timingSettings);
    try {
      timingSettings.set({ ...previous,
        trigger: { ...previous.trigger, source: 'midi', channel: 'Redline (Remastered) (Bass).mid' },
        deckTriggers: { 'top-0': { ...previous.trigger, source: 'midi-repeats', channel: 'Redline (Remastered) (Synth).mid' } }
      });
      await importTimingFiles([part('Bass'),part('Synth')]);
      expect(get(timingSettings).trigger.channel).toBe('BASS');
      expect(get(timingSettings).deckTriggers?.['top-0']?.channel).toBe('SYNTH');
    } finally { timingSettings.set(previous); }
  });
});

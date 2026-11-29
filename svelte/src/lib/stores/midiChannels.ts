import { derived, get, writable } from 'svelte/store';
import { parseMidi } from '$lib/audio/MidiParser';
import { syncMidiUiFromLoadedParts } from '$lib/stores/rackUi';
import type { MidiLayer } from '$lib/stores/rack';

/**
 * A trigger channel: one instrument's note times, taken from a stem's .mid.
 *
 * Separate from `midiLayers` in stores/rack, which is keyed by module id and
 * answers "what part is this effect playing to". A channel answers the earlier
 * question — "what is the drummer doing" — and is not bound to a slot, because
 * you pick the channel first and decide what it drives second.
 */
export interface MidiChannel {
  id: string;
  /** Instrument name, taken from the filename's trailing (Parens) when present. */
  name: string;
  /** Chord-collapsed onset times in seconds from song start. */
  onsets: number[];
  /** Every note time before collapsing — kept for the density readout. */
  noteCount: number;
  /** Time of the last note. Not the song length; a stem can stop early. */
  duration: number;
  /** First note. Backing vocals that enter at 115s should read as entering late. */
  firstOnset: number;
  color: string;
  /** Rack imports retain this exact parsed note-array identity. */
  notes?: MidiLayer['notes'];
  /** Stable display identity; parsed notes remain the runtime identity. */
  identity?: string;
}

/**
 * Simultaneous notes are one hit.
 *
 * The Synth stem is 1445 notes with a median gap of zero — it is chords, and
 * drawing a tick per note paints a solid bar that says nothing. What a trigger
 * channel wants is attacks, so notes inside one window collapse to the first.
 * 25ms is below the shortest musical gap at any sane tempo (a 32nd at 200bpm is
 * 37ms) and above the few-millisecond spread of a strummed or humanised chord.
 */
const CHORD_WINDOW_SECONDS = 0.025;

export function collapseToOnsets(times: readonly number[]): number[] {
  const sorted = [...times].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of sorted) {
    if (out.length === 0 || t - out[out.length - 1] > CHORD_WINDOW_SECONDS) out.push(t);
  }
  return out;
}

/**
 * Stem exports are named "Track (Instrument).mid". Fall back to the bare
 * filename so a hand-named part still gets a usable label.
 */
export function channelNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.mid[i]?$/i, '');
  const paren = base.match(/\(([^)]+)\)\s*$/);
  return (paren?.[1] ?? base).trim().toUpperCase();
}

/**
 * Fixed palette rather than per-channel hues pulled from the effect catalog:
 * these lanes sit under the cut lanes, and giving them the same saturated
 * colours as the effects made the dock read as confetti. One family, varied
 * only enough to tell eight lanes apart.
 */
const CHANNEL_COLORS = [
  '#5fb8ff',
  '#4fd6e8',
  '#7aa2ff',
  '#8f9dff',
  '#5eead4',
  '#9d7bff',
  '#67b7a4',
  '#a0b4ff'
];

export const midiChannels = writable<MidiChannel[]>([]);
export const pgmMidiChannelIds = writable<string[]>([]);
export const pgmMidiNotes = derived([midiChannels, pgmMidiChannelIds], ([channels, selected]) => {
  const onsets = collapseToOnsets(channels.filter(channel => selected.includes(channel.id)).flatMap(channel => channel.onsets));
  return onsets.length ? onsets.map(time => ({ time })) : undefined;
});

/** Which channel the trigger lane and the FX trigger route are reading. */
export const activeChannelId = writable<string | null>(null);

export const activeChannel = derived(
  [midiChannels, activeChannelId],
  ([channels, id]) => channels.find((c) => c.id === id) ?? null
);

let channelSeq = 0;

/** Restore parsed events while reserving generated IDs for later imports. */
export function restoreMidiChannels(channels: MidiChannel[], activeId: string | null) {
  for(const channel of channels){
    const match=/^midi-(\d+)$/.exec(channel.id);
    if(match&&Number.isSafeInteger(Number(match[1])+1))channelSeq=Math.max(channelSeq,Number(match[1])+1);
  }
  midiChannels.set(channels); activeChannelId.set(activeId);
  pgmMidiChannelIds.set([]);
}

export function loadBundledMidiChannels(stems: readonly { name: string; notes?: MidiLayer['notes'] }[]) {
  const channels = stems.flatMap(({ name, notes = [] }, index) => {
    const noteOns = notes.filter(note => Number.isFinite(note.time) && note.time >= 0 && note.velocity > 0);
    const onsets = collapseToOnsets(noteOns.map(note => note.time));
    if (onsets.length === 0) return [];
    return [{ id: `demo-midi-${index}`, name: name.toUpperCase(), onsets, notes: noteOns,
      noteCount: noteOns.length, firstOnset: onsets[0], duration: onsets.at(-1)!, color: CHANNEL_COLORS[index % CHANNEL_COLORS.length] }];
  });
  restoreMidiChannels(channels, channels[0]?.id ?? null);
  pgmMidiChannelIds.set(channels.map(channel => channel.id));
}

/** Timing's file picker replaces its set; publish the same parsed notes to
 * Perform while retaining the user's active and selected instrument parts. */
export function replaceImportedMidiChannels(parts: readonly {
  fileName: string; identity: string; notes: MidiLayer['notes'];
}[]) {
  const previous = get(midiChannels);
  const selected = get(pgmMidiChannelIds);
  const selectedNames = new Set(previous.filter(channel => selected.includes(channel.id)).map(channel => channel.name));
  const activeName = previous.find(channel => channel.id === get(activeChannelId))?.name;
  const channels = parts.flatMap(part => {
    const onsets = collapseToOnsets(part.notes.map(note => note.time));
    if (!onsets.length) return [];
    const sequence = channelSeq++;
    return [{ id: `midi-${sequence}`, name: channelNameFromFile(part.fileName), identity: part.identity,
      notes: part.notes, onsets, noteCount: part.notes.length,
      duration: part.notes.reduce((last, note) => Math.max(last, note.time), 0),
      firstOnset: onsets[0]!, color: CHANNEL_COLORS[sequence % CHANNEL_COLORS.length]! }];
  });
  restoreMidiChannels(channels, channels.find(channel => channel.name === activeName)?.id ?? channels[0]?.id ?? null);
  pgmMidiChannelIds.set(channels.filter(channel => selectedNames.has(channel.name)).map(channel => channel.id));
  syncMidiUiFromLoadedParts();
  return channels;
}

export async function addMidiChannels(files: File[]): Promise<MidiChannel[]> {
  const added: MidiChannel[] = [];
  for (const file of files) {
    try {
      const data = parseMidi(await file.arrayBuffer());
      if (data.notes.length === 0) continue;
      const times = data.notes.map((n) => n.time);
      const onsets = collapseToOnsets(times);
      added.push({
        id: `midi-${channelSeq++}`,
        identity: `${file.name}:${file.size}:${file.lastModified}`,
        name: channelNameFromFile(file.name),
        onsets,
        noteCount: data.notes.length,
        duration: data.duration,
        firstOnset: onsets[0] ?? 0,
        color: CHANNEL_COLORS[channelSeq % CHANNEL_COLORS.length],
        notes: data.notes
      });
    } catch (error) {
      console.error(`[midi] failed to parse ${file.name}:`, error);
    }
  }
  if (added.length === 0) return [];
  midiChannels.update((list) => [...list, ...added]);
  // Loading a part is an intent to use it; without this the lane stays empty
  // after an import and reads as a failed parse.
  if (get(activeChannelId) === null) activeChannelId.set(added[0].id);
  syncMidiUiFromLoadedParts();
  return added;
}

export function removeMidiChannel(id: string) {
  midiChannels.update((list) => list.filter((c) => c.id !== id));
  pgmMidiChannelIds.update(ids => ids.filter(selected => selected !== id));
  if (get(activeChannelId) === id) {
    activeChannelId.set(get(midiChannels)[0]?.id ?? null);
  }
}

export function clearMidiChannels() {
  restoreMidiChannels([], null);
}

import { derived } from 'svelte/store';
import { transportDisplay } from '$lib/stores/transportDisplay';
import { programSource } from '$lib/stores/workspace';
import { draft, program, score } from './session';

export const activeEdit = derived(
  [programSource, draft, score],
  ([source, preview, edit]) => source === 'edit' ? preview ?? edit : null
);

/** Read the renderer's last sample on the existing 100 ms transport poll.
 * During an intercut the incoming shot can be on air before its section starts. */
export const programDisplay = derived([activeEdit, transportDisplay], ([edit]) => {
  if (!edit || !program) return null;
  const { index, main, transition, mix, b } = program;
  const incoming = mix === 1 && b;
  return {
    cut: index + 1,
    section: edit.parts[edit.cues[index]?.section ?? main.section]?.name,
    shot: edit.shots.find(shot => shot.slot === main.slot),
    slot: main.slot,
    motion: main.motion,
    rate: incoming ? program.incomingRate : program.rate,
    seconds: incoming ? program.second : program.seconds,
    transition
  };
});

# Timing follows musical patterns — 2026-11-29

## Problem and intended behavior

Generic note-on triggers and a rotating effect order did not feel matched to the music. The owner requested Stutter on actual repeated-note passages, with its rhythm taken from those notes, and a slowdown over the end of a phrase. This change is scoped to the web Timing tab. It does not claim owner listening acceptance or change Perform's available trigger sources.

## Implementation

- Timing now retains MIDI pitches and the saved stem energy envelopes. Both survive workflow export/import. Previously its input reduced MIDI to times/strengths and discarded envelopes.
- **Repeated Notes:** collapse simultaneous chord notes within 25 ms into one attack; require at least three attacks with at least 75% pitch-set similarity, spacing between 1/16 and approximately half a beat, and at most 25% consecutive-interval variation. A normal quarter-note pattern or a changing melody does not qualify. Stutter repeats at the detected attack timestamps with their actual count, rather than generating a triplet or fixed pattern. Original event times are not snapped.
- **Phrase Tails:** use stem energy activity followed by at least 3/4 beat quiet, after at least a beat of activity. High/low thresholds are relative to the stem's 80th-percentile energy. Search the preceding beat for a tail peak and require a substantial fall. The ramp starts around that final peak and reaches its slow endpoint at the detected quiet boundary; it then resumes normal speed. This is offline look-ahead over an analysed song, not live prediction.
- **FOLLOW MUSIC TEST:** first two loaded clips become a phrase-tail Ramp and repeated-note Stutter, using vocals; other clips are muted. One Bank A remains assigned throughout. Top Pass delegates to event-driven selection, not a cyclic slot order. Chance and density are 100%, threshold and added gap zero, because the pattern detector has already selected a sparse event set. Ramp uses RIFE, Stutter uses original frames.
- The editor shows detector counts and first timestamps, identifies detected tail duration, and disables generated repeat/division controls for note-following Stutter. Its preview grid shows the actual detected attack count and spacing.

These are explicit heuristic candidates. Pitch transcription can miss vocal repetitions or mislabel ornaments. A quiet breath can look like a phrase ending; sustained phrases without a sufficient rest are deliberately not selected. There is no lyric understanding or inferred Beatleap algorithm.

## Actual song audit

`cd svelte; bun scripts/audit-musical-timing.ts`

The audit verifies matching analysis/MIDI song hashes and that compiled Stutter times equal the original run timestamps. It writes `.artifacts/musical-playback/musical-events-audit.json` with candidates and planned cuts.

- Repeated-note runs: vocals 7, synth 0, bass 3.
- Phrase-tail candidates: vocals 21, synth 8, bass 5, drums 4; the mix has only one, illustrating why isolated stems matter here.
- First vocal runs: 9.5039 s (three attacks), 12.4616 s (four), 41.3942 s (three).
- Example vocal tail: 10.3764–10.8254 s. Nearby stutter: 9.5039–10.1029 s. The events select their own effect role instead of filling a rotation.

## Verification and observed boundary

- 154 tests passed in the Timing runtime/store and workflow suite. Tests cover preserved uneven note times, chord collapse, rejection of melodic runs and quarter notes, quiet-gap validation, detected ramp end and return to 1x, new source persistence, and workflow preservation of note pitches/envelopes.
- Svelte check: zero errors/warnings. Autofixer: no issues in StutterGrid, TimingPanel or TimingTriggers; existing effect/bind suggestions remain in the latter two. Production build and client bundle verification passed.
- Normal Chrome, Timing only: playback observed from the beginning to roughly 54 seconds, with first two sources enabled and ten muted. At 9.7 s, S1 was on air with `DETECTED MIDI · 3 ATTACKS`, BURST; by 10.3 s it was WAITING. At 10.6/10.8 s, S0 showed 0.71x/0.40x, then 1x by 11.1 s. At 12.7 s, S1 showed `4 ATTACKS`, BURST, then WAITING at 13.0 s. Display sampling times are observations, not exact event timestamps; the audited schedule supplies exact timestamps.
- Playback was stopped and the result was exported separately. The earlier ramp and three-effect comparison files remain intact.

The agent analysed the saved MIDI and stem energy data and observed visual playback. It did not hear the browser audio and does not certify the subjective groove. The next owner judgment is whether these particular detected repeats/tails match the intended musical moments; detector thresholds or the selected stem can then be changed against those examples.

## Primary-source context

Essentia documents spectral/energy change as inputs for onset detection, and separate silence thresholds for frame activity. Those lower-level features support event analysis but do not themselves identify semantic musical phrases. The grouping and tail rules above are this implementation's hypotheses: [OnsetDetection](https://essentia.upf.edu/reference/std_OnsetDetection.html), [SilenceRate](https://essentia.upf.edu/reference/std_SilenceRate.html).

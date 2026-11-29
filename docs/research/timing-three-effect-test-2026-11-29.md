# Three-effect Timing experiment — 2026-11-29

This is a candidate musical foundation, not owner listening acceptance. Scope: web app, Timing tab only, existing normal Chrome on the local GPU desktop. Source checkout: `t3/issue-24-musical-playback`, base `bc62f3c62bedfd58821200749019d7205d874b75`, with existing uncommitted work preserved. No deployment or Perform acceptance is claimed.

## Repeatable setup

Load Redline Complete Timing Demo, then THREE-EFFECT TEST. All song sections use Bank A. The first three loaded clips participate; the remaining nine are muted. Solo is clear, top Order is Linear, and the editor can Follow On Air.

| Slot | Role | Gesture |
| --- | --- | --- |
| S0 | Ramp | HIT-SLOW, two beats, Finish; RIFE frames |
| S1 | Stutter | Two quarter-beat repeats, straight, fixed repeats; original frames |
| S2 | TimeSampler | Reverse four-slice sequence, quarter-beat steps, one loop, Finish, next-beat launch; original frames |

All three use synth MIDI, chance 100%, density 50%, threshold zero, seed 42. The explicit post-gesture gap is one beat calculated when applying the setup: 480 ms at the observed 125 BPM. It is stored in seconds; apply the setup again after changing tempo to recalculate it. Ramp and Stutter start at eligible event timestamps. TimeSampler retains its separate next-beat launch setting.

Peer reasoning and primary-source links: [Musical timing research](timing-musicality-peers.md). The experiment uses the distinction between event timing, beat-based gesture duration, and clip order. It does not infer Beatleap's proprietary selection algorithm.

## Reproduced and corrected

- Stutter density silently added an extra post-effect pause, even with Gap zero. Regression: a valid hit at 0.40 seconds was suppressed after a short burst at 0.13 seconds. Density now only filters event strength; Gap controls spacing.
- Program cuts used effect end rather than the configured blocked-until time. A second deck could cut at 1.10 seconds during a dry interval ending at 1.50 seconds. Program selection now protects the selected gesture's explicit gap.
- Linear only chose a next deck among simultaneous candidates. A dense MIDI fixture with a beat-launched sampler produced only decks 0 and 1. Linear now waits for the next participating deck's real gesture start. The regression fixture produces 0, 1, 2, 0, 1, 2 and protects each selected burst's ending and gap.

## Verification

- 71 focused Timing tests passed across musical-foundation, energy, triggers, TimeSampler, runtime-guard and clock tests. New regressions were observed failing before the corrections.
- Svelte check: zero errors and warnings. Svelte autofixer: no issues in the two edited components; existing effect/bind suggestions remain. Production build and client bundle verification passed.
- Normal Chrome playback observed from the beginning through approximately 57 seconds, including verse changes and the first chorus. PGM and editor visibly visited all three effects; the nine muted previews remained black. This was native UI observation, not a benchmark or an audio recording.
- Example UI samples, not exact cut timestamps: 9.6 s S2, 10.6 s S0 at 0.25x, 11.4 s S0 at 1x, 12.5 s S1, 14.5 s S2. At 43.6 s Stutter showed BURST, then GAP at 43.8 s and WAITING at 44.5 s. At 46.0 s sampler normal/output positions differed (5.23/3.70 s), then matched at 46.5 s (5.73/5.73 s), confirming its manipulated path and return to normal playback.
- Playback was stopped. A separate workflow was exported and copied to `C:/Users/Gordo/Downloads/beatsmaxxer-three-effect-timing.workflow.json`; the earlier saved ramp preset was not overwritten.

## Remaining product decision

The browser observations establish functioning coordination and return paths. They do not establish that the result feels musical: the agent cannot hear the browser output through the available tools. Owner listening should compare this same passage against dry playback before deciding whether to shorten the ramp, reduce effect density, lengthen dry space, or choose different trigger parts. Random is not the first comparison; Linear keeps the role order understandable.

# Prepare every automatic Perform source before Play

Perform waits for every clip that can come on air automatically, including clips in banks scheduled later in the song. This trades a longer initial load for predictable cuts and keeps the first bank change from depending on a decode or GPU upload at the moment of the cut. Library clips outside the automatic set can load when selected.

Start validation with 720p video and the existing manual GPU Capacity control, which defaults to 12 GiB. Keep Play unavailable while the automatic set is loading and show progress on the affected clips. If the set exceeds the budget, show the estimated requirement and configured cap so the operator can choose a smaller set or a lower preload resolution.

Scheduled bank changes are the normal way to change the active set during a performance. Both banks are ready before playback starts. The first delivery verifies resident playback through these scheduled swaps. Live clip drops are deferred.

This is a protected playback architecture for both web Perform and its desktop
shell. Selecting prepared GPU-owned frame textures must not silently revert to
streaming HTML video, decoding or uploading frames on the music clock. A missing
resident source blocks playback visibly. GPU capacity/resolution changes are
explicit operator choices, not permission to substitute another playback path.
Verify unchanged decode/upload counts through playback and scheduled bank swaps.
Measure missed/repeated frame cadence and switch stalls separately from missing
resident images; zero cache misses alone cannot establish smooth playback.

Automatic cuts land on the selected musical event, including vocal or instrument MIDI notes and analyzed onsets between beats. The configured hold interval limits cut density. The initial Perform test uses the bundled Vocals, Synth and Bass MIDI stems, selected on load, with a one-beat hold and a visible missing-MIDI status when no stems are loaded.

Manual picks made with the keypad or mouse queue and flash until the next bar boundary. This manual launch quantization applies to those operator picks. Automatic musical events retain their own timestamps.

Verification uses the main Perform view. Record actual playback with sound, GPU residency and preparation status, source resolution, distinct presented frames, requested musical events and visible cuts. Confirm smooth playback and correct trigger delivery before requesting a musicality decision. Inspect decoded exports independently of live playback.

The owner authorized automatic execution after the design agreement and a fresh implementation thread after each verified ticket closure. Apply the [thread progression procedure](../agents/playback-progression.md). The authorized sequence is #24, #25, #26, #63, then #57, with owner listening decisions resolved at their gates.

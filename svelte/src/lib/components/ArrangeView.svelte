<script lang="ts">
  import { timingPreparationBlocked } from "$lib/runtime/timing/readiness";
  import { tick, untrack } from 'svelte';
  import { autoEditOpen, commitEdit, draft, focusedCue, override, score, selectedSlot } from '$lib/studio/session';
  import { paintCue, transitionSpans } from '$lib/studio/score';
  import TimingPanel from '$lib/components/timing/TimingPanel.svelte';
  import SongWave from '$lib/studio/SongWave.svelte';
  import { panWindow } from '$lib/studio/wave';
  import ArrangeMonitor from '$lib/components/ArrangeMonitor.svelte';
  import { downloadArrangement, loadArrangementFile, arrangementSaveStatus } from '$lib/arrangement/persistence';
  let arrangementFileInput=$state<HTMLInputElement>();
  import { timingSettings, effectiveClipTiming } from '$lib/stores/timing';
  import { timingEffectAccent } from '$lib/components/timing/presentation';
  import { selectedArrangementSections } from '$lib/stores/arrangement';
  import { resolveSectionBounds } from '$lib/arrangement/sectionBounds';
  import { clipGroups } from '$lib/arrangement/clipGroups';
  import { Upload, X } from '@lucide/svelte';
  import { getModuleDef } from '$lib/modules/catalog';
  import { queuedCutBeat, queuedPgmSource } from '$lib/stores/pgm';
  import {
    arrangementMode,
    arrangementOverridden,
    backToArrangement,
    recordOverdub,
    setArrangementMode,
  } from '$lib/arrangement/transportMode';
  import {
    cancelArrangementExport,
    exportState,
    exportDownload,
    startArrangementExport,
    type ExportRange,
  } from '$lib/export/arrangementExport';
  import ExportResolutionSelect from './ExportResolutionSelect.svelte';
  import { DEFAULT_TIMING_EXPORT_SIZE } from '$lib/export/nativeTimingVideo';
  import {
    commitTriggerMarksToCuts,
    deleteTriggerMark,
    moveTriggerMark,
  } from '$lib/arrangement/triggerMarks';
  import {
    deleteSection,
    mergeWithNext,
    moveBoundary,
    renameSection,
    splitSection,
    type SectionEditContext,
  } from '$lib/arrangement/sectionEdits';
  import { playbackWorkspace } from '$lib/stores/rackUi';
  import { openWorkspace, programSource, workspaceLocked } from '$lib/stores/workspace';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import {
    rackTop,
    rackBottom,
    moduleParams,
    midiLayers,
    MAX_RACK_SLOTS_PER_ROW,
    currentRackSlotForModule,
    rackSlotIndex
  } from '$lib/stores/rack';
  import {
    firingTimes,
    moduleTriggerSource,
    setModuleTriggerSource
  } from '$lib/stores/midiTrigger';
  import {
    activeChannelId,
    addMidiChannels,
    clearMidiChannels,
    midiChannels,
    removeMidiChannel
  } from '$lib/stores/midiChannels';
  import { analysisBeatGrid, analysisOnsets } from '$lib/stores/triggerLane';
  import { audioEngine } from '$lib/audio';
  import {
    barNumberAtTime,
    barStartSeconds,
    beatGridSongOffset,
    frameViewportFromSeconds,
    isFullViewport,
    followPlayheadViewport,
    rulerBarMarks,
    rulerBarTicks,
    rulerBeatTicks,
    secondsStep,
    secondsToCutStep,
    songTimeline,
    stepSeconds,
    viewSecondsFromFraction,
    viewTimePercent,
    viewportZoomFactor,
    zoomViewportAround,
  } from '$lib/arrangement/timelineScale';
  import {
    ARRANGEMENT_STEPS,
    activeSectionIndex,
    arrangement,
    arrangementLoopRegion,
    arrangementStructureStatus,
    arrangementTotalSteps,
    arrangementClips,
    arrangementRecording,
    arrangementTriggers,
    autoBank,
    autoClips,
    barInSection,
    captureSectionScene,
    clearSectionScene,
    clearCutsBetween,
    cuts,
    moduleForSlotIndex,
    sectionStarts,
    selectSection,
    toggleCut,
    updateSectionHue,
    updateSectionKind,
  } from '$lib/stores/arrangement';
  import {
    SECTION_KIND_OPTIONS,
    SECTION_KIND_HUE,
    sectionKindOf,
    type SectionKind,
  } from '$lib/arrangement/sectionKinds';

  let midiInput = $state<HTMLInputElement>();
  /** Which slot a click on empty track paints. */
  let paintSlot = $state(0);
  const activeEdit = $derived($autoEditOpen && $playbackWorkspace === 'timing' && $score
    ? $draft ?? $score : null);
  /** Visible time window — replaces width-only zoom. */
  let viewStartS = $state(0);
  let viewEndS = $state<number | null>(null);
  let showBeatGrid = $state(true);
  let timeTrack: HTMLDivElement;

  let openSectionKindIndex = $state<number | null>(null);
  let kindMenuRect = $state<{ top: number; left: number; width: number } | null>(null);

  const slotCount = $derived($rackTop.length + $rackBottom.length);
  const totalSteps = $derived($arrangementTotalSteps);
  const totalBars = $derived(totalSteps / ARRANGEMENT_STEPS);
  const bpm = $derived($transportDisplay.bpm || 120);

  const sectionBounds = $derived(
    resolveSectionBounds($arrangement, $sectionStarts, $analysisBeatGrid, bpm),
  );
  const arrangementDuration = $derived(
    sectionBounds.reduce((max, band) => Math.max(max, band.endSeconds), 0),
  );
  const timeline = $derived(
    songTimeline(
      Math.max($transportDisplay.duration, arrangementDuration),
      $analysisBeatGrid,
      bpm,
    ),
  );
  const viewport = $derived({
    startSeconds: viewStartS,
    endSeconds: viewEndS ?? timeline.durationSeconds,
  });
  const zoomFactor = $derived(viewportZoomFactor(viewport, timeline));
  const isFramed = $derived(!isFullViewport(viewport, timeline));

  const rulerMarks = $derived(
    rulerBarMarks(timeline, $analysisBeatGrid, bpm).filter(
      (mark) => mark.timeSeconds >= viewport.startSeconds && mark.timeSeconds <= viewport.endSeconds,
    ),
  );
  const rulerTicks = $derived(
    rulerBarTicks(timeline, $analysisBeatGrid, bpm).filter(
      (tick) => tick >= viewport.startSeconds && tick <= viewport.endSeconds,
    ),
  );
  const beatGridTicks = $derived(rulerBeatTicks(viewport, $analysisBeatGrid, bpm));

  $effect(() => {
    const duration = timeline.durationSeconds;
    if (duration <= 1e-3) return;
    if (viewEndS != null && viewEndS > duration) viewEndS = duration;
    if (viewEndS != null && viewStartS >= duration - 1e-3) {
      viewStartS = 0;
      viewEndS = null;
    }
  });

  /** Keep the playhead in frame while zoomed during playback only. */
  $effect(() => {
    if (!isFramed || viewEndS == null || !$transportDisplay.playing) return;
    const at = $transportDisplay.time;
    // Page at the edge, otherwise following continuously would repaint the
    // waveform and reposition every slot on each playback frame.
    if (at >= viewport.startSeconds && at < viewport.endSeconds) return;
    const next = followPlayheadViewport(viewport, timeline, at);
    if (!next) return;
    viewStartS = next.startSeconds;
    viewEndS = next.endSeconds;
  });

  $effect(() => {
    if (openSectionKindIndex === null) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.arr-section-kind') || target?.closest('.arr-kind-menu-portal')) return;
      openSectionKindIndex = null;
      kindMenuRect = null;
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  });

  function sectionKindLabel(section: (typeof $arrangement)[number]) {
    const kind = sectionKindOf(section);
    return SECTION_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? 'Section';
  }

  function openSectionKindMenu(index: number, anchor: HTMLElement, event?: Event) {
    event?.stopPropagation();
    const rect = anchor.getBoundingClientRect();
    kindMenuRect = { top: rect.bottom + 3, left: rect.left, width: Math.max(rect.width, 72) };
    openSectionKindIndex = index;
    void tick().then(() => {
      if (openSectionKindIndex !== index) return;
      document.querySelector<HTMLButtonElement>('.arr-kind-option[aria-selected="true"]')?.focus();
    });
  }

  function toggleSectionKindMenu(index: number, anchor: HTMLElement, event?: Event) {
    event?.stopPropagation();
    if (openSectionKindIndex === index) {
      openSectionKindIndex = null;
      kindMenuRect = null;
      return;
    }
    openSectionKindMenu(index, anchor, event);
  }

  function pickSectionKind(index: number, kind: SectionKind, event?: Event) {
    event?.stopPropagation();
    updateSectionKind(index, kind);
    openSectionKindIndex = null;
    kindMenuRect = null;
  }

  function zoomAnchorSeconds() {
    const now = $transportDisplay.time;
    return now >= viewport.startSeconds && now < viewport.endSeconds
      ? now : (viewport.startSeconds + viewport.endSeconds) / 2;
  }

  function onTimelineWheel(event: WheelEvent) {
    const { left, width } = timeTrack.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const anchor = viewSecondsFromFraction(Math.max(0, Math.min(1, (event.clientX - left) / width)), viewport);
      const next = zoomViewportAround(viewport, timeline, event.deltaY < 0 ? 1.35 : 1 / 1.35, anchor);
      viewStartS = next.startSeconds;
      viewEndS = isFullViewport(next, timeline) ? null : next.endSeconds;
    } else if (isFramed && (event.deltaX || event.shiftKey)) {
      event.preventDefault();
      const next = panWindow(viewport, timeline.durationSeconds,
        (event.deltaX || event.deltaY) * (viewport.endSeconds - viewport.startSeconds) / width);
      viewStartS = next.startSeconds;
      viewEndS = next.endSeconds;
    }
  }

  function viewPct(seconds: number) {
    return viewTimePercent(seconds, viewport);
  }

  function timePct(seconds: number) {
    return viewPct(seconds);
  }

  function resetViewport() {
    viewStartS = 0;
    viewEndS = null;
  }

  function zoomIn() {
    const next = zoomViewportAround(viewport, timeline, 1.35, zoomAnchorSeconds());
    viewStartS = next.startSeconds;
    viewEndS = next.endSeconds;
  }

  function zoomOut() {
    const next = zoomViewportAround(viewport, timeline, 1 / 1.35, zoomAnchorSeconds());
    if (isFullViewport(next, timeline)) {
      resetViewport();
      return;
    }
    viewStartS = next.startSeconds;
    viewEndS = next.endSeconds;
  }

  function frameSelection() {
    if ($selectedArrangementSections.size === 0) return;
    const bands = sectionBands.filter((_, i) => $selectedArrangementSections.has(i));
    if (bands.length === 0) return;
    const start = Math.min(...bands.map((b) => b.startSeconds));
    const end = Math.max(...bands.map((b) => b.endSeconds));
    const framed = frameViewportFromSeconds(start, end, timeline);
    viewStartS = framed.startSeconds;
    viewEndS = framed.endSeconds;
  }

  function toggleLoopSelection() {
    if ($arrangementLoopRegion) {
      arrangementLoopRegion.set(null);
      return;
    }
    if ($selectedArrangementSections.size > 0) {
      const bands = sectionBands.filter((_, i) => $selectedArrangementSections.has(i));
      if (bands.length === 0) return;
      arrangementLoopRegion.set({
        startSeconds: Math.min(...bands.map((b) => b.startSeconds)),
        endSeconds: Math.max(...bands.map((b) => b.endSeconds)),
      });
      return;
    }
    arrangementLoopRegion.set({
      startSeconds: viewport.startSeconds,
      endSeconds: viewport.endSeconds,
    });
  }

  function handleSectionClick(i: number, event: MouseEvent, band: { startSeconds: number }) {
    if ((event.target as HTMLElement).closest('.arr-section-edit')) return;
    event.stopPropagation();
    if (event.shiftKey) {
      const next = new Set($selectedArrangementSections);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      $selectedArrangementSections = next;
      return;
    }
    $selectedArrangementSections = new Set([i]);
    selectSection(i,$playbackWorkspace!=='timing');
    seekSong(band.startSeconds);
  }

  /** Absolute sixteenth on the beat grid — used for cut placement. */
  const playStep = $derived(
    secondsStep($transportDisplay.time, $analysisBeatGrid, $transportDisplay.bpm || 120),
  );

  function seekSong(at: number) {
    if (activeEdit) {
      const i = Math.max(0, activeEdit.cues.findLastIndex(c => c.at <= at + 1/44100));
      focusedCue.set(i);
      selectedSlot.set(activeEdit.cues[i].slot);
      override.set(null);
      const loop = $arrangementLoopRegion;
      if (loop && (at < loop.startSeconds || at >= loop.endSeconds)) arrangementLoopRegion.set(null);
    }
    audioEngine.seek(at);
  }

  function placeCut(step: number, slotIndex: number) {
    if (!activeEdit) {
      toggleCut(step, slotIndex);
      return;
    }
    if ($draft || $arrangementMode !== 'live' || ['recording','preparing','finalizing'].includes($exportState.status)) return;
    const at = stepSeconds(step, $analysisBeatGrid, bpm);
    const next = paintCue(activeEdit, at, slotIndex);
    const landed = next.cues.find(c => Math.abs(c.at - at) <= next.beat / 8)?.at ?? at;
    if (next !== activeEdit) commitEdit(next);
    if (!$transportDisplay.playing) seekSong(landed);
    paintSlot = slotIndex;
  }

  function seekAt(event: MouseEvent) {
    const track = event.currentTarget as HTMLElement;
    const rect = track.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    seekSong(viewSecondsFromFraction(fraction, viewport));
  }

  function seekAtKeyboard(event: KeyboardEvent) {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    const step = Math.min(totalSteps, Math.max(0, playStep));
    seekSong(stepSeconds(step, $analysisBeatGrid, $transportDisplay.bpm || 120));
  }

  function paintAtKeyboard(event: KeyboardEvent, slotIndex: number) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    placeCut(Math.round(Math.min(totalSteps, Math.max(0, playStep))), slotIndex);
  }

  function slotInfo(slotIndex: number) {
    const id = moduleForSlotIndex($rackTop, $rackBottom, slotIndex);
    const def = id ? getModuleDef(id) : undefined;
    if (!def) return null;
    // Opened from TIMING, a lane identifies its deck and assigned retiming effect.
    if ($playbackWorkspace === 'timing') {
      const slotId = slotIndex < MAX_RACK_SLOTS_PER_ROW ? `top-${slotIndex}` : `bottom-${slotIndex - MAX_RACK_SLOTS_PER_ROW}`;
      const effect = effectiveClipTiming($timingSettings,slotId).effect;
      return {
        name: `S${slotIndex} ${effect === 'ramp' ? 'RAMP' : effect === 'stutter' ? 'STUT' : effect === 'timesampler' ? 'SMPLR' : 'OFF'}`,
        color: timingEffectAccent(effect)
      };
    }
    return { name: def.shortName, color: def.accentColor };
  }

  function slotName(slotIndex: number) {
    return slotIndex < MAX_RACK_SLOTS_PER_ROW
      ? `A${slotIndex + 1}`
      : `B${slotIndex - MAX_RACK_SLOTS_PER_ROW + 1}`;
  }

  /**
   * Thin a tick list down to what a lane can actually draw.
   *
   * Drums is 918 onsets; at a few hundred pixels of lane that is more marks than
   * pixels, and the browser pays for every one of them. Bucketing by column
   * keeps the shape — where the part is busy and where it drops out — which is
   * the only thing this lane is claiming to show.
   */
  const TICK_BUCKETS = 720;
  function bucketTicks(times: readonly number[]): number[] {
    const span = viewport.endSeconds - viewport.startSeconds;
    if (span <= 0) return [];
    const seen = new Uint8Array(TICK_BUCKETS);
    for (const t of times) {
      if (!Number.isFinite(t) || t < viewport.startSeconds || t > viewport.endSeconds) continue;
      seen[Math.min(TICK_BUCKETS - 1, Math.floor(((t - viewport.startSeconds) / span) * TICK_BUCKETS))] = 1;
    }
    const out: number[] = [];
    for (let i = 0; i < TICK_BUCKETS; i++) if (seen[i]) out.push((i / TICK_BUCKETS) * 100);
    return out;
  }

  const audioTicks = $derived(bucketTicks($analysisOnsets));

  /**
   * Where onset data stops. Analysis only ever sees the first 90 seconds of a
   * track — prepareAnalysisUpload trims to ANALYSIS_MAX_DURATION_S and shrinks
   * further to fit the serverless body limit — so on anything longer the lane
   * simply runs out of hits partway across. That looked like a broken lane;
   * marking the uncovered span says it is missing data, not a missing feature.
   */
  const analysisEndPct = $derived(
    $transportDisplay.analysisDuration > 0
      ? timePct($transportDisplay.analysisDuration)
      : 0
  );
  const analysisTruncated = $derived(
    $transportDisplay.analysisDuration > 0 &&
    $transportDisplay.duration > $transportDisplay.analysisDuration + 1
  );
  const channelTicks = $derived(
    $midiChannels.map((channel) => ({
      channel,
      keptCount: channel.onsets.length,
      ticks: bucketTicks(channel.onsets)
    }))
  );
  const moduleMidiTicks = $derived(
    Object.entries($midiLayers).flatMap(([moduleId, layer]) => {
      if (!layer) return [];
      const module = getModuleDef(moduleId);
      const density = ($moduleParams[moduleId]?.density ?? 100) / 100;
      const times = firingTimes(layer, density);
      const source = $moduleTriggerSource[moduleId] ?? 'audio';
      return [{
        moduleId,
        layer,
        module,
        density,
        source,
        keptCount: times.length,
        ticks: bucketTicks(times)
      }];
    })
  );
  /** Cuts grouped per slot lane. */
  // Each cut puts its deck on air until the next cut (in any lane), so it is
  // drawn as a bar over that span: you can read who is on air, and for how
  // long, straight off the lanes.
  const cutsBySlot = $derived.by(() => {
    const lanes: Array<Array<{ start: number; end: number; key: string }>> = Array.from({ length: slotCount }, () => []);
    if (activeEdit) {
      // Auto Edit, its trial draft and its brief excursions into an incoming
      // scene must all draw the same picture as the audio-clock compositor.
      const edit = activeEdit;
      const show = (slot: number, start: number, end: number) => {
        if (!lanes[slot] || start >= viewport.endSeconds || end <= viewport.startSeconds || end <= start) return;
        lanes[slot].push({start, end, key: slot + ':' + start});
      };
      edit.cues.forEach((cue, i) => {
        const incoming = edit.cues[i + 1];
        let start = cue.at;
        if (incoming?.transition === 'Intercut') {
          for (const span of transitionSpans(edit, i + 1)) {
            show(cue.slot, start, span.start);
            show(incoming.slot, span.start, span.end);
            start = span.end;
          }
        }
        show(cue.slot, start, incoming?.at ?? $transportDisplay.duration);
      });
      return lanes;
    }
    const sorted = $cuts.map(cut => ({
      slot: cut.slotIndex, at: cut.timeSeconds ?? stepSeconds(cut.step, $analysisBeatGrid, bpm)
    })).sort((a, b) => a.at - b.at);
    sorted.forEach(({slot, at}, i) => {
      const end = sorted[i + 1]?.at ?? timeline.durationSeconds;
      if (slot < 0 || slot >= slotCount || at >= viewport.endSeconds || end <= viewport.startSeconds || end <= at) return;
      lanes[slot].push({ start: at, end, key: `${slot}:${at}` });
    });
    return lanes;
  });

  const playheadSeconds = $derived($transportDisplay.time);

  /**
   * A queued hand cut, drawn ahead at the bar it will land on. Hand cuts are
   * launch-quantized to the next bar, so where they land is known the moment
   * they're queued — the lane shows it before the playhead gets there.
   */
  const queuedGhost = $derived.by(() => {
    if ($queuedCutBeat == null || !$queuedPgmSource) return null;
    const slot = currentRackSlotForModule($queuedPgmSource);
    const slotIndex = slot ? rackSlotIndex(slot) : null;
    if (slotIndex == null) return null;
    return { slotIndex, seconds: stepSeconds($queuedCutBeat * 4, $analysisBeatGrid, bpm) };
  });

  /** PGM occupancy clips — open ends extend to the playhead while REC is on. */
  const clipsBySlot = $derived.by(() => {
    const lanes: Array<Array<{ id: string; start: number; end: number }>> = Array.from(
      { length: slotCount },
      () => [],
    );
    for (const clip of $arrangementClips) {
      if (clip.slotIndex < 0 || clip.slotIndex >= slotCount) continue;
      const end =
        clip.endSeconds ??
        ($arrangementRecording ? playheadSeconds : clip.startSeconds);
      lanes[clip.slotIndex].push({
        id: clip.id,
        start: clip.startSeconds,
        end: Math.max(clip.startSeconds, end),
      });
    }
    return lanes;
  });

  const triggersBySlot = $derived.by(() => {
    const lanes: Array<Array<{ id: string; seconds: number }>> = Array.from(
      { length: slotCount },
      () => [],
    );
    for (const mark of $arrangementTriggers) {
      if (mark.slotIndex < 0 || mark.slotIndex >= slotCount) continue;
      lanes[mark.slotIndex].push({ id: mark.id, seconds: mark.seconds });
    }
    return lanes;
  });

  const showRecordedLanes = $derived(
    $arrangementRecording || $arrangementClips.length > 0 || $arrangementTriggers.length > 0,
  );

  let selectedTriggers = $state<string[]>([]);
  const selectedMarks = $derived($arrangementTriggers.filter(mark => selectedTriggers.includes(mark.id)));
  let draggingTriggerId: string | null = $state(null);
  let triggerStartX = 0;
  let triggerMoved = false;

  function toggleTrigger(id: string) {
    selectedTriggers = selectedTriggers.includes(id)
      ? selectedTriggers.filter(key => key !== id)
      : [...selectedTriggers, id];
  }

  function triggerKey(event: KeyboardEvent, id: string, seconds: number) {
    event.stopPropagation();
    if (event.key === 'Delete' || event.key === 'Backspace') {
      deleteTriggerMark(id);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const step = secondsToCutStep(seconds, $analysisBeatGrid, bpm, totalSteps);
      const next = Math.min(totalSteps - 1, Math.max(0, step + (event.key === 'ArrowLeft' ? -1 : 1)));
      if (next >= 0) moveTriggerMark(id, stepSeconds(next, $analysisBeatGrid, bpm));
    } else if (event.key === 'Enter' || event.key === ' ') {
      toggleTrigger(id);
    } else if (event.key === 'Escape') {
      selectedTriggers = [];
    } else return;
    event.preventDefault();
  }
  let draggingTrack: HTMLElement | null = $state(null);

  function secondsFromTrack(clientX: number, track: HTMLElement) {
    const rect = track.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return viewSecondsFromFraction(fraction, viewport);
  }

  function startTriggerDrag(event: PointerEvent, markId: string) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    triggerStartX = event.clientX;
    triggerMoved = false;
    draggingTriggerId = markId;
    draggingTrack = (event.currentTarget as HTMLElement).closest('.arr-track') as HTMLElement;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function moveTriggerDrag(event: PointerEvent) {
    if (!draggingTriggerId || !draggingTrack) return;
    if (!triggerMoved && Math.abs(event.clientX - triggerStartX) < 2) return;
    triggerMoved = true;
    moveTriggerMark(draggingTriggerId, secondsFromTrack(event.clientX, draggingTrack));
  }

  function endTriggerDrag() {
    draggingTriggerId = null;
    draggingTrack = null;
  }

  // ---- export (V1S-172) ----
  let exportOpen = $state(false);
  let exportRange = $state<ExportRange>('song');
  let exportFps = $state<24 | 30 | 60>(24);
  let exportOutput = $state({ ...DEFAULT_TIMING_EXPORT_SIZE });
  let exportResolveTimeline=$state(false);
  let exportStartSeconds = $state(0);
  $effect(() => {
    if ($exportState.status === 'preparing') {
      // Capture the requested range before export suspends the loop region.
      exportStartSeconds = untrack(() => exportRange === 'loop' ? $arrangementLoopRegion?.startSeconds ?? 0 : 0);
    }
  });
  const writingRanges = $derived.by(() => {
    if ($exportState.status === 'recording') {
      return [{ start: exportStartSeconds, end: exportStartSeconds + $exportState.elapsedSeconds,
        targetEnd: exportStartSeconds + $exportState.totalSeconds, exporting: true }];
    }
    if ($arrangementMode === 'rec' && $arrangementClips.length) {
      // Union the actual occupancy intervals so a loop wrap does not erase
      // already recorded time or paint gaps between separate intervals.
      const spans = $arrangementClips.map(clip => ({start: clip.startSeconds,
        end: Math.max(clip.startSeconds, clip.endSeconds ?? $transportDisplay.time), targetEnd: null, exporting: false}))
        .sort((a, b) => a.start - b.start);
      const merged: typeof spans = [];
      for (const span of spans) {
        const previous = merged.at(-1);
        if (previous && previous.end >= span.start) previous.end = Math.max(previous.end, span.end);
        else merged.push(span);
      }
      return merged;
    }
    return [];
  });

  function formatClock(seconds: number) {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  // ---- section editing (V1S-66) ----

  /** The one section the edit bar acts on: a single selection, else none. */
  const editIndex = $derived(
    $selectedArrangementSections.size === 1 ? [...$selectedArrangementSections][0]! : null,
  );
  const editSection = $derived(editIndex != null ? $arrangement[editIndex] : undefined);
  let renamingIndex = $state<number | null>(null);
  let renameDraft = $state('');

  function editContext(): SectionEditContext {
    return { bounds: sectionBounds, beatGrid: $analysisBeatGrid, bpm };
  }

  /** Apply an edit and keep the selection on the section it produced. */
  function applySectionEdit(next: typeof $arrangement | null, selectIndex: number) {
    if (!next) return;
    arrangement.set(next);
    const index = Math.max(0, Math.min(next.length - 1, selectIndex));
    $selectedArrangementSections = new Set([index]);
    activeSectionIndex.set(Math.min($activeSectionIndex, next.length - 1));
  }

  /** At the playhead when it is inside the section, else at its middle bar. */
  function splitSelected() {
    if (editIndex == null) return;
    const band = sectionBounds[editIndex]!;
    const at =
      playheadSeconds > band.startSeconds && playheadSeconds < band.endSeconds
        ? playheadSeconds
        : (band.startSeconds + band.endSeconds) / 2;
    applySectionEdit(splitSection($arrangement, editIndex, at, editContext()), editIndex);
  }

  function mergeSelected() {
    if (editIndex == null) return;
    applySectionEdit(mergeWithNext($arrangement, editIndex, editContext()), editIndex);
  }

  function deleteSelected() {
    if (editIndex == null) return;
    applySectionEdit(deleteSection($arrangement, editIndex, editContext()), editIndex - 1);
  }

  function startRename(index: number) {
    renamingIndex = index;
    renameDraft = $arrangement[index]?.customName ?? $arrangement[index]?.name ?? '';
    void tick().then(() => document.querySelector<HTMLInputElement>('.arr-rename-input')?.select());
  }

  function finishRename(commit: boolean) {
    if (renamingIndex == null) return;
    const index = renamingIndex;
    renamingIndex = null;
    if (commit) arrangement.set(renameSection($arrangement, index, renameDraft));
  }

  /** Dragging the boundary at the start of section `index`. */
  let draggingBoundary = $state<{ index: number; track: HTMLElement } | null>(null);

  function startBoundaryDrag(event: PointerEvent, index: number) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const track = (event.currentTarget as HTMLElement).closest('.arr-track') as HTMLElement;
    draggingBoundary = { index, track };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function moveBoundaryDrag(event: PointerEvent) {
    if (!draggingBoundary) return;
    const seconds = secondsFromTrack(event.clientX, draggingBoundary.track);
    const next = moveBoundary($arrangement, draggingBoundary.index, seconds, editContext());
    if (next) arrangement.set(next);
  }

  function nudgeBoundary(index: number, bars: number) {
    const band = sectionBounds[index];
    if (!band) return;
    // Aim at the grid's own bar line (startBar is 1-based; barStartSeconds
    // takes a 0-based index) — a fixed 240/bpm drifts on tempo-varying songs.
    const target = barStartSeconds(band.startBar - 1 + bars, $analysisBeatGrid, bpm);
    const next = moveBoundary($arrangement, index, target, editContext());
    if (next) arrangement.set(next);
  }

  function onWindowPointerMove(event: PointerEvent) {
    moveTriggerDrag(event);
    moveBoundaryDrag(event);
  }

  function onWindowPointerUp() {
    endTriggerDrag();
    draggingBoundary = null;
  }

  function commitRecordedTriggers() {
    const result = commitTriggerMarksToCuts(
      selectedMarks.length ? selectedMarks.map(mark => mark.id) : 'all',
      totalSteps,
      $analysisBeatGrid,
      $transportDisplay.bpm || 120,
      count => window.confirm(`Replace ${count} existing ${count === 1 ? 'cut' : 'cuts'}? The last trigger on each step wins. Cancel keeps your cuts unchanged.`),
    );
    if (result.committed) selectedTriggers = [];
  }

  /** Section spans on the full song timeline — wall-clock seconds from file start. */
  const sectionBands = $derived(
    sectionBounds.map((band) => ({
      ...band,
      leftPct: timePct(band.startSeconds),
      widthPct: Math.max(0, timePct(band.endSeconds) - timePct(band.startSeconds)),
    })),
  );

  /** Click anywhere on a lane to place a cut on the nearest sixteenth. */
  function paintAt(event: MouseEvent, slotIndex: number) {
    const track = event.currentTarget as HTMLElement;
    const rect = track.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const seconds = viewSecondsFromFraction(fraction, viewport);
    const step = secondsToCutStep(
      seconds,
      $analysisBeatGrid,
      $transportDisplay.bpm || 120,
      totalSteps,
    );
    placeCut(step, slotIndex);
  }
</script>

{#snippet beatGridOverlay()}
  {#if showBeatGrid}
    {#each beatGridTicks as tick (tick)}
      <span class="arr-beat-grid" style="left:{viewPct(tick)}%"></span>
    {/each}
  {/if}
{/snippet}

{#snippet loopRegionOverlay()}
  {#if $arrangementLoopRegion}
    <span
      class="arr-loop-region"
      style="left:{viewPct($arrangementLoopRegion.startSeconds)}%;width:{Math.max(0, viewPct($arrangementLoopRegion.endSeconds) - viewPct($arrangementLoopRegion.startSeconds))}%"
    ></span>
  {/if}
{/snippet}

{#snippet sectionOverlay()}
  {#each sectionBands as band, i (band.id)}
    <span
      class="arr-sec-band"
      style="left:{band.leftPct}%;width:{band.widthPct}%;--sec-hue:{band.hue}"
      title="{band.name} — from bar {band.startBar}"
    ></span>
    {#if i > 0}
      <span
        class="arr-sec-split"
        style="left:{band.leftPct}%;--sec-hue:{band.hue}"
        title="{band.name}"
      ></span>
    {/if}
  {/each}
{/snippet}

<svelte:window
  onpointermove={onWindowPointerMove}
  onpointerup={onWindowPointerUp}
  onpointercancel={onWindowPointerUp}
/>

<section class="arrange">
  <header class="arr-head">
    <span class="arr-title">ARRANGEMENT</span>
    <span class="arr-sub">{totalBars} BARS · {$cuts.length} CUTS{#if showRecordedLanes} · {$arrangementClips.length} CLIPS{/if}</span>
    <button
      type="button"
      class="arr-btn"
      disabled={workspaceLocked('perform', $programSource, $transportDisplay.playing)}
      onclick={() => openWorkspace('perform', $transportDisplay.playing)}
      title={$programSource === 'clips' && $transportDisplay.playing
        ? 'Stop playback to switch from clip timing to the live rack.'
        : 'Return to the rack and the program monitor'}
    >PERFORM</button>

    <span class="arr-zoom" role="group" aria-label="Timeline zoom">
      <button type="button" class="arr-btn" onclick={zoomOut} disabled={!isFramed} aria-label="Zoom out">−</button>
      <span title="Ctrl or ⌘ + scroll to zoom · Shift + scroll to pan">{zoomFactor.toFixed(1)}×</span>
      <button type="button" class="arr-btn" onclick={zoomIn} disabled={zoomFactor >= 64} aria-label="Zoom in">+</button>
    </span>

    <button
      type="button"
      class="arr-btn"
      disabled={$selectedArrangementSections.size === 0}
      onclick={frameSelection}
      title="Zoom the timeline to the selected sections (Shift+click to multi-select)"
    >FRAME</button>
    <button
      type="button"
      class="arr-btn"
      disabled={!isFramed}
      onclick={resetViewport}
      title="Show the full song"
    >FIT ALL</button>
    <button
      type="button"
      class="arr-btn"
      data-active={$arrangementLoopRegion != null}
      onclick={toggleLoopSelection}
      title="Loop the selected sections, or the visible range if none selected"
    >{$arrangementLoopRegion ? 'LOOP ON' : 'LOOP'}</button>
    <button
      type="button"
      class="arr-btn"
      data-active={showBeatGrid}
      onclick={() => (showBeatGrid = !showBeatGrid)}
      title="Toggle beat grid lines"
    >GRID</button>

    {#if activeEdit}
      <span class="arr-sub">{ $draft ? 'PREVIEW · APPLY OR CANCEL THE DRAFT TO EDIT' : 'AUTO EDIT · CLICK A LANE TO CUT · TURN EDIT OFF FOR REC' }</span>
    {:else}
    <!-- Arrow keys move between modes like native radios. -->
    <span
      class="arr-mode"
      role="radiogroup"
      tabindex="-1"
      aria-label="Arrangement transport mode"
      onkeydown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const modes = ['play', 'rec'] as const;
        const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        const current=$arrangementMode==='rec'?1:0;
        const next = modes[(current + step + modes.length) % modes.length]!;
        setArrangementMode(next, playheadSeconds);
        const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="radio"]');
        buttons[modes.indexOf(next)]?.focus();
      }}
    >
      <button
        type="button"
        class="arr-btn"
        role="radio"
        aria-checked={$arrangementMode === 'play'}
        tabindex={$arrangementMode === 'rec' ? -1 : 0}
        data-active={$arrangementMode === 'play'}
        disabled={$arrangementMode!=='play'&&$timingPreparationBlocked}
        onclick={() => setArrangementMode($arrangementMode==='play'?'live':'play', playheadSeconds)}
        title="PLAY — reproduce the recorded take; click again to return to the workspace's live state"
      >PLAY</button>
      <button
        type="button"
        class="arr-btn arr-btn-rec"
        role="radio"
        aria-checked={$arrangementMode === 'rec'}
        tabindex={$arrangementMode === 'rec' ? 0 : -1}
        data-active={$arrangementMode === 'rec'}
        disabled={$arrangementMode!=='rec'&&$timingPreparationBlocked}
        onclick={() => setArrangementMode($arrangementMode==='rec'?'live':'rec', playheadSeconds)}
        title="REC — your cuts are written into the timeline as it plays (Ableton Arrangement Record)"
      >{$arrangementMode === 'rec' ? 'REC ●' : 'REC'}</button>
    </span>
    <button
      type="button"
      class="arr-btn"
      data-active={$recordOverdub}
      onclick={() => recordOverdub.update((v) => !v)}
      title={$recordOverdub
        ? 'Overdub: REC keeps existing cuts playing and adds yours'
        : 'Replace: REC clears cuts under the playhead (click for overdub)'}
    >OVERDUB</button>
    {#if $arrangementOverridden}
      <button
        type="button"
        class="arr-btn arr-btn-back"
        onclick={backToArrangement}
        title="You took over with a manual cut — hand PGM back to the timeline"
      >BACK TO ARRANGEMENT</button>
    {/if}
    {#if $arrangementTriggers.length}
    <button
      type="button"
      class="arr-btn"
      disabled={$arrangementTriggers.length === 0}
      onclick={commitRecordedTriggers}
      title="Quantize selected triggers, or all when none are selected. Last trigger on a step wins. Confirm before overwriting cuts."
    >{selectedMarks.length ? `COMMIT ${selectedMarks.length} SELECTED` : 'COMMIT TRIGGERS'}</button>
    {/if}
    <button
      type="button"
      class="arr-btn"
      data-active={$autoBank}
      onclick={() => autoBank.update((v) => !v)}
      title="Entering a section rebuilds the rack from its FX bank"
    >AUTO-BANK</button>
    <button
      type="button"
      class="arr-btn"
      data-active={$autoClips}
      onclick={() => autoClips.update((v) => !v)}
      title="Entering a section reloads the clips captured for it"
    >AUTO-CLIPS</button>
    <button
      type="button"
      class="arr-btn"
      onclick={() => clearCutsBetween(0, totalSteps)}
      title="Remove every cut in the arrangement"
    >CLEAR CUTS</button>
    {/if}

    <span class="arr-export-wrap">
      <button
        type="button"
        class="arr-btn"
        data-active={exportOpen || $exportState.status === 'recording' || $exportState.status === 'preparing' || $exportState.status === 'finalizing'}
        aria-expanded={exportOpen}
        onclick={() => (exportOpen = !exportOpen)}
        title="Export the arrangement as video — program out + song audio"
      >{$exportState.status === 'preparing' ? 'PREPARING…' : $exportState.status === 'finalizing' ? 'FINALIZING…' : $exportState.status === 'recording' ? 'EXPORTING…' : 'EXPORT'}</button>
    </span>

    {#if !activeEdit}
    <span class="arr-paint">
      <span class="arr-paint-label">PAINT</span>
      {#each Array(slotCount) as _, i (i)}
        {@const info = slotInfo(i)}
        <button
          type="button"
          class="arr-chip"
          data-active={paintSlot === i}
          aria-pressed={paintSlot === i}
          style:--paint-color={info?.color ?? 'var(--timing-accent)'}
          onclick={() => (paintSlot = i)}
          title="Paint {info?.name ?? 'empty'}"
        >{slotName(i)}</button>
      {/each}
    </span>
    {/if}

  </header>

  <ArrangeMonitor />
  <div class="arr-secbar" aria-label="Arrangement files">
    <button class="arr-btn" disabled={!$transportDisplay.trackName} onclick={downloadArrangement}>DOWNLOAD ARRANGEMENT</button>
    {#if !activeEdit}<button class="arr-btn" disabled={$arrangementMode!=='live'} onclick={()=>arrangementFileInput?.click()}>LOAD ARRANGEMENT</button>{/if}
    <input hidden type="file" accept=".json" bind:this={arrangementFileInput} onchange={async e=>{
      const file=e.currentTarget.files?.[0];if(!file)return;
      try{loadArrangementFile(await file.text());}catch(error){arrangementSaveStatus.set(error instanceof Error?error.message:String(error));}
      arrangementFileInput!.value='';
    }}/>
    <span class="arr-save-status" role="status" title={$arrangementSaveStatus}>{$arrangementSaveStatus}</span>
  </div>

  {#if exportOpen || $exportState.status === 'recording' || $exportState.status === 'preparing' || $exportState.status === 'finalizing'}
    <div class="arr-secbar arr-exportbar" role="group" aria-label="Export arrangement" style="--sec-hue:#9d7bff">
      <span class="arr-secbar-name">EXPORT VIDEO</span>
      {#if $exportState.status === 'preparing'}
        <span class="arr-secbar-meta" role="status">PREPARING TAKE FRAMES…</span>
        <button type="button" class="arr-btn" onclick={cancelArrangementExport}>CANCEL</button>
      {:else if $exportState.status === 'recording'}
        {@const s = $exportState}
        <span class="arr-export-progress" aria-hidden="true">
          <span style="width:{s.totalSeconds > 0 ? (s.elapsedSeconds / s.totalSeconds) * 100 : 0}%"></span>
        </span>
        <span class="arr-secbar-meta" role="status">
          {formatClock(s.elapsedSeconds)} / {formatClock(s.totalSeconds)} · RECORDING IN REALTIME
        </span>
        <button type="button" class="arr-btn" onclick={cancelArrangementExport}>CANCEL</button>
      {:else if $exportState.status === 'finalizing'}
        <span class="arr-secbar-meta" role="status">FINALIZING {$exportState.fps} FPS · {Math.round($exportState.progress*100)}%</span>
        <button type="button" class="arr-btn" onclick={cancelArrangementExport}>CANCEL</button>
      {:else}
        <span class="arr-secbar-meta">RANGE</span>
        <span class="arr-mode" role="radiogroup" aria-label="Export range">
          <button type="button" class="arr-btn" role="radio" aria-checked={exportRange === 'song'} data-active={exportRange === 'song'} onclick={() => (exportRange = 'song')}>SONG</button>
          <button type="button" class="arr-btn" role="radio" aria-checked={exportRange === 'loop'} data-active={exportRange === 'loop'} disabled={!$arrangementLoopRegion} onclick={() => (exportRange = 'loop')} title={$arrangementLoopRegion ? 'Export the loop range' : 'Set a LOOP first'}>LOOP</button>
        </span>
        <span class="arr-secbar-meta">FPS</span>
        {#if $playbackWorkspace==='timing'}
          <ExportResolutionSelect output={exportOutput} onSelect={output=>exportOutput=output}/>
          <button type="button" class="arr-btn" aria-pressed={exportResolveTimeline} data-active={exportResolveTimeline} onclick={()=>exportResolveTimeline=!exportResolveTimeline} title="Include editable FCPXML, reference video and audio in a ZIP. See HELP → Export to Resolve.">RESOLVE TIMELINE · {exportResolveTimeline?'ON':'OFF'}</button>
        {/if}
        <span class="arr-mode" role="radiogroup" aria-label="Frame rate">
          <button type="button" class="arr-btn" role="radio" aria-checked={exportFps === 24} data-active={exportFps === 24} onclick={() => (exportFps = 24)}>24</button>
          <button type="button" class="arr-btn" role="radio" aria-checked={exportFps === 30} data-active={exportFps === 30} onclick={() => (exportFps = 30)}>30</button>
          <button type="button" class="arr-btn" role="radio" aria-checked={exportFps === 60} data-active={exportFps === 60} onclick={() => (exportFps = 60)}>60</button>
        </span>
        <button
          type="button"
          class="arr-btn arr-btn-rec"
          disabled={$timingPreparationBlocked}
          onclick={() => void startArrangementExport({ range: exportRange, fps: exportFps,resolveTimeline:$playbackWorkspace==='timing'&&exportResolveTimeline, output:$playbackWorkspace==='timing'?exportOutput:undefined })}
          title="Plays the range in PLAY mode and records it — takes as long as the range"
        >START EXPORT</button>
        {#if $exportDownload}<a class="arr-btn" href={$exportDownload.url} download={$exportDownload.name}>{$exportDownload.name.endsWith('.zip')?'DOWNLOAD RESOLVE ZIP':'DOWNLOAD LAST VIDEO'}</a>{/if}
        {#if $exportState.status === 'error'}
          <span class="arr-export-error" role="alert">{$exportState.message}</span>
        {/if}
        <span class="arr-secbar-hint">{$playbackWorkspace==='timing'?`${exportOutput.width} × ${exportOutput.height} output · fits source aspect ratio · smaller sources upscale without added detail`:'Realtime recording · current monitor size'} · {$exportState.status==='error'?'choose settings and retry':'finalizes at selected FPS'}</span>
      {/if}
    </div>
  {/if}

  {#if editSection && editIndex != null}
    <div class="arr-secbar" style="--sec-hue:{editSection.hue}" role="toolbar" aria-label="Edit {editSection.name}">
      <span class="arr-secbar-name">{editSection.name}</span>
      <span class="arr-secbar-meta">{editSection.bars} BARS</span>
      <button type="button" class="arr-btn" onclick={() => startRename(editIndex)} title="Give this section its own label (or double-click it)">RENAME</button>
      <button type="button" class="arr-btn" disabled={editSection.bars < 2} onclick={splitSelected} title="Split at the playhead (or the middle bar if the playhead is elsewhere)">SPLIT</button>
      <button type="button" class="arr-btn" disabled={editIndex >= $arrangement.length - 1} onclick={mergeSelected} title="Merge with the next section">MERGE →</button>
      <button type="button" class="arr-btn" disabled={$arrangement.length <= 1} onclick={deleteSelected} title="Remove this section; its bars go to the one before it">DELETE</button>
      <span class="arr-secbar-sep" aria-hidden="true"></span>
      <button
        type="button"
        class="arr-btn"
        data-active={!!editSection.scene}
        disabled={$arrangementMode !== 'live'}
        onclick={() => captureSectionScene(editIndex)}
        title="Save the clips loaded in the rack right now as this section's clip set"
      >{editSection.scene ? 'RECAPTURE CLIPS' : 'CAPTURE CLIPS'}</button>
      {#if editSection.scene}
        <button type="button" class="arr-btn" disabled={$arrangementMode !== 'live'} onclick={() => clearSectionScene(editIndex)} title="Forget this section's clip set">CLEAR CLIPS</button>
      {/if}
      <span class="arr-secbar-hint">Drag a section edge to move it · snaps to bars</span>
    </div>
  {/if}

  <div class="arr-scroll" onwheel={onTimelineWheel}>
   <div class="arr-canvas">
    <div class="arr-row arr-row-bounds" aria-label="Timeline boundaries">
      <span class="arr-gutter"></span>
      <div class="arr-track arr-bounds">
        <span>{viewport.startSeconds<=.001?'START':'VIEW START'} · {formatClock(viewport.startSeconds)}</span>
        <span>{viewport.endSeconds>=timeline.durationSeconds-.001?'END':'VIEW END'} · {formatClock(viewport.endSeconds)}</span>
      </div>
    </div>
    <!-- Sections. Width is share of song, so the strip is the song's shape. -->
    <div class="arr-row arr-row-sections">
      <span class="arr-gutter"><span class="track-name">Part</span></span>
      <div class="arr-track arr-sections" role="button" tabindex="0" onclick={seekAt} onkeydown={seekAtKeyboard} title="Click to seek; Enter or Space seeks to the playhead">
        {#if $arrangementStructureStatus === 'loading'}
          <span class="arr-section-loading">Detecting sections…</span>
        {/if}
        {#each sectionBands as band, i (band.id)}
          {@const section = {...$arrangement[i],hue:band.hue}}
          {@const on = i === $activeSectionIndex}
          {@const picked = $selectedArrangementSections.has(i)}
          <div
            class="arr-section arr-section-abs"
            hidden={band.widthPct <= 0}
            data-song-section-target={band.id}
            data-active={on}
            data-selected={picked}
            style="left:{band.leftPct}%;width:{band.widthPct}%;--sec-hue:{section.hue}"
            title="{section.name} — {section.bars} bars, from bar {band.startBar}. Shift+click to multi-select."
          >
            <button
              type="button"
              class="arr-section-select"
              aria-label="Select {section.name} section"
              aria-pressed={picked}
              onclick={(event) => handleSectionClick(i, event, band)}
              ondblclick={(event) => {
                event.stopPropagation();
                startRename(i);
              }}
            ></button>
            {#if renamingIndex === i}
              <input
                class="arr-section-edit arr-rename-input"
                bind:value={renameDraft}
                maxlength="24"
                aria-label="Section name"
                placeholder="Empty restores the part name"
                onclick={(event) => event.stopPropagation()}
                onkeydown={(event) => {
                  event.stopPropagation();
                  if (event.key === 'Enter') finishRename(true);
                  else if (event.key === 'Escape') finishRename(false);
                }}
                onblur={() => finishRename(true)}
              />
            {/if}
            <label
              class="arr-section-edit arr-section-color-wrap"
              style="--sec-hue:{section.hue}"
              title="Section color"
            >
              <span class="arr-section-tick" style="background:{section.hue}"></span>
              <input
                type="color"
                class="arr-section-color"
                value={section.hue}
                aria-label="{section.name} color"
                onclick={(event) => event.stopPropagation()}
                oninput={(event) => {
                  event.stopPropagation();
                  updateSectionHue(i, event.currentTarget.value);
                }}
              />
            </label>
            <span
              class="arr-section-edit arr-section-kind"
            >
              <button
                type="button"
                class="arr-kind-trigger"
                style="--sec-hue:{section.hue}"
                aria-haspopup="listbox"
                aria-expanded={openSectionKindIndex === i}
                aria-label="{section.name} part type"
                onclick={(event) => toggleSectionKindMenu(i, event.currentTarget as HTMLElement, event)}
                onkeydown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    toggleSectionKindMenu(i, event.currentTarget as HTMLElement, event);
                  }
                }}
              >
                <span class="arr-kind-label">{sectionKindLabel(section)}</span>
                <span class="arr-kind-chevron" aria-hidden="true">▾</span>
              </button>
            </span>
            {#if section.customName}
              <span class="arr-section-custom" title="Custom name — double-click to change">{section.customName}</span>
            {/if}
            {#if section.scene}
              <span class="arr-section-scene" title="Assigned clip set">{$clipGroups.find(g=>g.id===section.clipGroupId)?.name??'CLIPS'}</span>
            {/if}
            <span class="arr-section-bars">{section.bars}b</span>
          </div>
        {/each}
        {#each sectionBands as band, i (band.id)}
          {#if i > 0}
            <span
              class="arr-boundary"
              class:is-dragging={draggingBoundary?.index === i}
              style="left:{band.leftPct}%;--sec-hue:{band.hue}"
              role="slider"
              aria-valuemin={1}
              aria-valuemax={Math.max(1, totalBars)}
              aria-label="Boundary before {band.name}"
              aria-valuenow={band.startBar}
              tabindex="0"
              title="Drag to move this boundary (snaps to bars); arrow keys nudge by a bar"
              onpointerdown={(event) => startBoundaryDrag(event, i)}
              onclick={(event) => event.stopPropagation()}
              onkeydown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                event.stopPropagation();
                nudgeBoundary(i, event.key === 'ArrowLeft' ? -1 : 1);
              }}
            ></span>
          {/if}
        {/each}
      </div>
    </div>

    <!-- Bar ruler. Every 4 bars gets a number; the rest are hairlines. -->
    <div class="arr-row arr-row-ruler">
      <span class="arr-gutter"></span>
      <div class="arr-track arr-ruler" bind:this={timeTrack} role="button" tabindex="0" onclick={seekAt} onkeydown={seekAtKeyboard} title="Click to seek; Enter or Space seeks to the playhead">
        {@render beatGridOverlay()}
        {#if playheadSeconds >= viewport.startSeconds && playheadSeconds <= viewport.endSeconds}
          <i class="arr-tab" style:left={'clamp(0px, calc('+timePct(playheadSeconds)+'% - 4.5px), 100% - 9px)'}></i>
        {/if}
        {#each rulerTicks as tick (tick)}
          <span class="arr-bar-tick" style="left:{timePct(tick)}%"></span>
        {/each}
        {#each rulerMarks as mark (mark.label)}
          <span class="arr-bar" style="left:{timePct(mark.timeSeconds)}%">{mark.label}</span>
        {/each}
      </div>
    </div>

    {#if $transportDisplay.duration > 0}
      <div class="arr-row arr-row-music">
        <span class="arr-gutter"><span class="track-name">Mus</span></span>
        <div class="arr-track">
          <SongWave start={viewport.startSeconds} end={viewport.endSeconds} onseek={seekSong}/>
        </div>
      </div>
    {/if}

    <!-- One lane per rack slot. A cut is an object at a position in the song. -->
    {#each Array(slotCount) as _, slotIndex (slotIndex)}
      {@const info = slotInfo(slotIndex)}
      {@const shot = activeEdit?.shots.find(shot => shot.slot === slotIndex)}
      <div class="arr-row arr-row-slot" class:is-rowbreak={slotIndex === MAX_RACK_SLOTS_PER_ROW}>
        <button
          type="button"
          class="arr-gutter arr-gutter-slot"
          data-active={paintSlot === slotIndex}
          aria-pressed={paintSlot === slotIndex}
          style:--paint-color={shot?.color ?? info?.color ?? '#14b8a6'}
          title={shot ? 'S'+slotIndex+' · '+shot.name : info?.name}
          onclick={() => {
            paintSlot = slotIndex;
            if (shot) {
              const first = activeEdit?.cues.find(c => c.slot === slotIndex);
              if (first) seekSong(first.at);
            }
          }}
        >
          <span class="arr-gutter-slotname track-name">{shot ? 'S'+slotIndex : slotName(slotIndex)}</span>
          <span class="arr-gutter-fx" style:color={shot?.color ?? info?.color}>
            {shot?.name ?? info?.name ?? '—'}
          </span>
        </button>
        <div
          class="arr-track arr-lane"
          role="button"
          tabindex="0"
          onclick={(e) => paintAt(e, slotIndex)}
          onkeydown={(event) => paintAtKeyboard(event, slotIndex)}
          title="Click to place a cut on {info?.name ?? slotName(slotIndex)}; Enter or Space places one at the playhead"
        >
          {@render sectionOverlay()}
          {@render loopRegionOverlay()}
          {@render beatGridOverlay()}
          {#each writingRanges as writingRange (writingRange.start)}
            {#if writingRange.targetEnd !== null}
              <span class="arr-writing-target" aria-hidden="true"
                style="left:{timePct(writingRange.start)}%;width:{Math.max(0, timePct(writingRange.targetEnd) - timePct(writingRange.start))}%"></span>
            {/if}
            <span class="arr-writing-fill" class:is-exporting={writingRange.exporting} aria-hidden="true"
              style="left:{timePct(writingRange.start)}%;width:{Math.max(0, timePct(writingRange.end) - timePct(writingRange.start))}%"></span>
          {/each}
          {#if showRecordedLanes}
            {#each clipsBySlot[slotIndex] ?? [] as clip (clip.id)}
              <span
                class="arr-clip"
                style="left:{timePct(clip.start)}%;width:{Math.max(0.4, timePct(clip.end) - timePct(clip.start))}%;--clip-color:{info?.color ?? '#5f7378'}"
              ></span>
            {/each}
            {#each triggersBySlot[slotIndex] ?? [] as mark (mark.id)}
              <span
                class="arr-trigger"
                role="button"
                tabindex="0"
                style="left:{timePct(mark.seconds)}%;--trigger-color:{info?.color ?? '#5f7378'}"
                aria-label="Trigger on {slotName(slotIndex)} at {mark.seconds.toFixed(2)} seconds"
                aria-pressed={selectedTriggers.includes(mark.id)}
                title="Click to select · drag or use arrows to move · double-click or Delete to remove"
                onclick={(event) => {
                  event.stopPropagation();
                  if (!triggerMoved) toggleTrigger(mark.id);
                }}
                onkeydown={(event) => triggerKey(event, mark.id, mark.seconds)}
                onpointerdown={(event) => startTriggerDrag(event, mark.id)}
                ondblclick={(event) => {
                  event.stopPropagation();
                  deleteTriggerMark(mark.id);
                }}
              ></span>
            {/each}
          {/if}
          {#if queuedGhost?.slotIndex === slotIndex}
            <span
              class="arr-cut arr-cut-ghost"
              style="left:{timePct(queuedGhost.seconds)}%;--ghost-color:{info?.color ?? '#5f7378'}"
              title="Queued — lands on the next bar"
            ></span>
          {/if}
          {#each cutsBySlot[slotIndex] ?? [] as cut (cut.key)}
            {@const startPct = timePct(cut.start)}
            {@const endPct = timePct(cut.end)}
            <span
              class="arr-cut-bar"
              style="left:{startPct}%;width:{Math.max(0.15, endPct - startPct)}%;--c:{shot?.color ?? info?.color ?? '#5f7378'}"
            ></span>
          {/each}
        </div>
      </div>
    {/each}

    <!-- One playhead for the whole view, over every lane at once. -->
    {#if playheadSeconds >= viewport.startSeconds && playheadSeconds <= viewport.endSeconds}
      <span class="arr-playhead" style="left:calc(var(--arr-gutter-w) + 6px + {timePct(playheadSeconds) / 100} * (100% - var(--arr-gutter-w) - 6px))"></span>
    {/if}
   </div>
  </div>

  {#if $playbackWorkspace === 'timing'}<TimingPanel arrangementView={viewport} />{/if}
  {#if openSectionKindIndex !== null && kindMenuRect}
    {@const menuSection = $arrangement[openSectionKindIndex]}
    <div
      class="arr-kind-menu-portal"
      role="listbox"
      tabindex="-1"
      aria-label="{menuSection?.name ?? 'Section'} part type"
      style="top:{kindMenuRect.top}px;left:{kindMenuRect.left}px;min-width:{kindMenuRect.width}px;--sec-hue:{menuSection?.hue ?? '#7d9196'}"
      onclick={(event) => event.stopPropagation()}
      onkeydown={(event) => {
        event.stopPropagation();
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        const current = options.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          options[(current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          const index = openSectionKindIndex;
          openSectionKindIndex = null;
          kindMenuRect = null;
          if (index !== null) document.querySelectorAll<HTMLButtonElement>('.arr-kind-trigger')[index]?.focus();
        }
      }}
    >
      {#each SECTION_KIND_OPTIONS as option (option.value)}
        <button
          type="button"
          class="arr-kind-option"
          class:is-active={menuSection && sectionKindOf(menuSection) === option.value}
          role="option"
          aria-selected={menuSection && sectionKindOf(menuSection) === option.value}
          onclick={(event) => pickSectionKind(openSectionKindIndex!, option.value, event)}
        >
          <span class="arr-kind-swatch" style="background:{SECTION_KIND_HUE[option.value]}"></span>
          <span class="arr-kind-option-label">{option.label}</span>
        </button>
      {/each}
    </div>
  {/if}
</section>

<style>
  .arr-writing-target,.arr-writing-fill{position:absolute;top:0;bottom:0;pointer-events:none}
  .arr-writing-target{background:#c4b5fd0b;border-top:1px solid #c4b5fd55;border-bottom:1px solid #c4b5fd55}
  .arr-writing-fill{background:repeating-linear-gradient(135deg,#ec929d20 0 5px,#ec929d0d 5px 10px);border-right:2px solid #ec929d}
  .arr-writing-fill.is-exporting{background:repeating-linear-gradient(135deg,#7fe3d429 0 5px,#7fe3d40d 5px 10px);border-right-color:#7fe3d4}
  .arr-save-status{font:7px var(--font-ui);color:#839399;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}


  .arrange {
    --arr-gutter-w: 74px;
    --arr-inset: 10px;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: #0a0b0c;
  }

  .arr-head {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    min-height: 30px;
    padding: 4px 10px;
    border-bottom: 1px solid #141618;
    background: linear-gradient(180deg, #101214, #0c0d0f);
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
  }
  .arr-title {
    font-family: var(--font-ui);
    font-size: 9px;
    font-weight: 500;
    letter-spacing: 0.18em;
    color: #8ba0a6;
  }
  .arr-sub {
    font-family: var(--font-ui);
    font-size: 7px;
    letter-spacing: 0.12em;
    color: #33383f;
    font-variant-numeric: tabular-nums;
  }

  .arr-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 21px;
    padding: 0 6px;
    border: 0;
    border-radius: var(--control-radius);
    background: #1b1e21;
    color: #8a9ca5;
    box-shadow:var(--control-shadow);
    font-family: var(--font-ui);
    font-size: 8px;
    font-weight: 500;
    letter-spacing: 0.12em;
    white-space: nowrap;
  }
  .arr-btn:disabled{opacity:.42;cursor:default}
  .arr-btn:focus-visible{outline:1px solid var(--focus-ring);outline-offset:1px}
  .arr-btn:hover:not(:disabled) {
    color: #cfe0e2;
  }
  .arr-btn[data-active='true'] {
    border-color: transparent;
    box-shadow:var(--control-selected-shadow);
    background: #1d382b;
    color: #4ade80;
  }
  .arr-btn-rec[data-active='true'] {
    border-color: transparent;
    background: #48232b;
    color: #ff8fa3;
  }


  .arr-paint {
    display: flex;
    align-items: center;
    gap: 3px;
    margin-left: 8px;
  }
  .arr-paint-label {
    font-family: var(--font-ui);
    font-size: 8px;
    letter-spacing: 0.1em;
    color: #84939d;
  }
  .arr-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 20px;
    min-width: 21px;
    border: 0;
    padding: 0 3px;
    border-radius: var(--control-radius);
    background: #1b1e21;
    color: #91a0ae;
    font: 500 9px/1 var(--font-ui);
  }
  .arr-chip:hover { background: #272c31; }
  .arr-chip[data-active='true'] {
    background: color-mix(in srgb,var(--paint-color) 22%,#151a1c);
    color: var(--paint-color);
    box-shadow: var(--control-selected-shadow);
  }

  /*
   * Column flex, not a plain block: lanes share the viewport height instead of
   * collapsing to a thin strip with dead space underneath. flex-shrink: 0 keeps
   * each row readable; overflow scrolls when MIDI lanes stack up.
   */
  .arr-scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: auto;
    padding: 6px var(--arr-inset) 12px;
  }

  .arr-canvas {
    position: relative;
    flex: 1 0 auto;
    min-height: 100%;
    min-width: 100%;
    display: flex;
    flex-direction: column;
  }
  .arr-canvas::before,.arr-canvas::after{content:'';position:absolute;top:16px;bottom:0;pointer-events:none;z-index:3;border-left:1px solid #58706f}
  .arr-canvas::before{left:calc(var(--arr-gutter-w) + 6px)}
  .arr-canvas::after{right:0}
  .arr-row-bounds{height:14px;margin-bottom:4px}
  .arr-bounds{display:flex;justify-content:space-between;align-items:center;color:#a1b6b5;font:8px var(--font-mono);letter-spacing:.06em;white-space:nowrap}

  .arr-zoom {
    display: flex;
    align-items: center;
    gap: 3px;
    color: #6d8288;
    font: 7px var(--font-mono);
  }
  .arr-zoom .arr-btn { min-width: 18px; padding: 0; justify-content: center; }
  .arr-btn:disabled { opacity: 0.3; }

  .arr-row {
    display: flex;
    align-items: stretch;
    gap: 6px;
    margin-bottom: 2px;
    flex-shrink: 0;
  }
  .arr-row-sections {
    height: 30px;
    margin-bottom: 3px;
    position: relative;
    z-index: 4;
  }
  /* Follows .arr-bar's line-height — an 11px row clipped the taller numbers. */
  .arr-row-ruler { height: 18px; }
  .arr-row-music { height: 56px; margin-bottom: 3px; }
  .arr-tab {
    position:absolute; z-index:5; top:0; width:9px; height:12px; border-radius:2px 2px 0 0;
    background:#efb66a;clip-path:polygon(0 0,100% 0,100% 62%,50% 100%,0 62%);pointer-events:none;
  }
  /* Slot lanes carry more weight than channel lanes — they are the thing being
     authored; the channels are reference underneath them. */
  .arr-row-slot {
    flex: 3 0 auto;
    min-height: 28px;
    max-height: 72px;
  }

  /* Both rack rows use the same lane spacing. */
  .arr-row-slot.is-rowbreak {
    margin-top: 0;
  }

  .arr-gutter {
    display: flex;
    align-items: center;
    width: var(--arr-gutter-w);
    flex-shrink: 0;
    font-family: var(--font-ui);
    font-size: 6.5px;
    font-weight: 500;
    letter-spacing: 0.12em;
    color: #33383f;
    position: sticky;
    left: 0;
    z-index: 3;
    background: #0a0b0c;
  }

  .arr-gutter-slot {
    gap: 4px;
    padding: 0 4px 0 0;
    border: 0;
    border-right: 1px solid var(--control-hairline);
    background: #101214;
    text-align: left;
  }
  .arr-gutter-slot:hover { background: #1b2024; }
  .arr-gutter-slot[data-active='true'] {
    background: color-mix(in srgb,var(--paint-color) 17%,#13181b);
    border-color: transparent;
    box-shadow:var(--control-selected-shadow);
  }
  .track-name {
    display:flex; flex:none; width:14px; align-items:center; justify-content:center;
    writing-mode:vertical-rl; transform:rotate(180deg); white-space:nowrap;
    color:#9babb2; font:9px var(--font-ui); letter-spacing:.06em; text-transform:uppercase;
  }
  .arr-gutter-slotname { font-weight: 600; }
  .arr-gutter-slot[data-active="true"] .track-name { color: color-mix(in srgb,var(--paint-color) 68%,white); }
  .arr-gutter-fx {
    font: 9px var(--font-ui);
    letter-spacing: .02em;
    color: #778793;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }




  .arr-track {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .arr-sections {
    position: relative;
    min-height: 30px;
    overflow: visible;
  }
  .arr-section-loading {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-ui);
    font-size: 8px;
    letter-spacing: 0.08em;
    color: #7d9196;
    background: rgba(8, 10, 12, 0.72);
    pointer-events: none;
    z-index: 2;
  }
  .arr-section {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 0 5px;
    border-radius: 2px;
    background: transparent;
    text-align: left;
    box-sizing: border-box;
    overflow: hidden;
  }
  .arr-section[data-active='true'] {
    background: color-mix(in srgb, var(--sec-hue, #14b8a6) 30%, #14191d);
  }
  .arr-section-select {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    border-radius: inherit;
    background: transparent;
  }
  .arr-section-bars { pointer-events: none; }

  .arr-section-custom,
  .arr-section-scene {
    pointer-events: none;
    font-family: var(--font-ui);
    font-size: 7px;
    letter-spacing: 0.1em;
    white-space: nowrap;
  }
  .arr-section-custom {
    color: #e6f1f2;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .arr-section-scene {
    padding: 0 3px;
    background: color-mix(in srgb, var(--sec-hue) 22%, #161b1f);
    border-radius: 2px;
    color: color-mix(in srgb, var(--sec-hue) 75%, #ffffff);
  }

  .arr-rename-input {
    position: absolute;
    inset: 3px 4px;
    z-index: 4;
    min-width: 0;
    padding: 0 4px;
    border: 1px solid color-mix(in srgb, var(--sec-hue, #14b8a6) 45%, transparent);
    border-radius: 2px;
    background: #0c0d0f;
    color: #e6f1f2;
    font-family: var(--font-ui);
    font-size: 8px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    outline: none;
  }

  /* Drag target sits on the seam between two sections; wider than it looks so
     it can be grabbed without pixel hunting. */
  .arr-boundary {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 9px;
    margin-left: -4.5px;
    z-index: 3;
    cursor: ew-resize;
    touch-action: none;
  }
  .arr-boundary::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3.5px;
    width: 2px;
    border-radius: 1px;
    background: color-mix(in srgb, var(--sec-hue) 72%, #ffffff);
    opacity: 0;
    transition: opacity 120ms;
  }
  .arr-boundary:hover::after,
  .arr-boundary.is-dragging::after {
    opacity: 1;
  }

  .arr-secbar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    min-height: 26px;
    padding: 3px 10px;
    border-bottom: 1px solid #141618;
    background: color-mix(in srgb, var(--sec-hue) 6%, #0c0d0f);
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .arr-secbar-name {
    color: color-mix(in srgb, var(--sec-hue) 70%, #ffffff);
    font-family: var(--font-ui);
    font-size: 8px;
    font-weight: 600;
    letter-spacing: 0.14em;
    white-space: nowrap;
  }
  .arr-secbar-meta,
  .arr-secbar-hint {
    color: #4b5d63;
    font-family: var(--font-ui);
    font-size: 7px;
    letter-spacing: 0.1em;
    white-space: nowrap;
  }
  .arr-secbar-hint {
    margin-left: auto;
  }
  .arr-secbar-sep {
    width: 1px;
    height: 14px;
    background: #1e2226;
  }

  .arr-export-progress {
    position: relative;
    width: 160px;
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #1e2226;
  }
  .arr-export-progress > span {
    position: absolute;
    inset: 0 auto 0 0;
    background: #9d7bff;
  }
  .arr-export-error {
    color: #ff8fa3;
    font-family: var(--font-ui);
    font-size: 7px;
    letter-spacing: 0.1em;
  }

  .arr-mode {
    display: flex;
    gap: 1px;
  }
  /* Lit like Ableton's Back to Arrangement: something is overriding the timeline. */
  .arr-btn-back {
    border-color: #ff9f4388;
    background: #ff9f431c;
    color: #ffb46b;
  }
  .arr-section[data-selected='true'] {
    box-shadow: var(--control-selected-shadow);
    background: color-mix(in srgb, var(--sec-hue, #14b8a6) 42%, #191e24);
  }
  .arr-section-abs {
    position: absolute;
    top: 0;
    bottom: 0;
    min-width: 0;
    overflow: hidden;
    container-type:inline-size;
    z-index: 2;
    border: 0;
    background: color-mix(in srgb, var(--sec-hue, #14b8a6) 22%, #101416);
    backdrop-filter: blur(14px) saturate(1.15);
    -webkit-backdrop-filter: blur(14px) saturate(1.15);
  }
  @container(max-width:80px){
    .arr-section-abs .arr-section-scene,.arr-section-abs .arr-section-custom{display:none}
  }
  @container(max-width:48px){
    .arr-section-abs .arr-section-kind,.arr-section-abs .arr-section-color-wrap{display:none}
  }
  .arr-section:hover {
    background: color-mix(in srgb, var(--sec-hue, #14b8a6) 18%, rgba(255, 255, 255, 0.08));
  }
  .arr-section-tick {
    width: 7px;
    height: 7px;
    flex-shrink: 0;
    border-radius: 1px;
    pointer-events: none;
    box-shadow: none;
  }
  .arr-section-color-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    margin: 0;
    cursor: pointer;
  }
  .arr-section-color {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
    border: 0;
    padding: 0;
  }
  .arr-section-kind {
    position: relative;
    flex: 1;
    min-width: 44px;
    display: flex;
  }
  .arr-kind-trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 3px;
    width: 100%;
    min-width: 0;
    padding: 0 1px;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: color-mix(in srgb, var(--sec-hue, #cfe0e2) 82%, #ffffff);
    font-family: var(--font-ui);
    font-size: 7px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-align: left;
    cursor: pointer;
    box-shadow: none;
  }
  .arr-kind-trigger:hover,
  .arr-kind-trigger:focus-visible {
    color: var(--sec-hue, #cfe0e2);
    background: transparent;
    outline: none;
  }
  .arr-kind-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .arr-kind-chevron {
    flex-shrink: 0;
    opacity: 0.72;
    font-size: 8px;
    line-height: 1;
  }
  .arr-kind-menu-portal {
    position: fixed;
    z-index: 2000;
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--sec-hue, #7d9196) 42%, rgba(255, 255, 255, 0.12));
    border-radius: 3px;
    background: rgba(8, 10, 12, 0.94);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    overflow: hidden;
  }
  .arr-kind-option {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    padding: 5px 7px;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: #d5e0e6;
    font-family: var(--font-ui);
    font-size: 7px;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-align: left;
    cursor: pointer;
  }
  .arr-kind-swatch {
    width: 7px;
    height: 7px;
    flex-shrink: 0;
    border-radius: 1px;
    box-shadow: none;
  }
  .arr-kind-option-label {
    flex: 1;
    min-width: 0;
  }
  .arr-kind-option:hover,
  .arr-kind-option:focus-visible {
    background: color-mix(in srgb, var(--sec-hue, #7d9196) 16%, transparent);
    color: color-mix(in srgb, var(--sec-hue, #e8f0f4) 75%, #ffffff);
    outline: none;
  }
  .arr-kind-option.is-active {
    background: color-mix(in srgb, var(--sec-hue, #7d9196) 32%, transparent);
    color: color-mix(in srgb, var(--sec-hue, #f6fcfd) 80%, #ffffff);
  }
  .arr-kind-option.is-active .arr-kind-swatch {
    box-shadow: none;
  }
  .arr-section-bars {
    flex-shrink: 0;
    font-family: var(--font-ui);
    font-size: 6.5px;
    color: #55696e;
    font-variant-numeric: tabular-nums;
  }

  .arr-ruler {
    border-bottom: 1px solid var(--control-hairline); overflow:hidden; background:#0c0e10; cursor:ew-resize;
  }
  .arr-bar-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    border-left: 1px solid #1e2428;
    pointer-events: none;
  }
  /* Was 6px in #3c464a: below a readable size and barely above the lane
     colour, so bar positions could not be read at a glance while performing.
     Selecting the text did not help either, because a 6px glyph highlights to
     a sliver. Bigger and brighter, with a tick that actually marks the bar. */
  .arr-bar {
    position: absolute;
    top: 0;
    padding-left: 3px;
    border-left: 1px solid #2b3338;
    font-family: var(--font-mono);
    font-size: 9px;
    color: #8b979d;
    font-variant-numeric: tabular-nums;
    line-height: 13px;
  }

  .arr-beat-grid {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    border-left: 1px solid rgba(255, 255, 255, 0.045);
    pointer-events: none;
    z-index: 1;
  }

  .arr-loop-region {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
    border: 1px solid rgba(20, 184, 166, 0.32);
    background: rgba(20, 184, 166, 0.05);
    box-sizing: border-box;
    z-index: 0;
  }

  /* Hatched span where analysis never reached. Reads as absent data rather
     than an empty lane someone forgot to fill. */


  .arr-lane {
    border-radius: 2px;
    background: #0d0f11;
    cursor: crosshair;
  }

  /* Section bands + split lines — cut lanes, AUDIO, and MIDI stems share this. */
  .arr-sec-band {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
    border-right: 1px solid color-mix(in srgb, var(--sec-hue) 32%, transparent);
    background: color-mix(in srgb, var(--sec-hue) 7%, transparent);
  }
  .arr-sec-band:nth-of-type(odd) {
    background: color-mix(in srgb, var(--sec-hue) 12%, transparent);
  }
  .arr-sec-split {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    margin-left: -1px;
    border-left: 1px solid color-mix(in srgb, var(--sec-hue) 35%, transparent);
    opacity: 0.35;
    pointer-events: none;
    z-index: 1;
  }

  /* A cut is a mark at a moment, not a filled cell — sixteen bars of chorus can
     hold 256 of them and they must not merge into a bar. */
  .arr-clip {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 2px;
    z-index: 1;
    pointer-events: none;
    background: color-mix(in srgb, var(--clip-color) 42%, transparent);
    border: 0;
    box-shadow: none;
    background-image: repeating-linear-gradient(
      -45deg,
      color-mix(in srgb, var(--clip-color) 18%, transparent) 0 4px,
      transparent 4px 8px
    );
  }
  .arr-trigger {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 8px;
    margin-left: -4px;
    z-index: 3;
    pointer-events: auto;
    cursor: grab;
    background: var(--trigger-color);
    opacity: 0.92;
    box-shadow: 0 0 4px color-mix(in srgb, var(--trigger-color) 70%, transparent);
  }
  .arr-trigger[aria-pressed='true'] {
    background: #f3d08e;
    box-shadow: inset 0 -4px #a26e27;
    opacity: 1;
  }
  .arr-cut-bar {
    position: absolute;
    top: 0;
    bottom: 0;
    box-sizing: border-box;
    border: 0;
    border-radius: 2px;
    background: color-mix(in srgb, var(--c) 32%, transparent);
    z-index: 2;
  }

  .arr-cut {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 3px;
    margin-left: -1px;
    border-radius: 1px;
    z-index: 2;
  }

  /* Drawn ahead: a matte fill in the slot's colour, blinking in step with the
     PGM rail's queued state, until the playhead reaches it. Opacity only, so
     it stays on the compositor. */
  .arr-cut-ghost {
    background: color-mix(in srgb,var(--ghost-color) 28%,transparent);
    box-shadow: none;
    animation: ghost-blink 0.5s steps(2, jump-none) infinite;
  }
  @keyframes ghost-blink {
    from { opacity: 1; }
    to { opacity: 0.35; }
  }
  @media (prefers-reduced-motion: reduce) {
    .arr-cut-ghost { animation: none; opacity: 0.7; }
  }












  /* One line across every lane. On a song-length view this is the only thing
     that says where you are. */
  .arr-playhead {
    position: absolute;
    top: 6px;
    bottom: 12px;
    width: 1px;
    background: #efb66a;
    opacity: .72;
    pointer-events: none;
    z-index: 2;
  }

  @media (max-width: 1200px) {
    .arr-head { height: auto; min-height: 38px; flex-wrap: wrap; padding-block: 5px; }
    .arr-paint { order: 3; width: 100%; margin-left: 0; overflow-x: auto; }

    .arrange { --arr-gutter-w: 64px; --arr-inset: 8px; }
  }
</style>

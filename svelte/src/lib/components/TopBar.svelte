<script lang="ts">
  import type { Snippet } from 'svelte';
  import { serviceUnlockRequested, hostedServicesUnlocked, requireHostedAccess, openProtectedFilePicker } from '$lib/access/accessGate';
  import { timingPreparationBlocked } from "$lib/runtime/timing/readiness";
  import { performPreparationBlocked, performSamplerStatus } from '$lib/runtime/PerformTimeSamplerFrames';
  import { songAudioPending } from '$lib/audio/songReadiness';
  import { Upload, Play, Square, Music4, Disc3, Pause, Film, X, Undo2, Redo2, Shuffle, ChevronsDownUp, ChevronsUpDown, ListMusic, ArrowLeftRight, Scissors, SlidersHorizontal } from '@lucide/svelte';
  import { audioEngine } from '$lib/audio';
  import { canRedo, canUndo, fxHold, rackBottom, rackTop, redoRackParams, undoRackParams, midiLayers } from '$lib/stores/rack';
  import { canUndoTiming, canRedoTiming, undoTiming, redoTiming, timingEditorCollapsed, timingSettings, setTimingOrder, type TimingOrder } from '$lib/stores/timing';
  import { allModulesCollapsed, midiUiOpen, setMidiUiOpen, setMinimalPerformView, viewMode, fxLibOpen, pgmRailOpen, playbackWorkspace, type ViewMode } from '$lib/stores/rackUi';
  import { openWorkspace, programSource, toggleProgramSource, workspaceLocked } from '$lib/stores/workspace';
  import { timingSourcesCompact } from '$lib/stores/timingLayout';
  import { screenFxModules, screenFxViewer } from '$lib/stores/screenFx';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import TopBtn from '$lib/components/rack/TopBtn.svelte';
  import TopMenu from '$lib/components/rack/TopMenu.svelte';
  import DesktopUpdater from '$lib/components/DesktopUpdater.svelte';
  import { resetEdit, score, override } from '$lib/studio/session';
  import WorkflowHelp from '$lib/components/WorkflowHelp.svelte';
  import { workflowHelpOpen, openWorkflowHelp } from '$lib/stores/workflowHelp';
  import { autoRandom, linearOrder, setClipOrder, type ClipOrder } from '$lib/stores/pgm';
  import { midiChannels, pgmMidiChannelIds } from '$lib/stores/midiChannels';
  import { isHostedAnalysisEnabled } from '$lib/audio/essentia';
  import { isTauriRuntime } from '$lib/platform/runtime';
  import { planAudioUpload } from '$lib/audio/hostedAnalysisDecision';
  import { AUDIO_FILE_ACCEPT } from '$lib/media/filePickerAccept';
  import {
    readHostedAnalysisPreference,
    setHostedAnalysisPreference,
    type HostedAnalysisPreference
  } from '$lib/audio/hostedAnalysisPreference';
  import { arrangementStructureStatus, loadDemoArrangement } from '$lib/stores/arrangement';
  import { fetchDemoCatalog, loadCompleteDemo, workflowLoadStatus } from '$lib/runtime/demoWorkflow';
  import { downloadWorkflow, loadWorkflowFile } from '$lib/runtime/workflowFile';
  import { cuts } from '$lib/stores/arrangement';
  import { arrangementMode, arrangementOverridden, backToArrangement, setArrangementMode } from '$lib/arrangement/transportMode';
  import {
    arrangementStatusBadge,
    rhythmStatusBadge,
  } from '$lib/audio/analysisStatusBadges';

  interface Props {
    onRandomize: () => void;
    onClear: () => void;
    onLoadClips?: (files: File[]) => void | Promise<void>;
    loadedClipCount?: number;
    clipSlotCount?: number;
    sentinel?: Snippet<[string | null, (id: string | null) => void]>;
  }

  let {
    onRandomize,
    onClear,
    onLoadClips,
    loadedClipCount = 0,
    clipSlotCount = 0,
    sentinel
  }: Props = $props();

  const TEMPO_STEP = 0.1;
  const TEMPO_MIN = 0.5;
  const TEMPO_MAX = 2;

  let tapFlash = $state(false);
  let bpmEdit = $state<string | null>(null);
  let tapTimes: number[] = [];
  let soundTouch = $state(audioEngine.getSoundTouchState());
  let openMenu = $state<string | null>(null);
  function setOpenMenu(id: string | null) {
    openMenu = id;
  }
  const moduleMidiCount = $derived(Object.values($midiLayers).filter(Boolean).length);

  let audioInput: HTMLInputElement;
  let clipsInput: HTMLInputElement;
  let bpmInput = $state<HTMLInputElement>();
  let songButton = $state<HTMLButtonElement>();
  let analyzeButton = $state<HTMLButtonElement>();
  let localOnlyButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let pendingAudioFile = $state<File | null>(null);
  let rememberChoice = $state(false);
  let analysisPreference = $state<HostedAnalysisPreference>('ask');
  const hostedAnalysisAvailable = isHostedAnalysisEnabled();
  const nativeAnalysis = isTauriRuntime();

  $effect(() => {
    analysisPreference = readHostedAnalysisPreference();
  });

  // Public ready-made demos use the curated bundle, never dev-only QA paths.
  let selectsAvailable=$state(false);
  const WORKFLOWS = [
    {id:'redline-selects',label:'REDLINE · 12 SHOTS / AUTO EDIT',title:'Continuous shots, 4× interpolation and editable scene changes'},
    {id:'redline-pulse',label:'REDLINE · 12 SHOTS / LIVE PULSE',title:'Frame Lab timing in Perform · dotted 1 BT · 0% skip · MIDI speed ramps and Live Stage'},
    { id: 'redline-originals', label: 'REDLINE · COMPLETE PERFORM DEMO', title: 'Song, ten clips, finished arrangement and two reusable clip banks' },
    { id: 'redline-timing', label: 'REDLINE · COMPLETE TIMING DEMO', title: 'The complete arrangement with musical Timing settings; Ramp clips prepare automatically' },
    { id: 'song-clips', label: 'TEST SONG + CLIPS', title: 'Load the test song and fill every rack slot with test clips' },
    { id: 'song-clips-midi', label: 'SONG + CLIPS + MIDI', title: 'Also attach the MIDI parts to the rack and the stems to the arranger lanes' },
    { id: 'demo-arrangement', label: 'DEMO ARRANGEMENT', title: 'Replace the arrangement with the built-in demo sections and cuts' }
  ] as const;
  type WorkflowId = (typeof WORKFLOWS)[number]['id'];
  let testMediaAvailable = $state(false);
  let workflowBusy = $state<WorkflowId | 'load-file' | null>(null);
  let workflowError = $state<string | null>(null);
  let demoAvailable = $state(false);
  let demoChecking = $state(true);
  let demoCheckError = $state('');
  let demoCheckInFlight = false;
  async function checkDemoAvailability() {
    if (demoCheckInFlight) return;
    demoCheckInFlight = true;
    demoChecking = true;
    demoCheckError = '';
    try {
      await fetchDemoCatalog();
      demoAvailable = true;
    } catch (error) {
      demoAvailable = false;
      demoCheckError = error instanceof Error ? error.message : String(error);
    } finally {
      demoChecking = false;
      demoCheckInFlight = false;
    }
  }
  let workflowInput: HTMLInputElement;

  // Progress/errors remain actionable; completed notices leave the workspace clear.
  $effect(() => {
    const message = $workflowLoadStatus;
    if (!message || workflowBusy || workflowError || /missing|unavailable|failed|import matching|add .*clips/i.test(message)) return;
    const timeout = setTimeout(() => {
      workflowLoadStatus.update(current => current === message ? '' : current);
    }, 6500);
    return () => clearTimeout(timeout);
  });

  $effect(() => {
    void checkDemoAvailability();
    if(import.meta.env.DEV)fetch('/redline-selects/available').then(r=>r.json()).then(v=>selectsAvailable=v===true).catch(()=>{});
    if (import.meta.env.DEV) fetch('/qa-media/manifest.json', { method: 'HEAD' })
      .then((res) => (testMediaAvailable = res.ok)).catch(() => (testMediaAvailable = false));
  });

  const workflowLocked = $derived(workflowBusy !== null || $transportDisplay.playing || $arrangementMode !== 'live');
  function confirmWorkflowReplacement() {
    return !$cuts.length || window.confirm('Replace the current arrangement with this workflow? Save your workflow first if you want to keep it.');
  }

  async function runWorkflow(id: WorkflowId) {
    if (workflowLocked || !confirmWorkflowReplacement()) return;
    workflowBusy = id;
    workflowError = null;
    openMenu = null;
    try {
      if (id==='redline-selects') await loadCompleteDemo('timing',undefined,true);
      else if (id==='redline-pulse') await loadCompleteDemo('perform',undefined,'pulse');
      else if (id === 'demo-arrangement') {resetEdit();loadDemoArrangement();}
      else if (id === 'redline-timing' || id === 'redline-originals') await loadCompleteDemo(id === 'redline-timing' ? 'timing' : 'perform');
      else {
        const { fetchAndLoadQaMedia } = await import('$lib/qa/loadQaMedia');
        resetEdit();
        const manifest=await fetchAndLoadQaMedia(id === 'song-clips-midi' ? { midi: true, arrangerMidi: true } : undefined);
        if(manifest.clips?.length){
          const {addUrlClipsToLibrary}=await import('$lib/stores/clipLibrary');
          await addUrlClipsToLibrary(manifest.clips.map(name=>({name,url:'/qa-media/'+name})));
        }
      }
    } catch (err) {
      workflowError = err instanceof Error ? err.message : String(err);
      console.error('[workflow]', id, err);
    } finally {
      workflowBusy = null;
    }
  }

  async function importWorkflow(event: Event) {
    const input = event.currentTarget as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (!file || workflowLocked || !confirmWorkflowReplacement()) return;
    workflowBusy = 'load-file'; workflowError = null; openMenu = null;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('Workflow file is too large.');
      await loadWorkflowFile(await file.text());
    } catch (error) { workflowError = error instanceof Error ? error.message : String(error); }
    finally { workflowBusy = null; }
  }

  $effect(() => {
    const td = $transportDisplay;
    void td.beat;
    void td.playing;
    void td.amplitude;
    soundTouch = audioEngine.getSoundTouchState();
  });

  const td = $derived($transportDisplay);
  const workspaces = [
    { mode: 'timing', icon: Scissors, hint: 'Edit cuts, transitions and clip speed. Turn off Auto Edit for individual clip timing.' },
    { mode: 'perform', icon: SlidersHorizontal, hint: 'Trigger live cuts, shape the effects rack and play along with the music.' },
    { mode: 'arrange', icon: ListMusic, hint: 'Sequence sections and record cuts with the current program source.' }
  ] as const;
  const sourceLabel = $derived($programSource === 'edit' ? 'EDIT ON' : $programSource === 'rack' ? 'LIVE RACK' : 'CLIP TIMING');
  const sourceHint = $derived($programSource === 'edit'
    ? td.playing
      ? 'The edit controls cuts. Use Output FX to shape the picture live. Stop playback to switch to Live Rack.'
      : 'Switch to Live Rack to trigger your own cuts. The song edit stays available.'
    : td.playing
      ? 'Stop playback to return to the song edit.'
      : $viewMode === 'perform'
        ? 'Play the song edit and layer Output FX over its cuts.'
        : 'Return to the song edit and its transitions.');

  function chooseWorkspace(mode: ViewMode) {
    openWorkspace(mode, td.playing);
    if (mode === 'timing' && $viewMode === 'timing') {
      fxLibOpen.set(true);
      pgmRailOpen.set(true);
      timingEditorCollapsed.set(false);
    }
  }
  const beatOn = $derived(td.beatPhase < 0.15);
  const beatInBar = $derived(Math.floor(td.beat) % 4);

  const rhythmBadge = $derived(
    rhythmStatusBadge({
      analysisStatus: td.analysisStatus,
      usingUploadedTrack: td.usingUploadedTrack,
      analysisConfidence: td.analysisConfidence,
      analysisError: td.analysisError,
    }),
  );

  const arrangementBadge = $derived(
    arrangementStatusBadge({
      analysisStatus: td.analysisStatus,
      structureStatus: $arrangementStructureStatus,
      usingUploadedTrack: td.usingUploadedTrack,
    }),
  );

  function snapTempo(value: number) {
    const clamped = Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, value));
    return Math.round(clamped / TEMPO_STEP) * TEMPO_STEP;
  }

  function refreshSoundTouch() {
    soundTouch = audioEngine.getSoundTouchState();
  }

  function setTempo(value: number) {
    audioEngine.setTempo(snapTempo(value));
    refreshSoundTouch();
  }

  function nudgeTempo(delta: number) {
    setTempo(soundTouch.tempo + delta);
  }

  function nudgePitch(delta: number) {
    audioEngine.setPitch(soundTouch.pitchSemitones + delta);
    refreshSoundTouch();
  }

  function nudgeKey(delta: number) {
    audioEngine.nudgeKey(delta);
    refreshSoundTouch();
  }

  function commitBpm() {
    if (bpmEdit !== null) {
      const v = parseFloat(bpmEdit);
      if (Number.isFinite(v) && v >= 60 && v <= 200) audioEngine.setBPM(v);
    }
    bpmEdit = null;
  }

  function beginBpmEdit() {
    bpmEdit = String(Math.round(td.bpm));
    setTimeout(() => bpmInput?.focus(), 0);
  }

  function handleTap() {
    const now = performance.now();
    tapTimes = tapTimes.filter((t) => now - t < 3000);
    tapTimes.push(now);
    if (tapTimes.length >= 2) {
      const diffs: number[] = [];
      for (let i = 1; i < tapTimes.length; i++) {
        diffs.push(tapTimes[i]! - tapTimes[i - 1]!);
      }
      const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      audioEngine.setBPM(Math.round(60000 / avg));
    }
    tapFlash = true;
    setTimeout(() => (tapFlash = false), 100);
  }

  const playbackBlocked = $derived(workflowBusy !== null || $timingPreparationBlocked || $performPreparationBlocked || $songAudioPending);

  async function togglePlay() {
    if (td.playing) {
      audioEngine.stop('operator');
    } else if (!playbackBlocked) {
      await audioEngine.start();
    }
  }

  async function handleAudioUpload(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (file)await loadSongFile(file);
  }

  export async function loadSongFile(file:File) {
    if (!await requireHostedAccess()) return;

    // Shared with the phone drawer, so both shells answer this identically. It
    // also closes a gap here: a build with hosted analysis switched off used to
    // fall through to the prompt, offering a choice that could not be honoured
    // and an ANALYZE button that would start an upload with nowhere to go.
    const plan = planAudioUpload(readHostedAnalysisPreference(), hostedAnalysisAvailable);
    if (plan.action === 'load') {
      resetEdit();
      await audioEngine.loadAudioFile(file, { hostedAnalysis: plan.hostedAnalysis });
      return;
    }

    rememberChoice = false;
    pendingAudioFile = file;
    setTimeout(() => localOnlyButton?.focus(), 0);
  }

  async function resolveAudioUpload(choice: 'analyze' | 'local' | 'cancel') {
    const file = pendingAudioFile;
    pendingAudioFile = null;
    if (!file || choice === 'cancel') {
      songButton?.focus();
      return;
    }
    if (rememberChoice) {
      setHostedAnalysisPreference(choice);
      analysisPreference = choice;
    }
    resetEdit();
    await audioEngine.loadAudioFile(file, { hostedAnalysis: choice === 'analyze' });
  }

  function resetAnalysisPreference() {
    setHostedAnalysisPreference('ask');
    analysisPreference = 'ask';
  }

  async function handleClipsUpload(e: Event) {
    const files = [...((e.target as HTMLInputElement).files ?? [])];
    if (files.length > 0) await onLoadClips?.(files);
    (e.target as HTMLInputElement).value = '';
  }
</script>

<div class="topbar-shell">
  <input bind:this={audioInput} type="file" accept={AUDIO_FILE_ACCEPT} class="hidden" onchange={handleAudioUpload} />
  <input bind:this={clipsInput} type="file" accept="video/*" multiple class="hidden" onchange={handleClipsUpload} />

  <div class="topbar-row">
    <div class="topbar-main">
    <div class="topbar-brand" title="Beatsmaxxer Pro">
      <div
        class="status-dot"
        style="background:{td.playing ? '#14b8a6' : '#333a42'};box-shadow:{td.playing ? '0 0 6px #14b8a688' : 'none'}"
      ></div>
      <span class="brand-text">BEATSMAXXER PRO</span>
      <span class="brand-text brand-short" aria-hidden="true">BMX</span>
    </div>

    <div class="divider"></div>

    <button type="button" onclick={togglePlay} class="transport-btn" data-playing={td.playing} disabled={!td.playing && playbackBlocked} title={workflowBusy?'Loading workflow':$songAudioPending?'Preparing song audio':($timingPreparationBlocked||$performPreparationBlocked)?"Finish preparing clips before playback":undefined}>
      {#if td.playing}<Square size={9} />{:else}<Play size={9} />{/if}
      {td.playing ? 'STOP' : 'PLAY'}
    </button>
    {#if $playbackWorkspace === 'perform'}
      {@const memory = ($performSamplerStatus.usedBytes / 2**30).toFixed(2) + ' GiB'}
      {@const progress = $performSamplerStatus.frames + '/' + $performSamplerStatus.total + ' frames'}
      <span class={['gpu-status', { blocked: !!$performSamplerStatus.error }]} role="status"
        title={$performSamplerStatus.error ?? ($performSamplerStatus.pending
          ? `${$performSamplerStatus.pending} clips · ${progress} · ${memory}`
          : 'Scheduled clips preload into GPU memory before Play')}>
        {$performSamplerStatus.error ? 'GPU BLOCKED' : $performSamplerStatus.pending ? 'GPU LOADING' : 'GPU READY'}
        <span>{$performSamplerStatus.pending && !$performSamplerStatus.error ? progress : memory}</span>
      </span>
    {/if}

    <button bind:this={songButton} type="button" onclick={() => openProtectedFilePicker(audioInput)} class="transport-btn" data-active={td.usingUploadedTrack}>
      <Upload size={10} /> SONG
    </button>

    {#if analysisPreference !== 'ask'}
      <button
        type="button"
        onclick={resetAnalysisPreference}
        class="transport-btn consent-memo"
        title="New songs are loaded {analysisPreference === 'analyze'
          ? 'with hosted analysis'
          : 'locally only'} without asking. Click to be asked again."
      >
        AUTO·{analysisPreference === 'analyze' ? 'RHY' : 'LOC'}
      </button>
    {/if}

    {#if onLoadClips}
      <button
        type="button"
        onclick={() => openProtectedFilePicker(clipsInput)}
        title="Load video clips into rack slots ({loadedClipCount}/{clipSlotCount} filled)"
        class="transport-btn"
        data-clips={loadedClipCount > 0}
      >
        <Film size={10} /> CLIPS
        <span class="clip-count">{loadedClipCount}/{clipSlotCount}</span>
      </button>
    {/if}

    {#if td.usingUploadedTrack}
      <button type="button" onclick={() => {resetEdit();audioEngine.clearUploadedTrack();}} class="transport-btn transport-btn-danger">
        <X size={10} /> REMOVE
      </button>
    {/if}

    <div class="divider"></div>

    <div class="audio-group">
      <div
        class="bpm-block"
        title={td.bpmLocked ? 'Manual BPM — drives playback tempo (click BPM·M to restore Essentia)' : 'Effective BPM — follows tempo slider; click to type'}
      >
        <div
          class="beat-led"
          style="background:{beatOn && td.playing ? '#f59e0b' : '#1e2226'};box-shadow:{beatOn && td.playing ? '0 0 5px #f59e0b' : 'none'}"
        ></div>
        <div class="bpm-digit-slot">
          {#if bpmEdit !== null}
            <input
              bind:this={bpmInput}
              value={bpmEdit}
              oninput={(e) => (bpmEdit = e.currentTarget.value.replace(/[^0-9.]/g, ''))}
              onblur={commitBpm}
              onkeydown={(e) => {
                if (e.key === 'Enter') commitBpm();
                if (e.key === 'Escape') bpmEdit = null;
              }}
              class="bpm-input"
            />
          {:else}
            <span
              role="button"
              tabindex="0"
              onclick={beginBpmEdit}
              onkeydown={(e) => e.key === 'Enter' && beginBpmEdit()}
              class="bpm-value"
            >
              {Math.round(td.bpm).toString().padStart(3, '0')}
            </span>
          {/if}
        </div>
        <span
          role="button"
          tabindex="0"
          onclick={() => {
            if (td.bpmLocked) audioEngine.unlockBPM();
          }}
          onkeydown={(e) => {
            if (e.key === 'Enter' && td.bpmLocked) audioEngine.unlockBPM();
          }}
          class="bpm-mode"
          aria-disabled={!td.bpmLocked}
          style="color:{td.bpmLocked ? '#e2a030' : '#4a5060'};cursor:{td.bpmLocked ? 'pointer' : 'default'}"
        >
          {td.bpmLocked ? 'BPM·M' : 'BPM·A'}
        </span>
      </div>

      <div class="beat-dots">
        {#each [0, 1, 2, 3] as i (i)}
          {@const active = i === beatInBar && td.playing}
          <div
            style="background:{active ? '#38bdf8' : '#1a1e24'};box-shadow:{active ? '0 0 5px #38bdf8' : 'none'};border-color:{active ? '#38bdf844' : '#141618'}"
          ></div>
        {/each}
      </div>

      <div class="phase-bar">
        <div
          style="width:{td.beatPhase * 100}%;border-right:{td.playing ? '1px solid #14b8a6' : 'none'};transition:{td.beatPhase < 0.05 ? 'none' : 'width 0.02s linear'}"
        ></div>
        <span>{td.beatPhase.toFixed(2)}</span>
      </div>
    </div>

    <div
      class="rhy-badge"
      data-tone={rhythmBadge.tone}
      title={rhythmBadge.title}
      style="border-color:{rhythmBadge.color}33;color:{rhythmBadge.color}"
    >
      <Disc3 size={10} />
      {rhythmBadge.label}
    </div>

    <div
      class="rhy-badge"
      data-tone={arrangementBadge.tone}
      title={arrangementBadge.title}
      style="border-color:{arrangementBadge.color}33;color:{arrangementBadge.color}"
    >
      <ListMusic size={10} />
      {arrangementBadge.label}
    </div>

    <button type="button" onclick={handleTap} class="tap-btn" data-flash={tapFlash}>TAP</button>

    <div class="divider"></div>

    <div class="step-block key-block" title="Musical key — SoundTouch pitch shift">
      <button type="button" onclick={() => nudgeKey(-1)} class="step-btn" aria-label="Key down">−</button>
      <span>KEY·{soundTouch.key}</span>
      <button type="button" onclick={() => nudgeKey(1)} class="step-btn" aria-label="Key up">+</button>
    </div>

    <div class="step-block pitch-block" title="Pitch shift — audio only, beat markers unchanged">
      <button type="button" onclick={() => nudgePitch(-1)} class="step-btn" aria-label="Pitch down">−</button>
      <span>PITCH·{soundTouch.pitchSemitones >= 0 ? '+' : ''}{soundTouch.pitchSemitones}</span>
      <button type="button" onclick={() => nudgePitch(1)} class="step-btn" aria-label="Pitch up">+</button>
    </div>

    <div
      class="step-block tempo-step"
      class:soundtouch-on={soundTouch.active}
      title="Tempo — changes playback speed and effective BPM (0.5×–2×). Same stepper as KEY and PITCH."
    >
      <button type="button" onclick={() => nudgeTempo(-TEMPO_STEP)} class="step-btn" aria-label="Decrease tempo">−</button>
      <span>TEMPO·{soundTouch.tempo.toFixed(1)}×</span>
      <button type="button" onclick={() => nudgeTempo(TEMPO_STEP)} class="step-btn" aria-label="Increase tempo">+</button>
    </div>

    <div class="slider-block vol-block" title="Master volume">
      <span class="slider-label">VOL</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        aria-label="Master volume"
        value={soundTouch.volume}
        oninput={(e) => {
          audioEngine.setVolume(Number(e.currentTarget.value));
          refreshSoundTouch();
        }}
      />
    </div>

    </div>

    <div class="topbar-actions">
    {#if $viewMode === 'perform'}
      {#if $midiChannels.length === 0}
        <div class="rhy-badge midi-badge" data-tone={moduleMidiCount?'ok':'neutral'} role="status" title={moduleMidiCount?`${moduleMidiCount} module MIDI part(s) loaded. Global cut MIDI has no parts selected.`:'No module or global cut MIDI loaded. Load MIDI in MODULATE or the global MIDI input.'}>
          <Music4 size={10} /> {moduleMidiCount?`MIDI · ${moduleMidiCount} MODULE`:'MIDI · NONE'}
        </div>
      {:else}
        <TopMenu id="pgm-midi" label={`MIDI · ${$pgmMidiChannelIds.length}/${$midiChannels.length}`} openId={openMenu}
          onOpen={setOpenMenu} active={$pgmMidiChannelIds.length > 0} title="MIDI stems that advance Program">
          <div class="menu-section-label">MIDI CUT SOURCES</div>
          {#each $midiChannels as channel (channel.id)}
            {@const selected = $pgmMidiChannelIds.includes(channel.id)}
            <TopBtn label={channel.name} active={selected} accent
              title={`${selected ? 'Mute' : 'Use'} ${channel.name} for Program cuts`}
              onclick={() => pgmMidiChannelIds.update(ids => selected ? ids.filter(id => id !== channel.id) : [...ids, channel.id])} />
          {/each}
        </TopMenu>
      {/if}
    {/if}


    <input bind:this={workflowInput} type="file" accept=".json,application/json" onchange={importWorkflow} hidden />
      <TopMenu
        id="workflow"
        label={workflowBusy ? 'LOADING…' : 'WORKFLOW'}
        openId={openMenu}
        onOpen={setOpenMenu}
        active={workflowBusy !== null}
        title={workflowError ?? ($workflowLoadStatus || 'Load a demo, save your workflow, or restore a saved workflow')}
      >
        <div class="menu-section-label">LOAD</div>
        {#each WORKFLOWS as workflow (workflow.id)}
          {#if (workflow.id==='redline-selects'||workflow.id==='redline-pulse')?selectsAvailable:workflow.id.startsWith('redline-') || testMediaAvailable}
          <TopBtn
            label={workflow.label}
            title={workflow.title}
            disabled={workflowLocked || (workflow.id.startsWith('redline-') && !demoAvailable)}
            onclick={() => runWorkflow(workflow.id)}
          />
          {/if}
        {/each}
        {#if !demoAvailable}
          <p class="workflow-menu-note" role="status" aria-live="polite">
            {#if demoChecking}Checking demo files…
            {:else}{demoCheckError}
            {/if}
            <button type="button" aria-disabled={demoChecking} onclick={() => { void checkDemoAvailability(); }}>Retry</button>
          </p>
        {/if}
        <div class="menu-section-label">YOUR WORKFLOW</div>
        <TopBtn label="SAVE WORKFLOW…" title="Save sections, cuts, clip banks and settings; media files are referenced" disabled={workflowLocked || !td.trackName} onclick={() => { try { downloadWorkflow(); openMenu = null; } catch (error) { workflowError = String(error); } }} />
        <TopBtn label="LOAD WORKFLOW…" title="Restore a workflow file; public demo media loads automatically" disabled={workflowLocked} onclick={() => workflowInput.click()} />
        <p class="workflow-menu-note">Save your originals alongside the workflow file.</p>
        {#if !$hostedServicesUnlocked}
          <TopBtn label="UNLOCK HOSTED SERVICES…" title="Enter an access code for hosted uploads, analysis and GPU preparation" onclick={() => { openMenu = null; serviceUnlockRequested.set(true); }} />
        {/if}
      </TopMenu>
    {#if workflowError || $workflowLoadStatus}
      <div class="workflow-feedback" role="status" aria-live="polite">
        <span>{workflowError ?? $workflowLoadStatus}</span>
        {#if !workflowBusy}<button type="button" aria-label="Dismiss workflow message" onclick={() => { workflowError = null; workflowLoadStatus.set(''); }}>×</button>{/if}
      </div>
    {/if}
    {#if $arrangementMode === 'rec'}
      <button
        type="button"
        class="rec-badge"
        onclick={() => viewMode.set('arrange')}
        title="Recording cuts into the arrangement. Leaving Arrange ends this take."
      >● REC</button>
    {:else if $arrangementMode === 'play' && $viewMode === 'perform'}
      {#if $arrangementOverridden}
        <button type="button" class="transport-btn resume-edit" onclick={backToArrangement}
          title="End the manual override and follow the arrangement again">RESUME CUTS</button>
      {:else}
        <button type="button" class="transport-btn armed" onclick={() => setArrangementMode('live', td.time)}
          title="Arrangement cuts are armed. Click to return to live control.">ARMED</button>
      {/if}
    {/if}
    <div class="workspace-tabs" role="group" aria-label="Workspace">
      {#each workspaces as { mode, icon: Icon, hint } (mode)}
        {@const locked = workspaceLocked(mode, $programSource, td.playing)}
        {@const purpose = $programSource !== 'edit' ? hint
          : mode === 'perform' ? 'Keep the Timing edit playing and layer Output FX over its cuts. Select EDIT ON to switch to Live Rack.'
          : mode === 'arrange' ? 'Sequence the song edit and audition shots on its timeline.' : hint}
        <TopBtn label={mode.toUpperCase()} accent active={$viewMode === mode} disabled={locked}
          title={locked ? 'Stop playback before switching between Perform and Timing.' : purpose}
          onclick={() => chooseWorkspace(mode)}>
          {#snippet icon()}<Icon size={11} aria-hidden="true" />{/snippet}
        </TopBtn>
      {/each}
    </div>
    {#if $programSource === 'edit' && $override}
      <button type="button" class="transport-btn resume-edit" title="Leave the temporary clip preview and resume the edit here" onclick={() => override.set(null)}>RESUME EDIT</button>
    {:else if $score}
      <div class="program-source" role="group" aria-label="Program source" title={sourceHint}>
        PGM
        <button type="button" class="transport-btn" aria-label={sourceLabel} aria-describedby="program-source-hint"
          aria-pressed={$programSource === 'edit'}
          data-source={$programSource} disabled={td.playing} onclick={() => toggleProgramSource(td.playing)}>
          {sourceLabel}{#if $viewMode === 'perform' && $programSource === 'edit'}<span aria-hidden="true">+ FX</span>{/if}
          <ArrowLeftRight size={11} aria-hidden="true" />
        </button>
        <span hidden id="program-source-hint">{sourceHint}</span>
      </div>
    {/if}
    {#if $programSource !== 'edit'}
      <label class="clip-order">ORDER
        <select aria-label="Clip order"
          value={$playbackWorkspace === 'timing' ? $timingSettings.order ?? 'pass' : $autoRandom ? 'random' : $linearOrder ? 'linear' : 'hold'}
          onchange={(e) => {
            const order = e.currentTarget.value;
            if ($playbackWorkspace === 'timing') setTimingOrder(order as TimingOrder);
            else setClipOrder(order as ClipOrder);
          }}>
          <option value="hold">HOLD</option>
          <option value="linear">LINEAR</option>
          <option value="random">RANDOM</option>
          {#if $playbackWorkspace === 'timing'}<option value="pass">PASS THROUGH</option>{/if}
        </select>
      </label>
    {/if}
    <TopMenu
      id="edit"
      label="EDIT"
      openId={openMenu}
      onOpen={setOpenMenu}
      title="Undo, randomize, and clear the rack"
    >
      <div class="menu-row">
        <TopBtn label="UNDO" onclick={$viewMode==='timing'?undoTiming:undoRackParams} disabled={$viewMode==='timing'?!$canUndoTiming:!$canUndo}>
          {#snippet icon()}<Undo2 size={10} />{/snippet}
        </TopBtn>
        <TopBtn label="REDO" onclick={$viewMode==='timing'?redoTiming:redoRackParams} disabled={$viewMode==='timing'?!$canRedoTiming:!$canRedo}>
          {#snippet icon()}<Redo2 size={10} />{/snippet}
        </TopBtn>
      </div>
      <TopBtn
        label="RANDOMIZE"
        accent
        onclick={() => {
          onRandomize();
          openMenu = null;
        }}
      >
        {#snippet icon()}<Shuffle size={10} />{/snippet}
      </TopBtn>
      <TopBtn
        label="CLEAR"
        danger
        onclick={() => {
          onClear();
          openMenu = null;
        }}
      >
        {#snippet icon()}<X size={10} />{/snippet}
      </TopBtn>
    </TopMenu>


    <TopMenu
      id="view"
      label="VIEW"
      openId={openMenu}
      onOpen={setOpenMenu}
      active={$midiUiOpen || $allModulesCollapsed || $fxHold}
      title="Trigger source, layout, and screen treatment"
    >
      <div class="menu-section-label">TRIGGER</div>
      <div class="menu-row">
        <TopBtn
          label="ANALYSIS"
          accent
          active={!$midiUiOpen}
          title="Fire modules from onsets / rhythm analysis. Hides MIDI lanes."
          onclick={() => setMidiUiOpen(false)}
        />
        <TopBtn
          label="MIDI"
          accent
          active={$midiUiOpen}
          title="Show MIDI lanes and allow written notes to fire modules."
          onclick={() => setMidiUiOpen(true)}
        >
          {#snippet icon()}<Music4 size={10} />{/snippet}
        </TopBtn>
      </div>
      <div class="menu-section-label">LAYOUT</div>
      <TopBtn
        label={$allModulesCollapsed ? 'SHOW ALL' : 'MIN ALL'}
        accent
        active={$allModulesCollapsed}
        onclick={() => setMinimalPerformView([...$rackTop, ...$rackBottom], !$allModulesCollapsed)}
        title={$allModulesCollapsed
          ? 'Bring back the module controls and the side rails'
          : 'Collapse the modules to previews and retract both side rails'}
      >
        {#snippet icon()}
          {#if $allModulesCollapsed}<ChevronsUpDown size={10} />{:else}<ChevronsDownUp size={10} />{/if}
        {/snippet}
      </TopBtn>
      {#if $viewMode==='timing'}
        <div class="menu-section-label">TIMING SOURCES</div>
        <div class="menu-row">
          <TopBtn label="COMPACT PREVIEWS" accent active={$timingSourcesCompact} onclick={()=>timingSourcesCompact.set(true)} title="Two rows of six smaller source cards, with room for the Timing editor. Headers remain above their previews; the main program monitor keeps its size." />
          <TopBtn label="EXPANDED PREVIEWS" accent active={!$timingSourcesCompact} onclick={()=>timingSourcesCompact.set(false)} title="Two rows of six larger source previews." />
        </div>
      {/if}
      <div class="menu-section-label">SCANLINES</div>
      <p class="menu-hint">CRT glass on the picture — not a view switch. Program is the big monitor; tiles are the ten small previews.</p>
      <div class="menu-row">
        <TopBtn
          label="PROGRAM"
          accent
          active={$screenFxViewer}
          title="Scanlines and vignette on the big program monitor"
          onclick={() => screenFxViewer.update((v) => !v)}
        />
        <TopBtn
          label="TILES"
          accent
          active={$screenFxModules}
          title="Scanlines on the small rack previews — off by default because it muddies the image at that size"
          onclick={() => screenFxModules.update((v) => !v)}
        />
      </div>
      <button
        type="button"
        onclick={() => fxHold.update((h) => !h)}
        title={$fxHold ? 'Resume FX preview shaders' : 'Freeze all FX preview shaders'}
        aria-label={$fxHold ? 'Resume FX shaders' : 'Hold FX shaders'}
        class="hold-btn"
        data-active={$fxHold}
      >
        {#if $fxHold}<Play size={11} />{:else}<Pause size={11} />{/if}
        {$fxHold ? 'HELD' : 'HOLD'}
      </button>
    </TopMenu>

    {@render sentinel?.(openMenu, setOpenMenu)}
    <TopBtn label="HELP" title="Quick workflow diagrams, Timing controls, beats and bars" onclick={() => openWorkflowHelp()} />
    <DesktopUpdater />
    {#if $workflowHelpOpen}<WorkflowHelp />{/if}

    <div class="divider"></div>

    <div class="topbar-track">
      {#if td.usingUploadedTrack && td.trackName}
        <div class="track-chip" title={td.trackName}>
          <Music4 size={11} color="#38bdf8" />
          <span class="track-name" style="color:#8ec5ff">{td.trackName}</span>
        </div>
      {/if}

      <div class="vu-meter">
        {#each Array.from({ length: 16 }) as _, i (i)}
          {@const threshold = i / 16}
          {@const lit = td.playing && td.amplitude * 3.4 > threshold}
          {@const c = i > 13 ? '#ef4444' : i > 10 ? '#eab308' : '#14b8a6'}
          <div
            style="height:{4 + (i < 8 ? i : 15 - i)}px;background:{lit ? c : '#1a1e24'};box-shadow:{lit ? `0 0 3px ${c}66` : 'none'}"
          ></div>
        {/each}
      </div>
    </div>
    </div>
  </div>
</div>

{#if pendingAudioFile}
  <div
    class="analysis-consent-backdrop"
  >
    <div
      class="analysis-consent-dialog"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="analysis-consent-title"
      aria-describedby="analysis-consent-description"
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          void resolveAudioUpload('cancel');
        } else if (e.key === 'Tab' && !e.shiftKey && document.activeElement === cancelButton) {
          e.preventDefault();
          analyzeButton?.focus();
        } else if (e.key === 'Tab' && e.shiftKey && document.activeElement === analyzeButton) {
          e.preventDefault();
          cancelButton?.focus();
        }
      }}
    >
      <h2 id="analysis-consent-title">Analyze this upload?</h2>
      <p id="analysis-consent-description">
        {#if nativeAnalysis}
          Analyze uploads the full WAV or MP3 to the hosted Studio service (rhythm + song structure on GPU).
          The original audio stays unchanged for playback. Desktop uploads support up to 256 MiB.
        {:else}
          Analyze uploads the full MP3 to the hosted Studio service (rhythm + song structure on GPU).
          Other audio formats are not supported for analysis yet.
        {/if}
        Local-only playback can use any audio format your browser decodes.
      </p>
      <p class="analysis-consent-file">{pendingAudioFile.name}</p>
      <label class="analysis-consent-remember">
        <input type="checkbox" bind:checked={rememberChoice} />
        <span>Remember this choice and apply it to new songs automatically</span>
      </label>
      <div class="analysis-consent-actions">
        <button
          bind:this={analyzeButton}
          type="button"
          class="consent-btn consent-btn-analyze"
          onclick={() => resolveAudioUpload('analyze')}
        >ANALYZE</button>
        <button
          bind:this={localOnlyButton}
          type="button"
          class="consent-btn"
          onclick={() => resolveAudioUpload('local')}
        >LOCAL ONLY</button>
        <button
          bind:this={cancelButton}
          type="button"
          class="consent-btn consent-btn-cancel"
          onclick={() => resolveAudioUpload('cancel')}
        >CANCEL</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .workflow-menu-note button[aria-disabled="true"] { opacity: .5; cursor: wait; }
  .workflow-menu-note{max-width:300px;padding:8px 12px;margin:0;color:#b2bcc3;font:12px/1.5 var(--font-ui)}
  .workflow-menu-note button{border:0;background:#244b46;color:#d2fff0;padding:6px 10px;cursor:pointer}
  .workflow-feedback{position:fixed;bottom:14px;left:14px;z-index:4100;display:flex;align-items:center;gap:10px;max-width:min(440px,calc(100vw - 28px));padding:7px 10px;background:rgb(24 60 55 / 70%);color:#def8ef;font:11px/1.45 var(--font-ui);border-radius:2px}
  .workflow-feedback button{border:0;background:transparent;color:inherit;font:18px/1 var(--font-ui);cursor:pointer;min-width:24px;min-height:24px}
  .hidden {
    display: none;
  }

  /* Rhythm analysis is BEAT FX work, so the prompt borrows that family's teal
     (see modules/palette.ts) instead of a generic UI blue. */
  .analysis-consent-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background: rgba(6, 8, 9, 0.62);
    backdrop-filter: blur(10px) saturate(0.7);
    -webkit-backdrop-filter: blur(10px) saturate(0.7);
  }

  .analysis-consent-dialog {
    width: min(440px, 100%);
    padding: 18px;
    border: 1px solid #1d2b2b;
    /* The rack is square-cornered throughout — 2px is the house value. */
    border-radius: 2px;
    background:
      radial-gradient(120% 100% at 50% 0%, rgba(20, 184, 166, 0.07), transparent 70%),
      rgba(10, 12, 13, 0.92);
    box-shadow:
      0 24px 80px rgba(0, 0, 0, 0.9),
      inset 0 1px 0 rgba(153, 246, 228, 0.07);
    color: #8f9aa6;
    font-family: var(--font-ui);
  }

  /* Rack titles are 10px/0.14em uppercase; 15px/0.08em read as a different
     app's dialog sitting on top of this one. */
  .analysis-consent-dialog h2 {
    margin: 0 0 9px;
    color: #d8e4e2;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .analysis-consent-dialog p {
    margin: 0;
    font-size: 11px;
    line-height: 1.55;
  }

  .analysis-consent-file {
    margin-top: 10px !important;
    overflow: hidden;
    color: #99f6e4;
    font-family: var(--font-mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .analysis-consent-remember {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    color: #79838f;
    cursor: pointer;
    font-size: 10px;
    line-height: 1.35;
  }

  .analysis-consent-remember:hover {
    color: #9aa5b1;
  }

  /* The platform checkbox is a white box with a blue tick and cannot be tinted
     to the rack's palette, so it is drawn here instead. */
  .analysis-consent-remember input {
    flex: none;
    display: grid;
    place-content: center;
    width: 13px;
    height: 13px;
    margin: 0;
    border: 1px solid #37414a;
    border-radius: 2px;
    background: #0a0c0d;
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    transition:
      border-color 120ms ease,
      background 120ms ease;
  }

  .analysis-consent-remember input::after {
    content: '';
    width: 8px;
    height: 8px;
    background: #14b8a6;
    clip-path: polygon(14% 44%, 0 65%, 50% 100%, 100% 16%, 80% 0%, 43% 62%);
    transform: scale(0);
    transition: transform 120ms ease;
  }

  .analysis-consent-remember input:checked {
    border-color: #14b8a6;
    background: #06201d;
  }

  .analysis-consent-remember input:checked::after {
    transform: scale(1);
  }

  .analysis-consent-remember input:focus-visible {
    outline: 2px solid #14b8a6;
    outline-offset: 2px;
  }

  .analysis-consent-actions {
    display: flex;
    justify-content: flex-end;
    gap: 7px;
    margin-top: 16px;
  }

  .consent-memo {
    color: #99f6e4;
    letter-spacing: 0.06em;
  }

  .consent-btn {
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid #2a3138;
    border-radius: 2px;
    background: #101315;
    color: #8d96a5;
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: 9px;
    font-weight: 500;
    letter-spacing: 0.08em;
    transition:
      border-color 120ms ease,
      background 120ms ease,
      color 120ms ease;
  }

  .consent-btn:hover {
    border-color: #3a434c;
    color: #c2cad4;
  }

  .consent-btn:focus-visible {
    outline: 2px solid #14b8a6;
    outline-offset: 2px;
  }

  /* Primary action: the only one that sends audio anywhere. */
  .consent-btn-analyze {
    border-color: transparent;
    background: var(--control-selected);
    color: #99f6e4;
    box-shadow: inset 0 1px 0 rgba(153, 246, 228, 0.12);
  }

  .consent-btn-analyze:hover {
    background: #2d554d;
    color: #ccfbf1;
  }

  .consent-btn-cancel {
    color: #a15f5f;
  }

  .consent-btn-cancel:hover {
    color: #c46b6b;
  }

  .topbar-shell {
    --top-control-height: 22px;
    --ink-faint: #99a5b0;
    flex-shrink: 0;
    width: 100%;
    overflow: visible;
    font-family: var(--font-ui);
    background: linear-gradient(180deg, #202224 0%, #18191b 60%, #141516 100%);
    border-bottom: 2px solid #0a0b0c;
    border-top: 1px solid #2a2c2e;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.7);
    position: sticky;
    top: 0;
    z-index: 10;
  }

  .topbar-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 8px;
    min-height: 30px;
    width: 100%;
    min-width: 0;
  }

  .topbar-main {
    container: transport / inline-size;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px;
    padding-block: 4px;
    flex: 1 1 auto;
    min-width: 0;
  }

  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }



  .topbar-brand {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    transition:
      background-color var(--dur-control) var(--ease-out),
      box-shadow var(--dur-control) var(--ease-out),
      opacity var(--dur-control) var(--ease-out);
  }

  .brand-text {
    font-family: var(--font-brand);
    font-size: 10px;
    font-weight: 500;
    letter-spacing: 0.14em;
    color: #9da7b5;
  }

  .brand-short { display: none; }

  .gpu-status {
    display: flex;
    align-items: center;
    gap: 5px;
    height: var(--top-control-height);
    border: 1px solid var(--edge-soft);
    border-radius: 2px;
    background: var(--surface-canvas);
    color: #89c7b9;
    padding-inline: 6px;
    font: 500 9px/1 var(--font-ui);
    letter-spacing: .06em;
    white-space: nowrap;
  }

  .gpu-status span { color: #a6b2bd; font: 9px/1 var(--font-mono); }
  .gpu-status.blocked { color: #fa918d; }

  .transport-btn {
    justify-content: center;
    line-height: 1;
    height: var(--top-control-height);
    padding-inline: 10px;
    background: var(--control-face);
    border: 1px solid;
    border-color: var(--control-hairline);
    border-radius: var(--control-radius);
    cursor: pointer;
    color: #a6b2bd;
    display: flex;
    align-items: center;
    gap: 4px;
    font-weight: 500;
    font-size: 9px;
    letter-spacing: 0.1em;
    box-shadow: var(--control-shadow);
    transition:
      background var(--dur-control) var(--ease-out),
      border-color var(--dur-control) var(--ease-out),
      color var(--dur-control) var(--ease-out),
      box-shadow var(--dur-control) var(--ease-out),
      transform var(--dur-press) var(--ease-out);
    flex-shrink: 0;
  }

  .transport-btn:hover:not(:disabled) {
    background: var(--control-face-hover);
    color: var(--ink);
  }

  .transport-btn:active:not(:disabled),
  .tap-btn:active:not(:disabled),
  .hold-btn:active:not(:disabled) {
    transform: translateY(0.5px);
    box-shadow: var(--control-shadow-pressed);
  }

  .transport-btn[data-playing] {
    background: #172624;
    border-color: transparent;
    color: #7fe3d4;
  }

  .transport-btn[data-playing='true'] {
    background: #192f2b;
    border-color: transparent;
    box-shadow: var(--control-shadow-pressed);
  }

  .transport-btn[data-active='true'] {
    color: #77cdf4;
    border-color: transparent;
    background: #1d303d;
  }

  .transport-btn[data-clips='true'] {
    color: #bbabfb;
    border-color: transparent;
    background: #2b2339;
  }

  .transport-btn-danger {
    background: linear-gradient(180deg, #241919, #1b1212);
    border-color: transparent;
    color: #d56b6b;
  }

  .clip-count {
    font-family: var(--font-mono);
    font-size: 8px;
    color: #969eaf;
  }

  .topbar-track {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .track-chip {
    display: flex;
    align-items: center;
    gap: 6px;
    height: var(--top-control-height);
    min-width: 0;
    max-width: 180px;
    padding-inline: 8px;
    background: linear-gradient(180deg, #101214, #0b0d0f);
    border: 1px solid #171a1d;
    border-radius: var(--control-radius);
    box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.7);
    overflow: hidden;
  }

  .track-name {
    font-family: var(--font-mono);
    font-size: 9px;
    letter-spacing: 0.03em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vu-meter {
    display: flex;
    gap: 1px;
    align-items: flex-end;
    height: 20px;
    flex-shrink: 0;
  }

  .vu-meter div {
    width: 3px;
    border-radius: 0.5px;
    transition: background 0.04s;
  }

  .audio-group {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }

  .bpm-block,
  .beat-dots,
  .phase-bar,
  .rhy-badge,
  .step-block,
  .slider-block {
    height: var(--top-control-height);
    background: linear-gradient(180deg, #0e1012, #0a0c0e);
    border: 1px solid #1a1c1e;
    border-radius: 2px;
    box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.7);
    flex-shrink: 0;
  }

  .bpm-block {
    display: flex;
    align-items: center;
    gap: 5px;
    padding-inline: 8px;
    width: 118px;
    min-width: 118px;
    max-width: 118px;
    box-sizing: border-box;
  }

  .bpm-digit-slot {
    width: 36px;
    min-width: 36px;
    max-width: 36px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .beat-led {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    transition: background 0.04s, box-shadow 0.04s;
  }

  .bpm-input {
    width: 100%;
    min-width: 0;
    padding: 0;
    margin: 0;
    background: transparent;
    border: none;
    outline: none;
    font-family: var(--font-mono);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: #ffd77a;
    letter-spacing: 0;
    text-align: center;
    line-height: 1;
  }

  .bpm-value {
    display: block;
    width: 100%;
    font-family: var(--font-mono);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: #e2a030;
    letter-spacing: 0;
    line-height: 1;
    text-align: center;
    cursor: text;
  }

  .bpm-mode {
    width: 34px;
    min-width: 34px;
    flex-shrink: 0;
    text-align: left;
    font-size: 7px;
    font-weight: 500;
    letter-spacing: 0.1em;
  }

  .beat-dots {
    display: flex;
    align-items: center;
    gap: 3px;
    padding-inline: 6px;
    width: 46px;
    min-width: 46px;
    box-sizing: border-box;
  }

  .beat-dots div {
    width: 7px;
    height: 7px;
    border-radius: 1px;
    border: 1px solid;
    transition:
      background-color 50ms linear,
      border-color 50ms linear,
      box-shadow 50ms linear;
  }

  .phase-bar {
    width: 58px;
    position: relative;
    overflow: hidden;
  }

  .phase-bar div {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: linear-gradient(90deg, #14b8a622, #14b8a655);
  }

  .phase-bar span {
    position: absolute;
    right: 3px;
    top: 50%;
    transform: translateY(-50%);
    font-family: var(--font-mono);
    font-size: 7px;
    color: #3a4050;
  }

  .divider {
    width: 1px;
    height: 20px;
    background: #1e2226;
    flex-shrink: 0;
  }

  .rhy-badge {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-inline: 7px;
    font-weight: 500;
    font-size: 9px;
    letter-spacing: 0.1em;
    white-space: nowrap;
    width: 62px;
    min-width: 62px;
    box-sizing: border-box;
    justify-content: center;
  }

  .rhy-badge[data-tone='idle'],
  .rhy-badge[data-tone='muted'] {
    opacity: 0.58;
  }

  .midi-badge { width: auto; color: var(--ink-dim); }

  .tap-btn {
    height: var(--top-control-height);
    padding-inline: 8px;
    background: linear-gradient(180deg, #161a1e, #101418);
    border: 1px solid var(--control-hairline);
    border-radius: var(--control-radius);
    cursor: pointer;
    color: var(--ink-dim);
    font-weight: 500;
    font-size: 9px;
    letter-spacing: 0.1em;
    box-shadow: var(--control-shadow);
    transition:
      background var(--dur-press) var(--ease-out),
      border-color var(--dur-press) var(--ease-out),
      color var(--dur-press) var(--ease-out),
      box-shadow var(--dur-press) var(--ease-out),
      transform var(--dur-press) var(--ease-out);
    flex-shrink: 0;
  }

  .tap-btn[data-flash='true'] {
    background: linear-gradient(180deg, #1a2a3a, #111c28);
    border-color: transparent;
    color: #38bdf8;
    box-shadow: var(--control-selected-shadow);
  }

  .step-block {
    display: flex;
    align-items: center;
    gap: 3px;
    padding-inline: 4px;
    box-sizing: border-box;
  }

  .step-block span {
    font-family: var(--font-mono);
    font-size: 8px;
    color: #94a3b8;
    text-align: center;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .key-block {
    width: 76px;
    min-width: 76px;
  }

  .key-block span {
    color: #c4b5fd;
  }

  .pitch-block {
    width: 92px;
    min-width: 92px;
  }

  .step-btn {
    background: none;
    border: none;
    color: #64748b;
    cursor: pointer;
    font-size: 11px;
    padding: 0 4px;
    line-height: 1;
  }

  .tempo-step {
    width: 100px;
    min-width: 100px;
    max-width: 100px;
  }

  .tempo-step span {
    color: #7dd3fc;
    flex: 0 1 auto;
  }

  .tempo-step.soundtouch-on {
    border-color: #a78bfa33;
  }

  .slider-block {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-inline: 5px;
    box-sizing: border-box;
  }

  .rec-badge {
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--control-radius);
    background: #2a0e0e;
    color: #f87171;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.14em;
    cursor: pointer;
    animation: rec-pulse 1.2s ease-in-out infinite;
  }
  @keyframes rec-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.55; }
  }

  .vol-block {
    width: 92px;
    min-width: 92px;
    max-width: 92px;
  }

  .slider-label {
    font-size: 7px;
    color: #64748b;
    font-weight: 500;
    letter-spacing: 0.08em;
    flex-shrink: 0;
  }

  .vol-block input[type='range'] {
    width: 56px;
    min-width: 56px;
    height: 4px;
    accent-color: #14b8a6;
  }

  .hold-btn {
    height: var(--top-control-height);
    width: 26px;
    flex-shrink: 0;
    padding: 0;
    background: linear-gradient(180deg, #191b1d, #131517);
    border: 1px solid #222428;
    border-radius: var(--control-radius);
    cursor: pointer;
    color: #3a4050;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: var(--control-shadow);
    transition:
      background var(--dur-control) var(--ease-out),
      border-color var(--dur-control) var(--ease-out),
      color var(--dur-control) var(--ease-out),
      box-shadow var(--dur-control) var(--ease-out),
      transform var(--dur-press) var(--ease-out);
  }

  .hold-btn[data-active='true'] {
    background: linear-gradient(180deg, #2a1a1a, #1c1212);
    border-color: transparent;
    color: #ef4444;
    box-shadow: var(--control-selected-shadow);
  }

  .menu-section-label {
    font-family: var(--font-ui);
    font-size: 9px;
    font-weight: 500;
    letter-spacing: 0.14em;
    color: var(--ink-dim);
  }

  .menu-hint {
    margin: 0;
    font-size: 10px;
    line-height: 1.35;
    color: #97a4b2;
  }

  .menu-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  @media (prefers-reduced-motion: reduce) {
    .transport-btn,
    .tap-btn,
    .hold-btn {
      transition-duration: 0ms;
    }
  }

  .workspace-tabs { display: flex; gap: 2px; padding-inline: 4px; }
  .workspace-tabs :global(.top-btn) { justify-content: center; }
  .clip-order, .program-source {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--ink-dim);
    font: 500 8px var(--font-ui);
    letter-spacing: .08em;
  }
  .program-source button {
    padding-inline: 6px;
    color: #8fd4fd;
    border-color: transparent;
    background: #213947;
  }
  .program-source button[data-source='rack'] {
    color: #f3c27e;
    border-color: transparent;
    background: #382d20;
  }
  .program-source button:disabled { cursor: not-allowed; }
  .program-source button:disabled :global(svg) { opacity: .35; }
  .program-source button:hover:not(:disabled) { filter: brightness(1.18); }
  .armed { background: #1e4036; border-color: transparent; color: #8ee0bc; }
  .resume-edit { color: #f3c27e; border-color: transparent; }
  .clip-order select {
    height: var(--top-control-height);
    background: #13191a;
    border: 1px solid var(--control-hairline);
    color: #8acebf;
    font: 9px var(--font-ui);
    padding: 0 4px;
    border-radius: 2px;
  }

  /* The rack is zoomed as a unit. Fit the transport to space left by the
     current workspace, GPU status, program source and menus. */
  @container transport (max-width: 1510px) {
    .transport-btn { padding-inline: 6px; }
    .gpu-status { flex-direction: column; justify-content: center; gap: 1px; }
    .gpu-status span { font-size: 8px; }
  }
  @container transport (max-width: 1370px) {
    .phase-bar { display: none; }
    .bpm-block { width: 96px; min-width: 96px; padding-inline: 4px; gap: 3px; }
    .rhy-badge { width: 54px; min-width: 54px; padding-inline: 3px; }
    .step-block { padding-inline: 1px; gap: 1px; }
    .key-block { width: 65px; min-width: 65px; }
    .pitch-block { width: 80px; min-width: 80px; }
    .tempo-step { width: 90px; min-width: 90px; }
    .tap-btn { padding-inline: 5px; }
  }
  @container transport (max-width: 1210px) {
    .topbar-main:has(.transport-btn-danger) .beat-dots { display: none; }
    .transport-btn { padding-inline: 4px; }
  }
  @container transport (max-width: 1140px) {
    .topbar-main:has(.gpu-status):has(.transport-btn-danger) .brand-text { display: none; }
    .topbar-main:has(.gpu-status):has(.transport-btn-danger) .brand-short { display: inline; }
  }
  @container transport (max-width: 1080px) {
    .beat-dots, .brand-text { display: none; }
    .brand-short { display: inline; }
  }
  @container transport (max-width: 1040px) {
    .clip-count, .rhy-badge :global(svg), .divider { display: none; }
    .rhy-badge { width: 46px; min-width: 46px; }
    .vol-block { min-width: 72px; width: 72px; }
    .vol-block input[type='range'] { width: 40px; min-width: 40px; }
  }
  @container transport (max-width: 955px) {
    .topbar-brand { display: none; }
  }
  @media (max-width: 2350px) {
    .track-chip { max-width: 108px; }
    .topbar-track:has(.track-chip) .vu-meter { display: none; }
    .topbar-actions { gap: 3px; }
  }

</style>

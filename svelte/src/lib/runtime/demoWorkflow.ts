import { createEdit, prepareTiming, publishCuts } from '$lib/studio/build';
import { outputRack, parseOutput, insertPack } from '$lib/modules/outputRack';
import { resetEdit, autoEditOpen } from '$lib/studio/session';
import { redlineShots } from '$lib/studio/score';
import { rememberGeneratedInterpolation } from './timing/interpolation';
import selects from '$lib/studio/selects.json';
import drumTrack from '$lib/studio/redline-drums.json';
import { RACK_SLOT_COUNT } from '$lib/modules/rackSlots';
import { get, writable } from 'svelte/store';
import { audioEngine } from '$lib/audio';
import { addClipsToLibrary } from '$lib/stores/clipLibrary';
import { rackTop, rackBottom, moduleParams, bypassed, midiLayers, type MidiLayer } from '$lib/stores/rack';
import { viewMode, midiUiOpen } from '$lib/stores/rackUi';
import { loadBundledMidiChannels, restoreMidiChannels } from '$lib/stores/midiChannels';
import { triggerSource, triggerMidiModule } from '$lib/stores/triggerLane';
import { timingSettings, parseTimingSettings } from '$lib/stores/timing';
import { applyLiveGrid, livePatterns, patternSettings } from './pgm/livePatterns';
import { loadTimingBundle } from '$lib/stores/timingSignals';
import { normalizeStructureAnalysis } from '$lib/audio/structureNormalize';
import { arrangement, cuts, applySectionBank, applyStructureToArrangement, autoClips, activeSectionIndex, DEFAULT_ARRANGEMENT, protectRestoredArrangement, resetArrangement, type SectionScene } from '$lib/stores/arrangement';
import { waitForArrangementRestore } from '$lib/arrangement/persistence';
import { clipGroups } from '$lib/arrangement/clipGroups';
import { recallScene } from '$lib/arrangement/sectionScenes';
import { arrangementMode } from '$lib/arrangement/transportMode';
import { DEFAULT_RACK_TOP, DEFAULT_RACK_BOTTOM, listCatalog } from '$lib/modules/catalog';
import { setClipOrder, intervalBeats, feel, commitPgmCut } from '$lib/stores/pgm';
import { moduleTriggerSource } from '$lib/stores/midiTrigger';
import { supportsModuleMidi } from '$lib/modules/midiContracts';
import { type DemoManifest, type DemoAsset } from './demoManifest';
import { loadDemoCatalog } from './demoCatalog';
import { hostedDemoFetch } from '$lib/platform/hostedApi';

export const workflowLoadStatus = writable('');
export let loadedDemo: { id: string; generation: number } | undefined;
let catalog: DemoManifest | undefined;
export async function fetchDemoCatalog() {
  return catalog = await loadDemoCatalog();
}
// The library keys clips by name, size and modification time. Reuse the
// verified File while it is held by a deck or the library, without keeping
// a second copy of potentially large media alive after a project closes.
const verifiedClips = new Map<string, WeakRef<File>>();
async function downloadAsset(asset: DemoAsset) {
  const key = /\.mp4$/i.test(asset.name)
    ? JSON.stringify([asset.sha256, asset.size, asset.name, asset.type])
    : null;
  const existing = key && verifiedClips.get(key)?.deref();
  if (existing) return existing;
  const response = asset.path.startsWith('/redline-selects/') ? await fetch(asset.path) : await hostedDemoFetch(asset.path);
  if (!response.ok) throw new Error(`Could not load ${asset.name}. Retry the workflow.`);
  const bytes = await response.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== asset.size || digest !== asset.sha256) throw new Error(`Demo file failed verification: ${asset.name}`);
  const file = new File([bytes], asset.name, { type: asset.type });
  if (key) verifiedClips.set(key, new WeakRef(file));
  return file;
}

/** One public bundle, using the same original media, scene recall and take model as user workflows. */
export async function loadCompleteDemo(workspace: 'perform' | 'timing' = 'perform', expectedSong?: { name: string; duration: number }, useSelects:boolean|'pulse' = false) {
  const pulse=useSelects==='pulse';
  if (get(arrangementMode) !== 'live') throw new Error('End REC or PLAY before loading a workflow.');
  if (audioEngine.getState().playing) throw new Error('Stop playback before loading a workflow.');
  workflowLoadStatus.set('Loading demo files…');
  try {
    const manifest = catalog ?? await fetchDemoCatalog();
    const sources=useSelects?selects.map(s=>({...s,type:'video/mp4',path:'/redline-selects/'+s.name+'?v='+s.sha256})):manifest.clips;
    const assets = [manifest.song, manifest.analysis, manifest.midi, manifest.structure, ...sources];
    let finished = 0;
    // Limit simultaneous downloads and keep progress tied to verified files.
    const files: File[] = [];
    for (let i = 0; i < assets.length; i += 3) {
      files.push(...await Promise.all(assets.slice(i, i + 3).map(async asset => {
        const file = await downloadAsset(asset);
        workflowLoadStatus.set(`Loading demo · ${++finished}/${assets.length} files`);
        return file;
      })));
    }
    const [song, analysisFile, midiFile, structureFile, ...clips] = files;
    const analysis = JSON.parse(await analysisFile.text()), midi = JSON.parse(await midiFile.text());
    const structure = JSON.parse(await structureFile.text());
    if (analysis.sourceSha256 !== manifest.song.sha256 || midi.sourceSha256 !== manifest.song.sha256 || structure.sourceSha256 !== manifest.song.sha256) throw new Error('Demo analysis does not match its song.');
    if (expectedSong) {
      const decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await song.arrayBuffer());
      if (song.name !== expectedSong.name || Math.abs(decoded.duration - expectedSong.duration) > .001) throw new Error('Workflow demo song does not match the published bundle.');
    }
    analysis.structure = structure.result?.structure;
    const publishedSections = normalizeStructureAnalysis(analysis.structure).sections;
    // All bytes are verified before replacing the current song/take.
    resetEdit();outputRack.set(parseOutput());
    if(useSelects)for(const asset of selects)rememberGeneratedInterpolation(asset.sha256,4);
    workflowLoadStatus.set('Building demo arrangement…');
    const bank = { top: [...DEFAULT_RACK_TOP], bottom: [...DEFAULT_RACK_BOTTOM] };
    const modules = listCatalog();
    moduleParams.set(Object.fromEntries(modules.map(def => [def.id, { ...def.params, density: 100 }])));
    const triggerSources = Object.fromEntries(modules.map(def => [def.id,
      workspace === 'perform' && !pulse && supportsModuleMidi(def.id) ? 'midi' as const : 'audio' as const]));
    moduleTriggerSource.set(triggerSources);
    // A demo replaces the previous song's MIDI routing.
    restoreMidiChannels([], null); midiLayers.set({}); midiUiOpen.set(false);
    triggerSource.set('audio'); triggerMidiModule.set(null);
    bypassed.set(Object.fromEntries(modules.map(def => [def.id, false])));
    setClipOrder('random');
    intervalBeats.set(workspace === 'perform' ? 1 : 4); feel.set(0);
    applySectionBank({ ...DEFAULT_ARRANGEMENT[0], bank });
    viewMode.set(workspace);
    const timing = parseTimingSettings(null);
    // The original two-bank demo and the twelve-shot set use different cache sizes.
    timing.preloadHeight = workspace === 'perform' ? 720 : 270;
    // All ten 720p originals plus atlas padding and sampling surfaces need
    // just over 12 GiB. The cap is an allocation ceiling, not a reservation.
    timing.budgetGiB = workspace === 'perform' ? 16 : 8; timing.outputFps = 24;
    timing.trigger = { ...timing.trigger, source: 'midi', channel: 'all', threshold: 0, density: 65, rampChance: 40, repeatStyle: 'energy', gapSeconds: .18, seed: 42 };
    if(pulse)Object.assign(timing,patternSettings(timing,livePatterns[0]));
    timingSettings.set(timing);
    if(useSelects){prepareTiming(true);Object.assign(timing,get(timingSettings));}
    // The published Redline bundle predates Frame Lab's isolated drum analysis.
    // Only pair these [seconds, strength] events with the identical recording.
    if(useSelects&&analysis.sourceSha256===drumTrack.sourceSha256&&!analysis.features?.drums){
      analysis.features={...analysis.features,drums:{onsets:drumTrack.hits.map(([time,strength])=>({time,strength}))}};
    }
    await loadTimingBundle(analysis, midi, song);
    await addClipsToLibrary(clips);
    await waitForArrangementRestore(audioEngine.getUploadedTrackLoadGeneration(),song.name);
    // Posters and song metadata may yield to autosave. The explicit demo owns
    // its layout after that restore; clear its protection before reseeding.
    resetArrangement();
    applyStructureToArrangement(publishedSections, analysis.beats, analysis.bpm);
    const slots = [...get(rackTop).map((_, i) => `top-${i}`), ...get(rackBottom).map((_, i) => `bottom-${i}`)];
    const demoStems = new Set(['vocals', 'synth', 'bass']);
    const selectedStems: Array<{name: string; notes?: MidiLayer['notes']}> = (midi.stems ?? []).filter((stem: { name: string }) => demoStems.has(stem.name));
    loadBundledMidiChannels(selectedStems);
    const edit=useSelects?createEdit(redlineShots(selects),audioEngine.getState().duration,analysis.bpm,true):null;
    const opener=pulse?0:edit?.cues[0]?.slot??0;
    const openingModule=[...bank.top,...bank.bottom][opener];
    if(edit)commitPgmCut(openingModule);
    const scene = (offset: number): SectionScene => ({ slots: Object.fromEntries(slots.map((slot, i) => {
      const file = clips[useSelects?i:offset + (i % 5)]; return [slot, { name: file.name, url: '', file }] as const;
    }).sort(([a],[b])=>Number(b===slots[opener])-Number(a===slots[opener]))) });
    const groups = [{ id: 'demo-verse', name: 'Verse · Bank A', scene: scene(0) }, { id: 'demo-chorus', name: 'Chorus · Bank B', scene: scene(5) }];
    if(useSelects)groups.splice(0,2,{id:'redline-selects',name:'Redline · 12 shots',scene:scene(0)});
    clipGroups.set(groups);
    const params = structuredClone(get(moduleParams));
    const sections = get(arrangement).map(section => {
      const chorus = section.kind === 'chorus' || section.kind === 'hook' || /chorus|hook/i.test(section.name);
      const group = groups[!useSelects && chorus ? 1 : 0];
      return { ...section, bank: structuredClone(bank), clipGroupId: group.id, scene: group.scene,
        deckSnapshot: { timing: structuredClone(timing), bank: structuredClone(bank), scene: group.scene, params: structuredClone(params), triggerSources: { ...triggerSources } } };
    });
    if (!useSelects && !sections.some(s => s.clipGroupId === groups[1].id)) throw new Error('Demo has no chorus sections.');
    protectRestoredArrangement(); arrangement.set(sections);
    cuts.set((analysis.beats as number[]).flatMap((time, beat) => {
      if (time >= audioEngine.getState().duration) return [];
      const section = sections.find(s => time >= (s.timeStartS ?? 0) && time < (s.timeEndS ?? Infinity));
      const interval = section?.clipGroupId === groups[1]?.id ? 2 : 4;
      return beat % interval === 0 ? [{ step: beat * 4, slotIndex: Math.floor(beat / interval) % RACK_SLOT_COUNT, timeSeconds: time }] : [];
    }));
    autoClips.set(!edit); activeSectionIndex.set(0);
    const recalled = await recallScene(sections[0].scene!);
    if (recalled.failed.length) throw new Error(`Demo clips did not load: ${recalled.failed.join(', ')}`);
    commitPgmCut(openingModule);
    if (workspace === 'perform' && !pulse) {
      // Only this explicit demo shares a musical input across modules. User
      // imports still own their individual layers and source switches.
      const layer: MidiLayer = { identity: `demo:${manifest.id}:vocals-synth-bass`, name: 'VOCALS + SYNTH + BASS',
        duration: audioEngine.getState().duration,
        notes: selectedStems.flatMap(stem => stem.notes ?? [])
          .filter(note => Number.isFinite(note.time) && note.time >= 0 && note.velocity > 0)
          .sort((a, b) => a.time - b.time) };
      midiLayers.set(Object.fromEntries(modules.filter(def => supportsModuleMidi(def.id)).map(def => [def.id, layer])));
      midiUiOpen.set(true);
    }
    loadedDemo = { id: manifest.id, generation: audioEngine.getUploadedTrackLoadGeneration() };
    if(edit){
      resetEdit(edit);publishCuts(edit);autoClips.set(false);
      if(pulse){
        // This is a live rotation across every deck. Keep the scene edit
        // intact so EDIT ON can bring it back without a second import.
        autoEditOpen.set(false);
        applyLiveGrid(livePatterns[0]);
        outputRack.set({bypass:false,inserts:insertPack('chain:stage')});
        workflowLoadStatus.set('Dotted Pulse · 12 clips · MIDI ramps · Live Stage');
      }else{
        setClipOrder('hold');
        workflowLoadStatus.set('Redline · 12 continuous shots · 4× interpolation');
      }
      return manifest;
    }
    workflowLoadStatus.set(`${manifest.title} · ${sections.length} sections · 2 clip banks · ${workspace === 'timing' ? 'loaded; Ramp preparation may still be running' : 'ready'}`);
    return manifest;
  } catch (error) {
    workflowLoadStatus.set(error instanceof Error ? error.message : String(error)); throw error;
  }
}

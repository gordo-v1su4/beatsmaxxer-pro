<script lang="ts">
  import { onDestroy } from 'svelte';
  import { audioEngine } from '$lib/audio';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { triggerStrip } from './triggerStrip';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';
  import { viewMode } from '$lib/stores/rackUi';
  import { videoLayers } from '$lib/stores/rack';
  import { arrangementLoopRegion } from '$lib/stores/arrangement';
  import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
  import { timingPreparationBlocked } from '$lib/runtime/timing/readiness';
  import { startArrangementExport, exportState, cancelArrangementExport } from '$lib/export/arrangementExport';
  import { compose,directions,looks,motions,transitions,presets,travel,nearest,type Cue,type Edit,type Transition,type Shot } from './score';
  import { focusedCue,auditionSlot,override,selectedSlot,score,draft,canUndo,undoEdit,commitEdit,patchCue,fxBypass } from './session';
  import { createEdit,options,prepareTiming,publishCuts } from './build';
  import { inspectClip } from './detect';
  import Timeline from './Timeline.svelte';
  import type { TimelineViewport } from '$lib/arrangement/timelineScale';

  let { arrangementView }: { arrangementView?: TimelineViewport } = $props();

  let direction=$state(0), density=$state(50), intensity=$state(55), motion=$state(60);
  const dotted=$derived(directions[direction].name==='Dotted Pulse');
  const controls=$derived(dotted?[
    {name:'Skip',value:100-density,hint:'Hold through weaker cuts. Section starts and locked cuts always land.'},
    {name:'Ramps',value:motion,hint:'Chance of a two-beat speed ramp on each eligible MIDI or song hit.'},
    {name:'FX',value:intensity,hint:'Amount of the shot look on musical accents.'}
  ]:[
    {name:'Cuts',value:density,hint:'How often to choose a new angle.'},
    {name:'Motion',value:motion,hint:'How often to change source speed.'},
    {name:'FX',value:intensity,hint:'Amount of the shot look on musical accents.'}
  ]);
  let message=$state(''), busy=$state(false);
  let abort:AbortController|undefined;
  let clipboard=$state<Pick<Cue,'motion'|'look'|'size'|'amount'|'mix'|'transition'|'beats'> | null>(null);
  let favorites=$state<string[]>([]);
  $effect(()=>{
    try{const saved=JSON.parse(localStorage.getItem('bmx.studio.favorites')??'[]');if(Array.isArray(saved))favorites=saved;}catch{}
  });
  const named=$derived(presets.find(p=>p.look===preview?.look&&p.size===preview?.size));
  function star(){
    if(!named)return;
    const name=named.name;
    favorites=favorites.includes(name)?favorites.filter(v=>v!==name):[name,...favorites];
    try{localStorage.setItem('bmx.studio.favorites',JSON.stringify(favorites));}catch{}
  }
  const accents=$derived($triggerStrip.times);
  const danceIndex=$derived(($draft??$score)?.cues.findIndex(c=>c.reason==='Dance · 16 beats')??-1);
  const td=$derived($transportDisplay);

  const layers=$derived(RACK_SLOT_IDS.map(k=>$videoLayers[k]));
  const edit=$derived($draft??$score);
  const scenes=$derived([...new Set(edit?.shots.map(s=>s.scene))]);
  const cue=$derived(edit?.cues[$focusedCue]??edit?.cues[0]);
  const part=$derived(cue&&edit?.parts[cue.section]);
  const shot=$derived(edit?.shots.find(s=>s.slot===$selectedSlot)??edit?.shots[0]);
  const incoming=$derived(edit?.cues[$focusedCue+1]);
  const preview=$derived($override??cue);
  const locked=$derived(!!($draft||part?.locked||cue?.locked));
  const rendering=$derived(['recording','preparing','finalizing'].includes($exportState.status));
  const time=(t:number)=>String(Math.floor(t/60)).padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0');
  const config=()=>({...options(),direction:directions[direction],fx:intensity,motion,density});
  const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
  $effect(()=>{if($score)publishCuts($score);});
  $effect(()=>{if(!edit||!edit.cues[$focusedCue])$focusedCue=0;});
  $effect(()=>{
    if(!$score||$draft)return;
    const saved=$score;
    direction=Math.max(0,directions.findIndex(d=>d.name===saved.title));
    if(saved.controls){
      density=saved.controls.density;motion=saved.controls.motion;intensity=saved.controls.fx;
    }
  });
  onDestroy(()=>abort?.abort());

  function changeDirection(value:number){
    const previous=dotted;
    direction=value;
    if(directions[value].name==='Dotted Pulse'){
      density=100; motion=40; intensity=0;
    }else if(previous){
      density=50; motion=60; intensity=55;
    }
    void generate();
  }
  async function generate(){
    if(busy)return;
    override.set(null);
    if($score){
      try{draft.set(compose($score,config()));message='';}
      catch(e){message=errorText(e);}
      return;
    }
    if(!td.duration){message='Load a song first.';return;}
    busy=true;abort=new AbortController();
    try{
      const shots:Shot[]=[];
      for(const [i,l] of layers.entries()){
        if(!l)continue;
        message='Checking movement and color · '+l.name;
        let file=l.file;
        if(!file&&l.url){
          const res=await fetch(l.url,{signal:abort.signal});
          if(!res.ok)throw new Error('Cannot inspect '+l.name);
          file=new File([await res.blob()],l.name,{type:'video/mp4'});
        }
        if(file)shots.push(await inspectClip(file,i,abort.signal));
      }
      if(!shots.length)throw new Error('Load at least one video clip.');
      const base=createEdit(shots,td.duration,td.bpm);
      draft.set(compose(base,config()));$focusedCue=0;message='';
    }catch(e){message=errorText(e);}finally{busy=false;}
  }
  function apply(){
    if(!$draft)return;
    if(!$score){prepareTiming(false);viewMode.set('timing');}
    commitEdit($draft);$focusedCue=0;
  }
  function choose(i:number,seek=true){
    const c=edit?.cues[i];if(!c)return;
    if(seek&&$arrangementLoopRegion&&(c.at<$arrangementLoopRegion.startSeconds||c.at>=$arrangementLoopRegion.endSeconds))arrangementLoopRegion.set(null);
    $focusedCue=i;selectedSlot.set(c.slot);override.set(null);
    if(seek)audioEngine.seek(c.at);
  }
  function section(i:number){
    if(!edit)return;
    choose(edit.cues.findIndex(c=>c.section===i));
  }
  function changePart(change:Partial<Edit['parts'][number]>,reroll=false){
    if(!$score||!cue||$draft||part?.locked&&!('locked' in change))return;
    const i=cue.section;
    const next={...$score,parts:$score.parts.map((p,j)=>j===i?{...p,...change}:p)};
    const result=reroll?compose(next,config(),i):next;
    commitEdit(result);$focusedCue=Math.max(0,result.cues.findIndex(c=>c.section===i));
  }
  function take(i:number){
    if(layers[i]&&cue)auditionSlot(i,td.time,cue);
  }
  function update(change:Partial<Cue>){
    if($override&&$score){
      const c=$override;
      const offset=change.motion?c.offset+travel(c.motion,td.time-c.at,$score.beat,c):c.offset;
      override.set({...c,...change,offset,at:change.motion?td.time:c.at});return;
    }
    patchCue($focusedCue,change);
  }
  const sceneChanges = [
    ['Cut','Hard cut','Switch once on the downbeat'],
    ['Intercut','Intercut','Cut to the next scene and back, then stay there on the downbeat'],
    ['Jump cut','Jump cut','Skip forward in the same shot, then switch scenes on the downbeat']
  ] as const;
  function seam(kind:Transition){
    if(!$score||$draft||busy)return;
    const i=$score.parts.findIndex((p,n)=>n>0&&p.scene!==$score!.parts[n-1].scene&&n>=(cue?.section??0));
    const partIndex=i<0?$score.parts.findIndex((p,n)=>n>0&&p.scene!==$score!.parts[n-1].scene):i;
    if(partIndex<1){message='Assign a different scene to a later section first.';return;}
    const handoff=$score.parts[partIndex].start;
    const idx=$score.cues.findIndex(c=>c.section===partIndex);
    if(idx<0||$score.parts[partIndex].locked||$score.cues[idx].locked){message='Unlock the incoming scene and first cut to audition.';return;}
    const start=Math.max(0,nearest($analysisBeatGrid,handoff-16*$score.beat,$score.beat*.55));
    const end=Math.min(td.duration,nearest($analysisBeatGrid,handoff+16*$score.beat,$score.beat*.55));
    patchCue(idx,{transition:kind,beats:2});
    choose(idx,false);arrangementLoopRegion.set({startSeconds:start,endSeconds:end});
    audioEngine.seek(start);message='';
  }
  function auditionDance(){
    if(!edit||danceIndex<0)return;
    const at=edit.cues[danceIndex].at;
    const end=nearest($analysisBeatGrid,at+16*edit.beat,edit.beat*.51);
    arrangementLoopRegion.set({startSeconds:at,endSeconds:Math.min(td.duration,end)});
    choose(danceIndex);message='';
  }
  function accent(step:-1|1){
    if(!edit)return;
    const t=step===1?accents.find(t=>t>td.time+.008):accents.findLast(t=>t<td.time-.008);
    if(t===undefined)return;
    const loop=$arrangementLoopRegion;
    if(loop&&(t<loop.startSeconds||t>=loop.endSeconds))arrangementLoopRegion.set(null);
    choose(Math.max(0,edit.cues.findLastIndex(c=>c.at<=t)),false);
    audioEngine.seek(t);
  }
  function carry(paste:boolean){
    if(!cue||$override||$draft)return;
    if(paste){
      if(clipboard&&!locked)update({...clipboard,reason:'Pasted treatment'});
    }else{
      const {motion,look,size,amount,mix,transition,beats}=cue;
      clipboard={motion,look,size,amount,mix,transition,beats};
    }
  }
  function key(e:KeyboardEvent){
    if($viewMode==='arrange'||e.repeat||e.metaKey||e.ctrlKey||e.altKey||e.target instanceof HTMLElement&&e.target.closest('input,select,textarea,[contenteditable=true]'))return;
    if(rendering||e.defaultPrevented)return;
    if(e.key==='Escape')override.set(null);
    if(e.key==='[')accent(-1);
    if(e.key===']')accent(1);
    if(e.shiftKey&&e.code==='KeyC')carry(false);
    if(e.shiftKey&&e.code==='KeyV')carry(true);
    if(e.shiftKey&&e.code==='KeyB')fxBypass.update(v=>!v);
    if(e.key==='Enter'&&e.target===document.body)take($selectedSlot);
  }

  function editLength(split:boolean){
    if(!$score||!cue||locked||!shot)return;
    const cues=$score.cues.slice();
    if(split){
      const at=nearest($analysisBeatGrid,td.time,$score.beat*.51);
      if(at<=cue.at||at>=(incoming?.at??td.duration))return;
      const offset=cue.slot===shot.slot?(cue.offset+travel(cue.motion,at-cue.at,$score.beat,cue))%shot.duration:0;
      cues.splice($focusedCue+1,0,{...cue,slot:shot.slot,offset,at,reason:'Hand cut',transition:'Cut'});$focusedCue++;
    }else if(incoming&&!incoming.locked&&incoming.section===cue.section)cues.splice($focusedCue+1,1);
    commitEdit({...$score,cues});
  }
</script>
<svelte:window onkeydown={key}/>
<div class="auto-edit">
  <div class="controls">
    <select aria-label="Edit preset" value={direction} title={directions[direction].note} onchange={e=>changeDirection(+e.currentTarget.value)} disabled={busy||rendering}>
      {#each directions as d,i (d.name)}<option value={i} title={d.note}>{d.name}</option>{/each}
    </select>
    {#each controls as control,i (control.name)}
      <label title={control.hint}>{control.name}<input type="range" aria-label={dotted&&i<2?control.name+' %':control.name+' intensity'}
        min={i===0&&!dotted?10:0} max="100" value={control.value}
        oninput={e=>{const v=+e.currentTarget.value;if(i===0)density=dotted?100-v:v;else if(i===1)motion=v;else intensity=v;}} onchange={()=>void generate()}/>
        <b>{control.value}{dotted?'%':''}</b>
      </label>
    {/each}
    {#if $draft}
      <button class="on" onclick={apply}>Apply draft</button><button onclick={()=>draft.set(null)}>Cancel</button>
    {:else}
      <button disabled={busy||rendering||!td.duration} onclick={generate}>{busy?'Analyzing…':$score?'New edit':'Auto cut'}</button>
      <button disabled={!$canUndo} aria-label="Undo edit" onclick={undoEdit}>Undo</button>
    {/if}
    {#if $score}
      <span class="gap"></span>
      <span>Scene change</span>
      {#each sceneChanges as [method,label,hint] (method)}
        <button disabled={!!$draft||rendering} class:on={!!$arrangementLoopRegion&&cue?.transition===method&&$focusedCue!==danceIndex} title={hint} onclick={()=>seam(method)}>{label}</button>
      {/each}
      {#if danceIndex>=0}<button disabled={rendering} class:on={!!$arrangementLoopRegion&&$focusedCue===danceIndex} onclick={auditionDance}>Dance · 4 bars</button>{/if}
      {#if $arrangementLoopRegion}<button onclick={()=>arrangementLoopRegion.set(null)}>Exit loop</button>{/if}
    {/if}
  </div>
  {#if edit&&cue&&part&&preview}
    <div class="controls">
      <select aria-label="Section" value={cue.section} onchange={e=>section(+e.currentTarget.value)}>
        {#each edit.parts as s,i (s.start)}<option value={i}>{s.name}</option>{/each}
      </select>
      <select aria-label="Scene" value={part.scene} disabled={part.locked||!!$draft} onchange={e=>changePart({scene:e.currentTarget.value},true)}>
        {#each scenes as s (s)}<option value={s}>{s}</option>{/each}
      </select>
      <button disabled={!!$draft||part.locked} aria-label="Reroll section" onclick={()=>changePart({},true)}>Reroll</button>
      <button disabled={!!$draft} class:on={part.locked} aria-label="Lock section" aria-pressed={part.locked} onclick={()=>changePart({locked:!part.locked})}>Lock section</button>
      <span class="gap"></span><b>{time(cue.at)}</b>
      <select aria-label="Shot" disabled={locked&&!$override} value={preview.slot} onchange={e=>{const slot=+e.currentTarget.value;selectedSlot.set(slot);if($override)take(slot);else update({slot,offset:0,reason:'Hand picked'});}}>
        {#each edit.shots as s (s.slot)}<option value={s.slot}>S{s.slot} · {s.name}</option>{/each}
      </select>
      {#if !$override}
        <select aria-label="Transition" disabled={locked} value={cue.transition} onchange={e=>update({transition:e.currentTarget.value as Transition})}>{#each transitions as t (t)}<option value={t}>{t==='Cut'?'Hard cut':t==='Luma'?'Luma wipe':t}</option>{/each}</select>
        {#if !['Intercut','Cut'].includes(cue.transition)}
          <select aria-label="Transition beats" disabled={locked} value={cue.beats} onchange={e=>update({beats:+e.currentTarget.value})}>{#each [.25,.5,1,2,4,8] as beats (beats)}<option value={beats}>{beats} beats</option>{/each}</select>
        {/if}
        <button disabled={part.locked||!!$draft} class:on={cue.locked} aria-pressed={cue.locked} onclick={()=>patchCue($focusedCue,{locked:!cue.locked})}>Lock cut</button>
        <button disabled={locked||!incoming||incoming.locked||incoming.section!==cue.section} onclick={()=>editLength(false)}>Hold</button>
        <button disabled={locked||td.time<=cue.at+.05||td.time>=(incoming?.at??td.duration)-.05} onclick={()=>editLength(true)}>Split on beat</button>
        <button disabled={!!$draft} onclick={()=>take(cue.slot)}>One Shot</button>
      {:else}<button class="on" onclick={()=>override.set(null)}>Return to edit</button>{/if}
      <span>{cue.reason}</span>
    </div>
    <Timeline {edit} focus={$focusedCue} {choose} {arrangementView}/>
    <div class="controls">
      <button title={'Previous hit · '+$triggerStrip.label+' ['} aria-label="Previous accent" disabled={!accents.length} onclick={()=>accent(-1)}>‹ Hit</button>
      {#if $triggerStrip.lane}<span class="lane" style:color={$triggerStrip.color} title={$triggerStrip.label} aria-label="Monitored trigger">{$triggerStrip.label}</span>{/if}
      <button title={'Next hit · '+$triggerStrip.label+' ]'} aria-label="Next accent" disabled={!accents.length} onclick={()=>accent(1)}>Hit ›</button>
      <label>Motion<select aria-label="Shot motion" disabled={locked&&!$override} value={preview.motion} onchange={e=>update({motion:e.currentTarget.value as Cue['motion']})}>{#each motions as m (m)}<option>{m}</option>{/each}</select></label>
      <label>Look<select aria-label="Shot look" disabled={locked&&!$override} value={named?.name??preview.look} onchange={e=>{
        const name=e.currentTarget.value;const p=presets.find(k=>k.name===name);
        if(p)update({look:p.look,size:p.size,mix:p.mix,amount:p.amount});else update({look:name as Cue['look']});
      }}>
        {#each looks as l (l)}<option>{l}</option>{/each}
        {#each looks.slice(1) as l (l)}
          <optgroup label={l}>{#each presets.filter(p=>p.look===l) as p (p.name)}<option value={p.name}>{favorites.includes(p.name)?'★ ':''}{p.name}</option>{/each}</optgroup>
        {/each}
      </select></label>
      {#if named}<button aria-label="Favorite look" onclick={star}>{favorites.includes(named.name)?'★':'☆'}</button>{/if}
      {#if preview.look!=='Clean'}
        {#each ['size','amount','mix'] as key (key)}
          {@const k=key as 'size'|'amount'|'mix'}
          <label>{key}<input type="range" disabled={locked&&!$override} value={preview[k]} oninput={e=>update({[k]:+e.currentTarget.value})}/><b>{preview[k]}</b></label>
        {/each}
      {/if}
      <button class:on={$fxBypass} onclick={()=>fxBypass.update(v=>!v)}>Bypass look</button>
      <button title="Copy treatment · Shift C" disabled={!!$draft||!!$override} onclick={()=>carry(false)}>Copy</button>
      <button title="Paste treatment · Shift V" disabled={locked||!clipboard||!!$override} onclick={()=>carry(true)}>Paste</button>
      <span class="gap"></span>
      {#if rendering}<button onclick={cancelArrangementExport}>Cancel export</button>
      {:else}<button disabled={!td.duration||!!$draft||$timingPreparationBlocked||!!$override} onclick={()=>startArrangementExport({range:$arrangementLoopRegion?'loop':'song',fps:24,output:{width:1280,height:720}})}>Export {$arrangementLoopRegion?'loop':'song'} · 720p</button>{/if}
    </div>
  {:else if !message}<p>Load clips and a song, then Auto cut. MIDI is optional.</p>{/if}
  {#if message}<p role="status">{message}</p>{/if}
</div>
<style>
  .auto-edit{padding:0 7px;background:#101214;color:#93a4af;font:9px var(--font-ui);letter-spacing:.045em;text-transform:uppercase}
  .controls{display:flex;align-items:center;gap:6px;min-height:34px;flex-wrap:wrap;padding:4px 0;border-bottom:1px solid #202329}
  label{display:flex;align-items:center;gap:5px}
  button,select{background:linear-gradient(#1c1f22,#141618);border:1px solid var(--control-hairline);border-radius:var(--control-radius);padding:2px 7px;color:#a9b6c0;font:500 9px/1.1 var(--font-ui);text-transform:uppercase;letter-spacing:.04em;box-shadow:var(--control-shadow);cursor:pointer;min-height:22px}
  button{display:inline-flex;align-items:center;justify-content:center}
  button:hover:enabled,select:hover:enabled{filter:brightness(1.18);color:#d2e1e5}
  select{max-width:200px}option,optgroup{background:#121517}
  input{width:74px;accent-color:var(--timing-accent);cursor:ew-resize}
  b{min-width:20px;font:9px var(--font-mono);color:var(--timing-accent)}
  button.on{background:var(--control-selected);border-color:transparent;color:var(--control-selected-ink);box-shadow:var(--control-selected-shadow)}
  button:disabled,select:disabled{opacity:.5;cursor:default}
  .lane{max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:9px var(--font-mono)}
  .gap{flex:1}p{margin:0;padding:12px}
</style>

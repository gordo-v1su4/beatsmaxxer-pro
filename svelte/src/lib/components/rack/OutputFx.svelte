<script lang="ts">
  import { fromPreset, outputRack, outputIds, outputLooks, outputChains, insertPack, MAX_INSERTS, type Insert } from '$lib/modules/outputRack';
  import { alternateChain, auditionChain, chainName, editOutput, swapChain } from '$lib/modules/chainComparison';
  import { pgmSource } from '$lib/stores/pgm';
  import { currentRackSlotForModule, rackSlotIndex, rackTop, rackBottom } from '$lib/stores/rack';
  import { program } from '$lib/studio/session';
  import { mapKind, type EffectArea } from '$lib/media/maps/mapData';
  import { hasMap } from '$lib/media/maps/mapAtlas';
  import { cancelMaps, mapFiles, mapSources, mapProgress, mapsBlocked, pendingMaps, prepareMaps, restoreMaps } from '$lib/media/maps/mapSession';
  import { jobsFor } from '$lib/media/maps/mapSources';
  import HSlider from './HSlider.svelte';
  import { driveFor, driveLane } from '$lib/modules/musicDrive';
  import { outputMusic } from '$lib/stores/outputMusic';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { audioTimeline } from '$lib/transport';
  import { expandedOutput } from '$lib/studio/triggerStrip';
  import { onDestroy } from 'svelte';

  let open=$state(-1);
  const items=$derived($outputRack.inserts);
  const areas: [EffectArea,string][]=[
    ['all','Full frame'],['person','Person only'],['background','Background only'],
    ['near','Depth · near'],['far','Depth · far']
  ];
  const jobs=$derived(open>=0&&items[open]?jobsFor(items[open],$mapSources):[]);
  const needed=$derived(jobs.filter(job=>$pendingMaps.some(p=>p.file===job.file&&p.kind===job.kind)||!hasMap(job.file,job.kind)));
  const status=$derived($mapProgress.applies&&jobs.some($mapProgress.applies)?$mapProgress:null);
  $effect(()=>{
    if($pendingMaps.length && !$mapProgress.busy && !$mapsBlocked && !$transportDisplay.playing){
      restoreMaps($pendingMaps);
    }
  });
  $effect(()=>{ expandedOutput.set(open); });
  $effect(()=>{ if(open>=items.length)open=-1; });
  onDestroy(()=>expandedOutput.set(-1));
  const recipe=$derived(chainName($outputRack));
  const other=$derived($alternateChain && (chainName($alternateChain)?.name??($alternateChain.inserts.length?'Custom chain':'No effects')));
  const shapes=[
    ['hit','Hit','Follow each note with a beat-synced decay'],
    ['punch','Punch','Short accents favor strong hits'],
    ['flow','Flow','Longer tails follow sustained energy on FFT bands']
  ] as const;
  const slot=$derived(currentRackSlotForModule($pgmSource,$rackTop,$rackBottom));
  const clock=$derived({
    source:program?.main.slot??(slot?rackSlotIndex(slot)??-1:-1),
    positionSeconds:$transportDisplay.time,beatPosition:$transportDisplay.beat,
    beatIntervalSeconds:audioTimeline.getLastFrame()?.beatIntervalSeconds??60/($transportDisplay.bpm||120)
  });
  function commit(inserts:Insert[]){
    editOutput({...$outputRack,inserts});
  }
  function add(input:HTMLSelectElement){
    const pack=insertPack(input.value);
    input.value='';
    if(!pack.length||items.length+pack.length>MAX_INSERTS)return;
    open=items.length;
    editOutput({bypass:false,inserts:[...items,...pack]});
  }
  function update(index:number,patch:Partial<Insert>){
    commit(items.map((fx,i)=>i===index?{...fx,...patch}:fx));
  }
  function move(index:number,step:number){
    const next=items.slice();
    const [fx]=next.splice(index,1);
    open=index+step;
    next.splice(open,0,fx);commit(next);
  }
</script>

<section class="output-fx" aria-label="Output effects after transitions">
  <div class="line">
    <strong title="After cuts, speed and transitions">OUTPUT FX</strong>
    {#if other}
      <button class="compare" aria-label="Swap output chain" title={'Compare with '+other+' · press again to return'}
        onclick={()=>{open=-1;swapChain()}}>A/B</button>
    {/if}
    {#if items.length}
      <button aria-label="Bypass output chain" aria-pressed={$outputRack.bypass} title="Compare without output effects"
        onclick={()=>editOutput({...$outputRack,bypass:!$outputRack.bypass})}>{$outputRack.bypass?'DRY':'BYP'}</button>
    {/if}
  </div>
  <select class="recipe" aria-label="Output chain preset" value={recipe?.id??''}
    title={recipe?.hint??'Load three effects together · A/B recalls the previous chain'}
    onchange={e=>{auditionChain(e.currentTarget.value);open=-1;}}>
    <option value="" disabled>{items.length?'CUSTOM CHAIN':'CHAIN PRESET'}</option>
    {#each outputChains as chain (chain.id)}
      <option value={chain.id} title={chain.hint}>{chain.name}</option>
    {/each}
  </select>
  {#if $mapProgress.busy}
    <div class="pass"><span role="status">{$mapProgress.message}</span>
      <button onclick={cancelMaps}>CANCEL</button>
    </div>
  {/if}
  {#each items as fx,i (fx.id+':'+i)}
    {@const look=outputLooks[fx.id]}
    {@const lane=driveLane($outputMusic,fx)}
    {@const selected=$outputMusic.get(lane)?.label??(lane==='beat'?'Beat':'Missing')}
    {@const inScope=fx.slot<0||fx.slot===clock.source}
    {@const kind=mapKind(fx.area)}
    {@const mapped=!kind||(!$pendingMaps.some(job=>job.slot===clock.source&&job.kind===kind)&&hasMap($mapFiles[clock.source],kind))}
    {@const level=mapped&&inScope&&fx.enabled&&fx.amount&&fx.mix&&!$outputRack.bypass?driveFor($outputMusic,fx,clock).strength:0}
    <div class="insert" class:off={!fx.enabled||$outputRack.bypass} style:--fx={look.color}>
      <div class="line">
        <button class="power" title="Bypass {look.name}" aria-label="Enable {look.name} {i+1}" aria-pressed={fx.enabled} onclick={()=>update(i,{enabled:!fx.enabled})}>{i+1}</button>
        <button class="name" title={look.hint} aria-expanded={open===i} onclick={()=>open=open===i?-1:i}>{look.name} {open===i?'▴':'▾'}</button>
      </div>
      <div class="lane" class:missing={selected==='Missing'} title={selected+(inScope?'':' · waiting for S'+fx.slot)}>
        <span>{selected.replace('Stem · ','').replace('MIDI · ','MIDI ')}</span>
        <span>{fx.slot>=0?'S'+fx.slot+' · ':''}{fx.beat?fx.shape??'hit':'static'}</span>
      </div>
      <div class="signal" title={selected+' · '+Math.round(level*100)+'%'} aria-hidden="true">
        <i style:transform={'scaleX('+level+')'}></i>
      </div>
      {#if open===i}
        <select aria-label="{look.name} preset" value={fx.preset} onchange={e=>update(i,{...fromPreset(fx.id,+e.currentTarget.value),slot:fx.slot,enabled:fx.enabled,drive:fx.drive??'auto',shape:fx.shape,beat:fx.beat,area:fx.area})}>
          {#each look.presets as preset,n (preset[0])}<option value={n}>{preset[0]}</option>{/each}
        </select>
        <select aria-label="{look.name} source" value={fx.slot} onchange={e=>update(i,{slot:+e.currentTarget.value})}>
          <option value={-1}>All sources</option>
          {#each Array(12) as _,n (n)}<option value={n}>Only S{n}</option>{/each}
        </select>
        <select aria-label="{look.name} area" title="Apply to the whole frame, people, or one depth range"
          value={fx.area??'all'} onchange={e=>update(i,{area:e.currentTarget.value as EffectArea})}>
          {#each areas as [area,name] (area)}
            <option value={area}>{name}</option>
          {/each}
        </select>
        {#if kind && !$mapProgress.busy}
          {@const current=needed.find(job=>job.file===$mapFiles[clock.source])??needed[0]}
          {@const scheduled=current&&current.file!==$mapFiles[current.slot]}
          {@const block=$mapsBlocked||$transportDisplay.playing}
          <div class="pass" class:error={status?.error}>
            <span>{kind==='depth'?'Depth':'Person'} · {jobs.length-needed.length}/{jobs.length} ready</span>
            {#if !fx.enabled}
              <span>Enable this insert to prepare.</span>
            {:else if !jobs.length}
              <span>Load a local clip for this pass.</span>
            {:else if current}
              {#if block}<span>Stop playback and finish clip prep first.</span>{/if}
              <div class="line">
                <button disabled={block} aria-label="Prepare {kind} for {scheduled?'scheduled ':''}S{current.slot}"
                  title={'Prepare '+current.file.name+' locally, once'} onclick={()=>prepareMaps([current])}>{scheduled?'NEXT':'PREP'} S{current.slot}</button>
                {#if needed.length>1}
                  <button disabled={block} aria-label="Prepare {kind} for all sources" onclick={()=>prepareMaps(needed)}>ALL {needed.length}</button>
                {/if}
              </div>
              {#if scheduled}<span title={current.file.name}>Scheduled · {current.file.name}</span>{/if}
              <span>Unprepared clips skip this effect.</span>
            {/if}
            {#if status?.message}<span role="status">{status.message}</span>{/if}
          </div>
        {/if}
        {@const automatic=driveLane($outputMusic,{id:fx.id})}
        <select class="drive" class:missing={selected==='Missing'} aria-label="{look.name} trigger"
          title={'Trigger · '+selected} value={fx.drive??'auto'} onchange={e=>update(i,{drive:e.currentTarget.value})}>
          <option value="auto">Auto · {($outputMusic.get(automatic)?.label??'Beat').replace('Stem · ','').replace('MIDI · ','MIDI ')}</option>
          <option value="beat">Beat grid</option>
          {#each [...$outputMusic] as [key,part] (key)}
            <option value={key}>{part.label}</option>
          {/each}
          {#if selected==='Missing'}<option value={fx.drive} disabled>Missing · {fx.drive}</option>{/if}
        </select>
        <div class="shapes" role="group" aria-label="{look.name} response shape">
          {#each shapes as [id,label,hint] (id)}
            <button title={hint} aria-pressed={(fx.shape??'hit')===id} onclick={()=>update(i,{shape:id})}>{label}</button>
          {/each}
        </div>
        {#each ['amount','scale','beat','mix'] as k (k)}
          {@const key=k as 'amount'|'scale'|'beat'|'mix'}
          {@const title=key==='scale'?look.param:key==='beat'?'Response':k}
          <div class="read"><span>{title}</span><span>{fx[key]}%</span></div>
          <HSlider compact color={look.color} ariaLabel={look.name+' '+title} controlId={'output-'+i+'-'+key} value={fx[key]} onChange={value=>update(i,{[key]:Math.round(value)})}/>
        {/each}
        <div class="line">
          <button aria-label="Move {look.name} up" disabled={!i} onclick={()=>move(i,-1)}>▲</button>
          <button aria-label="Move {look.name} down" disabled={i===items.length-1} onclick={()=>move(i,1)}>▼</button>
          <button aria-label="Remove {look.name}" onclick={()=>{commit(items.filter((_,j)=>i!==j));open=-1;}}>REMOVE</button>
        </div>
      {/if}
    </div>
  {/each}
  <select aria-label="Add output effect" title="Stack effects after the cut and transition" value="" disabled={items.length>=MAX_INSERTS} onchange={e=>add(e.currentTarget)}>
    <option disabled value="">{items.length>=MAX_INSERTS?'6 / 6 INSERTS':'+ ADD EFFECT'}</option>
    <optgroup label="Single effect">
      {#each outputIds as id (id)}<option value={id} title={outputLooks[id].hint}>{outputLooks[id].name}</option>{/each}
    </optgroup>
    {#if items.length<=MAX_INSERTS-3}
      <optgroup label="Add 3 effects">
        {#each outputChains as chain (chain.id)}
          <option value={'chain:'+chain.id} title={chain.hint}>{chain.name}</option>
        {/each}
      </optgroup>
    {/if}
  </select>
</section>

<style>
  .output-fx{display:grid;gap:4px;padding:4px 2px 6px;border-bottom:1px solid #24272b;flex:none;color:var(--ink-dim);font:9px var(--font-ui);letter-spacing:.06em}
  .line,.read,.lane{display:flex;align-items:center;gap:3px;justify-content:space-between}
  .output-fx>.line strong{margin-right:auto}
  .recipe{color:#bbd8d9;background:linear-gradient(#1c2427,#13191d);border-color:var(--control-hairline);letter-spacing:.04em}
  .pass{display:grid;gap:4px;padding:5px 3px 3px;font:9px/1.35 var(--font-ui);letter-spacing:.02em;color:#aebbc2;overflow-wrap:anywhere}
  .pass .line button{flex:1;color:var(--control-selected-ink);background:var(--control-selected);border:0;padding-inline:2px}
  .pass.error span:last-child{color:#ffba9c}
  .compare{color:#a3d8e6}
  .read{text-transform:uppercase;font:500 8px var(--font-ui);font-variant-numeric:tabular-nums;padding-top:4px;color:#99a7b6}
  .read span:last-child{color:var(--fx)}
  strong{font-size:8px;font-weight:500;letter-spacing:.1em;color:#8996a5}
  .insert{border-left:1px solid color-mix(in srgb,var(--fx) 44%,transparent);padding:4px 5px;background:linear-gradient(#181a1d,#101214);box-shadow:var(--control-shadow)}
  button,select{font:500 9px/1 var(--font-ui);color:#a7b4c0;border:1px solid var(--control-hairline);background:linear-gradient(#1d2024,#131518);box-shadow:var(--control-shadow);border-radius:var(--control-radius);cursor:pointer;min-height:20px;padding:2px 4px}
  button{display:inline-flex;align-items:center;justify-content:center;text-align:center}
  select{display:block;width:100%;min-width:0;min-height:22px;font-size:9px;white-space:nowrap}
  @supports (appearance:base-select){select{display:flex;align-items:center;justify-content:space-between}}
  .insert select{margin-top:4px}
  .lane{font:500 9px var(--font-ui);color:#a9b3be;text-transform:uppercase;padding-top:4px;line-height:12px}
  .lane span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .lane span:last-child{font-size:8px;color:var(--fx);flex:none}
  .lane.missing{color:#ffad75}
  .off .lane span{color:#747b82}
  .signal{margin:2px 0 1px;height:3px;overflow:hidden;background:#282d32;mask:repeating-linear-gradient(90deg,black 0,black 4px,transparent 4px,transparent 5px)}
  .shapes{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;margin-top:4px}
  .shapes button{text-transform:uppercase;font-size:8px;padding:2px 0}
  .shapes button[aria-pressed=true]{background:color-mix(in srgb,var(--fx) 22%,#121518);color:color-mix(in srgb,var(--fx),white 27%);border-color:transparent}
  .signal i{display:block;height:100%;background:var(--fx);transform-origin:left;will-change:transform}
  .drive{color:var(--fx)}
  .drive.missing{color:#f6a774}
  option{background:#15181a;color:#c0cbd6}
  button:disabled{opacity:.4;cursor:default}
  .name{flex:1;font-size:9px;padding-inline:1px;letter-spacing:.035em;white-space:nowrap;color:var(--fx);min-width:0}
  button[aria-pressed=true]{background:var(--control-selected);color:var(--control-selected-ink);border-color:transparent;box-shadow:var(--control-selected-shadow)}
  .power{min-width:19px;font-variant-numeric:tabular-nums}
  .name[aria-expanded=true],.power[aria-pressed=true]{background:color-mix(in srgb,var(--fx) 18%,#111518);color:color-mix(in srgb,var(--fx),white 23%);border-color:transparent;box-shadow:var(--control-selected-shadow)}
  .off{border-color:#44484c}.off .name{color:#7c8690}
  button:hover:not(:disabled),select:hover{filter:brightness(1.16);color:#e1f5f1}
</style>

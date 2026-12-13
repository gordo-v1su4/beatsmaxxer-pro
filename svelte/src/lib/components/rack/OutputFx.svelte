<script lang="ts">
  import { fromPreset, outputRack, outputIds, outputLooks, outputChains, insertPack, MAX_INSERTS, type Insert } from '$lib/modules/outputRack';
  import HSlider from './HSlider.svelte';
  import { driveFor, driveLane } from '$lib/modules/musicDrive';
  import { outputMusic } from '$lib/stores/outputMusic';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { audioTimeline } from '$lib/transport';
  import { expandedOutput } from '$lib/studio/triggerStrip';
  import { onDestroy } from 'svelte';

  let open=$state(-1);
  $effect(()=>{ expandedOutput.set(open); });
  $effect(()=>{ if(open>=items.length)open=-1; });
  onDestroy(()=>expandedOutput.set(-1));
  const items=$derived($outputRack.inserts);
  const clock=$derived({
    positionSeconds:$transportDisplay.time,beatPosition:$transportDisplay.beat,
    beatIntervalSeconds:audioTimeline.getLastFrame()?.beatIntervalSeconds??60/($transportDisplay.bpm||120)
  });
  function commit(inserts:Insert[]){
    outputRack.set({...$outputRack,inserts});
  }
  function add(input:HTMLSelectElement){
    const pack=insertPack(input.value);
    input.value='';
    if(!pack.length||items.length+pack.length>MAX_INSERTS)return;
    open=items.length;
    outputRack.set({bypass:false,inserts:[...items,...pack]});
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
    {#if items.length}
      <button aria-label="Bypass output chain" aria-pressed={$outputRack.bypass} title="Compare without output effects"
        onclick={()=>outputRack.set({...$outputRack,bypass:!$outputRack.bypass})}>{$outputRack.bypass?'DRY':'BYP'}</button>
    {/if}
  </div>
  {#each items as fx,i (fx.id+':'+i)}
    {@const look=outputLooks[fx.id]}
    {@const lane=driveLane($outputMusic,fx)}
    {@const selected=$outputMusic.get(lane)?.label??(lane==='beat'?'Beat':'Missing')}
    {@const level=fx.enabled&&!$outputRack.bypass?driveFor($outputMusic,fx,clock).strength:0}
    <div class="insert" class:off={!fx.enabled||$outputRack.bypass} style:--fx={look.color}>
      <div class="line">
        <button class="power" title="Bypass {look.name}" aria-label="Enable {look.name} {i+1}" aria-pressed={fx.enabled} onclick={()=>update(i,{enabled:!fx.enabled})}>{i+1}</button>
        <button class="name" title={look.hint} aria-expanded={open===i} onclick={()=>open=open===i?-1:i}>{look.name} {open===i?'▴':'▾'}</button>
      </div>
      <div class="signal" title={selected+' · '+Math.round(level*100)+'%'} aria-hidden="true">
        <i style:transform={'scaleX('+level+')'}></i>
      </div>
      {#if open===i}
        <select aria-label="{look.name} preset" value={fx.preset} onchange={e=>update(i,{...fromPreset(fx.id,+e.currentTarget.value),slot:fx.slot,enabled:fx.enabled,drive:fx.drive??'auto'})}>
          {#each look.presets as preset,n (preset[0])}<option value={n}>{preset[0]}</option>{/each}
        </select>
        <select aria-label="{look.name} source" value={fx.slot} onchange={e=>update(i,{slot:+e.currentTarget.value})}>
          <option value={-1}>All sources</option>
          {#each Array(12) as _,n (n)}<option value={n}>Only S{n}</option>{/each}
        </select>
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
  .line,.read{display:flex;align-items:center;gap:3px;justify-content:space-between}
  .read{text-transform:uppercase;font:8px var(--font-mono);padding-top:4px;color:#99a7b6}
  .read span:last-child{color:var(--fx)}
  strong{font-size:8px;font-weight:500;letter-spacing:.1em;color:#8996a5}
  .insert{border-left:2px solid var(--fx);padding:4px 5px;background:linear-gradient(#181a1d,#101214);box-shadow:var(--control-shadow)}
  button,select{font:8.5px var(--font-ui);color:#a7b4c0;border:1px solid #2b3036;background:linear-gradient(#1d2024,#131518);box-shadow:var(--control-shadow);border-radius:2px;cursor:pointer;min-height:20px;padding:2px 4px}
  select{display:block;width:100%;min-width:0;min-height:22px;font-size:9px;white-space:nowrap}
  @supports (appearance:base-select){select{display:flex;align-items:center;justify-content:space-between}}
  .insert select{margin-top:4px}
  .signal{margin-top:3px;height:2px;overflow:hidden;background:#282d32}
  .signal i{display:block;height:100%;background:var(--fx);transform-origin:left;will-change:transform}
  .drive{color:var(--fx)}
  .drive.missing{color:#f6a774}
  option{background:#15181a;color:#c0cbd6}
  button:disabled{opacity:.4;cursor:default}
  .name{flex:1;font-size:9px;letter-spacing:.04em;color:var(--fx);min-width:0}
  button[aria-pressed=true]{background:#19322f;color:#8aead3;border-color:#31524d;box-shadow:var(--control-shadow-pressed)}
  .power{min-width:19px}
  .off{border-color:#44484c}.off .name{color:#7c8690}
  button:hover:not(:disabled),select:hover{border-color:#586568;color:#e1f5f1}
</style>

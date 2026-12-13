<script lang="ts">
  import { audioEngine } from '$lib/audio';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';
  import { midiChannels } from '$lib/stores/midiChannels';
  import { arrangementLoopRegion } from '$lib/stores/arrangement';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { nearest, type Edit } from './score';
  import { patchCue } from './session';
  import { waveform } from './wave';
  let { edit, focus, expanded, choose }: {edit:Edit|null;focus:number;expanded:boolean;choose:(i:number)=>void}=$props();
  let zoom=$state(true);
  const length=$derived($transportDisplay.duration||1);
  const loop=$derived($arrangementLoopRegion);
  const start=$derived(loop&&zoom?loop.startSeconds:0);
  const end=$derived(loop&&zoom?loop.endSeconds:length);
  const width=$derived(Math.max(.001,end-start));
  const x=(t:number)=>100*(t-start)/width;
  const time=(t:number)=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
  const lanes=['Cuts','Motion','Effects','Transitions'];
  const bars=$derived.by(()=>{
    const values=$waveform;
    if(!values.length)return '';
    let path='';
    for(let i=0;i<500;i++){
      const h=Math.round(14*(values[Math.floor((start+i/500*width)/length*values.length)]??0));
      path+='M'+i*2+' '+(15-h)+'v'+(2*h+1);
    }
    return path;
  });
  const notes=$derived($midiChannels.flatMap(c=>c.onsets).filter(t=>t>=start&&t<end));
  let region:HTMLDivElement;
  let drag=$state<{index:number;x:number}|null>(null);
  function at(clientX:number){
    const rect=region.getBoundingClientRect();
    return Math.max(start,Math.min(end,start+(clientX-rect.left)/rect.width*width));
  }
  function move(e:PointerEvent){
    if(!drag||!edit)return;
    const {index:i,x:origin}=drag;
    drag=null;
    const c=edit.cues[i];
    if(Math.abs(e.clientX-origin)<4||c.at===edit.parts[c.section].start){choose(i);return;}
    const t=nearest($analysisBeatGrid,at(e.clientX),edit.beat*.51);
    if(t>(edit.cues[i-1]?.at??0)&&t<(edit.cues[i+1]?.at??length))
      patchCue(i,{at:t,reason:'Hand placed on grid'});
  }
</script>
<div class="timeline">
  <div class="scale">
    <button type="button" disabled={!loop} onclick={()=>zoom=!zoom}>{loop&&zoom?'Loop':'Song'}</button>
    {#each (expanded?lanes:lanes.slice(0,1)) as lane}<span>{lane}</span>{/each}
  </div>
  <div class="region" bind:this={region}>
    <button type="button" class="wave" aria-label="Seek song" onclick={e=>audioEngine.seek(at(e.clientX))}>
      <svg width="100%" height="100%" viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true">
        <path d={bars} stroke="#76bcba" stroke-width="1.35" />
        {#each $analysisBeatGrid as t,i}
          {#if t>=start&&t<end&&(width<40||i%4===0)}
            <path d={'M'+x(t)*10+' 0v30'} stroke="white" opacity={i%4===0?.3:.12}/>
          {/if}
        {/each}
        {#each notes as t}<path d={'M'+x(t)*10+' 27v3'} stroke="#ffb55a"/>{/each}
      </svg>
      <b>{time(start)}</b><b>{time(end)}</b>
    </button>
    {#if edit}
      {#each (expanded?lanes:lanes.slice(0,1)) as lane,l}
        <div class="lane">
          {#each edit.cues as c,i}
            {@const until=edit.cues[i+1]?.at??length}
            {@const shot=edit.shots.find(s=>s.slot===c.slot)}
            {@const title=[shot?.name,c.motion,c.look,c.transition][l]}
            {#if c.at<end&&until>start}
              <button type="button" aria-label={lane+' '+(i+1)+' · '+title} class:focus={focus===i} class:empty={l&&['Normal','Clean','Cut'].includes(title??'')}
                style:left={Math.max(0,x(c.at))+'%'} style:width={Math.max(.1,Math.min(100,x(until))-Math.max(0,x(c.at)))+'%'}
                style:--c={[shot?.color,'#65d9c4','#bc9afa','#f3b870'][l]} title={title+' · '+c.at.toFixed(3)+'s · '+c.reason}
                onpointerdown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag={index:i,x:e.clientX};}}
                onpointerup={move} onpointercancel={()=>drag=null} onclick={e=>{if(!e.detail)choose(i);}}>
                {#if (Math.min(end,until)-Math.max(start,c.at))/width>.056}{c.locked?'◆ ':''}{title}{:else if c.locked}◆{/if}
              </button>
            {/if}
          {/each}
        </div>
      {/each}
    {:else}
      <div class="lane"><span>{length>1?'Auto Edit creates beat-aligned cuts here':'Load a song to see the beat grid'}</span></div>
    {/if}
    <div class="needle" style:left={x($transportDisplay.time)+'%'}></div>
  </div>
</div>
<style>
.timeline{display:flex;gap:9px;align-items:stretch;font:10px var(--font-ui);color:#acb7c5;min-width:0}
.scale{width:72px;display:grid;grid-template-rows:30px;grid-auto-rows:21px;gap:3px;align-items:center}
.scale button{color:#6ce0cb;background:#152625;border:0;border-radius:4px;height:26px;cursor:pointer}
.region{position:relative;flex:1;overflow:hidden;min-width:0}
.wave{height:30px;position:relative;display:flex;border:0;padding:0;background:#11191e;cursor:crosshair;width:100%}
.wave b{position:absolute;font:10px monospace;bottom:6px;left:3px;color:#e6f8fa;background:#081015da;padding:2px}
.wave b:last-child{right:3px;left:auto}
.lane{height:21px;position:relative;background:#171d23;margin-top:3px;overflow:hidden}
.lane button{position:absolute;top:0;bottom:0;border:none;border-inline:1px solid #0e1218;background:color-mix(in srgb,var(--c) 26%,#131a20);color:color-mix(in srgb,var(--c),white 36%);text-align:left;font:9px var(--font-ui);text-indent:4px;white-space:nowrap;padding:0;overflow:hidden;touch-action:none;cursor:grab}
.lane .empty{opacity:.64;background:#222931;color:#bdc9d5}.lane .focus,.lane button:hover{box-shadow:inset 0 0 0 1px var(--c);opacity:1}
.needle{background:#faf6ea;position:absolute;top:0;bottom:0;width:2px;pointer-events:none;box-shadow:0 0 4px #000}
</style>

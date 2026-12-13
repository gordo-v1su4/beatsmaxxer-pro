<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { beginTimingGesture, endTimingGesture } from '$lib/stores/timing';
  import { ACCENTS } from '$lib/modules/palette';
  import { clamp01, constrainPointX, SNAP_BEATS, evaluateRamp, normalizePoints, rateToY, yToRate, snapRate, snapPosition, type RampConfig, type Snap, type CurvePoint } from '$lib/runtime/timing/envelope';
  let { ramp, phase = 0, snap = '32nd', onchange }: { ramp: RampConfig; phase?: number; snap?: Snap; onchange: (ramp: RampConfig) => void } = $props();
  let svg: SVGSVGElement;
  let drag = $state<string | null>(null);
  let selected = $state<string | null>(null);
  // Keep ruler text and handles legible as the available editor width changes.
  let W=$state(1000);
  let H=$state(246);
  const top=$derived(Math.min(120, 32*246/H)), bottom=246;
  onMount(()=>{const resize=new ResizeObserver(([entry])=>{W=Math.max(200,entry.contentRect.width);H=Math.max(1,entry.contentRect.height);});resize.observe(svg);return ()=>resize.disconnect();});
  const left=40, right=10;
  let toolsWidth=$state(0);
  const x = (v:number) => left+v*(W-left-right);
  const ry = (r:number) => r*246/H;
  const minRate=.25;
  const maxRate=$derived(Math.max(2,...ramp.points.map(p=>Math.ceil(yToRate(p.y)*4)/4)));
  // One unlabelled quarter-speed row keeps the minimum anchor clear of the edge.
  const plotMinRate=$derived(minRate-.25);
  const rateTicks=$derived(Array.from({length:Math.round((maxRate-minRate)*4)+1},(_,i)=>minRate+i/4));
  const y = (v:number) => bottom-(yToRate(v)-plotMinRate)/(maxRate-plotMinRate)*(bottom-top);
  const path = $derived(Array.from({length:2001},(_,i) => `${i?'L':'M'}${x(i/2000).toFixed(2)},${y(rateToY(evaluateRamp(ramp,i/2000))).toFixed(2)}`).join(' '));
  const gridStep=$derived(snap==='64th'?.0625:.125);
  const ticks = $derived(Array.from({length:Math.round(ramp.cycleBeats/gridStep)+1},(_,i)=>i*gridStep));
  const labelStep = $derived([.5,1,2,4,8,16,32].find(step=>ramp.cycleBeats/step<=Math.max(1,Math.floor(W/40)))??32);
  const anchor = $derived(ramp.points.find(p=>p.id===selected));
  const canRemove=$derived(!!anchor && anchor.id!==ramp.points[0]?.id && anchor.id!==ramp.points.at(-1)?.id);
  function position(e:PointerEvent) {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    const rate=Math.max(minRate,plotMinRate+clamp01((bottom-p.y)/(bottom-top))*(maxRate-plotMinRate));
    return { x:snapPosition((p.x-left)/(W-left-right),e.altKey?'off':snap,ramp.cycleBeats),y:rateToY(e.altKey?rate:snapRate(rate)) };
  }
  function edit(points:CurvePoint[]) { onchange({...ramp, shape:ramp.legacy?'smooth':ramp.shape,legacy:undefined,points:normalizePoints(points)}); }
  function down(e:PointerEvent,id?:string) {
    if(e.button!==0) return;
    if (!id) {
      const point = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
      if (point.x<left || point.x>W-right || point.y<ry(20)) return;
    }
    beginTimingGesture();
    // Keep anchor clicks targeted at the anchor so native double-click deletion
    // still works; move/up bubble to the SVG while the anchor owns capture.
    e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if(id) {(e.currentTarget as SVGElement).focus({preventScroll:true});drag=id;selected=id;return;}
    if(ramp.points.length>=128) return;
    const p=position(e);
    const nearby=ramp.points.find(a=>Math.abs(a.x-p.x)<1e-6);
    if(nearby){drag=nearby.id;selected=nearby.id;return;}
    const added={...p,id:crypto.randomUUID(),tension:0};drag=added.id;selected=added.id;edit([...ramp.points,added]);
  }
  function move(e:PointerEvent) {
    if(!drag)return;
    const p=position(e); const i=ramp.points.findIndex(a=>a.id===drag);
    if(i<0)return;
    // Endpoints stay on the cycle boundary; neighbours cannot be crossed.
    p.x=constrainPointX(ramp.points,i,p.x,e.altKey?'off':snap,ramp.cycleBeats);
    edit(ramp.points.map(a=>a.id===drag?{...a,...p}:a));
  }
  function remove(id:string) {if(id!==ramp.points[0]?.id&&id!==ramp.points.at(-1)?.id){edit(ramp.points.filter(p=>p.id!==id));selected=null;}}
  function finish() { drag=null; endTimingGesture(); }
  onDestroy(finish);
  function key(e:KeyboardEvent,id:string) {
    const a=ramp.points.find(p=>p.id===id);if(!a)return;
    if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove(id);return;}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();const i=ramp.points.indexOf(a),step=(snap==='off'?0.01:SNAP_BEATS[snap]/ramp.cycleBeats);
    edit(ramp.points.map(p=>p.id!==id?p:{...p,x:constrainPointX(ramp.points,i,p.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),snap,ramp.cycleBeats),y:rateToY(Math.max(minRate,Math.min(maxRate,e.key==='ArrowUp'||e.key==='ArrowDown'?snapRate(yToRate(p.y)+(e.key==='ArrowUp'?.25:-.25)):yToRate(p.y))))}));
  }
</script>

<div class="curve-canvas">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <svg bind:this={svg} viewBox={`0 0 ${W} 246`} preserveAspectRatio="none" role="group" aria-label="Editable speed ramp, numbered bars and beats" onpointerdown={(e)=>down(e)} onpointermove={move} onpointerup={finish} onpointercancel={finish} onlostpointercapture={finish}>
    <rect width={W} height="246" fill="#090b0c" />
    {#each ticks as beat (beat)}
      {@const isBar=beat%4===0}{@const isBeat=beat%1===0}
      <line x1={x(beat/ramp.cycleBeats)} x2={x(beat/ramp.cycleBeats)} y1="22" y2={bottom} stroke={isBar?'#293135':isBeat?'#303c40':'#202a2e'} stroke-width={isBar?1:.6}/>
    {/each}
    {#each rateTicks as rate (rate)}
      <line x1={left} x2={W-right} y1={y(rateToY(rate))} y2={y(rateToY(rate))} stroke={rate===1?'#526c65':rate%1===0?'#303c40':'#202a2e'} stroke-width=".6"/>
    {/each}
    <path d={`${path} L${x(1)},${bottom} L${x(0)},${bottom}Z`} fill={ACCENTS.speedramp+'12'} pointer-events="none"/>
    <path d={path} fill="none" stroke={ACCENTS.speedramp} stroke-width="1.5" pointer-events="none"/>
    <line x1={x(phase)} x2={x(phase)} y1="22" y2={bottom} stroke="#b9eee0" stroke-width=".8" opacity=".65" pointer-events="none"/>
    <ellipse cx={x(phase)} cy={y(rateToY(evaluateRamp(ramp,phase)))} rx="2.7" ry={ry(2.7)} fill="#c0f6e7" pointer-events="none"/>
    {#each ramp.points as p (p.id)}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <g role="button" tabindex="0" aria-label="Ramp anchor at beat {(p.x*ramp.cycleBeats+1).toFixed(2)}, {(0.25+p.y*3.75).toFixed(2)} times speed" onpointerdown={(e)=>{e.stopPropagation();down(e,p.id);}} ondblclick={(e)=>{e.stopPropagation();remove(p.id);}} onkeydown={(e)=>key(e,p.id)} onfocus={()=>selected=p.id}>
        <ellipse cx={x(p.x)} cy={y(p.y)} rx="10" ry={ry(10)} fill="transparent"/>
        <ellipse cx={x(p.x)} cy={y(p.y)} rx="2.7" ry={ry(2.7)} fill="#090b0c" stroke={selected===p.id?'#c2f4e7':ACCENTS.speedramp} stroke-width="1.35" pointer-events="none"/>
      </g>
    {/each}
  </svg>
  <div class="curve-x-labels" aria-hidden="true">
    {#each ticks as beat (beat)}
      {@const isLabel=beat>0 && (beat===ramp.cycleBeats || Math.abs(beat/labelStep-Math.round(beat/labelStep))<1e-6)}
      {#if isLabel && x(beat/ramp.cycleBeats)>toolsWidth+18}<span style={`left:${x(beat/ramp.cycleBeats)/W*100}%;transform:translateX(${beat===ramp.cycleBeats?'-100%':'-50%'})`}>{beat.toFixed(beat%1===0?0:1)}</span>{/if}
    {/each}
  </div>
  <div class="curve-y-labels" aria-hidden="true">
    {#each rateTicks as rate (rate)}
      {@const stepHeight=(bottom-top)*H/246*.25/(maxRate-plotMinRate)}
      {@const isLabel=rate===minRate ? stepHeight>=11 : (rate%1===0 || (rate%1===.5 && stepHeight>=5.5))}
      {#if isLabel}<span style={`top:${y(rateToY(rate))/246*100}%`}>{rate===.25?'0.25':rate.toFixed(rate%1===0?0:1)}×</span>{/if}
    {/each}
  </div>
</div>
<div class="curve-tools" bind:clientWidth={toolsWidth}>
  <span>{anchor?`${yToRate(anchor.y).toFixed(2)}× · BEAT ${(anchor.x*ramp.cycleBeats+1).toFixed(2)}`:'SELECT A DOT TO EDIT'} · DELETE / BACKSPACE</span>
  <button disabled={!canRemove} onclick={()=>{if(selected)remove(selected);}} title={canRemove?'Delete selected interior point':'Cycle endpoints cannot be deleted'}>DELETE POINT</button>
{#if ramp.shape==='tension' && anchor}
  <label class="tension">SEGMENT TENSION <input aria-label="Selected ramp segment tension" type="range" min="-1" max="1" step=".01" value={anchor.tension} oninput={(e)=>edit(ramp.points.map(p=>p.id===selected?{...p,tension:Number(e.currentTarget.value)}:p))}/>{anchor.tension.toFixed(2)}</label>
{/if}
</div>
<style>
  .curve-x-labels,.curve-y-labels{pointer-events:none}
  .curve-tools{height:26px;display:flex;align-items:center;gap:12px;padding:0 8px;color:#98a7b4;font:500 9px/1.2 var(--font-ui)}
  .curve-tools button{font:500 9px/1.25 var(--font-ui);padding:2px 5px;color:#91a9a4;background:#151b1d;border:1px solid var(--control-hairline);border-radius:var(--control-radius);cursor:pointer}.curve-tools button:disabled{opacity:.4;cursor:default}
  .curve-canvas{position:relative;min-width:0}.curve-canvas svg{display:block;width:100%;height:var(--timing-plot-height,200px);min-width:0;touch-action:none;cursor:crosshair}.curve-canvas span{position:absolute;pointer-events:none;white-space:nowrap;font:9px/1 var(--font-mono);color:#758986}.curve-x-labels{position:absolute;inset:0 0 auto 0;height:22px}.curve-x-labels span{top:2px}.curve-y-labels{position:absolute;inset:0 auto 0 0;width:42px}.curve-y-labels span{right:10px;transform:translateY(-50%);color:#76988e;font-size:9px}.curve-canvas g{cursor:grab}.curve-canvas g:focus{outline:none}.curve-canvas g:focus ellipse:last-child{stroke:#e5fff7;stroke-width:2}.tension{display:flex;align-items:center;gap:12px;padding:4px 10px;color:#8acaba;font:500 9px/1.2 var(--font-ui)}.tension input{width:160px;accent-color:#14b8a6}
</style>

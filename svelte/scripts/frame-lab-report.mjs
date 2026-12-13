// Build a self-contained inspection page from local traces, after playback.
import {resolve} from 'node:path';
import clips from '../src/lib/studio/selects.json';

export async function writeReport(dir){
  const read=name=>Bun.file(resolve(dir,name+'.json')).json();
  const {started,pass,comparisons}=await read('summary');
  const runs=[];
  for(const {pass,lab,editor,attacks} of comparisons){
    const {groove,duration}=editor;
    const key={straight:'STR8',swing:'SWNG',dotted:'DOT'}[groove]+(duration===30?'':'-'+duration);
    const {programCuts}=await read('12-remap-beat-'+groove);
    const {result}=await read('perform-'+key);
    let cursor=0;
    const cuts=programCuts.slice(1).map(c=>{
      while(cursor<result.length&&result[cursor].time+1e-8<c.scheduled)cursor++;
      const r=result[cursor];
      const slot=r?(r.slot.startsWith('top-')?0:6)+Number(r.slot.split('-')[1]):null;
      return {at:c.scheduled,deck:c.deck,actual:slot,lab:1000*(c.submitted-c.scheduled),
        app:r?1000*(r.submitTime-c.scheduled):null};
    });
    runs.push({groove,pass,lab,editor,attacks,cuts,key});
  }
  const names=clips.map(c=>c.name.replace(/^\d+-|\.mp4$/g,''));
  const data=JSON.stringify({started,pass,runs,names}).replaceAll('<','\\u003c');
  await Bun.write(resolve(dir,'report.html'),page(data));
}
if(import.meta.main)await writeReport(resolve(Bun.argv[2]));

function page(data){
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Beatsmaxxer Pro · Frame Lab comparison</title>
<style>
:root{color-scheme:dark;--fg:#d7dfe1;--line:#32393d;--muted:#97a6ac;--studio:#77e1c0;--lab:#ffb179;--bad:#ff917e}
*{box-sizing:border-box}
body{margin:0;background:#101214;color:var(--fg);font:14px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{margin:auto;max-width:1120px;padding:24px 4vw}
header,nav,.row,footer{display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between}
header,button,.small,output,footer,.decks{font:600 11px/1.5 ui-monospace,Consolas,monospace;letter-spacing:.035em}
header{color:var(--muted);padding-bottom:10px;border-bottom:1px solid var(--line)}
h1{font-size:clamp(20px,3vw,28px);letter-spacing:-.03em;margin:.55em 0}
button{background:#252a2d;border:1px solid #3a4146;color:var(--fg);padding:7px 16px;cursor:pointer;border-radius:3px}
button[aria-pressed=true]{background:#253c37;border-color:#528475;color:var(--studio)}
button:hover{border-color:var(--fg)}
nav,.legend{justify-content:start;gap:5px}
.legend{display:flex;gap:16px;font-size:12px;font-weight:600}
.ok,.app{color:var(--studio)}.lab{color:var(--lab)}.bad{color:var(--bad)}
output{display:block;font-size:13px;padding:9px 0}
#plot{position:relative;height:clamp(150px,24vh,240px);background:#15191c;margin:14px 0 0;border:1px solid var(--line);cursor:crosshair}
#plot svg{width:100%;height:100%;display:block}
path,line{vector-effect:non-scaling-stroke}
#budget{position:absolute;font:11px ui-monospace,monospace;left:9px;color:#c5cdd0;transform:translateY(-115%)}
input{width:100%;display:block;accent-color:var(--studio);margin:5px 0}
.decks{display:grid;grid-template-columns:repeat(12,1fr);gap:3px;text-align:center;margin:5px 0 12px}
.decks span{padding:5px;background:#202528;color:var(--muted);border-top:2px solid #3d4449}
.decks .selected{color:var(--studio);border-color:var(--studio);background:#1d3330}
table{border-collapse:collapse;width:100%;text-align:right;font-size:13px}
th,td{padding:6px 4px;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:500}
td:first-child,th:first-child{text-align:left}
footer,p{font-size:12px;color:var(--muted)}footer{margin-top:12px}a{color:var(--studio)}
@media(max-width:650px){.decks{grid-template-columns:repeat(6,1fr)}table{font-size:11px}main{padding:12px}button{padding:6px 10px}}
</style>
<main>
<header><span>BEATSMAXXER PRO / FRAME LAB</span><span id="stamp"></span><span id="status"></span></header>
<h1>Cut timing in the live editor</h1>
<div class="row"><nav aria-label="Groove" id="choices"></nav>
<div class="legend"><span class="lab">━ Frame Lab</span><span class="app">━ Beatsmaxxer</span></div></div>
<div id="plot"><svg viewBox="0 0 1000 190" preserveAspectRatio="none" aria-hidden="true"></svg><span id="budget">41.67 ms · one frame</span></div>
<input id="scrub" aria-label="Cut number" type="range" min="1" step="1">
<output id="detail" for="scrub"></output>
<div id="slots" class="decks" aria-label="Program changes per deck"></div>
<table><thead><tr><th>Playback</th><th>Ticks</th><th>Draws</th><th>Missed cuts</th><th>Late cuts</th><th>Worst cut</th></tr></thead>
<tbody id="stats"></tbody></table>
<p id="sources"></p>
<p id="music"></p>
<footer><span id="setup"></span><a id="proof" href="#">View editor capture</a><a id="score" href="#">Detailed score</a></footer>
<p>Each mark shows the delay from a scheduled cut to browser GPU submission. Select a groove and move over the graph or use the arrow keys on the slider. Additional draws can land between 24 fps ticks. Display scanout and speaker delay are outside this measurement.</p>
</main>
<script>
const {started,pass,runs,names}=${data};
const $=id=>document.getElementById(id);
const ms=v=>Number.isFinite(v)?v.toFixed(2)+' ms':'missing';
const fmt=v=>v.toLocaleString('en-US');
const limit=1000/24, svg=document.querySelector('svg');
$('stamp').textContent=new Date(started).toLocaleString();
$('status').textContent=pass?'PASS':'CHECK TRACE';
$('status').className=pass?'ok':'bad';
const buttons=runs.map((run,i)=>{
  const b=document.createElement('button');
  b.textContent=run.groove.toUpperCase()+' · '+run.cuts.length;
  b.onclick=()=>pick(i);
  $('choices').append(b);
  return b;
});
function pick(i){
  buttons.forEach((b,k)=>b.setAttribute('aria-pressed',String(i===k)));
  const r=runs[i],a=r.editor,l=r.lab;
  const max=Math.max(49,...r.cuts.flatMap(c=>[c.lab,c.app??0]));
  const y=v=>185-(v??0)/max*169, x=c=>8+c.at/a.duration*984;
  const line=(value,color)=>'<path stroke="'+color+'" stroke-width="1.8" fill="none" d="'+
    r.cuts.map((c,j)=>(j?'L':'M')+x(c)+','+y(c[value])).join(' ')+'"/>';
  const grid=(v,highlight)=>'<line x1="0" x2="1000" y1="'+y(v)+'" y2="'+y(v)+'" stroke="'+
    (highlight?'#899094':'#2c3538')+'" stroke-dasharray="'+(highlight?'4 4':'0')+'"/>';
  svg.innerHTML=[0,10,20,30].map(v=>grid(v,false)).join('')+grid(limit,true)+line('lab','var(--lab)')+
    line('app','var(--studio)')+'<line id="position" y1="0" y2="190" stroke="#e9ecee" opacity=".75"/>';
  $('budget').style.top=(100*y(limit)/190)+'%';
  const slots=names.map((_,n)=>{
    const tag=document.createElement('span');
    tag.textContent='S'+n+' · '+r.cuts.filter(c=>c.actual===n).length;
    return tag;
  });
  $('slots').replaceChildren(...slots);
  const scrub=$('scrub');
  scrub.max=String(r.cuts.length);
  function show(j){
    const c=r.cuts[j];
    scrub.value=String(j+1);
    for(const key of ['x1','x2'])$('position').setAttribute(key,String(x(c)));
    slots.forEach((tag,n)=>tag.classList.toggle('selected',n===c.deck));
    const mismatch=c.actual!==c.deck;
    $('detail').className=mismatch||c.app>limit||c.lab>limit?'bad':'';
    $('detail').textContent='Cut '+(j+1)+' / '+r.cuts.length+' · '+c.at.toFixed(3)+' s · S'+c.deck+' '+names[c.deck]+
      (mismatch?' (saw '+(c.actual===null?'no frame':'S'+c.actual)+')':' matched')+' · Frame Lab '+ms(c.lab)+' · Editor '+ms(c.app);
  }
  scrub.oninput=()=>show(Number(scrub.value)-1);
  $('plot').onpointermove=e=>{
    const box=$('plot').getBoundingClientRect();
    const at=(e.clientX-box.left)*1000/box.width;
    show(r.cuts.reduce((best,c,n)=>Math.abs(x(c)-at)<Math.abs(x(r.cuts[best])-at)?n:best,0));
  };
  show(r.cuts.reduce((k,c,n)=>(c.app??Infinity)>(r.cuts[k].app??Infinity)?n:k,0));
  const row=(name,label,d,count)=>'<tr><td class="'+label+'">'+name+'</td><td>'+fmt(d.ticks)+' / '+fmt(a.duration*24)+
    '</td><td>'+fmt(count)+'</td><td>'+d.missed+'</td><td>'+d.late+'</td><td>'+ms(d.cutMax)+'</td></tr>';
  $('stats').innerHTML=row('Frame Lab','lab',l,l.draws)+row('Beatsmaxxer','app',a,a.frames);
  $('sources').textContent=fmt(a.gaps.length)+' missing ticks · '+fmt(a.observations)+' source checks · '+fmt(a.previews)+' preview draws · '+a.staleTexture+
    ' stale copies · '+a.wrongSource+' wrong frames · '+ms(a.sourceP95)+' source error at p95';
  $('music').textContent=r.attacks.map(h=>h.lane.split(':')[1]+' '+h.attacks+' hits, worst '+ms(h.max)+
    (h.late+h.superseded+h.silent?' (check score)':'')).join(' · ');
  $('setup').textContent='12 × 720p / 96 fps · '+a.duration+' s · 1 BT · 0% skip · 40% ramps';
  $('proof').href='perform-'+r.key+'.jpg';
  $('score').href='score-'+r.key+'.json';
}
pick(0);
</script></html>`;
}

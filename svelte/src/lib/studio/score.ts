import {composePulse,pulseTravel} from './dottedPulse';

// All event positions are seconds on the song clock, including on a seek or export.
export const transitions = ['Cut','Intercut','Jump cut','Luma','Whip','Match zoom','Light wash'] as const;
export const motions = ['Normal','Quarter','Dive','Surge','Glide','Repeat','Freeze','Half-time','Pulse ramp','Chorus ramp'] as const;
export const looks = ['Clean','Optical bloom','Anamorphic','Motion echo','Time panels','Split focus','Prism','Film cadence'] as const;
export type Transition = typeof transitions[number];
export type Motion = typeof motions[number];
export type Look = typeof looks[number];
export function usesHistory(look: Look) {
  return look === 'Motion echo' || look === 'Time panels';
}
export type Shot = { slot:number; name:string; scene:string; duration:number; color:string; motion:number; start:number };
export type Cue = {
  at:number; slot:number; section:number; motion:Motion; look:Look; mix:number; size:number; amount:number;
  transition:Transition; beats:number; locked:boolean; reason:string; offset:number; ramps?:number[];
};
export type Part = {name:string; start:number; end:number; scene:string; locked:boolean; strong:boolean};
export type EditBank = {id:string; name:string; slots:number[]};
export type Edit = {version:1; controls?:{density:number;motion:number;fx:number}; title:string; seed:number; beat:number; shots:Shot[]; banks?:EditBank[]; parts:Part[]; cues:Cue[]; demo:boolean};

export function editScenes(edit: Edit): string[] {
  return [...new Set([...(edit.banks ?? []).map(bank => bank.name), ...edit.shots.map(shot => shot.scene)])];
}
export const directions = [
  {name:'Redline', note:'Held verses, hard chorus hits', motion:'Dive', look:'Anamorphic', transition:'Intercut', bars:2},
  {name:'After Hours',note:'Wide holds, soft highlights',motion:'Glide',look:'Optical bloom',transition:'Cut',bars:3},
  {name:'Pursuit',note:'Fast movement, short whips',motion:'Surge',look:'Prism',transition:'Whip',bars:1},
  {name:'Heartbeat',note:'Pulse into quarter speed',motion:'Quarter',look:'Motion echo',transition:'Match zoom',bars:2},
  {name:'Fracture',note:'Sliced time, sharp accents',motion:'Repeat',look:'Time panels',transition:'Luma',bars:1},
  {name:'Dream State',note:'Long glides, light washes',motion:'Glide',look:'Split focus',transition:'Light wash',bars:3},
  {name:'Dotted Pulse',note:'1 BT dotted · every 1½ beats, two-beat speed ramps',motion:'Pulse ramp',look:'Anamorphic',transition:'Cut',bars:1}
] as const;
export type Direction = typeof directions[number];
const titles = [
  ['Pearl','Halation','Hot glass','Softbox'],['Horizons','Cobalt','Sunline','Afterglow'],
  ['Trace','Double take','Drag shutter','Ghost step'],['Slats','Rush hour','Cross talk','Ribbon'],
  ['Diopter','Tilt plane','Near field','Miniature'],['Glass edge','Refraction','Chromatic rush','Spectrum'],
  ['Half time','Super 8','Contact print','Step print']
];
export const presets = titles.flatMap((row,i)=>row.map((name,j)=>({
  name, look:looks[i+1],size:[22,45,74,93][j],amount:[42,67,92,54][j],mix:[46,67,88,98][j]
})));

export const sceneNames = ['Blue alley','Scarlet lane','Intersection','Warehouse','Red haze'];
const sceneColors = ['#52b6e6','#ef6478','#b7a1f6','#f59757','#db71af'];
export function redlineShots(files:{name:string;duration:number}[]):Shot[]{
  return files.map((f,slot)=>{
    const s=[0,0,1,1,2,2,3,3,4,4,4,0][slot];
    return {slot,name:f.name.replace(/^\d+-|\.mp4$/g,'').replaceAll('-',' '),scene:sceneNames[s],color:sceneColors[s],
      start:0,duration:f.duration,motion:[.7,.9,.55,.7,.6,.7,.8,.8,.15,.4,.5,1][slot]};
  });
}
export function nearest(grid:readonly number[], t:number, tolerance=Infinity){
  let best=t,distance=tolerance;
  for(const b of grid)if(Math.abs(b-t)<distance){best=b;distance=Math.abs(b-t);}
  return best;
}
export function makeParts(input:readonly {name:string;kind?:string;bars:number;timeStartS?:number;timeEndS?:number;assignedScene?:string}[],
  duration:number, beat:number, grid:readonly number[], shots:Shot[],demo:boolean):Part[]{
  const scenes=[...new Set(shots.map(s=>s.scene))];
  const parts:Part[]=[];
  let start=0;
  for(const p of input){
    if(start>=duration-.01)break;
    const raw=p.timeEndS??(start+beat*4*p.bars);
    const end=Math.min(duration,nearest(grid,raw,.06));
    if(end<=start+.01)continue;
    const strong=/chorus|hook|drop/i.test(p.name+' '+p.kind);
    // The performance wardrobe changes once. A red location under the black
    // wardrobe is still a black-outfit shot. Follow sections rather than color.
    const index=demo?(start<69.5?4:start<102.2?0:start<133?1:start<150.2?2:3)
      :Math.min(scenes.length-1,Math.floor(parts.length*scenes.length/Math.max(scenes.length,input.length)));
    parts.push({name:p.name,start,end,strong,scene:p.assignedScene??scenes[index]??scenes[0],locked:false});
    start=end;
  }
  if(!parts.length)parts.push({name:'Song',start:0,end:duration,scene:scenes[0],strong:false,locked:false});
  parts[parts.length-1].end=duration;
  return parts;
}

export type Options={direction:Direction;grid:readonly number[];notes:readonly number[];channels?:readonly (readonly number[])[];onsets?:readonly number[];density:number;motion:number;fx:number};
export function compose(edit:Edit, options:Options, only?:number):Edit{
  const {direction:d,grid,notes}=options;
  const accents=notes.length?notes:options.onsets??[];
  if(d.name==='Dotted Pulse')return composePulse(edit,options,only);
  const seed=edit.seed+1;
  let rng=seed;
  function rand(){rng=(Math.imul(1664525,rng)+1013904223)>>>0;return rng/4294967296;}
  const cues:Cue[]=[];
  const visits=new Map<number,number>();
  edit.parts.forEach((part,section)=>{
    const before=edit.cues.filter(c=>c.section===section);
    if((part.locked||only!==undefined&&only!==section)&&before.length){cues.push(...before);return;}
    const bank = edit.banks?.find(b => b.name === part.scene);
    const pool = edit.shots.filter(s => bank ? bank.slots.includes(s.slot) : s.scene === part.scene);
    if(!pool.length){cues.push(...before);return;}
    const interval=Math.max(1,Math.round((part.strong?2:4)*d.bars*50/Math.max(10,options.density)));
    const locked=before.filter(c=>c.locked);
    // Keep the first group performance intact for four bars. Alternate directions
    // still use the selected take. Section rerolls respect shot and bank locks.
    const chorusTake=pool.some(s=>s.slot===10&&s.name==='Chorus');
    const reveal=edit.demo&&d.name==='Redline'&&part.scene===sceneNames[4]&&
      part.strong&&edit.parts.findIndex(p=>p.strong&&p.scene===sceneNames[4])===section&&chorusTake;
    const revealEnd=nearest(grid,part.start+16*edit.beat,edit.beat*.51);
    // Four bars of call and response, two quick pickups, then a long hold.
    // Keep the same number of cuts per eight bars as the density control requests.
    const phrase=d.name==='Redline'&&part.strong&&interval>=4&&interval%2===0
      ?[1,1,1.5,.5,1,.5,.5,2]:[1];
    let start=part.start, index=0, phraseBeats=0;
    while(start<part.end-.02&&index<512){
      const prior=cues.at(-1);
      // The usable rear turn is brief. Leave room for the matched turn at the verse exit.
      const candidates=pool.filter(s=>s.slot!==prior?.slot&&
        !(reveal&&s.slot===10&&pool.length>1)&&
        !(edit.demo&&s.slot===11&&part.scene===sceneNames[0]&&interval*edit.beat>s.duration));
      const picks=candidates.length?candidates:pool;
      const anchor=edit.demo&&pool.some(s=>s.slot===2)&&section>0&&edit.parts[section-1].scene===sceneNames[0]&&index===0;
      const hit=nearest(accents,start,.08);
      const accent=accents.includes(hit);
      const target=part.strong?.88:accent?.6:.3;
      const ranked=picks.map(s=>({s,score:rand()*.72-Math.abs(target-s.motion)*.54
        -(cues.slice(-3).some(c=>c.slot===s.slot)?.3:0)}));
      const shot=anchor?pool.find(s=>s.slot===2)??pool[0]:ranked.sort((a,b)=>b.score-a.score)[0].s;
      const change=index===0&&section>0&&part.scene!==edit.parts[section-1].scene;
      const useFx=(index%3===1||part.strong&&index===0||accent&&index%4===2)&&options.fx>0;
      const cue:Cue={at:start,section,slot:shot.slot,locked:false,offset:0,transition:change?d.transition:'Cut',
        beats:d.transition==='Whip'?.5:2,motion:rand()*100<options.motion*(accent?1.15:.9)?d.motion:'Normal',
        look:useFx?d.look:'Clean',mix:options.fx,amount:65,size:48,
        reason:change?'Scene change on downbeat':accent?(notes.length?'MIDI accent on beat':'Song accent on beat'):index?'Beat grid':'Section start'};
      if(change)cue.offset=Math.min(1.2,shot.duration*.3);
      // The turn feeds a straight rear angle, then matches the centered formation.
      if(edit.demo&&part.scene===sceneNames[0]&&edit.parts[section+1]?.scene===sceneNames[1]&&d.name==='Redline'){
        if(start>=part.end-8*edit.beat-.1){
          cue.slot=1;cue.motion='Glide';cue.look='Clean';
        }else if(start>=part.end-16*edit.beat-.1){
          cue.slot=11;cue.offset=0;cue.motion='Glide';cue.look='Clean';
        }
      }
      if(edit.demo&&part.scene===sceneNames[4]&&section===0&&index===0){cue.slot=9;cue.motion='Normal';cue.look='Clean';}
      if(anchor&&d.name==='Redline'){cue.motion='Normal';cue.offset=1.22;}
      if(reveal&&index===0){
        cue.slot=10;cue.offset=0;cue.look='Clean';cue.motion='Chorus ramp';cue.transition='Cut';
        cue.reason='Dance · 16 beats';
      }
      const hold=reveal&&index===0;
      if(!hold)phraseBeats+=interval*phrase[(index-Number(reveal))%phrase.length];
      const next=hold?revealEnd:
        nearest(grid,(reveal?revealEnd:part.start)+phraseBeats*edit.beat,edit.beat*.45);
      const stop=Math.min(part.end,next>start?next:start+edit.beat);
      const finalPose=edit.demo&&d.name==='Redline'&&part.scene===sceneNames[4]
        &&edit.parts[section+1]?.scene!==part.scene&&stop===part.end&&!hold&&stop-start<=edit.beat*4.25&&chorusTake;
      if(finalPose){
        cue.slot=10;cue.motion='Quarter';cue.look='Clean';cue.reason='Last pose on vocal tail';
      }
      if(options.motion===0)cue.motion='Normal';
      const source=pool.find(s=>s.slot===cue.slot)??shot;
      const count=visits.get(cue.slot)??0;
      const span=stop-start;
      if(!hold&&prior&&prior.slot===cue.slot&&prior.motion!=='Repeat'){
        cue.offset=(prior.offset+travel(prior.motion,start-prior.at,edit.beat,prior))%source.duration;
      }else if(finalPose){
        cue.offset=Math.max(0,source.duration-travel(cue.motion,span,edit.beat));
      }else if(!hold){
        // Take a different piece of the returning angle. Reserve transition
        // pre-roll and fit the move inside the trim instead of wrapping mid-shot.
        if(d.name==='Redline'&&options.motion>0&&
          travel(cue.motion,span,edit.beat)+cue.offset>source.duration){
          cue.motion=travel('Glide',span,edit.beat)+cue.offset<=source.duration?'Glide':'Quarter';
        }
        if(count&&!change){
          const room=Math.max(0,source.duration-travel(cue.motion,span,edit.beat)-1/96);
          cue.offset=room*[0,1,.45,.74,.21,.6][count%6];
        }
      }
      if(!locked.some(c=>Math.abs(c.at-start)<edit.beat*.48)){
        cues.push(cue);visits.set(cue.slot,count+1);
      }
      index++;
      start=stop;
    }
    cues.push(...locked);
  });
  return {...edit,seed,title:d.name,controls:{density:options.density,motion:options.motion,fx:options.fx},cues:cues.sort((a,b)=>a.at-b.at)};
}

// Song beats to source seconds for the continuous red group performance.
// The first lift, second toss and pullback land on successive downbeats.
const gestureBeats=[[0,0],[1,.19],[2,.48],[3,.695],[4,.917],[5,1.08],
  [6,1.255],[7,1.445],[8,1.64],[10,1.945],[12,2.43],[14,2.99],[16,3.4]];
function slope(i:number){
  const a=gestureBeats[Math.max(0,i-1)],b=gestureBeats[Math.min(i+1,gestureBeats.length-1)];
  return (b[1]-a[1])/(b[0]-a[0]);
}
function choreography(t:number,beat:number){
  const n=t/beat;
  if(n>=16)return gestureBeats.at(-1)![1]+t-beat*16;
  const i=gestureBeats.findIndex(([b])=>b>n);
  const [x0,y0]=gestureBeats[i-1],[x1,y1]=gestureBeats[i];
  const dx=x1-x0,u=(n-x0)/dx;
  return y0+(y1-y0)*u*u*(3-2*u)+dx*u*(1-u)*((1-u)*slope(i-1)-u*slope(i));
}

// Source time is the integral of the speed curve. A new curve starts where the last one landed.
export function travel(motion:Motion,t:number,beat:number,cue?:Cue){
  if(t<=0||motion==='Freeze')return 0;
  if(motion==='Pulse ramp')return pulseTravel(t,beat,cue);
  if(motion==='Chorus ramp')return choreography(t,beat);
  if(motion==='Half-time')return .5*t;
  if(motion==='Quarter')return t*.25;
  if(motion==='Repeat')return t%(beat*.5);
  if(motion==='Normal')return t;
  const length=beat*(motion==='Glide'?8:4);
  const x=Math.min(1,t/length);
  const strength=motion==='Surge'?1.35:-.75;
  return t+strength*length*(x/2-Math.sin(2*Math.PI*x)/(4*Math.PI));
}

// Use whole glimpses. On a four-beat tail a slightly late downbeat could
// otherwise expose a fraction of a frame from the preceding 4.5–4 beat window.
const wide = [[4.5,4],[2,1]] as const;
const short = [[3.5,3],[2,1]] as const;
const pickup = [[2,1]] as const;
const flash = [[1,.5]] as const;
const none = [] as const;
export function intercutWindows(spanBeats:number) {
  return spanBeats>=4.75?wide:spanBeats>=3.75?short:spanBeats>=2.25?pickup:spanBeats>=1.25?flash:none;
}

// The outgoing shot plays short slices with gaps cut out between them.
// It always finishes inside the original trim, even at the end of a take.
function jumpWindow(prev:Cue, next:Cue, beat:number) {
  const length=Math.min(next.at-prev.at, next.beats*beat);
  const count=Math.max(1,Math.min(4,Math.floor(length/(beat*.5)+.01)));
  return {start:next.at-length,step:length/count,count};
}

/** Exact transition windows on the song clock, including each jump slice. */
export function transitionSpans(edit: Edit, i: number) {
  const prev = edit.cues[i-1], next = edit.cues[i];
  if (!prev || !next || next.transition === 'Cut' || prev.slot === next.slot) return [];
  if (next.transition === 'Intercut') {
    return intercutWindows((next.at - prev.at) / edit.beat).map(([a,b]) => ({
      start: next.at - a * edit.beat, end: next.at - b * edit.beat
    }));
  }
  if(next.transition==='Jump cut'){
    const {start,step,count}=jumpWindow(prev,next,edit.beat);
    return Array.from({length:count},(_,j)=>({start:start+j*step,end:start+(j+1)*step}));
  }
  return [{ start: Math.max(prev.at, next.at - next.beats * edit.beat), end: next.at }];
}

/** Paint into the score that runs playback and export. An existing cut
 *  within half a sixteenth keeps its exact (possibly off-grid) timestamp. */
export function paintCue(edit: Edit, at: number, slot: number): Edit {
  if (!Number.isFinite(at) || at < 0 || !edit.shots.some(s => s.slot === slot)) return edit;
  const near = edit.cues.findIndex(c => Math.abs(c.at - at) <= edit.beat / 8);
  const i = near >= 0 ? near : edit.cues.findLastIndex(c => c.at < at);
  const cue = edit.cues[i];
  if (!cue || cue.locked || edit.parts[cue.section].locked) return edit;
  const part = edit.parts[cue.section];
  const cues = edit.cues.slice();
  if (near >= 0) {
    if (cue.slot === slot) {
      if (i === 0 || edit.cues[i-1].section !== cue.section) return edit;
      cues.splice(i, 1);
    } else {
      cues[i] = { ...cue, slot, offset: 0, reason: 'Hand picked' };
    }
  } else {
    if (at >= part.end || cues.length >= 8192 || slot === cue.slot) return edit;
    cues.splice(i+1, 0, { ...cue, slot, offset: 0, at, reason: 'Hand cut', transition: 'Cut' });
  }
  return { ...edit, cues };
}

export function sample(edit:Edit,time:number,manual?:Cue|null){
  const {cues,beat}=edit;
  let lo=0,hi=cues.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(cues[mid].at<=time+1/44100)lo=mid+1;else hi=mid;}
  const i=Math.max(0,lo-1);
  const a=manual??cues[i], b=manual?undefined:cues[i+1];
  // A song-clock seek can be one audio sample short. Snap both the selected
  // cue and its source timestamp so its first frame never wraps to the tail.
  if(!manual)time=Math.max(time,a.at);
  // A cut can fall between two 24 fps preview ticks. The next discontinuity
  // is cheap to compute here, including the return edges of an intercut.
  let nextSwitch=b?.at??Infinity;
  let mix=0,progress=0,jumpLag=0,transition:Transition='Cut';
  if(b&&a.slot!==b.slot&&b.transition!=='Cut'){
    const left=(b.at-time)/beat;
    if(b.transition==='Intercut'){
      for(const [start,end] of intercutWindows((b.at-a.at)/beat)){
        const enter=b.at-start*beat, leave=b.at-end*beat;
        if(time<enter){nextSwitch=enter;break;}
        if(time<leave){nextSwitch=leave;mix=1;break;}
      }
      if(left<=8)transition='Intercut';
      progress=mix;
    }else if(b.transition==='Jump cut'){
      const {start,step,count}=jumpWindow(a,b,beat);
      if(time<start)nextSwitch=start;
      else{
        const j=Math.min(count-1,Math.floor((time-start)/step+1e-8));
        nextSwitch=Math.min(b.at,start+(j+1)*step);
        transition='Jump cut';
        progress=(j+1)/count;
        jumpLag=Math.max(0,time-start-j*step)*.6;
      }
    }else{
      const length=Math.min(b.beats,(b.at-a.at)/beat);
      if(length>0&&left<length){
        progress=1-left/length;
        transition=b.transition;
        // Only spatial wipes require two inputs. A zoom or a wash finishes
        // on the outgoing picture and cuts at the exact incoming downbeat.
        if(transition==='Luma'||transition==='Whip')mix=progress;
      }
    }
  }
  const incoming=b&&mix>0?b:undefined;
  const main=incoming&&mix===1?incoming:a;
  function leadRate(c:Cue){
    const lead=c.transition==='Intercut'?4.5:c.beats;
    return Math.min(1,Math.max(.25,c.offset/(lead*beat)));
  }
  function position(c:Cue,at:number){
    const shot=edit.shots.find(s=>s.slot===c.slot)!;
    const span=shot.duration;
    // Keep the hit frame identical across A/B choices. Pre-roll runs up to that frame.
    const seconds=at<c.at?c.offset+(at-c.at)*leadRate(c)
      :c.offset+travel(c.motion,at-c.at,beat,c);
    return shot.start+((seconds%span)+span)%span;
  }
  const fx=main.look==='Film cadence'?1+Math.round(main.size/23):1;
  const t=transition==='Jump cut'?time-jumpLag:fx===1?time:Math.max(a.at,Math.floor(time*24/fx)*fx/24);
  return {index:i,main,a,b:incoming,mix,progress,transition,nextSwitch,seconds:position(a,t),
    incomingRate:incoming?leadRate(incoming):1,
    second:incoming?position(incoming,t):0,history:position(a,t-beat*(.08+.72*a.size/100)),
    rate:(transition==='Jump cut'?.4:1)*Math.max(0,(travel(a.motion,Math.max(0,time-a.at)+.001,beat,a)-travel(a.motion,Math.max(0,time-a.at),beat,a))*1000),
    pulse:0};
}

export function validateEdit(x:Edit):Edit{
  const valid=(v:number,max=86400)=>Number.isFinite(v)&&v>=0&&v<=max;
  const text=(v:string)=>typeof v==='string'&&v.length<=512;
  if(!x||x.version!==1||!valid(x.beat,10)||x.beat<.05||!text(x.title)||!Number.isSafeInteger(x.seed)
    ||(x.controls!==undefined&&(!x.controls||![x.controls.density,x.controls.motion,x.controls.fx].every(v=>valid(v,100))))
    ||typeof x.demo!=='boolean'||!Array.isArray(x.shots)||!x.shots.length||x.shots.length>12
    ||new Set(x.shots.map(s=>s.slot)).size!==x.shots.length
    ||x.shots.some(s=>!Number.isInteger(s.slot)||!valid(s.slot,11)||!valid(s.motion,1)||!valid(s.duration)||!s.duration||!valid(s.start)||!text(s.scene)||!text(s.name)||!/^#[a-f0-9]{6}$/i.test(s.color))
    ||(x.banks!==undefined&&(!Array.isArray(x.banks)||x.banks.length>512
      ||x.banks.some(b=>!b||!text(b.id)||!text(b.name)||!Array.isArray(b.slots)||!b.slots.length||b.slots.length>12
        ||b.slots.some(slot=>!x.shots.some(s=>s.slot===slot))||x.shots.some(s=>s.scene===b.name))
      ||new Set(x.banks.map(b=>b.name)).size!==x.banks.length))
    ||!Array.isArray(x.parts)||!x.parts.length||x.parts.length>512||x.parts.some(p=>!text(p.name)||!text(p.scene)||typeof p.locked!=='boolean'||typeof p.strong!=='boolean'||!valid(p.start)||!valid(p.end)||p.end<=p.start)
    ||!Array.isArray(x.cues)||!x.cues.length||x.cues.length>8192
    ||x.cues.some((c,i)=>typeof c.locked!=='boolean'||!valid(c.at)||(i&&x.cues[i-1].at>=c.at)||!Number.isInteger(c.section)||!x.parts[c.section]||!x.shots.some(s=>s.slot===c.slot)
      ||(!transitions.includes(c.transition)&&(c.transition as string)!=='Dissolve')||!looks.includes(c.look)||!motions.includes(c.motion)||!valid(c.beats,8)||c.beats<.25
      ||(c.ramps!==undefined&&(!Array.isArray(c.ramps)||c.ramps.length>8192||
        c.ramps.some((t,j)=>!valid(t)||j>0&&t-c.ramps![j-1]<2*x.beat-1e-7)))
      ||![c.size,c.amount,c.mix].every(v=>valid(v,100))||!valid(c.offset)||!text(c.reason)))throw new Error('Invalid Auto Edit timeline.');
  if(x.cues.some(c=>String(c.transition)==='Dissolve')){
    return {...x,cues:x.cues.map(c=>String(c.transition)==='Dissolve'?{...c,transition:'Cut' as const}:c)};
  }
  return x;
}

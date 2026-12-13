import type {Part,Shot} from './score';

/** Local-only suggestion for a blank song. Preserve the order of the first
 * shot from each room. Do not guess verse/chorus labels from a mix. */
export function suggestParts(shots:Shot[],duration:number,beat:number,grid:readonly number[],hits:readonly number[]):Part[]{
  const rooms=[...new Set(shots.map(s=>s.scene))].map(scene=>{
    const angles=shots.filter(s=>s.scene===scene);
    return {scene,angles,units:1};
  });
  if(!rooms.length||duration<=0)return [];
  const fullGrid=grid.length>1 && grid.at(-1)!>duration-beat*2;
  const beats=fullGrid?grid.length:duration/beat;
  // Reserve at least one shot per room. Use four-bar blocks for full songs
  // and shorter blocks for reels, never a fractional flash at the end.
  const unit=[16,4,1].find(n=>beats>=n*rooms.length)??1;
  const units=Math.max(1,Math.round(beats/unit));
  const hasCoverage=rooms.some(r=>r.angles.length>1);
  const limits=rooms.map(({angles})=>angles.length===1&&hasCoverage?
    Math.max(1,Math.ceil(Math.min(32,2*angles[0].duration/beat)/unit)):Infinity);
  for(let i=rooms.length;i<units;i++){
    let best=0,priority=-1;
    for(const [j,r] of rooms.entries()){
      if(r.units>=limits[j])continue;
      const score=r.angles.length/(r.units+.5);
      if(score>priority){best=j;priority=score;}
    }
    rooms[best].units++;
  }
  const parts:Part[]=[];
  // Leave room for a short final phrase in each room under the score limit.
  const phrase=Math.max(32/unit,Math.ceil(units/Math.max(1,512-rooms.length)));
  let cursor=0,start=0;
  for(const {scene,units:count} of rooms){
    let left=count;
    while(left>0&&cursor<units){
      const size=Math.min(phrase,left);
      cursor+=size;
      left-=size;
      const index=cursor*unit;
      const end=cursor>=units?duration:Math.min(duration,grid[index]??index*beat);
      if(end<=start+Math.min(.02,beat/10))continue;
      parts.push({name:'Part '+(parts.length+1),start,end,scene,strong:false,locked:false});
      start=end;
    }
  }
  if(!parts.length)return [{name:'Song',start:0,end:duration,scene:rooms[0].scene,strong:false,locked:false}];
  parts.at(-1)!.end=duration;
  // Relative density within this track, measured before any effect. An
  // even track stays even. Stronger passages use the preset's faster pace.
  const sorted=hits.slice().sort((a,b)=>a-b);
  let k=0;
  const rates=parts.map(p=>{
    const from=k;
    while(k<sorted.length&&sorted[k]<p.end)k++;
    return (k-from)*beat/(p.end-p.start);
  });
  const median=rates.slice().sort((a,b)=>a-b)[Math.floor((rates.length-1)/2)];
  parts.forEach((p,i)=>p.strong=rates[i]>Math.max(.2,median*1.12));
  return parts;
}

// Check that each measured attack reaches an output draw, even if the
// previous draw was in the same 24fps tick. Compare to GPU uniforms.
export function scoreAttacks(rows,lanes,end){
  return lanes.map(({lane,id,hits},i)=>{
    let next=0,superseded=0,silent=0,late=0;
    const ms=[];
    for(const [k,at] of hits.entries()){
      if(at+1/24>=end)break;
      while(next<rows.length&&rows[next].time+1e-6<at)next++;
      const r=rows[next];
      if(!r||r.time+1e-6>=hits[k+1]){superseded++;continue;}
      if(!(r.gpu[i]>0))silent++;
      const delay=1000*(r.submitTime-at);
      ms.push(delay);
      if(delay>1000/24)late++;
    }
    ms.sort((a,b)=>a-b);
    return {lane,id,attacks:ms.length+superseded,superseded,silent,late,p95:ms[Math.ceil(ms.length*.95)-1],max:ms.at(-1)};
  });
}

if(import.meta.main){
  // Offline re-scoring of an earlier Live Stage run with its saved song.
  const {compileMusic,driveLane}=await import('../src/lib/modules/musicDrive.ts');
  const [observations,reference=observations,seconds]=Bun.argv.slice(2);
  const {result}=await Bun.file(observations).json();
  const {workflow,lanes:captured}=await Bun.file(reference).json();
  const bank=workflow&&compileMusic(workflow.signals.timing);
  const lanes=captured??workflow.output.inserts.map(fx=>{
    const lane=driveLane(bank,fx);
    return {id:fx.id,lane,hits:bank.get(lane).hits.map(h=>h.time)};
  });
  console.log(JSON.stringify(scoreAttacks(result,lanes,Number(seconds)||result.at(-1).time)));
}

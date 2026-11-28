interface AccentChannel {
  name: string;
  onsets: readonly number[];
  notes?: readonly {time:number;velocity:number}[];
}

/** Choose accents ahead of playback, retaining the original performed timestamps.
 * A weak early note must not consume the hold before a stronger nearby attack.
 * Velocity is normalized per part; phrase entrances and agreement across selected
 * parts increase salience without moving an offbeat note onto the beat grid.
 */
export function musicalAccentCues(channels:readonly AccentChannel[],holdSeconds:number,bankChanges:readonly number[]=[] ) {
  const hold=Math.max(.001,holdSeconds);
  const candidates=channels.flatMap(channel=>{
    const notes=channel.notes??[];
    const maximum=Math.max(1,...notes.map(n=>n.velocity));
    return channel.onsets.map((time,index)=>{
      const velocity=notes.filter(n=>Math.abs(n.time-time)<=.025)
        .reduce((value,n)=>Math.max(value,n.velocity/maximum),0);
      const gap=index?time-channel.onsets[index-1]:hold*2;
      return {time,part:channel.name,strength:(velocity||.5)+.5*Math.min(1,gap/(hold*2))};
    });
  }).filter(c=>Number.isFinite(c.time)&&c.time>=0).sort((a,b)=>a.time-b.time);
  const clusters:typeof candidates=[];
  for(let i=0;i<candidates.length;){
    const start=candidates[i].time,group:typeof candidates=[];
    while(i<candidates.length&&candidates[i].time-start<=.025)group.push(candidates[i++]);
    const strongest=group.reduce((a,b)=>b.strength>a.strength?b:a);
    clusters.push({...strongest,strength:strongest.strength+.5*(new Set(group.map(c=>c.part)).size-1)});
  }
  const chosen:typeof candidates=[];
  for(const candidate of [...clusters].sort((a,b)=>b.strength-a.strength||a.time-b.time)){
    // The scheduled bank change already changes the picture at its authored
    // musical boundary. Do not create a second flash immediately around it.
    if(bankChanges.some(at=>Math.abs(at-candidate.time)<hold-1e-8))continue;
    if(chosen.every(other=>Math.abs(other.time-candidate.time)>=hold-1e-8))chosen.push(candidate);
  }
  return chosen.sort((a,b)=>a.time-b.time).map(({time})=>({time}));
}

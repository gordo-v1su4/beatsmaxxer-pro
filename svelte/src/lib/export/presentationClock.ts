/** Relate recorder elapsed time to the song actually presented during a take. */
export class PresentationClock {
  private points:{capture:number;output:number}[]=[];
  add(capture:number,output:number){
    if(!Number.isFinite(capture)||!Number.isFinite(output))throw new Error('Invalid export presentation clock');
    const last=this.points.at(-1);
    if(last&&(capture<last.capture||output<last.output-.001))throw new Error('Export presentation clock moved backwards');
    const point={capture,output:Math.max(last?.output??0,output)};
    if(last?.capture===capture)this.points[this.points.length-1]=point;
    else this.points.push(point);
  }
  map(capture:number){
    const points=this.points;
    if(!points.length)throw new Error('Export presentation clock is missing');
    if(capture<=points[0].capture)return points[0].output;
    let low=0,high=points.length-1;
    while(low<high){const mid=Math.ceil((low+high)/2);if(points[mid].capture<=capture)low=mid;else high=mid-1;}
    const point=points[low],next=points[low+1];
    return next?point.output+(capture-point.capture)/(next.capture-point.capture)*(next.output-point.output)
      :point.output+capture-point.capture;
  }
}

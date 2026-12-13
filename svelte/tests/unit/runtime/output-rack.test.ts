import {describe,expect,it} from 'vitest';
import {activeInserts,fromPreset,outputIds,outputLooks,parseOutput} from '$lib/modules/outputRack';

describe('program effect inserts',()=>{
  it('starts dry for workflows saved before output FX',()=>{
    expect(parseOutput()).toEqual({inserts:[],bypass:false});
  });
  it('validates all presets and preserves stage order, source scope and repeats',()=>{
    const presets=outputIds.flatMap(id=>outputLooks[id].presets.map((_,i)=>fromPreset(id,i)));
    expect(presets).toHaveLength(24);
    for(const item of presets)expect(parseOutput({inserts:[item],bypass:false}).inserts[0]).toEqual(item);
    const a=fromPreset('rush'), b={...fromPreset('flare'),slot:3}, c=fromPreset('rush',2);
    const rack=parseOutput({inserts:[a,b,c,{...a,enabled:false},{...a,mix:0},{...a,amount:0}],bypass:false});
    expect(activeInserts(rack,3)).toEqual([a,b,c]);
    expect(activeInserts(rack,4)).toEqual([a,c]);
    expect(activeInserts({...rack,bypass:true},3)).toEqual([]);
  });
  it('rejects invalid stages before restoring a workflow',()=>{
    const a=fromPreset('facet');
    for(const patch of [{amount:NaN},{mix:105},{beat:-1},{slot:12},{preset:4},{id:'missing'}]){
      expect(()=>parseOutput({inserts:[{...a,...patch} as typeof a],bypass:false})).toThrow();
    }
    expect(()=>parseOutput({inserts:Array(7).fill(a),bypass:false})).toThrow();
  });
});

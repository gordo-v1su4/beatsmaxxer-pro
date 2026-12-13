import {describe,expect,it} from 'vitest';
import {activeInserts,fromPreset,outputIds,outputLooks,parseOutput,insertPack,outputChains} from '$lib/modules/outputRack';

describe('program effect inserts',()=>{
  it('starts dry for workflows saved before output FX',()=>{
    expect(parseOutput()).toEqual({inserts:[],bypass:false});
  });
  it('validates all presets and preserves stage order, source scope and repeats',()=>{
    const presets=outputIds.flatMap(id=>outputLooks[id].presets.map((_,i)=>fromPreset(id,i)));
    expect(presets).toHaveLength(60);
    expect(new Set(outputIds.flatMap(id=>outputLooks[id].presets.map(p=>p[0]))).size).toBe(presets.length);
    for(const item of presets)expect(parseOutput({inserts:[item],bypass:false}).inserts[0]).toEqual(item);
    const a=fromPreset('rush'), b={...fromPreset('flare'),slot:3}, c=fromPreset('rush',2);
    const rack=parseOutput({inserts:[a,b,c,{...a,enabled:false},{...a,mix:0},{...a,amount:0}],bypass:false});
    expect(activeInserts(rack,3)).toEqual([a,b,c]);
    expect(activeInserts(rack,4)).toEqual([a,c]);
    expect(activeInserts({...rack,bypass:true},3)).toEqual([]);
  });
  it('restores the new inserts in musical order, including per-deck bypass',()=>{
    const inserts=[fromPreset('ripple'),{...fromPreset('sweep',3),slot:7},fromPreset('stretch',2)];
    const rack=parseOutput(JSON.parse(JSON.stringify({inserts,bypass:false})));
    expect(activeInserts(rack,7)).toEqual(inserts);
    expect(activeInserts(rack,0)).toEqual([inserts[0],inserts[2]]);
    expect(activeInserts({...rack,bypass:true},7)).toEqual([]);
  });
  it('expands musical chains into independent editable inserts',()=>{
    const packs=outputChains.map(c=>insertPack('chain:'+c.id));
    expect(packs[0].map(i=>i.id)).toEqual(['ripple','sweep','stretch']);
    expect(new Set(packs.flat().map(i=>i.id))).toEqual(new Set(outputIds));
    for(const inserts of packs){
      expect(inserts).toHaveLength(3);
      expect(inserts.every(i=>i.drive==='auto'&&i.beat===100)).toBe(true);
      expect(parseOutput({inserts,bypass:false}).inserts).toEqual(inserts);
    }
    packs[0][0].mix=0;
    expect(insertPack('chain:stage')[0].mix).toBeGreaterThan(0);
    expect(insertPack('ripple')).toEqual([fromPreset('ripple')]);
    expect(insertPack('__proto__')).toEqual([]);
  });
  it('rejects invalid stages before restoring a workflow',()=>{
    const a=fromPreset('facet');
    for(const patch of [{amount:NaN},{mix:105},{beat:-1},{drive:'fft:unknown'},{drive:32},{shape:'free-run'},{slot:12},{preset:4},{id:'missing'}]){
      expect(()=>parseOutput({inserts:[{...a,...patch} as typeof a],bypass:false})).toThrow();
    }
    expect(()=>parseOutput({inserts:Array(7).fill(a),bypass:false})).toThrow();
  });
});

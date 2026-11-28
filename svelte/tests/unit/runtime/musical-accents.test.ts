import {describe,it,expect} from 'vitest';
import {musicalAccentCues} from '$lib/runtime/pgm/musicalAccents';
describe('musical accent choice',()=>{
  it('reserves the hold around a scheduled bank cut instead of flashing twice',()=>{
    const cues=musicalAccentCues([{name:'synth',onsets:[39.8,40.807,41.17,41.52]}],.48,[40.82]);
    expect(cues.some(c=>Math.abs(c.time-40.82)<.48)).toBe(false);
    expect(cues).toContainEqual({time:41.52});
  });
  it('retains a stronger between-beat attack instead of spending the hold on an earlier weak note',()=>{
    const cues=musicalAccentCues([{name:'bass',onsets:[1,1.2],notes:[{time:1,velocity:10},{time:1.2,velocity:100}]}],.48);
    expect(cues).toEqual([{time:1.2}]);
  });
  it('favors agreement across parts and keeps the one-beat minimum spacing',()=>{
    const cues=musicalAccentCues([
      {name:'vocals',onsets:[1,1.3,2.1]},
      {name:'bass',onsets:[1.31]},
      {name:'synth',onsets:[1.32]}
    ],.48);
    expect(cues[0].time).toBeGreaterThanOrEqual(1.3);
    expect(cues.at(-1)).toEqual({time:2.1});
    expect(cues.slice(1).every((c,i)=>c.time-cues[i].time>=.48)).toBe(true);
  });
});

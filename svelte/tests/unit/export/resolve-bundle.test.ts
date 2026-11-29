import {expect,test,vi} from 'vitest';
import {unzipSync,strFromU8} from 'fflate';
vi.mock('$lib/export/timelineAudio',()=>({timelineAudio:async()=>new Blob(['song PCM'])}));
import {resolveBundle} from '$lib/export/resolveBundle';

const asset={id:'r1',name:'source.mp4',width:1280,height:720,fps:24,duration:1,start:0};
const video={assets:new Map([['source',asset]]),frames:[{at:0,duration:1/24,source:'r1',seconds:0}],width:1280,height:720} as any;
test('Resolve bundle delivers the actual MP4 reference with matching instructions',async()=>{
  const reference=new Blob(['MP4 reference'],{type:'video/mp4'});
  const result=await resolveBundle(reference,video,24,new AbortController().signal);
  const files=unzipSync(new Uint8Array(await result.arrayBuffer()));
  expect(strFromU8(files['reference.mp4'])).toBe('MP4 reference');
  expect(files['reference.webm']).toBeUndefined();
  expect(strFromU8(files['README.txt'])).toContain('reference.mp4');
});
test('Resolve bundle refuses to disguise WebM as an MP4 reference',async()=>{
  await expect(resolveBundle(new Blob(['WebM'],{type:'video/webm'}),video,24,new AbortController().signal))
    .rejects.toThrow('finalized as MP4');
});

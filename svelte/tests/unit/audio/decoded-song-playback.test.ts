import {afterEach,expect,test,vi} from 'vitest';
import {get} from 'svelte/store';
import {AudioEngine} from '$lib/audio/AudioEngine';
import {viewMode} from '$lib/stores/rackUi';
import {audioTimeline} from '$lib/transport';

const engines:AudioEngine[]=[];
const previous=get(viewMode);
afterEach(async()=>{for(const engine of engines.splice(0))await engine.dispose();viewMode.set(previous);});

test('prepared neutral playback owns one source across seek and restores the media route on pitch change',async()=>{
  viewMode.set('perform');
  const sources:Array<{connect:ReturnType<typeof vi.fn>;disconnect:ReturnType<typeof vi.fn>;start:ReturnType<typeof vi.fn>;stop:ReturnType<typeof vi.fn>}> = [];
  const context={state:'running',currentTime:4,sampleRate:48000,resume:vi.fn(async()=>{}),close:vi.fn(async()=>{}),
    createBufferSource:vi.fn(()=>{const source={connect:vi.fn(),disconnect:vi.fn(),start:vi.fn(),stop:vi.fn()};sources.push(source);return source;})};
  const media={currentTime:1.25,duration:120,loop:true,playbackRate:1,play:vi.fn(async()=>{}),pause:vi.fn(),load:vi.fn()};
  const mediaSource={connect:vi.fn(),disconnect:vi.fn()},gain={disconnect:vi.fn()};
  const engine=new AudioEngine();engines.push(engine);
  audioTimeline.bindContext(context);
  Object.assign(engine,{ctx:context,mediaElement:media,mediaSource,gainNode:gain,decodedSong:{duration:120},
    _usingUploadedTrack:true,_loadedUploadName:'song.wav',ensureContext:vi.fn(async()=>{})});
  await engine.start();
  expect(sources).toHaveLength(1);
  expect(sources[0].start).toHaveBeenCalledWith(4,1.25);
  engine.seek(8);
  expect(sources[0].stop).toHaveBeenCalledOnce();
  expect(sources[1].start).toHaveBeenCalledWith(4,8);
  engine.setPitch(1);
  expect(sources[1].stop).toHaveBeenCalledOnce();
  expect(mediaSource.connect).toHaveBeenLastCalledWith(gain);
  engine.setPitch(0);
  expect(sources).toHaveLength(3);
  engine.stop();
  expect(sources[2].stop).toHaveBeenCalledOnce();
  expect(engine.getState().playing).toBe(false);
});

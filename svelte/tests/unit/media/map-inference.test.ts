import {afterEach,expect,test,vi} from 'vitest';
import {createInference} from '$lib/media/maps/mapInference';

afterEach(()=>vi.unstubAllGlobals());

test('preparation does not download a model without WebGPU',async()=>{
  const download=vi.fn();
  vi.stubGlobal('navigator',{});
  vi.stubGlobal('fetch',download);
  await expect(createInference('depth')).rejects.toThrow(/WebGPU/);
  expect(download).not.toHaveBeenCalled();
});

test('a damaged cache entry is evicted and a bad replacement never reaches inference or the cache',async()=>{
  const cache={
    match:async()=>new Response('corrupt model'),
    delete:vi.fn(),
    put:vi.fn()
  };
  // An exact-length replacement still has to match MODNet's pinned digest.
  const download=vi.fn(async()=>new Response(new Uint8Array(12_984_781)));
  vi.stubGlobal('navigator',{gpu:{}});
  vi.stubGlobal('caches',{open:async()=>cache});
  vi.stubGlobal('fetch',download);
  await expect(createInference('person')).rejects.toThrow(/integrity/);
  expect(cache.delete).toHaveBeenCalledOnce();
  expect(download).toHaveBeenCalledWith(
    expect.stringMatching(/^https:\/\/huggingface\.co\/Xenova\/modnet\/resolve\/[a-f0-9]{40}\/onnx\//),
    expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer'})
  );
  expect(cache.put).not.toHaveBeenCalled();
});

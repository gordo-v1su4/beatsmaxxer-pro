import {describe,expect,it,vi} from 'vitest';
import {OutputPass} from '$lib/rendering/webgpu/OutputPass';

describe('live output shader warmup',()=>{
  it('compiles the shared insert pipeline asynchronously without allocating video-sized targets',async()=>{
    const device={
      createShaderModule:vi.fn(()=>({})),createSampler:vi.fn(()=>({})),
      createRenderPipeline:vi.fn(),createRenderPipelineAsync:vi.fn(async()=>({})),
      createTexture:vi.fn(),createBuffer:vi.fn()
    };
    const pass=await OutputPass.prepare(device as unknown as GPUDevice,'bgra8unorm');
    expect(device.createShaderModule).toHaveBeenCalledTimes(1);
    expect(device.createRenderPipelineAsync).toHaveBeenCalledWith(expect.objectContaining({
      label:'Program inserts',fragment:expect.objectContaining({targets:[{format:'bgra8unorm'}]})
    }));
    expect(device.createRenderPipeline).not.toHaveBeenCalled();
    expect(device.createTexture).not.toHaveBeenCalled();
    expect(device.createBuffer).not.toHaveBeenCalled();
    pass.dispose();
  });
});

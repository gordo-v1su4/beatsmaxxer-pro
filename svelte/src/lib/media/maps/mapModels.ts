// Apache-2.0 fp16 checkpoints. Both exports accept float32 RGB tensors.
// Keep the revision and checksum together so cached weights cannot drift.
export const models={
  depth:{
    revision:1, label:'Depth Anything V2 Small',width:252,height:140,size:49_642_442,
    url:'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx',
    sha256:'2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04',
    mean:[.485,.456,.406],std:[.229,.224,.225]
  },
  person:{
    revision:2, label:'MODNet',width:1280,height:736,size:12_984_781,
    url:'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_fp16.onnx',
    sha256:'25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6',
    mean:[.5,.5,.5],std:[.5,.5,.5]
  }
} as const;

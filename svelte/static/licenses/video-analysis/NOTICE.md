# Optional local video analysis

Beatsmaxxer runs [ONNX Runtime Web 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1/js/web) in a worker with the WebGPU backend. Copyright Microsoft Corporation. See [MIT license](./LICENSE.txt) and [third party notices](https://github.com/microsoft/onnxruntime/blob/v1.31.1/ThirdPartyNotices.txt).

The following unmodified model files are fetched from Hugging Face on the first requested pass. The application verifies the size and SHA-256 of each download and stores a local copy where browser policy allows. Source video and map data stay on the device.

- **Person / Background** uses [MODNet](https://github.com/ZHKKKe/MODNet) by Zhanghan Ke, Jiayu Sun, Kaican Li, Qiong Yan and Rynson W. H. Lau. [Xenova MODNet FP16 ONNX](https://huggingface.co/Xenova/modnet/tree/fa2fa546052fba4c08921230a26cc69a333fca12/onnx) is an Apache 2.0 model. See [MODNet — Real-Time Trimap-Free Portrait Matting via Objective Decomposition](https://arxiv.org/abs/2011.11961).
- **Depth near / far** uses [Depth Anything V2 Small](https://github.com/DepthAnything/Depth-Anything-V2) by Lihe Yang, Bingyi Kang, Zilong Huang, Zhen Zhao, Xiaogang Xu, Jiashi Feng and Hengshuang Zhao. [Small FP16 ONNX](https://huggingface.co/onnx-community/depth-anything-v2-small/tree/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx) is the Apache 2.0 model. See [Depth Anything V2](https://arxiv.org/abs/2406.09414).

Both model licenses are [Apache 2.0](./Apache-2.0.txt).

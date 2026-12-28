/// <reference lib="webworker" />
// Runs SlimSAM (Segment Anything) in a web worker, so the map never freezes.
import { AutoProcessor, RawImage, SamModel, Tensor, env } from '@huggingface/transformers'
import { loadUnet, segment, setWasmPaths } from './unet'

env.allowLocalModels = false
// onnxruntime loads its WASM at runtime. transformers.js picks jsDelivr, which now answers 403 for
// onnxruntime-web, so take the same version from unpkg (or VITE_ORT_WASM_PATH, with a trailing /).
const ortWasm = env.backends.onnx.wasm
const ORT_WASM = import.meta.env.VITE_ORT_WASM_PATH || `https://unpkg.com/onnxruntime-web@${__ORT_VERSION__}/dist/`
if (ortWasm) ortWasm.wasmPaths = ORT_WASM
setWasmPaths(ORT_WASM)

type Req =
  | { id: number; type: 'encode'; model: string; gpuDtype?: 'fp32' | 'fp16'; key: number; width: number; height: number; data: Uint8ClampedArray }
  | { id: number; type: 'decode'; key: number; points: [number, number][]; labels: number[] }
  | { id: number; type: 'segment'; url: string; width: number; height: number; data: Uint8ClampedArray }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let model: any = null
let processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> | null = null
let device = ''
let loaded = ''
// encoded images by key (region id); only the last few are kept
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cache = new Map<number, { inputs: any; embeddings: any }>()
// ~4 MB each (embeddings + sizes, not the pixels): enough for a long Align run and a second run
const KEEP = 40

const post = (m: unknown, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer)

async function load(id: number, MODEL: string, gpuDtype: 'fp32' | 'fp16' = 'fp32') {
  if (model && processor && loaded === MODEL) return
  if (loaded !== MODEL) {
    model = null
    processor = null
    cache.clear()
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const progress = (p: any) => {
    if (p.status === 'progress' && p.total) post({ id, type: 'progress', file: p.file, loaded: p.loaded, total: p.total })
  }
  const gpu = 'gpu' in navigator && (await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null))
  try {
    if (!gpu) throw new Error('no webgpu')
    model = await SamModel.from_pretrained(MODEL, { device: 'webgpu', dtype: gpuDtype, progress_callback: progress })
    device = 'webgpu'
  } catch {
    model = await SamModel.from_pretrained(MODEL, { device: 'wasm', dtype: 'q8', progress_callback: progress })
    device = 'wasm'
  }
  processor = await AutoProcessor.from_pretrained(MODEL, { progress_callback: progress })
  loaded = MODEL
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const r = e.data
  try {
    if (r.type === 'segment') {
      const dev = await loadUnet(r.url, (loaded, total) => post({ id: r.id, type: 'progress', file: r.url, loaded, total }))
      const t0 = performance.now()
      const water = await segment(r.data, r.width, r.height)
      post({ id: r.id, type: 'done', water, width: r.width, height: r.height, device: `${dev} · U-Net`, ms: Math.round(performance.now() - t0) }, [water.buffer])
      return
    }
    if (r.type === 'encode') {
      await load(r.id, r.model, r.gpuDtype)
      const t0 = performance.now()
      const image = new RawImage(r.data, r.width, r.height, 4).rgb()
      const inputs = await processor!(image)
      const embeddings = await model!.get_image_embeddings(inputs)
      cache.delete(r.key)
      // keep only the sizes of the inputs: the pixel tensor is big and decode does not need it
      cache.set(r.key, { inputs: { original_sizes: inputs.original_sizes, reshaped_input_sizes: inputs.reshaped_input_sizes }, embeddings })
      while (cache.size > KEEP) cache.delete(cache.keys().next().value!)
      post({ id: r.id, type: 'done', device: `${device} · ${loaded.split('/')[1]}`, ms: Math.round(performance.now() - t0) })
    } else {
      const hit = cache.get(r.key)
      if (!hit) throw new Error(`image ${r.key} not encoded`)
      const { inputs, embeddings } = hit
      const [rh, rw] = inputs.reshaped_input_sizes[0] as [number, number]
      const [oh, ow] = inputs.original_sizes[0] as [number, number]
      // points come in original image pixels; the model wants them in the resized image
      const pts = r.points.flatMap(([x, y]) => [(x / ow) * rw, (y / oh) * rh])
      const input_points = new Tensor('float32', pts, [1, 1, r.points.length, 2])
      const input_labels = new Tensor('int64', r.labels.map((l) => BigInt(l)), [1, 1, r.points.length])
      const out = await model!({ ...embeddings, input_points, input_labels })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const masks: any[] = await (processor as any).post_process_masks(out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes)
      // every candidate mask goes back: the page picks one with the image colours
      const scores = Array.from(out.iou_scores.data as Float32Array)
      const all = new Uint8Array(masks[0].data as Uint8Array)
      post({ id: r.id, type: 'done', masks: all, count: scores.length, width: ow, height: oh, scores }, [all.buffer])
    }
  } catch (err) {
    post({ id: r.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

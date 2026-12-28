// Land/water U-Net (ONNX) for the worker: whole image at once, in overlapping 1024 px windows.
// Input: RGB 0-1 with ImageNet mean/std, sides multiple of 32. Output logits: > 0 = land.
import * as ort from 'onnxruntime-web/webgpu'

const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
const WIN = 1024
const OVERLAP = 128

let session: ort.InferenceSession | null = null
let loaded = ''
let device = ''

export function setWasmPaths(path: string) {
  ort.env.wasm.wasmPaths = path
}

export async function loadUnet(url: string, progress?: (loaded: number, total: number) => void) {
  if (session && loaded === url) return device
  const res = await fetch(url)
  if (!res.ok) throw new Error(`model ${url}: HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body!.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    if (total) progress?.(got, total)
  }
  const bytes = new Uint8Array(got)
  let o = 0
  for (const p of parts) (bytes.set(p, o), (o += p.length))
  const gpu = 'gpu' in navigator && (await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null))
  try {
    if (!gpu) throw new Error('no webgpu')
    session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] })
    device = 'webgpu'
  } catch {
    session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] })
    device = 'wasm'
  }
  loaded = url
  return device
}

/** Window starts along one side: cover [0, n) with windows of `win`, overlapping by about OVERLAP. */
export function starts(n: number, win: number): number[] {
  if (n <= win) return [0]
  const out: number[] = []
  for (let s = 0; s + win < n; s += win - OVERLAP) out.push(s)
  out.push(n - win)
  return out
}

/** One window to a padded CHW tensor (edge pixels repeated up to a multiple of 32). */
function windowTensor(rgba: Uint8ClampedArray, W: number, x0: number, y0: number, w: number, h: number) {
  const pw = Math.ceil(w / 32) * 32
  const ph = Math.ceil(h / 32) * 32
  const plane = pw * ph
  const data = new Float32Array(3 * plane)
  for (let y = 0; y < ph; y++) {
    const sy = y0 + Math.min(y, h - 1)
    for (let x = 0; x < pw; x++) {
      const i = (sy * W + x0 + Math.min(x, w - 1)) * 4
      const o = y * pw + x
      for (let c = 0; c < 3; c++) data[c * plane + o] = (rgba[i + c] / 255 - MEAN[c]) / STD[c]
    }
  }
  return { tensor: new ort.Tensor('float32', data, [1, 3, ph, pw]), pw }
}

/** Water mask (1 = water) for the whole image. Overlapping windows are averaged. */
export async function segment(rgba: Uint8ClampedArray, W: number, H: number): Promise<Uint8Array> {
  if (!session) throw new Error('model not loaded')
  const sum = new Float32Array(W * H)
  const cnt = new Uint8Array(W * H)
  const xs = starts(W, WIN)
  const ys = starts(H, WIN)
  for (const y0 of ys)
    for (const x0 of xs) {
      const w = Math.min(WIN, W - x0)
      const h = Math.min(WIN, H - y0)
      const { tensor, pw } = windowTensor(rgba, W, x0, y0, w, h)
      const out = await session.run({ image: tensor })
      const logits = out.logits.data as Float32Array
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y0 + y) * W + x0 + x
          sum[i] += logits[y * pw + x]
          cnt[i]++
        }
      tensor.dispose()
      out.logits.dispose()
    }
  const water = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) water[i] = sum[i] / cnt[i] > 0 ? 0 : 1
  return water
}

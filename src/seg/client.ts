// Talks to the model worker with promises.
import { getModel, modelUrl } from '../models'
import { pickMask } from './geom'

type Progress = (loaded: number, total: number, file: string) => void

let worker: Worker | null = null
let next = 1
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; progress?: Progress }>()

/**
 * The editor imports this plugin from another origin, and a browser does not start a worker from
 * another origin. A same-origin blob that imports the worker file works (the server sends CORS).
 * The url goes in a variable so Vite does not try to bundle it: worker.js is its own entry.
 */
function workerUrl() {
  const here = import.meta.url
  return new URL(import.meta.env.DEV ? 'worker.ts' : 'worker.js', here).href
}

function get(): Worker {
  if (worker) return worker
  const blob = new Blob([`import ${JSON.stringify(workerUrl())}`], { type: 'text/javascript' })
  worker = new Worker(URL.createObjectURL(blob), { type: 'module' })
  worker.onmessage = (e) => {
    const m = e.data
    const p = pending.get(m.id)
    if (!p) return
    if (m.type === 'progress') return p.progress?.(m.loaded, m.total, m.file)
    pending.delete(m.id)
    if (m.type === 'error') p.reject(new Error(m.message))
    else p.resolve(m)
  }
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'worker failed to start'))
    pending.clear()
  }
  return worker
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = [], progress?: Progress): Promise<T> {
  const id = next++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject, progress })
    get().postMessage({ ...msg, id }, transfer)
  })
}

/** Load the model (first time) and compute the embeddings of this image. */
export function encode(key: number, img: ImageData, progress?: Progress) {
  const m = getModel()
  const data = new Uint8ClampedArray(img.data)
  return call<{ device: string; ms: number }>(
    { type: 'encode', model: m.id, gpuDtype: m.gpuDtype, key, width: img.width, height: img.height, data },
    [data.buffer],
    progress,
  )
}

/** Masks for points (image pixels); label 1 = inside (water), 0 = outside (land). */
export interface Decoded {
  /** `count` masks of width*height, one after the other */
  masks: Uint8Array
  count: number
  width: number
  height: number
  scores: number[]
}

export function decodeAll(key: number, points: [number, number][], labels: number[]) {
  return call<Decoded>({ type: 'decode', key, points, labels })
}

/** One mask: the one whose inside has the colour of the water seeds (else the best score). */
export async function decode(
  key: number,
  points: [number, number][],
  labels: number[],
  img?: { data: ArrayLike<number>; width: number; height: number },
  seeds: [number, number][] = [],
) {
  const d = await decodeAll(key, points, labels)
  let best = 0
  if (img && seeds.length) best = pickMask(d.masks, d.count, d.width, d.height, d.scores, img, seeds)
  else for (let i = 1; i < d.count; i++) if (d.scores[i] > d.scores[best]) best = i
  const size = d.width * d.height
  return { mask: d.masks.subarray(best * size, (best + 1) * size), width: d.width, height: d.height, score: d.scores[best] }
}

/** Kind 'unet': water mask (1 = water) of the whole image, no prompts. */
export function segmentAll(img: ImageData, progress?: Progress) {
  const m = getModel()
  const data = new Uint8ClampedArray(img.data)
  return call<{ water: Uint8Array; width: number; height: number; device: string; ms: number }>(
    { type: 'segment', url: modelUrl(m), width: img.width, height: img.height, data },
    [data.buffer],
    progress,
  )
}

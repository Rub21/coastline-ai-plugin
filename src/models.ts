// Models to try. Add yours here.
//  - kind 'sam': a Hugging Face id (transformers.js / ONNX). Needs clicks on water and land.
//  - kind 'unet': an ONNX file that gives land/water for the whole image at once (no clicks).
export interface ModelInfo {
  id: string
  label: string
  kind: 'sam' | 'unet'
  /** WebGPU precision; the big ones in fp16 to halve the download */
  gpuDtype?: 'fp32' | 'fp16'
  /** kind 'unet': url of the .onnx file, relative to this plugin */
  url?: string
  /** kind 'unet': ground metres per pixel the model was trained on (the capture zoom aims at this) */
  gsd?: [number, number]
}

export const MODELS: ModelInfo[] = [
  { id: 'Xenova/slimsam-77-uniform', label: 'SlimSAM-77 · fast (~23 MB)', kind: 'sam', gpuDtype: 'fp32' },
  { id: 'Xenova/slimsam-50-uniform', label: 'SlimSAM-50 · better (~49 MB)', kind: 'sam', gpuDtype: 'fp16' },
  { id: 'Xenova/sam-vit-base', label: 'SAM ViT-B · most exact (~180 MB)', kind: 'sam', gpuDtype: 'fp16' },
  {
    id: 'coastline-unet-r34-v2',
    label: 'U-Net ResNet34 coastline v2 · no clicks (~98 MB)',
    kind: 'unet',
    url: import.meta.env.VITE_UNET_V2_URL || '/models/unet_r34_v2.onnx',
    gsd: [0.45, 0.7],
  },
  {
    id: 'coastline-unet-r34',
    label: 'U-Net ResNet34 coastline v1 · no clicks (~98 MB)',
    kind: 'unet',
    url: import.meta.env.VITE_UNET_URL || '/models/unet_r34_scale.onnx',
    gsd: [0.45, 0.7],
  },
]

const KEY = 'coastline-ai:model'

export function getModel(): ModelInfo {
  let id: string | null = null
  try {
    id = localStorage.getItem(KEY)
  } catch {
    /* storage blocked */
  }
  return MODELS.find((m) => m.id === id) ?? MODELS[0]
}

export function setModel(id: string) {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* storage blocked */
  }
}

/** Absolute url of a model file: relative to the plugin's own origin, not the editor's. */
export function modelUrl(m: ModelInfo): string {
  return new URL(m.url!, import.meta.url).href
}

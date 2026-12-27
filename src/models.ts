// Models to try. Add yours here: a Hugging Face id (transformers.js / ONNX) of the same kind.
export interface ModelInfo {
  id: string
  label: string
  kind: 'sam'
  /** WebGPU precision; the big ones in fp16 to halve the download */
  gpuDtype?: 'fp32' | 'fp16'
}

export const MODELS: ModelInfo[] = [
  { id: 'Xenova/slimsam-77-uniform', label: 'SlimSAM-77 · fast (~23 MB)', kind: 'sam', gpuDtype: 'fp32' },
  { id: 'Xenova/slimsam-50-uniform', label: 'SlimSAM-50 · better (~49 MB)', kind: 'sam', gpuDtype: 'fp16' },
  { id: 'Xenova/sam-vit-base', label: 'SAM ViT-B · most exact (~180 MB)', kind: 'sam', gpuDtype: 'fp16' },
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

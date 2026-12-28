// Detect mode: capture the view, encode it, then each click on water (shift = land) updates the
// coastline preview. Enter adds the lines as ways, Escape cancels.
import type { GeoJSONSource } from 'maplibre-gl'
import type { EditorApi, LonLat } from './api'
import { getModel, type ModelInfo } from './models'
import { captureBBox, captureView, toLonLat, toPx, type Capture } from './seg/capture'
import { decode, encode, segmentAll } from './seg/client'
import { bigWaterSeeds, cleanMask, coastLines, expandPrompt, type Pt } from './seg/geom'

/** Ground metres per pixel of a Web Mercator image at zoom z and latitude lat. */
export function gsdAt(lat: number, z: number) {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** z)
}

/** Coarsest zoom whose pixel is at most `maxGsd` metres (a smaller image is faster, and the model was fine up to ~1 m). */
export function zoomForGsd(lat: number, maxGsd: number, maxZoom: number) {
  let z = 10
  while (z < maxZoom && gsdAt(lat, z) > maxGsd) z++
  return z
}

const SRC = 'coastline-ai-preview'
const KEY = 1

export type Status = 'idle' | 'capturing' | 'encoding' | 'ready' | 'decoding' | 'error'

interface Point {
  lngLat: LonLat
  water: boolean
}

export class Detect {
  status: Status = 'idle'
  message = ''
  points: Point[] = []
  redoStack: Point[] = []
  lines: LonLat[][] = []
  private cap: Capture | null = null
  private run = 0
  private listeners = new Set<() => void>()

  constructor(private api: EditorApi) {}

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private set(status: Status, message = '') {
    this.status = status
    this.message = message
    this.listeners.forEach((f) => f())
  }

  async start() {
    const m = getModel()
    if (m.kind === 'unet') return this.startUnet(m)
    const run = ++this.run
    this.clear()
    try {
      this.set('capturing', 'reading the satellite image…')
      const cap = await captureView(this.api.map, this.api.imagery())
      if (run !== this.run) return
      this.set('encoding', `encoding image z${cap.z} (${cap.width}×${cap.height})…`)
      const r = await encode(KEY, cap.image, (loaded, total, file) =>
        this.set('encoding', `downloading ${file.split('/').pop()} ${Math.round((loaded / total) * 100)}%`),
      )
      if (run !== this.run) return
      this.cap = cap
      this.api.setMode({
        id: 'coastline-ai:detect',
        onClick: (e) => (this.addPoint({ lngLat: e.lngLat, water: !e.shift }), true),
        onKey: (e) => {
          if (e.key === 'Escape') return this.cancel(), true
          if (e.key === 'Enter') return this.accept(), true
          return false
        },
        undo: () => this.undo(),
        redo: () => this.redo(),
      })
      this.set('ready', `${r.device} · ${r.ms} ms. Click on water, shift+click on land`)
    } catch (e) {
      if (run === this.run) this.fail(e)
    }
  }

  /**
   * Kind 'unet': no clicks. Capture the view at a zoom close to the training resolution, segment it
   * in one go, and show the coastline. Enter adds it, Escape cancels.
   */
  private async startUnet(m: ModelInfo) {
    const run = ++this.run
    this.clear()
    try {
      const b = this.api.map.getBounds()
      const lat = (b.getNorth() + b.getSouth()) / 2
      const im = this.api.imagery()
      const [, maxGsd] = m.gsd ?? [0.45, 1.0]
      const z = zoomForGsd(lat, maxGsd * 0.9, im.maxzoom)
      this.set('capturing', `reading the satellite image at z${z}…`)
      const cap = await captureBBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], z, im, 4096)
      if (run !== this.run) return
      const gsd = gsdAt(lat, cap.z)
      if (gsd > maxGsd * 1.3) throw new Error(`the view is too big for U-Net (${gsd.toFixed(2)} m/px at z${cap.z}): zoom in`)
      this.set('encoding', `U-Net on ${cap.width}×${cap.height} px, ${gsd.toFixed(2)} m/px…`)
      const r = await segmentAll(cap.image, (loaded, total) =>
        this.set('encoding', `downloading the U-Net ${Math.round((loaded / total) * 100)}%`),
      )
      if (run !== this.run) return
      const minHole = Math.max(150, Math.round(r.width * r.height * 0.0006))
      // keep only big water (the sea): the model can see roofs or shadows inland as water
      const mask = cleanMask(r.water, r.width, r.height, bigWaterSeeds(r.water, r.width, r.height), minHole)
      this.cap = cap
      this.lines = coastLines(mask, r.width, r.height, 1.5, 40).map((l) => l.map((p) => toLonLat(cap, p)))
      this.draw()
      this.api.setMode({
        id: 'coastline-ai:detect',
        onClick: () => true,
        onKey: (e) => {
          if (e.key === 'Escape') return this.cancel(), true
          if (e.key === 'Enter') return this.accept(), true
          return false
        },
      })
      this.set('ready', `${r.device} · ${r.ms} ms · ${gsd.toFixed(2)} m/px. ${this.lines.length} line(s). Enter to add, Esc to cancel`)
    } catch (e) {
      if (run === this.run) this.fail(e)
    }
  }

  private addPoint(p: Point) {
    this.points = [...this.points, p]
    this.redoStack = []
    void this.update()
  }

  undo() {
    const p = this.points.at(-1)
    if (!p) return false
    this.points = this.points.slice(0, -1)
    this.redoStack.push(p)
    void this.update()
    return true
  }

  redo() {
    const p = this.redoStack.pop()
    if (!p) return false
    this.points = [...this.points, p]
    void this.update()
    return true
  }

  private async update() {
    const cap = this.cap
    if (!cap) return
    const run = ++this.run
    const points = this.points
    this.draw()
    if (!points.some((p) => p.water)) {
      this.lines = []
      this.draw()
      return this.set('ready', 'Click on water, shift+click on land')
    }
    this.set('decoding', 'finding the coast…')
    try {
      // each water click brings context: nearby same-colour points (water) and different ones (land)
      const userPx = points.map((p) => toPx(cap, p.lngLat[0], p.lngLat[1]))
      const px: Pt[] = [...userPx]
      const labels = points.map((p) => (p.water ? 1 : 0))
      points.forEach((p, i) => {
        if (!p.water) return
        const ex = expandPrompt(cap.image, userPx[i])
        for (const q of ex.water) (px.push(q), labels.push(1))
        for (const q of ex.land) (px.push(q), labels.push(0))
      })
      const seeds = userPx.filter((_, i) => points[i].water)
      let r
      try {
        r = await decode(KEY, px, labels, cap.image, seeds)
      } catch (e) {
        // the worker keeps only the last images: encode this one again
        if (!(e instanceof Error) || !e.message.includes('not encoded')) throw e
        await encode(KEY, cap.image)
        r = await decode(KEY, px, labels, cap.image, seeds)
      }
      if (run !== this.run) return
      const minHole = Math.max(150, Math.round(r.width * r.height * 0.0006))
      const mask = cleanMask(r.mask, r.width, r.height, seeds, minHole)
      this.lines = coastLines(mask, r.width, r.height, 1.5, 40).map((l) => l.map((p) => toLonLat(cap, p)))
      this.draw()
      this.set('ready', `${this.lines.length} line(s), score ${r.score.toFixed(2)}. Enter to add, Esc to cancel`)
    } catch (e) {
      if (run === this.run) this.fail(e)
    }
  }

  accept() {
    if (!this.lines.length) return
    const im = this.api.imagery()
    const source = im.source || im.name || 'satellite imagery'
    for (const line of this.lines) this.api.addWay(line, { natural: 'coastline', source })
    this.api.notify(`added ${this.lines.length} coastline way(s)`)
    this.cancel()
  }

  cancel() {
    this.run++
    this.clear()
    this.api.setMode(null)
    this.set('idle')
  }

  private clear() {
    this.cap = null
    this.points = []
    this.redoStack = []
    this.lines = []
    this.draw()
  }

  private fail(e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    this.api.setMode(null)
    this.set('error', msg)
    this.api.notify(msg, 'error')
  }

  /** Preview: the lines and the clicked points. */
  private draw() {
    const map = this.api.map
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        ...this.lines.map((c): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } })),
        ...this.points.map((p): GeoJSON.Feature => ({ type: 'Feature', properties: { water: p.water }, geometry: { type: 'Point', coordinates: p.lngLat } })),
      ],
    }
    const src = map.getSource(SRC) as GeoJSONSource | undefined
    if (src) return src.setData(data)
    if (!data.features.length) return
    map.addSource(SRC, { type: 'geojson', data })
    map.addLayer({ id: `${SRC}-line`, type: 'line', source: SRC, filter: ['==', '$type', 'LineString'], paint: { 'line-color': '#ff00aa', 'line-width': 2.5 } })
    map.addLayer({
      id: `${SRC}-point`,
      type: 'circle',
      source: SRC,
      filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': ['case', ['get', 'water'], '#1e90ff', '#d2691e'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
    })
  }

  dispose() {
    this.cancel()
    const map = this.api.map
    for (const id of [`${SRC}-point`, `${SRC}-line`]) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SRC)) map.removeSource(SRC)
  }
}

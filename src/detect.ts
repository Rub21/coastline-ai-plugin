// Detect mode: capture the view, encode it, then each click on water (shift = land) updates the
// coastline preview. Enter adds the lines as ways, Escape cancels.
import type { GeoJSONSource } from 'maplibre-gl'
import type { EditorApi, LonLat } from './api'
import { captureView, toLonLat, toPx, type Capture } from './seg/capture'
import { decode, encode } from './seg/client'
import { cleanMask, coastLines, expandPrompt, type Pt } from './seg/geom'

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

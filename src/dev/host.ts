// A small fake editor to run the plugin without the OHM coastline editor.
// It implements the same EditorApi, so it is also an example for the real host.
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { API_VERSION, type EditorApi, type Imagery, type LonLat, type Mode, type Plugin } from '../api'

const ESRI: Imagery = {
  id: 'esri',
  name: 'Esri World Imagery',
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  maxzoom: 19,
  attribution: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  source: 'Esri World Imagery',
}

const map = new maplibregl.Map({
  container: 'map',
  center: [-77.15, -12.06],
  zoom: 15,
  hash: true,
  style: {
    version: 8,
    sources: { sat: { type: 'raster', tiles: ESRI.tiles, tileSize: 256, maxzoom: ESRI.maxzoom, attribution: ESRI.attribution } },
    layers: [{ id: 'sat', type: 'raster', source: 'sat' }],
  },
})

const log = (m: string) => (document.getElementById('log')!.textContent = `${m}\n${document.getElementById('log')!.textContent}`)

// ways added by the plugin
const ways: GeoJSON.Feature[] = []
let nextId = -1
let mode: Mode | null = null

const api: EditorApi = {
  apiVersion: API_VERSION,
  map,
  imagery: () => ESRI,
  addPanel(p) {
    const box = document.createElement('section')
    box.innerHTML = `<h3>${p.title}</h3>`
    const body = document.createElement('div')
    box.append(body)
    document.getElementById('panels')!.append(box)
    p.render(body)
  },
  setMode(m) {
    mode = m
    map.getCanvas().style.cursor = m ? 'crosshair' : ''
  },
  addWay(coords: LonLat[], tags) {
    const id = nextId--
    ways.push({ type: 'Feature', id: -id, properties: tags, geometry: { type: 'LineString', coordinates: coords } })
    ;(map.getSource('ways') as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features: ways })
    log(`way ${id}: ${coords.length} nodes ${JSON.stringify(tags)}`)
    return id
  },
  notify: (m, kind) => log(`${kind === 'error' ? '✗' : '•'} ${m}`),
}

map.on('click', (e) => {
  mode?.onClick?.({ lngLat: [e.lngLat.lng, e.lngLat.lat], shift: e.originalEvent.shiftKey })
})
window.addEventListener('keydown', (e) => {
  if (!mode) return
  const z = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z'
  const used = z ? (e.shiftKey ? mode.redo?.() : mode.undo?.()) : mode.onKey?.(e)
  if (used) e.preventDefault()
})

map.on('load', async () => {
  map.addSource('ways', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'ways', type: 'line', source: 'ways', paint: { 'line-color': '#00e5ff', 'line-width': 2 } })
  // ?plugin=<url> loads a built plugin, else the source one
  const url = new URLSearchParams(location.search).get('plugin')
  const mod: { default: Plugin } = url ? await import(/* @vite-ignore */ url) : await import('../index')
  if (mod.default.apiVersion !== API_VERSION) return log(`plugin api ${mod.default.apiVersion}, host api ${API_VERSION}`)
  await mod.default.activate(api)
  log(`loaded ${mod.default.name} ${mod.default.version}`)
})

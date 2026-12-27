// Water mask from the Sentinel-2 bands, for the AI tools when the Sentinel imagery is picked.
// Water reflects almost no infrared. Two indexes, both high on water:
//   NDWI  = (green - nir)  / (green + nir)   10 m, sharp edge, but roofs and roads look like water
//   MNDWI = (green - swir) / (green + swir)  SWIR is 20 m, but it keeps the city on the land side
// A pixel is water when MNDWI > 0 and NDWI > -0.1: the city is out, and the 10 m bands set the edge.
//
// The scenes come from the Element84 Earth Search STAC (Sentinel-2 L2A, cloud optimized GeoTIFFs
// on AWS). Both allow browser requests (CORS). Only the window around the area is read.
import { fromUrl, type GeoTIFF } from 'geotiff'
import { toLonLat, type Capture } from './capture'

const STAC = 'https://earth-search.aws.element84.com/v1/search'

export interface Scene {
  id: string
  date: string
  cloud: number
  green: string
  nir: string
  swir: string
  epsg: number
}

// ---- UTM (WGS84), enough for the scene grid

const A = 6378137
const F = 1 / 298.257223563
const E2 = F * (2 - F)
const EP2 = E2 / (1 - E2)
const K0 = 0.9996

/** lon/lat to UTM easting/northing of a zone. */
export function utm(lon: number, lat: number, zone: number, south: boolean): [number, number] {
  const phi = (lat * Math.PI) / 180
  const lam = ((lon - ((zone - 1) * 6 - 180 + 3)) * Math.PI) / 180
  const sin = Math.sin(phi), cos = Math.cos(phi), tan = Math.tan(phi)
  const n = A / Math.sqrt(1 - E2 * sin * sin)
  const t = tan * tan
  const c = EP2 * cos * cos
  const a = cos * lam
  const e4 = E2 * E2, e6 = e4 * E2
  const m =
    A *
    ((1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi))
  const x = K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * EP2) * a ** 5) / 120) + 500000
  let y = K0 * (m + n * tan * ((a * a) / 2 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * EP2) * a ** 6) / 720))
  if (south) y += 10000000
  return [x, y]
}

// ---- scenes

const sceneCache = new Map<string, Promise<Scene | null>>()

/** The clearest Sentinel-2 L2A scene of the year that covers the box. */
export function findScene(bbox: [number, number, number, number], year: number): Promise<Scene | null> {
  const key = `${year}:${bbox.map((v) => v.toFixed(2)).join(',')}`
  let p = sceneCache.get(key)
  if (!p) {
    p = (async () => {
      const res = await fetch(STAC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collections: ['sentinel-2-l2a'],
          bbox,
          datetime: `${year}-01-01T00:00:00Z/${year}-12-31T23:59:59Z`,
          query: { 'eo:cloud_cover': { lt: 30 } },
          sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
          limit: 20,
        }),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) throw new Error(`Sentinel search: status ${res.status}`)
      type Feat = { id: string; bbox: number[]; properties: Record<string, unknown>; assets: Record<string, { href: string }> }
      const feats = ((await res.json()) as { features: Feat[] }).features
      // the whole box inside one scene (a scene is one 110 km MGRS tile)
      const covers = (x: Feat) => x.bbox[0] <= bbox[0] && x.bbox[1] <= bbox[1] && x.bbox[2] >= bbox[2] && x.bbox[3] >= bbox[3] && !!x.assets.green && !!x.assets.nir && !!x.assets.swir16
      // a tile can be cut by the edge of the satellite pass: prefer the full ones
      const full = (x: Feat) => Number(x.properties['s2:nodata_pixel_percentage'] ?? 0) < 5
      const f = feats.find((x) => covers(x) && full(x)) ?? feats.find(covers)
      if (!f) return null
      return {
        id: f.id,
        date: String(f.properties.datetime ?? '').slice(0, 10),
        cloud: Number(f.properties['eo:cloud_cover'] ?? 0),
        green: f.assets.green.href,
        nir: f.assets.nir.href,
        swir: f.assets.swir16.href,
        epsg: Number(String(f.properties['proj:epsg'] ?? f.properties['proj:code'] ?? '').replace('EPSG:', '')),
      }
    })().catch((e) => {
      sceneCache.delete(key)
      throw e
    })
    sceneCache.set(key, p)
  }
  return p
}

const tiffs = new Map<string, Promise<GeoTIFF>>()
const openTiff = (url: string) => {
  let t = tiffs.get(url)
  if (!t) {
    t = fromUrl(url)
    tiffs.set(url, t)
  }
  return t
}

interface Band {
  data: ArrayLike<number>
  w: number
  h: number
  /** UTM of the top left corner of the window, and the pixel size */
  x0: number
  y0: number
  res: number
}

async function readBand(url: string, box: [number, number, number, number]): Promise<Band> {
  const tiff = await openTiff(url)
  const img = await tiff.getImage()
  const [ox, oy] = img.getOrigin()
  const [rx] = img.getResolution()
  const res = Math.abs(rx)
  const c0 = Math.max(0, Math.floor((box[0] - ox) / res))
  const c1 = Math.min(img.getWidth(), Math.ceil((box[2] - ox) / res))
  const r0 = Math.max(0, Math.floor((oy - box[3]) / res))
  const r1 = Math.min(img.getHeight(), Math.ceil((oy - box[1]) / res))
  if (c1 <= c0 || r1 <= r0) throw new Error('the area is outside the Sentinel scene')
  const rasters = await img.readRasters({ window: [c0, r0, c1, r1], samples: [0] })
  return { data: rasters[0] as ArrayLike<number>, w: c1 - c0, h: r1 - r0, x0: ox + c0 * res, y0: oy - r0 * res, res }
}

export interface WaterMask {
  /** 1 water, 0 land, same size as the capture */
  mask: Uint8Array
  scene: Scene
  threshold: number
}

/** NDWI water mask on the pixel grid of a capture (a picture of the map at zoom z). */
export async function sentinelWaterMask(cap: Capture, year: number): Promise<WaterMask> {
  const corners = [toLonLat(cap, [0, 0]), toLonLat(cap, [cap.width, 0]), toLonLat(cap, [cap.width, cap.height]), toLonLat(cap, [0, cap.height])]
  const lons = corners.map((p) => p[0]), lats = corners.map((p) => p[1])
  const bbox: [number, number, number, number] = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]
  const scene = await findScene(bbox, year)
  if (!scene) throw new Error(`no clear Sentinel-2 scene of ${year} covers this area`)
  const zone = scene.epsg % 100
  const south = Math.floor(scene.epsg / 100) === 327
  if (!zone || (Math.floor(scene.epsg / 100) !== 326 && !south)) throw new Error(`Sentinel scene in EPSG:${scene.epsg}, not UTM`)
  const u = corners.map(([lon, lat]) => utm(lon, lat, zone, south))
  const pad = 30
  const box: [number, number, number, number] = [
    Math.min(...u.map((p) => p[0])) - pad,
    Math.min(...u.map((p) => p[1])) - pad,
    Math.max(...u.map((p) => p[0])) + pad,
    Math.max(...u.map((p) => p[1])) + pad,
  ]
  const [g, n, sw] = await Promise.all([readBand(scene.green, box), readBand(scene.nir, box), readBand(scene.swir, box)])
  // water index on the 10 m grid; SWIR (20 m) is read at the same place, bilinear
  const swirAt = (X: number, Y: number) => {
    const c = (X - sw.x0) / sw.res - 0.5, r = (sw.y0 - Y) / sw.res - 0.5
    const c0 = Math.max(0, Math.min(sw.w - 2, Math.floor(c))), r0 = Math.max(0, Math.min(sw.h - 2, Math.floor(r)))
    const dc = Math.min(1, Math.max(0, c - c0)), dr = Math.min(1, Math.max(0, r - r0))
    const v = (i: number, j: number) => sw.data[j * sw.w + i]
    return (v(c0, r0) * (1 - dc) + v(c0 + 1, r0) * dc) * (1 - dr) + (v(c0, r0 + 1) * (1 - dc) + v(c0 + 1, r0 + 1) * dc) * dr
  }
  // one value per 10 m pixel: > 0 is water (the smaller of the two margins, so both must agree)
  const nd = new Float32Array(g.w * g.h)
  for (let j = 0; j < g.h; j++)
    for (let i = 0; i < g.w; i++) {
      const k = j * g.w + i
      const gr = g.data[k], ni = n.data[k]
      const s1 = swirAt(g.x0 + (i + 0.5) * g.res, g.y0 - (j + 0.5) * g.res)
      if (!(gr + ni > 0) || !(gr + s1 > 0)) {
        nd[k] = NaN
        continue
      }
      const ndwi = (gr - ni) / (gr + ni)
      const mndwi = (gr - s1) / (gr + s1)
      nd[k] = Math.min(mndwi, ndwi + 0.1)
    }
  const threshold = 0
  // sample it on the capture grid; UTM is close to linear inside a capture, so it is
  // computed every STEP pixels and interpolated
  const STEP = 16
  const gw = Math.ceil(cap.width / STEP) + 1, gh = Math.ceil(cap.height / STEP) + 1
  const ux = new Float64Array(gw * gh), uy = new Float64Array(gw * gh)
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const [lon, lat] = toLonLat(cap, [i * STEP, j * STEP])
      const [x, y] = utm(lon, lat, zone, south)
      ux[j * gw + i] = x
      uy[j * gw + i] = y
    }
  const val = (c: number, r: number) => {
    const ci = Math.min(g.w - 1, Math.max(0, c)), ri = Math.min(g.h - 1, Math.max(0, r))
    return nd[ri * g.w + ci]
  }
  const mask = new Uint8Array(cap.width * cap.height)
  for (let y = 0; y < cap.height; y++) {
    const j = Math.floor(y / STEP), fy = (y - j * STEP) / STEP
    for (let x = 0; x < cap.width; x++) {
      const i = Math.floor(x / STEP), fx = (x - i * STEP) / STEP
      const k = j * gw + i
      const X = (ux[k] * (1 - fx) + ux[k + 1] * fx) * (1 - fy) + (ux[k + gw] * (1 - fx) + ux[k + gw + 1] * fx) * fy
      const Y = (uy[k] * (1 - fx) + uy[k + 1] * fx) * (1 - fy) + (uy[k + gw] * (1 - fx) + uy[k + gw + 1] * fx) * fy
      // pixel centers, bilinear
      const c = (X - g.x0) / g.res - 0.5, r = (g.y0 - Y) / g.res - 0.5
      const c0 = Math.floor(c), r0 = Math.floor(r), dc = c - c0, dr = r - r0
      const v =
        (val(c0, r0) * (1 - dc) + val(c0 + 1, r0) * dc) * (1 - dr) + (val(c0, r0 + 1) * (1 - dc) + val(c0 + 1, r0 + 1) * dc) * dr
      mask[y * cap.width + x] = v > threshold ? 1 : 0
    }
  }
  return { mask, scene, threshold }
}

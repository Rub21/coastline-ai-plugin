import type { Map as MlMap } from 'maplibre-gl'
import { tileUrl } from './tiles'
import type { Imagery } from '../api'
import { TILE, latToPx, lonToPx, pxToLonLat, type Pt } from './geom'

/** A satellite image of the current view, made from the raw tiles (no map overlays on it). */
export interface Capture {
  image: ImageData
  z: number
  /** global pixel of the top left corner at zoom z */
  x0: number
  y0: number
  width: number
  height: number
}

const MAX_SIDE = 1400

export async function captureView(map: MlMap, im: Imagery): Promise<Capture> {
  const b = map.getBounds()
  return captureBBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], Math.round(map.getZoom()), im)
}

/**
 * Satellite image of a lon/lat box, at zoom `z` or lower so it is at most `maxSide` px.
 * Some imagery (old Wayback dates, rural areas) has no tiles at high zoom: then it tries the next
 * zoom down, up to 4 levels.
 */
export async function captureBBox(bbox: [number, number, number, number], zWanted: number, im: Imagery, maxSide = MAX_SIDE): Promise<Capture> {
  if (im.traceable === false) throw new Error(`${im.name} can not be traced (OSM data is ODbL, OHM is CC0): pick satellite imagery in the layers menu`)
  let z = Math.min(im.maxzoom, zWanted)
  let lastErr: unknown = null
  for (let tries = 0; tries < 5 && z >= 3; tries++, z--) {
    try {
      return await captureAt(bbox, z, im, maxSide)
    } catch (e) {
      lastErr = e
    }
  }
  throw new Error(`no satellite tiles for this area (${im.name}): ${lastErr instanceof Error ? lastErr.message : String(lastErr)}. Try another imagery or a lower detail`)
}

async function captureAt(bbox: [number, number, number, number], zMax: number, im: Imagery, maxSide: number): Promise<Capture> {
  const [west, south, east, north] = bbox
  let z = zMax
  let x0 = 0, y0 = 0, w = 0, h = 0
  for (;;) {
    x0 = Math.floor(lonToPx(west, z))
    y0 = Math.floor(latToPx(north, z))
    w = Math.max(1, Math.ceil(lonToPx(east, z)) - x0)
    h = Math.max(1, Math.ceil(latToPx(south, z)) - y0)
    if ((w <= maxSide && h <= maxSide) || z <= 3) break
    z--
  }
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')!
  const jobs: Promise<void>[] = []
  for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + h - 1) / TILE); ty++)
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + w - 1) / TILE); tx++) {
      const url = tileUrl(im.tiles[(tx + ty) % im.tiles.length], z, tx, ty)
      jobs.push(
        fetch(url)
          .catch(() => {
            throw new Error(`tile ${z}/${tx}/${ty} not available`)
          })
          .then((r) => {
            if (!r.ok) throw new Error(`tile ${z}/${tx}/${ty}: HTTP ${r.status}`)
            return r.blob()
          })
          .then((blob) => createImageBitmap(blob))
          .then((bmp) => ctx.drawImage(bmp, tx * TILE - x0, ty * TILE - y0)),
      )
    }
  await Promise.all(jobs)
  return { image: ctx.getImageData(0, 0, w, h), z, x0, y0, width: w, height: h }
}

export function toLonLat(c: Capture, [x, y]: Pt): Pt {
  return pxToLonLat(c.x0 + x, c.y0 + y, c.z)
}
export function toPx(c: Capture, lon: number, lat: number): Pt {
  return [lonToPx(lon, c.z) - c.x0, latToPx(lat, c.z) - c.y0]
}
/** Corners for a maplibre image source: TL, TR, BR, BL. */
export function corners(c: Capture): [Pt, Pt, Pt, Pt] {
  return [toLonLat(c, [0, 0]), toLonLat(c, [c.width, 0]), toLonLat(c, [c.width, c.height]), toLonLat(c, [0, c.height])]
}

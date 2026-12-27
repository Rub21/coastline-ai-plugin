// Tile url helpers (same as the editor's map/imagery.ts).

export function quadkey(x: number, y: number, z: number) {
  let q = ''
  for (let i = z; i > 0; i--) {
    const mask = 1 << (i - 1)
    q += String((x & mask ? 1 : 0) + (y & mask ? 2 : 0))
  }
  return q
}

/** EPSG:3857 box of a tile: minx,miny,maxx,maxy (for WMS {bbox-epsg-3857}). */
export function tileBbox(z: number, x: number, y: number) {
  const R = 20037508.342789244
  const size = (2 * R) / 2 ** z
  return [-R + x * size, R - (y + 1) * size, -R + (x + 1) * size, R - y * size].join(',')
}

/** Url of one tile from a template. */
export function tileUrl(tpl: string, z: number, x: number, y: number) {
  return tpl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{quadkey}', quadkey(x, y, z))
    .replace('{bbox-epsg-3857}', tileBbox(z, x, y))
}

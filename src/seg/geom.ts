// Pure helpers for coast detection: web mercator pixels and mask -> coastline polylines.

export type Pt = [number, number]

export const TILE = 256

export function lonToPx(lon: number, z: number) {
  return ((lon + 180) / 360) * TILE * 2 ** z
}
export function latToPx(lat: number, z: number) {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z
}
export function pxToLonLat(x: number, y: number, z: number): Pt {
  const n = TILE * 2 ** z
  const lon = (x / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
  return [lon, lat]
}

/**
 * Boundary of the `1` region of a mask (marching squares over pixel centers), as polylines in
 * pixel coordinates. Every line has the `1` side (water) on its right on the map, so it follows
 * the OSM coastline rule (land on the left). Lines stop at the image border: the border is not a coast.
 */
export function maskToLines(mask: ArrayLike<number>, w: number, h: number): Pt[][] {
  const at = (x: number, y: number) => (mask[y * w + x] ? 1 : 0)
  // segments as [ax, ay, bx, by] in doubled coords (so every point is an integer)
  const segs: number[] = []
  // edge midpoints of cell (x, y), doubled: T, R, B, L. `wp` is a point on the water side.
  const add = (x: number, y: number, e1: number, e2: number, wp: Pt) => {
    const mid = (e: number): Pt =>
      e === 0 ? [2 * x + 1, 2 * y] : e === 1 ? [2 * x + 2, 2 * y + 1] : e === 2 ? [2 * x + 1, 2 * y + 2] : [2 * x, 2 * y + 1]
    let a = mid(e1)
    let b = mid(e2)
    const mx = (a[0] + b[0]) / 2
    const my = (a[1] + b[1]) / 2
    // right of the direction on screen (y down) is also right on the map
    const nx = -(b[1] - a[1])
    const ny = b[0] - a[0]
    if ((wp[0] - mx) * nx + (wp[1] - my) * ny < 0) [a, b] = [b, a]
    segs.push(a[0], a[1], b[0], b[1])
  }
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const tl = at(x, y)
      const tr = at(x + 1, y)
      const br = at(x + 1, y + 1)
      const bl = at(x, y + 1)
      const c = tl * 8 + tr * 4 + br * 2 + bl
      if (c === 0 || c === 15) continue
      // doubled corner coords
      const TL: Pt = [2 * x, 2 * y]
      const TR: Pt = [2 * x + 2, 2 * y]
      const BR: Pt = [2 * x + 2, 2 * y + 2]
      const BL: Pt = [2 * x, 2 * y + 2]
      // a segment that cuts off one corner: the water side is that corner if it is water, else away from it
      const corner = (k: Pt, isWater: number, e1: number, e2: number) =>
        add(x, y, e1, e2, isWater ? k : [2 * (2 * x + 1) - k[0], 2 * (2 * y + 1) - k[1]])
      const T = 0, R = 1, B = 2, L = 3
      switch (c) {
        case 1: case 14: corner(BL, bl, L, B); break
        case 2: case 13: corner(BR, br, B, R); break
        case 4: case 11: corner(TR, tr, T, R); break
        case 7: case 8: corner(TL, tl, L, T); break
        case 3: case 12: add(x, y, L, R, bl ? [2 * x + 1, 2 * y + 2] : [2 * x + 1, 2 * y]); break
        case 6: case 9: add(x, y, T, B, tr ? [2 * x + 2, 2 * y + 1] : [2 * x, 2 * y + 1]); break
        case 5: corner(TL, 0, L, T); corner(BR, 0, B, R); break
        case 10: corner(TR, 0, T, R); corner(BL, 0, L, B); break
      }
    }
  }
  return chain(segs).map((line) => line.map(([x, y]) => [x / 2 + 0.5, y / 2 + 0.5] as Pt))
}

/** Join oriented segments end to start into polylines (closed rings repeat the first point). */
function chain(segs: number[]): Pt[][] {
  const n = segs.length / 4
  const key = (x: number, y: number) => x * 1_000_003 + y
  const byStart = new Map<number, number>()
  const hasIncoming = new Set<number>()
  for (let i = 0; i < n; i++) {
    byStart.set(key(segs[4 * i], segs[4 * i + 1]), i)
    hasIncoming.add(key(segs[4 * i + 2], segs[4 * i + 3]))
  }
  const used = new Uint8Array(n)
  const out: Pt[][] = []
  const walk = (i: number) => {
    const line: Pt[] = [[segs[4 * i], segs[4 * i + 1]]]
    while (i !== undefined && !used[i]) {
      used[i] = 1
      line.push([segs[4 * i + 2], segs[4 * i + 3]])
      i = byStart.get(key(segs[4 * i + 2], segs[4 * i + 3]))!
    }
    out.push(line)
  }
  // open lines first (they start at the image border), then the closed rings
  for (let i = 0; i < n; i++) if (!used[i] && !hasIncoming.has(key(segs[4 * i], segs[4 * i + 1]))) walk(i)
  for (let i = 0; i < n; i++) if (!used[i]) walk(i)
  return out
}

/** Douglas-Peucker simplification, tolerance in the same units as the points. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  // a closed ring: split it at the farthest point so both halves simplify well
  const closed = pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
  if (closed) {
    let far = 1
    let best = -1
    for (let i = 1; i < pts.length - 1; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2
      if (d > best) [best, far] = [d, i]
    }
    keep[far] = 1
    stack.splice(0, 1, [0, far], [far, pts.length - 1])
  }
  while (stack.length) {
    const [a, b] = stack.pop()!
    let idx = -1
    let max = tol
    const [ax, ay] = pts[a]
    const [bx, by] = pts[b]
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy) || 1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len
      if (d > max) [max, idx] = [d, i]
    }
    if (idx > 0) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

export function lengthPx(pts: Pt[]) {
  let s = 0
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return s
}

/** Mask -> simplified coastline polylines in pixels, without the tiny noise pieces. */
export function coastLines(mask: ArrayLike<number>, w: number, h: number, tolPx = 1.5, minPx = 24): Pt[][] {
  return maskToLines(mask, w, h)
    .flatMap((l) => cutAtBorder(l, w, h))
    .filter((l) => lengthPx(l) >= minPx)
    .map((l) => simplify(l, tolPx))
    .filter((l) => l.length >= 2)
}

/** Remove the parts of a line that run along the image border (the model is unsure there). */
export function cutAtBorder(line: Pt[], w: number, h: number, m = 3): Pt[][] {
  const inside = ([x, y]: Pt) => x > m && y > m && x < w - m && y < h - m
  const out: Pt[][] = []
  let cur: Pt[] = []
  for (const p of line) {
    if (inside(p)) cur.push(p)
    else if (cur.length) {
      out.push(cur)
      cur = []
    }
  }
  if (cur.length) out.push(cur)
  // a closed ring cut nowhere stays closed; a ring cut somewhere may need its two pieces joined
  if (out.length > 1 && inside(line[0]) && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1]) {
    const last = out.pop()!
    out[0] = [...last, ...out[0].slice(1)]
  }
  return out
}

/**
 * Join lines whose ends are close: the end of one to the start of the next (the direction stays,
 * so the land side too), and a line whose end comes back near its start becomes a ring.
 * Detected lines break where two images meet and at the image borders. `tol` is in the units
 * of `dist` (meters for lon/lat with the default).
 */
export function stitchLines(lines: Pt[][], tol: number, dist: (a: Pt, b: Pt) => number = metersLL): Pt[][] {
  const out = lines.filter((l) => l.length >= 2).map((l) => [...l])
  const closed = (l: Pt[]) => l.length > 3 && l[0][0] === l[l.length - 1][0] && l[0][1] === l[l.length - 1][1]
  for (let changed = true; changed; ) {
    changed = false
    let best: { i: number; j: number; d: number } | null = null
    for (let i = 0; i < out.length; i++) {
      if (closed(out[i])) continue
      const end = out[i][out[i].length - 1]
      for (let j = 0; j < out.length; j++) {
        if (closed(out[j])) continue
        const d = dist(end, out[j][0])
        if (d <= tol && (!best || d < best.d)) best = { i, j, d }
      }
    }
    if (!best) break
    const { i, j } = best
    if (i === j) out[i].push(out[i][0]) // its own start: close the ring
    else {
      out[i] = [...out[i], ...out[j]]
      out.splice(j, 1)
    }
    changed = true
  }
  return out
}

function metersLL(a: Pt, b: Pt) {
  const kx = 111320 * Math.cos((a[1] * Math.PI) / 180)
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * 110570)
}

export interface LineRegion {
  z: number
  bbox: [number, number, number, number]
  lines: Pt[][]
}

/** A piece of a region line after merging: `src` is the index of the region line it comes from. */
export interface Piece {
  coords: Pt[]
  src: number
  part: number
}

/**
 * Meters from a point to the nearest segment of some lines (lon/lat, flat near the point), only
 * beside the lines: a point past the first or last node of a line is not near it. So a coarser
 * line goes on up to where the sharper one starts, and the two ends meet instead of leaving a hole.
 */
function distToLinesM(p: Pt, lines: Pt[][]): number {
  const kx = 111320 * Math.cos((p[1] * Math.PI) / 180)
  const ky = 110570
  let best = Infinity
  for (const l of lines)
    for (let i = 1; i < l.length; i++) {
      const ax = (l[i - 1][0] - p[0]) * kx
      const ay = (l[i - 1][1] - p[1]) * ky
      const bx = (l[i][0] - p[0]) * kx
      const by = (l[i][1] - p[1]) * ky
      const dx = bx - ax
      const dy = by - ay
      const raw = -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)
      // past the start of the line or past its end: not beside it
      if ((i === 1 && raw < 0) || (i === l.length - 1 && raw > 1)) continue
      const t = Math.max(0, Math.min(1, raw))
      const d = Math.hypot(ax + t * dx, ay + t * dy)
      if (d < best) best = d
    }
  return best
}

/** Pixels around a sharper region's line where the coarser line counts as the same shore. */
const SAME_SHORE_PX = 30

/**
 * Lines of every region without duplicates: where a sharper region (higher zoom, or a later one)
 * has a line, the lines of the coarser regions are cut out. Only near that line: where the sharper
 * region found no shore (its mask stopped, or the shore was cut at its border), the coarser line
 * stays, so the coast has no hole.
 */
const mergeCache = new WeakMap<LineRegion[], Piece[][]>()
export function mergeRegionPieces(regions: LineRegion[]): Piece[][] {
  // called on each render: the same regions list gives the same result
  let out = mergeCache.get(regions)
  if (!out) mergeCache.set(regions, (out = mergeRegionPiecesNow(regions)))
  return out
}

function mergeRegionPiecesNow(regions: LineRegion[]): Piece[][] {
  return regions.map((r) => {
    const better = regions.filter((o) => o !== r && o.lines.length && (o.z > r.z || (o.z === r.z && regions.indexOf(o) > regions.indexOf(r))))
    const covered = (p: Pt) =>
      better.some((o) => {
        const [x, y] = p
        if (!(x > o.bbox[0] && x < o.bbox[2] && y > o.bbox[1] && y < o.bbox[3])) return false
        const pxM = (156543.03 * Math.cos((y * Math.PI) / 180)) / 2 ** r.z
        return distToLinesM(p, o.lines) <= SAME_SHORE_PX * pxM
      })
    const out: Piece[] = []
    r.lines.forEach((l, src) => {
      if (!better.length) return out.push({ coords: l, src, part: 0 })
      let cur: Pt[] = []
      let part = 0
      const flush = () => {
        if (cur.length >= 2) out.push({ coords: cur, src, part: part++ })
        cur = []
      }
      for (const p of l) {
        if (!covered(p)) cur.push(p)
        else flush()
      }
      flush()
    })
    return out
  })
}

export function mergeRegionLines(regions: LineRegion[]): Pt[][][] {
  return mergeRegionPieces(regions).map((ps) => ps.map((p) => p.coords))
}

export type LineKind = 'coast' | 'island' | 'water' | 'piece'

/**
 * What each detected line (lon/lat) is: the main coast (longest open line, and open lines at least
 * half as long), an island (closed, land inside), a water body (closed, water inside) or a small
 * piece (other open lines: usually the mask leaking into shadows on land).
 */
export function classifyLines(lines: Pt[][]): LineKind[] {
  const len = (l: Pt[]) => {
    let m = 0
    for (let i = 1; i < l.length; i++) {
      const kx = 111320 * Math.cos((l[i][1] * Math.PI) / 180)
      m += Math.hypot((l[i][0] - l[i - 1][0]) * kx, (l[i][1] - l[i - 1][1]) * 110570)
    }
    return m
  }
  const closed = (l: Pt[]) => l.length > 3 && l[0][0] === l[l.length - 1][0] && l[0][1] === l[l.length - 1][1]
  const lengths = lines.map(len)
  const longestOpen = Math.max(0, ...lines.map((l, i) => (closed(l) ? 0 : lengths[i])))
  return lines.map((l, i) => {
    if (closed(l)) {
      // shoelace in lon/lat (y up): counterclockwise = land inside (island), as land is on the left
      let a = 0
      for (let k = 1; k < l.length; k++) a += l[k - 1][0] * l[k][1] - l[k][0] * l[k - 1][1]
      return a > 0 ? 'island' : 'water'
    }
    return lengths[i] >= longestOpen * 0.5 ? 'coast' : 'piece'
  })
}

/**
 * Clean a water mask: keep only the water connected to the clicked water points, and fill land
 * pieces that do not touch the image border and are smaller than `minHole` pixels (rocks, foam,
 * boats). Bigger islands stay.
 */
export function cleanMask(mask: ArrayLike<number>, w: number, h: number, seeds: Pt[], minHole: number): Uint8Array {
  const n = w * h
  const out = new Uint8Array(n)
  const stack: number[] = []
  // 1. water connected to the seeds
  for (const [sx, sy] of seeds) {
    const x = Math.round(sx), y = Math.round(sy)
    if (x < 0 || y < 0 || x >= w || y >= h) continue
    const i = y * w + x
    if (mask[i] && !out[i]) {
      out[i] = 1
      stack.push(i)
    }
  }
  if (!stack.length) {
    for (let i = 0; i < n; i++) out[i] = mask[i] ? 1 : 0
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    const y = (i - x) / w
    if (x > 0 && mask[i - 1] && !out[i - 1]) (out[i - 1] = 1), stack.push(i - 1)
    if (x < w - 1 && mask[i + 1] && !out[i + 1]) (out[i + 1] = 1), stack.push(i + 1)
    if (y > 0 && mask[i - w] && !out[i - w]) (out[i - w] = 1), stack.push(i - w)
    if (y < h - 1 && mask[i + w] && !out[i + w]) (out[i + w] = 1), stack.push(i + w)
  }
  // 2. small land pieces inside the water become water
  const seen = new Uint8Array(n)
  const comp: number[] = []
  for (let start = 0; start < n; start++) {
    if (out[start] || seen[start]) continue
    comp.length = 0
    let border = false
    seen[start] = 1
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      comp.push(i)
      const x = i % w
      const y = (i - x) / w
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]
      for (const j of nb) if (j >= 0 && !out[j] && !seen[j]) (seen[j] = 1), stack.push(j)
    }
    if (!border && comp.length < minHole) for (const i of comp) out[i] = 1
  }
  return out
}

/** Mean RGB of a (2r+1)² window. */
export function meanColor(img: { data: ArrayLike<number>; width: number; height: number }, x: number, y: number, r: number): [number, number, number] {
  let R = 0, G = 0, B = 0, n = 0
  const xi = Math.round(x), yi = Math.round(y)
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const px = xi + dx, py = yi + dy
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
      const k = 4 * (py * img.width + px)
      R += img.data[k]
      G += img.data[k + 1]
      B += img.data[k + 2]
      n++
    }
  return n ? [R / n, G / n, B / n] : [0, 0, 0]
}

const colorDist = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * More context for a click on the water: around it, places with the same colour become extra
 * water points and clearly different places become land points.
 */
export function expandPrompt(
  img: { data: ArrayLike<number>; width: number; height: number },
  p: Pt,
  opts = { radii: [25, 60], dirs: 16, same: 22, different: 70, max: 6 },
): { water: Pt[]; land: Pt[] } {
  const ref = meanColor(img, p[0], p[1], 3)
  const water: Pt[] = []
  const land: Pt[] = []
  for (const r of opts.radii)
    for (let k = 0; k < opts.dirs; k++) {
      const a = (k / opts.dirs) * Math.PI * 2 + (r === opts.radii[0] ? 0 : Math.PI / opts.dirs)
      const q: Pt = [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r]
      if (q[0] < 3 || q[1] < 3 || q[0] >= img.width - 3 || q[1] >= img.height - 3) continue
      const d = colorDist(meanColor(img, q[0], q[1], 2), ref)
      if (d < opts.same && water.length < opts.max) water.push(q)
      else if (d > opts.different && land.length < opts.max) land.push(q)
    }
  return { water, land }
}

/**
 * Pick one of the model's masks: its own score times how much of it has the colour of the
 * clicked water. A mask that leaks onto land (other colours) loses.
 */
export function pickMask(
  masks: Uint8Array,
  count: number,
  w: number,
  h: number,
  scores: ArrayLike<number>,
  img: { data: ArrayLike<number>; width: number; height: number },
  seeds: Pt[],
  tolerance = 45,
): number {
  if (count <= 1 || !seeds.length) return 0
  const refs = seeds.map((s) => meanColor(img, s[0], s[1], 3))
  const size = w * h
  let best = 0
  let bestScore = -Infinity
  for (let m = 0; m < count; m++) {
    let inside = 0
    let alike = 0
    for (let i = 0; i < size; i += 7) {
      if (!masks[m * size + i]) continue
      inside++
      const k = 4 * i
      const c: [number, number, number] = [img.data[k], img.data[k + 1], img.data[k + 2]]
      if (refs.some((r) => colorDist(c, r) < tolerance)) alike++
    }
    if (!inside) continue
    const score = (scores[m] ?? 0) * (alike / inside)
    if (score > bestScore) [bestScore, best] = [score, m]
  }
  return best
}

/** The water mask of one image read, in its own pixels (see seg/capture Capture). */
export interface MaskRegion {
  id: number
  z: number
  /** global pixel of the top left corner at zoom z */
  x0: number
  y0: number
  width: number
  height: number
  mask: ArrayLike<number>
}

/**
 * One coast for all the images read: their water masks are put together on one grid first (where
 * two overlap, the sharper one wins, then the later one), and the lines come out of that single
 * mask. So there are no seams where two images meet. Lines are cut where they run along the edge
 * of the area read (not a coast). Returns the lines in lon/lat and, for each one, the id of the
 * image under its first point.
 */
export function mosaicLines(regions: MaskRegion[], maxSide = 3000, tolPx = 1.5, minPx = 40): { lines: Pt[][]; owner: number[] } {
  if (!regions.length) return { lines: [], owner: [] }
  // priority: sharper first, then the later one
  const order = regions.map((r, i) => ({ r, i })).sort((a, b) => b.r.z - a.r.z || b.i - a.i).map((x) => x.r)
  let z = Math.max(...regions.map((r) => r.z))
  const box = (zz: number) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const r of regions) {
      const s = 2 ** (zz - r.z)
      x0 = Math.min(x0, r.x0 * s)
      y0 = Math.min(y0, r.y0 * s)
      x1 = Math.max(x1, (r.x0 + r.width) * s)
      y1 = Math.max(y1, (r.y0 + r.height) * s)
    }
    return [Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1)]
  }
  let [gx0, gy0, gx1, gy1] = box(z)
  while ((gx1 - gx0 > maxSide || gy1 - gy0 > maxSide) && z > 0) [gx0, gy0, gx1, gy1] = box(--z)
  const W = gx1 - gx0
  const H = gy1 - gy0
  const water = new Uint8Array(W * H)
  const own = new Int32Array(W * H).fill(-1)
  const scale = order.map((r) => 2 ** (r.z - z))
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      for (let k = 0; k < order.length; k++) {
        const r = order[k]
        const rx = Math.floor((gx0 + x + 0.5) * scale[k] - r.x0)
        const ry = Math.floor((gy0 + y + 0.5) * scale[k] - r.y0)
        if (rx < 0 || ry < 0 || rx >= r.width || ry >= r.height) continue
        water[y * W + x] = r.mask[ry * r.width + rx] ? 1 : 0
        own[y * W + x] = r.id
        break
      }
    }
  // a point near a pixel that no image covers (or the grid edge) is on the edge of the area read
  const m = 3
  const covered = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && own[y * W + x] >= 0
  const inside = ([x, y]: Pt) =>
    covered(Math.floor(x - m), Math.floor(y - m)) && covered(Math.floor(x + m), Math.floor(y - m)) &&
    covered(Math.floor(x - m), Math.floor(y + m)) && covered(Math.floor(x + m), Math.floor(y + m))
  const cut = (line: Pt[]): Pt[][] => {
    const out: Pt[][] = []
    let cur: Pt[] = []
    for (const p of line) {
      if (inside(p)) cur.push(p)
      else if (cur.length) (out.push(cur), (cur = []))
    }
    if (cur.length) out.push(cur)
    const closed = line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1]
    if (out.length > 1 && closed && inside(line[0])) {
      const last = out.pop()!
      out[0] = [...last, ...out[0].slice(1)]
    }
    return out
  }
  const px = maskToLines(water, W, H)
    .flatMap(cut)
    .filter((l) => lengthPx(l) >= minPx)
    .map((l) => simplify(l, tolPx))
    .filter((l) => l.length >= 2)
  return {
    lines: px.map((l) => l.map(([x, y]) => pxToLonLat(gx0 + x, gy0 + y, z))),
    owner: px.map(([[x, y]]) => own[Math.min(H - 1, Math.max(0, Math.floor(y))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)))]),
  }
}

/**
 * One seed pixel in each big water region: regions with at least `frac` of the area of the biggest.
 * With cleanMask(mask, w, h, seeds) this keeps the sea and drops smaller "water" blobs a model can
 * see inland (roofs, shadows, parks).
 */
export function bigWaterSeeds(mask: ArrayLike<number>, w: number, h: number, frac = 0.25): Pt[] {
  const n = w * h
  const lab = new Int32Array(n)
  const sizes: number[] = [0]
  const first: number[] = [0]
  const stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (!mask[s] || lab[s]) continue
    const id = sizes.length
    let size = 0
    lab[s] = id
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      size++
      const x = i % w
      if (x > 0 && mask[i - 1] && !lab[i - 1]) (lab[i - 1] = id), stack.push(i - 1)
      if (x < w - 1 && mask[i + 1] && !lab[i + 1]) (lab[i + 1] = id), stack.push(i + 1)
      if (i >= w && mask[i - w] && !lab[i - w]) (lab[i - w] = id), stack.push(i - w)
      if (i + w < n && mask[i + w] && !lab[i + w]) (lab[i + w] = id), stack.push(i + w)
    }
    sizes.push(size)
    first.push(s)
  }
  const max = Math.max(0, ...sizes)
  const seeds: Pt[] = []
  for (let id = 1; id < sizes.length; id++) if (sizes[id] >= frac * max) seeds.push([first[id] % w, Math.floor(first[id] / w)])
  return seeds
}

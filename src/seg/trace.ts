// Trace along a guide: find the water/land edge inside a corridor (pure functions, pixel space).
import type { Pt } from './geom'

/** 1 for pixels within `r` px of the polyline. */
export function corridorMask(guide: Pt[], w: number, h: number, r: number): Uint8Array {
  const out = new Uint8Array(w * h)
  const r2 = r * r
  for (let s = 1; s < guide.length; s++) {
    const [ax, ay] = guide[s - 1]
    const [bx, by] = guide[s]
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r))
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r))
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + r))
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy || 1
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x
        if (out[i]) continue
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2))
        const ex = x - (ax + t * dx)
        const ey = y - (ay + t * dy)
        if (ex * ex + ey * ey <= r2) out[i] = 1
      }
  }
  return out
}

/** Chamfer distance (px) to the nearest edge pixel of a binary mask (pixel whose 4-neighbour differs). */
export function edgeDistance(mask: ArrayLike<number>, w: number, h: number): Float32Array {
  const INF = 1e9
  const d = new Float32Array(w * h).fill(INF)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const v = mask[i] ? 1 : 0
      if ((x > 0 && (mask[i - 1] ? 1 : 0) !== v) || (x < w - 1 && (mask[i + 1] ? 1 : 0) !== v) || (y > 0 && (mask[i - w] ? 1 : 0) !== v) || (y < h - 1 && (mask[i + w] ? 1 : 0) !== v))
        d[i] = 0
    }
  const D = Math.SQRT2
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 1)
      if (y > 0) {
        v = Math.min(v, d[i - w] + 1)
        if (x > 0) v = Math.min(v, d[i - w - 1] + D)
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + D)
      }
      d[i] = v
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      let v = d[i]
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1)
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 1)
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + D)
        if (x > 0) v = Math.min(v, d[i + w - 1] + D)
      }
      d[i] = v
    }
  return d
}

/**
 * Cheapest 8-connected path from `a` to `b` through allowed pixels (Dijkstra).
 * `cost[i]` is the price of stepping onto pixel i. Returns pixel centres, or null.
 */
export function cheapestPath(cost: Float32Array, allowed: Uint8Array, w: number, h: number, a: Pt, b: Pt): Pt[] | null {
  const n = w * h
  const s = Math.round(a[1]) * w + Math.round(a[0])
  const t = Math.round(b[1]) * w + Math.round(b[0])
  if (s < 0 || s >= n || t < 0 || t >= n) return null
  const dist = new Float64Array(n).fill(Infinity)
  const prev = new Int32Array(n).fill(-1)
  const done = new Uint8Array(n)
  // binary heap of [dist, index]
  const hd: number[] = []
  const hi: number[] = []
  const push = (d: number, i: number) => {
    let k = hd.length
    hd.push(d)
    hi.push(i)
    while (k > 0) {
      const p = (k - 1) >> 1
      if (hd[p] <= d) break
      hd[k] = hd[p]
      hi[k] = hi[p]
      k = p
    }
    hd[k] = d
    hi[k] = i
  }
  const pop = (): number => {
    const top = hi[0]
    const ld = hd.pop()!
    const li = hi.pop()!
    if (hd.length) {
      let k = 0
      for (;;) {
        let c = 2 * k + 1
        if (c >= hd.length) break
        if (c + 1 < hd.length && hd[c + 1] < hd[c]) c++
        if (hd[c] >= ld) break
        hd[k] = hd[c]
        hi[k] = hi[c]
        k = c
      }
      hd[k] = ld
      hi[k] = li
    }
    return top
  }
  dist[s] = 0
  push(0, s)
  const DX = [1, -1, 0, 0, 1, 1, -1, -1]
  const DY = [0, 0, 1, -1, 1, -1, 1, -1]
  const DL = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2]
  while (hd.length) {
    const i = pop()
    if (done[i]) continue
    done[i] = 1
    if (i === t) break
    const x = i % w
    const y = (i - x) / w
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k]
      const ny = y + DY[k]
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const j = ny * w + nx
      if (done[j] || (!allowed[j] && j !== t)) continue
      const nd = dist[i] + cost[j] * DL[k]
      if (nd < dist[j]) {
        dist[j] = nd
        prev[j] = i
        push(nd, j)
      }
    }
  }
  if (!done[t]) return null
  const out: Pt[] = []
  for (let i = t; i !== -1; i = prev[i]) {
    const x = i % w
    out.push([x + 0.5, (i - x) / w + 0.5])
  }
  return out.reverse()
}

/** Points along a polyline every `step` px, offset `off` px to its right (negative = left), screen coords. */
export function offsetSamples(line: Pt[], step: number, off: number, max = 12): Pt[] {
  let total = 0
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
  const n = Math.max(1, Math.min(max, Math.floor(total / step)))
  const out: Pt[] = []
  for (let k = 0; k < n; k++) {
    let want = ((k + 0.5) / n) * total
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1]
      const [bx, by] = line[i]
      const L = Math.hypot(bx - ax, by - ay)
      if (want > L) {
        want -= L
        continue
      }
      const t = L ? want / L : 0
      // right of the direction on screen (y down) = right on the map
      const nx = -(by - ay) / (L || 1)
      const ny = (bx - ax) / (L || 1)
      out.push([ax + t * (bx - ax) + nx * off, ay + t * (by - ay) + ny * off])
      break
    }
  }
  return out
}

/** Nearest pixel to `p` (within `r` px) that lies on the water/land edge (edge distance < 1). */
export function snapToEdge(dist: Float32Array, w: number, h: number, p: Pt, r: number): Pt {
  const cx = Math.round(p[0]), cy = Math.round(p[1])
  const R = Math.ceil(r)
  let best: Pt = p
  let bd = Infinity
  for (let y = Math.max(0, cy - R); y <= Math.min(h - 1, cy + R); y++)
    for (let x = Math.max(0, cx - R); x <= Math.min(w - 1, cx + R); x++) {
      if (dist[y * w + x] >= 1) continue
      const d = (x - cx) ** 2 + (y - cy) ** 2
      if (d < bd && d <= r * r) [bd, best] = [d, [x + 0.5, y + 0.5]]
    }
  return best
}

/** Crossing point of segments ab and cd, or null (touching ends do not count). */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r0 = b[0] - a[0], r1 = b[1] - a[1]
  const s0 = d[0] - c[0], s1 = d[1] - c[1]
  const den = r0 * s1 - r1 * s0
  if (Math.abs(den) < 1e-18) return null
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den
  const e = 1e-9
  if (t <= e || t >= 1 - e || u <= e || u >= 1 - e) return null
  return [a[0] + t * r0, a[1] + t * r1]
}

/**
 * Cut the loops out of a line: when segment i crosses a later segment j, everything between
 * them is replaced by the crossing point (the biggest loop first). Works on any items with a
 * position, so kept node ids and new points can be mixed. Ends are never removed.
 */
export function removeLoops<T>(items: T[], at: (t: T) => Pt, make: (p: Pt) => T): T[] {
  let out = [...items]
  for (let guard = 0; guard < 1000; guard++) {
    let cut: { i: number; j: number; p: Pt } | null = null
    for (let i = 0; i < out.length - 1 && !cut; i++) {
      const a = at(out[i]), b = at(out[i + 1])
      for (let j = out.length - 2; j > i + 1; j--) {
        const p = crossing(a, b, at(out[j]), at(out[j + 1]))
        if (p) {
          cut = { i, j, p }
          break
        }
      }
    }
    if (!cut) return out
    out = [...out.slice(0, cut.i + 1), make(cut.p), ...out.slice(cut.j + 1)]
  }
  return out
}

export interface Untangled<T> {
  line: T[]
  /** loops that hold land (counterclockwise, land on the left): separate islands, closed */
  islands: T[][]
  /** loops cut out and dropped */
  dropped: number
}

/**
 * Cut every self crossing out of a line, smallest loop first, so a knot is fixed without
 * losing the big shape around it (a pier, a bay). A loop that goes counterclockwise and is at
 * least `minIslandM2` holds land on the left: with `islands` it becomes its own closed ring
 * instead of being dropped. Ends are never removed.
 */
export function untangle<T>(
  items: T[],
  at: (t: T) => Pt,
  make: (p: Pt) => T,
  opts: { islands?: boolean; minIslandM2?: number } = {},
): Untangled<T> {
  const minArea = opts.minIslandM2 ?? 400
  let out = dedupe([...items], at)
  const islands: T[][] = []
  let dropped = 0
  for (let guard = 0; guard < 2000; guard++) {
    const pts = out.map(at)
    const n = pts.length
    // bounding boxes of the segments, to skip most pairs fast
    const bx = pts.slice(0, -1).map((a, i) => {
      const b = pts[i + 1]
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
    })
    // smallest loop first: segment i meets a later segment j (crossing, touching at a vertex, or
    // the same node twice)
    let cut: { i: number; j: number; p: Pt } | null = null
    for (let i = 0; i < n - 1; i++) {
      const A = bx[i]
      const jMax = cut ? Math.min(n - 2, i + (cut.j - cut.i) - 1) : n - 2
      for (let j = i + 2; j <= jMax; j++) {
        const B = bx[j]
        if (B[0] > A[2] || B[2] < A[0] || B[1] > A[3] || B[3] < A[1]) continue
        const p = meet(pts[i], pts[i + 1], pts[j], pts[j + 1])
        if (!p) continue
        // touching only at the very ends of the line (a closed shape) is not a loop
        if (i === 0 && j === n - 2 && same(p, pts[0]) && same(p, pts[n - 1])) continue
        cut = { i, j, p }
        break
      }
    }
    if (!cut) break
    // reuse an existing point (a node) when the meeting point is one, else a new point
    const atIdx = [cut.i, cut.i + 1, cut.j, cut.j + 1].find((k) => same(pts[k], cut!.p))
    const X = atIdx !== undefined ? out[atIdx] : make(cut.p)
    const loop = dedupe([X, ...out.slice(cut.i + 1, cut.j + 1), X], at)
    if (opts.islands && loop.length >= 4) {
      const ring = loop.map(at)
      const lat0 = (ring[0][1] * Math.PI) / 180
      const kx = 111320 * Math.cos(lat0), ky = 110570
      let a2 = 0
      for (let k = 0; k < ring.length - 1; k++) {
        const p = ring[k], q = ring[k + 1]
        a2 += (p[0] * kx) * (q[1] * ky) - (q[0] * kx) * (p[1] * ky)
      }
      if (a2 / 2 >= minArea) islands.push(loop)
      else dropped++
    } else dropped++
    out = dedupe([...out.slice(0, cut.i + 1), X, ...out.slice(cut.j + 1)], at)
  }
  return { line: out, islands, dropped }
}

const EPS = 1e-10

function same(a: Pt, b: Pt) {
  return Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS
}

/** Drop a point equal to the one before it (keeps the first, a node when there is one). */
function dedupe<T>(items: T[], at: (t: T) => Pt): T[] {
  return items.filter((t, i) => i === 0 || !same(at(t), at(items[i - 1])))
}

/** Where two segments meet: a crossing, or touching (ends included), else null. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  for (const p of [a, b]) for (const q of [c, d]) if (same(p, q)) return p
  const r0 = b[0] - a[0], r1 = b[1] - a[1]
  const s0 = d[0] - c[0], s1 = d[1] - c[1]
  const den = r0 * s1 - r1 * s0
  if (Math.abs(den) < 1e-18) return null
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den
  const e = 1e-9
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null
  // a vertex on the other segment: return that vertex exactly
  if (t < e) return a
  if (t > 1 - e) return b
  if (u < e) return c
  if (u > 1 - e) return d
  return [a[0] + t * r0, a[1] + t * r1]
}

/** Remove spikes: inner points where the line turns back at a very sharp angle
 * (it goes out and comes back the same way). The first and last points stay. */
export function despike(pts: Pt[], minDeg = 25): Pt[] {
  const out = pts.slice()
  const cosMax = Math.cos((minDeg * Math.PI) / 180)
  // cos of the angle at point i; 2 for a repeated point
  const sharp = (i: number) => {
    const [ax, ay] = out[i - 1]
    const [bx, by] = out[i]
    const [cx, cy] = out[i + 1]
    const ux = ax - bx, uy = ay - by
    const vx = cx - bx, vy = cy - by
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
    return !lu || !lv ? 2 : (ux * vx + uy * vy) / (lu * lv)
  }
  // remove the sharpest point first (the tip), then look again
  while (out.length > 2) {
    let best = -1
    let worst = cosMax
    for (let i = 1; i < out.length - 1; i++) {
      const c = sharp(i)
      if (c > worst) [worst, best] = [c, i]
    }
    if (best < 0) break
    out.splice(best, 1)
  }
  return out
}

import { describe, expect, it } from 'vitest'
import { cheapestPath, corridorMask, despike, edgeDistance, offsetSamples, untangle } from './trace'

describe('trace engine', () => {
  it('corridorMask covers pixels near the guide only', () => {
    const m = corridorMask([[0, 5], [20, 5]], 21, 11, 2)
    expect(m[5 * 21 + 10]).toBe(1)
    expect(m[7 * 21 + 10]).toBe(1)
    expect(m[9 * 21 + 10]).toBe(0)
  })

  it('edgeDistance is 0 on the water/land edge and grows away from it', () => {
    const w = 10, h = 10
    const mask = new Uint8Array(w * h).map((_, i) => (Math.floor(i / w) >= 5 ? 1 : 0))
    const d = edgeDistance(mask, w, h)
    expect(d[4 * w + 3]).toBe(0)
    expect(d[5 * w + 3]).toBe(0)
    expect(d[0 * w + 3]).toBe(4)
  })

  it('cheapestPath follows the cheap edge, not the straight line', () => {
    // straight line along row 2 is expensive, row 6 is cheap: the path goes down to row 6
    const w = 30, h = 10
    const cost = new Float32Array(w * h).fill(50)
    for (let x = 0; x < w; x++) cost[6 * w + x] = 1
    const allowed = new Uint8Array(w * h).fill(1)
    const p = cheapestPath(cost, allowed, w, h, [0, 2], [29, 2])!
    expect(p[0]).toEqual([0.5, 2.5])
    expect(p[p.length - 1]).toEqual([29.5, 2.5])
    expect(p.filter(([, y]) => y === 6.5).length).toBeGreaterThan(20)
  })

  it('offsetSamples puts points on the right side of the direction (south when going east)', () => {
    const pts = offsetSamples([[0, 0], [100, 0]], 25, 10)
    expect(pts.length).toBe(4)
    expect(pts.every(([, y]) => y === 10)).toBe(true)
  })
})

describe('removeLoops', () => {
  it('cuts a loop at the crossing and keeps the ends', async () => {
    const { removeLoops } = await import('./trace')
    // goes right, loops up and back down across itself, then continues right
    const line: [number, number][] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, -2], [6, -2]]
    const out = removeLoops(line, (p) => p, (p) => p)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([6, -2])
    expect(out).toEqual([[0, 0], [2, 0], [2, -2], [6, -2]])
  })
  it('leaves a clean line alone', async () => {
    const { removeLoops } = await import('./trace')
    const line: [number, number][] = [[0, 0], [1, 1], [2, 0]]
    expect(removeLoops(line, (p) => p, (p) => p)).toEqual(line)
  })
})

describe('untangle', () => {
  const id = (p: [number, number]) => p
  // about 110 m per 0.001 degree near the equator
  it('cuts a small knot and keeps the big shape around it', () => {
    // goes up a pier and back down, with a small twist near the base
    const line: [number, number][] = [
      [0, 0], [0.001, 0], [0.0012, 0.0002], [0.0008, 0.0002], [0.001, 0.0001], [0.001, 0.003], [0.002, 0.003], [0.002, 0], [0.003, 0],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.dropped).toBe(1)
    expect(r.islands).toHaveLength(0)
    // the pier top is still there
    expect(r.line.some((p) => p[1] === 0.003)).toBe(true)
  })
  it('keeps a counterclockwise loop as an island', () => {
    // walks east, makes a big counterclockwise loop that crosses itself, goes on east
    const line: [number, number][] = [
      [0, 0], [0.002, 0], [0.003, 0.001], [0.002, 0.002], [0.001, 0.001], [0.0015, -0.0005], [0.004, -0.0005],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.islands).toHaveLength(1)
    const ring = r.islands[0]
    expect(ring[0]).toEqual(ring[ring.length - 1])
    expect(r.line[0]).toEqual([0, 0])
    expect(r.line[r.line.length - 1]).toEqual([0.004, -0.0005])
  })
  it('drops a clockwise loop (twisted line)', () => {
    const line: [number, number][] = [
      [0, 0], [0.002, 0], [0.003, -0.001], [0.002, -0.002], [0.001, -0.001], [0.0015, 0.0005], [0.004, 0.0005],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.islands).toHaveLength(0)
    expect(r.dropped).toBe(1)
  })
})

describe('untangle at nodes', () => {
  type P = { id: number; p: [number, number] }
  const at = (x: P) => x.p
  const mk = (p: [number, number]): P => ({ id: -1, p })
  it('cuts a loop that comes back through the same node', () => {
    // 1 → 2 (X) → loop 3 4 5 → back to X → 6
    const X: P = { id: 2, p: [0.001, 0] }
    const line: P[] = [
      { id: 1, p: [0, 0] }, X, { id: 3, p: [0.001, -0.0005] }, { id: 4, p: [0.0008, -0.0007] }, { id: 5, p: [0.0006, -0.0003] }, X, { id: 6, p: [0.002, 0] },
    ]
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 2, 6])
  })
  it('cuts a loop that touches the line at a vertex', () => {
    const line: P[] = [
      { id: 1, p: [0, 0] }, { id: 2, p: [0.002, 0] }, { id: 3, p: [0.002, -0.001] }, { id: 4, p: [0.001, -0.001] },
      { id: 5, p: [0.001, 0] }, { id: 6, p: [0.001, 0.001] },
    ]
    // node 5 lies on segment 1-2: a touch, not a crossing
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 5, 6])
  })
  it('keeps a land loop through a shared node as an island', () => {
    const X: P = { id: 2, p: [0.001, 0] }
    const line: P[] = [
      { id: 1, p: [0, 0] }, X, { id: 3, p: [0.003, 0] }, { id: 4, p: [0.003, 0.002] }, { id: 5, p: [0.001, 0.002] }, X, { id: 6, p: [0.001, -0.002] },
    ]
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 2, 6])
    expect(r.islands).toHaveLength(1)
    expect(r.islands[0].map((x) => x.id)).toEqual([2, 3, 4, 5, 2])
  })
  it('despike removes a point that goes out and back', () => {
    const line: [number, number][] = [[0, 0], [10, 0], [20, 0], [-30, 1], [21, 2], [30, 2], [40, 0]]
    const out = despike(line)
    expect(out.some(([x]) => x < 0)).toBe(false)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([40, 0])
    expect(out.length).toBeGreaterThanOrEqual(4)
  })

  it('despike keeps normal turns and the ends', () => {
    const line: [number, number][] = [[0, 0], [10, 0], [10, 10], [20, 10]]
    expect(despike(line)).toEqual(line)
  })
})

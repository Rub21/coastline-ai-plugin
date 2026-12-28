import { describe, expect, it } from 'vitest'
import { bigWaterSeeds, classifyLines, cleanMask, coastLines, cutAtBorder, mergeRegionLines, latToPx, lonToPx, maskToLines, mosaicLines, pxToLonLat, simplify, stitchLines } from './geom'

/** w x h mask, 1 where f(x, y) */
function mask(w: number, h: number, f: (x: number, y: number) => boolean) {
  const m = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = f(x, y) ? 1 : 0
  return m
}

describe('coast detection geometry', () => {
  it('pixel <-> lon/lat round trip', () => {
    const z = 15
    const [lon, lat] = pxToLonLat(lonToPx(-77.15, z), latToPx(-12.06, z), z)
    expect(lon).toBeCloseTo(-77.15, 6)
    expect(lat).toBeCloseTo(-12.06, 6)
  })

  it('water in the bottom half: one line going east (land north on the left)', () => {
    const lines = maskToLines(mask(20, 10, (_x, y) => y >= 5), 20, 10)
    expect(lines).toHaveLength(1)
    const l = lines[0]
    expect(l[0][0]).toBeLessThan(l[l.length - 1][0]) // west -> east
    expect(l.every(([, y]) => y === 5)).toBe(true) // between rows 4 and 5
  })

  it('water in the east: line goes north (land west on the left)', () => {
    // water east: travelling north keeps water on the right
    const lines = maskToLines(mask(10, 20, (x) => x >= 5), 10, 20)
    expect(lines).toHaveLength(1)
    const l = lines[0]
    expect(l[0][1]).toBeGreaterThan(l[l.length - 1][1]) // y decreases = north
  })

  it('an island is a closed counterclockwise ring (as seen on the map)', () => {
    const lines = maskToLines(mask(20, 20, (x, y) => !(x >= 6 && x < 14 && y >= 6 && y < 14)), 20, 20)
    expect(lines).toHaveLength(1)
    const r = lines[0]
    expect(r[0]).toEqual(r[r.length - 1])
    // shoelace with y down: negative = counterclockwise as seen
    let a = 0
    for (let i = 1; i < r.length; i++) a += r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]
    expect(a).toBeLessThan(0)
  })

  it('simplify keeps the ends and drops collinear points', () => {
    expect(simplify([[0, 0], [1, 0], [2, 0], [3, 0]], 0.5)).toEqual([[0, 0], [3, 0]])
  })

  it('coastLines drops tiny noise and simplifies a straight coast to 2 points', () => {
    const m = mask(60, 30, (x, y) => y >= 15 || (x === 3 && y === 3))
    const lines = coastLines(m, 60, 30)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toHaveLength(2)
  })
  it('cutAtBorder drops the part along the image edge', () => {
    const line: [number, number][] = [[10, 0.5], [10, 10], [20, 10], [20, 0.5]]
    expect(cutAtBorder(line, 30, 30)).toEqual([[[10, 10], [20, 10]]])
  })
  it('mergeRegionLines cuts coarse lines inside a sharper region', () => {
    const coarse = { z: 15, bbox: [0, 0, 10, 10] as [number, number, number, number], lines: [[[1, 5], [4, 5], [6, 5], [9, 5]] as [number, number][]] }
    const sharp = { z: 17, bbox: [3, 3, 7, 7] as [number, number, number, number], lines: [[[3.5, 5], [6.5, 5]] as [number, number][]] }
    const [a, b] = mergeRegionLines([coarse, sharp])
    expect(a).toEqual([])
    expect(b).toEqual(sharp.lines)
    const c = { ...coarse, lines: [[[1, 5], [2, 5], [4, 5], [6, 5], [8, 5], [9, 5]] as [number, number][]] }
    expect(mergeRegionLines([c, sharp])[0]).toEqual([[[1, 5], [2, 5]], [[8, 5], [9, 5]]])
  })
  it('mergeRegionLines keeps the coarse line where the sharper region found no shore', () => {
    // small boxes (about 1 km): a coarse shore along y=0.005, the sharp region only has its left half
    const coarse = { z: 15, bbox: [0, 0, 0.01, 0.01] as [number, number, number, number], lines: [[[0.001, 0.005], [0.004, 0.005], [0.006, 0.005], [0.008, 0.005], [0.009, 0.005]] as [number, number][]] }
    const sharp = { z: 17, bbox: [0.0005, 0.002, 0.0095, 0.008] as [number, number, number, number], lines: [[[0.0006, 0.005], [0.005, 0.005]] as [number, number][]] }
    const [a] = mergeRegionLines([coarse, sharp])
    // the part near the sharp line is cut out, the right part stays
    expect(a.length).toBe(1)
    expect(a[0][a[0].length - 1]).toEqual([0.009, 0.005])
  })
  it('mosaicLines makes one line per bank across two images that overlap', () => {
    // a river 20 px wide going down; image A covers rows 0..99, image B rows 60..159 (same zoom)
    const river = (w: number, h: number) => {
      const m = new Uint8Array(w * h)
      for (let y = 0; y < h; y++) for (let x = 40; x < 60; x++) m[y * w + x] = 1
      return m
    }
    const z = 18
    const base = 1000000
    const a = { id: 1, z, x0: base, y0: base, width: 100, height: 100, mask: river(100, 100) }
    const b = { id: 2, z, x0: base, y0: base + 60, width: 100, height: 100, mask: river(100, 100) }
    const { lines, owner } = mosaicLines([a, b])
    expect(lines.length).toBe(2)
    // each bank runs from near the top to near the bottom of the joined area (160 px)
    for (const l of lines) {
      const ys = l.map(([, lat]) => latToPx(lat, z) - base)
      expect(Math.min(...ys)).toBeLessThan(6)
      expect(Math.max(...ys)).toBeGreaterThan(154)
    }
    expect(owner.every((o) => o === 1 || o === 2)).toBe(true)
  })
  it('cleanMask keeps the clicked water, fills small rocks, keeps big islands', () => {
    // water everywhere, a 2x2 rock, a 10x10 island, and a separate water speck inside the island
    const m = mask(40, 40, (x, y) => {
      if (x >= 5 && x < 7 && y >= 5 && y < 7) return false // rock
      if (x >= 20 && x < 30 && y >= 20 && y < 30) return x === 25 && y === 25 // island with a pond pixel
      return true
    })
    const c = cleanMask(m, 40, 40, [[1, 1]], 20)
    expect(c[5 * 40 + 5]).toBe(1) // rock filled
    expect(c[22 * 40 + 22]).toBe(0) // island kept
    expect(c[25 * 40 + 25]).toBe(0) // pond not connected to the click: dropped
  })
  it('classifyLines keeps the main coast, islands and water bodies apart from small pieces', () => {
    const coast: [number, number][] = [[0, 0], [0.01, 0]]
    const piece: [number, number][] = [[0, 0.001], [0.001, 0.001]]
    const island: [number, number][] = [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0]] // counterclockwise
    const lake: [number, number][] = [...island].reverse()
    expect(classifyLines([coast, piece, island, lake])).toEqual(['coast', 'piece', 'island', 'water'])
  })
})

describe('prompt context', () => {
  // left half blue water, right half sand
  const w = 200, h = 100
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x)
      const water = x < 100
      data[k] = water ? 20 : 210
      data[k + 1] = water ? 60 : 190
      data[k + 2] = water ? 120 : 140
      data[k + 3] = 255
    }
  const img = { data, width: w, height: h }

  it('expandPrompt adds water points on water and land points on sand', async () => {
    const { expandPrompt } = await import('./geom')
    const r = expandPrompt(img, [80, 50])
    expect(r.water.length).toBeGreaterThan(0)
    expect(r.water.every(([x]) => x < 100)).toBe(true)
    expect(r.land.length).toBeGreaterThan(0)
    expect(r.land.every(([x]) => x >= 100)).toBe(true)
  })

  it('pickMask prefers the mask that stays on the water colour', async () => {
    const { pickMask } = await import('./geom')
    const size = w * h
    const masks = new Uint8Array(size * 2)
    for (let i = 0; i < size; i++) {
      const x = i % w
      masks[i] = 1 // leaks over everything
      masks[size + i] = x < 100 ? 1 : 0 // only the water
    }
    // the leaking mask has the better model score, still loses
    expect(pickMask(masks, 2, w, h, [0.99, 0.9], img, [[50, 50]])).toBe(1)
  })
  it('stitchLines joins close ends in the line direction and closes rings', () => {
    const d = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const a: [number, number][] = [[0, 0], [10, 0]]
    const b: [number, number][] = [[12, 0], [20, 0]]
    // c starts far away: stays apart
    const c: [number, number][] = [[50, 0], [60, 0]]
    const out = stitchLines([b, a, c], 3, d)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual([[0, 0], [10, 0], [12, 0], [20, 0]])
    // a line that comes back near its start becomes a ring
    const ring = stitchLines([[[0, 0], [10, 0], [10, 10], [1, 1]]], 3, d)
    expect(ring[0][0]).toEqual(ring[0][ring[0].length - 1])
  })
})

describe('bigWaterSeeds', () => {
  it('keeps the big water region and drops a small one', () => {
    const w = 10, h = 10
    const m = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < 4; x++) m[y * w + x] = 1 // sea: 40 px on the left
    for (let y = 5; y < 7; y++) for (let x = 7; x < 9; x++) m[y * w + x] = 1 // blob: 4 px
    const seeds = bigWaterSeeds(m, w, h)
    expect(seeds).toHaveLength(1)
    const out = cleanMask(m, w, h, seeds, 0)
    expect(out[0]).toBe(1)
    expect(out[5 * w + 7]).toBe(0)
  })
})

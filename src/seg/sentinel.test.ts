import { describe, expect, it } from 'vitest'
import { utm } from './sentinel'

describe('sentinel bands', () => {
  it('utm: the central meridian is at easting 500000', () => {
    const [x, y] = utm(-57, 0, 21, true)
    expect(x).toBeCloseTo(500000, 3)
    expect(y).toBeCloseTo(10000000, 3)
  })

  it('utm: Buenos Aires port in zone 21 south', () => {
    // gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32721: 375292.66 6170473.42
    const [x, y] = utm(-58.36, -34.6, 21, true)
    expect(x).toBeCloseTo(375292.66, 0)
    expect(y).toBeCloseTo(6170473.42, 0)
  })
})

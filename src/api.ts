// Contract between the OHM coastline editor (host) and a plugin.
// Keep this file the same in both repos. Change API_VERSION when you break it.
import type { Map as MlMap } from 'maplibre-gl'

export const API_VERSION = 1

export type LonLat = [number, number]

/** Satellite imagery picked in the editor. */
export interface Imagery {
  id: string
  name: string
  /** tile url templates with {z} {x} {y} or {quadkey} */
  tiles: string[]
  maxzoom: number
  attribution: string
  /** value for the source tag of traced ways */
  source: string
  /** false for a map we may only look at (OSM data is ODbL, OHM is CC0) */
  traceable?: boolean
}

/** A tab in the side panel. `render` returns a cleanup function. */
export interface Panel {
  id: string
  title: string
  render(el: HTMLElement): () => void
}

/**
 * A mode takes the map input while it is set. Each handler returns true when it used the event,
 * so the editor does not handle it too.
 */
export interface Mode {
  id: string
  onClick?(e: { lngLat: LonLat; shift: boolean }): boolean
  onKey?(e: KeyboardEvent): boolean
  undo?(): boolean
  redo?(): boolean
}

export interface EditorApi {
  apiVersion: number
  map: MlMap
  /** current satellite imagery */
  imagery(): Imagery
  addPanel(p: Panel): void
  /** null gives the input back to the editor */
  setMode(m: Mode | null): void
  /** Add a new way to the edit (one undo step). Returns its id. */
  addWay(coords: LonLat[], tags: Record<string, string>): number
  /** Short message for the user. */
  notify(msg: string, kind?: 'info' | 'error'): void
}

export interface Plugin {
  id: string
  name: string
  version: string
  apiVersion: number
  activate(api: EditorApi): void | Promise<void>
}

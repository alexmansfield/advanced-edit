import { readFileSync, writeFileSync } from 'node:fs'

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** How the window was left, so it can open the same way next time. */
export interface WindowState {
  /** Its place and size when neither zoomed nor full screen. */
  bounds: Bounds
  isMaximized: boolean
  isFullScreen: boolean
}

export const DEFAULT_SIZE = { width: 1200, height: 800 }
export const SMALLEST_SIZE = { width: 900, height: 640 }

/** The saved state, or null when there is none or it can't be read. */
export function readWindowState(path: string): WindowState | null {
  try {
    const { bounds, isMaximized, isFullScreen } = JSON.parse(readFileSync(path, 'utf8'))
    const { x, y, width, height } = bounds

    return [x, y, width, height].every(Number.isInteger)
      ? {
          bounds: { x, y, width, height },
          isMaximized: isMaximized === true,
          isFullScreen: isFullScreen === true
        }
      : null
  } catch {
    return null
  }
}

/** Save the state; failing only means the window opens at an older size. */
export function writeWindowState(path: string, state: WindowState): void {
  try {
    writeFileSync(path, JSON.stringify(state))
  } catch (error) {
    console.error('Saving the window size failed:', error)
  }
}

/**
 * `bounds` made to fit wholly inside a display's usable area, for when the
 * display it was on has gone or changed.
 */
export function fitToArea(bounds: Bounds, area: Bounds): Bounds {
  const width = Math.min(Math.max(bounds.width, SMALLEST_SIZE.width), area.width)
  const height = Math.min(Math.max(bounds.height, SMALLEST_SIZE.height), area.height)

  return {
    x: Math.min(Math.max(bounds.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(bounds.y, area.y), area.y + area.height - height),
    width,
    height
  }
}

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryDirectory } from './test-support'
import { fitToArea, readWindowState, writeWindowState } from './window-state'

describe('window state', () => {
  const path = (): string => join(temporaryDirectory(), 'window.json')

  it('reads back what was saved', () => {
    const file = path()
    const state = {
      bounds: { x: -1500, y: 40, width: 1400, height: 900 },
      isMaximized: false,
      isFullScreen: true
    }
    writeWindowState(file, state)

    expect(readWindowState(file)).toEqual(state)
  })

  it('is null when missing or damaged', () => {
    const file = path()
    expect(readWindowState(file)).toBeNull()

    for (const text of ['', 'null', '{}', '{"bounds":{"x":0,"y":0,"width":"wide","height":1}}']) {
      writeFileSync(file, text)
      expect(readWindowState(file)).toBeNull()
    }
  })
})

describe('fitToArea', () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 }

  it('leaves a window that fits alone', () => {
    const bounds = { x: 100, y: 60, width: 1200, height: 800 }

    expect(fitToArea(bounds, area)).toEqual(bounds)
  })

  it('brings a window back from a display that has gone', () => {
    expect(fitToArea({ x: 3000, y: -500, width: 1200, height: 800 }, area)).toEqual({
      x: 240,
      y: 25,
      width: 1200,
      height: 800
    })
  })

  it('shrinks a window too big for the display', () => {
    expect(fitToArea({ x: 50, y: 50, width: 2500, height: 1300 }, area)).toEqual(area)
  })
})

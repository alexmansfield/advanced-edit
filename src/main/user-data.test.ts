import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryDirectory } from './test-support'
import { moveLegacyUserData } from './user-data'

describe('moveLegacyUserData', () => {
  const folders = (): { current: string; legacy: string } => {
    const root = temporaryDirectory()
    const legacy = join(root, 'Old Name')
    mkdirSync(join(legacy, 'transcripts'), { recursive: true })
    writeFileSync(join(legacy, 'editor.sqlite'), 'old')
    writeFileSync(join(legacy, 'transcripts', 'a.json'), '{}')

    return { current: join(root, 'New Name'), legacy }
  }

  it('moves the old folder’s contents into the new one', () => {
    const { current, legacy } = folders()
    // Electron may already have made the new folder, with its own files in it.
    mkdirSync(current)
    writeFileSync(join(current, 'Cookies'), '')

    moveLegacyUserData(current, legacy)

    expect(readFileSync(join(current, 'editor.sqlite'), 'utf8')).toBe('old')
    expect(existsSync(join(current, 'transcripts', 'a.json'))).toBe(true)
    expect(existsSync(legacy)).toBe(false)
  })

  it('leaves both alone once the new folder has a database', () => {
    const { current, legacy } = folders()
    mkdirSync(current)
    writeFileSync(join(current, 'editor.sqlite'), 'new')

    moveLegacyUserData(current, legacy)

    expect(readFileSync(join(current, 'editor.sqlite'), 'utf8')).toBe('new')
    expect(readFileSync(join(legacy, 'editor.sqlite'), 'utf8')).toBe('old')
  })

  it('does nothing without an old folder', () => {
    const current = join(temporaryDirectory(), 'New Name')

    moveLegacyUserData(current, join(temporaryDirectory(), 'missing'))

    expect(existsSync(current)).toBe(false)
  })
})

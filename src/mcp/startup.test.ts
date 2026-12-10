import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryDirectory } from '../main/test-support'
import { openEditorDatabase, WHISPER_MODEL_FILENAME, whisperModelPath } from './startup'

describe('MCP startup', () => {
  it('creates the database, with its tables, when the app has never been opened', () => {
    const userData = join(temporaryDirectory(), 'Advanced Edit')
    const database = openEditorDatabase(userData)

    expect(database.prepare('select count(*) as count from projects').get()).toEqual({ count: 0 })
    database.close()
  })

  it('uses the model the installer put in a data folder, or an override', () => {
    const userData = temporaryDirectory()
    const installedApp = temporaryDirectory()
    const borrowed = join(installedApp, 'models', WHISPER_MODEL_FILENAME)
    const own = join(userData, 'models', WHISPER_MODEL_FILENAME)

    expect(whisperModelPath([userData], '/elsewhere/model.bin')).toBe('/elsewhere/model.bin')

    mkdirSync(join(installedApp, 'models'))
    writeFileSync(borrowed, 'model')
    expect(whisperModelPath([userData, installedApp])).toBe(borrowed)

    mkdirSync(join(userData, 'models'))
    writeFileSync(own, 'model')
    expect(whisperModelPath([userData, installedApp])).toBe(own)
  })
})

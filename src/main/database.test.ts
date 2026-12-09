import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openDatabase, watchOutsideChanges } from './database'
import { temporaryDirectory } from './test-support'

describe('openDatabase', () => {
  it('creates the schema once and opens it again without changes', () => {
    const location = join(temporaryDirectory(), 'editor.sqlite')
    openDatabase(location).prepare("insert into projects (title) values ('Product tour')").run()

    const reopened = openDatabase(location)

    expect(reopened.prepare('pragma user_version').get()).toEqual({ user_version: 2 })
    expect(reopened.prepare('select title from projects').all()).toEqual([
      { title: 'Product tour' }
    ])
  })

  it('enforces references between tables', () => {
    const database = openDatabase(':memory:')

    expect(() =>
      database
        .prepare("insert into sections (project_id, position, title) values (99, 1, 'Menus')")
        .run()
    ).toThrow(/FOREIGN KEY/)
  })

  it('opens a database another connection already brought up to date', () => {
    const location = join(temporaryDirectory(), 'editor.sqlite')
    const first = openDatabase(location)

    expect(() => openDatabase(location)).not.toThrow()
    expect(first.prepare('pragma user_version').get()).toEqual({ user_version: 2 })
  })
})

describe('watchOutsideChanges', () => {
  it('reports commits from another connection, not its own', async () => {
    const location = join(temporaryDirectory(), 'editor.sqlite')
    const app = openDatabase(location)
    const claude = openDatabase(location)
    const listener = vi.fn()
    const stop = watchOutsideChanges(app, listener, 10)

    app.prepare("insert into projects (title) values ('Own change')").run()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(listener).not.toHaveBeenCalled()

    claude.prepare("insert into projects (title) values ('Outside change')").run()
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1))
    stop()
  })
})

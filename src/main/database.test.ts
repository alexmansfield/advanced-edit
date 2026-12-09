import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from './database'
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
})

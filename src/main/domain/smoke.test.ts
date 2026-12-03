import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

describe('toolchain', () => {
  it('runs tests against the built-in SQLite module', () => {
    const database = new DatabaseSync(':memory:')
    database.exec('create table projects (title text)')
    database.prepare('insert into projects values (?)').run('Demo')

    expect(database.prepare('select title from projects').get()).toEqual({ title: 'Demo' })
  })
})

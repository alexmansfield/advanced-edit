import { DatabaseSync } from 'node:sqlite'

/**
 * Each entry upgrades the schema by one version. SQLite's `user_version`
 * records how many have run, so a database only ever moves forward. Append
 * new migrations; never edit one that has shipped.
 */
const MIGRATIONS: string[] = [
  `
  create table library_files (
    id integer primary key,
    path text not null unique,
    filename text not null,
    size_bytes integer not null,
    modified_ms integer not null,
    width integer not null,
    height integer not null,
    rotation integer not null default 0,
    duration_ms integer not null,
    has_audio integer not null default 1,
    created_at text not null default (datetime('now')),
    updated_at text not null default (datetime('now'))
  );

  create table projects (
    id integer primary key,
    title text not null,
    description text,
    aspect_width integer,
    aspect_height integer,
    fit text not null default 'blur' check (fit in ('blur', 'bars', 'crop')),
    created_at text not null default (datetime('now')),
    updated_at text not null default (datetime('now'))
  );

  create table sections (
    id integer primary key,
    project_id integer not null references projects (id) on delete cascade,
    position integer not null,
    title text not null,
    notes text,
    library_file_id integer references library_files (id) on delete restrict,
    trim_start_ms integer,
    trim_end_ms integer,
    created_at text not null default (datetime('now')),
    updated_at text not null default (datetime('now'))
  );
  create index sections_project_position on sections (project_id, position);
  create index sections_library_file on sections (library_file_id);

  create table exports (
    id integer primary key,
    project_id integer not null references projects (id) on delete cascade,
    status text not null check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
    recipe text not null,
    recipe_hash text not null,
    width integer not null,
    height integer not null,
    parts_done integer not null default 0,
    path text,
    duration_ms integer,
    failure_reason text,
    started_at text,
    finished_at text,
    created_at text not null default (datetime('now')),
    updated_at text not null default (datetime('now'))
  );
  create index exports_recipe_hash on exports (recipe_hash);
  `,
  `
  create table section_cuts (
    id integer primary key,
    section_id integer not null references sections (id) on delete cascade,
    start_ms integer not null,
    end_ms integer not null check (end_ms > start_ms),
    label text,
    created_at text not null default (datetime('now'))
  );
  create index section_cuts_section on section_cuts (section_id, start_ms);
  `
]

/**
 * Open (or create) the app's database at `location` and bring its schema up
 * to date. Pass `':memory:'` for a throwaway database in tests.
 */
export function openDatabase(location: string): DatabaseSync {
  const database = new DatabaseSync(location)

  database.exec('pragma foreign_keys = on')

  if (location !== ':memory:') {
    database.exec('pragma journal_mode = wal')
  }

  migrate(database)

  return database
}

/**
 * Run `work` in a transaction: all of its writes land, or none do. Nested
 * calls join the outer transaction.
 */
export function transaction<T>(database: DatabaseSync, work: () => T): T {
  if (database.isTransaction) {
    return work()
  }

  database.exec('begin')

  try {
    const result = work()
    database.exec('commit')

    return result
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

function migrate(database: DatabaseSync): void {
  const { user_version: current } = database.prepare('pragma user_version').get() as {
    user_version: number
  }

  for (let version = current; version < MIGRATIONS.length; version++) {
    database.exec('begin')

    try {
      database.exec(MIGRATIONS[version])
      database.exec(`pragma user_version = ${version + 1}`)
      database.exec('commit')
    } catch (error) {
      database.exec('rollback')
      throw error
    }
  }
}

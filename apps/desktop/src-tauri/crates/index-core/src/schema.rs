pub const SCHEMA_VERSION: i64 = 1;

/// New databases start at version 1. Future migrations must be explicit entries;
/// an unknown newer user_version is rejected instead of being silently rewritten.
pub const MIGRATIONS: &[(i64, &str)] = &[(1, "initial schema")];

pub const SCHEMA_SQL: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roots (
  root_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  path_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('vault','data')),
  project_id TEXT,
  label TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','offline','missing','revoked')),
  last_scan_at TEXT
);

CREATE TABLE IF NOT EXISTS entries (
  file_id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES roots(root_id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL,
  path_key TEXT NOT NULL,
  parent_key TEXT,
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL,
  ext TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('file','dir')),
  size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER,
  content_hash TEXT,
  hash_kind TEXT CHECK(hash_kind IN ('full','sampled','none')),
  hash_state TEXT NOT NULL DEFAULT 'pending',
  text_state TEXT NOT NULL DEFAULT 'pending',
  thumb_state TEXT NOT NULL DEFAULT 'pending',
  file_attrs INTEGER,
  missing INTEGER NOT NULL DEFAULT 0 CHECK(missing IN (0,1)),
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(root_id, path_key)
);
CREATE INDEX IF NOT EXISTS entries_parent ON entries(root_id, parent_key);
CREATE INDEX IF NOT EXISTS entries_name ON entries(name_lower);
CREATE INDEX IF NOT EXISTS entries_hash ON entries(content_hash);
CREATE INDEX IF NOT EXISTS entries_missing ON entries(missing);
CREATE INDEX IF NOT EXISTS entries_pending_hash ON entries(hash_state) WHERE missing = 0;

CREATE TABLE IF NOT EXISTS documents (
  file_id TEXT PRIMARY KEY REFERENCES entries(file_id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
  body,
  content='documents',
  content_rowid='rowid',
  tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
  INSERT INTO documents_fts(rowid, body) VALUES (new.rowid, new.body);
END;
CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
  INSERT INTO documents_fts(documents_fts, rowid, body)
  VALUES ('delete', old.rowid, old.body);
END;
CREATE TRIGGER IF NOT EXISTS documents_au AFTER UPDATE ON documents BEGIN
  INSERT INTO documents_fts(documents_fts, rowid, body)
  VALUES ('delete', old.rowid, old.body);
  INSERT INTO documents_fts(rowid, body) VALUES (new.rowid, new.body);
END;

CREATE TABLE IF NOT EXISTS docs (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  doc_id TEXT,
  project_id TEXT,
  file_id TEXT UNIQUE REFERENCES entries(file_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_lower TEXT NOT NULL,
  initials TEXT,
  type TEXT,
  date TEXT,
  tags TEXT,
  body TEXT NOT NULL,
  mtime_ms INTEGER,
  hash TEXT
);
CREATE INDEX IF NOT EXISTS docs_path ON docs(path);
CREATE INDEX IF NOT EXISTS docs_project ON docs(project_id);
CREATE INDEX IF NOT EXISTS docs_title ON docs(title_lower);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
  title, tags, body,
  content='docs',
  content_rowid='rowid',
  tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS docs_ai AFTER INSERT ON docs BEGIN
  INSERT INTO docs_fts(rowid, title, tags, body)
  VALUES (new.rowid, new.title, new.tags, new.body);
END;
CREATE TRIGGER IF NOT EXISTS docs_ad AFTER DELETE ON docs BEGIN
  INSERT INTO docs_fts(docs_fts, rowid, title, tags, body)
  VALUES ('delete', old.rowid, old.title, old.tags, old.body);
END;
CREATE TRIGGER IF NOT EXISTS docs_au AFTER UPDATE ON docs BEGIN
  INSERT INTO docs_fts(docs_fts, rowid, title, tags, body)
  VALUES ('delete', old.rowid, old.title, old.tags, old.body);
  INSERT INTO docs_fts(rowid, title, tags, body)
  VALUES (new.rowid, new.title, new.tags, new.body);
END;

CREATE TABLE IF NOT EXISTS tombstones (
  file_id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES roots(root_id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL,
  path_key TEXT NOT NULL,
  content_hash TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tombstones_path ON tombstones(root_id, path_key);

CREATE TABLE IF NOT EXISTS thumbs (
  content_hash TEXT PRIMARY KEY,
  file_id TEXT REFERENCES entries(file_id) ON DELETE SET NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  format TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  blob_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS thumbs_lru ON thumbs(last_used_at);

CREATE TABLE IF NOT EXISTS scan_runs (
  scan_id TEXT PRIMARY KEY,
  root_id TEXT REFERENCES roots(root_id) ON DELETE SET NULL,
  mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  seen INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error TEXT
);
"#;

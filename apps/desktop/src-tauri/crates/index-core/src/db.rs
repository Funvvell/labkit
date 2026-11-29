use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, params_from_iter, Connection, OpenFlags, OptionalExtension, Transaction};

use crate::error::{now_iso, random_id, IndexError, Result};
use crate::hash::normalize_path_key;
use crate::query::{escape_like, fts_query, parse_query};
use crate::schema::{SCHEMA_SQL, SCHEMA_VERSION};
use crate::types::{
    DocHit, DocumentInput, FileEntry, IndexStats, RootKind, RootRecord, RootSpec, RootStatus,
    ScanReport, SearchHit, SearchQuery, ThumbRecord,
};

pub const THUMB_CACHE_LIMIT: i64 = 1024 * 1024 * 1024;

fn map_root(row: &rusqlite::Row<'_>) -> rusqlite::Result<RootRecord> {
    Ok(RootRecord {
        root_id: row.get(0)?,
        path: row.get(1)?,
        path_key: row.get(2)?,
        kind: match row.get::<_, String>(3)?.as_str() {
            "data" => RootKind::Data,
            _ => RootKind::Vault,
        },
        project_id: row.get(4)?,
        label: row.get(5)?,
        status: match row.get::<_, String>(6)?.as_str() {
            "offline" => RootStatus::Offline,
            "missing" => RootStatus::Missing,
            "revoked" => RootStatus::Revoked,
            _ => RootStatus::Active,
        },
        last_scan_at: row.get(7)?,
    })
}

fn map_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<FileEntry> {
    Ok(FileEntry {
        file_id: row.get(0)?,
        root_id: row.get(1)?,
        rel_path: row.get(2)?,
        path_key: row.get(3)?,
        parent_key: row.get(4)?,
        name: row.get(5)?,
        name_lower: row.get(6)?,
        ext: row.get(7)?,
        kind: row.get(8)?,
        size: row.get(9)?,
        mtime_ms: row.get(10)?,
        content_hash: row.get(11)?,
        hash_kind: row.get(12)?,
        hash_state: row.get(13)?,
        text_state: row.get(14)?,
        thumb_state: row.get(15)?,
        file_attrs: row.get(16)?,
        missing: row.get::<_, i64>(17)? != 0,
        first_seen_at: row.get(18)?,
        updated_at: row.get(19)?,
    })
}

const ENTRY_COLUMNS: &str = "file_id, root_id, rel_path, path_key, parent_key, name, name_lower, ext, kind, size, mtime_ms, content_hash, hash_kind, hash_state, text_state, thumb_state, file_attrs, missing, first_seen_at, updated_at";

pub struct IndexDb {
    conn: Connection,
    path: PathBuf,
}

impl IndexDb {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&path)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        let database = Self { conn, path };
        database.initialize()?;
        Ok(database)
    }

    pub fn open_reader(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref().to_path_buf();
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY;")?;
        let database = Self { conn, path };
        database.validate_schema()?;
        Ok(database)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let database = Self {
            conn,
            path: PathBuf::from(":memory:"),
        };
        database.initialize()?;
        Ok(database)
    }

    fn initialize(&self) -> Result<()> {
        let version: i64 = self
            .conn
            .pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(IndexError::Other(format!(
                "index schema {version} is newer than supported schema {SCHEMA_VERSION}"
            )));
        }
        if version == 0 {
            self.conn.execute_batch(SCHEMA_SQL)?;
            self.conn
                .pragma_update(None, "user_version", SCHEMA_VERSION)?;
            self.set_meta("schema_version", &SCHEMA_VERSION.to_string())?;
        } else {
            self.conn
                .execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")?;
            self.validate_schema()?;
        }
        self.quick_check()?;
        Ok(())
    }

    pub fn validate_schema(&self) -> Result<()> {
        for table in [
            "roots",
            "entries",
            "documents",
            "documents_fts",
            "docs",
            "docs_fts",
            "tombstones",
            "thumbs",
            "scan_runs",
        ] {
            let exists: bool = self
                .conn
                .query_row(
                    "SELECT 1 FROM sqlite_master WHERE name = ?1",
                    params![table],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false);
            if !exists {
                return Err(IndexError::Corrupt(format!("missing table {table}")));
            }
        }
        Ok(())
    }

    pub fn quick_check(&self) -> Result<()> {
        let mut statement = self.conn.prepare("PRAGMA quick_check")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut problems = Vec::new();
        for row in rows {
            let value = row?;
            if value != "ok" {
                problems.push(value);
            }
        }
        if problems.is_empty() {
            Ok(())
        } else {
            Err(IndexError::Corrupt(problems.join("; ")))
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO meta(key,value) VALUES(?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_meta(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM meta WHERE key=?1", params![key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    /// Replace the physical root registry atomically. No two physical roots may
    /// resolve to the same path or contain one another.
    pub fn sync_roots(&self, specs: &[RootSpec]) -> Result<Vec<RootRecord>> {
        struct PreparedRoot {
            spec: RootSpec,
            root_id: String,
            path: String,
            path_key: String,
            status: RootStatus,
        }
        let mut prepared = Vec::new();
        let mut by_id: HashMap<String, String> = HashMap::new();
        let mut by_path: HashMap<String, String> = HashMap::new();
        for spec in specs {
            let input = PathBuf::from(&spec.path);
            let (path, status) = match input.canonicalize() {
                Ok(path) if path.is_dir() => (path, RootStatus::Active),
                Ok(path) => {
                    return Err(IndexError::InvalidRoot(format!(
                        "{} is not a directory",
                        path.display()
                    )));
                }
                Err(_) => (
                    std::path::absolute(&input)
                        .map_err(|error| IndexError::InvalidRoot(error.to_string()))?,
                    RootStatus::Missing,
                ),
            };
            let path_text = path.to_string_lossy().into_owned();
            let path_key = normalize_path_key(&path_text);
            if let Some(previous) = by_path.get(&path_key) {
                return Err(IndexError::OverlappingRoot(format!(
                    "duplicate root path: {path_text} (already {previous})"
                )));
            }
            let root_id = match spec.root_id.clone() {
                Some(root_id) => root_id,
                None => random_id("root")?,
            };
            if root_id.is_empty()
                || root_id.len() > 128
                || !root_id.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '_' | '-')
                })
            {
                return Err(IndexError::InvalidRoot("invalid root id".into()));
            }
            if let Some(previous) = by_id.get(&root_id) {
                return Err(IndexError::InvalidRoot(format!(
                    "duplicate root id {root_id} (also {previous})"
                )));
            }
            for (other_id, other_key) in &by_path {
                if paths_overlap(&path_key, other_key) {
                    return Err(IndexError::OverlappingRoot(format!(
                        "roots {root_id} and {other_id} overlap"
                    )));
                }
            }
            by_id.insert(root_id.clone(), path_text.clone());
            by_path.insert(path_key.clone(), root_id.clone());
            prepared.push(PreparedRoot {
                spec: spec.clone(),
                root_id,
                path: path_text,
                path_key,
                status,
            });
        }
        let transaction = self.conn.unchecked_transaction()?;
        for existing in list_roots_tx(&transaction)? {
            if !by_id.contains_key(&existing.root_id) {
                transaction.execute(
                    "DELETE FROM roots WHERE root_id=?1",
                    params![existing.root_id],
                )?;
            }
        }
        for root in prepared {
            transaction.execute(
                "INSERT INTO roots(root_id,path,path_key,kind,project_id,label,status,last_scan_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,NULL)
                 ON CONFLICT(root_id) DO UPDATE SET
                   path=excluded.path, path_key=excluded.path_key, kind=excluded.kind,
                   project_id=excluded.project_id, label=excluded.label, status=excluded.status",
                params![
                    root.root_id,
                    root.path,
                    root.path_key,
                    root.spec.kind.as_str(),
                    root.spec.project_id,
                    root.spec.label,
                    root.status.as_str()
                ],
            )?;
        }
        transaction.commit()?;
        self.list_roots()
    }

    pub fn list_roots(&self) -> Result<Vec<RootRecord>> {
        let mut statement = self.conn.prepare(
            "SELECT root_id,path,path_key,kind,project_id,label,status,last_scan_at
             FROM roots ORDER BY kind DESC, path COLLATE NOCASE",
        )?;
        let rows = statement.query_map([], map_root)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn root(&self, root_id: &str) -> Result<Option<RootRecord>> {
        Ok(self
            .conn
            .query_row(
                "SELECT root_id,path,path_key,kind,project_id,label,status,last_scan_at
             FROM roots WHERE root_id=?1",
                params![root_id],
                map_root,
            )
            .optional()?)
    }

    pub fn update_root_status(&self, root_id: &str, status: RootStatus) -> Result<()> {
        self.conn.execute(
            "UPDATE roots SET status=?2 WHERE root_id=?1",
            params![root_id, status.as_str()],
        )?;
        Ok(())
    }

    pub fn mark_root_scanned(&self, root_id: &str, at: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE roots SET status='active',last_scan_at=?2 WHERE root_id=?1",
            params![root_id, at],
        )?;
        Ok(())
    }

    pub fn start_scan(&self, root_id: Option<&str>, mode: &str) -> Result<(String, String)> {
        let scan_id = random_id("scan")?;
        let started_at = now_iso();
        self.conn.execute(
            "INSERT INTO scan_runs(scan_id,root_id,mode,started_at,status)
             VALUES(?1,?2,?3,?4,'running')",
            params![scan_id, root_id, mode, started_at],
        )?;
        Ok((scan_id, started_at))
    }

    pub fn finish_scan(&self, report: &ScanReport) -> Result<()> {
        self.conn.execute(
            "UPDATE scan_runs SET finished_at=?2,seen=?3,added=?4,updated=?5,removed=?6,
                    status=?7,error=?8 WHERE scan_id=?1",
            params![
                report.scan_id,
                report.finished_at,
                report.seen as i64,
                report.added as i64,
                report.updated as i64,
                report.removed as i64,
                report.status,
                report.error
            ],
        )?;
        Ok(())
    }

    pub fn entry(&self, root_id: &str, rel_path: &str) -> Result<Option<FileEntry>> {
        Ok(self
            .conn
            .query_row(
                &format!("SELECT {ENTRY_COLUMNS} FROM entries WHERE root_id=?1 AND path_key=?2"),
                params![root_id, normalize_path_key(rel_path)],
                map_entry,
            )
            .optional()?)
    }

    pub fn entries_for_root(&self, root_id: &str) -> Result<Vec<FileEntry>> {
        let mut statement = self.conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS} FROM entries WHERE root_id=?1"
        ))?;
        let rows = statement.query_map(params![root_id], map_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn all_entries(&self) -> Result<Vec<FileEntry>> {
        let mut statement = self
            .conn
            .prepare(&format!("SELECT {ENTRY_COLUMNS} FROM entries"))?;
        let rows = statement.query_map([], map_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn list_children(&self, root_id: &str, parent_path: &str) -> Result<Vec<FileEntry>> {
        let parent_key = if parent_path.is_empty() {
            None
        } else {
            Some(normalize_path_key(parent_path))
        };
        let mut statement = self.conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS} FROM entries
             WHERE root_id=?1 AND parent_key IS ?2 AND missing=0
             ORDER BY kind DESC,name COLLATE NOCASE"
        ))?;
        let rows = statement.query_map(params![root_id, parent_key], map_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn upsert_entry(&self, entry: &FileEntry) -> Result<bool> {
        let existed = self.entry(&entry.root_id, &entry.rel_path)?.is_some();
        self.upsert_entries(std::slice::from_ref(entry))?;
        Ok(!existed)
    }

    pub fn upsert_entries(&self, entries: &[FileEntry]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let transaction = self.conn.unchecked_transaction()?;
        {
            let mut statement = transaction.prepare_cached(&format!(
                "INSERT INTO entries({ENTRY_COLUMNS})
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
                 ON CONFLICT(file_id) DO UPDATE SET
                   root_id=excluded.root_id,rel_path=excluded.rel_path,path_key=excluded.path_key,
                   parent_key=excluded.parent_key,name=excluded.name,name_lower=excluded.name_lower,
                   ext=excluded.ext,kind=excluded.kind,size=excluded.size,mtime_ms=excluded.mtime_ms,
                   content_hash=excluded.content_hash,hash_kind=excluded.hash_kind,
                   hash_state=excluded.hash_state,text_state=excluded.text_state,
                   thumb_state=excluded.thumb_state,file_attrs=excluded.file_attrs,
                   missing=excluded.missing,updated_at=excluded.updated_at"
            ))?;
            for entry in entries {
                statement.execute(params![
                    entry.file_id,
                    entry.root_id,
                    entry.rel_path,
                    entry.path_key,
                    entry.parent_key,
                    entry.name,
                    entry.name_lower,
                    entry.ext,
                    entry.kind,
                    entry.size,
                    entry.mtime_ms,
                    entry.content_hash,
                    entry.hash_kind,
                    entry.hash_state,
                    entry.text_state,
                    entry.thumb_state,
                    entry.file_attrs,
                    i64::from(entry.missing),
                    entry.first_seen_at,
                    entry.updated_at
                ])?;
            }
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn mark_missing_except(
        &self,
        root_id: &str,
        seen: &HashSet<String>,
    ) -> Result<Vec<FileEntry>> {
        let entries = self.entries_for_root(root_id)?;
        let missing: Vec<FileEntry> = entries
            .into_iter()
            .filter(|entry| !entry.missing && !seen.contains(&entry.path_key))
            .collect();
        if missing.is_empty() {
            return Ok(Vec::new());
        }
        let transaction = self.conn.unchecked_transaction()?;
        for entry in &missing {
            transaction.execute(
                "INSERT INTO tombstones(file_id,root_id,rel_path,path_key,content_hash,size,deleted_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(file_id) DO UPDATE SET rel_path=excluded.rel_path,
                   path_key=excluded.path_key,content_hash=excluded.content_hash,
                   size=excluded.size,deleted_at=excluded.deleted_at",
                params![
                    entry.file_id,
                    entry.root_id,
                    entry.rel_path,
                    entry.path_key,
                    entry.content_hash,
                    entry.size,
                    now_iso()
                ],
            )?;
            transaction.execute(
                "UPDATE entries SET missing=1,hash_state='skipped',updated_at=?2 WHERE file_id=?1",
                params![entry.file_id, now_iso()],
            )?;
        }
        transaction.commit()?;
        Ok(missing)
    }

    pub fn clear_tombstones_for_paths(&self, root_id: &str, paths: &HashSet<String>) -> Result<()> {
        let transaction = self.conn.unchecked_transaction()?;
        for path in paths {
            transaction.execute(
                "DELETE FROM tombstones WHERE root_id=?1 AND path_key=?2",
                params![root_id, path],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn update_hash(&self, file_id: &str, content_hash: &str, hash_kind: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE entries SET content_hash=?2,hash_kind=?3,hash_state='done',
                    text_state='pending',updated_at=?4 WHERE file_id=?1",
            params![file_id, content_hash, hash_kind, now_iso()],
        )?;
        Ok(())
    }

    pub fn set_hash_state(&self, file_id: &str, state: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE entries SET hash_state=?2,updated_at=?3 WHERE file_id=?1",
            params![file_id, state, now_iso()],
        )?;
        Ok(())
    }

    pub fn set_text_state(&self, file_id: &str, state: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE entries SET text_state=?2,updated_at=?3 WHERE file_id=?1",
            params![file_id, state, now_iso()],
        )?;
        Ok(())
    }

    pub fn set_thumb_state(&self, file_id: &str, state: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE entries SET thumb_state=?2,updated_at=?3 WHERE file_id=?1",
            params![file_id, state, now_iso()],
        )?;
        Ok(())
    }

    pub fn set_document(&self, file_id: &str, body: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO documents(file_id,body,updated_at) VALUES(?1,?2,?3)
             ON CONFLICT(file_id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at",
            params![file_id, body, now_iso()],
        )?;
        self.set_text_state(file_id, "done")?;
        Ok(())
    }

    pub fn invalidate_content(&self, file_id: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE entries SET content_hash=NULL,hash_kind=NULL,hash_state='pending',
                    text_state='pending',thumb_state='pending',updated_at=?2 WHERE file_id=?1",
            params![file_id, now_iso()],
        )?;
        self.conn
            .execute("DELETE FROM documents WHERE file_id=?1", params![file_id])?;
        self.conn
            .execute("DELETE FROM docs WHERE file_id=?1", params![file_id])?;
        Ok(())
    }

    pub fn upsert_doc(&self, doc: &DocumentInput) -> Result<()> {
        let title = doc.title.clone().unwrap_or_default();
        let title_lower = title.to_lowercase();
        let path = doc.path.clone().unwrap_or_default();
        let kind = doc.kind.clone().unwrap_or_else(|| "file".into());
        let tags = doc.tags.clone().unwrap_or_default();
        let body = doc.body.clone();
        self.conn.execute(
            "INSERT INTO docs(path,kind,doc_id,project_id,file_id,title,title_lower,initials,type,date,tags,body,mtime_ms,hash)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
             ON CONFLICT(file_id) DO UPDATE SET path=excluded.path,kind=excluded.kind,
               doc_id=excluded.doc_id,project_id=excluded.project_id,title=excluded.title,
               title_lower=excluded.title_lower,initials=excluded.initials,type=excluded.type,
               date=excluded.date,tags=excluded.tags,body=excluded.body,
               mtime_ms=excluded.mtime_ms,hash=excluded.hash",
            params![
                path,
                kind,
                doc.doc_id,
                doc.project_id,
                doc.file_id,
                title,
                title_lower,
                doc.initials,
                doc.doc_type,
                doc.date,
                tags,
                body,
                doc.mtime_ms,
                doc.hash
            ],
        )?;
        Ok(())
    }

    pub fn pending_content(&self, limit: usize) -> Result<Vec<FileEntry>> {
        let mut statement = self.conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS} FROM entries
             WHERE kind='file' AND missing=0
                   AND (hash_state='pending' OR text_state='pending')
             ORDER BY updated_at LIMIT ?1"
        ))?;
        let rows = statement.query_map(params![limit as i64], map_entry)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn search_files(&self, query: &SearchQuery) -> Result<Vec<SearchHit>> {
        let mut sql = String::from(
            "SELECT file_id,root_id,rel_path,name,ext,kind,size,mtime_ms,content_hash,
                    hash_kind,text_state,missing,file_attrs FROM entries WHERE 1=1",
        );
        let mut values: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
        if !query.include_missing {
            sql.push_str(" AND missing=0");
        }
        if let Some(root_id) = &query.root_id {
            sql.push_str(" AND root_id=?");
            values.push(Box::new(root_id.clone()));
        }
        if let Some(ext) = &query.ext {
            sql.push_str(" AND ext=?");
            values.push(Box::new(ext.trim_start_matches('.').to_lowercase()));
        }
        if let Some(path) = &query.path {
            sql.push_str(" AND path_key LIKE ? ESCAPE '\\'");
            values.push(Box::new(format!("%{}%", escape_like(&path.to_lowercase()))));
        }
        if let Some(kind) = &query.kind {
            match kind.as_str() {
                "file" | "dir" | "directory" => {
                    sql.push_str(" AND kind=?");
                    values.push(Box::new(if kind == "directory" { "dir" } else { kind }.to_owned()));
                }
                "image" => sql.push_str(
                    " AND ext IN ('png','jpg','jpeg','webp','tif','tiff','bmp','gif')",
                ),
                "text" => sql.push_str(
                    " AND ext IN ('txt','md','csv','tsv','json','log','py','r','rmd','tex','yaml','yml','toml','ini','rs','js','ts')",
                ),
                _ => {}
            }
        }
        if let Some(min_size) = query.min_size {
            sql.push_str(" AND size>=?");
            values.push(Box::new(min_size));
        }
        if let Some(max_size) = query.max_size {
            sql.push_str(" AND size<=?");
            values.push(Box::new(max_size));
        }
        if let Some(after) = query.modified_after_ms {
            sql.push_str(" AND mtime_ms>=?");
            values.push(Box::new(after));
        }
        let text = query.text.trim();
        if !text.is_empty() {
            sql.push_str(" AND (name_lower LIKE ? ESCAPE '\\' OR path_key LIKE ? ESCAPE '\\')");
            let pattern = format!("%{}%", escape_like(&text.to_lowercase()));
            values.push(Box::new(pattern.clone()));
            values.push(Box::new(pattern));
        }
        sql.push_str(" ORDER BY missing ASC,mtime_ms DESC,name COLLATE NOCASE LIMIT ?");
        values.push(Box::new(i64::from(query.limit.unwrap_or(200).min(1000))));
        let mut statement = self.conn.prepare(&sql)?;
        let parameters = params_from_iter(
            values
                .iter()
                .map(|value| value.as_ref() as &dyn rusqlite::ToSql),
        );
        let rows = statement.query_map(parameters, |row| {
            let attrs = row.get::<_, Option<i64>>(12)?.unwrap_or(0);
            Ok(SearchHit {
                file_id: row.get(0)?,
                root_id: row.get(1)?,
                rel_path: row.get(2)?,
                name: row.get(3)?,
                ext: row.get(4)?,
                kind: row.get(5)?,
                size: row.get(6)?,
                mtime_ms: row.get(7)?,
                content_hash: row.get(8)?,
                hash_kind: row.get(9)?,
                text_state: row.get(10)?,
                missing: row.get::<_, i64>(11)? != 0,
                cloud: attrs & (0x0040_0000 | 0x0004_0000) != 0,
                score: 0,
                match_kind: if text.is_empty() {
                    "filter".into()
                } else {
                    "name".into()
                },
            })
        })?;
        let mut output = Vec::new();
        for row in rows {
            let mut hit = row?;
            hit.score = score_hit(text, &hit.name, &hit.rel_path);
            output.push(hit);
        }
        output.sort_by(|left, right| {
            right
                .score
                .cmp(&left.score)
                .then_with(|| right.mtime_ms.cmp(&left.mtime_ms))
                .then_with(|| left.name.cmp(&right.name))
        });
        Ok(output)
    }

    pub fn search_files_text(&self, raw: &str) -> Result<Vec<SearchHit>> {
        self.search_files(&parse_query(raw)?)
    }

    pub fn search_docs(&self, raw: &str) -> Result<Vec<DocHit>> {
        let query = parse_query(raw)?;
        let text = query.text.trim();
        let limit = i64::from(query.limit.unwrap_or(200).min(1000));
        let like = format!("%{}%", escape_like(&text.to_lowercase()));
        let mut hits: HashMap<i64, DocHit> = HashMap::new();
        if text.chars().count() >= 3 {
            if let Some(matcher) = fts_query(text) {
                let mut statement = self.conn.prepare(
                    "SELECT d.rowid,d.file_id,d.path,d.kind,d.doc_id,d.project_id,d.title,d.initials,
                            d.type,d.date,d.tags,d.mtime_ms,
                            snippet(docs_fts,2,'','','…',40),-bm25(docs_fts)
                     FROM docs d JOIN docs_fts ON docs_fts.rowid=d.rowid
                     WHERE docs_fts MATCH ?1
                     ORDER BY -bm25(docs_fts) DESC,d.mtime_ms DESC LIMIT ?2",
                )?;
                let rows = statement.query_map(params![matcher, limit], map_doc)?;
                for row in rows {
                    let hit = row?;
                    hits.insert(hit.rowid, hit);
                }
            }
        }
        let mut statement = self.conn.prepare(
            "SELECT d.rowid,d.file_id,d.path,d.kind,d.doc_id,d.project_id,d.title,d.initials,
                    d.type,d.date,d.tags,d.mtime_ms,substr(d.body,1,240),0.0
             FROM docs d
             WHERE d.title_lower LIKE ?1 ESCAPE '\\' OR d.initials LIKE ?1 ESCAPE '\\'
                   OR d.tags LIKE ?1 ESCAPE '\\' OR d.body LIKE ?1 ESCAPE '\\'
             ORDER BY d.mtime_ms DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![like, limit], map_doc)?;
        for row in rows {
            let hit = row?;
            hits.entry(hit.rowid).or_insert(hit);
        }
        let mut output: Vec<DocHit> = hits.into_values().collect();
        output.sort_by(|left, right| {
            right
                .score
                .partial_cmp(&left.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| right.mtime_ms.cmp(&left.mtime_ms))
                .then_with(|| left.title.cmp(&right.title))
        });
        output.truncate(limit as usize);
        Ok(output)
    }

    pub fn stats(&self) -> Result<IndexStats> {
        let count = |sql: &str| -> Result<u64> {
            Ok(self.conn.query_row(sql, [], |row| row.get::<_, i64>(0))? as u64)
        };
        Ok(IndexStats {
            roots: count("SELECT COUNT(*) FROM roots")?,
            entries: count("SELECT COUNT(*) FROM entries")?,
            files: count("SELECT COUNT(*) FROM entries WHERE kind='file'")?,
            dirs: count("SELECT COUNT(*) FROM entries WHERE kind='dir'")?,
            hashed: count("SELECT COUNT(*) FROM entries WHERE content_hash IS NOT NULL")?,
            missing: count("SELECT COUNT(*) FROM entries WHERE missing=1")?,
            documents: count("SELECT COUNT(*) FROM documents")?,
            db_bytes: std::fs::metadata(&self.path)
                .map(|meta| meta.len())
                .unwrap_or(0),
            thumb_bytes: count("SELECT COALESCE(SUM(bytes),0) FROM thumbs")?,
            thumbnails: count("SELECT COUNT(*) FROM thumbs")?,
            last_scan_at: self
                .conn
                .query_row("SELECT MAX(finished_at) FROM scan_runs", [], |row| {
                    row.get(0)
                })
                .ok(),
        })
    }

    pub fn rebuild_fts(&self) -> Result<()> {
        self.conn.execute_batch(
            "INSERT INTO documents_fts(documents_fts) VALUES('rebuild');
             INSERT INTO docs_fts(docs_fts) VALUES('rebuild');",
        )?;
        Ok(())
    }

    pub fn clear_derived_data(&self) -> Result<()> {
        self.conn
            .execute_batch("DELETE FROM tombstones; DELETE FROM scan_runs; DELETE FROM entries;")?;
        Ok(())
    }

    pub fn put_thumb(&self, thumb: &ThumbRecord) -> Result<Vec<ThumbRecord>> {
        self.conn.execute(
            "INSERT INTO thumbs(content_hash,file_id,width,height,format,bytes,blob_path,created_at,last_used_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(content_hash) DO UPDATE SET file_id=excluded.file_id,width=excluded.width,
               height=excluded.height,format=excluded.format,bytes=excluded.bytes,
               blob_path=excluded.blob_path,last_used_at=excluded.last_used_at",
            params![
                thumb.content_hash,
                thumb.file_id,
                thumb.width,
                thumb.height,
                thumb.format,
                thumb.bytes,
                thumb.blob_path,
                thumb.created_at,
                thumb.last_used_at
            ],
        )?;
        self.trim_thumbs()
    }

    pub fn trim_thumbs(&self) -> Result<Vec<ThumbRecord>> {
        let total: i64 =
            self.conn
                .query_row("SELECT COALESCE(SUM(bytes),0) FROM thumbs", [], |row| {
                    row.get(0)
                })?;
        if total <= THUMB_CACHE_LIMIT {
            return Ok(Vec::new());
        }
        let mut excess = total - THUMB_CACHE_LIMIT;
        let mut statement = self.conn.prepare(
            "SELECT content_hash,file_id,width,height,format,bytes,blob_path,created_at,last_used_at
             FROM thumbs ORDER BY last_used_at ASC",
        )?;
        let rows = statement.query_map([], map_thumb)?;
        let mut remove = Vec::new();
        for row in rows {
            let thumb = row?;
            excess -= thumb.bytes;
            remove.push(thumb);
            if excess <= 0 {
                break;
            }
        }
        let transaction = self.conn.unchecked_transaction()?;
        for thumb in &remove {
            transaction.execute(
                "DELETE FROM thumbs WHERE content_hash=?1",
                params![thumb.content_hash],
            )?;
        }
        transaction.commit()?;
        Ok(remove)
    }

    pub fn touch_thumb(&self, content_hash: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE thumbs SET last_used_at=?2 WHERE content_hash=?1",
            params![content_hash, now_iso()],
        )?;
        Ok(())
    }

    pub fn thumb(&self, content_hash: &str) -> Result<Option<ThumbRecord>> {
        Ok(self.conn.query_row(
            "SELECT content_hash,file_id,width,height,format,bytes,blob_path,created_at,last_used_at
             FROM thumbs WHERE content_hash=?1",
            params![content_hash],
            map_thumb,
        ).optional()?)
    }

    pub fn all_thumbs(&self) -> Result<Vec<ThumbRecord>> {
        let mut statement = self.conn.prepare(
            "SELECT content_hash,file_id,width,height,format,bytes,blob_path,created_at,last_used_at
             FROM thumbs",
        )?;
        let rows = statement.query_map([], map_thumb)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn clear_thumbs(&self) -> Result<Vec<ThumbRecord>> {
        let thumbs = self.all_thumbs()?;
        self.conn.execute("DELETE FROM thumbs", [])?;
        self.conn.execute(
            "UPDATE entries SET thumb_state='pending' WHERE thumb_state='done'",
            [],
        )?;
        Ok(thumbs)
    }
}

fn map_doc(row: &rusqlite::Row<'_>) -> rusqlite::Result<DocHit> {
    Ok(DocHit {
        rowid: row.get(0)?,
        file_id: row.get(1)?,
        path: row.get(2)?,
        kind: row.get(3)?,
        doc_id: row.get(4)?,
        project_id: row.get(5)?,
        title: row.get(6)?,
        initials: row.get(7)?,
        doc_type: row.get(8)?,
        date: row.get(9)?,
        tags: row.get(10)?,
        mtime_ms: row.get(11)?,
        snippet: row.get(12)?,
        score: row.get(13)?,
    })
}

fn map_thumb(row: &rusqlite::Row<'_>) -> rusqlite::Result<ThumbRecord> {
    Ok(ThumbRecord {
        content_hash: row.get(0)?,
        file_id: row.get(1)?,
        width: row.get(2)?,
        height: row.get(3)?,
        format: row.get(4)?,
        bytes: row.get(5)?,
        blob_path: row.get(6)?,
        created_at: row.get(7)?,
        last_used_at: row.get(8)?,
    })
}

fn list_roots_tx(transaction: &Transaction<'_>) -> Result<Vec<RootRecord>> {
    let mut statement = transaction.prepare(
        "SELECT root_id,path,path_key,kind,project_id,label,status,last_scan_at FROM roots",
    )?;
    let rows = statement.query_map([], map_root)?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(Into::into)
}

fn paths_overlap(left: &str, right: &str) -> bool {
    let left = left.trim_end_matches('/');
    let right = right.trim_end_matches('/');
    left == right
        || left.starts_with(&format!("{right}/"))
        || right.starts_with(&format!("{left}/"))
}

fn score_hit(query: &str, name: &str, path: &str) -> i64 {
    if query.is_empty() {
        return 0;
    }
    let query = query.to_lowercase();
    let name = name.to_lowercase();
    if name == query {
        1000
    } else if name.starts_with(&query) {
        800
    } else if name.contains(&query) {
        600
    } else if path.to_lowercase().contains(&query) {
        300
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::random_file_id;
    use crate::types::DocumentInput;

    fn entry(root: &str, path: &str) -> FileEntry {
        let key = normalize_path_key(path);
        FileEntry {
            file_id: random_file_id().unwrap(),
            root_id: root.into(),
            rel_path: path.into(),
            path_key: key.clone(),
            parent_key: key.rsplit_once('/').map(|(parent, _)| parent.to_owned()),
            name: path.rsplit('/').next().unwrap_or(path).into(),
            name_lower: path.rsplit('/').next().unwrap_or(path).to_lowercase(),
            ext: path
                .rsplit_once('.')
                .map(|(_, extension)| extension.to_lowercase()),
            kind: "file".into(),
            size: 3,
            mtime_ms: Some(1),
            content_hash: None,
            hash_kind: None,
            hash_state: "done".into(),
            text_state: "done".into(),
            thumb_state: "none".into(),
            file_attrs: None,
            missing: false,
            first_seen_at: now_iso(),
            updated_at: now_iso(),
        }
    }

    #[test]
    fn schema_fts_incremental_and_cascade() {
        let database = IndexDb::open_in_memory().unwrap();
        let root = tempfile::tempdir().unwrap();
        database
            .sync_roots(&[RootSpec {
                root_id: Some("self".into()),
                path: root.path().to_string_lossy().into_owned(),
                kind: RootKind::Vault,
                project_id: None,
                label: None,
            }])
            .unwrap();
        assert_eq!(
            database.get_meta("schema_version").unwrap().as_deref(),
            Some("1")
        );
        let file = entry("self", "projects/p/project.md");
        database.upsert_entry(&file).unwrap();
        database
            .set_document(&file.file_id, "实验记录 alpha")
            .unwrap();
        database
            .upsert_doc(&DocumentInput {
                file_id: file.file_id.clone(),
                path: Some(file.rel_path.clone()),
                title: Some("实验记录".into()),
                body: "实验记录 alpha".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(database.search_docs("实验记录").unwrap().len(), 1);
        assert_eq!(database.search_docs("实验").unwrap().len(), 1);
        let document_matches: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM documents_fts WHERE documents_fts MATCH 'alpha'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(document_matches, 1);
        database
            .set_document(&file.file_id, "更新后的正文")
            .unwrap();
        database
            .upsert_doc(&DocumentInput {
                file_id: file.file_id.clone(),
                path: Some(file.rel_path.clone()),
                title: Some("实验记录".into()),
                body: "更新后的正文".into(),
                ..Default::default()
            })
            .unwrap();
        assert!(database.search_docs("alpha").unwrap().is_empty());
        let document_matches: i64 = database
            .conn
            .query_row(
                "SELECT COUNT(*) FROM documents_fts WHERE documents_fts MATCH 'alpha'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(document_matches, 0);
        database
            .conn
            .execute(
                "DELETE FROM entries WHERE file_id=?1",
                params![file.file_id],
            )
            .unwrap();
        let documents: i64 = database
            .conn
            .query_row("SELECT COUNT(*) FROM documents", [], |row| row.get(0))
            .unwrap();
        let docs: i64 = database
            .conn
            .query_row("SELECT COUNT(*) FROM docs", [], |row| row.get(0))
            .unwrap();
        assert_eq!((documents, docs), (0, 0));
        assert!(database.search_docs("更新后的正文").unwrap().is_empty());
    }

    #[test]
    fn trigram_short_chinese_and_special_characters() {
        let database = IndexDb::open_in_memory().unwrap();
        let root = tempfile::tempdir().unwrap();
        database
            .sync_roots(&[RootSpec {
                root_id: Some("self".into()),
                path: root.path().to_string_lossy().into_owned(),
                kind: RootKind::Vault,
                project_id: None,
                label: None,
            }])
            .unwrap();
        let file = entry("self", "note.md");
        database.upsert_entry(&file).unwrap();
        database
            .upsert_doc(&DocumentInput {
                file_id: file.file_id.clone(),
                path: Some("note.md".into()),
                title: Some("中文标题".into()),
                body: "量子计算 a+b 100% _x_ \"quoted\"".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(database.search_docs("中文标").unwrap().len(), 1);
        assert_eq!(database.search_docs("中文").unwrap().len(), 1);
        assert!(database.search_docs("a+b").is_ok());
        assert!(database.search_docs("\"quoted\"").is_ok());
        assert!(database.search_docs("100%").is_ok());
    }

    #[test]
    fn duplicate_and_overlapping_roots_are_rejected() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir(temp.path().join("a")).unwrap();
        std::fs::create_dir(temp.path().join("b")).unwrap();
        let database = IndexDb::open_in_memory().unwrap();
        let roots = vec![
            RootSpec {
                root_id: Some("root_a".into()),
                path: temp.path().join("a").to_string_lossy().into_owned(),
                kind: RootKind::Data,
                project_id: None,
                label: None,
            },
            RootSpec {
                root_id: Some("root_b".into()),
                path: temp.path().join("b").to_string_lossy().into_owned(),
                kind: RootKind::Data,
                project_id: None,
                label: None,
            },
        ];
        assert_eq!(database.sync_roots(&roots).unwrap().len(), 2);
        let mut overlap = roots.clone();
        overlap[1].path = temp.path().join("a").to_string_lossy().into_owned();
        assert!(database.sync_roots(&overlap).is_err());
    }

    #[test]
    fn newer_schema_is_rejected_without_silent_migration() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("index.db");
        let connection = Connection::open(&path).unwrap();
        connection
            .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        drop(connection);
        assert!(IndexDb::open(path).is_err());
    }

    #[test]
    fn missing_entries_get_tombstones() {
        let temp = tempfile::tempdir().unwrap();
        let database = IndexDb::open_in_memory().unwrap();
        database
            .sync_roots(&[RootSpec {
                root_id: Some("self".into()),
                path: temp.path().to_string_lossy().into_owned(),
                kind: RootKind::Vault,
                project_id: None,
                label: None,
            }])
            .unwrap();
        let file = entry("self", "a.txt");
        database.upsert_entry(&file).unwrap();
        let missing = database
            .mark_missing_except("self", &HashSet::new())
            .unwrap();
        assert_eq!(missing.len(), 1);
        let count: i64 = database
            .conn
            .query_row("SELECT COUNT(*) FROM tombstones", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }
}

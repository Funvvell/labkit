mod preview;
mod scan;
mod thumbnail;

pub use preview::{preview_file, Preview};
pub use thumbnail::{generate_thumbnail, ThumbnailResult};

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use labkit_index_core::{
    DocHit, FileEntry, IndexDb, IndexStats, RootRecord, RootSpec, RootStatus, ScanReport, SearchHit,
};
use labkit_path_guard::PathGuard;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::AppHandle;

use crate::error::{AppError, Result};
use crate::events::{
    emit_index_changed, emit_index_error, emit_root_status, emit_scan_complete, RootStatusChanged,
};
use crate::vault;
use scan::{process_content_entry, reconcile_root};

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

fn record_scan_error(report: &mut ScanReport, message: String) {
    match report.error.as_mut() {
        Some(existing) => {
            existing.push_str("; ");
            existing.push_str(&message);
        }
        None => report.error = Some(message),
    }
    report.status = "error".into();
}

#[derive(Clone)]
pub struct IndexManager {
    inner: Arc<ManagerInner>,
}

struct ManagerInner {
    actor: Mutex<()>,
    state: Mutex<ManagerState>,
    cancel: AtomicBool,
    active: AtomicBool,
    app: Mutex<Option<AppHandle>>,
    event_sender: Mutex<Option<mpsc::SyncSender<()>>>,
    db_path: Mutex<Option<PathBuf>>,
    loops_started: AtomicBool,
}

struct ManagerState {
    vault_root: Option<PathBuf>,
    root_specs: Vec<RootSpec>,
    db: Option<IndexDb>,
    watchers: Vec<RecommendedWatcher>,
}

impl IndexManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(ManagerInner {
                actor: Mutex::new(()),
                state: Mutex::new(ManagerState {
                    vault_root: None,
                    root_specs: Vec::new(),
                    db: None,
                    watchers: Vec::new(),
                }),
                cancel: AtomicBool::new(false),
                active: AtomicBool::new(false),
                app: Mutex::new(None),
                event_sender: Mutex::new(None),
                db_path: Mutex::new(None),
                loops_started: AtomicBool::new(false),
            }),
        }
    }

    pub fn set_app(&self, app: AppHandle) {
        *lock(&self.inner.app) = Some(app);
        let (sender, receiver) = mpsc::sync_channel(1024);
        *lock(&self.inner.event_sender) = Some(sender);
        if self.inner.loops_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let manager = self.clone();
        std::thread::spawn(move || {
            let mut pending = false;
            loop {
                match receiver.recv_timeout(Duration::from_millis(500)) {
                    Ok(()) => pending = true,
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if pending {
                            pending = false;
                            manager.reconcile_background();
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });
        let worker = self.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(400));
            worker.process_pending_background();
        });
    }

    pub fn set_vault(&self, root: impl AsRef<Path>) -> Result<()> {
        let _actor = lock(&self.inner.actor);
        let root = PathGuard::new(root)?.root().to_path_buf();
        let mut state = lock(&self.inner.state);
        let unchanged = state.vault_root.as_deref() == Some(root.as_path()) && state.db.is_some();
        if unchanged {
            return Ok(());
        }
        let root_changed = state.vault_root.as_deref() != Some(root.as_path());
        if root_changed {
            state.root_specs.clear();
            let existing_db = root.join(".labkit").join("index.db");
            if existing_db.is_file() && Self::ensure_safe_index_path(&existing_db).is_ok() {
                if let Ok(reader) = IndexDb::open_reader(&existing_db) {
                    if let Ok(roots) = reader.list_roots() {
                        for existing in roots
                            .into_iter()
                            .filter(|root| root.kind == labkit_index_core::RootKind::Data)
                        {
                            state.root_specs.push(RootSpec {
                                root_id: Some(existing.root_id),
                                path: existing.path,
                                kind: labkit_index_core::RootKind::Data,
                                project_id: existing.project_id,
                                label: existing.label,
                            });
                        }
                    }
                }
            }
        } else {
            state
                .root_specs
                .retain(|spec| spec.kind == labkit_index_core::RootKind::Data);
        }
        state.vault_root = Some(root.clone());
        state.root_specs.push(RootSpec {
            root_id: Some("self".into()),
            path: root.to_string_lossy().into_owned(),
            kind: labkit_index_core::RootKind::Vault,
            project_id: None,
            label: Some("LabKit Vault".into()),
        });
        state.db = None;
        state.watchers.clear();
        self.ensure_database_locked(&mut state)?;
        let specs = state.root_specs.clone();
        if let Some(db) = state.db.as_ref() {
            db.sync_roots(&specs)?;
        }
        self.restart_watchers_locked(&mut state);
        self.emit_all_root_status(&state);
        Ok(())
    }

    pub fn sync_roots(&self, mut roots: Vec<RootSpec>) -> Result<Vec<RootRecord>> {
        let _actor = lock(&self.inner.actor);
        let mut state = lock(&self.inner.state);
        let vault_root = state.vault_root.clone().ok_or_else(|| {
            AppError::new("INDEX_OFFLINE", "open a vault before syncing index roots")
        })?;
        for spec in &roots {
            if spec.kind == labkit_index_core::RootKind::Data && Path::new(&spec.path).exists() {
                PathGuard::new(&spec.path)?;
            }
        }
        self.ensure_database_locked(&mut state)?;
        roots.retain(|spec| spec.kind == labkit_index_core::RootKind::Data);
        roots.push(RootSpec {
            root_id: Some("self".into()),
            path: vault_root.to_string_lossy().into_owned(),
            kind: labkit_index_core::RootKind::Vault,
            project_id: None,
            label: Some("LabKit Vault".into()),
        });
        let records = state
            .db
            .as_ref()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?
            .sync_roots(&roots)?;
        state.root_specs = roots;
        self.restart_watchers_locked(&mut state);
        self.emit_all_root_status(&state);
        self.request_reconcile();
        Ok(records)
    }

    pub fn scan(&self, root_id: Option<String>) -> Result<ScanReport> {
        let _actor = lock(&self.inner.actor);
        let mut state = lock(&self.inner.state);
        self.inner.cancel.store(false, Ordering::SeqCst);
        self.inner.active.store(true, Ordering::SeqCst);
        let result = self.run_scan_locked(&mut state, root_id.as_deref(), "scan", false);
        self.inner.active.store(false, Ordering::SeqCst);
        result
    }

    pub fn cancel(&self) -> bool {
        if !self.inner.active.load(Ordering::SeqCst) {
            return false;
        }
        self.inner.cancel.store(true, Ordering::SeqCst);
        true
    }

    pub fn rebuild(&self) -> Result<ScanReport> {
        let _actor = lock(&self.inner.actor);
        let mut state = lock(&self.inner.state);
        if let Some(db) = state.db.as_ref() {
            if let Err(error) = db.quick_check() {
                if error.is_corruption() {
                    self.recover_database_locked(&mut state)?;
                } else {
                    return Err(error.into());
                }
            }
        }
        self.inner.cancel.store(false, Ordering::SeqCst);
        self.inner.active.store(true, Ordering::SeqCst);
        let result = self.run_scan_locked(&mut state, None, "rebuild", true);
        self.inner.active.store(false, Ordering::SeqCst);
        result
    }

    fn run_scan_locked(
        &self,
        state: &mut ManagerState,
        root_id: Option<&str>,
        mode: &str,
        clear: bool,
    ) -> Result<ScanReport> {
        self.ensure_database_locked(state)?;
        let db = state
            .db
            .as_ref()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?;
        let roots = db.list_roots()?;
        if let Some(root_id) = root_id {
            if !roots.iter().any(|root| root.root_id == root_id) {
                return Err(AppError::not_found(format!("root not found: {root_id}")));
            }
        }
        let (scan_id, started_at) = db.start_scan(root_id, mode)?;
        if clear {
            db.clear_derived_data()?;
            db.rebuild_fts()?;
        }
        let mut report = ScanReport {
            scan_id: scan_id.clone(),
            root_id: root_id.map(str::to_owned),
            seen: 0,
            added: 0,
            updated: 0,
            removed: 0,
            status: "running".into(),
            started_at,
            finished_at: None,
            error: None,
        };
        let ignore_file = state
            .vault_root
            .as_ref()
            .map(|root| root.join(".labkit").join(".labkitignore"));
        for root in roots
            .iter()
            .filter(|root| root_id.is_none() || root.root_id == root_id.unwrap_or_default())
        {
            if self.inner.cancel.load(Ordering::Relaxed) {
                report.status = "cancelled".into();
                break;
            }
            if !Path::new(&root.path).is_dir() {
                db.update_root_status(&root.root_id, RootStatus::Missing)?;
                self.emit_root(
                    &root.root_id,
                    RootStatus::Missing,
                    Some("root directory is unavailable".into()),
                );
                record_scan_error(
                    &mut report,
                    format!("root {}: root directory is unavailable", root.root_id),
                );
                continue;
            }
            match reconcile_root(
                db,
                root,
                ignore_file.as_deref(),
                &self.inner.cancel,
                self.app().as_ref(),
                &scan_id,
            ) {
                Ok(outcome) => {
                    report.seen += outcome.seen;
                    report.added += outcome.added;
                    report.updated += outcome.updated;
                    report.removed += outcome.removed;
                    db.mark_root_scanned(&root.root_id, &scan::now())?;
                    self.emit_root(&root.root_id, RootStatus::Active, None);
                    if outcome.cancelled || self.inner.cancel.load(Ordering::Relaxed) {
                        report.status = "cancelled".into();
                        break;
                    }
                }
                Err(error) => {
                    db.update_root_status(&root.root_id, RootStatus::Offline)?;
                    self.emit_root(&root.root_id, RootStatus::Offline, Some(error.to_string()));
                    self.emit_error("scan", "IO", &error.to_string(), false);
                    record_scan_error(&mut report, format!("root {}: {error}", root.root_id));
                }
            }
        }
        if report.status != "cancelled" {
            if let Err(error) = self.process_pending_locked(state, 500) {
                self.emit_error("scan", "IO", &error.to_string(), false);
                record_scan_error(&mut report, format!("pending content: {error}"));
            }
            if report.error.is_none() {
                report.status = "done".into();
            }
        }
        if self.inner.cancel.load(Ordering::Relaxed) {
            report.status = "cancelled".into();
        }
        report.finished_at = Some(scan::now());
        db.finish_scan(&report)?;
        if let Some(app) = self.app() {
            emit_scan_complete(&app, report.clone());
        }
        Ok(report)
    }

    fn process_pending_locked(&self, state: &ManagerState, limit: usize) -> Result<()> {
        let Some(db) = state.db.as_ref() else {
            return Ok(());
        };
        let roots: HashMap<String, RootRecord> = db
            .list_roots()?
            .into_iter()
            .map(|root| (root.root_id.clone(), root))
            .collect();
        let mut processed = 0;
        let mut changed_paths = Vec::new();
        while processed < limit && !self.inner.cancel.load(Ordering::Relaxed) {
            let pending = db.pending_content((limit - processed).min(100))?;
            if pending.is_empty() {
                break;
            }
            for entry in pending {
                let Some(root) = roots.get(&entry.root_id) else {
                    continue;
                };
                let guard = match PathGuard::new(&root.path) {
                    Ok(guard) => guard,
                    Err(error) => {
                        self.emit_error("content", "OUT_OF_SCOPE", &error.to_string(), false);
                        let _ = db.set_hash_state(&entry.file_id, "skipped");
                        let _ = db.set_text_state(&entry.file_id, "none");
                        continue;
                    }
                };
                if let Err(error) = process_content_entry(db, &entry, root, &guard) {
                    let _ = db.set_hash_state(&entry.file_id, "skipped");
                    self.emit_error("content", "IO", &error.to_string(), false);
                }
                processed += 1;
                changed_paths.push(entry.rel_path.clone());
                if self.inner.cancel.load(Ordering::Relaxed) || processed >= limit {
                    break;
                }
            }
        }
        if !changed_paths.is_empty() {
            if let Some(app) = self.app() {
                emit_index_changed(&app, None, changed_paths);
            }
        }
        Ok(())
    }

    fn process_pending_background(&self) {
        if !self.inner.active.load(Ordering::SeqCst) {
            if let Ok(_actor) = self.inner.actor.try_lock() {
                let state = lock(&self.inner.state);
                if state.db.is_some() {
                    let _ = self.process_pending_locked(&state, 100);
                }
            }
        }
    }

    fn reconcile_background(&self) {
        let _actor = lock(&self.inner.actor);
        if self.inner.active.load(Ordering::SeqCst) {
            return;
        }
        let state = lock(&self.inner.state);
        if state.db.is_none() {
            return;
        }
        let Ok(roots) = state.db.as_ref().map(IndexDb::list_roots).transpose() else {
            return;
        };
        let Some(roots) = roots else { return };
        let ignore_file = state
            .vault_root
            .as_ref()
            .map(|root| root.join(".labkit").join(".labkitignore"));
        let scan_id = format!(
            "watch_{}",
            labkit_index_core::error::random_id("x").unwrap_or_else(|_| "unknown".into())
        );
        let mut report = ScanReport {
            scan_id,
            root_id: None,
            seen: 0,
            added: 0,
            updated: 0,
            removed: 0,
            status: "done".into(),
            started_at: scan::now(),
            finished_at: None,
            error: None,
        };
        if let Some(db) = state.db.as_ref() {
            for root in roots {
                if !Path::new(&root.path).is_dir() {
                    continue;
                }
                match reconcile_root(
                    db,
                    &root,
                    ignore_file.as_deref(),
                    &AtomicBool::new(false),
                    self.app().as_ref(),
                    &report.scan_id,
                ) {
                    Ok(outcome) => {
                        report.seen += outcome.seen;
                        report.added += outcome.added;
                        report.updated += outcome.updated;
                        report.removed += outcome.removed;
                    }
                    Err(error) => self.emit_error("reconcile", "IO", &error.to_string(), false),
                }
            }
            let _ = self.process_pending_locked(&state, 200);
        }
        report.finished_at = Some(scan::now());
        if let Some(app) = self.app() {
            emit_scan_complete(&app, report);
        }
    }

    pub fn request_reconcile(&self) {
        if let Some(sender) = lock(&self.inner.event_sender).as_ref() {
            let _ = sender.try_send(());
        }
    }

    fn restart_watchers_locked(&self, state: &mut ManagerState) {
        state.watchers.clear();
        let Some(sender) = lock(&self.inner.event_sender).as_ref().cloned() else {
            return;
        };
        let roots = match state.db.as_ref().map(IndexDb::list_roots) {
            Some(Ok(roots)) => roots,
            _ => return,
        };
        for root in roots {
            if !Path::new(&root.path).is_dir() {
                continue;
            }
            let callback_sender = sender.clone();
            let handler = move |event: notify::Result<notify::Event>| {
                let Ok(event) = event else { return };
                let relevant = event.paths.iter().any(|path| !path.components().any(|component| {
                    matches!(component, Component::Normal(name) if name.eq_ignore_ascii_case(".labkit"))
                }));
                if relevant {
                    let _ = callback_sender.try_send(());
                }
            };
            match notify::recommended_watcher(handler) {
                Ok(mut watcher) => {
                    if watcher
                        .watch(Path::new(&root.path), RecursiveMode::Recursive)
                        .is_ok()
                    {
                        state.watchers.push(watcher);
                    }
                }
                Err(error) => self.emit_error("watcher", "IO", &error.to_string(), false),
            }
        }
    }

    fn ensure_database_locked(&self, state: &mut ManagerState) -> Result<()> {
        if state.db.is_some() {
            return Ok(());
        }
        let vault_root = state
            .vault_root
            .clone()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "open a vault before using the index"))?;
        let directory = vault::internal_directory(&vault_root, &[])?;
        let path = directory.join("index.db");
        Self::ensure_safe_index_path(&path)?;
        match IndexDb::open(&path) {
            Ok(db) => state.db = Some(db),
            Err(error) if error.is_corruption() => {
                self.quarantine_database(&path)?;
                self.emit_error("database", "IO", &error.to_string(), true);
                state.db = Some(IndexDb::open(&path)?);
            }
            Err(error) => return Err(error.into()),
        }
        if !state.root_specs.is_empty() {
            let specs = state.root_specs.clone();
            state
                .db
                .as_ref()
                .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?
                .sync_roots(&specs)?;
        }
        *lock(&self.inner.db_path) = Some(path);
        Ok(())
    }

    fn recover_database_locked(&self, state: &mut ManagerState) -> Result<()> {
        let Some(vault_root) = state.vault_root.clone() else {
            return Ok(());
        };
        let specs = state.root_specs.clone();
        state.db = None;
        state.watchers.clear();
        let directory = vault::internal_directory(&vault_root, &[])?;
        let path = directory.join("index.db");
        Self::ensure_safe_index_path(&path)?;
        self.quarantine_database(&path)?;
        self.emit_error(
            "database",
            "IO",
            "corrupt index database was quarantined",
            true,
        );
        state.db = Some(IndexDb::open(&path)?);
        if !specs.is_empty() {
            state
                .db
                .as_ref()
                .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?
                .sync_roots(&specs)?;
        }
        self.restart_watchers_locked(state);
        *lock(&self.inner.db_path) = Some(path);
        Ok(())
    }

    fn quarantine_database(&self, path: &Path) -> Result<()> {
        if path.exists() {
            let suffix = crate::vault::atomic::random_token()?;
            let quarantine = path.with_file_name(format!("index.db.corrupt-{suffix}"));
            fs::rename(path, &quarantine)?;
        }
        for sidecar in labkit_index_core::error::db_sidecars(path) {
            if sidecar.exists() {
                let _ = fs::remove_file(sidecar);
            }
        }
        Ok(())
    }

    fn ensure_safe_index_path(path: &Path) -> Result<()> {
        match fs::symlink_metadata(path) {
            Ok(metadata) if labkit_path_guard::is_reparse_point(&metadata) => Err(AppError::new(
                "OUT_OF_SCOPE",
                "index database is a link or reparse point",
            )),
            Ok(metadata) if !metadata.is_file() => Err(AppError::new(
                "INVALID_FORMAT",
                "index database path is not a regular file",
            )),
            Ok(_) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    fn read_db(&self) -> Result<IndexDb> {
        let path = lock(&self.inner.db_path)
            .clone()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?;
        Self::ensure_safe_index_path(&path)?;
        Ok(IndexDb::open_reader(path)?)
    }

    pub fn list_dir(&self, root_id: &str, path: &str) -> Result<Vec<FileEntry>> {
        Ok(self.read_db()?.list_children(root_id, path)?)
    }

    pub fn search_files(&self, query: &str) -> Result<Vec<SearchHit>> {
        Ok(self.read_db()?.search_files_text(query)?)
    }

    pub fn search_docs(&self, query: &str) -> Result<Vec<DocHit>> {
        Ok(self.read_db()?.search_docs(query)?)
    }

    pub fn preview(&self, root_id: &str, path: &str) -> Result<Preview> {
        let root = self
            .read_db()?
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        preview_file(root_id, &guard, path)
    }

    pub fn thumbnail(&self, root_id: &str, path: &str) -> Result<ThumbnailResult> {
        let _actor = lock(&self.inner.actor);
        let state = lock(&self.inner.state);
        let vault_root = state.vault_root.clone().ok_or_else(|| {
            AppError::new("INDEX_OFFLINE", "open a vault before creating thumbnails")
        })?;
        let db = state
            .db
            .as_ref()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?;
        let root = db
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        let directory = vault::internal_directory(&vault_root, &["thumbs"])?;
        let (result, mut record) = generate_thumbnail(root_id, &guard, path, &directory)?;
        record.file_id = db.entry(root_id, path)?.map(|entry| entry.file_id);
        let evicted = db.put_thumb(&record)?;
        for thumb in evicted {
            let _ = fs::remove_file(thumb.blob_path);
        }
        if let Some(file_id) = &record.file_id {
            db.set_thumb_state(file_id, "done")?;
        }
        Ok(result)
    }

    pub fn stats(&self) -> Result<IndexStats> {
        Ok(self.read_db()?.stats()?)
    }

    pub fn clear_thumbs(&self) -> Result<u64> {
        let _actor = lock(&self.inner.actor);
        let state = lock(&self.inner.state);
        let db = state
            .db
            .as_ref()
            .ok_or_else(|| AppError::new("INDEX_OFFLINE", "index database is unavailable"))?;
        let thumbs = db.clear_thumbs()?;
        for thumb in &thumbs {
            let _ = fs::remove_file(&thumb.blob_path);
        }
        Ok(thumbs.len() as u64)
    }

    pub fn file_abs_path(&self, root_id: &str, path: &str) -> Result<std::path::PathBuf> {
        let root = self
            .read_db()?
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        let resolved = guard.resolve(path)?;
        if !resolved.path.is_file() {
            return Err(AppError::invalid(format!("not a file: {path}")));
        }
        Ok(resolved.path)
    }

    pub fn file_read_binary(&self, root_id: &str, path: &str, limit: u64) -> Result<Vec<u8>> {
        let root = self
            .read_db()?
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        let resolved = guard.resolve(path)?;
        let metadata = fs::metadata(&resolved.path)?;
        if !metadata.is_file() {
            return Err(AppError::invalid(format!("not a file: {path}")));
        }
        if metadata.len() > limit {
            return Err(AppError::invalid(format!(
                "file is too large to read in memory ({} bytes, limit {limit})",
                metadata.len()
            )));
        }
        fs::read(&resolved.path).map_err(AppError::io)
    }

    pub fn file_open(&self, root_id: &str, path: &str) -> Result<()> {
        let root = self
            .read_db()?
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        let resolved = guard.resolve(path)?;
        if !resolved.path.exists() {
            return Err(AppError::not_found(format!("path not found: {path}")));
        }
        open::that(&resolved.path).map_err(AppError::io)
    }

    pub fn file_reveal(&self, root_id: &str, path: &str) -> Result<()> {
        let root = self
            .read_db()?
            .root(root_id)?
            .ok_or_else(|| AppError::not_found(format!("root not found: {root_id}")))?;
        let guard = PathGuard::new(&root.path)?;
        let resolved = guard.resolve(path)?;
        if !resolved.path.exists() {
            return Err(AppError::not_found(format!("path not found: {path}")));
        }
        #[cfg(windows)]
        {
            let argument = if resolved.path.is_dir() {
                resolved.path.to_string_lossy().into_owned()
            } else {
                format!("/select,{}", resolved.path.to_string_lossy())
            };
            std::process::Command::new("explorer.exe")
                .arg(argument)
                .spawn()
                .map_err(AppError::io)?;
        }
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg("-R")
                .arg(&resolved.path)
                .spawn()
                .map_err(AppError::io)?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(&resolved.path)
                .spawn()
                .map_err(AppError::io)?;
        }
        Ok(())
    }

    fn app(&self) -> Option<AppHandle> {
        lock(&self.inner.app).clone()
    }

    fn emit_root(&self, root_id: &str, status: RootStatus, message: Option<String>) {
        if let Some(app) = self.app() {
            emit_root_status(
                &app,
                RootStatusChanged {
                    root_id: root_id.to_owned(),
                    status,
                    message,
                },
            );
        }
    }

    fn emit_all_root_status(&self, state: &ManagerState) {
        if let (Some(app), Some(db)) = (self.app(), state.db.as_ref()) {
            if let Ok(roots) = db.list_roots() {
                for root in roots {
                    emit_root_status(
                        &app,
                        RootStatusChanged {
                            root_id: root.root_id,
                            status: root.status,
                            message: None,
                        },
                    );
                }
            }
        }
    }

    fn emit_error(&self, scope: &str, code: &str, message: &str, recovered: bool) {
        if let Some(app) = self.app() {
            emit_index_error(&app, scope, code, message, recovered);
        }
    }
}

impl Default for IndexManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault;

    fn fixture() -> (tempfile::TempDir, IndexManager) {
        let temp = tempfile::tempdir().unwrap();
        let session = vault::create_vault(temp.path(), "vault", false).unwrap();
        let manager = IndexManager::new();
        manager.set_vault(&session.root).unwrap();
        (temp, manager)
    }

    #[test]
    fn scan_reconcile_error_is_reported_as_error() {
        let (_temp, manager) = fixture();
        let root = lock(&manager.inner.state).vault_root.clone().unwrap();
        fs::write(root.join(".labkit/.labkitignore"), "[\n").unwrap();

        let report = manager.scan(None).unwrap();

        assert_eq!(report.status, "error");
        assert!(report
            .error
            .as_deref()
            .is_some_and(|error| error.contains("self")));
        assert_eq!(
            lock(&manager.inner.state)
                .db
                .as_ref()
                .unwrap()
                .root("self")
                .unwrap()
                .unwrap()
                .status,
            RootStatus::Offline
        );
    }

    #[test]
    fn cancelled_scan_is_not_reported_as_done() {
        let (_temp, manager) = fixture();
        let _actor = lock(&manager.inner.actor);
        let mut state = lock(&manager.inner.state);
        manager.inner.cancel.store(true, Ordering::SeqCst);

        let report = manager
            .run_scan_locked(&mut state, None, "scan", false)
            .unwrap();

        assert_eq!(report.status, "cancelled");
        assert!(report.error.is_none());
    }

    #[test]
    fn scan_rename_missing_and_corrupt_rebuild() {
        let (_temp, manager) = fixture();
        let root = {
            let state = lock(&manager.inner.state);
            state.vault_root.clone().unwrap()
        };
        fs::create_dir_all(root.join("projects/p/data")).unwrap();
        fs::write(root.join("projects/p/data/a.txt"), "same").unwrap();
        manager.scan(None).unwrap();
        let before = manager.search_files("a.txt").unwrap();
        let old_id = before[0].file_id.clone();
        fs::rename(
            root.join("projects/p/data/a.txt"),
            root.join("projects/p/data/b.txt"),
        )
        .unwrap();
        manager.scan(None).unwrap();
        let after = manager.search_files("b.txt").unwrap();
        assert_eq!(after[0].file_id, old_id);
        fs::remove_file(root.join("projects/p/data/b.txt")).unwrap();
        manager.scan(None).unwrap();
        assert!(manager.search_files("b.txt").unwrap().is_empty());
        assert!(manager.stats().unwrap().missing > 0);
        let db_path = root.join(".labkit/index.db");
        {
            let mut state = lock(&manager.inner.state);
            state.db = None;
        }
        fs::write(&db_path, b"not a sqlite database").unwrap();
        manager.rebuild().unwrap();
        assert_eq!(manager.stats().unwrap().roots, 1);
    }

    #[cfg(windows)]
    #[test]
    fn cloud_placeholder_is_marked_without_preview_read() {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn SetFileAttributesW(name: *const u16, attributes: u32) -> i32;
        }
        let (_temp, manager) = fixture();
        let root = lock(&manager.inner.state).vault_root.clone().unwrap();
        let file = root.join("projects/p/cloud.txt");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, b"not utf8: \xff").unwrap();
        let wide: Vec<u16> = file
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let set = unsafe { SetFileAttributesW(wide.as_ptr(), 0x0040_0000) != 0 };
        if !set || !labkit_path_guard::is_cloud_placeholder(&fs::symlink_metadata(&file).unwrap()) {
            return;
        }
        manager.scan(None).unwrap();
        let hits = manager.search_files("cloud.txt").unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].cloud);
        assert_eq!(hits[0].text_state, "cloud");
        let preview = manager.preview("self", "projects/p/cloud.txt").unwrap();
        assert_eq!(preview.kind, "cloud");
        assert!(preview.text.is_none());
        let _ = unsafe { SetFileAttributesW(wide.as_ptr(), 0x0000_0020) };
    }

    #[test]
    fn directory_move_preserves_unique_file_ids_and_ignore_rules_apply() {
        let (_temp, manager) = fixture();
        let root = lock(&manager.inner.state).vault_root.clone().unwrap();
        fs::create_dir_all(root.join("projects/p/a/old/sub")).unwrap();
        fs::write(root.join("projects/p/a/old/sub/one.txt"), "duplicate").unwrap();
        fs::write(root.join("projects/p/a/old/sub/two.txt"), "duplicate").unwrap();
        fs::write(root.join("projects/p/a/old/skip.tmp"), "ignored").unwrap();
        fs::write(root.join(".labkit/.labkitignore"), "*.tmp\nignored/**\n").unwrap();
        manager.scan(None).unwrap();
        let one = manager.search_files("one.txt").unwrap()[0].file_id.clone();
        let two = manager.search_files("two.txt").unwrap()[0].file_id.clone();
        assert_ne!(one, two);
        assert!(manager.search_files("skip.tmp").unwrap().is_empty());
        fs::create_dir_all(root.join("projects/p/b")).unwrap();
        fs::rename(root.join("projects/p/a/old"), root.join("projects/p/b/old")).unwrap();
        manager.scan(None).unwrap();
        assert_eq!(manager.search_files("one.txt").unwrap()[0].file_id, one);
        assert_eq!(manager.search_files("two.txt").unwrap()[0].file_id, two);
    }

    #[test]
    fn external_root_registry_survives_manager_restart() {
        let (temp, manager) = fixture();
        let vault_root = lock(&manager.inner.state).vault_root.clone().unwrap();
        let data_root = temp.path().join("data");
        fs::create_dir(&data_root).unwrap();
        manager
            .sync_roots(vec![RootSpec {
                root_id: Some("root_data".into()),
                path: data_root.to_string_lossy().into_owned(),
                kind: labkit_index_core::RootKind::Data,
                project_id: None,
                label: Some("Data".into()),
            }])
            .unwrap();
        drop(manager);
        let restarted = IndexManager::new();
        restarted.set_vault(&vault_root).unwrap();
        assert!(restarted
            .read_db()
            .unwrap()
            .root("root_data")
            .unwrap()
            .is_some());
    }

    #[test]
    fn scan_cancel_and_thumbnail_lifecycle() {
        let (_temp, manager) = fixture();
        let root = lock(&manager.inner.state).vault_root.clone().unwrap();
        fs::create_dir_all(root.join("projects/p")).unwrap();
        let image = image::DynamicImage::new_rgb8(4, 3);
        image.save(root.join("projects/p/image.png")).unwrap();
        manager.scan(None).unwrap();
        let preview = manager.preview("self", "projects/p/image.png").unwrap();
        assert_eq!((preview.width, preview.height), (Some(4), Some(3)));
        let thumbnail = manager.thumbnail("self", "projects/p/image.png").unwrap();
        assert!(thumbnail.data_url.starts_with("data:image/png;base64,"));
        assert!(manager.stats().unwrap().thumb_bytes > 0);
        assert_eq!(manager.clear_thumbs().unwrap(), 1);
        assert_eq!(manager.stats().unwrap().thumb_bytes, 0);
        let cancel = AtomicBool::new(true);
        let state = lock(&manager.inner.state);
        let db = state.db.as_ref().unwrap();
        let root_record = db.root("self").unwrap().unwrap();
        let outcome =
            scan::reconcile_root(db, &root_record, None, &cancel, None, "cancel-test").unwrap();
        assert!(outcome.cancelled);
        drop(state);
        manager.inner.active.store(true, Ordering::SeqCst);
        assert!(manager.cancel());
        manager.inner.active.store(false, Ordering::SeqCst);
    }

    #[test]
    #[ignore]
    fn destructive_guarded_vault() {
        fn collect_markdown(root: &Path, directory: &Path, files: &mut Vec<(PathBuf, Vec<u8>)>) {
            for entry in fs::read_dir(directory).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                let metadata = fs::symlink_metadata(&path).unwrap();
                if labkit_path_guard::is_reparse_point(&metadata) {
                    continue;
                }
                if metadata.is_dir() {
                    if !entry
                        .file_name()
                        .to_string_lossy()
                        .eq_ignore_ascii_case(".labkit")
                    {
                        collect_markdown(root, &path, files);
                    }
                } else if path.extension().and_then(|value| value.to_str()) == Some("md") {
                    files.push((
                        path.strip_prefix(root).unwrap().to_path_buf(),
                        fs::read(&path).unwrap(),
                    ));
                }
            }
        }

        let supplied = PathBuf::from(
            std::env::var_os("LABKIT_TEST_VAULT").expect("LABKIT_TEST_VAULT is required"),
        );
        let supplied = supplied
            .canonicalize()
            .expect("LABKIT_TEST_VAULT must exist");
        let guard = std::env::temp_dir().join("labkit-tests");
        let guard = guard
            .canonicalize()
            .expect("temp_dir/labkit-tests must exist");
        assert!(supplied.starts_with(&guard), "{}", supplied.display());
        assert_ne!(supplied, guard);

        let temp = tempfile::Builder::new()
            .prefix("destructive-vault-")
            .tempdir_in(&supplied)
            .unwrap();
        let session = vault::create_vault(temp.path(), "vault", false).unwrap();
        let root = session.root.clone();
        fs::create_dir_all(root.join("projects/p/records")).unwrap();
        fs::write(
            root.join("projects/p/project.md"),
            "# Rebuild proof project\n\nMarkdown source must survive index destruction.\n",
        )
        .unwrap();
        fs::write(
            root.join("projects/p/records/result.md"),
            "# Rebuild proof record\n\nUnique markdown-body-token-4729.\n",
        )
        .unwrap();
        let mut before = Vec::new();
        collect_markdown(&root, &root, &mut before);

        let manager = IndexManager::new();
        manager.set_vault(&root).unwrap();
        let report = manager.scan(None).unwrap();
        assert_eq!(report.status, "done");
        assert!(!manager
            .search_docs("unique markdown-body-token-4729")
            .unwrap()
            .is_empty());

        let db_path = root.join(".labkit/index.db");
        {
            let mut state = lock(&manager.inner.state);
            state.db = None;
            state.watchers.clear();
        }
        fs::write(&db_path, b"not a sqlite database").unwrap();
        let report = manager.rebuild().unwrap();
        assert_eq!(report.status, "done");
        assert!(report.error.is_none());
        assert!(!manager
            .search_docs("unique markdown-body-token-4729")
            .unwrap()
            .is_empty());
        assert!(fs::read_dir(root.join(".labkit"))
            .unwrap()
            .any(|entry| entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("index.db.corrupt-")));

        let mut after = Vec::new();
        collect_markdown(&root, &root, &mut after);
        after.sort_by(|left, right| left.0.cmp(&right.0));
        before.sort_by(|left, right| left.0.cmp(&right.0));
        assert_eq!(after, before);
    }

    #[test]
    #[ignore]
    fn bench_10k() {
        use std::time::Instant;
        let corpus = std::env::var("LABKIT_BENCH_ROOT").expect("LABKIT_BENCH_ROOT is required");
        let (temp, manager) = fixture();
        manager
            .sync_roots(vec![RootSpec {
                root_id: Some("root_bench".into()),
                path: corpus,
                kind: labkit_index_core::RootKind::Data,
                project_id: None,
                label: Some("10k benchmark".into()),
            }])
            .unwrap();
        let state = lock(&manager.inner.state);
        let db = state.db.as_ref().unwrap();
        let root = db.root("root_bench").unwrap().unwrap();
        let started = Instant::now();
        let outcome =
            scan::reconcile_root(db, &root, None, &AtomicBool::new(false), None, "bench-10k")
                .unwrap();
        let metadata_ms = started.elapsed().as_millis();
        let mut samples = Vec::new();
        for _ in 0..20 {
            let started = Instant::now();
            let hits = db.search_files_text("sample-00042").unwrap();
            assert!(!hits.is_empty());
            samples.push(started.elapsed().as_millis());
        }
        samples.sort_unstable();
        let search_p95_ms = samples[samples.len() * 95 / 100];
        println!(
            "metadata_scan_ms={metadata_ms} seen={} search_p95_ms={search_p95_ms}",
            outcome.seen
        );
        assert!(outcome.seen >= 10_000);
        assert!(metadata_ms <= 20_000, "metadata scan exceeded 20 seconds");
        assert!(search_p95_ms <= 60, "filename search p95 exceeded 60 ms");
        drop(state);
        drop(temp);
    }
}

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use ignore::WalkBuilder;
use labkit_index_core::{
    full_hash_reader, hash_reader, normalize_path_key, random_file_id, DocumentInput, FileEntry,
    IndexDb, RootRecord,
};
use labkit_path_guard::PathGuard;
use tauri::AppHandle;
use yaml_rust2::{Yaml, YamlLoader};

use crate::error::{AppError, Result};
use crate::events::{emit_index_changed, emit_scan_progress, ScanProgress};
use crate::index::preview::{is_image_extension, is_text_extension, preview_file};

#[derive(Debug, Clone)]
pub struct ScannedItem {
    pub rel_path: String,
    pub path_key: String,
    pub parent_key: Option<String>,
    pub name: String,
    pub name_lower: String,
    pub ext: Option<String>,
    pub kind: String,
    pub size: i64,
    pub mtime_ms: Option<i64>,
    pub file_attrs: Option<i64>,
    pub cloud: bool,
}

#[derive(Debug, Default)]
pub struct ReconcileOutcome {
    pub seen: u64,
    pub added: u64,
    pub updated: u64,
    pub removed: u64,
    pub changed_paths: Vec<String>,
    pub cancelled: bool,
}

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn mtime_ms(metadata: &fs::Metadata) -> Option<i64> {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
}

fn file_attributes(metadata: &fs::Metadata) -> Option<i64> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Some(i64::from(metadata.file_attributes()))
    }
    #[cfg(not(windows))]
    {
        let _ = metadata;
        None
    }
}

pub fn collect_items(
    root: &RootRecord,
    ignore_file: Option<&Path>,
    cancel: &AtomicBool,
    app: Option<&AppHandle>,
    scan_id: &str,
) -> Result<(Vec<ScannedItem>, bool)> {
    let mut builder = WalkBuilder::new(&root.path);
    builder
        .follow_links(false)
        .hidden(false)
        .parents(false)
        .standard_filters(false);
    builder.filter_entry(|entry| {
        if entry.depth() == 0 {
            return true;
        }
        let name = entry.file_name().to_string_lossy();
        !name.eq_ignore_ascii_case(".labkit")
            && !name.eq_ignore_ascii_case(".git")
            && !name.starts_with(".labkit-bundle-")
            && !name.starts_with(".labkit-vault-")
    });
    if let Some(ignore_file) = ignore_file.filter(|path| path.is_file()) {
        let ignore_metadata = fs::symlink_metadata(ignore_file)?;
        if labkit_path_guard::is_reparse_point(&ignore_metadata) {
            return Err(AppError::new("OUT_OF_SCOPE", "unsafe .labkitignore file"));
        }
        let text = fs::read_to_string(ignore_file)?;
        let mut overrides = ignore::overrides::OverrideBuilder::new(&root.path);
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let glob = if let Some(negated) = line.strip_prefix('!') {
                negated.to_owned()
            } else {
                format!("!{line}")
            };
            overrides
                .add(&glob)
                .map_err(|error| AppError::invalid(error.to_string()))?;
        }
        builder.overrides(
            overrides
                .build()
                .map_err(|error| AppError::invalid(error.to_string()))?,
        );
    }
    let mut items = Vec::new();
    let mut ignored_errors = 0_u64;
    for (index, entry) in builder.build().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Ok((items, true));
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => {
                ignored_errors += 1;
                continue;
            }
        };
        if entry.depth() == 0 {
            continue;
        }
        let Some(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if name.eq_ignore_ascii_case(".labkit")
            || name.eq_ignore_ascii_case(".git")
            || name.starts_with(".labkit-bundle-")
            || name.starts_with(".labkit-vault-")
        {
            if file_type.is_dir() {
                continue;
            }
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => {
                ignored_errors += 1;
                continue;
            }
        };
        if labkit_path_guard::is_reparse_point(&metadata) {
            continue;
        }
        if !metadata.is_file() && !metadata.is_dir() {
            continue;
        }
        let rel_path = entry
            .path()
            .strip_prefix(&root.path)
            .map_err(|_| AppError::new("OUT_OF_SCOPE", "walked path escaped its root"))?
            .to_string_lossy()
            .replace('\\', "/");
        let path_key = normalize_path_key(&rel_path);
        let parent_key = path_key
            .rsplit_once('/')
            .map(|(parent, _)| parent.to_owned());
        let extension = if metadata.is_file() {
            entry
                .path()
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase())
        } else {
            None
        };
        items.push(ScannedItem {
            name_lower: name.to_lowercase(),
            name: name.into_owned(),
            rel_path,
            path_key,
            parent_key,
            ext: extension,
            kind: if metadata.is_dir() { "dir" } else { "file" }.into(),
            size: if metadata.is_file() {
                i64::try_from(metadata.len()).unwrap_or(i64::MAX)
            } else {
                0
            },
            mtime_ms: mtime_ms(&metadata),
            file_attrs: file_attributes(&metadata),
            cloud: metadata.is_file() && labkit_path_guard::is_cloud_placeholder(&metadata),
        });
        if index % 250 == 0 {
            if let Some(app) = app {
                emit_scan_progress(
                    app,
                    ScanProgress {
                        scan_id: scan_id.to_owned(),
                        root_id: Some(root.root_id.clone()),
                        phase: "metadata".into(),
                        seen: items.len() as u64,
                        total: 0,
                        cancelled: false,
                    },
                );
            }
        }
    }
    let _ = ignored_errors;
    Ok((items, false))
}

fn full_hash_for_path(guard: &PathGuard, rel: &str) -> Option<String> {
    let (_, mut file) = guard.open_read(rel).ok()?;
    full_hash_reader(&mut file).ok()
}

fn old_full_hash_matches(guard: &PathGuard, old: &FileEntry, new_rel: &str) -> bool {
    if old.hash_kind.as_deref() != Some("full") {
        return false;
    }
    let Some(expected) = old.content_hash.as_deref() else {
        return false;
    };
    full_hash_for_path(guard, new_rel).is_some_and(|actual| actual == expected)
}

fn unique_directory_mappings(
    old: &HashMap<String, FileEntry>,
    new: &[ScannedItem],
) -> Vec<(String, String)> {
    let new_keys: HashSet<String> = new.iter().map(|item| item.path_key.clone()).collect();
    let old_keys: HashSet<String> = old.keys().cloned().collect();
    let mut old_groups: BTreeMap<String, Vec<&FileEntry>> = BTreeMap::new();
    for entry in old
        .values()
        .filter(|entry| entry.kind == "dir" && !new_keys.contains(&entry.path_key))
    {
        old_groups
            .entry(entry.name_lower.clone())
            .or_default()
            .push(entry);
    }
    let mut new_groups: BTreeMap<String, Vec<&ScannedItem>> = BTreeMap::new();
    for item in new
        .iter()
        .filter(|item| item.kind == "dir" && !old_keys.contains(&item.path_key))
    {
        new_groups
            .entry(item.name_lower.clone())
            .or_default()
            .push(item);
    }
    let mut mappings = Vec::new();
    for (name, new_items) in new_groups {
        if let Some(old_items) = old_groups.get(&name) {
            if old_items.len() == 1 && new_items.len() == 1 {
                mappings.push((old_items[0].path_key.clone(), new_items[0].path_key.clone()));
            }
        }
    }
    mappings
}

pub fn reconcile_root(
    db: &IndexDb,
    root: &RootRecord,
    ignore_file: Option<&Path>,
    cancel: &AtomicBool,
    app: Option<&AppHandle>,
    scan_id: &str,
) -> Result<ReconcileOutcome> {
    let guard = PathGuard::new(&root.path)?;
    let (items, cancelled_during_walk) = collect_items(root, ignore_file, cancel, app, scan_id)?;
    let mut outcome = ReconcileOutcome {
        cancelled: cancelled_during_walk,
        ..Default::default()
    };
    if cancelled_during_walk {
        return Ok(outcome);
    }
    let old_entries = db.entries_for_root(&root.root_id)?;
    let old: HashMap<String, FileEntry> = old_entries
        .iter()
        .map(|entry| (entry.path_key.clone(), entry.clone()))
        .collect();
    let new_keys: HashSet<String> = items.iter().map(|item| item.path_key.clone()).collect();
    let mut reused: HashMap<String, FileEntry> = HashMap::new();
    let mut consumed_old = HashSet::new();

    let directory_mappings = unique_directory_mappings(&old, &items);
    for (old_key, new_key) in &directory_mappings {
        if let Some(entry) = old.get(old_key) {
            reused.insert(new_key.clone(), entry.clone());
            consumed_old.insert(old_key.clone());
        }
    }
    for item in &items {
        if reused.contains_key(&item.path_key) {
            continue;
        }
        let mapped_old = directory_mappings
            .iter()
            .find_map(|(old_prefix, new_prefix)| {
                item.path_key
                    .strip_prefix(&format!("{new_prefix}/"))
                    .map(|suffix| format!("{old_prefix}/{suffix}"))
            });
        if let Some(old_key) = mapped_old {
            if let Some(entry) = old.get(&old_key) {
                let compatible = if item.kind == "dir" {
                    true
                } else {
                    old_full_hash_matches(&guard, entry, &item.rel_path)
                };
                if compatible && consumed_old.insert(old_key.clone()) {
                    reused.insert(item.path_key.clone(), entry.clone());
                }
            }
        }
    }

    let mut old_file_groups: BTreeMap<(Option<String>, i64), Vec<&FileEntry>> = BTreeMap::new();
    for entry in old_entries.iter().filter(|entry| {
        entry.kind == "file"
            && !new_keys.contains(&entry.path_key)
            && !consumed_old.contains(&entry.path_key)
    }) {
        old_file_groups
            .entry((entry.ext.clone(), entry.size))
            .or_default()
            .push(entry);
    }
    let mut new_file_groups: BTreeMap<(Option<String>, i64), Vec<&ScannedItem>> = BTreeMap::new();
    for item in items
        .iter()
        .filter(|item| item.kind == "file" && !reused.contains_key(&item.path_key))
    {
        new_file_groups
            .entry((item.ext.clone(), item.size))
            .or_default()
            .push(item);
    }
    for ((_extension, _size), new_items) in new_file_groups {
        let Some(old_items) = old_file_groups.get(&(_extension, _size)) else {
            continue;
        };
        if old_items.len() == 1 && new_items.len() == 1 {
            let old_item = old_items[0];
            let new_item = new_items[0];
            if old_item.size == new_item.size
                && !new_item.cloud
                && old_full_hash_matches(&guard, old_item, &new_item.rel_path)
                && consumed_old.insert(old_item.path_key.clone())
            {
                reused.insert(new_item.path_key.clone(), old_item.clone());
            }
        }
    }

    let stamp = now();
    let mut batch = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            db.upsert_entries(&batch)?;
            outcome.cancelled = true;
            break;
        }
        let previous = reused
            .get(&item.path_key)
            .or_else(|| old.get(&item.path_key));
        let unchanged = previous.is_some_and(|entry| {
            !entry.missing
                && entry.kind == item.kind
                && entry.size == item.size
                && entry.mtime_ms == item.mtime_ms
                && entry.file_attrs == item.file_attrs
        });
        let mut entry = if let Some(previous) = previous {
            FileEntry {
                file_id: previous.file_id.clone(),
                first_seen_at: previous.first_seen_at.clone(),
                ..FileEntry {
                    file_id: String::new(),
                    root_id: root.root_id.clone(),
                    rel_path: item.rel_path.clone(),
                    path_key: item.path_key.clone(),
                    parent_key: item.parent_key.clone(),
                    name: item.name.clone(),
                    name_lower: item.name_lower.clone(),
                    ext: item.ext.clone(),
                    kind: item.kind.clone(),
                    size: item.size,
                    mtime_ms: item.mtime_ms,
                    content_hash: None,
                    hash_kind: None,
                    hash_state: String::new(),
                    text_state: String::new(),
                    thumb_state: String::new(),
                    file_attrs: item.file_attrs,
                    missing: false,
                    first_seen_at: String::new(),
                    updated_at: stamp.clone(),
                }
            }
        } else {
            outcome.added += 1;
            FileEntry {
                file_id: random_file_id()?,
                root_id: root.root_id.clone(),
                rel_path: item.rel_path.clone(),
                path_key: item.path_key.clone(),
                parent_key: item.parent_key.clone(),
                name: item.name.clone(),
                name_lower: item.name_lower.clone(),
                ext: item.ext.clone(),
                kind: item.kind.clone(),
                size: item.size,
                mtime_ms: item.mtime_ms,
                content_hash: None,
                hash_kind: None,
                hash_state: String::new(),
                text_state: String::new(),
                thumb_state: String::new(),
                file_attrs: item.file_attrs,
                missing: false,
                first_seen_at: stamp.clone(),
                updated_at: stamp.clone(),
            }
        };
        if item.kind == "dir" {
            entry.hash_state = "skipped".into();
            entry.text_state = "none".into();
            entry.thumb_state = "none".into();
        } else if item.cloud {
            entry.content_hash = None;
            entry.hash_kind = None;
            entry.hash_state = "skipped".into();
            entry.text_state = "cloud".into();
            entry.thumb_state = "cloud".into();
        } else if unchanged {
            entry.content_hash = previous.and_then(|value| value.content_hash.clone());
            entry.hash_kind = previous.and_then(|value| value.hash_kind.clone());
            entry.hash_state = previous
                .map_or("pending", |value| value.hash_state.as_str())
                .to_owned();
            entry.text_state = previous
                .map_or("pending", |value| value.text_state.as_str())
                .to_owned();
            entry.thumb_state = previous
                .map_or("pending", |value| value.thumb_state.as_str())
                .to_owned();
        } else {
            entry.content_hash = None;
            entry.hash_kind = None;
            entry.hash_state = "pending".into();
            entry.text_state = "pending".into();
            entry.thumb_state = "pending".into();
            if let Some(previous) = previous {
                if !unchanged {
                    db.invalidate_content(&previous.file_id)?;
                }
            }
        }
        if !unchanged || previous.is_none() || previous.is_some_and(|entry| entry.missing) {
            outcome.updated += 1;
            outcome.changed_paths.push(item.rel_path.clone());
        }
        batch.push(entry);
        if batch.len() >= 250 || index + 1 == items.len() {
            db.upsert_entries(&batch)?;
            batch.clear();
            if let Some(app) = app {
                emit_scan_progress(
                    app,
                    ScanProgress {
                        scan_id: scan_id.to_owned(),
                        root_id: Some(root.root_id.clone()),
                        phase: "metadata".into(),
                        seen: (index + 1) as u64,
                        total: items.len() as u64,
                        cancelled: false,
                    },
                );
            }
        }
    }
    db.upsert_entries(&batch)?;
    outcome.seen = items.len() as u64;
    let missing = db.mark_missing_except(&root.root_id, &new_keys)?;
    outcome.removed = missing.len() as u64;
    outcome
        .changed_paths
        .extend(missing.iter().map(|entry| entry.rel_path.clone()));
    db.clear_tombstones_for_paths(&root.root_id, &new_keys)?;
    if let Some(app) = app {
        emit_index_changed(
            app,
            Some(root.root_id.clone()),
            outcome.changed_paths.clone(),
        );
    }
    Ok(outcome)
}

pub fn process_content_entry(
    db: &IndexDb,
    entry: &FileEntry,
    root: &RootRecord,
    guard: &PathGuard,
) -> Result<()> {
    let cloud = entry.file_attrs.unwrap_or(0) & (0x0040_0000 | 0x0004_0000) != 0;
    if cloud || entry.missing {
        db.set_hash_state(&entry.file_id, "skipped")?;
        db.set_text_state(&entry.file_id, "cloud")?;
        return Ok(());
    }
    if entry.hash_state != "pending" && entry.text_state != "pending" {
        return Ok(());
    }
    let content_hash = if entry.hash_state == "pending" {
        let (_, mut file) = guard.open_read(&entry.rel_path)?;
        let metadata = file.metadata()?;
        let (content_hash, hash_kind) = hash_reader(&mut file, metadata.len())?;
        db.update_hash(&entry.file_id, &content_hash, hash_kind.as_str())?;
        content_hash
    } else {
        entry.content_hash.clone().unwrap_or_default()
    };
    let extension = entry.ext.as_deref().unwrap_or("");
    if entry.text_state == "pending" && is_text_extension(extension) {
        let preview = preview_file(&root.root_id, guard, &entry.rel_path)?;
        if let Some(text) = preview.text {
            db.set_document(&entry.file_id, &text)?;
            if extension == "md" || extension == "markdown" {
                let mut doc =
                    parse_document(&entry.rel_path, &text, entry.mtime_ms, Some(&content_hash));
                doc.file_id = entry.file_id.clone();
                db.upsert_doc(&doc)?;
            }
        } else {
            db.set_text_state(&entry.file_id, "none")?;
        }
    } else if entry.text_state == "pending" {
        db.set_text_state(&entry.file_id, "none")?;
    }
    if is_image_extension(extension) {
        db.set_thumb_state(&entry.file_id, "pending")?;
    } else if entry.thumb_state != "done" {
        db.set_thumb_state(&entry.file_id, "none")?;
    }
    Ok(())
}

pub fn parse_document(
    path: &str,
    text: &str,
    mtime_ms: Option<i64>,
    hash: Option<&str>,
) -> DocumentInput {
    let mut doc = DocumentInput {
        path: Some(path.to_owned()),
        kind: Some("file".into()),
        mtime_ms,
        hash: hash.map(str::to_owned),
        body: text.to_owned(),
        ..Default::default()
    };
    let parse_text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    if !parse_text.starts_with("---") {
        if let Some(title) = parse_text.lines().find_map(|line| line.strip_prefix("# ")) {
            doc.title = Some(title.trim().to_owned());
        }
        return doc;
    }
    let mut lines = parse_text.lines();
    let _ = lines.next();
    let mut yaml = String::new();
    let mut closed = false;
    for line in lines {
        if line.trim() == "---" {
            closed = true;
            break;
        }
        yaml.push_str(line);
        yaml.push('\n');
    }
    if !closed {
        return doc;
    }
    let Ok(documents) = YamlLoader::load_from_str(&yaml) else {
        return doc;
    };
    let Some(mapping) = documents.first().and_then(Yaml::as_hash) else {
        return doc;
    };
    let get = |key: &str| {
        mapping
            .get(&Yaml::String(key.to_owned()))
            .and_then(Yaml::as_str)
            .map(str::to_owned)
    };
    doc.kind = Some(
        match get("labkit").as_deref() {
            Some("project") => "project",
            Some("record") => "record",
            Some("tasks") => "tasks",
            _ => "file",
        }
        .into(),
    );
    doc.doc_id = get("id");
    doc.project_id = get("project");
    doc.title = get("title").or_else(|| get("labkit"));
    doc.doc_type = get("type");
    doc.date = get("date");
    if let Some(tags) = mapping.get(&Yaml::String("tags".into())) {
        if let Some(values) = tags.as_vec() {
            doc.tags = Some(
                values
                    .iter()
                    .filter_map(Yaml::as_str)
                    .collect::<Vec<_>>()
                    .join(", "),
            );
        } else if let Some(value) = tags.as_str() {
            doc.tags = Some(value.to_owned());
        }
    }
    if doc.title.is_none() {
        doc.title = parse_text
            .lines()
            .find_map(|line| line.strip_prefix("# "))
            .map(|line| line.trim().to_owned());
    }
    doc.initials = doc.title.as_deref().map(initials_for_title);
    doc
}

pub fn initials_for_title(title: &str) -> String {
    let mut output = String::new();
    for word in title.split_whitespace() {
        if let Some(first) = word.chars().next() {
            output.push(first);
        }
    }
    output.to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_and_initials() {
        let doc = parse_document(
            "project.md",
            "---\nlabkit: project\nid: p_1\ntitle: Alpha Beta\ntags: [one, two]\n---\n# Body",
            None,
            None,
        );
        assert_eq!(doc.kind.as_deref(), Some("project"));
        assert_eq!(doc.doc_id.as_deref(), Some("p_1"));
        assert_eq!(doc.tags.as_deref(), Some("one, two"));
        assert_eq!(initials_for_title("Alpha Beta"), "ab");
    }
}

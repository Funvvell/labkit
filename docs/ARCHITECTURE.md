# Architecture

## Layers

- `packages/vault-format`: pure TypeScript parser/patcher for Markdown. No React, IPC, or filesystem access.
- `apps/desktop/src/host`: shell, module registry, routing, commands, keybindings, service assembly.
- `apps/desktop/src/modules`: built-in projects, records, files, and settings pages.
- `apps/desktop/src-tauri/crates/path-guard`: shared path authorization and no-follow open boundary.
- `apps/desktop/src-tauri/src/vault`: Markdown byte IO, OS locks, SHA-256 CAS, history, trash, conflict copies.
- `apps/desktop/src-tauri/crates/index-core`: rebuildable SQLite metadata/document index, scanning, FTS, rename reconciliation.
- `apps/desktop/src-tauri/src/index`: watcher, content queues, previews, thumbnails, Tauri orchestration.

## Service boundary

Modules receive `ModuleContext { services, navigate, toast, dialogs, commands }`. They never call Tauri `invoke` directly. `TauriHostAdapter` is the only production IPC implementation; `MockHostAdapter` uses the same ports for browser tests.

## Truth and caches

Markdown files are authoritative. SQLite stores only derived metadata and extracted text. Root registrations are reconstructed from vault markers and `project.md`; deleting `index.db` never deletes projects or records.

## Concurrency

Every Markdown write takes an OS-level per-path lock, validates `expectedSha256`, writes a unique temporary file, syncs it, and atomically replaces the destination. External editors do not honor the lock, so hash validation remains mandatory.

## Search

FTS5 external-content tables use trigram tokenizers and triggers. Queries shorter than three characters use parameterized `LIKE` fallback. User query syntax is parsed separately and all values are bound parameters.

## Security

The app has no telemetry, account, upload, or runtime network client. External data roots are read-only. Path checks reject traversal, absolute paths, ADS, reserved names, reparse points, and internal `.labkit` access. Preview content is sanitized in the renderer and opened through guarded backend paths.

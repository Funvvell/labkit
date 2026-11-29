# Decisions

## D1: Markdown is the only source of truth

Projects, records, and tasks live in Markdown. SQLite is a derived, rebuildable index. Old JSON ledgers and vault projections are not migrated.

## D2: Single vault plus external read-only roots

A vault stores project Markdown. Large data stays in user-selected directories and is indexed or referenced without copying.

## D3: React + Tauri

The desktop shell uses React 19, TypeScript, Vite, and Tauri 2. Rust owns safe file IO and indexing; TypeScript owns Markdown patching and domain services.

## D4: Stable Markdown identity, internal file IDs

Project/record/task/root IDs live in Markdown. File IDs are random internal SQLite identifiers so renames can preserve identity; rebuilding the database may regenerate them safely.

## D5: External-content FTS5

FTS tables reference content tables and are maintained by triggers. This supports incremental updates, deletes, snippets, and rebuilds without duplicate text storage.

## D6: Portable ZIP means standalone executable, not portable settings

The ZIP contains the executable and notices. Preferences remain in `%APPDATA%\LabKit`; the app depends on the system WebView2 runtime and reports when it is missing.

## D7: Core closed loop first

Tools, plugin marketplace, sandboxes, cloud sync, accounts, PDF/OCR, and WSI preview are out of scope for this release.

## D8: Derived progress is display-only

`progress` stays authoritative when set. An empty `progress` is rendered from milestone completion at read time and never written back, so checking a milestone cannot silently freeze a stale percentage. The UI labels which source is in use.

## D9: Status updates are a project.md section, not a new entity

A weekly update is a dated block under `## 状态更新`. This keeps one document per project and makes the history diffable and readable without the app; no second table or record type is introduced.

## D10: Board and roadmap use native primitives

The portfolio board uses HTML5 drag and drop plus an in-card status select as the accessible fallback. The roadmap is plain positioned divs over a month grid. No Gantt or DnD dependency is added for a project-level view that deliberately ignores task dependencies.

## D11: Close-out replaces one section

`projectService.closeOut` rewrites only `## 结题复盘` and the `status` field. Records, data, outputs and task history are never moved or deleted; archiving is a status change and can be reverted.

## D12: A stage is an independent sub-project

Stages are not a separate entity type or a JSON tree. Each stage is a full `project.md` with `kind: stage` and a `parent` pointing at its direct parent, stored under `stages/<folder>/`. This keeps every stage readable and editable outside the app, and lets stages nest without a second data model. Stages can be archived but not physically deleted; moving a stage across parents is deferred.

## D13: Preview follows the file, not the app

The in-app preview matrix handles images, PDF, audio/video, text/Markdown, CSV/TSV, DOCX (docx-preview), XLSX (ExcelJS), ZIP listings, and a QuickLook-style overlay. Office binary formats that WebView2 cannot paint are hosted by the same Windows `IPreviewHandler` Explorer uses, in a separate non-activating popup owned by the main window; if no handler exists the UI falls back to metadata plus “open with default program”. Double-click always delegates to the operating system, and folders open in the file browser rather than being previewed.

## D14: Custom chrome stays native-feeling

The app keeps its drawn title bar but redraws caption buttons to Windows 11 metrics and glyphs (Segoe Fluent Icons, 46×32, 32px close hover). The WebView context menu is suppressed everywhere except editable fields and active text selections; components with a real custom menu call `preventDefault()` first, so blank areas never show the browser menu.

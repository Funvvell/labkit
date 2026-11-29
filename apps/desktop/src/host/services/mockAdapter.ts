import type { IpcAdapter, Unlisten } from "./ipc";
import Papa from "papaparse";

type FileMap = Record<string, string>;
interface MockState { vault: string | null; files: FileMap; trash: Array<{ id: string; path: string }>; history: Record<string, Array<{ id: string; text: string; createdAt: string }>>; config: Record<string, unknown>; roots: Array<Record<string, unknown>>; }
const STORAGE = "labkit.mock.vault.v1";
const defaultConfig = { theme: "system", density: "comfortable", sidebar: "expanded", vaultPath: "", scanOnOpen: true };
const now = () => new Date().toISOString();
const key = (path: string) => `/${String(path).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")}`.replace(/\/+/g, "/");
const basename = (path: string) => key(path).split("/").filter(Boolean).at(-1) ?? "";

async function sha(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
function load(): MockState {
  try { const raw = localStorage.getItem(STORAGE); if (raw) return JSON.parse(raw) as MockState; } catch { /* recover with clean mock */ }
  return { vault: null, files: {}, trash: [], history: {}, config: defaultConfig, roots: [] };
}
function save(state: MockState) { localStorage.setItem(STORAGE, JSON.stringify(state)); }
function emit(event: string, payload: unknown) { window.dispatchEvent(new CustomEvent(`labkit:${event}`, { detail: payload })); }
function stamp(state: MockState, path: string, text: string, expected?: string | null) {
  const p = key(path), old = state.files[p];
  if (old === undefined) throw Object.assign(new Error("文件不存在"), { code: "NOT_FOUND" });
  if (expected && expected !== "new") {
    // Compare asynchronously in invoke before this helper is used for writes.
  }
  const entries = state.history[p] ?? [];
  entries.unshift({ id: `h_${crypto.randomUUID()}`, text: old, createdAt: now() });
  state.history[p] = entries.slice(0, 20);
  state.files[p] = text;
  save(state); emit("vault://changed", { paths: [p] }); emit("index://changed", { paths: [p] });
  return { path: p, text, sha256: shaSyncPlaceholder, mtimeMs: Date.now(), size: text.length };
}
// Placeholder is replaced immediately after the async hash in invoke.
let shaSyncPlaceholder = "";
function info(state: MockState) {
  return state.vault ? { rootPath: state.vault, root: state.vault, name: basename(state.vault) || "LabKit Vault", exists: true, writable: true, marker: true, projectCount: Object.keys(state.files).filter((p) => /\/project\.md$/.test(p)).length } : null;
}
function template(id: string, title: string, status: string, owner: string, aim: string, milestones: ReadonlyArray<readonly [string, string, string]>) {
  const date = new Date().toISOString().slice(0, 10);
  const ms = milestones.map(([name, due, state]) => `- [${state === "done" ? "x" : " "}] ${due} ${name}`).join("\n");
  return `---\nlabkit: project\nschema: 1\nid: ${id}\ntitle: ${JSON.stringify(title)}\nslug: ${id.replace(/^p_/, "")}\nstatus: ${status}\nstage: 研究\nowner: ${owner}\ncreated: ${date}\nupdated: ${date}\nstart: ${date}\nend: ""\nprogress: null\ntags: []\nroots: []\ncustomNested:\n  keep: true\n---\n\n# ${title}\n\n## 目标\n${aim}\n\n## 下一步\n整理下一步行动。\n\n## 里程碑\n${ms}\n`;
}
function seed(state: MockState) {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  state.files["/README.md"] = "# LabKit Vault\n\n课题与记录以 Markdown 为唯一真源。\n";
  state.files["/.labkit/vault.json"] = JSON.stringify({ schema: 1, created: now() }, null, 2);
  state.files["/templates/record.md"] = "---\nlabkit: record\n---\n";
  const projects = [
    ["p_liver", "小鼠肝损伤模型", "active", "王研", "建立 CCl4 诱导的小鼠肝纤维化模型，并追踪炎症反应。", [["方案确认", today, "done"], ["处死取样", tomorrow, "now"]]],
    ["p_cohort", "滇中人群代谢综合征队列", "active", "陈默", "分析基线代谢指标与随访结局的关联。", [["基线锁定", tomorrow, "now"]]],
    ["p_ihc", "胃癌 IHC 定量与预后", "planning", "李青", "建立 IHC 切片定量流程并完成预实验。", [["染色方案", tomorrow, "now"]]],
  ] as const;
  for (const [id, title, status, owner, aim, milestones] of projects) {
    const folder = id.replace("p_", "");
    state.files[`/projects/${folder}/project.md`] = template(id, title, status, owner, aim, [...milestones]);
    state.files[`/projects/${folder}/tasks.md`] = `---\nlabkit: tasks\nschema: 1\nproject: ${id}\n---\n\n# 任务\n\n- [ ] 核对${title.slice(0, 6)}下一步 [due:: ${tomorrow}] [pri:: high] ^t_${folder}\n- [x] 整理已有资料 ^t_${folder}done\n`;
    state.files[`/projects/${folder}/records/${today}-note.md`] = `---\nlabkit: record\nschema: 1\nid: r_${folder}\nproject: ${id}\ntype: note\ndate: ${today}\ntitle: ${title}启动笔记\ntags: [课题]\nfiles: []\n---\n\n# ${title}启动笔记\n\n## 摘要\n记录目标、样本与下一步。\n`;
    state.files[`/projects/${folder}/outputs/figure-1.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#fff"/><text x="20" y="80" font-size="16" fill="#15171c">${title} · Figure 1</text></svg>`;
  }
  state.files["/projects/liver/data/ct-values.csv"] = "sample,gene,group,Ct\nL1,Ccl2,control,28.1\nL2,Ccl2,model,25.2\nL3,Il6,control,27.2\nL4,Il6,model,24.9\n";
  state.files["/projects/liver/records/result-week8.md"] = `---\nlabkit: record\nschema: 1\nid: r_LIVERRESULT\nproject: p_liver\ntype: result\ndate: ${today}\ntitle: 第 8 周纤维化统计\ntags: [结果]\nfiles:\n  - root: self\n    path: data/ct-values.csv\n---\n\n# 第 8 周纤维化统计\n\n## 结果\n给药组纤维化面积高于对照组。\n`;
  save(state);
}
function walk(files: FileMap, path: string): DirEntryLike[] {
  const prefix = key(path), base = prefix === "/" ? "/" : `${prefix}/`;
  const rows = new Map<string, DirEntryLike>();
  for (const file of Object.keys(files)) {
    if (!file.startsWith(base)) continue;
    const rest = file.slice(base.length); if (!rest) continue;
    const [name, ...parts] = rest.split("/");
    const p = `${base}${name}`;
    const isDir = parts.length > 0;
    const existing = rows.get(p);
    rows.set(p, { path: p, name, isDir, size: isDir ? 0 : files[file].length, mtimeMs: existing?.mtimeMs ?? Date.now() });
  }
  return [...rows.values()].sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}
interface DirEntryLike { path: string; name: string; isDir: boolean; size: number; mtimeMs: number; }

export function createMockAdapter(): IpcAdapter {
  return {
    kind: "mock",
    async invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
      const state = load();
      const resolve = (value: string) => { const path = key(value); return state.vault && (path === state.vault || path.startsWith(`${state.vault}/`)) ? path.slice(state.vault.length) || "/" : path; };
      const str = (name: string) => typeof args[name] === "string" ? args[name] as string : "";
      if (command === "vault_create") {
        const parent = str("parentPath") || "D:/LabKit";
        state.vault = key(`${parent}/${str("name") || "My Vault"}`); state.files = {}; state.history = {}; state.trash = [];
        seed(state); if (args.sample === false) { state.files = { "/README.md": "# LabKit Vault\n" }; save(state); }
        return info(state) as T;
      }
      if (command === "vault_open") { state.vault = key(str("path")); if (!Object.keys(state.files).length) seed(state); state.config.vaultPath = state.vault; save(state); return info(state) as T; }
      if (command === "vault_info") return info(state) as T;
      if (command === "config_read") return { ...defaultConfig, ...state.config } as T;
      if (command === "config_write") { state.config = { ...state.config, ...(args.config as Record<string, unknown> ?? {}) }; save(state); return state.config as T; }
      if (command === "file_reveal") throw Object.assign(new Error("浏览器预览不支持在系统文件管理器中显示文件"), { code: "NOT_SUPPORTED" });
      if (command === "file_open") throw Object.assign(new Error("浏览器预览不支持用默认程序打开文件"), { code: "NOT_SUPPORTED" });
      if (command === "native_preview_open" || command === "native_preview_set_bounds" || command === "native_preview_close") throw Object.assign(new Error("浏览器预览不支持 Windows 原生预览组件"), { code: "NOT_SUPPORTED" });
      if (!state.vault && command !== "vault_list_trash") throw Object.assign(new Error("尚未打开资料库"), { code: "NOT_FOUND" });
      if (command === "vault_read_text") {
        const p = resolve(str("path")), text = state.files[p]; if (text === undefined) throw Object.assign(new Error(`文件不存在：${p}`), { code: "NOT_FOUND" });
        const hash = await sha(text); return { path: p, text, sha256: hash, hash, mtimeMs: Date.now(), size: text.length } as T;
      }
      if (command === "vault_read_batch") {
        const paths = (args.paths as string[] | undefined) ?? [];
        return await Promise.all(paths.map(async (path) => { const p = resolve(path), text = state.files[p]; if (text === undefined) throw Object.assign(new Error(`文件不存在：${p}`), { code: "NOT_FOUND" }); const hash = await sha(text); return { path: p, text, sha256: hash, hash, mtimeMs: Date.now(), size: text.length }; })) as T;
      }
      if (command === "vault_write_text") {
        const p = resolve(str("path")), text = str("text"), expected = typeof args.expectedSha256 === "string" ? args.expectedSha256 : null;
        const actual = state.files[p] === undefined ? null : await sha(state.files[p]);
        if (expected && expected !== "new" && expected !== actual) throw Object.assign(new Error("文件已被外部修改，请处理冲突"), { code: "CONFLICT", actualSha256: actual });
        if (state.files[p] !== undefined) stamp(state, p, text);
        else { state.files[p] = text; emit("vault://changed", { paths: [p] }); emit("index://changed", { paths: [p] }); }
        const hash = await sha(text); shaSyncPlaceholder = hash; save(state);
        return { path: p, text, sha256: hash, hash, mtimeMs: Date.now(), size: text.length } as T;
      }
      if (command === "vault_list_dir") return walk(state.files, resolve(str("path") || state.vault || "/")) as T;
      if (command === "vault_create_bundle") {
        const folder = resolve(`${str("folder")}`); for (const item of (args.files as Array<{ path: string; text: string }> | undefined) ?? []) state.files[key(`${folder}/${item.path}`)] = item.text;
        save(state); emit("vault://changed", { paths: [folder] }); emit("index://changed", { paths: [folder] }); return { folder } as T;
      }
      if (command === "vault_trash") { const p = resolve(str("path")); if (!(p in state.files)) throw Object.assign(new Error("文件不存在"), { code: "NOT_FOUND" }); const id = `trash_${crypto.randomUUID()}`; state.trash.unshift({ id, path: p }); delete state.files[p]; save(state); emit("vault://changed", { paths: [p] }); return { id } as T; }
      if (command === "vault_list_trash") return state.trash.map((item) => ({ ...item, originalPath: item.path, trashedAt: now() })) as T;
      if (command === "vault_restore_trash") { const item = state.trash.find((x) => x.id === str("id")); if (!item) throw Object.assign(new Error("回收站项目不存在"), { code: "NOT_FOUND" }); const record = state.history[item.path]?.[0]; state.files[item.path] = record?.text ?? ""; state.trash = state.trash.filter((x) => x.id !== item.id); save(state); emit("vault://changed", { paths: [item.path] }); return { path: item.path } as T; }
      if (command === "vault_clear_trash") { state.trash = []; save(state); return { cleared: true } as T; }
      if (command === "vault_history_list") return (state.history[resolve(str("path"))] ?? []).map((h) => ({ id: h.id, path: str("path"), createdAt: h.createdAt, sha256: "", size: h.text.length })) as T;
      if (command === "vault_history_read") { for (const versions of Object.values(state.history)) { const h = versions.find((x) => x.id === str("id")); if (h) return { id: h.id, text: h.text, createdAt: h.createdAt, sha256: "" } as T; } throw Object.assign(new Error("历史版本不存在"), { code: "NOT_FOUND" }); }
      if (command === "vault_history_restore") { for (const [path, versions] of Object.entries(state.history)) { const h = versions.find((x) => x.id === str("id")); if (h) { const actual = await sha(state.files[path] ?? ""); const expected = typeof args.expectedSha256 === "string" ? args.expectedSha256 : null; if (expected && expected !== actual) throw Object.assign(new Error("文件已变化，无法恢复旧版本"), { code: "CONFLICT", actualSha256: actual }); stamp(state, path, h.text); shaSyncPlaceholder = await sha(h.text); return { path } as T; } } throw Object.assign(new Error("历史版本不存在"), { code: "NOT_FOUND" }); }
      if (command === "vault_save_conflict_copy") { const p = resolve(`/.labkit/conflicts/${basename(str("path"))}.${Date.now()}.md`); state.files[p] = str("text"); save(state); emit("vault://changed", { paths: [p] }); return { path: p } as T; }
      if (command === "index_sync_roots") { state.roots = (args.roots as Array<Record<string, unknown>> | undefined) ?? []; save(state); return state.roots as T; }
      if (command === "index_scan" || command === "index_rebuild") { const files = Object.keys(state.files); emit("index://scan-progress", { rootId: "self", seen: files.length, total: files.length, status: "done" }); emit("index://scan-complete", { rootId: "self", seen: files.length, total: files.length, status: "done" }); return { seen: files.length, total: files.length, added: files.length, updated: 0, removed: 0, status: "done" } as T; }
      if (command === "index_cancel") return { status: "cancelled" } as T;
      if (command === "index_list_dir") return walk(state.files, resolve(str("path") || "/")).filter((x) => !x.path.includes("/.labkit")) as T;
      if (command === "index_search_files") { const q = str("query").toLowerCase(); return Object.keys(state.files).filter((p) => !p.includes("/.labkit") && p.toLowerCase().includes(q)).map((path) => { const text = state.files[path]; return { fileId: `f_${path}`, rootId: "self", path, name: basename(path), ext: basename(path).split(".").at(-1) ?? "", kind: "file", size: text.length, mtimeMs: Date.now(), missing: false }; }) as T; }
      if (command === "index_search_docs") { const q = str("query").toLowerCase(); return Object.entries(state.files).filter(([p, text]) => p.endsWith(".md") && !p.includes("/.labkit") && text.toLowerCase().includes(q)).map(([path, text]) => { const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.replace(/^"|"$/g, "") ?? basename(path); const project = /^project:\s*(.+)$/m.exec(text)?.[1] ?? ""; const id = /^id:\s*(.+)$/m.exec(text)?.[1] ?? path; return { path, docId: id, projectId: project, title, type: "markdown", date: "", tags: [], snippet: text.slice(0, 180) }; }) as T; }
      if (command === "index_preview") { const p = resolve(str("path")), text = state.files[p]; if (text === undefined) throw Object.assign(new Error("文件不存在或已缺失"), { code: "NOT_FOUND" }); const ext = basename(p).split(".").at(-1)?.toLowerCase() ?? ""; const kind = ext === "csv" || ext === "tsv" ? ext : /^(png|jpg|jpeg|gif|webp|svg)$/.test(ext) ? "image" : "text"; if (kind === "csv" || kind === "tsv") { const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, preview: 200, delimiter: kind === "tsv" ? "\t" : "," }); const columns = (parsed.meta.fields ?? []).slice(0, 50); return { rootId: str("rootId") || "self", path: p, name: basename(p), kind, text, columns, rows: (parsed.data as Array<Record<string, string>>).map((row) => columns.map((column) => row[column] ?? "")), size: text.length, mtimeMs: Date.now() } as T; } return { rootId: str("rootId") || "self", path: p, name: basename(p), kind, text: kind === "image" ? undefined : text, dataUrl: kind === "image" && ext === "svg" ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}` : undefined, size: text.length, mtimeMs: Date.now() } as T; }
      if (command === "index_thumbnail") return { dataUrl: null } as T;
      if (command === "index_stats") { const files = Object.keys(state.files).filter((p) => !p.includes("/.labkit")); return { entries: files.length, documents: files.filter((p) => p.endsWith(".md")).length, thumbnails: 0, indexSize: 0, lastScanAt: now() } as T; }
      if (command === "index_clear_thumbs") return { cleared: true } as T;
      throw Object.assign(new Error(`Mock adapter 未实现命令：${command}`), { code: "NOT_IMPLEMENTED" });
    },
    async listen<T>(event: string, handler: (payload: T) => void): Promise<Unlisten> {
      const name = `labkit:${event}`;
      const listener = (message: Event) => handler((message as CustomEvent<T>).detail);
      window.addEventListener(name, listener);
      return () => window.removeEventListener(name, listener);
    },
  };
}

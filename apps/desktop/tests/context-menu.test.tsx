import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { ContextMenuHost, useContextMenuTrigger, type ContextMenuItem, type ContextMenuTarget } from "../src/components/ContextMenu";
import { ConfirmDialog } from "../src/components/overlays";
import { copyText } from "../src/lib/clipboard";
import { joinPath, normalizePath, resolveVaultPath, toVaultRelativePath } from "../src/lib/paths";
import { useUIStore } from "../src/host/store";
import { useKeybindings } from "../src/host/keybindings";
import { fileMenuItems, projectMenuItems, recordMenuItems, rootMenuItems, taskMenuItems } from "../src/host/contextMenuActions";
import { taskService } from "../src/host/services/task";
import { projectService } from "../src/host/services/project";
import { recordService } from "../src/host/services/record";
import { indexService } from "../src/host/services/index";
import { navigate, RouterNavigationBridge } from "../src/host/navigation";
import { createMockAdapter } from "../src/host/services/mockAdapter";
import type { Project, RecordItem, Task } from "../src/lib/domain";
import type { FileHit, VaultInfo } from "../src/lib/types";

const vault: VaultInfo = { rootPath: "D:\\LabKit", root: "D:\\LabKit", name: "LabKit", exists: true, writable: true, marker: true, projectCount: 2 };
const project: Project = {
  id: "p_one", title: "课题一", slug: "one", status: "active", kind: "project", parent: "", stage: "研究", owner: "王研", created: "2026-01-01", updated: "2026-01-02", start: "2026-01-01", end: "", progress: null, tags: ["测试"],
  roots: [{ id: "root_one", path: "E:/Research", label: "外部数据" }], folder: "one", path: "D:/LabKit/projects/one/project.md", aim: "目标", milestones: [], recordCount: 0, openTaskCount: 0, color: "#4F5BD5", sha256: "hash",
  autoProgress: 0, progressValue: 0, progressAuto: true, statusUpdates: [], health: null, healthUpdated: null, retrospective: "", childIds: [], stageCount: 0, stageDone: 0, stageProgress: null,
};
const otherProject: Project = { ...project, id: "p_two", title: "课题二", roots: [{ id: "root_two", path: "\\\\server\\share\\data" }] };
const record: RecordItem = { id: "r_one", projectId: project.id, type: "note", date: "2026-01-02", title: "记录一", tags: [], files: [], folder: "one", path: "D:/LabKit/projects/one/records/one.md", sha256: "hash", excerpt: "", body: "正文" };
const task: Task = { id: "t_one", title: "任务一", done: false, priority: "normal", due: "2026-01-03", lineIndex: 0 };
const target: ContextMenuTarget = { kind: "project", project };
const basicItems: ContextMenuItem[] = [
  { id: "open", label: "打开", run: vi.fn() },
  { id: "copy", label: "复制", run: vi.fn() },
];

function Harness({ items = basicItems }: { items?: ContextMenuItem[] }) {
  const openMenu = useContextMenuTrigger();
  return <><button onContextMenu={(event) => openMenu(event, target, items)} onKeyDown={(event) => openMenu(event, target, items)}>触发器</button><ContextMenuHost /><ConfirmDialog /></>;
}

function openMenu() {
  const trigger = screen.getByRole("button", { name: "触发器" });
  trigger.focus();
  fireEvent.contextMenu(trigger, { clientX: 100, clientY: 100 });
  return trigger;
}

beforeEach(() => {
  localStorage.clear();
  useUIStore.setState({ contextMenu: null, overlay: null, newKind: "project", newProjectId: null, inspectorOpen: false, inspector: null, confirm: null, closeRequested: false, toasts: [] });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useUIStore.setState({ contextMenu: null, toasts: [] });
  document.body.innerHTML = "";
});

describe("ContextMenu", () => {
  it("renders a non-modal Portal, focuses the first enabled item, and supports cyclic keyboard navigation", () => {
    const items: ContextMenuItem[] = [
      { id: "disabled", label: "不可用", disabled: true, run: vi.fn() },
      { id: "one", label: "第一项", run: vi.fn() },
      { id: "two", label: "第二项", separatorBefore: true, run: vi.fn() },
      { id: "three", label: "第三项", run: vi.fn() },
    ];
    render(<Harness items={items} />);
    openMenu();
    const menu = screen.getByRole("menu");
    expect(menu.parentElement).toBe(document.body);
    expect(menu.getAttribute("aria-modal")).toBeNull();
    expect(document.querySelector(".scrim")).toBeNull();
    expect(document.querySelector('[role="separator"]')).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第一项" }));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第二项" }));
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第三项" }));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第一项" }));
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第三项" }));
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "第一项" }));
  });

  it("opens from Shift+F10 and the Menu key", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "触发器" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).not.toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.keyDown(trigger, { key: "ContextMenu" });
    expect(screen.getByRole("menu")).not.toBeNull();
  });

  it("prioritizes menu Escape and pauses global shortcuts", () => {
    function BindingHarness() {
      useKeybindings();
      const openMenu = useContextMenuTrigger();
      return <><button onContextMenu={(event) => openMenu(event, target, basicItems)}>触发器</button><ContextMenuHost /></>;
    }
    useUIStore.setState({ overlay: "shortcuts" });
    render(<MemoryRouter><BindingHarness /></MemoryRouter>);
    openMenu();
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(useUIStore.getState().overlay).toBe("shortcuts");
    expect(screen.getByRole("menu")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useUIStore.getState().overlay).toBe("shortcuts");
  });

  it("closes on Escape and outside click and restores trigger focus", () => {
    render(<Harness />);
    const trigger = openMenu();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on Tab without trapping or restoring focus", () => {
    render(<Harness />);
    const trigger = openMenu();
    const event = createEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    fireEvent(screen.getByRole("menu"), event);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(trigger);
  });

  it("closes after an action and executes it only once", async () => {
    const run = vi.fn();
    render(<Harness items={[{ id: "open", label: "打开", run }]} />);
    const trigger = openMenu();
    const item = screen.getByRole("menuitem", { name: "打开" });
    fireEvent.click(item);
    fireEvent.click(item);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(run).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps an async action pending, disables every item, and prevents repeated activation", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const run = vi.fn(() => pending);
    render(<Harness items={[{ id: "slow", label: "慢操作", run }, { id: "other", label: "其他", run: vi.fn() }]} />);
    openMenu();
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "Enter" });
    fireEvent.keyDown(menu, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: /慢操作/ }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("menuitem").every((item) => (item as HTMLButtonElement).disabled)).toBe(true);
    await act(async () => { resolve(); await pending; });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("reports asynchronous action failures instead of claiming success", async () => {
    const run = vi.fn(async () => { throw new Error("写入失败"); });
    render(<Harness items={[{ id: "fail", label: "失败操作", run }]} />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "失败操作" }));
    await waitFor(() => expect(useUIStore.getState().toasts.some((toast) => toast.message.includes("写入失败"))).toBe(true));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("passes the menu trigger to confirmation and restores it after cancellation", async () => {
    const items: ContextMenuItem[] = [{ id: "trash", label: "移入回收站", danger: true, run: () => useUIStore.getState().requestConfirm("移入回收站", "确认？", vi.fn(), true) }];
    render(<Harness items={items} />);
    const trigger = openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "移入回收站" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "移入回收站" })).not.toBeNull());
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useUIStore.getState().confirm?.returnFocus).toBe(trigger);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("pauses global navigation while confirmation or a close request is open", () => {
    function BindingHarness() {
      useKeybindings();
      const location = useLocation();
      return <output aria-label="位置">{location.pathname}</output>;
    }
    render(<MemoryRouter initialEntries={["/projects"]}><BindingHarness /></MemoryRouter>);
    useUIStore.getState().requestConfirm("确认", "确认？", vi.fn());
    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(screen.getByLabelText("位置").textContent).toBe("/projects");
    useUIStore.getState().closeConfirm();
    useUIStore.getState().setCloseRequested(true);
    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(screen.getByLabelText("位置").textContent).toBe("/projects");
  });

  it("uses the router navigation bridge when mounted inside a Router", async () => {
    function NavigationHarness() {
      const location = useLocation();
      return <><RouterNavigationBridge /><button onClick={() => navigate("/files")}>导航</button><output aria-label="位置">{location.pathname}</output></>;
    }
    render(<MemoryRouter initialEntries={["/projects"]}><NavigationHarness /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "导航" }));
    expect(screen.getByLabelText("位置").textContent).toBe("/files");
  });

  it("clamps to an 8px viewport margin, caps height, and repositions on scroll", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 240 });
    let left = 10;
    let top = 20;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "BUTTON") return { left, top, width: 20, height: 20, right: left + 20, bottom: top + 20, x: left, y: top, toJSON: () => ({}) } as DOMRect;
      return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "触发器" });
    fireEvent.contextMenu(trigger, { clientX: 310, clientY: 230 });
    const menu = screen.getByRole("menu");
    expect(menu.style.left).toBe("50px");
    expect(menu.style.top).toBe("152px");
    expect(menu.style.maxHeight).toBe("224px");
    left = 60; top = 70;
    fireEvent.scroll(window);
    expect(menu.style.left).toBe("52px");
    expect(menu.style.top).toBe("154px");
  });
});

describe("vault paths", () => {
  it("resolves self paths with Windows separators, leading slashes, and case-insensitive containment", () => {
    expect(resolveVaultPath(vault, [project], "self", "projects\\one\\data")).toBe("D:/LabKit/projects/one/data");
    expect(resolveVaultPath(vault, [project], "self", "/projects/one/data")).toBe("D:/LabKit/projects/one/data");
    expect(resolveVaultPath(vault, [project], "self", "d:/labkit/projects/one/data")).toBe("D:/LabKit/projects/one/data");
    expect(toVaultRelativePath(vault, "D:\\LabKit\\projects\\one\\data")).toBe("projects/one/data");
    expect(joinPath("D:\\LabKit", "projects", "one")).toBe("D:/LabKit/projects/one");
  });

  it("preserves legal leading/trailing whitespace and original filename casing", () => {
    expect(normalizePath("  Data Folder/File Name.md  ")).toBe("  Data Folder/File Name.md  ");
    expect(resolveVaultPath(vault, [project], "self", "  Data Folder/File Name.md  ")).toBe("D:/LabKit/  Data Folder/File Name.md  ");
    expect(toVaultRelativePath(vault, "d:/labkit/Projects/One/Data Folder/File Name.md")).toBe("Projects/One/Data Folder/File Name.md");
    expect(resolveVaultPath(vault, [project], "self", "d:/labkit/Projects/One/File Name.md")).toBe("D:/LabKit/Projects/One/File Name.md");
  });

  it("finds external roots across all projects and supports UNC paths", () => {
    expect(resolveVaultPath(vault, [project, otherProject], "root_one", "data\\table.csv")).toBe("E:/Research/data/table.csv");
    expect(resolveVaultPath(vault, [project, otherProject], "root_two", "data/table.csv")).toBe("//server/share/data/data/table.csv");
  });

  it("rejects traversal and unknown roots", () => {
    expect(() => resolveVaultPath(vault, [project], "self", "../secret")).toThrow(/\.\./);
    expect(() => resolveVaultPath(vault, [project], "self", "D:/LabKit/../secret")).toThrow(/\.\./);
    expect(() => resolveVaultPath(vault, [project], "missing", "file")).toThrow(/找不到数据根/);
  });
});

describe("clipboard", () => {
  it("writes text and reports success only after the API resolves", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await copyText("D:/LabKit", "路径");
    expect(writeText).toHaveBeenCalledWith("D:/LabKit");
    expect(useUIStore.getState().toasts.at(-1)?.message).toBe("路径已复制");
  });

  it("reports rejected and unavailable clipboard APIs without a success toast", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("权限被拒绝"); }) } });
    await copyText("text", "内容");
    expect(useUIStore.getState().toasts.at(-1)?.message).toContain("内容复制失败");
    expect(useUIStore.getState().toasts.some((toast) => toast.message.includes("已复制"))).toBe(false);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    await copyText("text");
    expect(useUIStore.getState().toasts.at(-1)?.message).toContain("当前环境不支持剪贴板");
  });
});

describe("context menu actions", () => {
  it("presets the project for a new record and clears it when the overlay closes", () => {
    const item = projectMenuItems(project).find((entry) => entry.id === "new-record")!;
    item.run();
    expect(useUIStore.getState()).toMatchObject({ overlay: "new", newKind: "record", newProjectId: project.id });
    useUIStore.getState().closeOverlay();
    expect(useUIStore.getState().newProjectId).toBeNull();
  });

  it("builds record edit deep links and bound task actions", async () => {
    recordMenuItems(record).find((item) => item.id === "edit")!.run();
    expect(window.location.hash).toContain(`sel=${record.id}&edit=1`);
    const latest = { ...task, done: true };
    vi.spyOn(taskService, "list").mockResolvedValue({ path: "tasks.md", projectId: project.id, tasks: [latest], sha256: "hash", raw: "" });
    const toggle = vi.spyOn(taskService, "toggle").mockResolvedValue({ path: "tasks.md", projectId: project.id, tasks: [{ ...latest, done: false }], sha256: "hash", raw: "" });
    await taskMenuItems(project, task).find((item) => item.id === "toggle")!.run();
    expect(toggle).toHaveBeenCalledWith(project.id, latest);
  });

  it("keeps external files read-only and disables mock desktop reveal", () => {
    const file: FileHit = { fileId: "f_one", rootId: "root_one", path: "data/table.csv", name: "table.csv", ext: "csv", kind: "file", size: 1, mtimeMs: 0, missing: false };
    const items = fileMenuItems(file, [project], vault);
    expect(items.map((item) => item.id)).toEqual(["open", "open-external", "reveal", "copy-relative", "copy-absolute"]);
    expect(items.find((item) => item.id === "open-external")?.disabledReason).toContain("浏览器预览");
    expect(items.find((item) => item.id === "reveal")?.disabledReason).toContain("浏览器预览");
  });

  it("re-reads and validates a record by path before trashing it", async () => {
    const trashRecord = vi.spyOn(recordService, "trashRecord").mockResolvedValue({ id: "trash_one" });
    recordMenuItems(record).find((item) => item.id === "trash")!.run();
    await useUIStore.getState().confirm!.action();
    expect(trashRecord).toHaveBeenCalledWith(record);
  });

  it("binds destructive task actions to the selected project", async () => {
    vi.spyOn(projectService, "get").mockResolvedValue(project);
    const latest = { ...task, title: "最新任务" };
    vi.spyOn(taskService, "list").mockResolvedValue({ path: "tasks.md", projectId: project.id, tasks: [latest], sha256: "hash", raw: "" });
    const remove = vi.spyOn(taskService, "remove").mockResolvedValue({ path: "tasks.md", projectId: project.id, tasks: [], sha256: "hash", raw: "" });
    taskMenuItems(project, task).find((item) => item.id === "delete")!.run();
    await useUIStore.getState().confirm!.action();
    expect(remove).toHaveBeenCalledWith(project.id, latest);
  });

  it("reports failed or non-done root scans instead of claiming success", async () => {
    const scan = vi.spyOn(indexService, "scan").mockResolvedValue({ rootId: project.roots[0].id, seen: 0, added: 0, updated: 0, removed: 0, status: "error", message: "权限不足" });
    await expect(rootMenuItems(project, project.roots[0]).find((item) => item.id === "scan")!.run()).rejects.toThrow("权限不足");
    expect(scan).toHaveBeenCalledWith(project.roots[0].id);
    expect(useUIStore.getState().toasts.some((toast) => toast.message.includes("扫描完成"))).toBe(false);
  });

  it("returns NOT_SUPPORTED from mock file reveal", async () => {
    const adapter = createMockAdapter();
    await expect(adapter.invoke("file_reveal", { rootId: "self", path: "" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
  });
});

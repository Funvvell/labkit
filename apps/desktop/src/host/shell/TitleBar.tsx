import { Bell, FlaskConical, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from "lucide-react";
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { isDesktop } from "../services/ipc";
import { useUIStore } from "../store";
import { requestWindowClose } from "../windowClose";

export function TitleBar() {
  const location = useLocation(), navigate = useNavigate();
  const theme = useUIStore((state) => state.theme), setTheme = useUIStore((state) => state.setTheme), openOverlay = useUIStore((state) => state.openOverlay), toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const sidebar = useUIStore((state) => state.sidebar);
  const [windowBusy, setWindowBusy] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const crumbs = (() => {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts[0] === "projects") return ["课题", location.search.includes("view=today") ? "今日" : "全部课题"];
    if (parts[0] === "project") return ["课题", "课题详情"];
    if (parts[0] === "records") return ["记录", parts[1] === "tasks" ? "任务" : "全部记录"];
    if (parts[0] === "files") return ["文件", "索引与预览"];
    if (parts[0] === "settings") return ["设置", parts[1] ?? "常规"];
    if (parts[0] === "specimen") return ["设计验收", "组件样本"];
    return ["LabKit"];
  })();
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.dataset.theme = theme === "system" ? media.matches ? "dark" : "light" : theme;
    apply(); media.addEventListener("change", apply); return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => { document.documentElement.dataset.density = useUIStore.getState().density; document.documentElement.dataset.sidebar = useUIStore.getState().sidebar; }, [location.pathname]);
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const current = getCurrentWindow();
        setMaximized(await current.isMaximized());
        unlisten = await current.onResized(async () => {
          if (!active) return;
          try { setMaximized(await current.isMaximized()); } catch { /* window may be closing */ }
        });
      } catch (error) {
        console.error("LabKit window state failed", error);
      }
    })();
    return () => { active = false; unlisten?.(); };
  }, []);
  const windowAction = async (action: "minimize" | "toggleMaximize" | "close") => {
    if (!isDesktop) { useUIStore.getState().toast("浏览器预览不执行窗口操作"); return; }
    if (windowBusy) return;
    setWindowBusy(true);
    try {
      if (action === "close") { requestWindowClose(); return; }
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const current = getCurrentWindow();
      if (action === "minimize") await current.minimize();
      else { await current.toggleMaximize(); setMaximized(await current.isMaximized()); }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`LabKit window action failed: ${action}`, error);
      useUIStore.getState().toast(`窗口操作失败：${message}`);
    } finally {
      setWindowBusy(false);
    }
  };
  const onTitleBarDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target;
    if (target instanceof Element && target.closest("button, a, input, textarea, select, [data-native-context-menu]")) return;
    void windowAction("toggleMaximize");
  };
  return <header className="titlebar" data-tauri-drag-region="deep" data-maximized={maximized} onDoubleClick={onTitleBarDoubleClick}>
    <button className="tb-brand" onClick={() => navigate("/projects")} aria-label="LabKit 首页"><span className="tb-mark"><FlaskConical size={15} /></span><span className="tb-wordmark">LabKit</span></button>
    <div className="tb-crumb" aria-label="面包屑">{crumbs.map((crumb, index) => <span key={`${crumb}-${index}`} className={index === crumbs.length - 1 ? "cur" : ""}>{index > 0 && <span className="muted"> / </span>}{crumb}</span>)}</div>
    <div className="tb-spacer" />
    <div className="tb-actions">
      <button className="tb-search" onClick={() => openOverlay("palette")} aria-label="搜索或跳转"><Search size={13} /><span className="lbl">搜索或跳转</span><span className="kbd">Ctrl K</span></button>
      <button className="tb-icon" title={theme === "dark" ? "切换浅色" : "切换深色"} aria-label="切换主题" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}</button>
      <button className="tb-icon" title="快捷键" aria-label="快捷键帮助" onClick={() => openOverlay("shortcuts")}><span style={{ fontSize: 14, fontWeight: 600 }}>?</span></button>
      <button className="tb-icon" title="通知" aria-label="通知" onClick={() => openOverlay("notifications")}><Bell size={15} /><span className="tb-dot" /></button>
      <button className="tb-icon" title="切换侧栏" aria-label="切换侧栏" onClick={toggleSidebar}>{sidebar === "collapsed" ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}</button>
      <div className="wincontrols">{isDesktop && <><button className="winbtn" aria-label="最小化" title="最小化" disabled={windowBusy} onClick={() => void windowAction("minimize")}><span className="caption-glyph" aria-hidden="true">{"\uE921"}</span></button><button className="winbtn" aria-label={maximized ? "还原" : "最大化"} title={maximized ? "还原" : "最大化"} disabled={windowBusy} onClick={() => void windowAction("toggleMaximize")}><span className="caption-glyph" aria-hidden="true">{maximized ? "\uE923" : "\uE922"}</span></button><button className="winbtn close" aria-label="关闭" title="关闭" disabled={windowBusy} onClick={() => void windowAction("close")}><span className="caption-glyph" aria-hidden="true">{"\uE8BB"}</span></button></>}</div>
    </div>
  </header>;
}

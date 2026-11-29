import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, FolderOpen, Plus } from "lucide-react";
import { Button, ErrorState, Input } from "@labkit/ui";
import { vaultService, vaultKeys } from "../../host/services/vault";
import { settingsService } from "../../host/services/settings";
import { projectKeys } from "../../host/services/project";
import { recordKeys } from "../../host/services/record";
import { useUIStore } from "../../host/store";
import { pickDirectory } from "../../lib/directory";

export function WelcomePage() {
  const queryClient = useQueryClient(), toast = useUIStore((state) => state.toast);
  const [name, setName] = useState("我的实验室"), [path, setPath] = useState("D:/LabKit"), [mode, setMode] = useState<"create" | "open">("create"), [sample, setSample] = useState(true);
  const mutation = useMutation({
    mutationFn: async () => mode === "create" ? vaultService.create(path, name, sample) : vaultService.open(path),
    onSuccess: async (info) => { await settingsService.write({ vaultPath: info?.rootPath ?? path }); await queryClient.invalidateQueries({ queryKey: vaultKeys.info }); await queryClient.invalidateQueries({ queryKey: projectKeys.all }); await queryClient.invalidateQueries({ queryKey: recordKeys.all }); toast(mode === "create" ? "资料库已创建" : "资料库已打开"); },
  });
  return <main className="welcome"><section className="welcome-card"><span className="tb-mark"><FlaskConical size={20} /></span><h1>欢迎使用 LabKit</h1><p>课题、记录与任务以 Markdown 为唯一真源。数据只保存在本机，不联网、不上传。</p>
    <div className="seg" style={{ marginTop: 20 }}><button className={mode === "create" ? "on" : ""} onClick={() => setMode("create")}>新建资料库</button><button className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>打开已有资料库</button></div>
    <div className="field" style={{ marginTop: 16 }}><label htmlFor="vault-parent">{mode === "create" ? "父目录" : "资料库路径"}</label><div className="welcome-path"><Input id="vault-parent" value={path} onChange={(event) => setPath(event.target.value)} placeholder="D:/LabKit" /><Button variant="secondary" onClick={() => { void pickDirectory(mode === "create" ? "选择资料库父目录" : "选择已有资料库", path).then((selected) => { if (selected) setPath(selected); else toast("浏览器预览请手动输入路径"); }).catch((error) => toast(`无法选择目录：${error instanceof Error ? error.message : String(error)}`)); }}>选择目录</Button></div></div>
    {mode === "create" && <div className="field"><label htmlFor="vault-name">资料库名称</label><Input id="vault-name" value={name} onChange={(event) => setName(event.target.value)} /></div>}
    {mode === "create" && <label className="muted" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}><input type="checkbox" checked={sample} onChange={(event) => setSample(event.target.checked)} />加入三个示例课题，便于开始</label>}
    {mutation.isError && <div style={{ marginTop: 14 }}><ErrorState title="无法打开资料库" message={mutation.error instanceof Error ? mutation.error.message : "未知错误"} onRetry={() => mutation.mutate()} /></div>}
    <div className="welcome-actions"><Button variant="primary" loading={mutation.isPending} disabled={!path.trim() || mode === "create" && !name.trim()} onClick={() => mutation.mutate()}>{mode === "create" ? <Plus size={13} /> : <FolderOpen size={13} />}{mode === "create" ? "创建资料库" : "打开资料库"}</Button></div>
    <p className="muted" style={{ marginTop: 18, marginBottom: 0, fontSize: 10 }}>Markdown Vault · 本地优先 · 无遥测</p>
  </section></main>;
}

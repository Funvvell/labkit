import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { FolderPlus } from "lucide-react";
import { Button, Input, Select } from "@labkit/ui";
import { Dialog } from "../../components/overlays";
import { projectService } from "../../host/services/project";
import { templateService } from "../../host/services/template";
import { defaultTemplateId } from "../../lib/projectTemplates";
import { useUIStore } from "../../host/store";
import { localDate } from "../../lib/utils";
import type { Project } from "../../lib/domain";

export function StageDialog({ parent, onClose }: { parent: Project; onClose: () => void }) {
  const queryClient = useQueryClient(), navigate = useNavigate(), toast = useUIStore((state) => state.toast);
  const templates = useQuery({ queryKey: ["project-templates"], queryFn: () => templateService.list() });
  const [title, setTitle] = useState(""), [owner, setOwner] = useState(parent.owner), [start, setStart] = useState(localDate()), [end, setEnd] = useState(""), [templateId, setTemplateId] = useState(defaultTemplateId), [scaffold, setScaffold] = useState(true);
  const create = useMutation({
    mutationFn: () => projectService.createStage(parent.id, { title, owner, start, end, templateId, scaffold }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries();
      toast(`阶段已创建${scaffold ? "，标准文件夹已就绪" : ""}`);
      onClose();
      navigate(`/project/${encodeURIComponent(created.id)}`);
    },
    onError: (error) => toast(`阶段创建失败：${error instanceof Error ? error.message : String(error)}`),
  });
  return <Dialog
    title={`新建阶段 · ${parent.title}`}
    description="阶段是独立子课题：有自己的 project.md、tasks.md、记录与数据目录，也可以继续拆分。"
    onClose={onClose}
    closeDisabled={create.isPending}
    footer={<><Button onClick={onClose} disabled={create.isPending}>取消</Button><Button variant="primary" loading={create.isPending} disabled={!title.trim()} onClick={() => create.mutate()}><FolderPlus size={13} />创建阶段</Button></>}
  >
    <div className="field"><label>阶段名称</label><Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：基线建模、随访、统计分析" onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && title.trim()) create.mutate(); }} /></div>
    <div className="component-grid">
      <div className="field"><label>负责人</label><Input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="可选" /></div>
      <div className="field"><label>开始日期</label><Input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></div>
      <div className="field"><label>结束日期</label><Input type="date" value={end} onChange={(event) => setEnd(event.target.value)} /></div>
      <div className="field"><label>模板</label><div className="selectwrap"><Select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>{templates.data?.map((template) => <option key={template.id} value={template.id} disabled={Boolean(template.broken)}>{template.name}{template.source === "vault" ? "（资料库）" : ""}</option>)}</Select></div></div>
    </div>
    <label className="check-row"><input type="checkbox" checked={scaffold} onChange={(event) => setScaffold(event.target.checked)} /><span><strong>创建标准文件夹</strong><small>data / outputs / records / stages，和课题保持同一结构</small></span></label>
    <p className="field-hint mono">projects/{parent.folder}/stages/{localDate()}-{title.trim() ? title.trim() : "阶段名称"}/</p>
    {create.isError && <div className="conflict-card" role="alert"><h3>创建失败</h3><p>{create.error instanceof Error ? create.error.message : "未知错误"}</p></div>}
  </Dialog>;
}

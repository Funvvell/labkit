import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Flag } from "lucide-react";
import { Button } from "@labkit/ui";
import { projectService } from "../../host/services/project";
import { useUIStore } from "../../host/store";
import type { Project } from "../../lib/domain";

export interface CloseOutForm {
  conclusion: string;
  outputs: string;
  remaining: string;
  lessons: string;
}

export function CloseOutDialog({ project, openTaskCount, recordCount, onClose }: { project: Project; openTaskCount: number; recordCount: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useUIStore((state) => state.toast);
  const [form, setForm] = useState<CloseOutForm>({ conclusion: "", outputs: "", remaining: "", lessons: "" });
  const [archive, setArchive] = useState(false);
  const done = project.milestones.filter((item) => item.status === "done").length;
  const total = project.milestones.length;
  const ratio = total ? Math.round(done / total * 100) : 0;
  const overdue = project.milestones.filter((item) => item.status === "overdue").length;
  const set = (key: keyof CloseOutForm, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const save = useMutation({
    mutationFn: () => projectService.closeOut(project.id, form, archive),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast(archive ? "课题已结题并归档" : "课题已结题，复盘已写入 project.md");
      onClose();
    },
    onError: (error) => toast(`结题失败：${error.message}`),
  });
  return <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !save.isPending) onClose(); }}>
    <div className="scrim" aria-hidden="true" />
    <div className="dialog" role="dialog" aria-modal="true" aria-label="结题复盘">
      <div className="d-head"><h2 className="d-title">结题复盘</h2><div className="d-sub">写入 project.md 的「结题复盘」章节；不填写的内容不会写入。</div></div>
      <div className="d-body">
        <div className="closeout-check">
          <div className={`closeout-item ${openTaskCount ? "warn" : "ok"}`}><span className="k">未完成任务</span><span className="v">{openTaskCount} 项</span></div>
          <div className={`closeout-item ${ratio < 100 ? "warn" : "ok"}`}><span className="k">里程碑完成率</span><span className="v">{done}/{total} · {ratio}%</span></div>
          <div className={`closeout-item ${overdue ? "danger" : "ok"}`}><span className="k">逾期节点</span><span className="v">{overdue} 个</span></div>
          <div className="closeout-item"><span className="k">记录</span><span className="v">{recordCount} 条</span></div>
        </div>
        {(openTaskCount > 0 || overdue > 0) && <p className="field-hint"><Flag size={11} />还有未完成项，建议在「未完成与遗留」里写清交接方式；结题不会删除任务。</p>}
        <div className="field"><label>结论（必填）</label><textarea aria-label="结论" className="input textarea" rows={3} value={form.conclusion} onChange={(event) => set("conclusion", event.target.value)} placeholder="这个课题回答了什么，结论是什么" /></div>
        <div className="field"><label>主要产出</label><textarea aria-label="主要产出" className="input textarea" rows={2} value={form.outputs} onChange={(event) => set("outputs", event.target.value)} placeholder="图、表、报告、数据集、投稿" /></div>
        <div className="field"><label>未完成与遗留</label><textarea aria-label="未完成与遗留" className="input textarea" rows={2} value={form.remaining} onChange={(event) => set("remaining", event.target.value)} placeholder="哪些没做完，后续谁接手" /></div>
        <div className="field"><label>经验与改进</label><textarea aria-label="经验与改进" className="input textarea" rows={2} value={form.lessons} onChange={(event) => set("lessons", event.target.value)} placeholder="下次可以复用的方法或要避开的坑" /></div>
        <label className="checkrow"><input type="checkbox" checked={archive} onChange={(event) => setArchive(event.target.checked)} /><span>结题后归档（从「全部」移到「已归档」，可随时恢复）</span></label>
        {save.isError && <div className="conflict-card" role="alert"><p>{save.error.message}</p></div>}
      </div>
      <div className="d-foot"><span className="d-hint"><CheckCircle2 size={11} />Markdown 原文字节保留</span><div className="page-actions"><Button onClick={onClose} disabled={save.isPending}>取消</Button><Button variant="primary" loading={save.isPending} disabled={!form.conclusion.trim()} onClick={() => save.mutate()}>确认结题</Button></div></div>
    </div>
  </div>;
}


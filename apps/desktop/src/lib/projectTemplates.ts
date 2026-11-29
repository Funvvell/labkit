export interface ProjectTemplateSection {
  heading: string;
  body: string;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  /** Default `stage` value written on creation. */
  stage: string;
  sections: ProjectTemplateSection[];
  milestones: string[];
  tasks: string[];
}

const dataSection: ProjectTemplateSection = {
  heading: "数据管理",
  body: "原始数据放在 `data/`，分析产出放在 `outputs/`；外部数据根只索引不复制。",
};

export const builtinTemplates: ProjectTemplate[] = [
  {
    id: "builtin:blank",
    name: "空白课题",
    description: "只包含目标与下一步，适合快速记录。",
    stage: "研究",
    sections: [
      { heading: "目标", body: "补充这个课题要回答的问题。" },
      { heading: "下一步", body: "明确下一步行动。" },
    ],
    milestones: [],
    tasks: [],
  },
  {
    id: "builtin:experiment",
    name: "实验型课题",
    description: "科学问题、实验设计、材料方法、里程碑、风险与数据管理。",
    stage: "实验",
    sections: [
      { heading: "目标", body: "这个课题要验证什么假设？" },
      { heading: "科学问题", body: "- 核心问题：\n- 次要问题：" },
      { heading: "实验设计", body: "- 分组：\n- 样本量：\n- 时间点：\n- 主要终点：" },
      { heading: "材料与方法", body: "- 动物/细胞：\n- 试剂与抗体：\n- 关键仪器：" },
      { heading: "风险与备选", body: "- 主要风险：\n- 备选方案：" },
      dataSection,
    ],
    milestones: ["伦理与协议审批", "预实验完成", "正式实验取样", "数据分析与成图"],
    tasks: ["确认伦理批件与动物协议", "锁定抗体批次并做预实验"],
  },
  {
    id: "builtin:cohort",
    name: "队列随访",
    description: "研究对象、纳排标准、随访计划、伦理合规与数据管理。",
    stage: "随访",
    sections: [
      { heading: "目标", body: "这个队列要回答什么暴露—结局问题？" },
      { heading: "研究对象", body: "- 来源人群：\n- 抽样方式：\n- 目标样本量：" },
      { heading: "纳排标准", body: "- 纳入：\n- 排除：" },
      { heading: "随访计划", body: "- 随访周期：\n- 访视内容：\n- 失访处理：" },
      { heading: "伦理与合规", body: "- 伦理批件号：\n- 知情同意：\n- 数据脱敏：" },
      dataSection,
    ],
    milestones: ["伦理审批", "基线调查完成", "第一次随访完成", "数据清理锁定"],
    tasks: ["确认伦理批件与知情同意模板", "建立基线变量字典"],
  },
  {
    id: "builtin:bioinfo",
    name: "生信分析",
    description: "数据来源、分析流程、里程碑与交付物。",
    stage: "分析",
    sections: [
      { heading: "目标", body: "这次分析要回答什么生物学问题？" },
      { heading: "数据来源", body: "- 数据集：\n- 样本与分组：\n- 参考基因组/注释版本：" },
      { heading: "分析流程", body: "1. 质控\n2. 比对/定量\n3. 差异分析\n4. 富集与可视化" },
      { heading: "交付物", body: "- 分析脚本：\n- 结果表：\n- 图与报告：" },
      dataSection,
    ],
    milestones: ["数据质控通过", "主分析完成", "结果复核与出图"],
    tasks: ["确认参考基因组版本", "固定随机种子并记录软件版本"],
  },
];

export const defaultTemplateId = "builtin:blank";

export function findBuiltinTemplate(id: string): ProjectTemplate | undefined {
  return builtinTemplates.find((template) => template.id === id);
}

# LabKit Vault Format

一个 LabKit 库就是一个本地文件夹。Markdown 是唯一真源；`.labkit/` 中的数据库、历史、缓存和回收站都是派生或内部数据。

## 目录

```text
<vault>/
├─ README.md
├─ .labkit/
│  ├─ vault.json
│  ├─ index.db
│  ├─ history/
│  ├─ cache/thumbs/
│  ├─ conflicts/
│  └─ trash/
├─ projects/
│  └─ <folder>/
│     ├─ project.md
│     ├─ tasks.md
│     ├─ records/*.md
│     ├─ data/            # 可选：标准文件夹
│     ├─ outputs/         # 可选：标准文件夹
│     └─ stages/<folder>/
│        ├─ project.md    # 阶段同样是一份 project.md
│        └─ stages/...    # 阶段可继续嵌套
├─ templates/
│  └─ projects/<slug>/
│     ├─ project.md
│     └─ tasks.md        # 可选
└─ .labkitignore
```

课题目录名可改，身份只认 `project.md` 的 `id`。记录与任务不维护第二份 JSON 真相。

## project.md

```yaml
---
labkit: project
schema: 1
id: p_7f3c9a12d4
title: 小鼠肝损伤模型
slug: liver-iri
kind: project
parent: ''
status: active
stage: 建模
owner: 王研
created: 2026-11-28
updated: 2026-11-28
progress: 42
tags: [肝损伤, 纤维化]
roots:
  - id: root_liverraw
    label: 原始数据
    path: D:\research\liver-iri\raw
---
# 小鼠肝损伤模型

## 目标
建立 CCl4 诱导的小鼠肝纤维化模型。

## 里程碑
- [x] 2026-09-01 伦理审批
- [ ] 2026-12-05 12 周取样

## 下一步
完成 12 周取样。
```

状态：`planning | active | paused | done | archived`。`progress` 可空；为空时按里程碑完成率显示，不写回。未知 frontmatter、嵌套字段、注释和正文章节保留。

`kind` 为 `project | stage`，`parent` 指向直接父阶段/课题的 `p_` ID。普通课题为 `kind: project`、`parent: ''`；阶段是独立子项目，拥有自己的 `project.md`、`tasks.md`、`records/` 与可选标准文件夹。旧文件缺少这两个字段时按 `project / ''` 处理。阶段只支持归档，不物理删除；本期不跨父级搬移。发现器只递归扫描每层的 `stages/`，不会进入 `data/outputs/records`。孤儿或成环的阶段会保留显示，但内存中清空 `parent` 并标记层级警告，不阻断读取。

里程碑行格式为 `- [x] 2026-09-01 伦理审批`；日期可省略，`status` 由复选框与日期派生（未完成且日期已过为 `overdue`）。应用按行改写，外部改动后保存会以标题/日期双校验拒绝。

## 状态更新（project.md 内）

```markdown
## 状态更新

### 2026-11-29 · 有风险
**本周进展**：完成第 8 周取样。

**下周计划**：染色与评分。

**风险与求助**：抗体批次待验证。
```

固定标题 `## 状态更新`，每条 `### YYYY-MM-DD · 正常|有风险|受阻`。英文别名 `on track / at risk / off track / blocked` 同样识别；未知标签保留原文但不产生健康度。写入为追加，不重写旧块；读取按日期倒序，最新一条决定列表与看板的健康度圆点。

## 结题复盘（project.md 内）

```markdown
## 结题复盘

### 结论
模型建立成功。

### 主要产出
- 第 8 周病理评分表

### 未完成与遗留
补做 12 周取样。

### 经验与改进
提前锁定抗体批次。
```

由「结题」对话框生成，替换同名章节，其余字节保持不变；可同时把 `status` 改为 `done` 或 `archived`。

## 课题模板

`templates/projects/<slug>/project.md` 是一份合法的 `labkit: project` 文档，`id/title/created/start` 等在实例化时被替换；可选 `tasks.md` 提供初始任务行。内置模板（空白、实验、队列、生信分析）不落盘。

## tasks.md

```yaml
---
labkit: tasks
schema: 1
project: p_7f3c9a12d4
---
# 任务

- [ ] 补做 Ccl2 标准曲线 [due:: 2026-12-05] [pri:: high] ^t_8a1f2c
- [x] 订购 TRIzol [pri:: normal] ^t_2c9e40
```

一行一个任务。`^t_...` 是稳定 block id；应用只修改任务行，不重排、不删除未知行。其他 `[key:: value]` 原样保留。

## records/*.md

```yaml
---
labkit: record
schema: 1
id: r_2d8b7e41c0
project: p_7f3c9a12d4
type: experiment
date: 2026-11-28
title: CCl4 第 8 周建模记录
tags: [建模, 取样]
files:
  - root: self
    path: data/2026-11-28-week8.csv
  - root: root_liverraw
    path: pathology/week8/masson.svs
---
# CCl4 第 8 周建模记录

## 结果
纤维化评分较对照组升高。
```

类型：`experiment | meeting | decision | result | note`。`root: self` 指课题目录；其他 root 来自 `project.md`。文件引用只存 `root + path`，不存内部索引 ID。

## 外部数据根

- 一个数据根只归属一个课题；路径规范化后重复或重叠时拒绝绑定。
- 应用只扫描、搜索、预览和显式打开，不复制、不移动、不写入。
- 移动硬盘或换机器后按 root `id` 重新定位；缺失时保留引用并显示状态。
- symlink/junction 不跟随；云占位文件不自动下载内容。

## 写入与恢复

- Markdown 写入使用 SHA-256 `expectedSha256`；不匹配返回 `CONFLICT`，不覆盖。
- 覆盖前保留历史，每文件最多 20 份；删除进入 `.labkit/trash/`。
- “另存副本”进入 `.labkit/conflicts/`，不索引，避免重复 ID。
- 删除或损坏 `index.db` 后可从 Markdown 全量重建。

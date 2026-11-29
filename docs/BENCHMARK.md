# 借鉴分析：7 个科研记录产品对 LabKit 的可用机制

分析时间 2026-11-29。对象为 Gelly、protocols.io、Lab Thread、SciNote、LabArchives、Benchling、eLabFTW；名单中的 `jnar` 未能对应到具体产品，未纳入。

判断基准是 LabKit 2 的现状：Markdown 唯一真源（D1）、单库 + 外部只读根（D2）、Tauri + React（D3）、工具与云同步不在本期（D7）、课题视图不看任务依赖（D10）。

## 摘要

**最值得抄的三件事**

1. **协议变成可引用对象**：protocols.io 用 `…/v2` 把"当时用的哪一版方法"钉死，LabKit 只需要 `protocols/` 目录加 `p_x@v3` 引用，就能回答复现性里最常被问的问题。
2. **计划 vs 实际偏差**：Gelly 在实验台边把 `planned 0.6 / actual 0.72` 写在步骤旁，偏差不是事后回忆。这是 LabKit 从"记录本"变成"执行工具"的最小切口。
3. **反链**：Benchling 的 Relevant Items 让实体、条目、协议互相可见。LabKit 已有索引，补一张引用表即可，成本最低、收益最广。

**最不该抄的两件事**

1. **合规与权限体系**：21 CFR Part 11、RBAC、多租户、SOC2 认证。单机本地产品没有对手方，抄来只有成本。
2. **工作流画布与自动化规则**：SciNote 的 canvas 与无代码触发器，会把 Markdown 变成图的投影，和 D10 的取舍正面冲突。

## 逐产品

### Gelly

定位：把"实验台边做边记"做成产品，机制密度最高，气质与 LabKit 最接近。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 块级署名与版本签核 | 每个 block 标明谁添加；结果块显示 reviewed and signed by … · version 3；AI 生成内容标注模型 | `records/*.md` frontmatter 加 `reviewed_by`、`reviewed_at`、`review_hash`；块级归属留二期 | S | 改造后抄 |
| 计划 vs 实际偏差 | 执行时对照协议步骤，直接写 planned 0.6 / actual 0.72，偏差挂在第 1 步，结果可回到步骤与来源 | 记录模板固定 `## 步骤` 表（步骤/计划/实际/时间）与 `## 偏差`；索引统计偏差次数 | S | 抄 |
| Bench mode | 实验台单手操作：单步全屏、计时、少打字，协议 hands-free 执行 | 新增 `#/run/:recordId` 路由，读步骤表逐步确认、计时、一键记偏差 | M | 抄（差异化点） |
| 库存扫码与试剂识别 | 扫瓶身条码或 CAS，自动在 PubChem 找到并记录存放位置 | 离线部分：`inventory/` 条目 + `cas` 字段 + 库位；在线解析做成默认关闭的可选模块 | M | 改造后抄 |
| 备份与校验清单 | 每次运行后把 Markdown、PDF、JSON 写到用户自己的云盘，附 checksum manifest 与 verifier | 新增「快照」命令：vault → 日期目录 + `manifest.json`（sha256）+ `verify` 子命令 | S | 抄 |

关键取舍：Gelly 的加密分享页（密钥放在链接里，服务端读不到）思路很好，但 LabKit 没有发布端，先做「导出单页 HTML + 可选口令」即可。它的全局搜索 LabKit 已有（Ctrl K 面板），不重复建设。

### protocols.io

定位：把「方法」变成可引用、可版本化的一等对象，价值在引用精度而非协议库规模。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 协议版本与每版 DOI | 每个版本独立 DOI（`…/v2`），旧版永久保留，引用能精确到版本 | `protocols/<slug>.md` 带 `id`、`version`、`supersedes`；记录写 `protocol: p_x@v3`；导出时为每版算内容哈希充当本地 DOI | S | 抄 |
| 步骤级讨论 | 评论锚定到具体 step，能指出「哪一步需要澄清」 | 步骤行加稳定 block id，文末 `## 讨论` 用 `^s3` 引用 | M | 改造后抄 |
| 可执行协议 | 运行时逐步展开，内嵌计时与参数，不是静态文档 | 与 bench mode 共用一套步骤模型 | M | 抄（合并实现） |
| 结构化参数与试剂 | 每步带试剂、浓度、时长、温度、设备、视频 | 步骤表扩列；索引出「试剂用量」生成采购清单 | M | 抄（先约定表头） |
| 公开与派生 | 公开协议可 fork，保留出处与版本链 | `forked_from` 字段 + 从模板派生协议 | S | 抄 |

关键取舍：抄「版本引用」，不抄它的企业版审计与电子签名。协议一旦有了 `@v3` 这种写法，LabKit 的复现性叙事就成立了，而且完全不需要联网。

### Lab Thread

定位：ELN + LIMS + 分子工具的「单一数字线程」，强在实体贯穿设计、执行、记录与样品。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 设计对象贯穿记录 | 序列、质粒是实体，记录里 Linked Assets 直接挂，不靠附件路径 | `entities/`（plasmid、antibody、cell_line、sample）+ 记录 `entities:` 引用 | M | 改造后抄 |
| 样品字段化 | 样品页固定字段：design code、vendor、catalog、lot、volume、concentration、库位 | 实体 frontmatter 固定字段；库位拆 `freezer`、`rack`、`box`、`position` | S | 抄 |
| 数字样品对应物理库位 | 样品映射到冻存盒具体格位，可反查 | 先做字段与「按盒子分组」列表，盒子视图放二期 | M | 中期 |
| 各层级评论与审阅 | sequence、record、task、project 都能评论和 review | 本地版：记录 `review` 状态 + 导出带 diff 的审阅包给导师 | M | 改造后抄 |
| 时间戳支撑专利优先权 | 全流程步骤带时间戳与审计日志 | 已有 history 与 sha256；补「锁定记录」：写 hash 与时间，可选外部时间戳 | S | 抄 |
| 分子工具套件 | 内置引物设计、酶切/连接/PCR 模拟 | 与 D7 冲突，只能作为模块 seam 的第三方能力 | L | 不抄（核心） |

关键取舍：真正值得抄的是「实体而不是文件」——记录引用质粒或样品，而不是引用 `data/xxx.fcs`。但分子工具是另一个产品，现在接进核心会直接违背 D7。

### SciNote

定位：结构化最彻底，Project/Experiment/Task 三层加模板、库存联动与仪表盘。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 三层结构 | 任务挂在实验下，实验挂在项目下，进度逐层汇总 | `tasks.md` 行加 `[record:: r_x]`；记录页显示子任务；项目页汇总 | S | 抄 |
| 协议模板与必填字段 | 模板版本化，关键字段不填不能提交 | `templates/records/<type>.md` + 保存前校验必填章节与字段 | S | 抄 |
| 表单化录入与表单签名 | 自定义字段类型，录入即结构化，表单级电子签名 | 先做「表头约定 + frontmatter 字段」，表单设计器暂不做 | M | 改造后抄 |
| 库存与实验联动 | lot、效期、库位、低库存告警，消耗自动关联实验 | `inventory/*.md` + 记录引用；消耗用 append-only 流水，不改历史数量 | M | 中期 |
| Insights 仪表盘 | 逾期、瓶颈、成员工作量一屏看完 | 用现有索引出「本周到期/逾期/停滞项目」摘要页 | S | 抄 |
| 无代码自动化 | 规则触发派任务、改状态、发通知 | 单机加 Markdown 真源下没有可靠触发点，收益低 | L | 不抄 |

关键取舍：「必填字段」是低成本高质量约束，直接治 LabKit 记录「写了但没法比较」的毛病。画布式工作流与自动化规则则相反，会把结构化压力推给一个不该承担它的视图。

### LabArchives

定位：最像纸质笔记本的数字化，强在条目页、富组件与元数据。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 文件夹树与单页条目 | 笔记本、文件夹、条目三层，一页内嵌 Office、SnapGene、Prism 内容 | 记录正文支持 `![[file]]` 内嵌预览加图注，复用现有 preview 管线 | M | 改造后抄 |
| 自定义标识符与元数据 | 条目可加自定义 ID 与元数据，跨库检索 | frontmatter 已保留未知字段；属性面板开放常用自定义键编辑 | S | 抄 |
| 层级库存 | Freezer、Shelf、Box、Position 四级 | 与 Lab Thread 库位字段合并实现 | M | 中期（合并） |
| 设备预约 | 共享仪器与房间日历 | 独立 `bookings.md` 模块，先只读周视图 | M | 可选 |
| 签名、见证与修订历史 | 签名与见证流程，历史版本可追溯（细节待核实） | 已有 20 版历史；补签名块（人、时间、哈希） | S | 抄 |
| 组织级合规认证 | SOC2、ISO 27001、HIPAA、FedRAMP | 单机产品无对应物 | — | 不抄 |

关键取舍：LabArchives 的「条目页」LabKit 其实已有（记录详情加预览），差的是内嵌而不是跳转，这一条改动小、观感提升大。设备预约对单人实验室是伪需求，除非确实要管公共仪器。

### Benchling

定位：实体注册表加结构化表格加审阅流，科研 SaaS 的完成度标杆。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| Registry 实体与人类可读 ID | 质粒、抗体、细胞系有 schema 与 PLO06 式编号，条目里可直接挂 | 同 `entities/`；ID 用 `e_` 加短码，schema 写在 frontmatter | M | 改造后抄 |
| 结构化插入块 | 结果表、注册表、库存表、孔板与混合物表，插入即结构化 | Markdown 表格加约定表头，index 解析成结构化行 | M | 改造后抄 |
| 模板与 schema | 条目按模板创建，跨团队一致 | 与 SciNote 模板合并 | S | 抄（合并） |
| Review 与电子签名 | 条目有 Review 页签与签核 | `OutputItem` 已有 draft/review/final，扩展到 records | S | 抄 |
| Relevant Items 反链 | 自动列出相关实体与条目，双向可跳 | index 建引用表，详情页右栏「引用/被引用」 | S | 抄（性价比最高） |
| API 与 webhook 生态 | 外部系统与脚本写入 | 本地替代：CLI 加仅回环 JSON-RPC，供 qPCR 脚本写记录 | M | 改造后抄 |

关键取舍：最该抄的不是分子工具，而是反链。LabKit 已有索引，做引用表几乎零额外成本，却能把记录、文件、协议、实体第一次串起来。API 那条要克制：只开回环，不做监听公网的服务。

### eLabFTW

定位：开源自托管，实体划分最干净，可信度机制最完整。

| 机制 | 它怎么做的 | LabKit 落点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| 实验与资源双实体 | experiments 与 database items 分开，资源可被任意实验引用 | `records/` 与 `resources/`（或 entities）分离，引用用 id | M | 抄 |
| 可信时间戳 | RFC3161 时间戳服务，另有区块链存证 | 本地哈希链加可选 TSA（显式操作才联网），默认纯离线 | M | 改造后抄 |
| 模板、必填字段与步骤 | 模板、必填、步骤、权限一套 | 与前面合并 | S | 抄（合并） |
| 公开 REST API | API key 加完整 API，脚本与仪器可写 | 回环 API 加本地 token，供分析脚本 | M | 改造后抄 |
| 多格式导入导出（含 .eln） | 与 ELN 联盟互操作，可迁移 | 导出 ro-crate 风格归档包：md + manifest + 元数据 | M | 中期 |
| 自托管、不泄漏第三方 | 数据留机构内，无第三方请求 | 与 LabKit 定位一致，作为对外表述 | — | 保持 |

关键取舍：eLabFTW 证明「开源加自托管」能撑起严肃实验室，这对 LabKit 的定位是背书。双实体划分值得直接照搬；时间戳只抄结构（哈希加可选外部锚），不抄区块链。

## 横向矩阵

| 维度 | Gelly | protocols.io | Lab Thread | SciNote | LabArchives | Benchling | eLabFTW |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 记录单元 | 实验 notebook（块） | 协议版本 | 记录加实体 | 项目/实验/任务 | 条目页 | 条目加注册实体 | 实验加资源 |
| 执行面 | bench mode、计时 | 逐步运行、步骤评论 | 内嵌设计对象 | 引导步骤、表单 | 富组件页 | 结构化插入块 | 模板、待办 |
| 可信度 | 块署名、版本签核 | 版本 DOI、审计 | 时间戳（专利） | 审计、签名、RBAC | 签名/见证（待核实） | 21 CFR Part 11 签名 | 可信与区块链时间戳 |
| 协作 | 分享页、评论 | 步骤评论、工作区 | 各层评论 | 角色、审阅流 | 实时共编 | 权限、Review | 团队与权限 |
| 生态 | 桌面与手机、AI 模型可选 | DOI、机构版 | LIMS 加分子套件 | 库存、自动化 | 库存、预约、LMS | API、LIMS | REST API、.eln |

## 优先级

**近期（S，先做）**

1. 协议即对象：`protocols/` 目录、`p_x@v3` 引用、反链面板（protocols.io 加 Benchling）。落点：`packages/vault-format`、`docs/VAULT_FORMAT.md`、`crates/index-core`、记录详情右栏。
2. 记录模板加必填校验加步骤/偏差表（SciNote 加 Gelly）。落点：`templates/records/`、保存前校验、记录编辑页。
3. 快照加 manifest 加 verify（Gelly 加 eLabFTW）。落点：Tauri 命令、设置页入口、`docs/VAULT_FORMAT.md`。

**中期（M）**

4. 执行模式 `#/run/:recordId`：步骤全屏、计时、偏差快记（Gelly 加 protocols.io）。
5. 实体与资源注册表加库位：`entities/`、`resources/`、`inventory/`，先做列表与按盒分组（Benchling 加 eLabFTW 加 Lab Thread）。

**观察或放弃**

- 本地回环 API：等出现第二个需要写记录的分析脚本再开。
- 设备预约、库存扣减流水：有公共仪器或多人协作再开。
- 分子工具、工作流画布、自动化规则、账号权限、合规套件：不做。

## 新增对象的准入清单

从这 7 个产品抄任何新实体（protocol、entity、inventory、booking）之前，先过五条，否则宁可不做：

1. 脱离应用可读：纯文本打开仍能看懂，不能只有 UI 才能解释。
2. 身份在文件里：id 写在 frontmatter，目录名可改。
3. 可从 Markdown 重建：删掉 `index.db` 后仍能恢复全部关系。
4. 无网络可用：默认路径不触网，在线能力只能是显式可选。
5. 有退出路径：删除进 `.labkit/trash/`，引用方降级为「缺失」而不是报错。

五条里任何一条不成立，就说明它更适合做成模块，而不是塞进核心 schema。

## 冲突与风险

- **schema 扩张**：每加一个实体，`index.db` 全量重建必须覆盖新表；未知 frontmatter 与未知行必须继续原样保留，否则 D1 的可读性优势消失。
- **网络边界**：TSA、PubChem、AI 一律默认关闭，且不能出现在启动路径上；一旦默认联网，D7 与「无遥测」的承诺同时破产。
- **双真相**：执行模式只能读写 Markdown 步骤表；库存扣减只能 append-only。任何「运行态另存一份 JSON」的做法都会把 D1 变成口号。
- **定位漂移**：抄 Benchling 与 SciNote 很容易滑向 LIMS。LabKit 的边界仍是「本地课题工作台」，D7 继续有效。

## 信源

- Gelly：<https://www.gelly.bio/researchers>、<https://www.gelly.bio/labs>、<https://www.gelly.bio/desktop>
- protocols.io：<https://www.protocols.io/>
- Lab Thread：<https://www.labthread.com/>、<https://www.labmanager.com/lab-thread-launches-unified-platform-to-replace-fragmented-life-science-software-stacks-35331>
- SciNote：<https://www.scinote.net/product/eln/>
- LabArchives：<https://www.labarchives.com/>
- Benchling：<https://www.benchling.com/notebook>
- eLabFTW：<https://github.com/elabftw/elabftw>

待核实：LabArchives 的签名与见证具体流程、SciNote 协议版本控制的实现细节、protocols.io 运行记录的存储方式。上述条目在文中已标注，不影响优先级判断。

# LabKit 社区扩展索引

本目录是索引仓库 [`Funvvell/labkit-plugins`](https://github.com/Funvvell/labkit-plugins) 的镜像副本。索引是客户端读取扩展条目的数据源；上架、审核与发布在索引仓库进行，主仓库保留同字节副本便于离线查阅和随版本追溯。

> **版本状态**：LabKit 2.0 尚未内置第三方扩展运行时，扩展接入点与沙箱边界见 [`docs/PLUGIN_SEAMS.md`](../../docs/PLUGIN_SEAMS.md)。下列格式与字段沿用 1.x 已发布的契约（`manifest.kind`、`minAppVersion`），在 2.x 运行时落地前由 1.x 客户端消费。

## 两份索引，两种类型

| 文件 | 类型 | 客户端入口（1.x） | 装完出现在 |
| --- | --- | --- | --- |
| [`tools.json`](tools.json) | `kind: "tool"` | 工具库 →「获取更多工具」 | 工具库 / 侧栏工具分类 |
| [`widgets.json`](widgets.json) | `kind: "widget"` | 首页 →「＋ 卡片」→「获取卡片」 | 「+ 添加卡片」列表 |
| [`plugins.json`](plugins.json) | 存量合并索引 | 仅作 404 回退 | 按条目 `kind` 过滤后进两个市场 |

一个包只能属于一类：`manifest.kind` 必须与所投的索引文件一致。`kind: "both"` 仍可安装（旧式合并包），但客户端会标「旧式合并包」并记录两侧实际注册数。

## 条目字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | `[A-Za-z0-9][A-Za-z0-9_-]{0,63}`，两类索引共享命名空间 |
| `name` | 是 | 展示名称（中文） |
| `author` | 是 | 作者或组织 |
| `description` | 是 | 一句话说明能力与网络行为（如有） |
| `repo` | 是 | 公开 GitHub 仓库，`owner/name` |
| `kind` | 是 | `tool` / `widget`；存量合并包可用 `both` |
| `minAppVersion` | 是 | 最低客户端版本，按实际使用的 API 填写 |

## 上架流程

1. 在自有仓库发布 GitHub Release，资产含 `manifest.json` + `main.js` + 可选 `styles.css`；`manifest.sha256` 填 `main.js` 的 SHA-256；
2. Fork 索引仓库，按类型在 `tools.json` 或 `widgets.json` 追加一条记录，发 PR；
3. 按 [审核清单](PULL_REQUEST_TEMPLATE.md) 审核，合入即上架；
4. 客户端缓存 30 分钟，市场面板「刷新索引」立即生效。

模板：工具扩展 [`Funvvell/labkit-plugin-template`](https://github.com/Funvvell/labkit-plugin-template)，卡片扩展 [`Funvvell/labkit-plugin-template-widget`](https://github.com/Funvvell/labkit-plugin-template-widget)。

## 自定义索引源

1.x 客户端「扩展管理 → 索引源」支持三种填法：

- 留空：官方目录 `https://raw.githubusercontent.com/Funvvell/labkit-plugins/main/`，客户端拼 `<base>/tools.json` 与 `<base>/widgets.json`；
- 目录：任意 `raw.githubusercontent.com` 上的目录，同样拼两个文件名；
- 单个 `.json`：老配置继续可用，客户端读这一份并按条目 `kind` 过滤。

只允许 `https://raw.githubusercontent.com/` 域；`<base>/tools.json` 返回 404 时才回退到 `<base>/plugins.json`，网络错误与限流直接报错（不静默降级成空市场）。

## 同步约定

本目录与索引仓库保持逐字节一致：新增或修改条目时两边同改，或先改索引仓库再同步此副本。资产按字节分发，`.gitattributes` 禁止 EOL 归一化。

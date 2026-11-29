# LabKit 2

本地优先的科研课题工作台。课题、记录、任务与产出以 Markdown 为唯一真源；外部数据目录只索引和引用，不复制、不写入。

课题可以拆成任意层级的阶段，每个阶段都是独立子课题，拥有自己的目录、任务、记录与标准数据文件夹。文件页支持图片、PDF、音视频、Markdown/代码、CSV、Word、Excel、ZIP 预览，Office 二进制格式通过 Windows 预览处理器宿主显示；双击文件始终交给系统默认程序，双击文件夹进入目录。

## 开发

```bash
corepack pnpm install
corepack pnpm dev
```

桌面开发：

```bash
corepack pnpm --filter @labkit/desktop tauri dev
```

## 验证

```bash
corepack pnpm typecheck
corepack pnpm test
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --workspace
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --workspace --all-targets --all-features -- -D warnings
```

## 测试版

每轮改动完成后运行：

```bash
corepack pnpm build:test
```

脚本会在 `target/test-work/` 构建与验收，并在 `target/test-delivery/` 生成便携 ZIP、NSIS 安装包、manifest 与 SHA256；默认保留最近 5 份。测试前端写入 `apps/desktop/dist-test/`，Rust/Tauri 写入 `apps/desktop/src-tauri/target/test/`，不覆盖稳定版；构建前后校验稳定便携包、可执行文件、NSIS 安装包及 `apps/desktop/dist/index.html`（若存在）的路径与哈希。

## 数据格式

见 [docs/VAULT_FORMAT.md](docs/VAULT_FORMAT.md)。应用不迁移旧版 JSON 台账；删除 `.labkit/index.db` 后可从 Markdown 全量重建。

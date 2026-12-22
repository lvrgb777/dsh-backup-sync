# DSH 记录自动备份（dsh-backup-sync）

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Tests](https://github.com/lvrgb777/dsh-backup-sync/actions/workflows/test.yml/badge.svg)](https://github.com/lvrgb777/dsh-backup-sync/actions/workflows/test.yml)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.3-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)

> 每次启动 DeepSeek Harness（DSH），自动把工作记录与本地 skill 增量备份到指定文件夹；备份路径可在插件页随时修改。

A dependency-free DSH Host plugin that incrementally backs up sessions, skills, workspace registry, attachments, profile data, and profile configuration on every DSH startup. Includes a restore script with conflict-safe overwrite. MIT licensed.

- 项目主页：<https://lvrgb777.github.io/dsh-backup-sync/>
- 详细导入与恢复指南：[docs/IMPORT.zh.md](docs/IMPORT.zh.md)
- 插件包名：`dsh-backup-sync`
- 插件显示名：**DSH 记录自动备份**
- 默认备份路径：`~/DSH-Backups`（Windows 下为 `%USERPROFILE%\DSH-Backups`）

## 特性

- **启动自动备份**：插件激活后约 1.2 秒自动执行，后台运行，不阻塞 DSH 启动。
- **增量复制**：只复制新增或大小/修改时间变化的文件；复制前后校验源文件稳定性，先写临时文件再原子替换。
- **可自定义路径**：在 DSH 的 **Plugins** 页面打开 `dsh-backup-sync` 行即可修改；保存后热更新并很快触发一次新备份。
- **安全清理**：只有备份完全成功才删除旧的、本次 manifest 之外的已删除文件；出错时为 `partial`，不清理也不覆盖上次成功 manifest。
- **恢复脚本**：恢复前默认预览；覆盖旧文件前保存副本；支持仅恢复核心数据或连同 profile 配置一起恢复。
- **无额外 npm 依赖**：Host 备份引擎只使用 Node.js 内置模块；Web 配置页使用 DSH 的 slot 和主题变量。
- **选择性恢复与用户工具**：agent 可通过 `dsh_backup` 工具查看状态、立即备份和修改路径。

## 安装进 DSH

推荐直接从 GitHub 克隆：

```powershell
git clone https://github.com/lvrgb777/dsh-backup-sync.git
```

把克隆后的目录放在固定位置，例如 `D:\dsh-plugins\dsh-backup-sync`。然后：

1. 打开 DSH 的 **Plugins（插件）** 页面；
2. 点击 **Add plugin（添加插件）**；
3. 填写该目录的绝对路径；
4. 确认安装（插件没有安装脚本，不需要 `approvedBuilds`）；
5. 在 **Plugins → DSH 记录自动备份** 中找到 `dsh-backup-sync` 这一行，点击**行标题**（右侧带箭头）打开配置页；
6. 填写备份文件夹，点击 **保存**；
7. 首次安装后建议重启一次 DSH。

也可以从 [Releases](https://github.com/lvrgb777/dsh-backup-sync/releases) 下载 `dsh-backup-sync-1.0.0.zip`，解压后把解压出的 `dsh-backup-sync` 目录填入 **Add plugin**。

本地目录安装后，profile 中记录的是该目录的链接。请保留这份源码目录；移动或删除它后，需要在 Plugins 页面用新路径重新安装。也可以让 agent 直接安装该本地目录。

## 修改备份路径

### 插件配置页（推荐）

**Plugins → DSH 记录自动备份** → 打开 `dsh-backup-sync` 行的标题 → 修改“备份文件夹” → 保存。

- 界面上的**行标题本身就是配置入口**，没有单独的 “Configure” 文本按钮。
- 路径必须是**绝对路径**；支持 `~` 开头；推荐 `D:/DSH-Backups` 或 `D:\DSH-Backups` 写法。
- 配置层会拒绝明显不是绝对路径的值；更完整的安全校验（不能位于 DSH 主目录内、不能是已有文件、不能是磁盘根等）在备份开始时执行。
- 保存是热更新，无需重启；留空即关闭自动备份。
- 配置页不显示历史备份状态；请查看备份目录的 `manifest.json`，或用 `dsh_backup(action="status")`。

完整步骤和注意事项见 [docs/IMPORT.zh.md](docs/IMPORT.zh.md)。

### Agent 工具

插件向 DSH agent 注册了 `dsh_backup`：

```text
dsh_backup(action="status")               # 当前路径、最近结果、manifest 摘要
dsh_backup(action="run")                  # 立即备份并等待结束
dsh_backup(action="set_path", path="D:\\DSH-Backups")
dsh_backup(action="set_path", path="")    # 关闭自动备份
```

`set_path` 会完整校验目标路径，并通过 DSH 配置编辑器持久化到 profile。

### Profile 配置（高级）

在 profile 的 `cordis.patch.yml` 中，为 `dsh-backup-sync` 行设置 `config`：

```yaml
- id: dsh-backup-sync
  name: dsh-backup-sync
  config:
    targetDir: 'D:/DSH-Backups'
    includeAttachments: true
    includeProfileData: true
    includeProfiles: true
    includeAgentsSkills: true
    pruneRemoved: true
    syncOnStart: true
```

profile overlay 会整体替换该行的 `config`；未写的字段回退到 schema 默认值。

## 备份什么

默认写入 `<targetDir>\dsh-home\`，结构对应 `$DSH_HOME`：

| 备份内容 | 来源 | 说明 |
| --- | --- | --- |
| 会话与工具记录 | `$DSH_HOME/sessions/` | 历史对话、工具调用记录 |
| 用户 skill | `$DSH_HOME/skills/` | 安装在 DSH 主目录的用户 skill |
| 工作区登记 | `$DSH_HOME/storages/` | `workspace.json`、置顶/归档、投影缓存 |
| 会话附件 | `$DSH_HOME/attachments/` | 会话中的图片和上传文件 |
| profile 用户数据 | `$DSH_HOME/profile-data/` | 插件保存的用户数据 |
| profile 配置 | `$DSH_HOME/profiles/` | 仅配置与锁文件；排除 `node_modules`、`.plugin-manager` |
| 根部设置 | `cordis.patch.yml`、`settings.yaml`、`settings.yaml.imported` | 存在才复制 |
| 额外 skill | `<agentsHome>/skills/` | 默认 `%USERPROFILE%\.agents\skills`，可关闭 |

额外写入 `<targetDir>\agents-home\skills\` 和 `<targetDir>\manifest.json`：

```text
<targetDir>/
├─ manifest.json
├─ dsh-home/
│  ├─ sessions/
│  ├─ skills/
│  ├─ storages/
│  ├─ attachments/
│  ├─ profile-data/
│  ├─ profiles/
│  └─ (root settings files)
└─ agents-home/
   └─ skills/
```

**不备份**（有意排除）：

- `.credentials.yaml`、`.env`、插件登录令牌、API Key 等凭据；
- 日志、缓存、`backups`、`dsh-runtimes`、`apps` 运行时目录；
- DSH 主目录中未列入白名单的其它内容，例如第三方插件自建的状态/令牌/日志目录（如 `dsh-pocket`、`dsh-pec`、`dsh-link`、`profile-bridge` 等）以及 `tools`、`llm-deepseek`、`office-kit`；
- 工作区里的项目文件本体（代码、文档、模型、数据集等）；
- profile 里的 `node_modules`、插件安装日志；
- DSH 安装本体、内置 skill、随插件包自带的 skill；
- `customSkillDirs` 指向的非默认 skill 目录。

**项目文件不备份**。会话和文件引用只保存路径，恢复后请保持原工作区路径。项目文件本身请用 Git、网盘或其他方式单独迁移。

`manifest.json` 只在一次成功备份后更新，记录开始/结束时间、各范围数量、本次复制/未变化/删除数和全部文件清单。`dsh_backup status` 返回摘要，不打印文件清单。

## 增量与安全规则

- 只复制缺失或大小/mtime 变化的文件。
- 文件先写同目录临时文件，再原子替换目标；读取源文件前后核对大小/mtime，正在变化的文件记错并延后重试。
- 仅当一次备份完全成功时，才删除上次成功 manifest 中列出、但当前源已删除或被开关排除的旧文件。
- 有错误时状态为 `partial`，不会 prune，也不会覆盖上次成功的 manifest。
- 目标路径必须在 DSH 主目录之外，不是文件系统根，不是已有文件，也不能位于 `agentsHome/skills` 内。
- 同时运行多个 DSH 实例共用同一个备份目录未做互斥；建议一个备份目录只由一个 DSH 实例写入。

## 导入/恢复到 DSH

完整步骤、手工复制方法、长路径和路径不匹配处理见 [docs/IMPORT.zh.md](docs/IMPORT.zh.md)。核心流程：

1. 在目标机器安装好 DSH，**完全退出 DSH**；
2. 把备份文件夹复制到目标机器；
3. 用随插件提供的脚本预览并恢复：

```powershell
node scripts/restore.mjs --from "D:\DSH-Backups"
node scripts/restore.mjs --from "D:\DSH-Backups" --yes
node scripts/restore.mjs --from "D:\DSH-Backups" --yes --with-profiles
```

默认恢复记录、skill、附件、profile 数据、根部设置和 `agents-home/skills`；`--with-profiles` 额外恢复 profile 配置（第三方插件包需另行重装）。覆盖前旧版本会保存到 `%USERPROFILE%\.dsh\backups\pre-restore-<时间>`。凭据不在备份中，恢复后需要重新登录和填写 API Key。

## 配置项

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `targetDir` | `~/DSH-Backups` | 备份根目录；空关闭自动备份；非绝对路径被配置层拒绝。volatile，可在 Plugins 页面修改 |
| `includeAttachments` | `true` | 是否备份附件 |
| `includeProfileData` | `true` | 是否备份 `profile-data` |
| `includeProfiles` | `true` | 是否备份 profile 配置（不含 `node_modules`） |
| `includeAgentsSkills` | `true` | 是否备份 `<agentsHome>/skills` |
| `pruneRemoved` | `true` | 成功备份后是否清理源中已删除/被排除的旧备份文件 |
| `syncOnStart` | `true` | DSH 启动时是否自动备份 |

非 `targetDir` 字段是普通配置，修改后插件会重启；Web 配置页只暴露 `targetDir`。

## 开发与测试

Host 备份引擎只用 Node.js 内置模块，可直接运行测试：

```powershell
node --test test/backup.test.mjs
```

当前测试覆盖：首次完整备份、增量复制、源文件删除清理、范围开关、路径安全校验、配置路径格式、启动调度和状态统计。恢复脚本另行在临时目标上测试过默认恢复、`--with-profiles`、BOM manifest 和覆盖前安全副本。

```text
dsh-backup-sync/
├─ index.js              # DSH 插件入口、配置 schema、工具注册
├─ client.js             # Plugins 页面配置页
├─ lib/backup.js         # 增量备份引擎与校验
├─ scripts/restore.mjs   # 独立恢复脚本
├─ locale/               # 插件显示元数据
├─ docs/                 # 完整指南与 GitHub Pages 页面
└─ test/                 # Node 内置测试
```

## 验证状态与已知限制

- 已在 DSH `0.2.2-rc.3`（Windows Desktop profile）安装并执行过实际备份；Host 引擎 7 项测试通过。
- Web 配置页遵循 DSH Plugins 页面提供的配置 slot 与主题变量，但在开发环境中没有浏览器控制，未进行真实点击测试；其注册契约、JS 语法和 schema 已核对。
- 配置页只负责保存路径，不显示历史备份状态；状态看 `dsh_backup` 或 `manifest.json`。
- 备份包含个人会话与附件数据，即使排除了凭据，也要妥善保管备份目录。
- 本项目是社区插件，不是 DeepSeek 官方项目。

## Contributors

- [lvrgb777](https://github.com/lvrgb777) — author & maintainer
- [deepseek](https://github.com/deepseek) — contributor

## License

[MIT](LICENSE) © 2026 DSH backup sync contributors

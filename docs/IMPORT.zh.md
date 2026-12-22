# DSH 记录备份：安装、修改路径与导入恢复详细指南

本文对应插件 `dsh-backup-sync`（显示名 **DSH 记录自动备份**）。它做两件事：

1. 每次启动 DSH 时，自动把 DSH 工作记录、本地 skill 和相关数据**增量更新**到指定文件夹；
2. 让你可以随时在 DSH 插件页里修改这个文件夹，或者把已有备份重新导入另一台/重装后的 DSH。

本文既包含“把插件装进 DSH”的步骤，也包含“把备份数据导入 DSH”的步骤。

---

## 1. 先理解数据位置

DSH 的用户数据默认在：

| 系统 | DSH 主目录 | 额外 agents skill 目录 |
| --- | --- | --- |
| Windows | `%USERPROFILE%\.dsh` | `%USERPROFILE%\.agents\skills` |
| macOS / Linux | `~/.dsh` | `~/.agents/skills` |

如果设置了环境变量 `DSH_HOME` / `DSH_AGENTS_HOME`，以环境变量为准。下面以 `D:\dsh-plugins\dsh-backup-sync` 作为插件目录示例；请根据克隆或解压后的实际位置替换：

```text
D:\dsh-plugins\dsh-backup-sync
```

插件默认备份路径是 `~/DSH-Backups`（Windows 下即 `%USERPROFILE%\DSH-Backups`），可在安装后修改。

---

## 2. 把插件安装（导入）到 DSH

> 这里说的“导入 DSH”是把本地插件包安装到 DSH profile 中，而不是手工复制插件代码。

### 2.1 使用 DSH Web 界面（推荐）

先把插件目录准备好（任选其一）：

```powershell
# 方式 A：从 GitHub 克隆
git clone https://github.com/lvrgb777/dsh-backup-sync.git D:\dsh-plugins\dsh-backup-sync
```

方式 B：从 [Releases](https://github.com/lvrgb777/dsh-backup-sync/releases) 下载 zip，解压到某个固定目录。

然后：

1. 打开 DSH，点击左侧栏的 **Plugins（插件）**。
2. 点击 **Add plugin（添加插件）**。
3. 在插件来源输入框中填写本地目录的绝对路径：

   ```text
   D:\dsh-plugins\dsh-backup-sync
   ```

4. 确认安装。这个插件没有依赖安装脚本，不需要批准 `install scripts` / `approvedBuilds`。
5. 安装完成后，在 **Plugins → DSH 记录自动备份** 中找到 `dsh-backup-sync` 这一行，点击这一行的**标题**（右侧带箭头）打开配置页。界面上的配置按钮没有可见的 “Configure” 字样，标题本身就是入口。
6. 在“备份文件夹”中填写绝对路径，例如：

   ```text
   D:\DSH-Backups
   ```

   也可以保留默认值 `~/DSH-Backups`。**留空**会关闭自动备份。点击 **保存**。
7. 建议完全退出并重新启动一次 DSH。这样 Host 端插件会按真正的启动流程重新加载，也便于确认“每次启动自动备份”。

从本地目录安装后，profile 记录的是该目录的链接。请保留 `D:\dsh-plugins\dsh-backup-sync` 这份源码目录；如果移动或删除了它，需要到 Plugins 页面重新安装新路径。

安装后可以在 Plugins 页面确认：

- bundle 显示名为 **DSH 记录自动备份**；
- `dsh-backup-sync` 行处于启用/active 状态；
- 插件标题旁显示本插件图标。

首次保存路径后约 0.2 秒会触发一次备份；DSH 启动时则在启动约 1.2 秒后开始备份。备份是后台异步执行的，不会阻塞界面打开。

### 2.2 让 DSH 里的 agent 帮你安装

你也可以在新会话里直接说：

```text
请把本地插件目录 D:\dsh-plugins\dsh-backup-sync 安装到当前 DSH profile，安装后告诉我插件是否已激活。
```

agent 会通过插件管理能力安装本地 bundle。安装是否成功，以 Plugins 页面中该 bundle 的状态和应用结果为准，不要只看命令有没有报错。

### 2.3 关于手工装入 profile

**不建议**手工把插件复制到 profile 的 `node_modules`，或直接修改 profile 的 `package.json` / `cordis.patch.yml` 来“假安装”。这样容易出现：

- profile 记录了依赖但实际没有注册 bundle；
- 升级 DSH 后依赖来源失效；
- 插件不能通过 Plugins 页面开关、卸载或配置。

如果必须手工改 profile 配置（例如 headless 环境没有配置编辑服务），至少只修改现有行的 `config`，不要伪造依赖安装结果：

```yaml
- id: dsh-backup-sync
  name: dsh-backup-sync
  config:
    targetDir: 'D:/DSH-Backups'
```

profile overlay 会整体替换这一行的 `config`，所以只写 `targetDir` 时其它选项会回退到默认值。

---

## 3. 修改备份路径

### 3.1 Web 配置页

进入 **Plugins → DSH 记录自动备份**，点击 `dsh-backup-sync` 行的**标题**（右侧带箭头），修改“备份文件夹”，点击 **保存**。

- 路径必须是**绝对路径**，推荐使用斜杠（`D:/DSH-Backups`）或反斜杠（`D:\DSH-Backups`）。
- 支持 `~` 开头，插件会展开成用户目录。
- 配置页在保存前会拒绝明显不是绝对路径的值（例如 `relative\backup`）；留空即关闭自动备份，再次填写并保存会重新启用。
- 目标不能位于 DSH 主目录（`~/.dsh`）里面，也不能是磁盘根目录或已有文件。
- 不能位于 `~/.agents/skills` 里面。

保存后字段会热更新，无需重启 DSH；运行中的插件会读取新路径并很快开始一次备份。

注意：配置页负责保存路径，**不显示历史备份状态**。完整的目录安全检查（是否在 DSH 主目录内、目标是否可写等）在备份开始时执行，结果记录在 `dsh_backup(action="status")`、插件日志和备份目录的 `manifest.json` 中。遇到“保存成功但备份报错”时，请用 `status` 查看具体原因。

### 3.2 用 agent 工具修改

插件向 DSH agent 注册的工具是 `dsh_backup`：

```text
dsh_backup(action="status")
dsh_backup(action="run")
dsh_backup(action="set_path", path="D:/DSH-Backups")
dsh_backup(action="set_path", path="")
```

- `status`：返回当前路径、是否正在备份、最近一次结果、磁盘上最后一次成功的 manifest 摘要、最近的错误。
- `run`：立刻执行一次备份并等待结束。首次备份可能包含附件和会话，需要几秒到几十秒。
- `set_path`：校验路径后写入 profile，并持久化。空字符串关闭自动备份。

你也可以把这段工具说明直接当作给 agent 的指令，例如：

```text
请用 dsh_backup 工具把 DSH 备份路径改成 D:\DSH-Backups，然后查看一下 status。
```

`set_path` 通过 DSH 的配置编辑器写入 profile 的 `cordis.patch.yml`，**不会**从插件代码里重写整个文件，也不会覆盖其它插件的配置。如果当前部署没有配置编辑器（例如某些 headless 场景），工具会明确报错，此时请使用 3.1 或 3.3。

### 3.3 手工修改 profile 配置（高级）

打开当前 profile 的 `cordis.patch.yml`（默认在 `%USERPROFILE%\.dsh\profiles\<profile>\cordis.patch.yml`），加入或修改：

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

如果 profile 里已经有同一个 `id` 的配置项，直接修改其中的 `config`，不要新增重复项。修改后如果是 volatile 的 `targetDir`，通常无需重启；其它字段变化会重启插件。

---

## 4. 备份了哪些内容 / 没备份哪些内容

备份根目录结构如下（以目标路径 `D:\DSH-Backups` 为例）：

```text
D:\DSH-Backups\
├─ manifest.json
├─ dsh-home\
│  ├─ sessions\...
│  ├─ skills\...
│  ├─ storages\workspace.json
│  ├─ attachments\...
│  ├─ profile-data\...
│  ├─ profiles\...
│  ├─ cordis.patch.yml          （存在才复制）
│  ├─ settings.yaml             （存在才复制）
│  └─ settings.yaml.imported    （存在才复制）
└─ agents-home\
   └─ skills\...
```

`manifest.json` 只在一次完全成功的备份后更新，里面包含：

- 备份格式/版本、插件版本、本次开始和结束时间，以及首次成功备份的创建时间；
- DSH 主目录、目标目录；
- 各范围的文件数和字节数；
- 本次复制数、未变化数、删除数；
- 成功备份的全部文件相对路径清单（用于下次清理已删除文件）。

Web 配置页只用于修改路径，不显示这些状态；请用 `dsh_backup(action="status")` 或直接读取 `manifest.json` 查看最后一次成功备份。

### 4.1 会备份

| 范围 | 说明 |
| --- | --- |
| 会话与工具记录 | `sessions` 下所有会话历史 |
| 用户 skill | `skills` 下用户安装的 skill；额外 `<agentsHome>/skills` 可关闭 |
| 工作区登记 | `storages/workspace.json`，包括工作区列表、置顶和归档会话等 |
| 附件 | `attachments` 下会话图片和上传文件 |
| profile 用户数据 | `profile-data` 下各插件保存的数据 |
| profile 配置 | `profiles` 下的 `package.json`、patch、兼容性文件等；排除 `node_modules`、`.plugin-manager` |
| 主目录根部设置 | `cordis.patch.yml`、`settings.yaml`、`settings.yaml.imported`（存在才复制） |

### 4.2 不会备份

- `.credentials.yaml`、`.env`、各种登录令牌/API Key；
- 日志、缓存、`backups`、`dsh-runtimes`、`apps`（应用/运行时安装目录）；
- DSH 主目录中不在上表白名单内的其它内容，例如第三方插件自建的状态/令牌/日志目录（例如 `dsh-pocket`、`dsh-pec`、`dsh-link`、`profile-bridge` 等）以及 `tools`、`llm-deepseek`、`office-kit` 等；
- 工作区里的项目文件本体（代码、数据集、模型、文档等）；
- `profiles/**/node_modules`、`.plugin-manager` 安装日志；
- DSH 安装本体和内置 skill；
- 随第三方插件包一起分发的 skill；
- `customSkillDirs` 指向的非默认 skill 目录。

**工作区是路径引用**：DSH 的会话按原始工作区路径归档。迁移时如果项目目录换了盘符或路径，会话可能无法按原样打开。请尽量让目标机器上的项目路径与源机器一致，项目文件本身单独用 Git/网盘/移动硬盘迁移。

### 4.3 增量、清理与错误策略

- 只复制缺失或大小/mtime 变化的文件。
- 先写临时文件，再原子替换；复制前后核对源文件大小/mtime，正在变化的文件会被记为错误。
- 只有本次备份完全成功，才删除“上一次成功 manifest 里存在、但现在源已删除或开关已排除”的旧文件。因此删除了 skill、关闭 `includeAttachments` 后，下次成功备份会清理对应旧文件。
- 有文件失败时状态为 `partial`，不清理旧文件，不写新 manifest。下次启动/手动运行重试。
- 目标路径有安全校验，防止备份写入 DSH 主目录或自身造成递归。

---

## 5. 把备份导入/恢复到 DSH

以下流程适用于换电脑、重装系统或想从备份恢复数据。**执行前必须完全退出 DSH**（包括任务栏托盘、后台 `dsh` 进程和 Web 服务），否则正在写入的会话文件可能被覆盖或损坏。

### 5.1 准备

1. 在目标机器上安装**相同或更新版本**的 DSH（本插件在 DSH 0.2.2-rc.3 上验证过）。
2. 复制整个备份文件夹到目标机器，例如仍然放到 `D:\DSH-Backups`。
3. 如果目标机器上已有 DSH 数据，先备份现有数据目录（至少复制一份 `%USERPROFILE%\.dsh` 到安全位置）。
4. 确认目标机器上的项目文件也恢复到了相同路径（例如仍为 `D:\my-project`），否则会话的工作区路径可能对不上。
5. 确认 `%USERPROFILE%\.dsh` 对当前用户可写。

### 5.2 推荐：用恢复脚本预览并执行

插件包自带 `scripts/restore.mjs`（Node.js 脚本，无需第三方依赖）。脚本会读取 `manifest.json`，只恢复 manifest 中列出的文件；任一被选中的文件缺失或不可读时会报错并停止，不会静默跳过；越界路径会被拒绝。

在终端中执行（请把 `--from` 改成你的备份根目录）：

```powershell
cd D:\dsh-plugins\dsh-backup-sync

# 1) 预览：不写任何文件
node scripts\restore.mjs --from "D:\DSH-Backups"

# 2) 正式恢复（不包含 profile 配置）
node scripts\restore.mjs --from "D:\DSH-Backups" --yes

# 3) 连 profile 配置一起恢复（第三方插件包需要另外重装）
node scripts\restore.mjs --from "D:\DSH-Backups" --yes --with-profiles
```

常见选项：

| 选项 | 作用 |
| --- | --- |
| `--from <目录>` | 备份根目录，必须包含 `manifest.json` 和 `dsh-home` |
| `--to <目录>` | 目标 DSH 主目录，默认 `%DSH_HOME%` 或 `~/.dsh` |
| `--agents-home <目录>` | 目标 agents 主目录，默认 `%DSH_AGENTS_HOME%` 或 `~/.agents` |
| `--with-profiles` | 额外恢复 `profiles` 下的配置文件 |
| `--no-agents-skills` | 不恢复 `agents-home/skills` |
| `--yes` | 真正写入；不加只预览 |
| `--no-safety` | 覆盖前不保存旧文件副本 |

默认恢复范围：`sessions`、`skills`、`storages`、`attachments`、`profile-data`、DSH 主目录根部设置、`agents-home/skills`。profile 配置默认**不恢复**，需要显式加 `--with-profiles`。

安全行为：

- 写入前会对目标数据目录和备份目录做包含关系检查，拒绝把数据写进备份目录、也拒绝从目标目录反向“恢复”；
- 发现旧文件会被覆盖时，默认先把旧版本复制到 `%USERPROFILE%\.dsh\backups\pre-restore-<时间>\`，再执行覆盖；agents 文件的旧版本也放在这个安全目录下的 `agents-home\` 子目录中；
- 只添加/覆盖，不删除目标机器上额外的现有文件；
- 恢复完成后打印实际写入数量。

如果目标机器没有可用的 `node` 命令，使用下面的手工方法；DSH Desktop 自带了 Node 运行时，但命令行调用方式随安装方式不同，本文不默认要求这样做。

> Windows 提示：个别历史会话目录路径很长。如果 PowerShell 5.1 / 资源管理器在读取或复制时报“找不到路径的一部分”，请优先使用上面的 Node 恢复脚本（Node 能处理长路径），或在系统中启用 Win32 长路径支持后重试。备份本身保留了原始目录结构。

### 5.3 手工复制（Windows PowerShell）

先关闭 DSH，并备份现有数据：

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item "$env:USERPROFILE\.dsh" "$env:USERPROFILE\.dsh.before-restore-$stamp" -Recurse -Force
```

然后复制记录数据：

```powershell
$src = "D:\DSH-Backups\dsh-home"
$dst = "$env:USERPROFILE\.dsh"
New-Item -ItemType Directory -Force $dst | Out-Null

foreach ($name in @("sessions", "skills", "storages", "attachments", "profile-data")) {
  if (Test-Path "$src\$name") {
    New-Item -ItemType Directory -Force "$dst\$name" | Out-Null
    Copy-Item "$src\$name\*" "$dst\$name" -Recurse -Force
  }
}

# 根部设置（存在才复制）
foreach ($name in @("cordis.patch.yml", "settings.yaml", "settings.yaml.imported")) {
  if (Test-Path "$src\$name") {
    Copy-Item "$src\$name" "$dst\$name" -Force
  }
}

# 额外 agents skill
$agentsSrc = "D:\DSH-Backups\agents-home\skills"
$agentsDst = "$env:USERPROFILE\.agents\skills"
if (Test-Path $agentsSrc) {
  New-Item -ItemType Directory -Force $agentsDst | Out-Null
  Copy-Item "$agentsSrc\*" $agentsDst -Recurse -Force
}
```

如果还需要恢复 profile 配置（`package.json`、`cordis.patch.yml`、`cordis.yml`、`compatibility.json` 等），先确认目标机器已重新安装所需插件，再执行：

```powershell
if (Test-Path "$src\profiles") {
  New-Item -ItemType Directory -Force "$dst\profiles" | Out-Null
  Copy-Item "$src\profiles\*" "$dst\profiles" -Recurse -Force
}
```

**不要**把备份里的 `profiles` 与 `node_modules` 一起复制（备份本来也不包含 `node_modules`）。profile 的 `package.json` 里记录了第三方插件依赖，但插件包本身没有备份；恢复 profile 配置后，DSH 可能会提示插件缺失或无法加载，需要到 Plugins 页面重新安装这些插件。

macOS / Linux 下的手工复制等价于：

```bash
SRC="$HOME/DSH-Backups/dsh-home"
DST="$HOME/.dsh"
mkdir -p "$DST"
for name in sessions skills storages attachments profile-data; do
  if [ -d "$SRC/$name" ]; then
    mkdir -p "$DST/$name"
    cp -a "$SRC/$name/." "$DST/$name/"
  fi
done
for name in cordis.patch.yml settings.yaml settings.yaml.imported; do
  [ -f "$SRC/$name" ] && cp -a "$SRC/$name" "$DST/$name"
done
if [ -d "$HOME/DSH-Backups/agents-home/skills" ]; then
  mkdir -p "$HOME/.agents/skills"
  cp -a "$HOME/DSH-Backups/agents-home/skills/." "$HOME/.agents/skills/"
fi
```

### 5.4 恢复后第一次启动

1. 启动 DSH。
2. 检查：
   - 原工作区是否出现，历史会话是否可以打开；
   - 会话中的图片/附件是否正常；
   - 新开一个会话，skill 列表中是否出现恢复的 skill（用户 skill 来自 `.dsh/skills`，插件自带的 skill 需要对应插件）；
   - 如果恢复了 profile 配置，到 Plugins 页面把缺失的第三方插件重新安装。
3. 重新登录 DeepSeek 账号并填写 API Key —— **凭据不在备份中**。
4. 如果要继续自动备份，确认本插件在目标机器也已安装，并且在 Plugins → DSH 记录自动备份 中打开 `dsh-backup-sync` 行、确认路径正确。否则恢复后的会话不会自动备份。

### 5.5 只恢复一部分

- 只想拿回会话记录：只复制 `sessions`、`storages`、`attachments`（以及需要的 `profile-data`）。
- 只想恢复 skill：复制 `skills` 与 `agents-home/skills` 下的内容即可，重启或等待 DSH 发现新 skill。
- 换机器但不恢复插件配置：只执行默认恢复（不要 `--with-profiles`），然后在新机器上重新安装需要的插件并把配置重新填一遍。
- 恢复后发现当前资料比备份新：不要直接 `--yes` 覆盖；先关闭 DSH，把当前 `%USERPROFILE%\.dsh` 另存，再合并需要的会话文件。恢复脚本只会添加/覆盖，不会自动合并同 ID 会话的差异。

---

## 6. 插件配置项

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `targetDir` | `~/DSH-Backups` | 备份根目录；空字符串关闭自动备份；非绝对路径会在配置层被拒绝。volatile 字段，可在 Plugins 页面热修改 |
| `includeAttachments` | `true` | 是否备份会话附件 |
| `includeProfileData` | `true` | 是否备份 `profile-data` |
| `includeProfiles` | `true` | 是否备份 profile 配置（不含 `node_modules`） |
| `includeAgentsSkills` | `true` | 是否备份 `<agentsHome>/skills` |
| `pruneRemoved` | `true` | 成功备份后是否清理已删除/被排除的旧文件 |
| `syncOnStart` | `true` | DSH 启动后是否自动备份 |

非 `targetDir` 字段是普通配置，修改会重启插件；Web 配置表单只暴露 `targetDir`。其它字段可通过 profile 的 `cordis.patch.yml` 修改。

---

## 7. 常见问题

**Q1：安装后没有看到备份文件夹？**

先确认：插件行是否启用、Plugins → DSH 记录自动备份 中 `dsh-backup-sync` 行里的路径是否非空、DSH 是否已经重启过；再用 `dsh_backup(action="status")` 看 `lastRun`、`manifest` 和 `manifestError`。首次自动备份在启动约 1.2 秒后开始，附件多时需要一段时间。

**Q2：`dsh_backup set_path` 写入时报 `This profile cannot persist plugin configuration: the config editor or profile entry is unavailable.`？**

当前运行方式没有配置编辑器或 profile 行不可寻址。改用 Web 配置页；在 headless 环境里可手工编辑 profile 的 `cordis.patch.yml`。

**Q3：状态是 `partial`？**

查看返回的 `errors`（最多 200 条）和日志。常见原因：目标磁盘空间不足、没有写权限、源文件正在进行长会话写入、目标路径是只读网络盘。修复后再次运行即可；partial 不会清理旧文件，也不会替换上一个成功 manifest。

**Q4：备份目录里没有 `.credentials.yaml`，是漏了吗？**

不是。凭据有意排除。恢复后请重新登录/填写 API Key。这样即使备份盘丢失，API Key/令牌也不会一起泄露。会话本身、附件和插件数据仍可能包含敏感内容，请妥善保管备份目录。

**Q5：工作区项目文件会备份吗？**

不会。只备份 DSH 主目录内的记录与 skill。项目文件请用 Git、网盘、移动硬盘等单独迁移；并且尽量保持与源机器相同的工作区路径。

**Q6：在另一台机器导入后，会话列表里看不到旧会话？**

先确认 `sessions`、`storages/workspace.json` 是否都恢复了，再检查工作区路径是否存在。DSH 会话按工作区路径组织，换盘符/路径后可能需要在目标机器恢复原路径。恢复插件自身的配置不会自动恢复第三方插件的代码包。

**Q7：可以把备份放到 DSH 主目录里吗？**

不可以。插件会拒绝目标路径位于 `%USERPROFILE%\.dsh` 内，避免“备份里包含备份”的递归和污染。请选一个主目录之外的文件夹。

---

## 8. 验证范围与限制

本插件已在 DSH 0.2.2-rc.3（Desktop profile）上安装并执行过实际备份；Host 备份引擎有 Node 单元测试覆盖增量复制、排除项、清理、路径校验和状态统计。Web 配置页依赖 DSH 的 Plugins 配置槽和主题变量，本文档与安装说明不替代实际点击验证：请在 DSH 界面里打开 `dsh-backup-sync` 行，确认配置页、保存结果和目标目录中的 `manifest.json`。配置页不显示历史备份状态，这是已知限制，状态请以 `dsh_backup(action="status")` 或 `manifest.json` 为准。

自动备份的触发时机是：插件加载后延迟约 1.2 秒开始；不是 DSH 进程启动的严格第一毫秒。若插件被禁用、目标路径为空或 DSH 进程很快退出，则不会完成备份。活动会话文件在复制时有变化校验，极端情况下会跳过并在下次重试。

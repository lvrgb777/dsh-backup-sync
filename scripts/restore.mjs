#!/usr/bin/env node
/**
 * Restore a dsh-backup-sync backup into a DSH home.
 *
 * Close DSH before running this script. By default it restores records,
 * skills, attachments, profile data, root settings, and agents-home skills.
 * Profile configuration (package lists and patches) is opt-in with
 * --with-profiles because third-party plugin packages are not part of the
 * backup and may need reinstalling.
 */
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

const DSH_DATA_DIR = 'dsh-home'
const AGENTS_DATA_DIR = 'agents-home'
const MANIFEST_FILE = 'manifest.json'

const USAGE = `
用法:
  node scripts/restore.mjs --from <备份文件夹> [选项]

必须:
  --from <目录>         备份根目录，其中包含 manifest.json 和 dsh-home/

常用选项:
  --to <目录>           目标 DSH 主目录（默认 %DSH_HOME% 或 ~/.dsh）
  --agents-home <目录>  目标 agents 主目录（默认 %DSH_AGENTS_HOME% 或 ~/.agents）
  --with-profiles       同时恢复 profile 配置（package.json、cordis.patch.yml 等）。
                        第三方插件包本身不在备份中，目标机器可能需要重新安装插件。
  --no-agents-skills    不恢复 agents-home/skills。
  --yes                 真正写入。不加此项只做预览。
  --no-safety           覆盖已有文件前不保存旧版本副本。
  --help                显示本帮助。

请先完全退出 DSH。默认恢复范围：sessions、skills、storages、attachments、
profile-data、DSH 主目录下的设置文件，以及 agents-home/skills。
凭据文件不在备份中，恢复后需要重新登录/填写 API Key。
`.trim()

const parsed = parseArgs({
  options: {
    from: { type: 'string' },
    to: { type: 'string' },
    'agents-home': { type: 'string' },
    'with-profiles': { type: 'boolean', default: false },
    'no-agents-skills': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    'no-safety': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
  strict: true,
  allowPositionals: false,
})
const options = parsed.values

if (options.help || options.from === undefined) {
  console.log(USAGE)
  process.exit(options.help ? 0 : 1)
}

/** Whether `child` is inside or equal to `parent`. */
function isWithin(parent, child) {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Validate a manifest-relative POSIX path. */
function safeRelative(value) {
  if (typeof value !== 'string') throw new Error('manifest 中的路径不是字符串')
  const parts = value.split('/')
  if (parts.length === 0 || parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`manifest 包含不安全的路径: ${value}`)
  }
  if (parts[0] !== DSH_DATA_DIR && parts[0] !== AGENTS_DATA_DIR) {
    throw new Error(`manifest 包含未知备份位置: ${value}`)
  }
  return parts
}

const backupRoot = resolve(options.from)
const dshHome = resolve(options.to ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'))
const agentsHome = resolve(options['agents-home'] ?? process.env.DSH_AGENTS_HOME ?? join(homedir(), '.agents'))

if (isWithin(backupRoot, dshHome) || isWithin(backupRoot, agentsHome)) {
  throw new Error('目标目录不能位于备份源文件夹内部。请检查 --to / --agents-home。')
}
if (isWithin(dshHome, backupRoot) || isWithin(agentsHome, backupRoot)) {
  throw new Error('备份源文件夹不能位于目标数据目录内部。请检查 --from。')
}

const manifestText = (await readFile(join(backupRoot, MANIFEST_FILE), 'utf8')).replace(/^\uFEFF/, '')
const manifest = JSON.parse(manifestText)
if (manifest?.format !== 'dsh-backup-sync' || !Array.isArray(manifest.files)) {
  throw new Error('不是有效的 dsh-backup-sync 备份（manifest.json 格式不匹配）。')
}
if (manifest.schemaVersion !== 1) {
  throw new Error(`不支持的备份格式版本: ${String(manifest.schemaVersion)}`)
}

const includeProfiles = options['with-profiles'] === true
const includeAgentsSkills = options['no-agents-skills'] !== true

/** Select the files that this invocation restores. */
function isSelected(file) {
  const parts = safeRelative(file)
  if (parts[0] === AGENTS_DATA_DIR) {
    return includeAgentsSkills && parts[1] === 'skills'
  }
  const rest = parts.slice(1)
  if (rest.length === 1) return true
  if (rest[0] === 'profiles') return includeProfiles
  return ['sessions', 'skills', 'storages', 'attachments', 'profile-data'].includes(rest[0])
}

const selected = []
for (const file of manifest.files) {
  if (!isSelected(file)) continue
  const parts = safeRelative(file)
  const source = resolve(backupRoot, ...parts)
  if (!isWithin(backupRoot, source)) throw new Error(`源路径越界: ${file}`)
  let destination
  if (parts[0] === DSH_DATA_DIR) {
    destination = resolve(dshHome, ...parts.slice(1))
    if (!isWithin(dshHome, destination)) throw new Error(`目标路径越界: ${file}`)
  } else {
    destination = resolve(agentsHome, ...parts.slice(1))
    if (!isWithin(agentsHome, destination)) throw new Error(`目标路径越界: ${file}`)
  }
  try {
    const info = await stat(source)
    if (!info.isFile()) throw new Error('不是普通文件')
  } catch (error) {
    throw new Error(`备份文件缺失或不可读: ${file} (${error.message})`)
  }
  selected.push({ file, kind: parts[0], source, destination })
}

if (selected.length === 0) {
  throw new Error('在 manifest 中没有找到可恢复的文件。请检查备份是否成功，以及所选恢复范围是否正确。')
}

let conflicts = 0
for (const item of selected) {
  try {
    const info = await stat(item.destination)
    if (info.isFile()) conflicts += 1
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

console.log(`备份来源: ${backupRoot}`)
console.log(`上次成功备份: ${manifest.finishedAt ?? '未知'}`)
console.log(`恢复目标 DSH 主目录: ${dshHome}`)
console.log(`恢复目标 agents 主目录: ${agentsHome}`)
console.log(`待恢复文件: ${selected.length}，其中会覆盖已有文件: ${conflicts}`)
console.log(`Profile 配置: ${includeProfiles ? '包含' : '不包含（需要时加 --with-profiles）'}`)
console.log(`agents-home skill: ${includeAgentsSkills ? '包含' : '不包含'}`)

if (options.yes !== true) {
  console.log('\n这是预览，没有写入任何文件。确认 DSH 已退出后，加 --yes 执行恢复。')
  process.exit(0)
}

let safetyRoot
if (options['no-safety'] !== true && conflicts > 0) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  safetyRoot = join(dshHome, 'backups', `pre-restore-${stamp}`)
  console.log(`覆盖前安全副本: ${safetyRoot}`)
}

let written = 0
let backedUp = 0
for (const item of selected) {
  if (safetyRoot !== undefined) {
    try {
      const info = await stat(item.destination)
      if (info.isFile()) {
        const relativeFromDataRoot = item.kind === DSH_DATA_DIR
          ? [DSH_DATA_DIR, ...relative(dshHome, item.destination).split(/[\\/]/)]
          : [AGENTS_DATA_DIR, ...relative(agentsHome, item.destination).split(/[\\/]/)]
        const safetyFile = resolve(safetyRoot, ...relativeFromDataRoot)
        if (!isWithin(safetyRoot, safetyFile)) throw new Error(`安全副本路径越界: ${item.destination}`)
        await mkdir(dirname(safetyFile), { recursive: true })
        await copyFile(item.destination, safetyFile)
        backedUp += 1
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  await mkdir(dirname(item.destination), { recursive: true })
  await copyFile(item.source, item.destination)
  written += 1
}

console.log(`\n恢复完成：写入 ${written} 个文件。`)
if (backedUp > 0) console.log(`覆盖前已保存 ${backedUp} 个旧文件到 ${safetyRoot}`)
console.log('现在可以启动 DSH。凭据不在备份中，请按需重新登录和填写 API Key。')

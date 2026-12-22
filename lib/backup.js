/**
 * Incremental backup engine for DSH work records and local skills.
 *
 * This module uses only Node built-ins so the copy logic can be unit-tested
 * without booting DeepSeek Harness.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import {
  copyFile, lstat, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

/** Version reported in the manifest (keep in sync with package.json). */
export const TOOL_VERSION = '1.0.0'

/** Manifest format marker. */
export const BACKUP_FORMAT = 'dsh-backup-sync'
/** Manifest schema version. */
export const MANIFEST_SCHEMA_VERSION = 1
/** Manifest file name at the backup root. */
export const MANIFEST_FILE = 'manifest.json'

/** Folder holding a mirror of `$DSH_HOME` inside the backup target. */
export const DSH_DATA_DIR = 'dsh-home'
/** Folder holding the extra agents-home skill mirror. */
export const AGENTS_DATA_DIR = 'agents-home'

/**
 * Config-level shape check for the backup folder: empty disables backups,
 * otherwise the value must be absolute (drive, UNC, leading slash, or ~).
 * Full safety checks run when a backup starts, through resolveTargetDir.
 */
export const TARGET_DIR_PATTERN = /^(?:$|~$|~[\\/].*|[\\/].*|[A-Za-z]:[\\/].*|\\\\[^\\/]+[\\/][^\\/]+(?:[\\/].*)?)$/

/** Root files copied verbatim from `$DSH_HOME`, when present. */
const DSH_ROOT_FILES = ['cordis.patch.yml', 'settings.yaml', 'settings.yaml.imported']
/** Directory names never copied from profile directories. */
const PROFILE_EXCLUDES = new Set(['node_modules', '.plugin-manager'])
/** Limits the number of diagnostics kept in a result. */
const MAX_ERRORS = 200
/** Copy retries when a source file changes while it is being read. */
const STABLE_COPY_ATTEMPTS = 3
/** Sources are considered stable when size and mtime are unchanged. */
const MTIME_TOLERANCE_MS = 1.5

/** Error with a stable machine-readable code. */
export class BackupError extends Error {
  /**
   * @param {string} code Machine-readable reason.
   * @param {string} message User-facing detail.
   */
  constructor(code, message) {
    super(message)
    this.name = 'BackupError'
    this.code = code
  }
}

/**
 * Default backup root for a fresh installation.
 * @returns {string} `<home>/DSH-Backups`.
 */
export function defaultTargetDir() {
  return join(homedir(), 'DSH-Backups')
}

/**
 * Resolve the active DSH home.
 * @param {NodeJS.ProcessEnv} [env] Environment to read.
 * @returns {string} Absolute DSH home.
 */
export function resolveDshHome(env = process.env) {
  return resolve(env.DSH_HOME || join(homedir(), '.dsh'))
}

/**
 * Resolve the shared agents home used for extra local skills.
 * @param {NodeJS.ProcessEnv} [env] Environment to read.
 * @returns {string} Absolute agents home.
 */
export function resolveAgentsHome(env = process.env) {
  return resolve(env.DSH_AGENTS_HOME || join(homedir(), '.agents'))
}

/** Expand a leading `~` without invoking a shell. */
function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return value
}

/** Whether `child` is `parent` itself or lives below it. */
function isWithin(parent, child) {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Convert a relative path to the POSIX form stored in the manifest. */
function toPosix(value) {
  return value.split(sep).join('/')
}

/** Validate and normalize the backup root. */
export function resolveTargetDir(rawTarget, { dshHome, agentsHome } = {}) {
  if (typeof rawTarget !== 'string') {
    throw new BackupError('TARGET_INVALID', 'The backup folder must be a string path.')
  }
  const trimmed = rawTarget.trim()
  if (trimmed === '') {
    throw new BackupError('TARGET_NOT_SET', 'No backup folder is configured.')
  }
  const expanded = expandHome(trimmed)
  if (!isAbsolute(expanded)) {
    throw new BackupError('TARGET_NOT_ABSOLUTE', `The backup folder must be an absolute path: ${trimmed}`)
  }
  const target = resolve(expanded)
  if (target === parse(target).root) {
    throw new BackupError('TARGET_IS_ROOT', 'The backup folder must not be a filesystem root.')
  }

  const home = resolve(dshHome ?? resolveDshHome())
  if (isWithin(home, target)) {
    throw new BackupError('TARGET_INSIDE_DSH_HOME', 'The backup folder must be outside the DSH home directory.')
  }

  const agents = resolve(agentsHome ?? resolveAgentsHome())
  const agentsSkills = join(agents, 'skills')
  if (isWithin(agentsSkills, target)) {
    throw new BackupError('TARGET_INSIDE_AGENTS_SKILLS', 'The backup folder must not be inside the agents skills directory.')
  }

  try {
    const info = statSync(target)
    if (!info.isDirectory()) {
      throw new BackupError('TARGET_NOT_DIRECTORY', `The backup path exists but is not a folder: ${target}`)
    }
  } catch (error) {
    if (error instanceof BackupError) throw error
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
      throw new BackupError('TARGET_UNREADABLE', `Cannot inspect the backup folder ${target}: ${error.message}`)
    }
  }
  return target
}

/**
 * Build the ordered list of data scopes mirrored into the backup.
 * @param {object} options Source roots and scope switches.
 * @returns {Array<object>} Scopes consumed by syncBackup.
 */
export function buildScopes(options = {}) {
  const dshHome = resolve(options.dshHome ?? resolveDshHome())
  const agentsHome = resolve(options.agentsHome ?? resolveAgentsHome())
  const includeAttachments = options.includeAttachments !== false
  const includeProfileData = options.includeProfileData !== false
  const includeProfiles = options.includeProfiles !== false
  const includeAgentsSkills = options.includeAgentsSkills !== false

  /** @type {Array<object>} */
  const scopes = []
  const addDir = (id, sourceRoot, destination, extra = {}) => {
    scopes.push({ id, kind: 'dir', sourceRoot, destination, ...extra })
  }
  addDir('sessions', join(dshHome, 'sessions'), `${DSH_DATA_DIR}/sessions`)
  addDir('skills', join(dshHome, 'skills'), `${DSH_DATA_DIR}/skills`)
  addDir('storages', join(dshHome, 'storages'), `${DSH_DATA_DIR}/storages`)
  if (includeAttachments) addDir('attachments', join(dshHome, 'attachments'), `${DSH_DATA_DIR}/attachments`)
  if (includeProfileData) addDir('profile-data', join(dshHome, 'profile-data'), `${DSH_DATA_DIR}/profile-data`)
  if (includeProfiles) {
    addDir('profiles', join(dshHome, 'profiles'), `${DSH_DATA_DIR}/profiles`, {
      filter: relativePath => !relativePath.split(/[\\/]/).some(part => PROFILE_EXCLUDES.has(part)),
    })
  }
  scopes.push({
    id: 'root-settings',
    kind: 'files',
    files: DSH_ROOT_FILES.map(name => ({
      source: join(dshHome, name),
      relative: name,
      destination: `${DSH_DATA_DIR}/${name}`,
    })),
  })
  if (includeAgentsSkills) {
    addDir('agents-skills', join(agentsHome, 'skills'), `${AGENTS_DATA_DIR}/skills`)
  }
  return scopes
}

/** Sleep helper for copy stability retries. */
function sleep(ms) {
  return new Promise(resolveSleep => { setTimeout(resolveSleep, ms) })
}

/** Throw the standard abort error when the run was cancelled. */
function throwIfAborted(signal) {
  if (signal?.aborted) throw new BackupError('ABORTED', 'The backup was cancelled.')
}

/** Format a path for diagnostics without changing normal paths. */
function relativeSource(root, file) {
  const rel = relative(root, file)
  return rel === '' ? '.' : toPosix(rel)
}

/**
 * Discover files for one directory scope.
 * @returns {Promise<object>} entries, warnings, and whether the root existed.
 */
async function collectDirScope(scope, signal, errors) {
  const entries = []
  let present = true
  const root = scope.sourceRoot
  let rootInfo
  try {
    rootInfo = await lstat(root)
  } catch (error) {
    if (error?.code === 'ENOENT') return { entries, present: false }
    pushError(errors, scope.id, '.', error)
    return { entries, present: false }
  }
  if (!rootInfo.isDirectory()) {
    pushError(errors, scope.id, '.', new BackupError('NOT_A_DIRECTORY', 'The source is not a directory.'))
    return { entries, present: false }
  }

  const walk = async (directory, relativeDirectory) => {
    throwIfAborted(signal)
    let children
    try {
      children = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      pushError(errors, scope.id, relativeDirectory || '.', error)
      return
    }
    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const child of children) {
      throwIfAborted(signal)
      const rel = relativeDirectory === '' ? child.name : `${relativeDirectory}${sep}${child.name}`
      const source = join(directory, child.name)
      if (scope.filter && !scope.filter(rel, child.isDirectory())) continue
      if (child.isDirectory()) {
        await walk(source, rel)
        continue
      }
      if (child.isFile()) {
        try {
          const info = await stat(source)
          entries.push({
            source,
            relative: rel,
            destination: `${scope.destination}/${toPosix(rel)}`,
            size: info.size,
            mtimeMs: info.mtimeMs,
            mtime: info.mtime,
            atime: info.atime,
          })
        } catch (error) {
          pushError(errors, scope.id, toPosix(rel), error)
        }
        continue
      }
      if (child.isSymbolicLink()) {
        try {
          const target = await stat(source)
          if (target.isFile()) {
            entries.push({
              source,
              relative: rel,
              destination: `${scope.destination}/${toPosix(rel)}`,
              size: target.size,
              mtimeMs: target.mtimeMs,
              mtime: target.mtime,
              atime: target.atime,
              symlink: true,
            })
          } else {
            pushError(errors, scope.id, toPosix(rel), new BackupError('SYMLINK_DIRECTORY', 'Directory symlinks are not followed.'))
          }
        } catch (error) {
          pushError(errors, scope.id, toPosix(rel), error)
        }
      }
    }
  }

  await walk(root, '')
  return { entries, present: true }
}

/** Collect the explicitly listed root files. */
async function collectFileScope(scope, errors) {
  const entries = []
  for (const file of scope.files) {
    try {
      const info = await stat(file.source)
      if (!info.isFile()) {
        pushError(errors, scope.id, file.relative, new BackupError('NOT_A_FILE', 'The configured source is not a file.'))
        continue
      }
      entries.push({
        source: file.source,
        relative: file.relative,
        destination: file.destination,
        size: info.size,
        mtimeMs: info.mtimeMs,
        mtime: info.mtime,
        atime: info.atime,
      })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      pushError(errors, scope.id, file.relative, error)
    }
  }
  return { entries, present: entries.length > 0 || scope.files.some(file => existsSync(file.source)) }
}

/** Add a bounded diagnostic record. */
function pushError(errors, scope, file, error) {
  if (errors.length >= MAX_ERRORS) {
    if (!errors.truncated) errors.truncated = true
    return
  }
  errors.push({
    scope,
    path: typeof file === 'string' ? file : String(file),
    code: error?.code ?? 'ERROR',
    message: error?.message ?? String(error),
  })
}

/** Ensure a destination parent directory exists. */
async function ensureParent(file) {
  await mkdir(dirname(file), { recursive: true })
}

/** Rename over an existing file on platforms where rename refuses to replace. */
async function replaceFile(temp, destination) {
  try {
    await rename(temp, destination)
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error?.code)) throw error
    await rm(destination, { force: true })
    await rename(temp, destination)
  }
}

/**
 * Copy one file through a temporary sibling and verify that the source did
 * not change while it was being read. The destination is replaced atomically
 * where the filesystem supports it.
 */
async function copyStable(source, destination, signal) {
  let lastChange
  for (let attempt = 0; attempt < STABLE_COPY_ATTEMPTS; attempt++) {
    throwIfAborted(signal)
    const before = await stat(source)
    await ensureParent(destination)
    const temp = `${destination}.dsh-backup-${randomBytes(5).toString('hex')}.tmp`
    try {
      await copyFile(source, temp)
      throwIfAborted(signal)
      const after = await stat(source)
      if (after.size !== before.size || Math.abs(after.mtimeMs - before.mtimeMs) > MTIME_TOLERANCE_MS) {
        lastChange = new BackupError('SOURCE_CHANGED', 'The source changed while it was being copied.')
        await rm(temp, { force: true })
        await sleep(120)
        continue
      }
      await utimes(temp, before.atime, before.mtime)
      await replaceFile(temp, destination)
      return { size: before.size, mtimeMs: before.mtimeMs }
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {})
      if (error instanceof BackupError) throw error
      throw error
    }
  }
  throw lastChange ?? new BackupError('SOURCE_CHANGED', 'The source did not settle while it was being copied.')
}

/** Decide whether an existing destination already matches the source. */
async function destinationIsCurrent(entry, destination) {
  try {
    const info = await stat(destination)
    return info.isFile() && info.size === entry.size && Math.abs(info.mtimeMs - entry.mtimeMs) <= MTIME_TOLERANCE_MS
  } catch {
    return false
  }
}

/** Read the raw manifest, returning undefined for absent or malformed files. */
async function readRawManifest(targetRoot) {
  try {
    const text = await readFile(join(targetRoot, MANIFEST_FILE), 'utf8')
    const parsed = JSON.parse(text)
    if (
      parsed?.format !== BACKUP_FORMAT
      || parsed?.schemaVersion !== MANIFEST_SCHEMA_VERSION
      || !Array.isArray(parsed.files)
    ) return undefined
    return parsed
  } catch {
    return undefined
  }
}

/** Read a compact summary of the last successful manifest. */
export async function readManifest(targetRoot) {
  const raw = await readRawManifest(targetRoot)
  if (raw === undefined) return undefined
  return {
    format: raw.format,
    schemaVersion: raw.schemaVersion,
    toolVersion: raw.toolVersion,
    createdAt: raw.createdAt,
    startedAt: raw.startedAt,
    finishedAt: raw.finishedAt,
    profile: raw.profile,
    source: raw.source,
    target: raw.target,
    scopes: raw.scopes,
    totals: raw.totals,
    fileCount: raw.files.length,
  }
}

/** Convert a manifest-relative POSIX path into an absolute path inside the target. */
function manifestFilePath(targetRoot, rel) {
  if (typeof rel !== 'string' || rel === '') return undefined
  const parts = rel.split('/')
  if (parts.some(part => part === '..' || part === '' || part === '.')) return undefined
  if (parts[0] !== DSH_DATA_DIR && parts[0] !== AGENTS_DATA_DIR) return undefined
  const absolute = resolve(targetRoot, ...parts)
  if (!isWithin(targetRoot, absolute) || absolute === targetRoot) return undefined
  return absolute
}

/** Remove files that the previous manifest listed but the new source set no longer has. */
async function prunePrevious(previous, targetRoot, currentFiles, errors) {
  const wanted = new Set(currentFiles)
  let removed = 0
  for (const rel of previous.files) {
    if (wanted.has(rel)) continue
    const file = manifestFilePath(targetRoot, rel)
    if (file === undefined) continue
    try {
      await rm(file, { force: true })
      removed += 1
    } catch (error) {
      pushError(errors, 'prune', rel, error)
    }
  }
  return removed
}

/** Write the manifest through a sibling temporary file. */
async function writeManifest(targetRoot, manifest) {
  await mkdir(targetRoot, { recursive: true })
  const destination = join(targetRoot, MANIFEST_FILE)
  const temp = `${destination}.dsh-backup-${randomBytes(5).toString('hex')}.tmp`
  try {
    await writeFile(temp, `${JSON.stringify(manifest, undefined, 2)}\n`, 'utf8')
    await replaceFile(temp, destination)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Run one incremental backup pass.
 *
 * Files are copied only when missing or when size/mtime differ. Files that
 * the previous successful manifest listed but the current sources no longer
 * contain are removed only after a completely error-free pass.
 *
 * @param {object} options
 * @param {string} options.targetDir Backup root (raw configured path).
 * @param {string} [options.dshHome] DSH home override for tests.
 * @param {string} [options.agentsHome] Agents home override for tests.
 * @param {boolean} [options.includeAttachments=true]
 * @param {boolean} [options.includeProfileData=true]
 * @param {boolean} [options.includeProfiles=true]
 * @param {boolean} [options.includeAgentsSkills=true]
 * @param {boolean} [options.pruneRemoved=true]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<object>} Structured run result.
 */
export async function syncBackup(options) {
  const startedAtDate = new Date()
  const startedAt = startedAtDate.toISOString()
  const startedMs = Date.now()
  const dshHome = resolve(options.dshHome ?? resolveDshHome())
  const agentsHome = resolve(options.agentsHome ?? resolveAgentsHome())
  const targetRoot = resolveTargetDir(options.targetDir, { dshHome, agentsHome })
  const signal = options.signal
  const errors = []
  const scopes = buildScopes({
    dshHome,
    agentsHome,
    includeAttachments: options.includeAttachments !== false,
    includeProfileData: options.includeProfileData !== false,
    includeProfiles: options.includeProfiles !== false,
    includeAgentsSkills: options.includeAgentsSkills !== false,
  })
  const pruneRemoved = options.pruneRemoved !== false

  await mkdir(targetRoot, { recursive: true })
  const previous = await readRawManifest(targetRoot)
  /** @type {Array<string>} */
  const currentFiles = []
  /** @type {Array<object>} */
  const scopeResults = []
  let copied = 0
  let unchanged = 0
  let failed = 0
  let totalBytes = 0
  let totalFiles = 0

  for (const scope of scopes) {
    throwIfAborted(signal)
    let collected
    if (scope.kind === 'dir') {
      collected = await collectDirScope(scope, signal, errors)
    } else {
      collected = await collectFileScope(scope, errors)
    }
    let scopeCopied = 0
    let scopeUnchanged = 0
    let scopeBytes = 0
    for (const entry of collected.entries) {
      throwIfAborted(signal)
      const destination = resolve(targetRoot, ...entry.destination.split('/'))
      if (!isWithin(targetRoot, destination) || destination === targetRoot) {
        pushError(errors, scope.id, entry.destination, new BackupError('UNSAFE_DESTINATION', 'A destination escaped the backup root.'))
        failed += 1
        continue
      }
      currentFiles.push(entry.destination)
      totalFiles += 1
      scopeBytes += entry.size
      try {
        if (await destinationIsCurrent(entry, destination)) {
          unchanged += 1
          scopeUnchanged += 1
          continue
        }
        await copyStable(entry.source, destination, signal)
        copied += 1
        scopeCopied += 1
      } catch (error) {
        if (error instanceof BackupError && error.code === 'ABORTED') throw error
        failed += 1
        pushError(errors, scope.id, entry.destination, error)
      }
    }
    totalBytes += scopeBytes
    scopeResults.push({
      id: scope.id,
      kind: scope.kind,
      source: scope.kind === 'files'
        ? scope.files.map(file => file.source)
        : scope.sourceRoot,
      destination: scope.kind === 'files'
        ? `${DSH_DATA_DIR}/`
        : scope.destination,
      present: collected.present,
      files: collected.entries.length,
      bytes: scopeBytes,
      copied: scopeCopied,
      unchanged: scopeUnchanged,
    })
  }

  let removed = 0
  if (errors.length === 0 && pruneRemoved && previous !== undefined) {
    removed = await prunePrevious(previous, targetRoot, currentFiles, errors)
  }

  const finishedAtDate = new Date()
  const status = errors.length === 0 ? 'ok' : 'partial'
  const result = {
    status,
    reason: options.reason,
    startedAt,
    finishedAt: finishedAtDate.toISOString(),
    durationMs: Math.max(0, Date.now() - startedMs),
    source: { dshHome, agentsHome },
    targetRoot,
    dataDir: DSH_DATA_DIR,
    totals: {
      files: totalFiles,
      bytes: totalBytes,
      copied,
      unchanged,
      failed,
      removed,
    },
    scopes: scopeResults,
    errors: errors.slice(0, MAX_ERRORS),
    errorsTruncated: errors.truncated === true,
  }

  if (errors.length === 0) {
    const manifest = {
      format: BACKUP_FORMAT,
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      toolVersion: TOOL_VERSION,
      createdAt: previous?.createdAt ?? finishedAtDate.toISOString(),
      startedAt,
      finishedAt: finishedAtDate.toISOString(),
      profile: process.env.DSH_PROFILE ?? null,
      source: { dshHome, agentsHome },
      target: targetRoot,
      dataDir: DSH_DATA_DIR,
      agentsDataDir: AGENTS_DATA_DIR,
      scopes: scopeResults,
      totals: result.totals,
      files: [...new Set(currentFiles)].sort(),
    }
    await writeManifest(targetRoot, manifest)
    result.manifestPath = join(targetRoot, MANIFEST_FILE)
  }

  return result
}

/**
 * Serializes automatic and manual runs and owns the small amount of status
 * retained for the current process.
 */
export class BackupRunner {
  #getConfig
  #log
  #dshHome
  #agentsHome
  #disposed = false
  #timer
  #pendingReason
  #tail = Promise.resolve()
  #controller
  #lastRun
  #running = false
  #runStartedAt
  #scheduledReason

  /**
   * @param {object} options Runner dependencies.
   * @param {() => object} options.getConfig Read the current effective plugin config.
   * @param {(level: string, message: string) => void} [options.log] Optional logger.
   * @param {string} [options.dshHome] DSH home override for tests.
   * @param {string} [options.agentsHome] Agents home override for tests.
   */
  constructor({ getConfig, log, dshHome, agentsHome }) {
    this.#getConfig = getConfig
    this.#log = log ?? (() => {})
    this.#dshHome = dshHome
    this.#agentsHome = agentsHome
  }

  /** Queue a debounced automatic or manual pass. */
  schedule(reason = 'manual', delayMs = 250) {
    if (this.#disposed) return
    this.#scheduledReason = reason
    if (this.#timer !== undefined) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      const queued = this.#enqueue(reason)
      void queued.catch(error => { this.#log('warn', `Backup scheduling failed: ${error?.message ?? error}`) })
    }, Math.max(0, Number.isFinite(delayMs) ? delayMs : 0))
    this.#timer.unref?.()
  }

  /** Run one backup pass now and wait for it to finish. */
  runNow(reason = 'manual') {
    if (this.#disposed) {
      return Promise.resolve(this.#failedResult(reason, new BackupError('DISPOSED', 'The backup plugin is unloading.')))
    }
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer)
      this.#timer = undefined
    }
    return this.#enqueue(reason)
  }

  /** Serialize one run behind any active or queued run. */
  #enqueue(reason) {
    if (this.#disposed) {
      return Promise.resolve(this.#failedResult(reason, new BackupError('DISPOSED', 'The backup plugin is unloading.')))
    }
    const task = this.#tail.then(() => this.#execute(reason))
    this.#tail = task.then(() => undefined, () => undefined)
    return task
  }

  /** Execute one run, converting failures into a result object. */
  async #execute(reason) {
    if (this.#disposed) return this.#failedResult(reason, new BackupError('DISPOSED', 'The backup plugin is unloading.'))
    const config = this.#getConfig()
    const startedAt = new Date().toISOString()
    this.#running = true
    this.#runStartedAt = startedAt
    const controller = new AbortController()
    this.#controller = controller
    try {
      if (typeof config.targetDir !== 'string' || config.targetDir.trim() === '') {
        const result = {
          status: 'skipped',
          code: 'TARGET_NOT_SET',
          message: 'Set a backup folder in the plugin settings to enable backups.',
          reason,
          startedAt,
          finishedAt: startedAt,
          durationMs: 0,
        }
        this.#lastRun = result
        return result
      }
      const result = await syncBackup({
        targetDir: config.targetDir,
        dshHome: this.#dshHome ?? resolveDshHome(),
        agentsHome: this.#agentsHome ?? resolveAgentsHome(),
        includeAttachments: config.includeAttachments !== false,
        includeProfileData: config.includeProfileData !== false,
        includeProfiles: config.includeProfiles !== false,
        includeAgentsSkills: config.includeAgentsSkills !== false,
        pruneRemoved: config.pruneRemoved !== false,
        reason,
        signal: controller.signal,
      })
      const finalResult = { ...result, reason }
      this.#lastRun = finalResult
      if (finalResult.status === 'ok') {
        this.#log(
          'info',
          `Backup complete (${finalResult.totals.copied} copied, ${finalResult.totals.unchanged} unchanged, ${finalResult.totals.removed} removed) → ${finalResult.targetRoot}`,
        )
      } else {
        this.#log('warn', `Backup finished with ${finalResult.errors.length} problem(s); see dsh_backup status.`)
      }
      return finalResult
    } catch (error) {
      const result = this.#failedResult(reason, error, startedAt)
      this.#lastRun = result
      this.#log('warn', `Backup failed: ${result.error.message}`)
      return result
    } finally {
      if (this.#controller === controller) this.#controller = undefined
      this.#running = false
    }
  }

  /** Build an error-shaped result without throwing. */
  #failedResult(reason, error, startedAt = new Date().toISOString()) {
    return {
      status: 'error',
      reason,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: 0,
      error: {
        code: error?.code ?? 'BACKUP_FAILED',
        message: error?.message ?? String(error),
      },
    }
  }

  /**
   * Current configuration, process-local run state, and the last successful
   * on-disk manifest summary.
   */
  async status() {
    const config = this.#getConfig()
    let manifest
    let manifestError
    if (typeof config.targetDir === 'string' && config.targetDir.trim() !== '') {
      try {
        const targetRoot = resolveTargetDir(config.targetDir, {
          dshHome: this.#dshHome ?? resolveDshHome(),
          agentsHome: this.#agentsHome ?? resolveAgentsHome(),
        })
        manifest = await readManifest(targetRoot)
      } catch (error) {
        manifestError = { code: error?.code ?? 'ERROR', message: error?.message ?? String(error) }
      }
    }
    return {
      plugin: 'dsh-backup-sync',
      version: TOOL_VERSION,
      config: {
        targetDir: config.targetDir,
        includeAttachments: config.includeAttachments !== false,
        includeProfileData: config.includeProfileData !== false,
        includeProfiles: config.includeProfiles !== false,
        includeAgentsSkills: config.includeAgentsSkills !== false,
        pruneRemoved: config.pruneRemoved !== false,
        syncOnStart: config.syncOnStart !== false,
      },
      source: {
        dshHome: this.#dshHome ?? resolveDshHome(),
        agentsHome: this.#agentsHome ?? resolveAgentsHome(),
      },
      running: this.#running,
      runStartedAt: this.#running ? this.#runStartedAt : undefined,
      scheduledReason: this.#timer === undefined ? undefined : this.#scheduledReason,
      lastRun: this.#lastRun,
      manifest,
      manifestError,
    }
  }

  /** Cancel timers and any in-flight pass. */
  dispose() {
    this.#disposed = true
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer)
      this.#timer = undefined
    }
    this.#controller?.abort()
  }
}

/**
 * DSH backup sync: persist DSH work records and local skills on every start.
 */
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  BackupRunner,
  TARGET_DIR_PATTERN,
  TOOL_VERSION,
  defaultTargetDir,
  resolveAgentsHome,
  resolveDshHome,
  resolveTargetDir,
} from './lib/backup.js'

/** Cordis plugin name. */
export const name = 'dsh-backup-sync'
/** The tool registry is the only required service. */
export const inject = ['tools']

const DEFAULT_TARGET = defaultTargetDir()

/** Effective configuration schema. `targetDir` is volatile so the Plugins page can edit it live. */
export const Config = z.object({
  targetDir: z.string().default(DEFAULT_TARGET).pattern(TARGET_DIR_PATTERN).description('Backup folder. An absolute path outside the DSH home; a leading ~ is allowed; empty disables automatic backups. Relative paths are rejected.').volatile(),
  includeAttachments: z.boolean().default(true).description('Copy session attachments from the DSH home.'),
  includeProfileData: z.boolean().default(true).description('Copy per-profile plugin data from profile-data.'),
  includeProfiles: z.boolean().default(true).description('Copy profile configuration (package.json, patches, compatibility files) without node_modules or plugin-manager logs.'),
  includeAgentsSkills: z.boolean().default(true).description('Copy skills from <agents home>/skills.'),
  pruneRemoved: z.boolean().default(true).description('Remove files previously backed up here after their source was deleted or excluded.'),
  syncOnStart: z.boolean().default(true).description('Run an automatic incremental backup after DSH starts.'),
})

/** Read either a volatile reference or a plain schema-resolved value. */
function current(value, fallback) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    const resolved = value.get()
    return resolved === undefined ? fallback : resolved
  }
  return value === undefined ? fallback : value
}

/** Build a plain config view from the Cordis plugin config. */
export function readConfig(config) {
  const source = config ?? {}
  return {
    targetDir: String(current(source.targetDir, DEFAULT_TARGET) ?? ''),
    includeAttachments: current(source.includeAttachments, true) !== false,
    includeProfileData: current(source.includeProfileData, true) !== false,
    includeProfiles: current(source.includeProfiles, true) !== false,
    includeAgentsSkills: current(source.includeAgentsSkills, true) !== false,
    pruneRemoved: current(source.pruneRemoved, true) !== false,
    syncOnStart: current(source.syncOnStart, true) !== false,
  }
}

/**
 * Register the startup sync, the live path-change listener, and the model tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx Cordis context.
 * @param {object} config Schema-resolved plugin config.
 */
export function apply(ctx, config) {
  const configNow = readConfig(config)
  const logger = ctx.logger
  const log = (level, message) => {
    try {
      const method = logger?.[level] ?? logger?.info
      if (typeof method === 'function') method.call(logger, `[dsh-backup-sync] ${message}`)
    } catch {
      // Logging must never break a backup pass.
    }
  }
  const runner = new BackupRunner({
    getConfig: () => readConfig(config),
    log,
  })

  ctx.tools.register(defineTool({
    name: 'dsh_backup',
    description: 'Inspect or change the DSH work-record backup. A backup runs automatically each time DSH starts, incrementally copying sessions, skills, attachments, workspace registry, profile data, and profile configuration to the configured folder. Use action=status to read the folder and last result, action=run to start a backup now, or action=set_path to change the folder. Credentials, logs, caches, runtimes, workspace files, and node_modules are excluded.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['status', 'run', 'set_path'],
        description: 'status reads the current configuration and last run; run starts an incremental backup and waits for it; set_path persists a new backup folder.',
      },
      path: {
        type: 'string',
        description: 'Absolute backup folder for action=set_path. Use an empty string to disable automatic backups. A leading ~ is expanded.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      if (args.action === 'status') {
        return JSON.stringify(await runner.status(), undefined, 2)
      }
      if (args.action === 'run') {
        return JSON.stringify(await runner.runNow('manual'), undefined, 2)
      }
      if (args.action === 'set_path') {
        if (args.path === undefined) {
          throw new Error('path is required for action=set_path; pass an empty string to disable automatic backups.')
        }
        const raw = args.path.trim()
        const targetDir = raw === ''
          ? ''
          : resolveTargetDir(raw, {
            dshHome: resolveDshHome(),
            agentsHome: resolveAgentsHome(),
          })
        const entry = ctx.fiber.entry
        const editor = ctx.get('configEditor')
        if (entry === undefined || editor === undefined) {
          throw new Error('This profile cannot persist plugin configuration: the config editor or profile entry is unavailable.')
        }
        await editor.edit(entry, currentConfig => ({ ...currentConfig, targetDir }))
        return JSON.stringify({
          ok: true,
          targetDir,
          enabled: targetDir !== '',
          message: targetDir === ''
            ? 'Automatic backups are disabled.'
            : 'Backup folder saved. The next backup uses this folder; one starts shortly.',
        }, undefined, 2)
      }
      throw new Error(`Unsupported action: ${String(args.action)}`)
    },
  }))

  ctx.effect(() => {
    // A live folder edit reaches the running config references without restarting the plugin.
    const offVolatile = ctx.on('loader/volatile-update', () => {
      runner.schedule('config-change', 200)
    })
    if (configNow.syncOnStart) {
      runner.schedule('startup', 1200)
    }
    return () => {
      if (typeof offVolatile === 'function') offVolatile()
      runner.dispose()
    }
  }, 'dsh-backup-sync: startup and live path changes')
}

/** Internal seam for diagnostics and tests. */
export const __internals = {
  version: TOOL_VERSION,
  defaultTargetDir,
  readConfig,
}

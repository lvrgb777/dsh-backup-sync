import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import test from 'node:test'
import {
  BackupRunner,
  MANIFEST_FILE,
  TARGET_DIR_PATTERN,
  defaultTargetDir,
  readManifest,
  resolveTargetDir,
  syncBackup,
} from '../lib/backup.js'

async function write(path, content) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-backup-test-'))
  const dshHome = join(root, 'user', '.dsh')
  const agentsHome = join(root, 'user', '.agents')
  const target = join(root, 'backup')
  await write(join(dshHome, 'sessions', 'workspace-a', 'session-1', 'session.v4.jsonl.zstd'), 'session-data')
  await write(join(dshHome, 'storages', 'workspace.json'), '{"workspace":true}')
  await write(join(dshHome, 'skills', 'demo-skill', 'SKILL.md'), '# Demo skill\n')
  await write(join(dshHome, 'skills', 'demo-skill', 'references', 'rules.md'), 'rules')
  await write(join(dshHome, 'attachments', 'v1', 'objects', 'ab', 'asset.bin'), 'attachment')
  await write(join(dshHome, 'profile-data', 'plugin', 'data.json'), '{"data":1}')
  await write(join(dshHome, 'profile-data', 'plugin', 'old.json'), 'old')
  await write(join(dshHome, 'profiles', 'desktop', 'package.json'), '{"name":"profile"}')
  await write(join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), '[]')
  await write(join(dshHome, 'profiles', 'desktop', 'node_modules', 'pkg', 'index.js'), 'no')
  await write(join(dshHome, 'profiles', 'desktop', '.plugin-manager', 'logs', 'run.log'), 'log')
  await write(join(dshHome, 'profiles', 'tavern', 'cordis.patch.yml'), '[]')
  await write(join(dshHome, 'settings.yaml.imported'), 'settings: true')
  await write(join(dshHome, 'cordis.patch.yml'), '[]')
  await write(join(dshHome, '.credentials.yaml'), 'secret: token')
  await write(join(agentsHome, 'skills', 'agent-skill', 'SKILL.md'), '# Agent skill\n')
  return { root, dshHome, agentsHome, target }
}

const baseOptions = (f) => ({
  dshHome: f.dshHome,
  agentsHome: f.agentsHome,
  targetDir: f.target,
  includeAttachments: true,
  includeProfileData: true,
  includeProfiles: true,
  includeAgentsSkills: true,
  pruneRemoved: true,
})

test('copies records, skills, settings, and agent skills; excludes secrets and plugin internals', async (t) => {
  const f = await fixture()
  t.after(() => rm(f.root, { recursive: true, force: true }))
  const result = await syncBackup(baseOptions(f))
  assert.equal(result.status, 'ok')
  assert.equal(result.totals.failed, 0)
  assert.ok(result.totals.copied > 0)
  assert.ok(result.totals.files >= 10)

  const backup = join(f.target, 'dsh-home')
  assert.equal(await readFile(join(backup, 'sessions', 'workspace-a', 'session-1', 'session.v4.jsonl.zstd'), 'utf8'), 'session-data')
  assert.equal(await readFile(join(backup, 'storages', 'workspace.json'), 'utf8'), '{"workspace":true}')
  assert.equal(await readFile(join(backup, 'skills', 'demo-skill', 'references', 'rules.md'), 'utf8'), 'rules')
  assert.equal(await readFile(join(backup, 'attachments', 'v1', 'objects', 'ab', 'asset.bin'), 'utf8'), 'attachment')
  assert.equal(await readFile(join(backup, 'profile-data', 'plugin', 'data.json'), 'utf8'), '{"data":1}')
  assert.equal(await readFile(join(backup, 'profiles', 'desktop', 'package.json'), 'utf8'), '{"name":"profile"}')
  assert.equal(await readFile(join(backup, 'profiles', 'tavern', 'cordis.patch.yml'), 'utf8'), '[]')
  assert.equal(await readFile(join(backup, 'settings.yaml.imported'), 'utf8'), 'settings: true')
  assert.equal(await readFile(join(backup, 'cordis.patch.yml'), 'utf8'), '[]')
  assert.equal(await readFile(join(f.target, 'agents-home', 'skills', 'agent-skill', 'SKILL.md'), 'utf8'), '# Agent skill\n')

  assert.equal(existsSync(join(backup, '.credentials.yaml')), false)
  assert.equal(existsSync(join(backup, 'profiles', 'desktop', 'node_modules')), false)
  assert.equal(existsSync(join(backup, 'profiles', 'desktop', '.plugin-manager')), false)

  const manifest = JSON.parse(await readFile(join(f.target, MANIFEST_FILE), 'utf8'))
  assert.equal(manifest.format, 'dsh-backup-sync')
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(typeof manifest.startedAt, 'string')
  assert.equal(typeof manifest.finishedAt, 'string')
  assert.ok(!manifest.files.some(file => file.includes('.credentials')))
  assert.ok(!manifest.files.some(file => file.includes('node_modules')))
  assert.ok(!manifest.files.some(file => file.includes('.plugin-manager')))
  assert.equal(manifest.files.length, result.totals.files)
  const summary = await readManifest(f.target)
  assert.equal(summary.fileCount, result.totals.files)
  assert.equal(summary.totals.copied, result.totals.copied)
})

test('second pass copies only changed files and prunes removed sources', async (t) => {
  const f = await fixture()
  t.after(() => rm(f.root, { recursive: true, force: true }))
  const options = baseOptions(f)
  const first = await syncBackup(options)
  assert.equal(first.status, 'ok')
  const second = await syncBackup(options)
  assert.equal(second.status, 'ok')
  assert.equal(second.totals.copied, 0)
  assert.equal(second.totals.unchanged, second.totals.files)

  const sourceSkill = join(f.dshHome, 'skills', 'demo-skill', 'SKILL.md')
  await writeFile(sourceSkill, '# Changed skill\n', 'utf8')
  const third = await syncBackup(options)
  assert.equal(third.status, 'ok')
  assert.equal(third.totals.copied, 1)
  assert.equal(await readFile(join(f.target, 'dsh-home', 'skills', 'demo-skill', 'SKILL.md'), 'utf8'), '# Changed skill\n')

  await rm(join(f.dshHome, 'profile-data', 'plugin', 'old.json'))
  const fourth = await syncBackup(options)
  assert.equal(fourth.status, 'ok')
  assert.equal(fourth.totals.removed, 1)
  assert.equal(existsSync(join(f.target, 'dsh-home', 'profile-data', 'plugin', 'old.json')), false)
})

test('scope switches remove data that is no longer selected on a later pass', async (t) => {
  const f = await fixture()
  t.after(() => rm(f.root, { recursive: true, force: true }))
  const first = await syncBackup(baseOptions(f))
  assert.equal(first.status, 'ok')
  assert.equal(existsSync(join(f.target, 'dsh-home', 'attachments', 'v1', 'objects', 'ab', 'asset.bin')), true)

  const second = await syncBackup({ ...baseOptions(f), includeAttachments: false, includeAgentsSkills: false })
  assert.equal(second.status, 'ok')
  assert.ok(second.totals.removed >= 2)
  assert.equal(existsSync(join(f.target, 'dsh-home', 'attachments', 'v1', 'objects', 'ab', 'asset.bin')), false)
  assert.equal(existsSync(join(f.target, 'agents-home', 'skills', 'agent-skill', 'SKILL.md')), false)
  assert.ok(!second.scopes.some(scope => scope.id === 'attachments' || scope.id === 'agents-skills'))
})

test('rejects unsafe or invalid target folders', async (t) => {
  const f = await fixture()
  t.after(() => rm(f.root, { recursive: true, force: true }))
  const options = baseOptions(f)

  await assert.rejects(
    syncBackup({ ...options, targetDir: join(f.dshHome, 'backup-inside') }),
    error => error.code === 'TARGET_INSIDE_DSH_HOME',
  )
  await assert.rejects(
    syncBackup({ ...options, targetDir: 'relative-backup' }),
    error => error.code === 'TARGET_NOT_ABSOLUTE',
  )
  await assert.rejects(
    syncBackup({ ...options, targetDir: '' }),
    error => error.code === 'TARGET_NOT_SET',
  )
  await assert.rejects(
    syncBackup({ ...options, targetDir: parse(f.root).root }),
    error => error.code === 'TARGET_IS_ROOT',
  )
  const fileAtTarget = join(f.root, 'not-a-folder')
  await writeFile(fileAtTarget, 'file', 'utf8')
  await assert.rejects(
    syncBackup({ ...options, targetDir: fileAtTarget }),
    error => error.code === 'TARGET_NOT_DIRECTORY',
  )
})

test('resolves a default folder outside the DSH home', () => {
  assert.ok(defaultTargetDir().length > 0)
  const home = join(tmpdir(), 'dsh-home-check')
  assert.throws(() => resolveTargetDir(join(home, 'inside'), {
    dshHome: home,
    agentsHome: join(tmpdir(), 'agents-home-check'),
  }), error => error.code === 'TARGET_INSIDE_DSH_HOME')
})

test('config path pattern accepts absolute and empty values and rejects relative paths', () => {
  for (const value of ['', 'D:\\Backups', 'D:/Backups', '~/Backups', '~', '/Backups', '\\\\server\\share\\Backups']) {
    assert.equal(TARGET_DIR_PATTERN.test(value), true, `should accept ${JSON.stringify(value)}`)
  }
  for (const value of ['relative', './Backups', 'C:relative', '  ']) {
    assert.equal(TARGET_DIR_PATTERN.test(value), false, `should reject ${JSON.stringify(value)}`)
  }
})

test('BackupRunner runs a pass, reports status, and schedules automatic passes', async (t) => {
  const f = await fixture()
  t.after(() => rm(f.root, { recursive: true, force: true }))
  let config = { ...baseOptions(f), syncOnStart: true }
  const logs = []
  const runner = new BackupRunner({
    getConfig: () => config,
    dshHome: f.dshHome,
    agentsHome: f.agentsHome,
    log: (level, message) => { logs.push({ level, message }) },
  })
  t.after(() => runner.dispose())

  const first = await runner.runNow('test')
  assert.equal(first.status, 'ok')
  const status = await runner.status()
  assert.equal(status.lastRun.status, 'ok')
  assert.equal(status.running, false)
  assert.ok(status.manifest.fileCount > 0)
  assert.equal(status.config.targetDir, f.target)
  assert.ok(logs.some(entry => entry.level === 'info' && entry.message.includes('Backup complete')))

  const secondTarget = join(f.root, 'second-backup')
  config = { ...config, targetDir: secondTarget }
  runner.schedule('startup', 5)
  const deadline = Date.now() + 3000
  let scheduled
  do {
    await new Promise(resolveWait => setTimeout(resolveWait, 25))
    scheduled = await runner.status()
  } while (scheduled.lastRun?.reason !== 'startup' && Date.now() < deadline)
  assert.equal(scheduled.lastRun?.status, 'ok')
  assert.equal(scheduled.lastRun?.targetRoot, secondTarget)
  assert.equal(scheduled.config.targetDir, secondTarget)

  config = { ...config, targetDir: '' }
  const skipped = await runner.runNow('empty-target')
  assert.equal(skipped.status, 'skipped')
  assert.equal(skipped.code, 'TARGET_NOT_SET')
})

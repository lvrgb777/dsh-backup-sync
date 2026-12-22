/**
 * Browser half: a Configure page for the DSH backup folder on the Plugins page.
 * It edits the Host row's volatile targetDir through the form the page owner supplies.
 */
window.__ModuleLoader__.load({
  id: 'dsh-backup-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React
    const NS = 'dsh-backup-sync'
    const ROW_KEY = 'dsh-backup-sync#dsh-backup-sync'
    const INPUT_ID = 'dsh-backup-sync-target-dir'
    const HINT_ID = 'dsh-backup-sync-target-dir-hint'
    const STATUS_HINT_ID = 'dsh-backup-sync-status-hint'
    const TARGET_PATH_PATTERN = /^(?:$|~$|~[\\/].*|[\\/].*|[A-Za-z]:[\\/].*|\\\\[^\\/]+[\\/][^\\/]+(?:[\\/].*)?)$/

    const en = {
      summary: 'Back up DSH work records and local skills to a chosen folder.',
      description: 'Each time DSH starts, new and changed records are copied here incrementally. Sessions, skills, workspace registry, attachments, profile data and profile configuration are included. Credentials, logs, caches, runtimes, workspace project files and node_modules are not copied.',
      pathLabel: 'Backup folder',
      pathHint: 'Use an absolute path outside the DSH home folder; a leading ~ is allowed. Saving applies the new folder immediately.',
      emptyHint: 'Automatic backups are off while this is empty. Enter an absolute path to enable them.',
      statusHint: 'Backups run when DSH starts. The backup folder’s manifest.json records the last successful run; the dsh_backup tool shows live status and errors.',
      placeholder: '~/DSH-Backups',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard',
      saved: 'Folder saved. The next backup uses it.',
      savedDisabled: 'Saved. Automatic backups are off while the folder is empty.',
      invalidPath: 'Enter an absolute path, or leave empty to disable automatic backups.',
      saveFailed: 'The folder was not saved. It may be invalid or changed elsewhere; check the path and try again.',
      loading: 'Loading configuration…',
      unavailable: 'Configuration is not available right now.',
      readOnly: 'This deployment stores settings read-only.',
    }

    const zh = {
      summary: '把 DSH 工作记录与本地 skill 备份到指定文件夹。',
      description: '每次启动 DSH 时，这里会增量更新新增和改动过的内容。包含会话、skill、工作区列表、附件、profile 数据和 profile 配置；不会复制凭据、日志、缓存、运行时、工作区项目文件及 node_modules。',
      pathLabel: '备份文件夹',
      pathHint: '填写 DSH 主目录之外的绝对路径（允许以 ~ 开头）；保存后立即生效。',
      emptyHint: '文件夹为空时自动备份关闭；填写绝对路径即可重新启用。',
      statusHint: '备份在每次启动 DSH 时自动运行。最近一次成功备份记录在备份目录的 manifest.json 中，dsh_backup 工具可查看实时状态和错误。',
      placeholder: '~/DSH-Backups',
      save: '保存',
      saving: '保存中…',
      discard: '放弃修改',
      saved: '已保存，下一次备份会使用这个文件夹。',
      savedDisabled: '已保存。文件夹为空时，自动备份处于关闭状态。',
      invalidPath: '请填写绝对路径；留空可关闭自动备份。',
      saveFailed: '无法保存该文件夹，可能需要检查路径，或配置已被其它地方修改。',
      loading: '正在读取配置…',
      unavailable: '暂时无法读取配置。',
      readOnly: '当前部署的设置为只读。',
    }

    const CSS = `
.dsh-backup-sync { display: flex; flex-direction: column; gap: 10px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.dsh-backup-sync-description { margin: 0; color: var(--dsw-alias-label-secondary); }
.dsh-backup-sync-label { font-weight: 600; }
.dsh-backup-sync-input { box-sizing: border-box; width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; outline: none; }
.dsh-backup-sync-input:focus { border-color: var(--dsw-alias-border-selected); }
.dsh-backup-sync-input:disabled { opacity: 0.6; }
.dsh-backup-sync-hint { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.dsh-backup-sync-hint[data-tone="error"] { color: var(--dsw-alias-label-error); }
.dsh-backup-sync-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dsh-backup-sync-button { height: 30px; padding: 0 12px; border-radius: 8px; font: inherit; cursor: pointer; }
.dsh-backup-sync-button:disabled { opacity: 0.5; cursor: default; }
.dsh-backup-sync-save { border: 1px solid transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-on-color); }
.dsh-backup-sync-save:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.dsh-backup-sync-discard { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dsh-backup-sync-discard:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-backup-sync-notice { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-backup-sync-notice[data-tone="error"] { color: var(--dsw-alias-label-error); }
`

    function BackupConfigPage(props) {
      const t = props.t
      const form = props.form
      const snapshot = form?.state
      const current = snapshot?.status === 'ready' && typeof snapshot.value?.targetDir === 'string'
        ? snapshot.value.targetDir
        : ''
      const [draft, setDraft] = useState(current)
      const [saving, setSaving] = useState(false)
      const [notice, setNotice] = useState(null)
      const [errorKey, setErrorKey] = useState(null)

      useEffect(() => {
        setDraft(current)
      }, [current])

      if (props.view === 'summary') return t('summary')

      const ready = snapshot?.status === 'ready'
      const writable = ready && snapshot.writable === true
      const dirty = draft !== current
      const busy = saving || !ready || !writable
      const trimmed = draft.trim()
      const invalidPath = ready && writable && trimmed !== '' && !TARGET_PATH_PATTERN.test(trimmed)

      const handleSave = async () => {
        if (busy || form === undefined || snapshot === undefined) return
        const value = draft.trim()
        if (value !== '' && !TARGET_PATH_PATTERN.test(value)) {
          setNotice(null)
          setErrorKey(null)
          return
        }
        setSaving(true)
        setNotice(null)
        setErrorKey(null)
        try {
          const accepted = await form.mutate(
            [{ op: 'set', path: ['targetDir'], value }],
            snapshot.revision,
          )
          if (accepted) setNotice(value === '' ? 'savedDisabled' : 'saved')
          else setErrorKey('saveFailed')
        } catch {
          setErrorKey('saveFailed')
        } finally {
          setSaving(false)
        }
      }

      const inputDisabled = !ready || !writable || saving
      let hint = trimmed === '' ? t('emptyHint') : t('pathHint')
      if (snapshot === undefined || snapshot.status === 'loading') hint = t('loading')
      else if (!ready) hint = t('unavailable')
      else if (!writable) hint = t('readOnly')
      else if (invalidPath) hint = t('invalidPath')

      return h('div', { className: 'dsh-backup-sync' },
        h('style', null, CSS),
        h('p', { className: 'dsh-backup-sync-description' }, t('description')),
        h('label', { className: 'dsh-backup-sync-label', htmlFor: INPUT_ID }, t('pathLabel')),
        h('input', {
          id: INPUT_ID,
          className: 'dsh-backup-sync-input',
          type: 'text',
          value: draft,
          placeholder: t('placeholder'),
          disabled: inputDisabled,
          autoComplete: 'off',
          spellCheck: false,
          'aria-describedby': `${HINT_ID} ${STATUS_HINT_ID}`,
          onChange: (event) => {
            setDraft(event.target.value)
            setNotice(null)
            setErrorKey(null)
          },
          onKeyDown: (event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (!busy && dirty && !invalidPath) void handleSave()
            }
          },
        }),
        h('p', {
          id: HINT_ID,
          className: 'dsh-backup-sync-hint',
          'data-tone': invalidPath ? 'error' : undefined,
        }, hint),
        h('div', { className: 'dsh-backup-sync-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-backup-sync-button dsh-backup-sync-save',
            disabled: busy || !dirty || invalidPath,
            onClick: () => { void handleSave() },
          }, saving ? t('saving') : t('save')),
          h('button', {
            type: 'button',
            className: 'dsh-backup-sync-button dsh-backup-sync-discard',
            disabled: busy || !dirty,
            onClick: () => {
              setDraft(current)
              setNotice(null)
              setErrorKey(null)
            },
          }, t('discard')),
          errorKey === null
            ? null
            : h('span', { className: 'dsh-backup-sync-notice', 'data-tone': 'error', role: 'alert' }, t(errorKey)),
          notice === null || errorKey !== null
            ? null
            : h('span', { className: 'dsh-backup-sync-notice', role: 'status' }, t(notice)),
        ),
        h('p', { id: STATUS_HINT_ID, className: 'dsh-backup-sync-hint' }, t('statusHint')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { zh, en }),
          'dsh-backup-sync: locale dictionaries',
        )
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_KEY,
          locale: NS,
        }, BackupConfigPage))
      },
    }
  },
})

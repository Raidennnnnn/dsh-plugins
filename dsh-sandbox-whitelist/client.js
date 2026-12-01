/**
 * Client half of the sandbox whitelist: an earlier-priority approval composer
 * for pwsh/bash danger-full-access requests. Other approvals keep the built-in
 * card. The card can persist a prefix/regex rule and then allow this call once.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sandbox-whitelist',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'sandbox-whitelist'

    const en = {
      waiting: 'Sandbox escalation',
      title: 'Add this command to the whitelist?',
      reason: 'The tool requested danger-full-access for a command.',
      type: 'Match type',
      prefix: 'Prefix',
      regex: 'Regular expression',
      pattern: 'Pattern',
      patternHint: 'e.g. git commit',
      description: 'Description (optional)',
      descriptionHint: 'Why is this command allowed?',
      envHint: 'This command starts with an environment assignment. Use a regular expression, or set the variable separately and whitelist the actual command.',
      proposalHint: 'Prefilled from the model’s proposed rule; edit it before saving.',
      reject: 'Reject',
      allowOnce: 'Allow once',
      add: 'Add rule & allow',
      saving: 'Saving…',
      addFailed: 'Could not save the rule',
      noPattern: 'Enter a pattern first.',
      noSession: 'This approval is not attached to a session.',
    }

    const zh = {
      waiting: '沙箱升级请求',
      title: '把这条命令加入白名单？',
      reason: '工具请求对这条命令使用 danger-full-access。',
      type: '匹配方式',
      prefix: '前缀',
      regex: '正则',
      pattern: '匹配模式',
      patternHint: '例如 git commit',
      description: '说明（可选）',
      descriptionHint: '为什么允许这条命令？',
      envHint: '这条命令以环境变量赋值开头。请改用正则，或把变量设置拆出去后再对实际命令加白名单。',
      proposalHint: '已按模型建议的规则预填；保存前可以修改。',
      reject: '拒绝',
      allowOnce: '仅本次允许',
      add: '加入白名单并允许',
      saving: '保存中…',
      addFailed: '保存规则失败',
      noPattern: '请先填写匹配模式。',
      noSession: '这个审批没有关联到会话。',
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '8px calc(var(--dsh-composer-side-clearance, 0px) + 16px) 12px',
      },
      card: {
        overflow: 'hidden',
        width: '100%',
        maxWidth: 'var(--dsh-chat-content-width, 760px)',
        border: '1px solid var(--dsw-alias-state-warn-secondary)',
        borderRadius: 'var(--dsw-radius-xl)',
        background: 'var(--dsw-specific-input-major)',
        boxShadow: 'var(--dsw-shadow-lv2, 0 8px 24px rgba(0, 0, 0, 0.18))',
      },
      strip: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '10px 16px',
        background: 'var(--dsw-alias-state-warn-tertiary)',
        color: 'var(--dsw-alias-state-warn-primary)',
        fontSize: 13,
        lineHeight: '18px',
      },
      body: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxSizing: 'border-box',
        maxHeight: 'var(--dsh-composer-text-max-height, 50vh)',
        overflowY: 'auto',
        padding: '12px 16px 0',
      },
      title: {
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 15,
        fontWeight: 500,
        lineHeight: '24px',
      },
      reason: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 13,
        lineHeight: '20px',
        whiteSpace: 'pre-wrap',
      },
      command: {
        margin: 0,
        padding: 8,
        borderRadius: 6,
        background: 'var(--dsw-alias-markdown-code-block)',
        color: 'var(--dsw-alias-label-tertiary)',
        fontFamily: 'var(--ds-font-family-code, monospace)',
        fontSize: 12,
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      field: {
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      },
      label: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
      },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '8px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-specific-login-input)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: 13,
      },
      segment: {
        display: 'flex',
        gap: 4,
        padding: 2,
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 8,
        background: 'var(--dsw-specific-login-input)',
      },
      segmentButton: {
        flex: 1,
        padding: '6px 10px',
        border: 'none',
        borderRadius: 6,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 13,
      },
      segmentActive: {
        background: 'var(--dsw-alias-interactive-bg-active)',
        color: 'var(--dsw-alias-label-primary)',
      },
      actions: {
        display: 'flex',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: 8,
        padding: '14px 16px',
      },
      button: {
        padding: '8px 14px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 13,
      },
      primary: {
        borderColor: 'transparent',
        background: 'var(--dsw-alias-button-primary-fill)',
        color: 'var(--dsw-alias-label-primary-foreground)',
      },
      error: {
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: 12,
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
      },
      hint: {
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: 12,
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
      },
    }

    function displayTextOf(matched) {
      const display = matched && matched.displayReason
      const text = display !== null && typeof display === 'object'
        ? (typeof display.en === 'string' ? display.en : Object.values(display).find(value => typeof value === 'string'))
        : matched && matched.reason
      return typeof text === 'string' ? text : ''
    }

    function commandOf(matched) {
      const text = displayTextOf(matched)
      if (text === '') return ''
      const line = text.split(/\r?\n/).find(item => item.startsWith('Command: '))
      return line === undefined ? '' : line.slice('Command: '.length).trim()
    }

    function proposalOf(matched) {
      const text = displayTextOf(matched)
      if (text === '') return undefined
      const line = text.split(/\r?\n/).find(item => item.startsWith('Proposed rule: '))
      if (line === undefined) return undefined
      try {
        const value = JSON.parse(line.slice('Proposed rule: '.length))
        if (value !== null && typeof value === 'object'
          && (value.type === 'prefix' || value.type === 'regex')
          && typeof value.pattern === 'string'
          && value.pattern.trim() !== '') {
          return {
            type: value.type,
            pattern: value.pattern,
            description: typeof value.description === 'string' ? value.description : '',
          }
        }
      } catch {}
      return undefined
    }

    function startsWithAssignment(command) {
      return /^\s*\$env:[A-Za-z_][A-Za-z0-9_]*\s*=/i.test(command)
        || /^\s*[A-Za-z_][A-Za-z0-9_]*=/.test(command)
    }

    function suggestPrefix(command) {
      if (startsWithAssignment(command)) return ''
      const tokens = command.trim().split(/\s+/).filter(Boolean)
      if (tokens.length === 0) return ''
      const [first, second] = tokens
      if (first === 'git') return tokens.slice(0, 2).join(' ')
      if ((first === 'pnpm' || first === 'npm' || first === 'yarn')
        && (second === 'run' || second === 'exec' || second === 'dlx')) {
        return tokens.slice(0, 3).join(' ')
      }
      return tokens.slice(0, 2).join(' ')
    }

    function isWhitelistApproval(pendingInteraction) {
      return pendingInteraction !== null
        && typeof pendingInteraction === 'object'
        && pendingInteraction.kind === 'approval'
        && pendingInteraction.callId !== undefined
        && (pendingInteraction.toolName === 'pwsh' || pendingInteraction.toolName === 'bash')
        && typeof pendingInteraction.reason === 'string'
        && pendingInteraction.reason.startsWith('escalate sandbox to danger-full-access:')
    }

    function Panel(props) {
      const { matched, sessionId, t, addRule, resolveReason, renderFactorySlot } = props
      const command = commandOf(matched)
      const proposal = proposalOf(matched)
      const envAssignment = startsWithAssignment(command)
      const [type, setType] = React.useState(() => proposal?.type ?? (envAssignment ? 'regex' : 'prefix'))
      const [pattern, setPattern] = React.useState(() => proposal?.pattern ?? suggestPrefix(command))
      const [description, setDescription] = React.useState(() => proposal?.description ?? '')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(undefined)

      React.useEffect(() => {
        const nextCommand = commandOf(matched)
        const nextProposal = proposalOf(matched)
        setPattern(nextProposal?.pattern ?? suggestPrefix(nextCommand))
        setType(nextProposal?.type ?? (startsWithAssignment(nextCommand) ? 'regex' : 'prefix'))
        setDescription(nextProposal?.description ?? '')
        setError(undefined)
        setBusy(false)
      }, [matched?.key])

      if (matched === undefined || matched === null) return null
      const dark = typeof document !== 'undefined' && document.body?.hasAttribute('data-ds-dark-theme') === true
      const disabled = busy || matched.answerable === false
      let localReason = matched.reason
      if (typeof resolveReason === 'function' && matched.displayReason !== undefined) {
        try {
          localReason = resolveReason(matched.displayReason)
        } catch {
          localReason = matched.reason
        }
      }
      const reasonText = String(localReason ?? matched.reason ?? t('reason'))
        .split(/\r?\n/)
        .filter(line => !line.startsWith('Command: ') && !line.startsWith('Proposed rule: '))
        .join('\n')
        .trim()

      let detail = null
      if (command === '' && matched.callId !== undefined && typeof renderFactorySlot === 'function') {
        try {
          detail = renderFactorySlot('conversation.approval.detail', { callId: matched.callId })
        } catch {
          detail = null
        }
      }

      const answer = async (outcome) => {
        if (busy || matched.answerable === false) return
        setBusy(true)
        setError(undefined)
        try {
          await matched.answer(outcome)
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught))
          setBusy(false)
        }
      }

      const add = async () => {
        if (busy || matched.answerable === false) return
        if (sessionId === undefined) {
          setError(t('noSession'))
          return
        }
        if (pattern.trim() === '') {
          setError(t('noPattern'))
          return
        }
        setBusy(true)
        setError(undefined)
        try {
          await addRule(sessionId, {
            callId: matched.callId,
            type,
            pattern: pattern.trim(),
            description: description.trim(),
          })
          await matched.answer('allowed-once')
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : String(caught)
          setError(`${t('addFailed')}: ${message}`)
          setBusy(false)
        }
      }

      return h('div', {
        style: styles.root,
        onKeyDown: (event) => {
          if (event.key === 'Escape' && !event.defaultPrevented && !disabled) {
            event.preventDefault()
            void answer('rejected')
          }
        },
      }, h('div', {
        style: { ...styles.card, colorScheme: dark ? 'dark' : 'light' },
        role: 'group',
        'aria-label': t('title'),
      },
      h('div', { style: styles.strip }, t('waiting')),
      h('div', { style: styles.body },
        h('div', { style: styles.title }, t('title')),
        h('div', { style: styles.reason }, reasonText),
        command !== '' ? h('pre', { style: styles.command }, command) : detail,
        h('div', { style: styles.field },
          h('span', { style: styles.label }, t('type')),
          h('div', { style: styles.segment },
            h('button', {
              type: 'button',
              disabled,
              style: { ...styles.segmentButton, ...(type === 'prefix' ? styles.segmentActive : {}) },
              onClick: () => setType('prefix'),
            }, t('prefix')),
            h('button', {
              type: 'button',
              disabled,
              style: { ...styles.segmentButton, ...(type === 'regex' ? styles.segmentActive : {}) },
              onClick: () => setType('regex'),
            }, t('regex')))),
        h('label', { style: styles.field },
          h('span', { style: styles.label }, t('pattern')),
          h('input', {
            value: pattern,
            disabled,
            placeholder: t('patternHint'),
            style: styles.input,
            onChange: event => setPattern(event.target.value),
          })),
        proposal !== undefined
          ? h('div', { style: styles.hint }, t('proposalHint'))
          : envAssignment ? h('div', { style: styles.hint }, t('envHint')) : null,
        h('label', { style: styles.field },
          h('span', { style: styles.label }, t('description')),
          h('input', {
            value: description,
            disabled,
            placeholder: t('descriptionHint'),
            style: styles.input,
            onChange: event => setDescription(event.target.value),
          })),
        error !== undefined ? h('div', { style: styles.error, role: 'alert' }, error) : null),
      h('div', { style: styles.actions },
        h('button', {
          type: 'button',
          disabled,
          style: styles.button,
          onClick: () => { void answer('rejected') },
        }, t('reject')),
        h('button', {
          type: 'button',
          disabled,
          style: styles.button,
          onClick: () => { void answer('allowed-once') },
        }, t('allowOnce')),
        h('button', {
          type: 'button',
          disabled,
          style: { ...styles.button, ...styles.primary },
          onClick: () => { void add() },
        }, busy ? t('saving') : t('add')))))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'sandbox-whitelist: client dictionaries')

        const resolveReason = reason => ctx.locale.resolveText(reason)
        const addRule = async (sessionId, payload) => {
          const fields = [
            payload.callId,
            payload.type,
            encodeURIComponent(payload.pattern),
            encodeURIComponent(payload.description ?? ''),
          ]
          const line = `/sandbox-whitelist add ${fields.join('|')}`
          const result = await ctx.remote.commands.execute(sessionId, line, [])
          if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
          if (result.value === undefined) throw new Error('the host offers no /sandbox-whitelist command')
          if (result.value.result.kind !== 'success') {
            throw new Error(result.value.result.text || 'the host rejected the rule')
          }
        }

        ctx.slots.inject('conversation.composer', () => ctx.slots.register({
          name: 'conversation.composer',
          priority: 0,
          registrant: 'dsh-sandbox-whitelist',
          locale: NS,
          select: ({ pendingInteraction, sessionId }) => (
            sessionId !== undefined && isWhitelistApproval(pendingInteraction) ? pendingInteraction : null
          ),
          inject: () => ({ resolveReason, addRule }),
        }, Panel))
      },
    }
  },
})
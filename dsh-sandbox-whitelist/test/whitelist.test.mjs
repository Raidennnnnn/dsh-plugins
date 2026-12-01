import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  appendCommandToDisplayReason,
  apply,
  buildAuditRecord,
  matchCommand,
  normalizeConfig,
  parseAddPayload,
  rememberCall,
  renderStatus,
} from '../index.js'

function rulesOf(rules) {
  return normalizeConfig({ rules }).rules
}

test('empty config has no rules and no errors', () => {
  const state = normalizeConfig({})
  assert.deepEqual(state.rules, [])
  assert.deepEqual(state.configErrors, [])
  assert.equal(state.enabled, true)
})

test('prefix rule matches a command prefix only', () => {
  const rules = rulesOf([{ id: 'git-commit', type: 'prefix', pattern: 'git commit' }])
  assert.equal(rules[0].status, 'active')
  assert.deepEqual(matchCommand('git commit -m "x"', rules), ['git-commit'])
  assert.deepEqual(matchCommand('git status', rules), [])
})

test('leading whitespace does not hide a prefix match', () => {
  const rules = rulesOf([{ id: 'echo', type: 'prefix', pattern: 'echo hi' }])
  assert.deepEqual(matchCommand('   echo hi', rules), ['echo'])
})

test('regex rule matches and misses', () => {
  const rules = rulesOf([{ id: 'test', type: 'regex', pattern: '^pnpm (?:run )?test(?: |$)' }])
  assert.equal(rules[0].status, 'active')
  assert.deepEqual(matchCommand('pnpm test -- --runInBand', rules), ['test'])
  assert.deepEqual(matchCommand('pnpm build', rules), [])
})

test('blanket regexes are blocked and never match', () => {
  for (const pattern of ['.*', '^.*$', '[\\s\\S]*', '.']) {
    const rules = rulesOf([{ id: 'all', type: 'regex', pattern }])
    assert.equal(rules[0].status, 'blocked', pattern)
    assert.deepEqual(matchCommand('git commit', rules), [], pattern)
  }
})

test('invalid regex is blocked', () => {
  const rules = rulesOf([{ id: 'bad', type: 'regex', pattern: '[' }])
  assert.equal(rules[0].status, 'blocked')
  assert.match(rules[0].issues.join(' '), /invalid regex/)
})

test('empty and whitespace-only prefixes are blocked', () => {
  for (const pattern of ['', '   ']) {
    const rules = rulesOf([{ id: 'empty', type: 'prefix', pattern }])
    assert.equal(rules[0].status, 'blocked', JSON.stringify(pattern))
  }
})

test('environment-assignment-only prefixes are blocked', () => {
  for (const pattern of ['$env:NPM_CONFIG_CACHE =', '$env:NPM_CONFIG_CACHE = foo', 'FOO=bar']) {
    const rules = rulesOf([{ id: 'env', type: 'prefix', pattern }])
    assert.equal(rules[0].status, 'blocked', pattern)
    assert.match(rules[0].issues.join(' '), /environment assignment/, pattern)
  }

  const specific = rulesOf([{ id: 'ok', type: 'prefix', pattern: 'FOO=bar npx' }])
  assert.equal(specific[0].status, 'active')
})

test('duplicate ids block every copy', () => {
  const rules = rulesOf([
    { id: 'dup', type: 'prefix', pattern: 'git commit' },
    { id: 'dup', type: 'prefix', pattern: 'git status' },
  ])
  assert.equal(rules[0].status, 'blocked')
  assert.equal(rules[1].status, 'blocked')
  assert.deepEqual(matchCommand('git commit', rules), [])
})

test('disabled rule is visible but never matches', () => {
  const rules = rulesOf([{ id: 'off', type: 'prefix', pattern: 'git commit', enabled: false }])
  assert.equal(rules[0].status, 'disabled')
  assert.deepEqual(matchCommand('git commit', rules), [])
})

test('non-array rules is a config error and yields no rules', () => {
  const state = normalizeConfig({ rules: 'git commit' })
  assert.match(state.configErrors.join(' '), /rules must be an array/)
  assert.deepEqual(state.rules, [])
})

test('unsafe auditDir is rejected', () => {
  const state = normalizeConfig({ auditDir: 'relative/path' })
  assert.match(state.configErrors.join(' '), /auditDir must be an absolute path/)
  assert.equal(state.auditDir, undefined)
})

test('rememberCall only remembers danger-full-access calls with a callId', () => {
  const snapshots = new Map()
  const base = {
    name: 'pwsh',
    callId: 'call-1',
    arguments: {
      command: 'git commit -m "x"',
      sandbox_permissions: 'danger-full-access',
      justification: 'The hook needs an unconfined child process.',
      workdir: 'C:\\repo',
    },
    agent: { id: 'agent-1', session: { id: 'session-1', header: { cwd: 'C:\\repo' } } },
  }
  rememberCall(base, snapshots)
  assert.equal(snapshots.size, 1)
  assert.equal(snapshots.get('call-1').command, 'git commit -m "x"')

  rememberCall({ ...base, callId: 'call-2', arguments: { ...base.arguments, sandbox_permissions: 'workspace-write' } }, snapshots)
  rememberCall({ ...base, callId: 'call-3', arguments: { ...base.arguments, justification: ' ' } }, snapshots)
  rememberCall({ ...base, name: 'read', callId: 'call-4' }, snapshots)
  assert.equal(snapshots.size, 1)
})

test('audit record caps a long command and keeps the requested reason', () => {
  const command = 'x'.repeat(20_000)
  const snapshot = {
    callId: 'call-1',
    toolName: 'pwsh',
    command,
    justification: 'because',
    requestedMode: 'danger-full-access',
    agentId: 'a',
    sessionId: 's',
    workdir: undefined,
    sessionCwd: 'C:\\repo',
  }
  const record = buildAuditRecord(snapshot, ['git-commit'], 'escalate sandbox to danger-full-access: because', new Date('2026-11-26T00:00:00Z'))
  assert.equal(record.command.length, 16 * 1024)
  assert.equal(record.commandTruncated, true)
  assert.equal(record.commandOriginalChars, 20_000)
  assert.deepEqual(record.matchedRuleIds, ['git-commit'])
  assert.equal(record.reason, 'because')
})

test('status renders blocked rules with an explicit stop marker', () => {
  const state = normalizeConfig({
    rules: [
      { id: 'ok', type: 'prefix', pattern: 'git commit' },
      { id: 'bad', type: 'regex', pattern: '.*' },
    ],
  })
  const text = renderStatus(state, 'C:\\audit\\audit.jsonl', undefined)
  assert.match(text, /\[ACTIVE\] ok/)
  assert.match(text, /⛔ BLOCKED\] bad/)
  assert.match(text, /matches almost every command/)
  assert.match(text, /Default: ask/)
})

/** Minimal Cordis-like context used to drive the real apply() wiring. */
function fakeContext() {
  const context = {
    listeners: new Map(),
    registered: [],
    logs: [],
    commands: undefined,
    configEditor: undefined,
    commandDefinition: undefined,
    fiber: { entry: {} },
    on(name, callback, options) {
      const list = context.listeners.get(name) ?? []
      list.push({ callback, options })
      context.listeners.set(name, list)
    },
    inject(_names, callback) {
      callback(context)
    },
    effect(callback) {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    get(name) {
      if (name === 'configEditor') return context.configEditor
      return undefined
    },
    tools: {
      register(definition) {
        context.registered.push(definition)
      },
    },
    logger: {
      info: message => context.logs.push(['info', message]),
      warn: message => context.logs.push(['warn', message]),
      error: message => context.logs.push(['error', message]),
    },
  }
  return context
}

function escalationExec(command, callId = 'call-1') {
  return {
    name: 'pwsh',
    callId,
    arguments: {
      command,
      sandbox_permissions: 'danger-full-access',
      justification: 'test justification',
    },
    agent: { id: 'agent-1', session: { id: 'session-1', header: { cwd: 'C:\\repo' } } },
  }
}

function escalationRequest(callId = 'call-1', overrides = {}) {
  return {
    callId,
    toolName: 'pwsh',
    agent: { id: 'agent-1' },
    reason: 'escalate sandbox to danger-full-access: test justification',
    ...overrides,
  }
}

test('real apply() approves a hit, audits it, and asks after the call is consumed', async (t) => {
  const auditDir = await mkdtemp(join(process.cwd(), 'test', '.audit-'))
  t.after(() => rm(auditDir, { recursive: true, force: true }))
  const ctx = fakeContext()
  apply(ctx, {
    auditDir,
    rules: [
      { id: 'echo-test', type: 'prefix', pattern: 'echo whitelist-ok' },
      { id: 'blanket', type: 'regex', pattern: '.*' },
    ],
  })

  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  const approval = ctx.listeners.get('approval/request')[0].callback
  const allowed = await pre(escalationExec('echo whitelist-ok'), async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')

  let asked = 0
  const outcome = await approval(escalationRequest(), async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(outcome, 'allowed-once')
  assert.equal(asked, 0)

  const audit = await readFile(join(auditDir, 'audit.jsonl'), 'utf8')
  assert.match(audit, /"matchedRuleIds":\["echo-test"\]/)
  assert.match(audit, /"requestedMode":"danger-full-access"/)

  // The snapshot is one-shot: a second request for the same call must ask.
  const again = await approval(escalationRequest(), async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(again, 'unavailable')
  assert.equal(asked, 1)
})

test('a non-matching command still asks', async (t) => {
  const auditDir = await mkdtemp(join(process.cwd(), 'test', '.audit-'))
  t.after(() => rm(auditDir, { recursive: true, force: true }))
  const ctx = fakeContext()
  apply(ctx, { auditDir, rules: [{ id: 'echo-test', type: 'prefix', pattern: 'echo whitelist-ok' }] })
  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  const approval = ctx.listeners.get('approval/request')[0].callback

  await pre(escalationExec('echo something-else'), async () => ({ kind: 'allow' }))
  let asked = 0
  const outcome = await approval(escalationRequest(), async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(outcome, 'unavailable')
  assert.equal(asked, 1)
  await assert.rejects(readFile(join(auditDir, 'audit.jsonl'), 'utf8'))
})

test('missing callId, tool mismatch, agent mismatch, and reason mismatch all ask', async (t) => {
  const auditDir = await mkdtemp(join(process.cwd(), 'test', '.audit-'))
  t.after(() => rm(auditDir, { recursive: true, force: true }))
  const ctx = fakeContext()
  apply(ctx, { auditDir, rules: [{ id: 'echo-test', type: 'prefix', pattern: 'echo whitelist-ok' }] })
  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  const approval = ctx.listeners.get('approval/request')[0].callback

  let asked = 0
  const next = async () => {
    asked += 1
    return 'unavailable'
  }

  await pre(escalationExec('echo whitelist-ok'), async () => ({ kind: 'allow' }))
  const missing = escalationRequest()
  delete missing.callId
  assert.equal(await approval(missing, next), 'unavailable')
  assert.equal(await approval(escalationRequest('call-1', { toolName: 'bash' }), next), 'unavailable')
  assert.equal(await approval(escalationRequest('call-1', { agent: { id: 'other' } }), next), 'unavailable')
  assert.equal(await approval(escalationRequest('call-1', { reason: 'something else' }), next), 'unavailable')
  assert.equal(asked, 4)
})

test('dangerous and duplicate rules are blocked in the live status tool', async (t) => {
  const auditDir = await mkdtemp(join(process.cwd(), 'test', '.audit-'))
  t.after(() => rm(auditDir, { recursive: true, force: true }))
  const ctx = fakeContext()
  apply(ctx, {
    auditDir,
    rules: [
      { id: 'keep', type: 'prefix', pattern: 'git commit' },
      { id: 'keep', type: 'prefix', pattern: 'git status' },
      { id: 'blanket', type: 'regex', pattern: '.*' },
    ],
  })
  assert.equal(ctx.registered.length, 2)
  const status = ctx.registered.find(definition => definition.name === 'sandbox_whitelist_status')
  assert.ok(status)
  const text = await status.execute()
  assert.match(text, /⛔ BLOCKED\] keep/)
  assert.match(text, /duplicate rule id/)
  assert.match(text, /⛔ BLOCKED\] blanket/)
  assert.match(text, /matches almost every command/)
})

test('empty config registers approval observers but no status tool and never auto-approves', async () => {
  const ctx = fakeContext()
  apply(ctx, {})
  assert.equal(ctx.registered.length, 1)
  assert.equal(ctx.registered[0].name, 'sandbox_whitelist_propose')
  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  const approval = ctx.listeners.get('approval/request')[0].callback
  await pre(escalationExec('echo not-whitelisted'), async () => ({ kind: 'allow' }))

  const request = escalationRequest()
  let asked = 0
  const outcome = await approval(request, async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(outcome, 'unavailable')
  assert.equal(asked, 1)
  assert.equal(request.displayReason, undefined)

  const disabled = fakeContext()
  apply(disabled, { enabled: false, rules: [{ id: 'x', type: 'prefix', pattern: 'git commit' }] })
  assert.equal(disabled.listeners.size, 0)
  assert.equal(disabled.registered.length, 0)
})

test('the /sandbox-whitelist command saves a validated rule through the config editor', async () => {
  const ctx = fakeContext()
  let saved
  ctx.commands = {
    register(definition) {
      ctx.commandDefinition = definition
      return () => {}
    },
  }
  ctx.configEditor = {
    async edit(_entry, change) {
      saved = change({ enabled: true, rules: [] })
      return saved
    },
  }
  apply(ctx, {})
  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  await pre(escalationExec('git commit -m "x"'), async () => ({ kind: 'allow' }))

  const result = await ctx.commandDefinition.handler({
    agent: { id: 'agent-1' },
    rawInput: 'add call-1|prefix|git%20commit|why',
  })
  assert.equal(result.kind, 'success')
  assert.equal(saved.rules.length, 1)
  assert.equal(saved.rules[0].type, 'prefix')
  assert.equal(saved.rules[0].pattern, 'git commit')
  assert.equal(saved.rules[0].description, 'why')
  assert.match(saved.rules[0].id, /^ui-/)

  const dangerous = await ctx.commandDefinition.handler({
    agent: { id: 'agent-1' },
    rawInput: 'add call-1|regex|.%2A|',
  })
  assert.equal(dangerous.kind, 'error')
  assert.match(dangerous.text, /matches almost every command/)

  const mismatch = await ctx.commandDefinition.handler({
    agent: { id: 'agent-1' },
    rawInput: 'add call-1|prefix|git%20status|',
  })
  assert.equal(mismatch.kind, 'error')
  assert.match(mismatch.text, /does not match/)
})

test('sandbox_whitelist_propose records a validated rule for the approval card', async () => {
  const ctx = fakeContext()
  apply(ctx, {})
  const propose = ctx.registered.find(definition => definition.name === 'sandbox_whitelist_propose')
  assert.ok(propose)

  const message = await propose.execute({
    command: 'echo ui-test',
    type: 'prefix',
    pattern: 'echo ui-test',
    description: 'repeatable test',
  }, { agent: { id: 'agent-1' } })
  assert.match(message, /Proposed prefix rule/)

  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  await pre(escalationExec('echo ui-test'), async () => ({ kind: 'allow' }))
  const request = escalationRequest()
  let asked = 0
  const outcome = await ctx.listeners.get('approval/request')[0].callback(request, async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(outcome, 'unavailable')
  assert.equal(asked, 1)
  assert.match(request.displayReason.en, /Command: echo ui-test/)
  assert.match(
    request.displayReason.en,
    /Proposed rule: \{"type":"prefix","pattern":"echo ui-test","description":"repeatable test"\}/,
  )
})

test('sandbox_whitelist_propose rejects dangerous and non-matching rules', async () => {
  const ctx = fakeContext()
  apply(ctx, {})
  const propose = ctx.registered.find(definition => definition.name === 'sandbox_whitelist_propose')
  assert.ok(propose)
  await assert.rejects(
    propose.execute({ command: 'echo x', type: 'regex', pattern: '.*' }, { agent: { id: 'agent-1' } }),
    /matches almost every command/,
  )
  await assert.rejects(
    propose.execute({ command: 'echo x', type: 'prefix', pattern: 'git commit' }, { agent: { id: 'agent-1' } }),
    /does not match/,
  )
})

test('appendCommandToDisplayReason only annotates when a proposal exists', () => {
  const withoutProposal = {
    reason: 'escalate sandbox to danger-full-access: why',
    displayReason: { en: 'English', zh: '中文' },
  }
  assert.equal(appendCommandToDisplayReason(withoutProposal, { command: 'git commit -m "x"' }), false)
  assert.deepEqual(withoutProposal.displayReason, { en: 'English', zh: '中文' })

  const request = {
    reason: 'escalate sandbox to danger-full-access: why',
    displayReason: { en: 'English', zh: '中文' },
  }
  const proposal = { type: 'prefix', pattern: 'git commit', description: 'why' }
  assert.equal(appendCommandToDisplayReason(request, { command: 'git commit -m "x"' }, proposal), true)
  assert.match(request.displayReason.en, /^English\n\nCommand: git commit -m "x"\n\nProposed rule: /)
  assert.match(request.displayReason.zh, /^中文\n\nCommand: git commit -m "x"\n\nProposed rule: /)
  assert.equal(request.reason, 'escalate sandbox to danger-full-access: why')
})

test('client card uses theme-aware surface tokens and color-scheme', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /--dsw-specific-login-input/)
  assert.match(source, /--dsw-alias-markdown-code-block/)
  assert.match(source, /--dsw-alias-button-primary-fill/)
  assert.match(source, /colorScheme/)
  assert.doesNotMatch(source, /--dsw-specific-input-minor/)
  assert.doesNotMatch(source, /--dsw-alias-bg-l2/)
})

test('client card has no heuristic fallback and only selects model proposals', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /suggestPrefix|startsWithAssignment|envHint|envAssignment/)
  assert.match(source, /proposalOf\(pendingInteraction\) !== undefined/)
})

test('parseAddPayload accepts the UI wire format and rejects malformed input', () => {
  assert.deepEqual(parseAddPayload(' add call-1|prefix|git%20commit|why '), {
    callId: 'call-1',
    type: 'prefix',
    pattern: 'git commit',
    description: 'why',
  })
  assert.deepEqual(parseAddPayload('add call-1|regex|%5B|'), {
    callId: 'call-1',
    type: 'regex',
    pattern: '[',
    description: '',
  })
  assert.equal(parseAddPayload('add call-1|prefix|git%20commit'), null)
  assert.equal(parseAddPayload('add call-1|other|git%20commit|'), null)
  assert.equal(parseAddPayload('remove call-1|prefix|git%20commit|'), null)
})

test('an audit write failure falls back to asking', async (t) => {
  const parent = await mkdtemp(join(process.cwd(), 'test', '.audit-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  // A regular file where the audit directory must be makes mkdir fail.
  const blocked = join(parent, 'not-a-directory')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(blocked, 'x')

  const ctx = fakeContext()
  apply(ctx, { auditDir: blocked, rules: [{ id: 'echo-test', type: 'prefix', pattern: 'echo whitelist-ok' }] })
  const pre = ctx.listeners.get('tools/pre-execute')[0].callback
  const approval = ctx.listeners.get('approval/request')[0].callback
  await pre(escalationExec('echo whitelist-ok'), async () => ({ kind: 'allow' }))

  let asked = 0
  const outcome = await approval(escalationRequest(), async () => {
    asked += 1
    return 'unavailable'
  })
  assert.equal(outcome, 'unavailable')
  assert.equal(asked, 1)
  assert.match(ctx.logs.map(([, message]) => message).join('\n'), /audit write failed/)
})

test('publish identity stays consistent across package, client, patch, and locales', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(packageJson.private, undefined)
  assert.equal(packageJson.license, 'MIT')
  assert.ok(packageJson.scripts.test)
  assert.ok(packageJson.files.includes('SECURITY.md'))
  assert.ok(!packageJson.files.some(entry => entry === 'docs' || entry.startsWith('test')))

  const clientSource = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(clientSource.includes(`id: '${packageJson.name}'`))
  assert.ok(clientSource.includes(`registrant: '${packageJson.name}'`))

  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.ok(patch.includes(`name: '${packageJson.name}'`))
  assert.ok(patch.includes('id: sandbox-whitelist'))

  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.doesNotMatch(readme, /C:\\Users\\/)

  for (const language of ['en', 'zh']) {
    const locale = JSON.parse(await readFile(new URL(`../locale/${language}.json`, import.meta.url), 'utf8'))
    assert.equal(locale.meta.detail, undefined)
    assert.equal(typeof locale.meta.title, 'string')
    assert.equal(typeof locale.meta.description, 'string')
  }
})
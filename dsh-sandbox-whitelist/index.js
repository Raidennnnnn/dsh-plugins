/**
 * Sandbox-escalation whitelist for DSH.
 *
 * The plugin never grants a standing permission and never changes the session
 * preset. It remembers the arguments of a call that is about to ask for
 * `danger-full-access`, then answers that exact approval request with
 * `allowed-once` only when the command matches an enabled, valid rule.
 * Everything else delegates to the next answerer (the normal approval UI).
 *
 * Fail-closed rules:
 * - no callId, no remembered call, tool/agent/reason mismatch -> `next()`;
 * - malformed rule, duplicate id, or a rule that matches almost every command
 *   is inactive and is reported as blocked;
 * - an audit write failure degrades the decision to `next()`.
 *
 * With an empty rule list no rule can match, but the proposal tool and the
 * approval observers are still registered so the model can propose a rule.
 */

import { appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/** Cordis plugin name. */
export const name = 'sandbox-whitelist'
/** The status tool is the only service this plugin needs. */
export const inject = ['tools']

/** The only escalation target this plugin may auto-approve. */
export const TARGET_MODE = 'danger-full-access'
/** Tools that carry the standard sandbox-escalation arguments. */
export const SUPPORTED_TOOLS = new Set(['pwsh', 'bash'])

const SNAPSHOT_TTL_MS = 10 * 60 * 1000
const MAX_SNAPSHOTS = 256
const PROPOSAL_TTL_MS = 10 * 60 * 1000
const MAX_PROPOSALS = 64
const MAX_REGEX_LENGTH = 512
const MAX_AUDIT_COMMAND_CHARS = 16 * 1024
const APPROVAL_REASON_PREFIX = `escalate sandbox to ${TARGET_MODE}:`

/**
 * Commands used to recognise a rule that matches nearly everything. They are
 * deliberately heterogeneous: a rule that matches all of them is effectively a
 * blanket grant, not a whitelist entry.
 */
const DANGER_PROBES = [
  'git commit -m "x"',
  'git push --force origin main',
  'rm -rf /',
  'Get-ChildItem C:\\',
  'curl https://example.com',
  'npm install',
  'echo hello',
  'powershell -NoProfile -Command "x"',
]

/** Whether a value is a plain object (not an array). */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one optional string field. */
function stringField(value) {
  return typeof value === 'string' ? value : undefined
}

/**
 * Validate the raw plugin config and compile its rules.
 * @param {unknown} raw
 * @returns {{enabled: boolean, rules: Array<object>, auditDir: string | undefined, configErrors: string[]}}
 */
export function normalizeConfig(raw) {
  const config = raw === undefined || raw === null ? {} : raw
  const configErrors = []
  if (!isRecord(config)) {
    return {
      enabled: true,
      rules: [],
      auditDir: undefined,
      configErrors: ['config must be an object'],
    }
  }
  if (config.enabled !== undefined && typeof config.enabled !== 'boolean') {
    configErrors.push('enabled must be a boolean')
  }
  const enabled = config.enabled !== false

  let ruleInputs = []
  if (config.rules !== undefined) {
    if (Array.isArray(config.rules)) ruleInputs = config.rules
    else configErrors.push('rules must be an array')
  }

  let auditDir
  if (config.auditDir !== undefined) {
    auditDir = stringField(config.auditDir)
    if (auditDir === undefined) {
      configErrors.push('auditDir must be a string')
    } else if (!isAbsolute(auditDir) || auditDir.includes('\0')) {
      configErrors.push('auditDir must be an absolute path without NUL bytes')
      auditDir = undefined
    }
  }

  return {
    enabled,
    rules: compileRules(ruleInputs),
    auditDir,
    configErrors,
  }
}

/** Whether a prefix covers only an environment assignment, not a command. */
function isAssignmentOnlyPrefix(pattern) {
  const text = pattern.trim()
  if (text === '') return false
  if (text.endsWith('=')) return true
  if (/^\$env:[A-Za-z_][A-Za-z0-9_]*\s*=\s*\S*$/i.test(text)) return true
  if (/^[A-Za-z_][A-Za-z0-9_]*=\S*$/.test(text)) return true
  return false
}

/**
 * Compile and classify every configured rule. A rule is `active` only when it
 * is enabled, structurally valid, has a unique id, and is not a blanket match.
 * @param {unknown[]} inputs
 * @returns {Array<{index: number, id: string, type: string, pattern: string, description: string, enabled: boolean, regex?: RegExp, issues: string[], status: 'active' | 'blocked' | 'disabled'}>}
 */
export function compileRules(inputs) {
  const rules = inputs.map((raw, index) => {
    const issues = []
    const source = isRecord(raw) ? raw : {}
    const idText = typeof source.id === 'string' ? source.id.trim() : ''
    if (idText === '') issues.push('id must be a non-empty string')

    const type = source.type
    if (type !== 'prefix' && type !== 'regex') {
      issues.push('type must be "prefix" or "regex"')
    }

    const pattern = typeof source.pattern === 'string' ? source.pattern : ''
    if (pattern === '') {
      issues.push('pattern must be a non-empty string')
    } else if (pattern.length > MAX_REGEX_LENGTH) {
      issues.push(`pattern is longer than ${MAX_REGEX_LENGTH} characters`)
    }
    if (type === 'prefix' && pattern !== '' && pattern.trim() === '') {
      issues.push('a whitespace-only prefix matches every command')
    }
    if (type === 'prefix' && pattern.trim() !== '' && isAssignmentOnlyPrefix(pattern)) {
      issues.push('prefix only matches an environment assignment; use a regex or include the actual command')
    }

    let regex
    if (type === 'regex' && pattern !== '' && pattern.length <= MAX_REGEX_LENGTH) {
      try {
        regex = new RegExp(pattern)
      } catch (error) {
        issues.push(`invalid regex: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (type === 'regex' && regex !== undefined && matchesEveryProbe(regex)) {
      issues.push('matches almost every command')
    }

    return {
      index,
      id: idText === '' ? `#${index + 1}` : idText,
      type,
      pattern,
      description: typeof source.description === 'string' ? source.description : '',
      enabled: source.enabled !== false,
      regex,
      issues,
    }
  })

  const idCounts = new Map()
  for (const rule of rules) idCounts.set(rule.id, (idCounts.get(rule.id) ?? 0) + 1)
  for (const rule of rules) {
    if (idCounts.get(rule.id) > 1) rule.issues.push('duplicate rule id')
  }

  return rules.map(rule => ({
    ...rule,
    status: !rule.enabled ? 'disabled' : rule.issues.length > 0 ? 'blocked' : 'active',
  }))
}

/** Whether the expression matches every probe (a blanket-grant heuristic). */
function matchesEveryProbe(regex) {
  for (const probe of DANGER_PROBES) {
    let matched = false
    try {
      matched = regex.test(probe)
    } catch {
      return false
    }
    if (!matched) return false
  }
  return true
}

/**
 * Return the ids of active rules matching one command. Rules are an allow-list:
 * multiple matches are a union, never a conflict.
 * @param {string} command
 * @param {Array<object>} rules
 * @returns {string[]}
 */
export function matchCommand(command, rules) {
  const ids = []
  for (const rule of rules) {
    if (rule.status !== 'active') continue
    let matched = false
    try {
      matched = rule.type === 'prefix'
        ? command.trimStart().startsWith(rule.pattern)
        : rule.regex.test(command)
    } catch {
      // An expression that throws at match time cannot grant anything.
      matched = false
    }
    if (matched) ids.push(rule.id)
  }
  return ids
}

/** Default audit directory: the active profile, never the workspace/repository. */
export function resolveAuditDir(configured) {
  if (configured !== undefined) return configured
  const profileDir = stringField(process.env.DSH_PROFILE_DIR)
  if (profileDir !== undefined && profileDir.trim() !== '') {
    return join(profileDir, 'sandbox-whitelist')
  }
  const home = stringField(process.env.DSH_HOME)
  const profile = stringField(process.env.DSH_PROFILE)
  return join(
    home !== undefined && home.trim() !== '' ? home : join(homedir(), '.dsh'),
    'profiles',
    profile !== undefined && profile.trim() !== '' ? profile : 'desktop',
    'sandbox-whitelist',
  )
}

/**
 * Remember the escalation arguments of one call, keyed by its model tool-call
 * id. Only `danger-full-access` requests with a non-empty justification are
 * remembered; everything else has no snapshot and therefore cannot be approved.
 * @param {object} exec
 * @param {Map<string, object>} snapshots
 * @param {number} now
 */
export function rememberCall(exec, snapshots, now = Date.now()) {
  if (!exec || typeof exec !== 'object') return
  if (!SUPPORTED_TOOLS.has(exec.name)) return
  const args = exec.arguments
  if (!isRecord(args)) return
  if (args.sandbox_permissions !== TARGET_MODE) return
  if (typeof args.command !== 'string' || args.command.trim() === '') return
  if (typeof args.justification !== 'string' || args.justification.trim() === '') return
  if (exec.callId === undefined || exec.callId === null) return

  const callId = String(exec.callId)
  const agent = exec.agent
  snapshots.set(callId, {
    callId,
    toolName: exec.name,
    command: args.command,
    workdir: typeof args.workdir === 'string' ? args.workdir : undefined,
    justification: args.justification,
    requestedMode: args.sandbox_permissions,
    agentId: agent?.id,
    sessionId: agent?.session?.id,
    sessionCwd: agent?.session?.header?.cwd,
    at: now,
  })
  pruneSnapshots(snapshots, now)
}

/** Drop expired snapshots and keep the map bounded. */
function pruneSnapshots(snapshots, now) {
  for (const [callId, snapshot] of snapshots) {
    if (now - snapshot.at > SNAPSHOT_TTL_MS) snapshots.delete(callId)
  }
  while (snapshots.size > MAX_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value
    if (oldest === undefined) break
    snapshots.delete(oldest)
  }
}

/** Read one snapshot without consuming it, rejecting an expired or absent one. */
function peekSnapshot(snapshots, callId, now) {
  const snapshot = snapshots.get(callId)
  if (snapshot === undefined) return undefined
  if (now - snapshot.at > SNAPSHOT_TTL_MS) {
    snapshots.delete(callId)
    return undefined
  }
  return snapshot
}

/** Key one model proposal by the agent and the exact command it belongs to. */
function proposalKey(agentId, command) {
  return `${String(agentId ?? '')}\u0000${command}`
}

/** Drop expired proposals and keep the proposal map bounded. */
function pruneProposals(proposals, now) {
  for (const [key, proposal] of proposals) {
    if (now - proposal.at > PROPOSAL_TTL_MS) proposals.delete(key)
  }
  while (proposals.size > MAX_PROPOSALS) {
    const oldest = proposals.keys().next().value
    if (oldest === undefined) break
    proposals.delete(oldest)
  }
}

/** Read one proposal without consuming it, rejecting an expired one. */
function peekProposal(proposals, agentId, command, now) {
  const key = proposalKey(agentId, command)
  const proposal = proposals.get(key)
  if (proposal === undefined) return undefined
  if (now - proposal.at > PROPOSAL_TTL_MS) {
    proposals.delete(key)
    return undefined
  }
  return proposal
}

/** Store or replace one validated model proposal. */
function recordProposal(proposals, agentId, command, proposal, now) {
  proposals.set(proposalKey(agentId, command), { ...proposal, at: now })
  pruneProposals(proposals, now)
}

/**
 * Append the visible command and the model's proposed rule to the approval's
 * presentation copy. This runs only when a validated proposal exists; without
 * one the presentation is left untouched so the built-in approval card is used.
 * The audit `reason` is never changed.
 * @param {object} request
 * @param {object} snapshot
 * @param {object | undefined} proposal
 * @returns {boolean} whether the presentation copy was updated.
 */
export function appendCommandToDisplayReason(request, snapshot, proposal) {
  if (request === null || typeof request !== 'object') return false
  if (proposal === null || typeof proposal !== 'object') return false
  const command = snapshot.command.replace(/\s+/g, ' ').slice(0, 2000)
  const suffix = `\n\nCommand: ${command}\n\nProposed rule: ${JSON.stringify({
    type: proposal.type,
    pattern: proposal.pattern,
    description: proposal.description ?? '',
  })}`
  const source = request.displayReason
  const next = {}
  if (source !== null && typeof source === 'object') {
    for (const [locale, text] of Object.entries(source)) {
      next[locale] = typeof text === 'string' ? `${text}${suffix}` : text
    }
  }
  if (typeof next.en !== 'string') {
    next.en = `${typeof request.reason === 'string' ? request.reason : ''}${suffix}`
  }
  try {
    request.displayReason = next
    return true
  } catch {
    return false
  }
}

/**
 * Build the durable audit row for one auto-approval. The command is kept in the
 * profile audit log (never in the repository) and capped defensively.
 * @param {object} snapshot
 * @param {string[]} matchedRuleIds
 * @param {string} approvalReason
 * @param {Date} now
 * @returns {object}
 */
export function buildAuditRecord(snapshot, matchedRuleIds, approvalReason, now = new Date()) {
  const truncated = snapshot.command.length > MAX_AUDIT_COMMAND_CHARS
  return {
    ts: now.toISOString(),
    event: 'auto-approved',
    callId: snapshot.callId,
    tool: snapshot.toolName,
    command: truncated ? snapshot.command.slice(0, MAX_AUDIT_COMMAND_CHARS) : snapshot.command,
    ...truncated ? { commandTruncated: true, commandOriginalChars: snapshot.command.length } : {},
    reason: snapshot.justification,
    approvalReason,
    matchedRuleIds,
    requestedMode: snapshot.requestedMode,
    agentId: snapshot.agentId ?? null,
    sessionId: snapshot.sessionId ?? null,
    workdir: snapshot.workdir ?? null,
    sessionCwd: snapshot.sessionCwd ?? null,
  }
}

/**
 * Render the effective rule set for the read-only status tool. Blocked rules
 * carry a visible stop marker, which is this plugin's "red" state in a
 * text-only surface.
 * @param {object} state
 * @param {string} auditPath
 * @param {string | undefined} lastAuditError
 * @returns {string}
 */
export function renderStatus(state, auditPath, lastAuditError) {
  const lines = [`Sandbox whitelist: ${state.enabled ? 'enabled' : 'disabled'}`]
  if (state.configErrors.length > 0) {
    lines.push(`Config errors: ${state.configErrors.join('; ')}`)
  }
  const active = state.rules.filter(rule => rule.status === 'active')
  if (state.rules.length === 0) {
    lines.push('No rules configured: every sandbox escalation asks the user.')
  } else {
    lines.push(`Rules (${state.rules.length} configured, ${active.length} active):`)
    for (const rule of state.rules) {
      const marker = rule.status === 'active'
        ? 'ACTIVE'
        : rule.status === 'blocked'
          ? '⛔ BLOCKED'
          : 'DISABLED'
      const description = rule.description === '' ? '' : ` — ${rule.description}`
      lines.push(`- [${marker}] ${rule.id} · ${rule.type} ${JSON.stringify(rule.pattern)}${description}`)
      if (rule.issues.length > 0) lines.push(`  reason: ${rule.issues.join('; ')}`)
    }
  }
  lines.push(`Default: ask (fail closed). Audit log: ${auditPath}`)
  if (lastAuditError !== undefined) lines.push(`Last audit error: ${lastAuditError}`)
  return lines.join('\n')
}

/** Create a lazy, append-only JSONL writer. */
function createAuditWriter(auditDir, auditPath) {
  let directoryReady
  return async (record) => {
    directoryReady ??= mkdir(auditDir, { recursive: true })
    try {
      await directoryReady
    } catch (error) {
      directoryReady = undefined
      throw error
    }
    await appendFile(auditPath, `${JSON.stringify(record)}\n`, 'utf8')
  }
}

/**
 * Parse the approval-card command payload:
 *   add <callId>|<prefix|regex>|<encoded-pattern>|<encoded-description>
 * @param {string} rawInput
 * @returns {{callId: string, type: string, pattern: string, description: string} | null}
 */
export function parseAddPayload(rawInput) {
  if (typeof rawInput !== 'string') return null
  const text = rawInput.trim()
  if (!text.startsWith('add ')) return null
  const fields = text.slice(4).split('|')
  if (fields.length !== 4) return null
  const [callId, type, encodedPattern, encodedDescription] = fields
  if (callId === undefined || type === undefined || encodedPattern === undefined || encodedDescription === undefined) {
    return null
  }
  if (type !== 'prefix' && type !== 'regex') return null
  let pattern
  let description
  try {
    pattern = decodeURIComponent(encodedPattern)
    description = decodeURIComponent(encodedDescription)
  } catch {
    return null
  }
  if (callId.trim() === '' || pattern.trim() === '') return null
  return { callId: callId.trim(), type, pattern, description }
}

/**
 * Register the model-facing proposal tool. It records a short-lived rule
 * suggestion for one exact command; it never saves or executes anything.
 * @param {object} ctx
 * @param {Map<string, object>} proposals
 * @param {object} state
 */
function registerProposalTool(ctx, proposals, state) {
  ctx.tools.register({
    name: 'sandbox_whitelist_propose',
    description: 'Propose a persistent sandbox whitelist rule before requesting danger-full-access for a command that will need to be repeated. Call it only when a persistent rule is worth keeping; for a one-off command, do not call it and the built-in approval card is used. The Host validates the rule against the exact command; the user still has to approve saving it in the approval card. Do not propose blanket rules or bare environment assignments.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        command: { type: 'string', description: 'The exact command that will need danger-full-access again.' },
        type: { type: 'string', enum: ['prefix', 'regex'], description: 'Rule kind: a literal command prefix, or a JavaScript regex without flags.' },
        pattern: { type: 'string', description: 'The narrowest pattern that matches this command and the intended repeats.' },
        description: { type: 'string', description: 'One sentence explaining why this command is allowed.' },
      },
      required: ['command', 'type', 'pattern'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const agent = exec?.agent
      if (agent === undefined) throw new Error('sandbox_whitelist_propose requires an owning agent')
      if (!isRecord(args)) throw new Error('sandbox_whitelist_propose requires an object argument')
      const command = typeof args.command === 'string' ? args.command.trim() : ''
      if (command === '') throw new Error('command must be a non-empty string')
      const type = args.type
      if (type !== 'prefix' && type !== 'regex') throw new Error('type must be "prefix" or "regex"')
      const pattern = typeof args.pattern === 'string' ? args.pattern : ''
      if (pattern.trim() === '') throw new Error('pattern must be a non-empty string')
      const description = typeof args.description === 'string' ? args.description : ''
      const compiled = compileRules([{ id: 'proposal', type, pattern, description, enabled: true }])
      const verdict = compiled[0]
      if (verdict === undefined || verdict.status !== 'active') {
        throw new Error(`rule rejected: ${verdict?.issues.join('; ') ?? 'invalid rule'}`)
      }
      if (matchCommand(command, compiled).length === 0) {
        throw new Error('the proposed rule does not match this command')
      }
      const covered = matchCommand(command, state.rules)
      if (covered.length > 0) {
        return `This command is already covered by rule(s): ${covered.join(', ')}.`
      }
      recordProposal(proposals, agent.id, command, { type, pattern, description }, Date.now())
      return `Proposed ${type} rule ${JSON.stringify(pattern)} for this command. The user still has to approve saving it in the approval card.`
    },
  })
}

/**
 * Register the user-only /sandbox-whitelist command used by the approval card.
 * The command has no model-facing tool; it is only reachable from the UI.
 * @param {object} ctx
 * @param {Map<string, object>} snapshots
 */
function registerConfigCommand(ctx, snapshots) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['commands'], (scope) => {
    if (scope.commands === undefined) return
    scope.effect(() => scope.commands.register({
      name: 'sandbox-whitelist',
      description: 'Add a sandbox whitelist rule from an approval card.',
      input: { hint: 'add <callId>|<prefix|regex>|<encoded-pattern>|<encoded-description>' },
      recordInput: false,
      handler: async (invocation) => {
        const payload = parseAddPayload(invocation.rawInput)
        if (payload === null) return { kind: 'error', text: 'invalid sandbox-whitelist payload' }
        const snapshot = peekSnapshot(snapshots, payload.callId, Date.now())
        if (snapshot === undefined) {
          return { kind: 'error', text: 'this approval request is no longer pending' }
        }
        if (snapshot.agentId === undefined || invocation.agent === undefined || snapshot.agentId !== invocation.agent.id) {
          return { kind: 'error', text: 'this approval request belongs to another agent' }
        }
        const rule = {
          id: `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          type: payload.type,
          pattern: payload.pattern,
          description: payload.description,
          enabled: true,
        }
        const compiled = compileRules([rule])
        const verdict = compiled[0]
        if (verdict === undefined || verdict.status !== 'active') {
          return { kind: 'error', text: `rule rejected: ${verdict?.issues.join('; ') ?? 'invalid rule'}` }
        }
        if (matchCommand(snapshot.command, compiled).length === 0) {
          return { kind: 'error', text: 'the rule does not match the command being approved' }
        }
        const entry = ctx.fiber?.entry
        const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
        if (entry === undefined || editor === undefined) {
          return { kind: 'error', text: 'configuration cannot be saved in this profile' }
        }
        try {
          await editor.edit(entry, (current) => {
            const currentRules = Array.isArray(current?.rules) ? current.rules : []
            const exists = currentRules.some(item =>
              item !== null && typeof item === 'object'
              && item.type === rule.type && item.pattern === rule.pattern)
            if (exists) return current
            return {
              ...(current ?? {}),
              enabled: current?.enabled !== false,
              rules: [...currentRules, rule],
            }
          })
        } catch (error) {
          return { kind: 'error', text: `could not save rule: ${error instanceof Error ? error.message : String(error)}` }
        }
        return { kind: 'success' }
      },
    }), 'sandbox-whitelist: config command')
  })
}

/**
 * Register the whitelist. It stays passive with no rules, but still observes
 * escalation approvals so the card can offer the manual add form.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} config
 */
export function apply(ctx, config = {}) {
  const state = normalizeConfig(config)
  if (!state.enabled) return
  const hasRules = state.rules.length > 0

  const auditDir = resolveAuditDir(state.auditDir)
  const auditPath = join(auditDir, 'audit.jsonl')
  const writeAudit = createAuditWriter(auditDir, auditPath)
  const snapshots = new Map()
  const proposals = new Map()
  const activeRules = state.rules.filter(rule => rule.status === 'active')
  for (const error of state.configErrors) {
    ctx.logger.warn(`sandbox-whitelist: configuration error: ${error}`)
  }
  for (const rule of state.rules) {
    if (rule.status === 'blocked') {
      ctx.logger.warn(`sandbox-whitelist: rule "${rule.id}" is blocked: ${rule.issues.join('; ')}`)
    }
  }
  let lastAuditError

  // Remember the exact arguments before the tool body asks for approval.
  ctx.on('tools/pre-execute', (exec, next) => {
    try {
      rememberCall(exec, snapshots)
    } catch (error) {
      ctx.logger.warn(`sandbox-whitelist: could not remember a call: ${String(error)}`)
    }
    return next()
  }, { prepend: true, global: true })

  // Claim only the matching escalation request; every other request falls
  // through to the normal UI answerer. A miss augments the presentation copy
  // only when the model proposed a rule; otherwise the built-in card is used.
  ctx.on('approval/request', async (request, next) => {
    const callId = request.callId === undefined ? undefined : String(request.callId)
    if (callId === undefined) return next()

    const snapshot = peekSnapshot(snapshots, callId, Date.now())
    if (snapshot === undefined) return next()
    if (snapshot.toolName !== request.toolName) return next()
    if (request.agent === undefined || snapshot.agentId === undefined || request.agent.id !== snapshot.agentId) {
      return next()
    }
    if (typeof request.reason !== 'string' || !request.reason.startsWith(APPROVAL_REASON_PREFIX)) {
      return next()
    }
    if (request.signal?.aborted) return 'cancelled'

    const proposal = peekProposal(proposals, snapshot.agentId, snapshot.command, Date.now())
    const matchedRuleIds = matchCommand(snapshot.command, state.rules)
    if (matchedRuleIds.length === 0) {
      if (proposal !== undefined) appendCommandToDisplayReason(request, snapshot, proposal)
      return next()
    }

    try {
      await writeAudit(buildAuditRecord(snapshot, matchedRuleIds, request.reason))
      lastAuditError = undefined
    } catch (error) {
      lastAuditError = error instanceof Error ? error.message : String(error)
      ctx.logger.error(`sandbox-whitelist: audit write failed for ${callId}; asking the user instead: ${lastAuditError}`)
      if (proposal !== undefined) appendCommandToDisplayReason(request, snapshot, proposal)
      return next()
    }

    snapshots.delete(callId)
    if (proposal !== undefined) proposals.delete(proposalKey(snapshot.agentId, snapshot.command))
    if (request.signal?.aborted) return 'cancelled'
    ctx.logger.info(`sandbox-whitelist: auto-approved ${callId} (${snapshot.toolName}) via ${matchedRuleIds.join(', ')}`)
    return 'allowed-once'
  }, { prepend: true, global: true })

  registerConfigCommand(ctx, snapshots)
  registerProposalTool(ctx, proposals, state)

  const systemPrompt = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined
  if (systemPrompt !== undefined && typeof systemPrompt.section === 'function') {
    try {
      const base = typeof systemPrompt.getSectionOrder === 'function'
        ? systemPrompt.getSectionOrder('TOOL_PWSH')
        : undefined
      systemPrompt.section({
        name: 'sandbox-whitelist:proposal',
        order: (typeof base === 'number' ? base : 100) + 1,
        text: 'When a command will need danger-full-access repeatedly and a persistent rule is worth keeping, call sandbox_whitelist_propose with the exact command and the narrowest matching rule before the pwsh call. For a one-off command, do not propose: the built-in approval card is used. The user still decides whether to save a proposal. Do not propose blanket rules or bare environment assignments.',
      })
    } catch (error) {
      ctx.logger.warn(`sandbox-whitelist: could not add proposal guidance: ${String(error)}`)
    }
  }

  // The status tool appears only when there is something to report. The card
  // UI remains available because it is a Client plugin independent of this row.
  if (hasRules || state.configErrors.length > 0) {
    ctx.tools.register({
      name: 'sandbox_whitelist_status',
      description: 'Read the effective sandbox-escalation whitelist (read-only). Shows active, disabled, and blocked rules, the fail-closed default, and the audit log path.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute() {
        return renderStatus(state, auditPath, lastAuditError)
      },
    })
  }

  ctx.logger.info(
    `sandbox-whitelist: ${activeRules.length} active rule(s) of ${state.rules.length}; audit ${auditPath}`,
  )
}
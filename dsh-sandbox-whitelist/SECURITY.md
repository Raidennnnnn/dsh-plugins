# Security policy

## Scope

`dsh-sandbox-whitelist` is a DSH bundle that can answer a sandbox-escalation
approval with `allowed-once` when the exact command matches an active,
user-saved rule. It never grants a standing permission and never changes the
session preset.

## Reporting a vulnerability

Report suspected vulnerabilities by email to **1404278166@qq.com**.

Please include the DSH version, the plugin version, the command or rule that
triggers the issue, and a minimal reproduction. Do not open a public issue for
a report that includes exploit details.

You can expect an acknowledgement within 7 days. Please allow time for a fix
and a coordinated disclosure before publishing details.

## Threat model

- Rules are user-owned. A rule the user saves is treated as explicit consent for
  every later `pwsh`/`bash` command whose text matches it; the plugin does not
  re-ask per call.
- The model can propose a rule (`sandbox_whitelist_propose`) but cannot save or
  execute it. A proposal is held in memory for 10 minutes and only prefills the
  user's approval card.
- The plugin never derives a rule from the command text. Without a validated
  proposal it leaves the approval untouched and the built-in DSH card is used.
- The plugin answers only approvals shaped like
  `escalate sandbox to danger-full-access:` for `pwsh`/`bash`, with a
  remembered `callId`, and a matching tool, agent, and reason. Everything else
  falls through to the normal card.
- Duplicate ids, blank patterns, invalid regexes, blanket regexes, and prefixes
  that only cover an environment assignment are blocked and never approve.
- Each auto-approval appends an audit line to the profile's
  `sandbox-whitelist/audit.jsonl` before the call is allowed. A failed audit
  write degrades the decision to asking.
- The plugin has no network access, no telemetry, and no write path outside the
  profile audit directory and the user-initiated rule save through the profile
  config editor.

## Known limitations

- A saved rule is only as narrow as its pattern. Prefer the narrowest prefix or
  an anchored regular expression, and review the status tool output.
- Regex evaluation uses JavaScript's engine. A pathological expression can slow
  the approval path; it cannot grant by itself.
- The audit log is a local file. It is not tamper-proof against a local
  administrator and is not a substitute for OS-level logging.
- The plugin relies on DSH's public approval and tool seams. A DSH release that
  changes those seams may require an update.
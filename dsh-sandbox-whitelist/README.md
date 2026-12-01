# Sandbox escalation whitelist

Host + Client DSH bundle. When the model proposes a rule for a command, the
plugin shows a prefilled approval card and can save that rule; later
`danger-full-access` commands that match an active rule are auto-approved. When
the model does not propose a rule, the built-in DSH approval card is used
unchanged.

It does **not** change the session preset, does not grant a standing
permission, and ships with **no rules**.

## What it does

For a `pwsh` / `bash` call that asks for `danger-full-access`:

1. the Host remembers the exact command and its `callId`;
2. if an active rule matches, the Host writes the audit record and returns
   `allowed-once` — no approval card;
3. otherwise the Client shows a plugin approval card with the command, a
   match-type selector (`prefix` / `regex`), a pattern field, an optional
   description, and three actions:
   - **Reject**
   - **Allow once**
   - **Add rule & allow** — saves the rule and then allows this call once;
4. every non-`pwsh`/`bash` or non-`danger-full-access` approval keeps the
   built-in card.

The Client registration takes over only for this narrow request shape and only
when the model proposed a rule for the exact command. Every other approval,
including escalations without a proposal, keeps the built-in card.

## Empty whitelist

With no rules, nothing is auto-approved. An escalation without a model proposal
uses the built-in DSH approval card unchanged. The plugin card appears only when
the model has proposed a rule for that exact command. The package's shipped
`config.rules` is still `[]`.

## Install / enable / disable

Install from **Plugins → Add plugin** with the package name:

```text
dsh-sandbox-whitelist
```

or from a terminal:

```text
dsh plugin --profile <profile> add dsh-sandbox-whitelist
```

For local development, install the checked-out directory instead
(`Plugins → Add plugin` with its absolute path, or
`dsh plugin --profile <profile> add <path>`).

Enable the row **Sandbox escalation whitelist** (`sandbox-whitelist`).

Disable the row, or use the plugin manager's `set_plugin` for
`include:sandbox-whitelist` with `enabled: false`. Unloading removes the Host
approval observer, the command bridge, the status tool, and the Client card; the
next escalation uses the built-in prompt.

> Changing `index.js` / `client.js` requires a DSH restart to load a fresh module
> generation. Configuration edits are separate: the card saves through the host
> config editor and may restart the Host plugin while the Client card remains.

## Approval-card UI

The plugin card is shown only when the model proposed a rule for the exact
command. It shows:

- the approval reason, the exact command, and the proposed rule (the Host
  appends `Command: ...` and `Proposed rule: ...` to the presentation copy only
  when a proposal exists; the audit reason is unchanged);
- **Match type**: `Prefix` or `Regular expression` (a custom segmented control
  rather than a native select, so the dark theme does not leave a light
  dropdown);
- **Pattern** and **Description**, taken from the model's proposal and fully
  editable. There is no heuristic suggestion: the plugin never derives a rule
  from the command text;
- **Reject**, **Allow once**, and **Add rule & allow**.

Without a proposal the plugin leaves the request untouched and DSH's built-in
approval card is used.

`Add rule & allow`:

1. sends a user-only `/sandbox-whitelist add <callId>|<type>|<pattern>|<description>`
   command to the Host;
2. the Host validates the rule with the same parser used for config rules
   (bad regex, duplicate id, blanket match, or a pattern that does not match the
   command being approved is refused);
3. the Host appends the rule through the profile config editor;
4. only after the save succeeds does the card answer `allowed-once`.

A failed save leaves the card open with the error, so the call is not allowed.
The add command is a user action; there is no model-facing add tool.

## Model-proposed rules

The model proposes the rule; the plugin never guesses one. It calls the
read-only tool:

```text
sandbox_whitelist_propose
  command      the exact command that will need danger-full-access again
  type         prefix | regex
  pattern      the narrowest matching rule
  description  why this command is allowed
```

The Host validates the proposal with the same rule compiler:

- it must match the exact command;
- blanket rules, invalid regexes, duplicate ids, and prefixes that only cover
  an environment assignment are refused;
- a command already covered by an active rule returns "already covered";
- nothing is saved or executed.

The proposal is held in memory for 10 minutes, keyed by agent and exact command.
When the model then requests `danger-full-access`, the approval card is prefilled
with the proposed type/pattern/description. The user can edit it before clicking
**Add rule & allow**; only that click persists the rule. If the proposal is
missing, rejected, or expired, the plugin leaves the approval untouched and the
built-in DSH card is used.

The tool is guidance, not authority: it cannot grant a persistent permission,
and no code path saves a model proposal without the user's click.

The card uses the host's `--dsw-*` theme tokens, including the dark palette and
`color-scheme`, so its surfaces, inputs, code block, and buttons follow the
active light/dark theme.

## Configure by hand

Rules live in the active profile's patch layer, for example:

```text
%USERPROFILE%\.dsh\profiles\<profile>\cordis.patch.yml
```

or `$env:DSH_PROFILE_DIR\cordis.patch.yml` when DSH sets that variable.

Example:

```yaml
- id: sandbox-whitelist
  config:
    enabled: true
    rules:
      - id: git-commit
        type: prefix
        pattern: 'git commit'
        description: 'The repository pre-commit hook spawns sh.exe; the confined sandbox cannot create its signal pipe.'
```

A matching `id` overrides the shipped `config` **completely**, so keep every
field you still want.

### Rule fields

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Unique identifier used in the status list and audit log. |
| `type` | yes | `prefix` or `regex`. |
| `pattern` | yes | Prefix compared with `command.trimStart().startsWith(pattern)`, or a JavaScript regex without flags. |
| `description` | no | One sentence shown by the status tool. |
| `enabled` | no | Defaults to `true`; `false` keeps it visible but inactive. |

### Blocked rules

A rule is `⛔ BLOCKED` and never approves when its id is duplicated, its type is
unknown, its pattern is empty/whitespace-only or longer than 512 characters, its
regex does not compile, its prefix only covers an environment assignment
(`$env:NAME =` or `NAME=value`), or it matches all of eight deliberately
different probe commands (for example `.*`, `^.*$`, `[\s\S]*`). The status tool
shows the reason, and the Host logs a warning when the rule is loaded.

## Status

When at least one rule (or a config error) exists, the read-only tool
`sandbox_whitelist_status` lists every rule as `ACTIVE`, `DISABLED`, or
`⛔ BLOCKED`, plus the audit path. With no rules the status tool is not
registered; the plugin card still appears when the model proposes a rule.

## Audit

Each auto-approval appends one JSON line to the active profile's
`sandbox-whitelist` directory, by default:

```text
$env:DSH_PROFILE_DIR\sandbox-whitelist\audit.jsonl
```

Without `DSH_PROFILE_DIR`, it falls back to
`%USERPROFILE%\.dsh\profiles\<profile>\sandbox-whitelist\audit.jsonl`.

It contains the time, `callId`, tool, command, model justification, approval
reason, matched rule ids, requested mode, agent/session ids, and working
directory. The command is in the profile, never in a repository file. An audit
write failure falls back to asking; it never approves silently. `auditDir` may
override the directory but must be absolute.

## Security

This bundle can turn an approval prompt into an automatic `allowed-once` for
commands the user has explicitly whitelisted. It never grants a standing
permission, never saves a rule without a user click, and falls back to asking
when a rule is ambiguous, an audit write fails, or the request shape does not
match. See [SECURITY.md](SECURITY.md) for the threat model and how to report a
vulnerability.

## Verification

1. Install with no rules; confirm an escalation without a model proposal shows
   the built-in card and no rule is auto-approved.
2. Have the model propose a rule for a command (or hand-edit the profile patch);
   the next matching escalation shows the prefilled plugin card.
3. A later matching `danger-full-access` call should execute with no card and
   append an audit row with `matchedRuleIds`.
4. A command without a proposal shows the built-in card; the audit must not gain
   a row for it.
5. Try `.*`; the save must be refused and a hand-written dangerous rule must be
   reported as `⛔ BLOCKED`.
6. Disable the row; the next escalation uses the built-in card.

## Limits

- No separate settings page; rules can be added from a model-proposed card,
  hand-edited in the profile patch, and inspected with the status tool. There is
  no manual form without a proposal.
- Only `pwsh` / `bash` and only `danger-full-access` are considered.
- The add action writes one user command record per saved rule; the payload is
  not logged (`recordInput: false`).
- The regex engine is JavaScript's; keep patterns simple and anchored.
- No change to `src/`, `.cursor/rules/`, `AGENTS.md`, or the repository.
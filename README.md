# DSH plugins

A small monorepo of maintained [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) bundles.

[![CI](https://github.com/Raidennnnnn/dsh-plugins/actions/workflows/ci.yml/badge.svg)](https://github.com/Raidennnnnn/dsh-plugins/actions/workflows/ci.yml)

## Plugins

| Directory | Package | What it does |
| --- | --- | --- |
| `dsh-sandbox-whitelist` | `dsh-sandbox-whitelist` (npm) | Adds a rule form to sandbox-escalation approvals and auto-approves matching `danger-full-access` commands. |
| `dsh-retry-message` | `@local/dsh-retry-message` (private) | Rerun or edit-and-rerun any of your own messages in a fresh branch. |
| `dsh-live-tps` | `@local/dsh-live-tps` (private) | Live output speed (tok/s) below the composer. |
| `dsh-at-include` | `@local/dsh-at-include` (private) | Lists dot-prefixed workspace paths in `@file` completion. |

Only `dsh-sandbox-whitelist` is published to npm. The other bundles are private and installed from their directory.

## Install

From the DSH app: **Plugins → Add plugin**, then enter the package name or an absolute directory path.

From a terminal:

```text
dsh plugin --profile <profile> add dsh-sandbox-whitelist
dsh plugin --profile <profile> add <absolute-path-to-bundle>
```

## Development

Each directory is an independent DSH bundle declared by `dsh.bundle.patch` in its `package.json`. The layout is intentionally flat because existing DSH profiles link directly to these directories.

```text
pnpm install
pnpm test
pnpm pack:check
```

`pnpm test` runs the `test` script of every package that has one. `pnpm pack:check` runs `pnpm pack --dry-run` in every package and prints the files that would be published.

## Requirements

- Node.js >= 20
- pnpm 11 (see `packageManager`)
- DSH 0.2.x for the bundle manifests

## Notes

- Plugin configuration and whitelist rules live in the DSH profile, not in this repository.
- Local probe and experimental directories are intentionally ignored and are not part of the published tree.
- Private bundles stay `"private": true`; install them from a directory rather than npm.

## License

MIT
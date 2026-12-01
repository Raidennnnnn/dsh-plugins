# dsh-at-include

让 `@` 文件补全能列出**以点开头的路径**（例如 `.cursor/rules/r-review.mdc` 这类文件）。
只替换 Host 侧的 `fileReferences` provider，前端、终端、斜杠命令都不需要改。

## 为什么需要它

shipped 的 `dsh-file-reference-local` 在"无斜杠的裸模糊查询"这一步有一道可见性过滤：

```js
if (!(query.startsWith('.') || query.includes('/.')))
  return !path.split('/').some((segment) => segment.startsWith('.'));
```

于是 `.cursor/rules/r-review.mdc` 在排序之前就被剔除，输入 `r-review.mdc` 一条都搜不到；
只有先打 `@.` 或写成 `.cursor/rules/` 这样的显式目录路径才能命中。

## 为什么是"替换"而不是"叠加"

Cordis 用 `ctx.reflect.provide`? 不 —— `ctx.reflect.provide(name, value)` 注册服务，
同名第二次注册会直接抛 `service "fileReferences" has been registered at <fiber>`。
所以 `cordis.patch.yml` 先 `disabled: true` 掉 shipped 那一行，再插入本插件：

```yaml
- id: file-reference-local
  disabled: true
- insert:
    - id: at-include-file-reference
      name: '@local/dsh-at-include'
```

`api-session-controller` 的 `SessionFileReferences` 只依赖 `ctx.fileReferences.list(agent, query, signal)`，
不关心实现是谁，因此替换对 Web UI 与终端都是透明的。

## 行为差异

| 场景 | shipped | 本插件 |
|---|---|---|
| 裸查询 `r-review.mdc` | 0 条 | 命中，且同分时排最前 |
| 裸查询 `r-rev` | 20 条，无点目录 | `.cursor/rules/r-review.mdc` 排第一 |
| `@` + 空查询 | 根目录，隐藏项不显示 | 根目录，隐藏项照常显示 |
| `@.cursor/r` | 目录列举 | 相同 |

## 保留了什么

BFS 遍历、`maxEntries` 截断（50000）、固定排除表、`tool/result` 后索引失效并在后台重建、
Session `cwd` 变化时重建索引、目录列举走实时 `readdir`、拒绝越界路径、目录符号链接不跟随——
这些语义与 shipped 实现一致，**只删掉上面那条可见性过滤**。

模型侧指引（`FILE_REFERENCE_PROMPT`）也按原样重新挂载：仅当该 agent 有 `read` 工具时下发，
否则文本为空。不一致会导致"UI 能选、模型不知道怎么读"。

## 怎么改排除表

`index.js` 顶部的 `EXCLUDED_DIRECTORIES`? 不 —— `EXCLUDED_DIRECTORIES` 常量，
按目录 basename 匹配，默认排除 `.git`、`node_modules`、`dist`、`build`、`out`、`coverage`、
`target`、`.next`、`.nuxt`、`.turbo`、`.venv`、`__pycache__` 等构建产物与依赖目录。
它不影响点目录的可见性——那是本插件要去掉的规则。

## 更新与回滚

- 改完 `index.js`：`plugin_manager` → `remove_bundle` → `install_bundle`（link 安装不会热更新已导入模块）。
- 回滚：`remove_bundle @local/dsh-at-include`，shipped provider 自动回来。

## 已知限制

- 索引仍是 5 万条上限、BFS 序截断，超大仓库深处可能未入索引；显式目录路径不受影响。
- 仍不读 `.gitignore`，只认固定排除表。
- profile 级生效：这台机器上所有 Session 的 `@` 行为都会变。
- 首次裸查询需要等一次全量遍历（之后有缓存与后台重建）。
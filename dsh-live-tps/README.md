# dsh-live-tps

在输入框下方（composer dock）加一个**实时输出速度**徽章，显示当前这一步正在流式输出时的 tok/s。

## 为什么要它

shipped 的 `ActivityPill`（`约 12 步 · 28 tok/s` 那个）是**整场会话的累计平均**：

```js
TPS = Σ decodeTokens / (Σ decodeMs / 1000)
```

分子分母都在 `assistant/message`（一步结束）时才累加（`dsh-session-stats` 的 `sessionStats` 投影）。
所以流式过程中它**一动不动**，且被全部历史稀释，只回答"这场对话平均多快"。

本插件回答另一个问题：**现在这一步有多快**。

| | shipped ActivityPill | 本插件 |
|---|---|---|
| 口径 | 全会话累计平均 | 当前流式步的滑动窗口（2 s） |
| 更新时机 | 每步结束跳一次 | 生成中每 200 ms 刷新 |
| 是否含 TTFT | 否 | 否（只算首 token 之后的解码） |
| 数值来源 | provider 上报的精确 token | 按字符估算（前缀 `≈`） |
| 空闲时 | 一直显示 | 隐藏（2 s 无新增即消失） |

两个徽章并存，一个看长期、一个看当下。

## 取值来源

会话快照里正在流式的累积器 `snapshot.legacy.partial.blocks`（`PartialAssistant`），
逐块累计所有**生成出来的 token**：

- `kind: 'text'` → `text`
- `kind: 'reasoning'` → `text`（思考也算输出 token）
- `kind: 'tool-call'` → `argsRaw`（工具参数同样是模型生成的）

provider 只在一步结束时上报精确 usage，因此流式中只能按字符估算：

| 字符 | 权重 | 依据 |
|---|---|---|
| CJK（`U+2E80–U+9FFF`、`U+F900–U+FAFF`、`U+FF00–U+FFEF`） | 0.62 token/字 | 约 1.6 字/token |
| ASCII 空白 | 0.16 | 多为 token 边界的一部分 |
| 其它 ASCII | 0.27 | 约 3.7 字符/token |
| 其它非 ASCII | 0.45 | 拉丁扩展、假名等 |

所以徽章显示 `≈42 tok/s`；精确值仍看 shipped 那个。

## 速度怎么算

- 每次拿到新的字符数记一条 `(时间, 估算 token)` 样本；
- 每 200 ms 取窗口内最早样本与最新样本，`(Δtoken / Δt)` 即速度；
- 样本跨度 < 300 ms 时沿用上一次读数（避免抖动）；
- 1.2 s 没有新样本（步结束、在跑工具、或整轮结束）→ 撤下徽章；
- token 数比上一条小（换步了）→ 清空窗口重算。

## 安装 / 更新 / 卸载

- 安装：`plugin_manager` → `install_bundle`，`target` 传本目录绝对路径：
  `/home/wuhan/dsh-plugins/dsh-live-tps`
- 更新：改完必须 `remove_bundle` → `install_bundle`（link 安装不会热更新已导入的模块）；
  但 **client 侧**改动会被 HMR 按文件 mtime 重新拉取，改 `client.js` 后刷新页面即可。
- 卸载：`remove_bundle @local/dsh-live-tps`。

## 结构

```
package.json        # dsh.bundle.patch + dsh.client（platform: web, inject: ui-conversation）
cordis.patch.yml    # 插入一行 live-tps
index.js            # Host 半边：空 apply（浏览器半边才渲染）
client.js           # 浏览器半边：window.__ModuleLoader__.load({ id, factory })
locale/{en,zh}.json # 插件列表里的标题/描述
icon.svg            # 列表图标
```

`client.js` 直接是**已构建产物**，不需要 tsdown：它注册一个 lazy factory，
`id` 必须等于包名，模块里只 `require('react')`（platform 内置表）。

## 已知限制

- **估算值**：没有逐 token 的上报，只能按字符权重折算；纯代码（大量符号/空白）可能偏差 ±20%。
- 只统计当前这一步；换步或步间跑工具时归零并隐藏——这正是"实时"的代价。
- dock 是 `list` 槽，`id: 'live-tps'`、`order: 2`（排在 shipped 的 `activity`(0)、`usage`(1) 之后）。
- 未走 Client locale 服务：可见文本只有 `≈N tok/s` 与数字，tooltip 为中英双语硬编码。
- 徽章是组件内联样式（跟随主题 CSS 变量），不注入全局样式表，卸载即消失。
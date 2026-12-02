# pi-local-cli

[![tests](https://github.com/ErkundenSie/pi-local-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/ErkundenSie/pi-local-cli/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522-3c873a.svg)](https://nodejs.org)

把本机已安装并登录的 AI 编程 CLI 作为模型接入 [Pi](https://github.com/earendil-works/pi)。

未配置过模式时使用 Pi 工具桥模式；`/lc on` 可全局开启 **官方 CLI 托管模式**：工具、MCP、技能、插件和上下文由官方运行时管理，Pi 负责显示和保存聊天。保存的全局选择会继续用于新对话。

Pi 以子进程方式启动 CLI，并通过 stdio 使用它自己的协议：Codex 走 App Server，其余走 ACP。CLI 使用自己的登录状态直接访问自己的供应商。推理不读取登录令牌，也不代理账号。Claude 配额只来自官方命令。Grok 的最后一道配额回退可能读取它自己的登录文件，但不保存、不记录、不展示令牌。不需要 Magpie 或 Bun。**本地启动 CLI 不等于离线推理。**

[English](./README.md)

## 默认 Pi 工具桥模式的特性

- **真实的模型条目**：`/model` 中出现 `local-cli/<agent>-<model>`，具体型号由 CLI 自己报告。
- **原生流式输出**：回复文本、思考文本和 token 用量随 CLI 产生而实时到达。
- **Pi 工具留在 Pi**：Pi 会话声明的工具通过本机 MCP 暴露给 CLI。CLI 原生调用，Pi 在自己的工具循环中执行一次，沿用 Pi 的权限、钩子和结果渲染。
- **复用会话，不重复历史**：模型、思考级别、工具清单和历史前缀都一致时复用原生会话；否则在新会话中重放历史。
- **Antigravity 跨重启恢复**：已完成的 `agy` 会话可在 Pi 或 CLI 重启后继续，只发送新增消息。
- **分项统计**：上下文占用、最近一次推理用量和整轮累计分开显示，不混为一谈。
- **失败不重复执行**：无法再送达的工具结果会明确报错，绝不自动重放。

## 支持的 CLI

| CLI | 启动方式 | 准备 |
|---|---|---|
| OpenAI Codex | `codex app-server --listen stdio://` | 安装 Codex，执行 `codex login` |
| Claude Code | `claude-agent-acp` 包装现有的 `claude` | 安装原生 Claude Code，再 `npm install -g @agentclientprotocol/claude-agent-acp` |
| Google Antigravity CLI | `agy acp` | 安装 Antigravity CLI，并用 `agy` 登录 |
| Grok Build | `grok agent --no-leader stdio` | 安装 Grok Build，执行 `grok login` |

检测到可执行文件不代表登录可用，运行 `/local-cli doctor` 查看当前状态。

## 要求

- Node.js 22 或更高版本。
- 支持原生 provider 注册、自定义 `fetch` 和消息流的 Pi（当前已验证 Pi 1.7.0）。
- 至少一个已在终端登录的受支持 CLI。

## 安装

```bash
pi install git:github.com/ErkundenSie/pi-local-cli
```

从本地检出安装：

```bash
git clone https://github.com/ErkundenSie/pi-local-cli
cd pi-local-cli
npm ci
pi install .
```

只在一次会话中试用：

```bash
pi -e /absolute/path/to/pi-local-cli/index.mjs
```

运行 `/local-cli doctor` 查看检测结果，用 `/model` 选择 `local-cli/*` 模型。输入 `/lc` 或 `/local-cli` 会弹出模式选择菜单；输入命令参数时也有补全提示。

### 在 Pi Web 中使用

重启 Pi Web 服务，打开 **设置 → 模型 → Local CLI**（无需 API Key），点击 **刷新模型目录**，打开需要的模型并 **保存**。已有 `enabledModels` 白名单不会自动加入新模型。

列表中的 `Antigravity (agy)` 和 `xAI (Grok/X subscription)` 是独立 provider，不是本插件的 `Local CLI`。

选择 Local CLI 模型后，在聊天框输入 `/lc` 点选全局模式，或直接输入 `/lc on`。底部的 `Local CLI · official tools` 表示官方模式，`Local CLI · Pi tools` 表示 Pi 工具桥模式。更新插件后执行 `/reload`；如果 Pi Web 仍保留旧命令或模型目录，重启服务并刷新网页。

## 模型命名

```
local-cli/<agent>-<原生模型 ID>    例：local-cli/codex-gpt-6.2-sol
local-cli/<agent>-default          由 CLI 决定使用哪个模型
```

模型发现走与聊天相同的协议，不需要额外登录或 API Key。CLI 不报告目录时只出现 `-default` 条目。

## 命令

`/lc` 是 `/local-cli` 的完整别名，所有参数和作用域相同。例如 `/lc on`、`/local-cli on`、`/local-cli mode official` 都是全局开启；`/lc off`、`/local-cli off`、`/local-cli mode pi` 都是全局关闭。`/lc session on` 与 `/local-cli session on` 都只影响当前对话。

| 命令 | 作用 |
|---|---|
| `/lc` 或 `/local-cli` | 打开全局模式选择菜单，显示全局及当前模式；无交互界面时显示帮助 |
| `/lc on` | 全局官方模式：使用官方工具、MCP、技能和插件 |
| `/lc off` | 全局 Pi 模式：使用 Pi 工具 |
| `/lc session on` 或 `/lc session off` | 仅为当前对话选择官方或 Pi 模式 |
| `/lc session` | 打开当前对话的模式菜单，也可选择恢复跟随全局 |
| `/lc session default` | 当前对话恢复跟随全局 |
| `/lc handoff` 或 `/lc handoff on\|off` | 开启或关闭官方模式自动交接 Pi 上文（默认开启） |
| `/lc help` | 查看短命令及帮助；`/lc` 是 `/local-cli` 的完整别名 |
| `/local-cli mode official\|pi` | 全局切换执行模式，等同于 `/lc on\|off` |
| `/local-cli stop` | 停止原生任务，也支持正常停止信号 |
| `/local-cli new` | 下次输入开启新的原生会话，保留 Pi 历史 |
| `/local-cli send <输入>` | 提交原文，绕过 Pi 命令、技能和模板展开 |
| `/local-cli status` | 当前会话上一轮正在做什么 |
| `/local-cli doctor` | 可执行文件、目录来源、Antigravity 主目录、桥接、恢复设置和最近一轮状态 |
| `/local-cli doctor probe` | 立即查询目录（不推理，不修改启用列表） |
| `/local-cli usage` | Pi 上下文预算、CLI 上报的上下文、Token 用量及官方配额 |

## 配置

官方模式下，模型和思考深度仍可在 Pi 中选择，从下一轮原生任务生效。具体思考档位须由官方 CLI 支持；Pi 的 `off` 表示恢复官方默认，并不保证关闭模型本身的推理。设置中的上下文窗口只调整 Pi 的统计预算，不会扩大官方模型的实际上限；`/local-cli usage` 会分开显示官方返回的上下文、用量和额度，缺失数据会标明未报告。

在 Pi Web 聊天中使用 `/lc on`、`/lc off` 切换全局模式；`/lc session on|off` 只影响当前对话，`/lc session default` 清除单独设置。模式只影响 Local CLI 模型。全局变化会同步到已打开的对话；正在执行的任务在本轮结束后切换。

默认可执行文件从 `PATH`、常见安装目录以及 Windows 上的 Codex Desktop 包中查找。需要固定路径时，把 `.local-agents.example.json` 复制为 `index.mjs` 同目录下的 `.local-agents.json`：

```json
{
  "executables": {
    "antigravity": "C:/Users/you/AppData/Local/agy/bin/agy.exe"
  }
}
```

只保留需要的条目。Windows 优先使用 `.exe`，也接受标准 npm `.cmd`（解析到其 JavaScript 入口，不经过 `cmd.exe`），并支持前置参数：

```json
{ "path": "D:/Tools/node.exe", "args": ["D:/Tools/cli-entry.mjs"] }
```

Claude Code 本体必须是原生可执行文件；只有 ACP 适配器可以是 npm shim。

| 环境变量 | 作用 |
|---|---|
| `PI_LOCAL_CLI_CONFIG` | 指定其他可执行文件配置的绝对路径 |
| `PI_LOCAL_CLI_MODE=official` | 未保存全局选择时，默认使用官方模式；`/lc off` 保存的全局选择优先于此变量 |
| `PI_LOCAL_CLI_HANDOFF=0` | 未保存全局交接选择时，默认关闭官方模式自动带入 Pi 上文；`/lc handoff on` 保存的选择优先 |
| `PI_LOCAL_CLI_AGY_HOME` | 仅供 Antigravity 使用的已存在主目录绝对路径；默认继承 Pi 的主目录 |
| `PI_LOCAL_CLI_AGY_RESUME=0` | 仅在 Pi 工具桥模式中关闭 Antigravity 磁盘恢复点；不控制官方模式的原生会话恢复 |

可执行文件配置属于插件使用者，不会从当前项目读取覆盖。只配置你信任的二进制和脚本，它们以你的身份运行。

### Pi Web 与 CLI 的登录目录

Pi Web 服务的主目录可能与 SSH 终端不同。能找到 `agy` 不代表能使用同一份登录：例如 `HOME=/var/lib/pi-web` 的服务无法使用 `/root` 下的登录。运行 `/local-cli doctor probe` 可以检查模型目录，并查看实际使用的 Antigravity 主目录。

可以用服务的系统用户执行 `HOME=/var/lib/pi-web agy` 重新登录，也可以在插件启动环境中显式指定已有登录的主目录：

```ini
# systemd 服务覆盖配置，放在 [Service] 下
Environment=PI_LOCAL_CLI_AGY_HOME=/root
```

请换成你自己的已登录目录；只有服务本来就能访问 `/root` 时才适用此例。修改 systemd 覆盖配置后，执行 `systemctl daemon-reload`、重启 Pi Web，再刷新 **Local CLI** 的模型目录。只在 SSH 终端设置变量不会改变已运行的服务。

此设置统一用于模型扫描、对话和配额查询，仅修改 Antigravity 子进程的 `HOME`（Windows 下同时修改 `USERPROFILE`、`APPDATA`、`LOCALAPPDATA`）。显式设置的 `XDG_CONFIG_HOME`、`GEMINI_CLI_HOME` 仍然生效，doctor 会一并显示。插件不复制凭据、不切换系统用户，也不会自动搜索其他用户的登录目录。

## 官方 CLI 托管模式

先选择 **Local CLI** 下的模型，再执行：

```text
/lc on
```

用 `/lc off` 全局关闭，或 `/lc on` 全局开启。长命令 `/local-cli mode official|pi` 和 `/local-cli official on|off` 也作用于全局。仅当前对话需要例外时，用 `/lc session on|off`；用 `/lc session default` 恢复跟随全局。

全局选择保存在 `<agentDir>/local-cli/mode.json`，通常是 `~/.pi/agent/local-cli/mode.json`，同一 Pi 用户目录下的所有项目、会话和进程共用，重启后保留。优先级是：显式的 `session` 设置 > 保存的全局选择 > 启动参数或 `PI_LOCAL_CLI_MODE=official` > Pi 默认模式。首次全局切换后，旧版 `/lc on|off` 留在聊天里的模式记录不再单独固定该对话。

- **原生执行**：官方程序在真实项目目录运行，沿用自己的配置。插件不关闭它的工具、MCP、技能、插件或 hooks，不注入 Pi MCP 工具桥，也不强改沙箱和审批策略。不经过 Chat Completions 适配器。
- **Pi 负责界面和记录**：默认不转发 Pi 展开的技能、系统提示、工具定义和原始工具结果；正常连续对话时只把新输入的原文和图片送到官方 App Server/ACP。跨模型/跨 CLI 切入或切回官方模式时，若存在官方会话尚未看到的 Pi 历史且未关闭 `/lc handoff`，插件会自动在本次消息前附带一段结构化 `<handoff_context>` 上下文交接块（Pi 自身仍只保存原始用户输入）。原生文本和思考通过 Pi 消息事件显示，保存为普通用户/助手 JSONL 消息。原生工具进度、用量和会话 ID 作为元数据保留。此时 Pi 工具暂停参与，退出模式或切换其他 Provider 后恢复。
- **原生交互**：官方审批、提问和 MCP 表单转交给用户处理，不自动同意；没有交互界面时拒绝授权。MCP 浏览器步骤由用户自己完成。
- **原生历史与上下文交接**：同一官方 CLI 内连续对话直接复用原生会话，不重复发送历史。Codex 恢复持久化 Thread；ACP 只在声明支持时使用 `session/resume` 或 `session/load`。从其他模型或 Pi 模式首次切入官方模式、切换到另一个官方 CLI，或在 Pi 中切回历史分支（`/tree`）时，会自动带入当前分支的 Pi 上文（复用 Pi 压缩摘要、近期完整问答及只读会话路径）；若中途切去其他模型聊了几轮再切回同一个官方 CLI，则只增量补发漏掉的轮次。不支持/拒绝恢复、程序或登录目录变化、任务中断结果不明时，不重放任务；`/local-cli new` 会显式开启干净的新原生会话，不带入重置前的旧历史。可用 `/lc handoff off` 或 `PI_LOCAL_CLI_HANDOFF=0` 关闭自动交接。同一 CLI 内切换模型使用其原生模型选择。

用 `/local-cli status` 查看原生会话，`/local-cli usage` 查看原生报告的用量。部分斜杠命令会先被 Pi 接管，可用 `/local-cli send <原始输入>` 绕过 Pi 命令、技能和模板展开。原生命令能否执行取决于 CLI 协议支持，不等于复制官方桌面/TUI 的全部功能。此模式禁用 Pi 摘要、模型测试等后台推理，避免启动额外的原生任务。

其他 Pi 扩展仍可作为宿主界面的一部分加载，但其任务工具和注入上下文不参与官方运行时。此开关不影响其他模型 Provider。

### 官方模式的上下文与记录

- **上下文和压缩**：由官方 CLI 管理。Pi Web 的上下文百分比及窗口设置仍属于 Pi 统计，不能当作官方会话的精确占用率，也不会扩大官方模型的上限。插件会取消 Pi 的手动和自动压缩，网页“压缩”按钮目前不会转接到官方压缩；原生命令及自动压缩能力取决于对应 CLI 的协议。
- **模型与思考深度**：Pi 中的选择从下一轮官方任务生效，正在执行的一轮保持原设置。思考档位必须由官方 CLI 支持；Pi 的 `off` 表示恢复官方默认，官方默认仍可能进行推理。
- **用量**：`/lc usage` 分开显示 Pi 预算、官方报告的上下文、Token 用量及配额；未报告的数据会明确标注。官方模式已完成轮次的用量随 Pi 会话元数据保存，Pi 工具桥模式的用量仅保留在进程内存中。
- **两份记录**：Pi 保存普通聊天记录及原生会话 ID，Codex 保存自己的持久化 Thread；其他 CLI 的持久化、恢复及官方界面可见性取决于各自协议。记录保存在实际运行 Pi/CLI 的机器及各自用户目录中；例如 Pi Web 在服务器运行时，原生记录也在服务器上。
- **继续聊天与切换模型**：在原来的 Pi 对话中续聊会使用已保存的原生会话 ID，在支持且状态正常时恢复官方会话。从其他官方入口新增的消息不会自动补回 Pi；而在 Pi 内从其他模型/CLI 切入或切回官方模式时，默认会通过 `<handoff_context>` 自动交接未同步的 Pi 文本问答与摘要（不含底层思维链或大段原始工具输出），可用 `/lc handoff off` 关闭。

## Pi 工具桥模式的设计原则

CLI 只作为大脑。Pi 保留手脚架：对话状态、工具、权限、钩子和结果渲染。插件不调用 CLI 自带的文件、命令或网页工具，也不保存 CLI 的登录状态。

```mermaid
flowchart LR
  Pi["Pi<br/>会话、工具、权限"]
  Adapter["进程内适配层"]
  CLI["本地 CLI<br/>只负责推理"]
  Vendor["供应商 API"]
  Pi -->|聊天请求| Adapter
  Adapter -->|stdio 协议| CLI
  CLI -->|模型调用| Vendor
  CLI -->|工具请求| Adapter
  Adapter -->|Pi 执行一次| Pi
```

| 职责 | 归属 |
|---|---|
| 模型推理与供应商登录 | 本机已安装的 CLI |
| 工具、权限、钩子和渲染 | Pi |
| 协议转换与挂起工具的结果交回 | 本插件 |
| CLI 自带的文件、命令和网页工具 | 关闭或拒绝 |

一次工具调用不会离开 Pi 的循环：

```mermaid
sequenceDiagram
  participant Pi
  participant Adapter as 适配层
  participant CLI
  Pi->>Adapter: Chat Completions 请求
  Adapter->>CLI: 通过 stdio 发送提示
  CLI-->>Adapter: 工具调用
  Note over CLI: 原生轮次挂起
  Adapter-->>Pi: tool_calls
  Pi->>Pi: 执行一次工具
  Pi->>Adapter: 工具结果
  Adapter->>CLI: 交回同一个挂起的调用
  CLI-->>Adapter: 回复文本
  Adapter-->>Pi: 完成
```

如果挂起的调用已经丢失，结果不会再次发送。后续消息会开启新轮次，而不是重放可能已经执行过的操作。

## Pi 工具桥的工作原理

```
Pi  ──Chat Completions──▶  进程内适配层  ──stdio JSON-RPC──▶  codex app-server / agy acp / grok agent / claude-agent-acp
 ▲                                                                          │
 └──────────────── Pi 工具桥（本机回环 MCP，随机端口 + 令牌）◀───────────────┘
```

- Chat Completions 在进程内适配，没有 HTTP 端点，也没有监听聊天流量。
- 唯一的监听器是按需启动的本机回环 MCP 桥：绑定 `127.0.0.1`、随机端口、按会话发放令牌。CLI 自己启动连接它的 stdio shim。
- CLI 调用 Pi 工具时原生轮次会挂起；Pi 在自己的工具循环中执行，再把结果交回同一个挂起的调用。
- 每个 CLI 在自己的临时目录中启动，内置工具受限；插件无法回答的审批请求一律拒绝。

### 超时

每个原生轮次最多推理 5 分钟，只统计 CLI 正在生成的时间。等待 Pi 工具时暂停该预算，并有独立的 10 分钟上限，同时仍受 CLI 自身更短的限制约束。用 `/local-cli status` 可查看轮次是否正在运行或等待；桥接故障仍会弹出通知。

如果结果无法再送达——桥断开、等待过期、轮次取消——请求会失败而不是静默重放。继续聊天前，先检查对话中已经产生的工具输出。

### Antigravity 恢复点

每轮正常完成后，原生进程保留供复用，并在 `<agentDir>/local-cli/agy-checkpoints`（通常是 `~/.pi/agent/local-cli/agy-checkpoints`，权限 0600）写入恢复点。恢复点只包含原生会话 ID、模型、时间与历史/工具指纹，不保存消息、工具输出、图片或令牌。

重启后只有在以下条件全部满足时才恢复：上一轮正常完成、原宿主进程已退出或已释放租约、模型与设置、工具清单、历史前缀全部匹配。推进原生历史前会先使旧恢复点失效，因此半途中断的轮次无法被恢复。恢复点 6 小时后过期。切换分支、压缩历史、升级 CLI 或恢复被拒时，退回使用 Pi 已保存历史的新会话。挂起中的工具调用永不恢复。

在 Pi 工具桥模式中，Codex 只保留进程内线程：`ephemeral: true` 的线程没有磁盘 rollout，重启 App Server 后 `thread/resume` 在设计上不可用（已在 App Server 0.171.0 验证）。Grok 和 Claude Code 暂不使用磁盘恢复点。官方模式使用前文所述的原生会话恢复，不采用这套工具桥恢复点规则。

## 行为说明

- 向 Pi 注册的上下文窗口按模型区分：
  - **Antigravity CLI：** Gemini 4 Neon 按 [Antigravity 官方文档](https://antigravity.google/docs/models#gemini-4-neon)采用 512,000 tokens，即使本机面板显示更高；Gemini 4 Carbon、Argon、Hydrogen、Gemini 3.8 Flash 和 Claude Opus/Sonnet 5.5 按 Antigravity CLI 的 [`/context` 面板](https://antigravity.google/docs/cli/commands/context)采用 1,000,000。GPT-OSS 120B 使用 131,072。[Orchestrator](https://antigravity.google/docs/models#orchestrator) 取规划模型与 Hydrogen 执行模型中较小的窗口：Carbon/Argon 为 1,000,000，Neon 为 512,000，即使本机面板三项都显示 1M。
  - **Codex / Grok Build：** 优先按型号从各自本地的 `models_cache.json` 读取 `context_window`，不采用 Codex 可选的 `max_context_window` 或 [Grok API 的上限](https://docs.x.ai/developers/pricing)替代 CLI 的值。对于已发现但缓存未提供窗口的 Codex 模型，GPT‑6.1 Sol/Terra 使用 500,000，GPT‑6 Sol/Luna 使用 272,000。
  - **Claude Code：** 明确选中的 Opus/Sonnet/Haiku 5.5 使用 [原生 1M 窗口](https://code.claude.com/docs/en/model-config#extended-context)；启动环境设了 `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` 时使用 200,000。
  - 每个 `CLI default` 别名使用该 CLI 已发现模型中最小的窗口。没有发现任何模型时回退到 128,000；已发现但窗口未知的模型也按 128,000 参与计算。以上数值用于 Pi 的上下文显示和压缩判断，不会改变 CLI 或供应商的实际限制。
- **单次请求的最大输出：** 所有模型（包括 `CLI default` 别名）向 Pi 注册的 `maxTokens` 都是 16,384 tokens。这是模型元数据，不是插件强制执行的输出上限：桥接层不会把 `max_tokens` 转发给原生 CLI，实际输出限制由 CLI 和供应商决定。
- 只有 CLI 声明支持时才会转发图片。序列化请求（历史、内联图片与工具）上限 64 MiB；实际发给 CLI 的文本记录上限 32 MiB。这些是字节限制，与模型的 token 窗口独立。超限返回 HTTP 413，让 Pi 可以尝试压缩。
- Codex 在本插件下以只读、免审批、临时线程运行。其他 CLI 保留自己的配置；调用方工具集之外的原生工具会被拒绝。
- **这不是通用 OS 沙箱。** 模型仍可请求 Pi 会话已启用的工具，最终由 Pi 决定如何执行。
- MCP 桥面向单用户开发机：同一用户身份运行的其他进程可以从 CLI 配置中读到按会话令牌。
- 订阅额度与账单由各 CLI 供应商管理。Grok Build 返回 `HTTP 402` 时请检查该账号余额，这与模型发现、Pi API Key 或会话恢复无关。
- `/local-cli usage` 分开显示 Pi 的上下文预算和 CLI 上报的窗口及占用。CLI 没上报时会明确标注，估算值另列。CLI 上报值不会改变 Pi 的压缩预算。统计只保存在当前会话内存中。

## 故障排查

| 现象 | 检查 |
|---|---|
| `/model` 中缺少某个 CLI | `/local-cli doctor`，再试 `doctor probe`；需要时在 `.local-agents.json` 固定路径 |
| 只出现 `-default` 模型 | 在 Pi Web 刷新目录或运行 `/local-cli doctor probe`；CLI 可能未登录 |
| SSH 中 `agy models` 正常，Pi Web 却扫描不到模型 | 比较 doctor 显示的 Antigravity 主目录与终端主目录；用服务用户登录，或在服务环境设置 `PI_LOCAL_CLI_AGY_HOME` |
| Antigravity 模型没有思考级别 | 目录回退到 `agy models`，模型集合可用但可能不包含思考级别 |
| 工具执行时轮次卡住 | `/local-cli status`；等待有上限，桥断开会被报告而不是重试 |
| Pi 工具桥模式中 Antigravity 从不恢复 | 要求上一轮已完成、历史前缀匹配、恢复点未超过 6 小时 |
| 新对话没有使用期望的模式 | 用 `/lc help` 查看全局及当前设置；`/lc on` 全局开启，`/lc session default` 清除当前对话的例外设置；确认选择的是 Local CLI 模型 |
| 更新后没有 `/lc` 或仍显示旧提示 | 执行 `/reload`；Pi Web 必要时重启服务并刷新网页，检查更新的是服务使用的 Pi 用户目录 |
| 官方模式下点击“压缩”未生效 | Pi 压缩会被取消；用 `/lc usage` 查看官方报告，不把 Pi 的上下文百分比当作官方精确占用率 |

## 开发

```bash
npm ci
npm test          # 模拟 Codex App Server 和 ACP，不消耗账号额度
npm run doctor    # 列出检测到的可执行文件
```

针对已安装的 Pi SDK 检查官方托管模式（模拟原生代理，不调用供应商、不消耗额度）：

```bash
node scripts/check-official-pi.mjs /absolute/path/to/pi-coding-agent
```

此检查通过真实 Pi SDK 验证全局开关跨会话同步、单对话设置及恢复跟随全局、运行中延后切换模式、项目内原生工具、原始技能输入、普通 Pi JSONL 聊天落盘和原生会话恢复。

测试覆盖流式输出、用量、工具往返、取消、桥与进程丢失、恢复点租约、恢复匹配和模型发现。以下脚本会使用真实 CLI 或真实 Pi Web，消耗真实额度：

```bash
node scripts/smoke-agy-pi-web.mjs <pi-web-install-path>          # 模拟 ACP
node scripts/smoke-agy-pi-web.mjs <pi-web-install-path> --live   # 真实 agy
node scripts/benchmark-agy.mjs 2 [--cold-resume]                 # 回复延迟
node scripts/probe-codex-resume.mjs [codex-model-id]             # 临时线程恢复探测
```

代码结构：

| 路径 | 作用 |
|---|---|
| `index.mjs` | Pi 入口：注册 provider、命令和状态上报 |
| `lib/official-mode.mjs`、`lib/official-stream.mjs` | 模式开关、原文捕获、消息显示和落盘 |
| `lib/mode-settings.mjs`、`lib/command-help.mjs` | 全局模式持久化与跨进程同步、短命令帮助和参数补全 |
| `lib/official-runner.mjs`、`lib/official-interaction.mjs` | 完整原生回合、恢复、取消和原生交互 |
| `lib/provider.mjs` | 轮次生命周期：模型路由、挂起、复用与恢复 |
| `lib/model-discovery.mjs`、`lib/catalog.mjs` | 可执行文件探测与目录发现 |
| `lib/history.mjs` | 历史/工具指纹、前缀匹配与续接提示 |
| `lib/session.mjs`、`lib/session/*` | Codex App Server 与 ACP 适配器，共用传输层 |
| `lib/tool-bridge.mjs`、`lib/mcp-stdio.mjs`、`lib/bridge-server.mjs` | 本机回环 MCP 工具桥 |
| `lib/checkpoints.mjs` | Antigravity 恢复点存储与租约 |

## 致谢

协议处理与 MCP 工具桥设计移植自 [ErkundenSie/magpie-local-agents](https://github.com/ErkundenSie/magpie-local-agents)（MIT）。上游的 Magpie 页面插件、网关和订阅额度界面未包含在内。

## 许可证

[MIT](./LICENSE)

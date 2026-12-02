# pi-local-cli

[![tests](https://github.com/ErkundenSie/pi-local-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/ErkundenSie/pi-local-cli/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522-3c873a.svg)](https://nodejs.org)
[![pi-package](https://img.shields.io/badge/pi-package-7c3aed.svg)](https://pi.dev/packages)

Use the AI coding CLIs you already have installed and signed in to as models inside [Pi](https://github.com/earendil-works/pi).

An unconfigured install starts in Pi tool-gateway mode. `/lc on` globally enables **official CLI mode**, where the official runtime owns tools, MCP, skills, plugins and context while Pi displays and saves the conversation. The saved global choice carries over to new chats.

Pi starts each CLI as a child process and speaks its native protocol over stdio — Codex App Server for Codex, ACP for the rest. The CLI keeps its own login and talks to its own vendor. Inference never reads credentials or proxies an account. Claude quota comes only from the official CLI command. Grok's last quota fallback may read its own login file, but it does not store, log, or show the token. No Magpie or Bun runtime is required. **Running a CLI locally is not the same as running a model offline.**

[中文说明](./README.zh-CN.md)

## Features of the default Pi tool gateway

- **Real model picker entries.** `/model` lists each CLI as `local-cli/<agent>-<model>`, with native model IDs discovered from the CLI itself.
- **Native streaming.** Assistant text, reasoning text and token usage stream through as the CLI produces them.
- **Pi tools stay in Pi.** Tools declared by the Pi session are exposed to the CLI as a local MCP server. The CLI calls them natively; Pi executes each call once with its own permissions, hooks and result rendering.
- **Session reuse, not repeated history.** A live native session is reused while the model, thinking level, tool set and history prefix all match. Anything else replays the history in a fresh session.
- **Antigravity resume across restarts.** A completed `agy` session can be picked up after Pi or the CLI restarts, sending only the new messages.
- **Honest accounting.** Context occupancy, last-inference usage and whole-turn totals are reported separately instead of being conflated.
- **Failures that do not duplicate work.** A tool result that can no longer be delivered is reported, never replayed.

## Supported CLIs

| Agent | Launched as | Preparation |
|---|---|---|
| OpenAI Codex | `codex app-server --listen stdio://` | Install Codex and sign in with `codex login` |
| Claude Code | `claude-agent-acp` wrapping your `claude` | Install native Claude Code, then `npm install -g @agentclientprotocol/claude-agent-acp` |
| Google Antigravity CLI | `agy acp` | Install Antigravity CLI and sign in with `agy` |
| Grok Build | `grok agent --no-leader stdio` | Install Grok Build and run `grok login` |

A detected executable is not proof of a working sign-in; run `/local-cli doctor` for the current state.

## Requirements

- Node.js 22 or newer.
- A Pi build with native provider registration, custom `fetch` and message streams (currently verified with Pi 1.7.0).
- At least one supported CLI, signed in from your own terminal.

## Install

```bash
pi install git:github.com/ErkundenSie/pi-local-cli
```

From a local checkout:

```bash
git clone https://github.com/ErkundenSie/pi-local-cli
cd pi-local-cli
npm ci
pi install .
```

Try it for one session without installing:

```bash
pi -e /absolute/path/to/pi-local-cli/index.mjs
```

Run `/local-cli doctor` to see what was detected, and `/model` to pick a `local-cli/*` entry. `/lc` or `/local-cli` opens the mode chooser; command arguments also have completion hints.

### In Pi Web

Restart the Pi Web server, open **Settings → Models → Local CLI** (no API key is needed), click **Refresh model catalog**, enable the models you want and **Save**. New models are not added to an existing `enabledModels` allow-list automatically.

`Antigravity (agy)` and `xAI (Grok/X subscription)` in that list are separate providers, not this extension's `Local CLI`.

After selecting a Local CLI model, run `/lc` in the chat to choose the global mode, or enter `/lc on`. The footer shows `Local CLI · official tools` for official mode and `Local CLI · Pi tools` for the Pi tool gateway. Run `/reload` after updating the extension; if Pi Web still has old commands or model catalogs, restart the service and refresh the page.

## Model names

```
local-cli/<agent>-<native model id>   e.g. local-cli/codex-gpt-6.2-sol
local-cli/<agent>-default             let the CLI pick its own model
```

Model discovery runs through the same protocol Pi uses for chat, so no extra login or API key is involved. When a CLI reports no catalog, only its `-default` entry appears.

## Commands

`/lc` is a full alias of `/local-cli`: every argument and scope is identical. `/lc on`, `/local-cli on` and `/local-cli mode official` all enable the global mode; `/lc off`, `/local-cli off` and `/local-cli mode pi` all disable it globally. `/lc session on` and `/local-cli session on` both affect only the current chat.

| Command | Purpose |
|---|---|
| `/lc` or `/local-cli` | Choose the global mode and see global/current modes; print help without an interactive UI |
| `/lc on` | Global Official mode: native tools, MCP, skills and plugins |
| `/lc off` | Global Pi mode: Pi tools |
| `/lc session on` or `/lc session off` | Override the mode for this chat only |
| `/lc session` | Open this chat's mode menu, including the option to follow the global mode |
| `/lc session default` | Make this chat follow the global mode again |
| `/lc handoff` or `/lc handoff on\|off` | Toggle automatic Pi context handoff into official mode (on by default) |
| `/lc help` | Short commands and help; `/lc` is a full alias of `/local-cli` |
| `/local-cli mode official\|pi` | Switch the global mode, equivalent to `/lc on\|off` |
| `/local-cli stop` | Cancel the native turn (the normal stop signal also works) |
| `/local-cli new` | Start a fresh native session on the next input; keep Pi history |
| `/local-cli send <input>` | Send raw input without Pi command/skill/template expansion |
| `/local-cli status` | What the current session's last turn is doing |
| `/local-cli doctor` | Executables, catalog source, Antigravity home, bridge, resume setting, and last turn |
| `/local-cli doctor probe` | Query catalogs now (no inference, does not change enabled models) |
| `/local-cli usage` | Pi context budget, CLI-reported context, token usage, and official CLI quota |

## Configuration

Model and thinking picks remain available in official mode and apply to the next native turn. Reasoning levels must be supported by the official CLI; Pi's `off` restores the native default, which may still use reasoning. Context-window overrides change Pi's display budget, not the model's actual limit. `/local-cli usage` separately labels native context, token usage and quota, including reports that are unavailable.

Pi Web chats can use `/lc on` and `/lc off` to change the global mode. `/lc session on|off` overrides only the current chat; `/lc session default` clears that override. Modes apply only to Local CLI models. Global changes synchronize across open chats; a running task switches only after its current turn finishes.

Executables are resolved from `PATH`, common install locations, and the Codex Desktop bundle on Windows. To pin a path, copy `.local-agents.example.json` to `.local-agents.json` next to `index.mjs`:

```json
{
  "executables": {
    "antigravity": "C:/Users/you/AppData/Local/agy/bin/agy.exe"
  }
}
```

Keep only the entries you need. Windows prefers `.exe`, also accepts a standard npm `.cmd` shim (resolved to its JavaScript entry point, never through `cmd.exe`), and supports prefix arguments:

```json
{ "path": "D:/Tools/node.exe", "args": ["D:/Tools/cli-entry.mjs"] }
```

Claude Code itself must be a native executable; only the ACP adapter may be an npm shim.

| Environment variable | Effect |
|---|---|
| `PI_LOCAL_CLI_CONFIG` | Absolute path to an alternative executable config |
| `PI_LOCAL_CLI_MODE=official` | Default to official mode when no global choice is saved; a choice saved by `/lc off` takes precedence |
| `PI_LOCAL_CLI_HANDOFF=0` | Disable automatic official-mode context handoff when no global choice is saved; `/lc handoff on` takes precedence |
| `PI_LOCAL_CLI_AGY_HOME` | Existing absolute home directory for Antigravity only; defaults to Pi's home |
| `PI_LOCAL_CLI_AGY_RESUME=0` | Disable Antigravity disk checkpoints in the Pi tool gateway only; does not control official-mode native recovery |

The executable config belongs to the extension user. It is never read from the project being worked on: only configure binaries and scripts you trust, because they run as you.

### Pi Web and CLI login directories

Pi Web services can have a different home directory from your SSH terminal. Finding `agy` does not mean it can see the same login: for example, a service with `HOME=/var/lib/pi-web` will not use a login under `/root`. Run `/local-cli doctor probe` to check the catalog and see the Antigravity home in use.

Either sign in by running `HOME=/var/lib/pi-web agy` as the service's OS user, or explicitly select an existing signed-in home for the plugin:

```ini
# systemd service override, under [Service]
Environment=PI_LOCAL_CLI_AGY_HOME=/root
```

Use your own signed-in home; `/root` is suitable only for a service that can already access it. After editing a systemd override, run `systemctl daemon-reload`, restart Pi Web, and refresh **Local CLI**'s model catalog. Setting this variable in an SSH terminal alone does not change an existing service.

The override applies to model discovery, chat and quota checks. It changes only the Antigravity child process's `HOME` (and `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` on Windows). Explicit `XDG_CONFIG_HOME` and `GEMINI_CLI_HOME` settings remain in effect and are shown by doctor. It does not copy credentials, change the OS user, or automatically search other users' login directories.

## Official CLI mode

Select a **Local CLI** model, then run:

```text
/lc on
```

Use `/lc off` to turn it off globally, or `/lc on` to enable it globally. The long forms `/local-cli mode official|pi` and `/local-cli official on|off` are global too. Use `/lc session on|off` for a chat-specific exception and `/lc session default` to follow the global mode again.

The global choice is stored in `<agentDir>/local-cli/mode.json` (usually `~/.pi/agent/local-cli/mode.json`) and shared across projects, sessions and processes using the same Pi agent directory, including after a restart. Precedence: explicit session override > persisted global choice > startup flag or `PI_LOCAL_CLI_MODE=official` > Pi mode. After the first global selection, old on/off entries in chat history no longer pin that chat individually.

- **Native execution:** the official executable runs in the real project directory with its own configuration. The plugin does not disable its tools, MCP, skills, plugins or hooks, inject a Pi MCP bridge, or override its sandbox/approval policy. It bypasses the Chat Completions adapter.
- **Pi is the display and transcript:** Pi's expanded skills, system prompt, tool schemas and raw tool outputs are never forwarded. Continuous turns in the same official CLI send only new raw user input/images to App Server/ACP. When switching from another model/CLI into or back to official mode with unseen Pi history (and `/lc handoff` enabled), the extension prepends a bounded `<handoff_context>` summary/recent-turns block to that turn while Pi still records only the original user message. Native text and thinking use Pi message events, producing normal user/assistant JSONL records. Native tool progress, usage and session IDs are kept as metadata. Pi tools are inactive for this selection and restored when you switch back or choose another provider.
- **Native interaction:** approval requests, questions and MCP forms are shown to the user, never automatically accepted. Without an interactive UI, consent is declined. MCP URL steps are completed by the user in their browser.
- **Native history & context handoff:** follow-ups in the same CLI reuse the official session without repeating history. Codex resumes its persisted thread; ACP uses `session/resume` or `session/load` only when advertised. Switching from another provider or Pi mode into official mode, switching to a different official CLI, or rewinding/forking in Pi (`/tree`) automatically hands off the active Pi branch context (reusing Pi compaction summaries, recent turns, and read-only session path). Returning to the same official CLI after chatting in another model sends only an incremental delta of unseen turns. Unsupported/refused recovery, a changed executable/login directory or an uncertain interrupted turn does not replay a task. `/local-cli new` explicitly starts a clean fresh native session without pre-reset history. Disable automatic handoff with `/lc handoff off` or `PI_LOCAL_CLI_HANDOFF=0`. Model changes within one CLI use native model selection.

Use `/local-cli status` for the native session and `/local-cli usage` for native-reported usage. Pi reserves some slash commands before this plugin sees input; `/local-cli send <raw input>` bypasses Pi command/skill/template expansion. Native command support depends on the CLI's protocol; this is not every feature of its desktop/TUI. Pi summary/model-test/background inference is disabled in this mode so it cannot start extra native tasks.

Other Pi extensions can remain loaded for the host UI; their task tools and injected context are not used by the official runtime. Other model providers are unaffected by this switch.

### Context and history in official mode

- **Context and compaction:** the native CLI owns them. Pi Web's context percentage and window settings remain Pi statistics, not exact native occupancy or a way to expand the model's limit. The extension cancels Pi's manual and automatic compaction; the web Compact button is not forwarded to native compaction. Native commands and automatic compaction depend on the CLI's protocol.
- **Model and thinking:** Pi selections apply to the next native turn; the current turn keeps its settings. Thinking levels must be supported by the native CLI. Pi's `off` restores the native default, which may still use reasoning.
- **Usage:** `/lc usage` separately labels Pi's budget, native-reported context, token usage and quota, including missing reports. Completed official turns save their reported usage with Pi session metadata; Pi tool-gateway usage stays in process memory.
- **Two records:** Pi saves chat messages and the native session ID; Codex saves its own persistent Thread. Other CLIs' persistence, recovery and visibility in their own UI depend on their protocols. Records live on the machine running Pi/the CLI, in their respective user directories; when Pi Web runs on a server, native records are on that server too.
- **Continuing & model switches:** the original Pi chat uses its saved native session ID for recovery when supported and in a valid state. Messages added through another native client are not automatically copied back into Pi. Inside Pi, switching from another model/CLI into or back to official mode automatically hands off unseen Pi conversation turns and compaction summaries via `<handoff_context>` (without forwarding raw tool dumps or internal thinking); disable this with `/lc handoff off`.

## Design of the Pi tool gateway

The CLI is only the brain. Pi keeps the scaffolding: conversation state, tools, permissions, hooks and result rendering. The extension does not call the CLI's built-in file, shell or web tools, and it does not store the CLI's login.

```mermaid
flowchart LR
  Pi["Pi<br/>session, tools, permissions"]
  Adapter["In-process adapter"]
  CLI["Local CLI<br/>inference only"]
  Vendor["Vendor API"]
  Pi -->|chat request| Adapter
  Adapter -->|stdio protocol| CLI
  CLI -->|model call| Vendor
  CLI -->|tool request| Adapter
  Adapter -->|Pi executes once| Pi
```

| Responsibility | Owner |
|---|---|
| Model inference and vendor login | The installed CLI |
| Tools, permissions, hooks and rendering | Pi |
| Protocol translation and parked tool delivery | This extension |
| Built-in CLI file, shell and web tools | Disabled or denied |

A tool call does not leave Pi's loop:

```mermaid
sequenceDiagram
  participant Pi
  participant Adapter
  participant CLI
  Pi->>Adapter: Chat Completions request
  Adapter->>CLI: prompt over stdio
  CLI-->>Adapter: tool call
  Note over CLI: native turn parks
  Adapter-->>Pi: tool_calls
  Pi->>Pi: run the tool once
  Pi->>Adapter: tool result
  Adapter->>CLI: deliver it to the same parked call
  CLI-->>Adapter: assistant text
  Adapter-->>Pi: completion
```

If that parked call is lost, the result is not sent again. A later message starts a new turn instead of replaying work that may already have run.

## How the Pi tool gateway works

```
Pi  ──Chat Completions──▶  in-process adapter  ──stdio JSON-RPC──▶  codex app-server / agy acp / grok agent / claude-agent-acp
 ▲                                                                                    │
 └──────────────── Pi tool bridge (loopback MCP, random port + token) ◀───────────────┘
```

- Chat Completions is adapted in-process. There is no HTTP endpoint, and nothing listens for chat traffic.
- The only listener is a loopback MCP bridge started on demand, bound to `127.0.0.1` on a random port with a per-session token. The CLI spawns the stdio shim that talks to it.
- When the CLI calls a Pi tool, the native turn parks. Pi runs the tool in its own loop, then the result is handed back to the same parked call.
- Each CLI runs in its own temporary directory with its built-in tools restricted; approval requests the extension cannot answer are declined.

### Timeouts

Inference is capped at 5 minutes per native turn, measured only while the CLI is generating. Waiting for a Pi tool pauses that budget and has its own 10-minute limit, still bounded by any shorter CLI limit. Use `/local-cli status` to check whether a turn is still running or waiting. Bridge failures still trigger a notification.

If a result can no longer be delivered — bridge lost, wait expired, turn cancelled — the request fails instead of silently replaying. Check the tool output already in the conversation before sending a new message.

### Antigravity checkpoints

After a completed `agy` turn, the native process is kept for reuse and a checkpoint is written under `<agentDir>/local-cli/agy-checkpoints` (usually `~/.pi/agent/local-cli/agy-checkpoints`, mode 0600). A checkpoint contains only the native session ID, model, timestamps and history/tool fingerprints — never messages, tool output, images or tokens.

A restart resumes that native session only when the previous turn completed, the owning process is gone or has released its lease, and the model, settings, tool set and history prefix all match. The old checkpoint is invalidated before the native history is advanced, so a half-finished turn cannot be restored. Checkpoints expire after 6 hours. Branches, compaction, a CLI upgrade or a refused resume fall back to a fresh session with the history Pi already stores. Parked tool calls are never resumed.

In Pi tool-gateway mode, Codex keeps in-process threads only: an `ephemeral: true` thread has no rollout on disk, so `thread/resume` after an App Server restart is impossible by design (verified on App Server 0.171.0). Grok and Claude Code do not use on-disk checkpoints yet. Official mode uses native recovery described above, not these tool-gateway checkpoint rules.

## Notes on behavior

The notes below describe the Pi tool gateway unless official mode is explicitly mentioned.

- Context windows registered with Pi are per model:
  - **Antigravity CLI:** Gemini 4 Neon uses 512,000 tokens per [Antigravity's model docs](https://antigravity.google/docs/models#gemini-4-neon), even if the local panel displays more. Gemini 4 Carbon, Argon, Hydrogen, Gemini 3.8 Flash and Claude Opus/Sonnet 5.5 use 1,000,000, as checked in Antigravity CLI's [`/context` panel](https://antigravity.google/docs/cli/commands/context). GPT-OSS 120B uses 131,072. [Orchestrator](https://antigravity.google/docs/models#orchestrator) uses the smaller of the planner and Hydrogen executor budgets: 1,000,000 for Carbon/Argon and 512,000 for Neon, even though the local panel displays 1M for all three.
  - **Codex / Grok Build:** Prefer the exact model's `context_window` from the CLI's local `models_cache.json`, not Codex's optional `max_context_window` or [Grok's API limits](https://docs.x.ai/developers/pricing). For discovered Codex models with no matching cache entry, GPT‑6.1 Sol/Terra use 500,000 and GPT‑6 Sol/Luna use 272,000.
  - **Claude Code:** Explicit Opus/Sonnet/Haiku 5.5 models use the [native 1M window](https://code.claude.com/docs/en/model-config#extended-context) (200,000 if the launch environment sets `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`).
  - Each `CLI default` alias uses the smallest context window among models discovered for that CLI. If no model was discovered, the alias uses 128,000; a discovered model with no known window also contributes 128,000. These values affect Pi's context meter and compaction budget, not the CLI's or vendor's actual limits.
- **Maximum output per request:** Local CLI registers `maxTokens: 16384` (16,384 tokens) with Pi for every model, including `CLI default` aliases. This is model metadata, not an enforced CLI output cap: the bridge does not forward `max_tokens`, and the native CLI and its provider determine the actual output limit.
- Images are forwarded only when the CLI advertises support. The adapter accepts up to 64 MiB per serialized request (including history, inline images and tools), with a 32 MiB text-transcript limit on what it actually sends to the CLI. These byte limits are separate from the model's token window. Oversized requests return HTTP 413 so Pi can attempt compaction.
- Codex runs read-only, approval-free and ephemeral under this extension. Other CLIs keep their own configuration; native tools outside the caller's tool set are denied.
- **This is not a general-purpose OS sandbox.** A model can still ask for tools the Pi session has enabled, and Pi decides how they run.
- The MCP bridge is intended for a single-user developer machine: another process running as the same user could read the per-session token from the CLI's own configuration.
- Subscription quota and billing remain the CLI vendor's business. If Grok Build returns `HTTP 402`, check the Grok Build account balance; it is unrelated to model discovery, Pi API keys or session resume.
- `/local-cli usage` shows Pi's context budget separately from the window and occupancy reported by the CLI. When the CLI doesn't report context, the command says so and labels estimates separately. The CLI's report does not change Pi's compaction budget. Usage is kept in memory for the current session only.

## Troubleshooting

| Symptom | Check |
|---|---|
| A CLI is missing from `/model` | `/local-cli doctor`, then `doctor probe`; pin the path in `.local-agents.json` if needed |
| Only `-default` models appear | Refresh the catalog in Pi Web or run `/local-cli doctor probe`; the CLI may be signed out |
| `agy models` works over SSH but Pi Web finds no models | Compare doctor's Antigravity home with the terminal's home; sign in as the service user or set `PI_LOCAL_CLI_AGY_HOME` in the service environment |
| Antigravity model has no thinking levels | Discovery fell back to `agy models`, which fixes the model set but may not describe thinking levels |
| Turn hangs while a tool runs | `/local-cli status`; the wait is bounded, and a lost bridge is reported rather than retried |
| Resume never happens (Antigravity, Pi tool gateway) | Turn must have completed, the history prefix must match, and the checkpoint must be under 6 hours old |
| A new chat uses an unexpected mode | Check global/current settings with `/lc help`; `/lc on` enables it globally and `/lc session default` clears this chat's override; select a Local CLI model |
| `/lc` is missing or hints are outdated after an update | Run `/reload`; for Pi Web, restart the service and refresh the page if needed; check that you updated the service's Pi agent directory |
| Compact does nothing in official mode | Pi compaction is cancelled; use `/lc usage` for native reports rather than treating Pi's percentage as exact native occupancy |

## Development

```bash
npm ci
npm test          # simulated Codex App Server and ACP; no account quota
npm run doctor    # list detected executables
```

Official-mode integration against an installed Pi SDK (fake native agent, no vendor call/quota):

```bash
node scripts/check-official-pi.mjs /absolute/path/to/pi-coding-agent
```

This checks cross-session global mode synchronization, session overrides and following global mode, deferred changes during a running turn, native project tools, raw skill input, ordinary Pi JSONL persistence and native recovery through Pi's real SDK.

The suite covers streaming, usage, tool round-trips, cancellation, lost bridges and processes, checkpoint leases, resume matching and model discovery. Scripts that touch a real CLI or a real Pi Web spend real quota:

```bash
node scripts/smoke-agy-pi-web.mjs <pi-web-install-path>          # simulated ACP
node scripts/smoke-agy-pi-web.mjs <pi-web-install-path> --live   # real agy
node scripts/benchmark-agy.mjs 2 [--cold-resume]                 # reply latency
node scripts/probe-codex-resume.mjs [codex-model-id]             # ephemeral thread resume
```

Layout:

| Path | Purpose |
|---|---|
| `index.mjs` | Pi entry point: provider registration, commands, status reporting |
| `lib/official-mode.mjs`, `lib/official-stream.mjs` | Mode switch, raw input capture, message display and persistence |
| `lib/mode-settings.mjs`, `lib/command-help.mjs` | Persistent global mode and cross-process synchronization, short-command help and argument completion |
| `lib/official-runner.mjs`, `lib/official-interaction.mjs` | Complete native turns, recovery, cancellation and native interactions |
| `lib/provider.mjs` | Turn lifecycle: model routing, parking, reuse, checkpoints |
| `lib/model-discovery.mjs`, `lib/catalog.mjs` | Executable detection and catalog discovery |
| `lib/history.mjs` | History/tool fingerprints, prefix matching, continuation prompts |
| `lib/session.mjs`, `lib/session/*` | Codex App Server and ACP adapters over shared transport |
| `lib/tool-bridge.mjs`, `lib/mcp-stdio.mjs`, `lib/bridge-server.mjs` | Loopback MCP tool bridge |
| `lib/checkpoints.mjs` | Antigravity checkpoint storage and leases |

## Credits

Protocol handling and the MCP tool-bridge design are ported from [ErkundenSie/magpie-local-agents](https://github.com/ErkundenSie/magpie-local-agents) (MIT). The Magpie page plugin, gateway and subscription-quota UI are not included.

## License

[MIT](./LICENSE)

import { createOfficialRunner, officialStateType } from './official-runner.mjs';
import { buildOfficialHandoff } from './official-handoff.mjs';
import { officialInteraction } from './official-interaction.mjs';
import { officialMessageStream } from './official-stream.mjs';
import { readCliQuotas } from './cli-quota.mjs';
import { formatUsage } from './usage-display.mjs';
import { localCliHelp } from './command-help.mjs';
import { createModeSettings } from './mode-settings.mjs';
import { workspace } from './launch.mjs';

const modeType = 'pi-local-cli:mode';
const branch = ctx => ctx?.sessionManager.getBranch() ?? [];
function latest(ctx, type) {
  return branch(ctx).findLast(entry => entry.type === 'custom' && entry.customType === type)?.data;
}
const selected = ctx => ctx?.model?.provider === 'local-cli';
function canonicalCwd(cwd) {
  try { return workspace(cwd); } catch { return cwd; }
}

export function installOfficialMode(pi, root, { createStream, runner = createOfficialRunner(root), modeSettings = createModeSettings() } = {}) {
  pi.registerFlag('local-cli-official', { description: 'Use official CLI sessions and native tools; Pi only mirrors the conversation', type: 'boolean', default: false });
  const pending = new Map();
  const turnModes = new Map();
  const rawSends = new Set();
  let previousTools;
  let currentContext;
  let appliedMode;
  let unsubscribe;
  const scope = ctx => ctx.sessionManager.getSessionId();
  const globalMode = () => modeSettings.get() ??
    (pi.getFlag('local-cli-official') === true || process.env.PI_LOCAL_CLI_MODE === 'official' ? 'official' : 'pi');
  const handoffEnabled = () => modeSettings.getHandoff?.() ?? (process.env.PI_LOCAL_CLI_HANDOFF !== '0');
  const resolveMode = ctx => {
    const saved = latest(ctx, modeType);
    if (saved?.scope === 'session' && ['official', 'pi'].includes(saved.mode)) return saved.mode;
    // A first global selection replaces old on/off entries, which used to be
    // session-local. New explicit session overrides remain independent.
    if (!modeSettings.get() && !saved?.scope && ['official', 'pi'].includes(saved?.mode)) return saved.mode;
    return globalMode();
  };
  const enabled = ctx => (ctx && turnModes.has(scope(ctx))) ? turnModes.get(scope(ctx)) : resolveMode(ctx) === 'official';
  const help = ctx => localCliHelp(enabled(ctx), { globalMode: globalMode(),
    sessionMode: latest(ctx, modeType)?.scope === 'session' ? latest(ctx, modeType).mode : 'default',
    handoff: handoffEnabled() });
  const save = data => pi.appendEntry(officialStateType, data);
  const showMode = ctx => {
    currentContext = ctx;
    // Catalog-only extension loads have no session lifecycle to close a watcher.
    unsubscribe ??= modeSettings.subscribe(onGlobalChange);
    const local = turnModes.has(scope(ctx)) || selected(ctx);
    const active = enabled(ctx) && local;
    if (appliedMode !== undefined && appliedMode !== active && !turnModes.has(scope(ctx)) && !runner.busy(scope(ctx))) {
      runner.reset(scope(ctx));
    }
    appliedMode = active;
    if (active) {
      previousTools ??= pi.getActiveTools();
      pi.setActiveTools([]);
    } else if (previousTools) {
      pi.setActiveTools(previousTools);
      previousTools = undefined;
    }
    ctx.ui.setStatus('local-cli-mode', local
      ? `Local CLI · ${enabled(ctx) ? 'official' : 'Pi'} tools` : undefined);
  };
  function onGlobalChange() {
    if (!currentContext) return;
    try { showMode(currentContext); }
    catch (error) { currentContext.ui.notify(error.message, 'error'); }
  }

  pi.on('input', (event, ctx) => {
    const id = scope(ctx);
    if (enabled(ctx) && (runner.busy(id) || pending.has(id) || turnModes.has(id))) {
      ctx.ui.notify('The official CLI is busy. Wait for it to finish, or use /local-cli stop.', 'warning');
      return { action: 'handled' };
    }
    if (turnModes.has(id)) return { action: 'continue' };
    showMode(ctx);
    if (!selected(ctx)) return { action: 'continue' };
    turnModes.set(id, resolveMode(ctx) === 'official');
    if (!enabled(ctx)) return { action: 'continue' };
    const rawCommand = rawSends.delete(id);
    // Capture raw input before Pi skill/template expansion. Pi still saves its
    // ordinary user/assistant messages; none of its expanded context is sent on.
    // Prior completed branch entries are snapshotted here for optional handoff
    // when switching from another model/CLI into official mode.
    pending.set(id, { scope: id, cwd: ctx.cwd, text: event.text, images: event.images,
      effort: pi.getThinkingLevel?.() ?? ctx.thinkingLevel, saved: latest(ctx, officialStateType),
      branchSnapshot: [...branch(ctx)], sessionFile: ctx.sessionManager.getSessionFile?.(), rawCommand, ctx });
    return { action: 'continue' };
  });
  pi.on('tool_call', (_event, ctx) => {
    if (enabled(ctx) && selected(ctx)) return { block: true, reason: 'Official CLI mode executes tools in the native CLI, not in Pi.' };
  });
  pi.on('before_agent_start', (_event, ctx) => {
    showMode(ctx);
    if (!enabled(ctx) || (!turnModes.has(scope(ctx)) && !selected(ctx))) return;
    return { systemPrompt: '' };
  });
  pi.on('session_start', (_event, ctx) => showMode(ctx));
  pi.on('model_select', (_event, ctx) => showMode(ctx));
  pi.on('agent_end', (_event, ctx) => {
    pending.delete(scope(ctx));
    turnModes.delete(scope(ctx));
    showMode(ctx);
  });
  pi.on('session_before_compact', (_event, ctx) => {
    if (!enabled(ctx) || !selected(ctx)) return;
    ctx.ui.notify('Official mode keeps context in the native CLI. Pi compaction is disabled for this session.', 'info');
    return { cancel: true };
  });
  pi.on('session_before_tree', (_event, ctx) => {
    if (runner.busy(scope(ctx)) || pending.has(scope(ctx)) || turnModes.has(scope(ctx))) return { cancel: true };
  });
  pi.on('session_tree', (_event, ctx) => {
    runner.reset(scope(ctx));
    pending.delete(scope(ctx));
    turnModes.delete(scope(ctx));
    save({ version: 1, scope: scope(ctx), status: 'reset', reason: 'tree' });
    showMode(ctx);
  });
  pi.on('session_shutdown', () => { unsubscribe?.(); unsubscribe = undefined; currentContext = undefined; pending.clear(); turnModes.clear(); rawSends.clear(); runner.stop(); });

  function stream(model, _piContext, options = {}) {
    // Background callers and retries have no new captured input. They must not
    // start or replay a native task, even when they use the same model.
    const input = options.disableContinuation ? undefined : pending.get(options.sessionId);
    if (input) pending.delete(options.sessionId);
    const { ctx, branchSnapshot, sessionFile, rawCommand, ...request } = input ?? {};
    let handoffMeta;
    if (input && handoffEnabled()) {
      const handoff = buildOfficialHandoff({
        branch: branchSnapshot,
        saved: request.saved,
        scope: request.scope,
        modelId: model.id,
        cwd: canonicalCwd(request.cwd),
        sessionFile,
        text: request.text,
        rawCommand,
      });
      if (handoff) {
        request.text = handoff.prompt;
        handoffMeta = { kind: handoff.kind, turns: handoff.turns, ...(handoff.hasCompaction && { hasCompaction: true }) };
        if (ctx?.hasUI && typeof ctx.ui?.notify === 'function') {
          const message = handoff.turns > 0
            ? (handoff.kind === 'delta'
              ? `Local CLI: 已增量同步 ${handoff.turns} 轮上文 / Synced ${handoff.turns} new Pi turn(s).`
              : `Local CLI: 已带入 ${handoff.turns} 轮上文 / Handed off ${handoff.turns} prior Pi turn(s).`)
            : 'Local CLI: 已带入上文摘要 / Handed off prior Pi summary.';
          ctx.ui.notify(message, 'info');
        }
      }
    }
    return officialMessageStream(createStream, runner, model, input ? request : undefined, options, {
      save,
      handoff: handoffMeta,
      interact: (method, params, signal) => officialInteraction(ctx, method, params, signal),
      onTool: event => ctx.ui.setWidget('local-cli-official', [`Official CLI: ${event.title ?? 'Native tool'} · ${event.status ?? ''}`]),
      onFinish: () => ctx?.ui.setWidget('local-cli-official', undefined),
    });
  }

  async function command(action, ctx) {
    action = action.trim();
    if (action === '' || action === 'mode' || action === 'session') {
      const sessionOnly = action === 'session';
      if (!ctx.hasUI || typeof ctx.ui.select !== 'function') {
        ctx.ui.notify(help(ctx), 'info');
        return true;
      }
      const target = sessionOnly ? '当前对话 / Session' : '全局 / Global';
      const choices = [`Official · ${target}：官方工具、MCP、技能和插件`, `Pi · ${target}：使用 Pi 工具`,
        sessionOnly ? '跟随全局 / Follow global' : '帮助 / Help'];
      const choice = await ctx.ui.select(`Local CLI · ${target}: ${sessionOnly ? resolveMode(ctx) : globalMode()} · Current: ${enabled(ctx) ? 'Official' : 'Pi'}`, choices);
      if (choice === choices[2]) {
        if (sessionOnly) await command('session default', ctx);
        else ctx.ui.notify(help(ctx), 'info');
      }
      else if (choice === choices[0] || choice === choices[1]) {
        const next = choice === choices[0] ? 'official' : 'pi';
        if (!sessionOnly && next === globalMode() && modeSettings.get() === next) ctx.ui.notify(help(ctx), 'info');
        else if (sessionOnly && next === resolveMode(ctx) && latest(ctx, modeType)?.scope === 'session') ctx.ui.notify(help(ctx), 'info');
        else if (sessionOnly) await command(`session ${next}`, ctx);
        else await command(`mode ${next}`, ctx);
      }
      return true;
    }
    if (action === 'help') {
      ctx.ui.notify(help(ctx), 'info');
      return true;
    }
    action = ({ on: 'mode official', off: 'mode pi' })[action] ?? action;
    if (!/^(mode(?:\s|$)|official(?:\s|$)|session(?:\s|$)|handoff(?:\s|$)|stop$|new$|send(?:\s|$)|status$|usage$)/.test(action)) return false;
    if (action === 'handoff' || action.startsWith('handoff ')) {
      const arg = action.slice('handoff'.length).trim();
      if (!arg) {
        if (ctx.hasUI && typeof ctx.ui.select === 'function') {
          const choices = [
            '开启 / On：切入或切回官方模式时自动带入 Pi 上文',
            '关闭 / Off：不自动带入 Pi 上文',
          ];
          const choice = await ctx.ui.select(`Local CLI · 自动交接上文 / Context handoff: ${handoffEnabled() ? 'on' : 'off'}`, choices);
          if (choice === choices[0]) await command('handoff on', ctx);
          else if (choice === choices[1]) await command('handoff off', ctx);
        } else {
          ctx.ui.notify(`Local CLI · 自动交接上文 / Context handoff: ${handoffEnabled() ? 'on' : 'off'}\nUse /lc handoff on or /lc handoff off.`, 'info');
        }
        return true;
      }
      if (!['on', 'off'].includes(arg)) {
        throw new Error('Use /lc handoff on or /lc handoff off.');
      }
      const next = arg === 'on';
      modeSettings.setHandoff?.(next);
      ctx.ui.notify(next
        ? '自动交接上文已开启 / Context handoff: on（切入官方模式、切换 CLI 或切回原 CLI 时自动带入未同步的 Pi 上文）。'
        : '自动交接上文已关闭 / Context handoff: off（官方模式仅发送本次新输入）。', 'info');
      return true;
    }
    if (action === 'status' || action === 'usage') {
      if (!enabled(ctx) || !selected(ctx)) return false;
      const state = latest(ctx, officialStateType);
      if (action === 'status') {
        const lines = [
          `Official CLI · ${runner.busy(scope(ctx)) ? 'running' : state?.status ?? 'not started'}`,
          `Native session: ${state?.nativeSessionId ?? 'none'}`,
          `Context handoff: ${handoffEnabled() ? 'on' : 'off'}${state?.handoff ? ` (last: ${state.handoff.kind}, ${state.handoff.turns} turn${state.handoff.turns === 1 ? '' : 's'})` : ''}`,
        ];
        ctx.ui.notify(lines.join('\n'), 'info');
      } else {
        ctx.ui.notify('Checking CLI quota…', 'info');
        const quotas = state?.agent ? await readCliQuotas(root, [state.agent], AbortSignal.timeout(12000)) : [];
        const reported = quotas.some(line => line && !/quota: not (?:reported|available)/.test(line));
        const stats = state?.usage ? { ...state.usage, model: `${state.agent}-${state.model}`, at: state.at } : undefined;
        const usage = formatUsage(stats, undefined, { piModel: ctx.model, omitQuotaNote: reported });
        ctx.ui.notify([usage, ...quotas].filter(Boolean).join('\n'), 'info');
      }
      return true;
    }
    if (action === 'stop') {
      pending.delete(scope(ctx));
      runner.reset(scope(ctx));
      ctx.abort();
      ctx.ui.notify('Stop requested for the official CLI.', 'info');
      return true;
    }
    if (action === 'new') {
      if (runner.busy(scope(ctx))) throw new Error('Stop the current native turn before starting a new session.');
      pending.delete(scope(ctx));
      runner.reset(scope(ctx));
      save({ version: 1, scope: scope(ctx), status: 'reset', reason: 'new' });
      ctx.ui.notify('The next official-mode message starts a new native session without earlier Pi history. Pi history is kept.', 'info');
      return true;
    }
    if (action.startsWith('send ')) {
      if (!enabled(ctx) || !selected(ctx)) throw new Error('Select a Local CLI model and enable /local-cli mode official first.');
      rawSends.add(scope(ctx));
      try {
        pi.sendUserMessage(action.slice(5), { expandPromptTemplates: false });
      } catch (error) {
        rawSends.delete(scope(ctx));
        throw error;
      }
      return true;
    }
    const sessionOnly = action.startsWith('session ');
    const argument = action.replace(/^(mode|official|session)\s*/, '');
    const modes = { on: 'official', off: 'pi', official: 'official', pi: 'pi', ...(sessionOnly ? { default: 'default' } : {}) };
    const mode = Object.hasOwn(modes, argument) ? modes[argument] : undefined;
    if (!mode) {
      if (argument) throw new Error('Use /lc to choose a mode, /lc on for Official, or /lc off for Pi. /lc help shows all commands.');
      ctx.ui.notify(`Local CLI mode: ${enabled(ctx) ? 'official (native tools, Pi transcript only)' : 'pi (Pi tool gateway)'}`, 'info');
      return true;
    }
    if (runner.busy(scope(ctx)) || pending.has(scope(ctx)) || turnModes.has(scope(ctx)) || ctx.isIdle?.() === false) throw new Error('Stop the current turn before switching modes.');
    if (sessionOnly) pi.appendEntry(modeType, { mode, scope: 'session' });
    else modeSettings.set(mode);
    showMode(ctx);
    ctx.ui.notify(`${sessionOnly ? '当前对话 / Session' : '全局 / Global'}: ${mode === 'default' ? '跟随全局 / Follow global' : mode === 'official' ? 'Official（官方工具）' : 'Pi（Pi 工具）'}\n` +
      (sessionOnly ? '此设置仅影响当前对话。' : '新对话和未单独设置的对话都会跟随；正在执行的任务在本轮结束后切换。') +
      `\n当前对话 / Current: ${enabled(ctx) ? 'Official' : 'Pi'}。/lc session default 恢复跟随全局。`, 'info');
    return true;
  }

  return { enabled, command, stream, help };
}

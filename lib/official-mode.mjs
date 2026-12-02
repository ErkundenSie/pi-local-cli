import { createOfficialRunner, officialStateType } from './official-runner.mjs';
import { officialInteraction } from './official-interaction.mjs';
import { officialMessageStream } from './official-stream.mjs';
import { readCliQuotas } from './cli-quota.mjs';
import { formatUsage } from './usage-display.mjs';
import { localCliHelp } from './command-help.mjs';
import { createModeSettings } from './mode-settings.mjs';

const modeType = 'pi-local-cli:mode';
const branch = ctx => ctx?.sessionManager.getBranch() ?? [];
function latest(ctx, type) {
  return branch(ctx).findLast(entry => entry.type === 'custom' && entry.customType === type)?.data;
}
const selected = ctx => ctx?.model?.provider === 'local-cli';

export function installOfficialMode(pi, root, { createStream, runner = createOfficialRunner(root), modeSettings = createModeSettings() } = {}) {
  pi.registerFlag('local-cli-official', { description: 'Use official CLI sessions and native tools; Pi only mirrors the conversation', type: 'boolean', default: false });
  const pending = new Map();
  const turnModes = new Map();
  let previousTools;
  let currentContext;
  let appliedMode;
  let unsubscribe;
  const scope = ctx => ctx.sessionManager.getSessionId();
  const globalMode = () => modeSettings.get() ??
    (pi.getFlag('local-cli-official') === true || process.env.PI_LOCAL_CLI_MODE === 'official' ? 'official' : 'pi');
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
    sessionMode: latest(ctx, modeType)?.scope === 'session' ? latest(ctx, modeType).mode : 'default' });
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
    // Capture raw input before Pi skill/template expansion. Pi still saves its
    // ordinary user/assistant messages; none of its expanded context is sent on.
    pending.set(id, { scope: id, cwd: ctx.cwd, text: event.text, images: event.images,
      effort: pi.getThinkingLevel?.() ?? ctx.thinkingLevel, saved: latest(ctx, officialStateType), ctx });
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
    save({ version: 1, scope: scope(ctx), status: 'reset' });
    showMode(ctx);
  });
  pi.on('session_shutdown', () => { unsubscribe?.(); unsubscribe = undefined; currentContext = undefined; pending.clear(); turnModes.clear(); runner.stop(); });

  function stream(model, _piContext, options = {}) {
    // Background callers and retries have no new captured input. They must not
    // start or replay a native task, even when they use the same model.
    const input = options.disableContinuation ? undefined : pending.get(options.sessionId);
    if (input) pending.delete(options.sessionId);
    const { ctx, ...request } = input ?? {};
    return officialMessageStream(createStream, runner, model, input ? request : undefined, options, {
      save,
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
    if (!/^(mode(?:\s|$)|official(?:\s|$)|session(?:\s|$)|stop$|new$|send(?:\s|$)|status$|usage$)/.test(action)) return false;
    if (action === 'status' || action === 'usage') {
      if (!enabled(ctx) || !selected(ctx)) return false;
      const state = latest(ctx, officialStateType);
      if (action === 'status') {
        ctx.ui.notify(`Official CLI · ${runner.busy(scope(ctx)) ? 'running' : state?.status ?? 'not started'}\nNative session: ${state?.nativeSessionId ?? 'none'}`, 'info');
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
      save({ version: 1, scope: scope(ctx), status: 'reset' });
      ctx.ui.notify('The next official-mode message starts a new native session. Pi history is kept.', 'info');
      return true;
    }
    if (action.startsWith('send ')) {
      if (!enabled(ctx) || !selected(ctx)) throw new Error('Select a Local CLI model and enable /local-cli mode official first.');
      pi.sendUserMessage(action.slice(5), { expandPromptTemplates: false });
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

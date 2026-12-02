import { launchAgent, listAgents, workspace } from './launch.mjs';
import { createAgentSession } from './session.mjs';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';

export const officialStateType = 'pi-local-cli:official-session';

function launchHash({ file, args, env }) {
  const exe = realpathSync(file);
  const metadata = statSync(exe);
  const homes = ['HOME', 'USERPROFILE', 'APPDATA', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_CLI_HOME', 'XDG_CONFIG_HOME', 'GROK_HOME'].map(key => env[key]);
  return createHash('sha256').update(JSON.stringify([exe, metadata.size, metadata.mtimeMs, args, homes])).digest('hex');
}

export function createOfficialRunner(root) {
  const records = new Map();
  let stopped = false;

  function reset(scope) {
    const record = records.get(scope);
    if (!record) return;
    records.delete(scope);
    record.abort.abort(new Error('Official CLI session stopped.'));
    record.session?.close();
  }

  async function run({ scope, modelId, cwd, text, images = [], effort, saved, signal,
    onEvent = () => {}, onState = () => {}, interact }) {
    if (stopped) throw new Error('The official CLI runtime has stopped.');
    const agent = listAgents(root).find(row => row.available && modelId.startsWith(`${row.id}-`));
    if (!agent) throw new Error('Select an installed Local CLI model before using official mode.');
    const nativeId = modelId.slice(agent.id.length + 1);
    if (!/^[A-Za-z0-9._-]{1,96}$/.test(nativeId)) throw new Error('Invalid native model ID.');
    const model = nativeId === 'default' ? undefined : nativeId;
    const directory = workspace(cwd);
    let record = records.get(scope);
    if (record?.busy) throw new Error('This official CLI session is busy. Use /local-cli stop to cancel it.');
    if (record && (record.agent !== agent.id || record.cwd !== directory ||
        record.session.closed || saved?.nativeSessionId !== record.session.sessionId)) {
      reset(scope);
      record = undefined;
    }
    const resume = !record && saved?.scope === scope && saved.agent === agent.id && saved.cwd === directory
      ? saved : undefined;
    if (resume && resume.status !== 'ready') {
      throw new Error('The previous native turn was interrupted or its result is unknown. Inspect its official history, then use /local-cli new to start a fresh native session. No task was replayed.');
    }
    if (resume && !resume.canResume) {
      throw new Error('This CLI did not advertise session recovery. Use /local-cli new to start a fresh native session; Pi history will be kept.');
    }
    if (!record) {
      record = { agent: agent.id, cwd: directory, model, abort: new AbortController(), busy: false };
      records.set(scope, record);
    }
    const current = record;
    const operation = AbortSignal.any([current.abort.signal, signal].filter(Boolean));
    current.busy = true;
    const state = status => ({ version: 1, scope, agent: agent.id, cwd: directory, model: nativeId,
      nativeSessionId: current.session?.sessionId ?? resume?.nativeSessionId,
      canResume: current.session?.canResume ?? resume?.canResume ?? false,
      effortDefault: current.session?.effortDefault ?? resume?.effortDefault,
      launchHash: current.launchHash ?? resume?.launchHash, status });
    let prompting = false;
    let session;
    const cancel = () => { current.session?.cancel(); current.session?.close(); };
    let rejectAborted;
    const aborted = new Promise((_, reject) => { rejectAborted = () => reject(operation.reason); });
    operation.addEventListener('abort', rejectAborted, { once: true });
    aborted.catch(() => {});
    operation.addEventListener('abort', cancel, { once: true });
    try {
      operation.throwIfAborted();
      await onState({ ...state('busy'), ...(resume ? { nativeSessionId: resume.nativeSessionId } : {}) });
      if (!current.session) {
        const launch = launchAgent(root, agent.id, directory, { official: true });
        current.launchHash = launchHash(launch);
        if (resume && resume.launchHash !== current.launchHash) {
          throw new Error('The native executable or login directory changed. Use /local-cli new to start a fresh native session.');
        }
        // Native history arriving during resume is already in Pi. Only events
        // belonging to the new prompt may be mirrored into the new Pi reply.
        session = createAgentSession(agent.id, launch, event => { if (prompting) onEvent(event); }, { official: true, model });
        current.session = session;
        session.onInteraction = (method, params) => interact?.(method, params, operation);
        await Promise.race([session.start({ resumeId: resume?.nativeSessionId, effortDefault: resume?.effortDefault }), aborted]);
      } else {
        session = current.session;
        session.setSink(event => { if (prompting) onEvent(event); });
      }
      session.onInteraction = (method, params) => interact?.(method, params, operation);
      operation.throwIfAborted();
      await onState(state('busy'));
      if (current.model !== model) {
        await session.setModel(model);
        current.model = model;
      }
      // Pi's off means the native default, which may itself use reasoning.
      // Always clear the previous override when returning to that default.
      await session.setEffort(effort === 'off' ? undefined : effort, true);
      operation.throwIfAborted();
      prompting = true;
      const reason = await Promise.race([session.prompt(text, images), aborted]);
      operation.throwIfAborted();
      const completed = ['completed', 'end_turn', 'stop', 'max_tokens', 'max_turn_requests'].includes(reason);
      if (!completed) throw new Error(`The official CLI ended the turn (${reason}). No retry was sent.`);
      const ready = { ...state('ready'), stopReason: reason };
      await onState(ready);
      return ready;
    } catch (error) {
      try { await onState(state('uncertain')); }
      finally { reset(scope); }
      throw error;
    } finally {
      prompting = false;
      current.busy = false;
      operation.removeEventListener('abort', cancel);
      operation.removeEventListener('abort', rejectAborted);
    }
  }

  return { run, reset, busy: scope => records.get(scope)?.busy ?? false,
    stop() { stopped = true; for (const scope of [...records.keys()]) reset(scope); } };
}

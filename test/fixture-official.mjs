// A native agent, not an inference shim: it performs its own tool work and
// logs only this fixture's arguments/requests for assertions. Never calls an API.
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [agent, log, mode] = process.argv.slice(2);
const codex = agent === 'codex';
let sessionId;
let turns = 0;
let pending;
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const reply = (id, result) => send({ id, result });
const record = value => appendFileSync(log, JSON.stringify(value) + '\n');
record({ launch: process.argv.slice(2), cwd: process.cwd() });
const configs = [{ id: 'model', category: 'model', currentValue: 'fixture-model', options: [{ value: 'fixture-model' }, { value: 'alternate-model' }] }];
if (mode === 'effort') configs.push({ id: 'effort', category: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] });
const text = value => send(codex
  ? { method: 'item/agentMessage/delta', params: { threadId: sessionId, turnId: 'native-turn', delta: value } }
  : { method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value } } } });
function finish(id, value) {
  text(value);
  if (codex) {
    send({ method: 'turn/completed', params: { threadId: sessionId, turn: { id: 'native-turn', status: 'completed' } } });
    reply(id, { turn: { id: 'native-turn' } });
  } else reply(id, { stopReason: mode === 'cancelled' ? 'cancelled' : 'end_turn' });
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result, error } = JSON.parse(line);
  record({ method, params, result, error });
  if (!method && id === 'native-approval') {
    const allow = codex ? result?.decision === 'accept' : result?.outcome?.optionId === 'allow';
    finish(pending, allow ? 'approved native tool' : 'declined native tool');
    continue;
  }
  switch (method) {
    case 'initialize': reply(id, codex ? {} : { protocolVersion: 1, agentCapabilities: {
      promptCapabilities: { image: true }, ...(mode === 'no-resume' ? {} : mode === 'load' ? { loadSession: true } : { sessionCapabilities: { resume: {} } }),
    } }); break;
    case 'initialized': break;
    case 'config/read': reply(id, { config: { model_provider: 'native-profile', mcp_servers: { native_server: { command: 'native-mcp' } } } }); break;
    case 'account/read': reply(id, { account: { type: 'chatgpt' } }); break;
    case 'thread/start':
    case 'thread/resume':
    case 'session/new':
    case 'session/resume':
    case 'session/load': {
      if (mode === 'refuse' && /resume|load/.test(method)) {
        send({ id, error: { code: -32000, message: 'Native resume refused' } }); break;
      }
      sessionId = params.threadId ?? params.sessionId ?? 'fixture-native-session';
      if (mode === 'effort' && /resume|load/.test(method)) configs[1].currentValue = 'high';
      if (/resume|load/.test(method) && !codex) text('old history that must not be duplicated');
      reply(id, codex ? { thread: { id: sessionId }, model: params.model ?? 'fixture-model', modelProvider: 'native-profile', reasoningEffort: /resume/.test(method) ? 'high' : 'low' }
        : { sessionId, configOptions: configs, modes: { currentModeId: 'native-profile', availableModes: [{ id: 'native-profile' }] } });
      break;
    }
    case 'session/set_config_option': configs.find(config => config.id === params.configId).currentValue = params.value; reply(id, { configOptions: configs }); break;
    case 'model/list': reply(id, { data: [{ model: 'fixture-model', defaultReasoningEffort: 'low' }, { model: 'alternate-model', defaultReasoningEffort: 'medium' }] }); break;
    case 'turn/start':
    case 'session/prompt': {
      const prompt = (params.input ?? params.prompt)[0].text;
      turns++;
      if (prompt === 'wait') break;
      if (prompt === 'permission') {
        pending = id;
        send({ id: 'native-approval', method: codex ? 'item/commandExecution/requestApproval' : 'session/request_permission', params: codex
          ? { threadId: sessionId, command: 'native-tool', availableDecisions: ['accept', 'decline'] }
          : { sessionId, toolCall: { title: 'Native tool' }, options: [
            { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'deny', name: 'Decline', kind: 'reject_once' },
          ] } });
        break;
      }
      if (prompt === 'write-file') {
        writeFileSync(join(process.cwd(), 'native-tool-proof.txt'), 'Written by the native agent without any Pi tool.');
        send(codex ? { method: 'item/completed', params: { threadId: sessionId, item: { type: 'fileChange', id: 'native-file', status: 'completed' } } }
          : { method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'native-file', title: 'Native file write', status: 'completed' } } });
      }
      finish(id, `native ${turns}: ${prompt}`); break;
    }
    default: if (method && id !== undefined) send({ id, error: { code: -32601, message: 'Unknown fixture method' } });
  }
}

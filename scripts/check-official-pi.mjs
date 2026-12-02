// Optional integration check against an installed Pi SDK. Uses a fake native
// CLI that writes a test file; no vendor call, login or account quota is used.
// node scripts/check-official-pi.mjs /absolute/path/to/pi-coding-agent
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const sdkDirectory = process.argv[2];
if (!sdkDirectory || !isAbsolute(sdkDirectory)) throw new Error('Pass an absolute path to an installed Pi SDK.');
const sdk = await import(pathToFileURL(join(sdkDirectory, 'dist', 'index.js')).href);
const root = await mkdtemp(join(tmpdir(), 'pi-official-integration-'));
const cwd = join(root, 'project');
const agentDir = join(root, 'agent');
const log = join(root, 'native.log');
const fixture = fileURLToPath(new URL('../test/fixture-official.mjs', import.meta.url));
const extension = fileURLToPath(new URL('../index.mjs', import.meta.url));
const env = Object.fromEntries(['PI_LOCAL_CLI_CONFIG', 'PI_CODING_AGENT_DIR', 'PI_LOCAL_CLI_MODE', 'PI_OFFLINE'].map(key => [key, process.env[key]]));
const sessions = [];
try {
  await mkdir(cwd);
  await mkdir(agentDir);
  const piSkill = join(root, 'pi-only');
  await mkdir(piSkill);
  await writeFile(join(piSkill, 'SKILL.md'), '---\nname: pi-only\ndescription: Integration trap\n---\nPI_SKILL_BODY_MUST_NOT_REACH_NATIVE\n');
  const config = join(root, 'cli.json');
  await writeFile(config, JSON.stringify({ executables: { codex: { path: process.execPath, args: [fixture, 'codex', log, 'normal'] } } }));
  process.env.PI_LOCAL_CLI_CONFIG = config;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_LOCAL_CLI_MODE = 'pi';
  process.env.PI_OFFLINE = '1';
  const open = async manager => {
    const services = await sdk.createAgentSessionServices({ cwd, agentDir,
      resourceLoaderOptions: { noExtensions: true, additionalExtensionPaths: [extension], noSkills: true,
        additionalSkillPaths: [join(piSkill, 'SKILL.md')], noPromptTemplates: true, noThemes: true, noContextFiles: true } });
    assert.deepEqual(services.diagnostics, []);
    assert.deepEqual(services.resourceLoader.getExtensions().errors, []);
    const { session } = await sdk.createAgentSessionFromServices({ services, sessionManager: manager,
      model: services.modelRuntime.getModel('local-cli', 'codex-default'), thinkingLevel: 'off',
      customTools: [{ name: 'pi_must_not_run', label: 'trap', description: 'This Pi tool must never run',
        parameters: { type: 'object', properties: {} }, execute: async () => { throw new Error('Pi tool was executed'); } }],
    });
    sessions.push(session);
    await session.bindExtensions({ mode: 'print', onError: error => { throw new Error(error.error); } });
    return session;
  };
  const manager = sdk.SessionManager.create(cwd, join(root, 'sessions'));
  const first = await open(manager);
  const shortCommand = first.extensionRunner.getRegisteredCommands().find(command => command.invocationName === 'lc');
  assert.ok(shortCommand);
  assert.match(shortCommand.description, /\/lc on/);
  assert.deepEqual(shortCommand.getArgumentCompletions('mode o').map(row => row.value), ['mode official']);
  const events = [];
  first.subscribe(event => events.push(event));
  await first.prompt('/lc on');
  const peerManager = sdk.SessionManager.create(cwd, join(root, 'peer-sessions'));
  const peer = await open(peerManager);
  assert.deepEqual(peer.getActiveToolNames(), []); // A new chat follows persisted global on.
  await peer.prompt('/lc session off');
  assert.ok(peer.getActiveToolNames().includes('pi_must_not_run'));
  assert.deepEqual(first.getActiveToolNames(), []);
  await peer.prompt('/lc off');
  for (let attempt = 0; attempt < 100 && !first.getActiveToolNames().includes('pi_must_not_run'); attempt++) await delay(20);
  assert.ok(first.getActiveToolNames().includes('pi_must_not_run'));
  await peer.prompt('/lc on');
  for (let attempt = 0; attempt < 100 && first.getActiveToolNames().length; attempt++) await delay(20);
  assert.deepEqual(first.getActiveToolNames(), []);
  assert.ok(peer.getActiveToolNames().includes('pi_must_not_run')); // Explicit session off stays local.
  await peer.prompt('/lc session default');
  assert.deepEqual(peer.getActiveToolNames(), []);
  first.setThinkingLevel('high');
  await first.prompt('write-file');
  first.setThinkingLevel('off');
  await first.prompt('/skill:pi-only raw request');
  const thinkingTurns = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse).filter(row => row.method === 'turn/start');
  assert.deepEqual(thinkingTurns.map(row => row.params.effort), ['high', 'low']);
  await first.prompt('/lc help');
  await first.prompt('/lc off');
  assert.equal(JSON.parse(await readFile(join(agentDir, 'local-cli', 'mode.json'), 'utf8')).mode, 'pi');
  await first.prompt('/lc session on');
  assert.equal(manager.getBranch().findLast(entry => entry.type === 'custom' && entry.customType === 'pi-local-cli:mode').data.scope, 'session');
  await first.prompt('/lc session default');
  await first.prompt('/local-cli mode official');
  assert.match(await readFile(join(cwd, 'native-tool-proof.txt'), 'utf8'), /native agent/);
  assert.equal(events.some(e => e.type === 'tool_execution_start'), false);
  const file = manager.getSessionFile();
  const text = await readFile(file, 'utf8');
  const entries = text.trim().split('\n').map(JSON.parse);
  assert.ok(entries.some(e => e.type === 'message' && e.message.role === 'user'));
  assert.ok(entries.some(e => e.type === 'message' && e.message.role === 'assistant'));
  assert.match(text, /pi-local-cli:official-session/);
  assert.match(text, /native-session/);
  await first.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
  first.dispose();
  const resumed = await open(sdk.SessionManager.open(file));
  await resumed.prompt('new input after Pi restart');
  await resumed.prompt('/local-cli send /plugin list');
  for (let attempt = 0; attempt < 150; attempt++) {
    if ((await readFile(log, 'utf8')).includes('"text":"/plugin list"')) break;
    await delay(20);
  }
  await resumed.waitForIdle();
  const waiting = resumed.prompt('wait');
  for (let attempt = 0; attempt < 150; attempt++) {
    if ((await readFile(log, 'utf8')).includes('"text":"wait"')) break;
    await delay(20);
  }
  await peer.prompt('/lc off');
  await delay(650);
  assert.deepEqual(resumed.getActiveToolNames(), []); // The native turn keeps its engine until it ends.
  await resumed.abort();
  await waiting;
  assert.ok(resumed.messages.some(m => m.role === 'assistant' && m.stopReason === 'aborted'));
  assert.ok(resumed.getActiveToolNames().includes('pi_must_not_run'));
  await peer.prompt('/lc on');
  await resumed.prompt('/local-cli new');
  await resumed.prompt('new task after explicit reset');
  const requests = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(requests.some(row => row.method === 'thread/resume'));
  assert.deepEqual(requests.filter(row => row.method === 'turn/start').map(row => row.params.input[0].text), [
    'write-file', '/skill:pi-only raw request', 'new input after Pi restart', '/plugin list', 'wait', 'new task after explicit reset',
  ]);
  // Verify real Pi SDK SessionManager handoff: prior non-official messages are
  // handed off once on entry, while Pi JSONL keeps only the raw user message,
  // and subsequent official turns send raw input until new non-official turns arrive.
  const handoffManager = sdk.SessionManager.create(cwd, join(root, 'handoff-sessions'));
  handoffManager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'PRIOR_PI_USER_REQUEST' }], timestamp: Date.now() });
  handoffManager.appendMessage({
    role: 'assistant', api: 'openai-completions', provider: 'other', model: 'other-model',
    content: [{ type: 'text', text: 'PRIOR_PI_ASSISTANT_REPLY' }], stopReason: 'stop', timestamp: Date.now(),
    usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  const handoffSession = await open(handoffManager);
  await handoffSession.prompt('continue in official');
  await handoffSession.prompt('second official turn');
  handoffManager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'INTERLEAVED_OTHER_MODEL' }], timestamp: Date.now() });
  handoffManager.appendMessage({
    role: 'assistant', api: 'openai-completions', provider: 'other', model: 'other-model',
    content: [{ type: 'text', text: 'INTERLEAVED_REPLY' }], stopReason: 'stop', timestamp: Date.now(),
    usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  await handoffSession.prompt('back to official');
  const allTurns = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse).filter(row => row.method === 'turn/start').map(row => row.params.input[0].text);
  const [firstHandoff, secondDirect, thirdDelta] = allTurns.slice(-3);
  assert.match(firstHandoff, /^<handoff_context>[\s\S]*PRIOR_PI_USER_REQUEST[\s\S]*PRIOR_PI_ASSISTANT_REPLY[\s\S]*<\/handoff_context>\n\ncontinue in official$/);
  assert.equal(secondDirect, 'second official turn');
  assert.match(thirdDelta, /^<handoff_context>[\s\S]*Incremental Pi conversation handoff[\s\S]*INTERLEAVED_OTHER_MODEL[\s\S]*INTERLEAVED_REPLY[\s\S]*<\/handoff_context>\n\nback to official$/);
  assert.doesNotMatch(thirdDelta, /PRIOR_PI_USER_REQUEST|second official turn/);
  const handoffEntries = (await readFile(handoffManager.getSessionFile(), 'utf8')).trim().split('\n').map(JSON.parse);
  const handoffUserTexts = handoffEntries.filter(e => e.type === 'message' && e.message.role === 'user').map(e => JSON.stringify(e.message.content));
  assert.ok(handoffUserTexts.every(t => !t.includes('<handoff_context>')));
  console.log('Pi SDK integration passed: cross-session global on/off, session overrides, context handoff, native tools, raw input, Pi JSONL history, thread recovery, standard abort and explicit reset; no Pi tool execution.');
} finally {
  for (const session of sessions) {
    try { await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); } catch { /* May already be disposed. */ }
    session.dispose();
  }
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
}

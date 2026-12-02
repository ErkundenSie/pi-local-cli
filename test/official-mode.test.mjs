import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createOfficialRunner, officialStateType } from '../lib/official-runner.mjs';
import { installOfficialMode } from '../lib/official-mode.mjs';
import { createModeSettings } from '../lib/mode-settings.mjs';
import { officialInteraction } from '../lib/official-interaction.mjs';
import { launchAgent } from '../lib/launch.mjs';

const fixture = fileURLToPath(new URL('./fixture-official.mjs', import.meta.url));
async function harness(t, agent = 'codex', mode = 'normal') {
  const root = await mkdtemp(join(tmpdir(), 'pi-official-test-'));
  const cwd = join(root, 'project');
  const log = join(root, 'native.log');
  await mkdir(cwd);
  const command = { path: process.execPath, args: [fixture, agent, log, mode] };
  await writeFile(join(root, '.local-agents.json'), JSON.stringify({ executables: agent === 'claude'
    ? { claude: process.execPath, claudeAdapter: command } : { [agent]: command } }));
  const runners = [];
  t.after(async () => {
    for (const runner of runners) runner.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  });
  const events = [], states = [];
  let saved;
  function open() {
    const runner = createOfficialRunner(root);
    runners.push(runner);
    return { runner, ask: (text, options = {}) => runner.run({ scope: 'pi-session', modelId: `${agent}-default`, cwd, text,
      saved, onEvent: event => events.push(event), onState: state => { saved = state; states.push(state); }, ...options }) };
  }
  return { root, cwd, log, open, events, states, rows: async () => (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse) };
}

for (const agent of ['codex', 'antigravity', 'grok', 'claude']) {
  test(`${agent}: native tools run in the real project and follow-ups send only new user input`, async t => {
    const h = await harness(t, agent);
    const client = h.open();
    const ready = await client.ask('write-file');
    assert.equal(ready.status, 'ready');
    assert.match(await readFile(join(h.cwd, 'native-tool-proof.txt'), 'utf8'), /without any Pi tool/);
    await client.ask('a new question');
    const rows = await h.rows();
    assert.equal(rows.filter(row => row.launch).length, 1);
    assert.equal(rows.find(row => row.launch).cwd, h.cwd);
    assert.ok(h.events.some(e => e.type === 'tool'));
    const prompts = rows.filter(row => ['turn/start', 'session/prompt'].includes(row.method));
    assert.deepEqual(prompts.map(row => (row.params.input ?? row.params.prompt)[0].text), ['write-file', 'a new question']);
    assert.doesNotMatch(JSON.stringify(rows), /local_cli_tools|gateway-settings|gateway-agent|disableAllHooks|features\.plugins=false/);
    if (agent === 'codex') {
      const start = rows.find(row => row.method === 'thread/start').params;
      for (const field of ['ephemeral', 'sandbox', 'approvalPolicy', 'modelProvider']) assert.equal(start[field], undefined);
    } else {
      assert.deepEqual(rows.find(row => row.method === 'session/new').params.mcpServers, []);
      assert.equal(rows.some(row => row.method === 'session/set_mode'), false);
    }
  });
}

for (const agent of ['codex', 'antigravity']) {
  test(`${agent}: resumes the official session after restart without replaying Pi history`, async t => {
    const h = await harness(t, agent);
    const before = h.open();
    const ready = await before.ask('private first message');
    before.runner.stop();
    h.events.length = 0;
    const after = h.open();
    const result = await after.ask('new message after restart');
    assert.equal(result.nativeSessionId, ready.nativeSessionId);
    assert.ok((await h.rows()).some(row => row.method === (agent === 'codex' ? 'thread/resume' : 'session/resume')));
    assert.doesNotMatch(h.events.filter(e => e.type === 'text').map(e => e.text).join(''), /old history|private first message/);
  });
}

test('supports ACP session/load and refuses unsupported recovery instead of replaying tasks', async t => {
  const h = await harness(t, 'antigravity', 'load');
  const before = h.open();
  await before.ask('first');
  before.runner.stop();
  await h.open().ask('second');
  assert.ok((await h.rows()).some(row => row.method === 'session/load'));
  const unsupported = await harness(t, 'antigravity', 'no-resume');
  const one = unsupported.open();
  await one.ask('only once');
  one.runner.stop();
  await assert.rejects(unsupported.open().ask('second'), /did not advertise session recovery/);
  assert.equal((await unsupported.rows()).filter(row => row.method === 'session/prompt').length, 1);
});

test('a cancelled native turn is never retried as text-only or replayed on the next input', async t => {
  const h = await harness(t, 'antigravity', 'cancelled');
  const client = h.open();
  await assert.rejects(client.ask('do native work'), /No retry was sent/);
  await assert.rejects(h.open().ask('next'), /previous native turn/);
  assert.equal((await h.rows()).filter(row => row.method === 'session/prompt').length, 1);
});

test('stop interrupts a running native task and leaves an explicit uncertain recovery state', async t => {
  const h = await harness(t);
  const client = h.open();
  const pending = client.ask('wait');
  while (!h.states.some(s => s.nativeSessionId)) await delay(15);
  await assert.rejects(client.ask('duplicate'), /busy/);
  client.runner.reset('pi-session');
  await assert.rejects(pending, /stopped|closed|interrupted/i);
  assert.equal(h.states.at(-1).status, 'uncertain');
});

test('official launches preserve all native CLI flags and settings without a Pi gateway', async t => {
  const h = await harness(t);
  const launch = launchAgent(h.root, 'codex', h.cwd, { official: true });
  assert.deepEqual(launch.args.slice(4), ['app-server', '--listen', 'stdio://']);
  assert.throws(() => launchAgent(h.root, 'codex', h.cwd, { official: true, gateway: true }), /cannot attach/);
});

test('native approval is relayed to the user and never auto-approved', async t => {
  for (const agent of ['codex', 'antigravity']) {
    const h = await harness(t, agent);
    const seen = [];
    const ctx = { hasUI: true, ui: { select: async (title, options) => { seen.push(title); return options[0]; } } };
    await h.open().ask('permission', { interact: (method, params, signal) => officialInteraction(ctx, method, params, signal) });
    assert.equal(seen.length, 1);
    assert.ok(h.events.some(e => e.text === 'approved native tool'));
  }
  const noUI = { hasUI: false, ui: {} };
  assert.deepEqual(await officialInteraction(noUI, 'item/commandExecution/requestApproval', {}, new AbortController().signal), { decision: 'decline' });
});

function fakeStream() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const events = [];
  return { events, push(event) { events.push(event); if (event.type === 'done' || event.type === 'error') resolve(event.message ?? event.error); },
    end() {}, result: () => promise };
}

function fakePi() {
  const handlers = new Map(), entries = [], messages = [], notices = [];
  let activeTools = ['pi-tool'];
  const ctx = { cwd: tmpdir(), model: { provider: 'local-cli', id: 'codex-default' }, thinkingLevel: 'off',
    sessionManager: { getSessionId: () => 'fake-session', getBranch: () => entries },
    hasUI: true, abort() {}, ui: { setStatus() {}, setWidget() {}, notify: (...args) => notices.push(args) } };
  const pi = { on: (name, fn) => handlers.set(name, fn), registerFlag() {}, getFlag: () => false,
    getActiveTools: () => [...activeTools], setActiveTools: tools => { activeTools = tools; },
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    sendMessage: (message, options) => { assert.equal(options.triggerTurn, false); messages.push(message); },
  };
  return { pi, ctx, handlers, entries, messages, notices };
}

test('on/off change all following sessions while explicit session commands remain local', async () => {
  const settings = createModeSettings();
  const open = () => {
    const h = fakePi();
    const mode = installOfficialMode(h.pi, tmpdir(), { modeSettings: settings, runner: { busy: () => false, reset() {}, stop() {} } });
    h.handlers.get('session_start')({}, h.ctx);
    return { ...h, mode };
  };
  const a = open(), b = open();
  a.entries.push({ type: 'custom', customType: 'pi-local-cli:mode', data: { mode: 'official' } });
  b.entries.push({ type: 'custom', customType: 'pi-local-cli:mode', data: { mode: 'pi' } });
  await a.mode.command('on', a.ctx);
  assert.equal(a.mode.enabled(a.ctx), true);
  assert.equal(b.mode.enabled(b.ctx), true); // Old on/off entries no longer pin a chat.
  assert.equal(a.entries.length, 1); // Global commands do not add session overrides.
  assert.deepEqual(b.pi.getActiveTools(), []);
  const fresh = open();
  assert.equal(fresh.mode.enabled(fresh.ctx), true);
  await b.mode.command('session off', b.ctx);
  assert.equal(b.mode.enabled(b.ctx), false);
  assert.equal(a.mode.enabled(a.ctx), true);
  assert.equal(b.entries.at(-1).data.scope, 'session');
  await a.mode.command('off', a.ctx);
  assert.equal(a.mode.enabled(a.ctx), false);
  assert.equal(fresh.mode.enabled(fresh.ctx), false);
  assert.deepEqual(fresh.pi.getActiveTools(), ['pi-tool']);
  await b.mode.command('session on', b.ctx);
  assert.equal(b.mode.enabled(b.ctx), true);
  await b.mode.command('session default', b.ctx);
  assert.equal(b.mode.enabled(b.ctx), false);
  await a.mode.command('on', a.ctx);
  assert.equal(b.mode.enabled(b.ctx), true);
  for (const h of [a, b, fresh]) h.handlers.get('session_shutdown')();
});

test('a global change waits for another session to finish its current Pi or native turn', async () => {
  const settings = createModeSettings();
  settings.set('pi');
  const a = fakePi(), b = fakePi();
  const runner = () => ({ busy: () => false, reset() {}, stop() {} });
  const control = installOfficialMode(a.pi, tmpdir(), { modeSettings: settings, runner: runner() });
  const other = installOfficialMode(b.pi, tmpdir(), { modeSettings: settings, runner: runner() });
  b.handlers.get('session_start')({}, b.ctx);
  b.handlers.get('input')({ text: 'Pi task' }, b.ctx);
  await control.command('on', a.ctx);
  assert.equal(other.enabled(b.ctx), false);
  assert.deepEqual(b.pi.getActiveTools(), ['pi-tool']);
  assert.equal(b.handlers.get('before_agent_start')({}, b.ctx), undefined);
  b.handlers.get('agent_end')({}, b.ctx);
  assert.equal(other.enabled(b.ctx), true);
  assert.deepEqual(b.pi.getActiveTools(), []);
  b.handlers.get('input')({ text: 'Official task' }, b.ctx);
  await control.command('off', a.ctx);
  assert.equal(other.enabled(b.ctx), true);
  assert.deepEqual(b.handlers.get('before_agent_start')({}, b.ctx), { systemPrompt: '' });
  b.handlers.get('agent_end')({}, b.ctx);
  assert.equal(other.enabled(b.ctx), false);
  assert.deepEqual(b.pi.getActiveTools(), ['pi-tool']);
  a.handlers.get('session_shutdown')();
  b.handlers.get('session_shutdown')();
});

test('persisted global off overrides the official environment fallback and session default follows it', async () => {
  const original = process.env.PI_LOCAL_CLI_MODE;
  process.env.PI_LOCAL_CLI_MODE = 'official';
  try {
    const h = fakePi(), settings = createModeSettings();
    const mode = installOfficialMode(h.pi, tmpdir(), { modeSettings: settings, runner: { busy: () => false, reset() {}, stop() {} } });
    assert.equal(mode.enabled(h.ctx), true);
    await mode.command('off', h.ctx);
    assert.equal(mode.enabled(h.ctx), false);
    await mode.command('session on', h.ctx);
    assert.equal(mode.enabled(h.ctx), true);
    await mode.command('session default', h.ctx);
    assert.equal(mode.enabled(h.ctx), false);
    assert.match(mode.help(h.ctx), /Global: Pi/);
    h.handlers.get('session_shutdown')();
  } finally {
    if (original === undefined) delete process.env.PI_LOCAL_CLI_MODE;
    else process.env.PI_LOCAL_CLI_MODE = original;
  }
});

test('the bare command opens a native mode menu; selections and short aliases share the saved mode', async () => {
  const h = fakePi();
  let choose = 0;
  h.ctx.ui.select = async (title, options) => {
    assert.match(title, /Current: (Pi|Official)/);
    assert.match(options[0], /官方工具/);
    return options[choose];
  };
  const mode = installOfficialMode(h.pi, tmpdir(), { runner: { busy: () => false, reset() {}, stop() {} } });
  assert.equal(await mode.command('', h.ctx), true);
  assert.equal(mode.enabled(h.ctx), true);
  choose = 1;
  await mode.command('mode', h.ctx);
  assert.equal(mode.enabled(h.ctx), false);
  await mode.command('on', h.ctx);
  assert.equal(mode.enabled(h.ctx), true);
  await mode.command('off', h.ctx);
  assert.equal(mode.enabled(h.ctx), false);
});

test('cancelling the menu and selecting the current mode preserve the native session', async () => {
  const h = fakePi();
  let resets = 0;
  const mode = installOfficialMode(h.pi, tmpdir(), { runner: { busy: () => false, reset() { resets++; }, stop() {} } });
  h.ctx.ui.select = async () => undefined;
  await mode.command('', h.ctx);
  assert.equal(h.entries.length, 0);
  h.ctx.ui.select = async (_title, options) => options[1];
  await mode.command('', h.ctx);
  assert.equal(resets, 0);
  assert.equal(h.entries.length, 0);
});

test('help and non-interactive commands show shortcuts without changing modes or starting a task', async () => {
  const h = fakePi();
  h.ctx.hasUI = false;
  const mode = installOfficialMode(h.pi, tmpdir(), { runner: { busy: () => false, reset() { throw new Error('Unexpected reset'); }, stop() {} } });
  await mode.command('', h.ctx);
  await mode.command('help', h.ctx);
  assert.equal(h.entries.length, 0);
  assert.equal(h.notices.length, 2);
  assert.ok(h.notices.every(([message]) => /\/lc on/.test(message) && /\/lc off/.test(message)));
});

test('Codex thinking high → off explicitly restores the native default, including after resume and model switches', async t => {
  const h = await harness(t, 'codex');
  let client = h.open();
  await client.ask('first', { effort: 'high' });
  client.runner.stop();
  client = h.open();
  await client.ask('second', { effort: 'off' });
  await client.ask('new model', { modelId: 'codex-alternate-model', effort: 'off' });
  const turns = (await h.rows()).filter(row => row.method === 'turn/start');
  assert.equal(turns[0].params.effort, 'high');
  assert.equal(turns[1].params.effort, 'low');
  assert.equal(turns[2].params.effort, 'medium');
});

test('ACP thinking high → off restores the native default, including after resume', async t => {
  const h = await harness(t, 'antigravity', 'effort');
  let client = h.open();
  await client.ask('first', { effort: 'high' });
  assert.deepEqual(h.states.at(-1).effortDefault, { model: 'default', value: 'low' });
  client.runner.stop();
  client = h.open();
  await client.ask('after restart', { effort: 'off' });
  await client.ask('high again', { effort: 'high' });
  await client.ask('default again', { effort: 'off' });
  assert.deepEqual((await h.rows()).filter(row => row.method === 'session/set_config_option' && row.params.configId === 'effort').map(row => row.params.value), ['high', 'low', 'high', 'low']);
});

test('mode status is published in both modes and switching during a pending turn is refused', async () => {
  const h = fakePi(), statuses = [];
  h.ctx.ui.setStatus = (key, text) => statuses.push({ key, text });
  const mode = installOfficialMode(h.pi, tmpdir(), { runner: { busy: () => false, reset() {}, stop() {} } });
  h.handlers.get('session_start')({}, h.ctx);
  assert.equal(statuses.at(-1).text, 'Local CLI · Pi tools');
  await mode.command('mode official', h.ctx);
  assert.equal(statuses.at(-1).text, 'Local CLI · official tools');
  h.handlers.get('input')({ text: 'pending' }, h.ctx);
  await assert.rejects(mode.command('mode pi', h.ctx), /Stop the current turn/);
  h.handlers.get('agent_end')({}, h.ctx);
  await mode.command('mode pi', h.ctx);
  assert.equal(statuses.at(-1).text, 'Local CLI · Pi tools');
});

test('the mode switch captures raw input and streams native output without forwarding Pi context or tools', async () => {
  const h = fakePi();
  const received = [];
  const runner = { busy: () => false, reset() {}, stop() {}, async run(request) {
    received.push(request);
    request.onEvent({ type: 'text', text: 'native answer' });
    return { version: 1, scope: 'fake-session', nativeSessionId: 'native-id', status: 'ready' };
  } };
  const mode = installOfficialMode(h.pi, tmpdir(), { runner, createStream: fakeStream });
  assert.deepEqual(await h.handlers.get('input')({ text: 'Pi mode' }, h.ctx), { action: 'continue' });
  h.handlers.get('agent_end')({}, h.ctx);
  await mode.command('mode official', h.ctx);
  assert.equal(mode.enabled(h.ctx), true);
  assert.deepEqual(h.pi.getActiveTools(), []);
  assert.deepEqual(await h.handlers.get('input')({ text: '/skill:official-skill raw prompt', images: [] }, h.ctx), { action: 'continue' });
  const stream = mode.stream(h.ctx.model, { systemPrompt: 'Pi secret prompt', tools: [{ name: 'pi_tool' }], messages: [{ role: 'user', content: 'Pi-expanded skill contents' }] }, { sessionId: 'fake-session' });
  const reply = await stream.result();
  assert.equal(received[0].text, '/skill:official-skill raw prompt');
  assert.equal(received[0].tools, undefined);
  assert.doesNotMatch(JSON.stringify(received[0]), /Pi secret prompt|Pi-expanded skill contents|pi_tool/);
  assert.equal(reply.content[0].text, 'native answer');
  assert.equal(stream.events.some(e => e.type.startsWith('toolcall')), false);
  assert.equal(h.messages.length, 0);
  assert.ok(h.entries.some(e => e.customType === officialStateType && e.data.nativeSessionId === 'native-id'));
  assert.deepEqual(h.handlers.get('session_before_compact')({}, h.ctx), { cancel: true });
  assert.equal(h.handlers.get('tool_call')({}, h.ctx).block, true);
  const retry = await mode.stream(h.ctx.model, {}, { sessionId: 'fake-session' }).result();
  assert.equal(retry.stopReason, 'error');
  assert.match(retry.errorMessage, /newly submitted user input/);
  assert.equal(received.length, 1);
  h.handlers.get('agent_end')({}, h.ctx);
  await mode.command('mode pi', h.ctx);
  assert.equal(mode.enabled(h.ctx), false);
  assert.deepEqual(h.pi.getActiveTools(), ['pi-tool']);
  assert.deepEqual(await h.handlers.get('input')({ text: 'normal Pi prompt' }, h.ctx), { action: 'continue' });
});

test('native mode applies only to Local CLI and branch navigation invalidates native reuse', async () => {
  const h = fakePi();
  let resets = 0;
  const runner = { busy: () => false, reset() { resets++; }, stop() {} };
  const mode = installOfficialMode(h.pi, tmpdir(), { runner });
  await mode.command('official on', h.ctx);
  h.ctx.model = { provider: 'another-provider' };
  assert.deepEqual(await h.handlers.get('input')({ text: 'other provider' }, h.ctx), { action: 'continue' });
  h.handlers.get('session_tree')({}, h.ctx);
  assert.equal(h.entries.at(-1).data.status, 'reset');
  assert.ok(resets >= 2);
});

test('forwards official questions and MCP forms only after user input', async () => {
  const signal = new AbortController().signal;
  const ctx = { hasUI: true, ui: {
    select: async (_title, options) => options.at(-1),
    input: async () => '{"region":"eu"}',
    notify() {},
  } };
  assert.deepEqual(await officialInteraction(ctx, 'mcpServer/elicitation/request', { request: {
    mode: 'form', message: 'Choose region', requestedSchema: { type: 'object' },
  } }, signal), { action: 'accept', content: { region: 'eu' } });
  assert.deepEqual(await officialInteraction(ctx, 'mcpServer/elicitation/request', { mode: 'url', url: 'https://example.invalid/login' }, signal), { action: 'accept' });
  assert.deepEqual(await officialInteraction(ctx, 'item/tool/requestUserInput', { questions: [{ id: 'region', question: 'Region?' }] }, signal), {
    answers: { region: { answers: ['{"region":"eu"}'] } },
  });
  const noUI = { hasUI: false, ui: {} };
  assert.deepEqual(await officialInteraction(noUI, 'mcpServer/elicitation/request', { mode: 'url' }, signal), { action: 'cancel' });
});

test('refused native resume never starts a replacement thread or resends the task', async t => {
  const h = await harness(t, 'codex', 'refuse');
  const one = h.open();
  await one.ask('first task');
  one.runner.stop();
  await assert.rejects(h.open().ask('next task'), /resume refused/);
  const rows = await h.rows();
  assert.equal(rows.filter(row => row.method === 'thread/start').length, 1);
  assert.equal(rows.filter(row => row.method === 'turn/start').length, 1);
});

for (const agent of ['codex', 'antigravity']) {
  test(`${agent}: changing models keeps the same native conversation`, async t => {
    const h = await harness(t, agent);
    const client = h.open();
    const first = await client.ask('first');
    const next = await client.ask('with another model', { modelId: `${agent}-alternate-model` });
    assert.equal(next.nativeSessionId, first.nativeSessionId);
    const rows = await h.rows();
    assert.equal(rows.filter(row => ['thread/start', 'session/new'].includes(row.method)).length, 1);
    const change = rows.findLast(row => row.method === (agent === 'codex' ? 'turn/start' : 'session/set_config_option'));
    assert.equal(agent === 'codex' ? change.params.model : change.params.value, 'alternate-model');
  });
}

test('changed launch identity prevents recovery under a different executable/login home', async t => {
  const h = await harness(t);
  const one = h.open();
  const ready = await one.ask('first');
  one.runner.stop();
  await assert.rejects(h.open().ask('second', { saved: { ...ready, launchHash: 'different-launch' } }), /executable or login directory changed/);
  assert.equal((await h.rows()).filter(row => row.launch).length, 1);
});

test('official mode hands off prior Pi turns, syncs only incremental deltas on return, and respects /lc handoff off', async () => {
  const h = fakePi();
  h.ctx.sessionManager.getSessionFile = () => '/tmp/pi-chat.jsonl';
  const received = [];
  const runner = { busy: () => false, reset() {}, stop() {}, async run(request) {
    received.push(request);
    request.onEvent({ type: 'text', text: 'native reply' });
    return { version: 1, scope: 'fake-session', agent: 'codex', cwd: request.cwd, nativeSessionId: 'thr-1', canResume: true, status: 'ready' };
  } };
  const settings = createModeSettings();
  const mode = installOfficialMode(h.pi, tmpdir(), { runner, modeSettings: settings, createStream: fakeStream });
  await mode.command('on', h.ctx);

  // Prior Pi turns from another model.
  h.entries.push(
    { type: 'message', id: 'u1', message: { role: 'user', content: 'PRIOR_MODEL_TASK' } },
    { type: 'message', id: 'a1', message: { role: 'assistant', provider: 'anthropic', content: [{ type: 'text', text: 'PRIOR_MODEL_REPLY' }] } },
  );

  // First official turn gets a full handoff.
  await h.handlers.get('input')({ text: 'Continue in Codex' }, h.ctx);
  h.entries.push({ type: 'message', id: 'u2', message: { role: 'user', content: 'Continue in Codex' } });
  const reply1 = await mode.stream(h.ctx.model, {}, { sessionId: 'fake-session' }).result();
  h.entries.push({ type: 'message', id: 'a2', message: reply1 });
  h.handlers.get('agent_end')({}, h.ctx);

  assert.match(received[0].text, /^<handoff_context>/);
  assert.match(received[0].text, /PRIOR_MODEL_TASK/);
  assert.match(received[0].text, /PRIOR_MODEL_REPLY/);
  assert.match(received[0].text, /\/tmp\/pi-chat\.jsonl/);
  assert.ok(received[0].text.endsWith('</handoff_context>\n\nContinue in Codex'));
  assert.deepEqual(h.entries.findLast(e => e.customType === officialStateType).data.handoff, { kind: 'full', turns: 1 });

  // Immediate follow-up in the same official CLI sends raw input without handoff.
  await h.handlers.get('input')({ text: 'Follow up directly' }, h.ctx);
  h.entries.push({ type: 'message', id: 'u3', message: { role: 'user', content: 'Follow up directly' } });
  const reply2 = await mode.stream(h.ctx.model, {}, { sessionId: 'fake-session' }).result();
  h.entries.push({ type: 'message', id: 'a3', message: reply2 });
  h.handlers.get('agent_end')({}, h.ctx);

  assert.equal(received[1].text, 'Follow up directly');
  assert.equal(h.entries.findLast(e => e.customType === officialStateType).data.handoff, undefined);

  // Switch away to another model for one turn, then return to Codex: only delta is sent.
  h.entries.push(
    { type: 'message', id: 'u4', message: { role: 'user', content: 'SIDE_TRIP_QUESTION' } },
    { type: 'message', id: 'a4', message: { role: 'assistant', provider: 'anthropic', content: [{ type: 'text', text: 'SIDE_TRIP_ANSWER' }] } },
  );
  await h.handlers.get('input')({ text: 'Resume Codex' }, h.ctx);
  h.entries.push({ type: 'message', id: 'u5', message: { role: 'user', content: 'Resume Codex' } });
  const reply3 = await mode.stream(h.ctx.model, {}, { sessionId: 'fake-session' }).result();
  h.entries.push({ type: 'message', id: 'a5', message: reply3 });
  h.handlers.get('agent_end')({}, h.ctx);

  assert.match(received[2].text, /Incremental Pi conversation handoff/);
  assert.match(received[2].text, /SIDE_TRIP_QUESTION/);
  assert.match(received[2].text, /SIDE_TRIP_ANSWER/);
  assert.doesNotMatch(received[2].text, /PRIOR_MODEL_TASK|Follow up directly/);
  assert.deepEqual(h.entries.findLast(e => e.customType === officialStateType).data.handoff, { kind: 'delta', turns: 1 });

  // Disabling handoff stops automatic context injection.
  await mode.command('handoff off', h.ctx);
  h.entries.push(
    { type: 'message', id: 'u6', message: { role: 'user', content: 'SHOULD_NOT_SYNC' } },
    { type: 'message', id: 'a6', message: { role: 'assistant', provider: 'anthropic', content: [{ type: 'text', text: 'HIDDEN' }] } },
  );
  await h.handlers.get('input')({ text: 'Raw when disabled' }, h.ctx);
  await mode.stream(h.ctx.model, {}, { sessionId: 'fake-session' }).result();
  h.handlers.get('agent_end')({}, h.ctx);

  assert.equal(received[3].text, 'Raw when disabled');
  await mode.command('handoff on', h.ctx);
  assert.equal(settings.getHandoff(), true);
});

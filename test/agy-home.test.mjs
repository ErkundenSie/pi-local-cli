import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agyEnvironment, agyHome, agyHomeDiagnostic } from '../lib/agy-home.mjs';
import { launchAgent, listAgents } from '../lib/launch.mjs';

function setHome(t, value) {
  const previous = process.env.PI_LOCAL_CLI_AGY_HOME;
  if (value === undefined) delete process.env.PI_LOCAL_CLI_AGY_HOME;
  else process.env.PI_LOCAL_CLI_AGY_HOME = value;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_LOCAL_CLI_AGY_HOME;
    else process.env.PI_LOCAL_CLI_AGY_HOME = previous;
  });
}

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-agy-home-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('inherits the process home unless an override is explicitly set', t => {
  setHome(t, undefined);
  const env = { HOME: 'existing-home', XDG_CONFIG_HOME: 'existing-config' };
  assert.equal(agyHome(), homedir());
  assert.equal(agyEnvironment(env), env);
  assert.match(agyHomeDiagnostic(), /\(inherited\)/);
});

test('uses the same explicit home for ACP, catalog, and quota without changing Pi or other CLIs', async t => {
  const root = await directory(t);
  setHome(t, root);
  await writeFile(join(root, '.local-agents.json'), JSON.stringify({ executables: {
    antigravity: process.execPath, codex: process.execPath,
  } }));
  const original = process.env.HOME;
  for (const options of [{ gateway: true }, { catalogOnly: true }, { quotaOnly: true }]) {
    const { env } = launchAgent(root, 'antigravity', root, options);
    assert.equal(env.HOME, root);
    assert.equal(env.PI_LOCAL_CLI_AGY_HOME, undefined);
    if (process.platform === 'win32') {
      assert.equal(env.USERPROFILE, root);
      assert.equal(env.APPDATA, join(root, 'AppData', 'Roaming'));
      assert.equal(env.LOCALAPPDATA, join(root, 'AppData', 'Local'));
    }
  }
  assert.equal(process.env.HOME, original);
  assert.equal(launchAgent(root, 'codex', root).env.HOME, original);
  assert.match(agyHomeDiagnostic(), /PI_LOCAL_CLI_AGY_HOME/);
});

test('checks Google routing configuration in the selected home', async t => {
  const root = await directory(t);
  setHome(t, root);
  await writeFile(join(root, '.local-agents.json'), JSON.stringify({ executables: { antigravity: process.execPath } }));
  await writeFile(join(root, '.env'), 'GOOGLE_GEMINI_BASE_URL=https://example.invalid\n');
  assert.throws(() => launchAgent(root, 'antigravity', tmpdir(), { catalogOnly: true }), /Custom inference route/);
});

test('discovers agy inside the explicitly selected home', async t => {
  const root = await directory(t);
  setHome(t, root);
  const bin = join(root, '.local', 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, process.platform === 'win32' ? 'agy.exe' : 'agy'), '', { mode: 0o755 });
  assert.equal(listAgents(root).find(row => row.id === 'antigravity').available, true);
});

test('invalid or nonexistent home overrides fail clearly instead of falling back to another login', async t => {
  const root = await directory(t);
  for (const value of ['relative-home', join(root, 'missing')]) {
    await t.test(value, sub => {
      setHome(sub, value);
      assert.throws(() => agyHome(), /existing absolute home directory/);
      const row = listAgents(root).find(row => row.id === 'antigravity');
      assert.equal(row.available, false);
      assert.match(row.hint, /PI_LOCAL_CLI_AGY_HOME/);
    });
  }
});

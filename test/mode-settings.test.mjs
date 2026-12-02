import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createModeSettings } from '../lib/mode-settings.mjs';

async function settingsFile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-mode-settings-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }));
  return join(root, 'local-cli', 'mode.json');
}

test('global mode survives fresh readers and changes without relying on process environment', async t => {
  const file = await settingsFile(t);
  const first = createModeSettings(file);
  assert.equal(first.get(), undefined);
  first.set('official');
  assert.equal(createModeSettings(file).get(), 'official');
  createModeSettings(file).set('pi');
  assert.equal(first.get(), 'pi');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, mode: 'pi' });
});

test('another settings instance observes an atomic replacement and can unsubscribe', async t => {
  const file = await settingsFile(t);
  const writer = createModeSettings(file), reader = createModeSettings(file);
  writer.set('official');
  let unsubscribe, timeout;
  try {
    await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Global mode change was not observed')), 5000);
      unsubscribe = reader.subscribe(() => {
        if (reader.get() === 'pi') resolve();
      });
      writer.set('pi');
    });
  } finally { clearTimeout(timeout); unsubscribe?.(); }
  assert.equal(reader.get(), 'pi');
});

test('invalid or broken settings are reported instead of silently changing execution mode', async t => {
  const file = await settingsFile(t), settings = createModeSettings(file);
  settings.set('official');
  assert.throws(() => settings.set('typo'), /Invalid Local CLI mode/);
  assert.equal(settings.get(), 'official');
  await writeFile(file, '{broken');
  assert.throws(() => settings.get(), /Invalid Local CLI global mode settings/);
  await writeFile(file, JSON.stringify({ version: 1, mode: 'typo' }));
  assert.throws(() => settings.get(), /Invalid Local CLI global mode settings/);
  await writeFile(file, JSON.stringify({ version: 1, handoff: 'yes' }));
  assert.throws(() => settings.getHandoff(), /Invalid Local CLI global mode settings/);
});

test('handoff setting persists alongside global mode without breaking existing mode files', async t => {
  const file = await settingsFile(t);
  const first = createModeSettings(file);
  assert.equal(first.getHandoff(), undefined);
  first.setHandoff(false);
  assert.equal(createModeSettings(file).getHandoff(), false);
  assert.equal(createModeSettings(file).get(), undefined);
  first.set('official');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, mode: 'official', handoff: false });
  first.setHandoff(true);
  assert.equal(createModeSettings(file).get(), 'official');
  assert.equal(createModeSettings(file).getHandoff(), true);
  assert.throws(() => first.setHandoff('on'), /Invalid Local CLI handoff/);
});

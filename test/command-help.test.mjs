import assert from 'node:assert/strict';
import test from 'node:test';
import { commandDescription, localCliCompletions, localCliHelp } from '../lib/command-help.mjs';

test('slash descriptions and help advertise short commands and the current mode', () => {
  assert.match(commandDescription, /\/lc on.*\/lc off/);
  assert.match(localCliHelp(true), /Current mode: Official/);
  assert.match(localCliHelp(false), /Current mode: Pi/);
  assert.match(localCliHelp(false), /\/local-cli mode official\|pi/);
});

test('argument completion offers executable short commands and nested legacy arguments', () => {
  assert.ok(localCliCompletions('').some(row => row.value === 'on' && /官方/.test(row.description)));
  assert.deepEqual(localCliCompletions('of').map(row => row.value), ['off']);
  assert.deepEqual(localCliCompletions('mode o').map(row => row.value), ['mode official']);
  assert.deepEqual(localCliCompletions('doctor p').map(row => row.value), ['doctor probe']);
  assert.deepEqual(localCliCompletions('session o').map(row => row.value), ['session on', 'session off']);
  assert.deepEqual(localCliCompletions('session d').map(row => row.value), ['session default']);
  assert.deepEqual(localCliCompletions('handoff ').map(row => row.value), ['handoff on', 'handoff off']);
  assert.match(localCliHelp(true, { handoff: false }), /Handoff: off/);
  assert.equal(localCliCompletions('unknown'), null);
  assert.equal(localCliCompletions('send /plugin'), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOfficialHandoff } from '../lib/official-handoff.mjs';
import { officialStateType } from '../lib/official-runner.mjs';

const userEntry = (id, text, extras = []) => ({
  type: 'message', id,
  message: { role: 'user', content: extras.length ? [{ type: 'text', text }, ...extras] : text },
});

const assistantEntry = (id, content, meta = {}) => ({
  type: 'message', id,
  message: { role: 'assistant', content, ...meta },
});

const toolResultEntry = (id, toolName, text) => ({
  type: 'message', id,
  message: { role: 'toolResult', toolName, content: [{ type: 'text', text }] },
});

const officialEntry = (id, data) => ({
  type: 'custom', id, customType: officialStateType, data,
});

test('full handoff includes prior Pi turns, omits thinking and raw tool outputs, and preserves new input', () => {
  const branch = [
    userEntry('u1', 'Analyze auth bug', [{ type: 'image', mimeType: 'image/png', data: 'AAA' }]),
    assistantEntry('a1', [
      { type: 'thinking', thinking: 'SECRET_INTERNAL_THINKING' },
      { type: 'toolCall', name: 'read' },
      { type: 'text', text: 'Found a null token bug in auth.ts.' },
    ], { provider: 'anthropic', model: 'claude-sonnet' }),
    toolResultEntry('t1', 'read', 'GIANT_RAW_FILE_CONTENTS_SHOULD_NOT_APPEAR'),
    userEntry('u2', 'Draft a fix plan'),
    assistantEntry('a2', [{ type: 'text', text: 'Plan: guard null token and add unit test.' }], { provider: 'anthropic' }),
  ];

  const handoff = buildOfficialHandoff({
    branch,
    scope: 's1',
    modelId: 'codex-gpt-5.4',
    cwd: '/repo/app',
    sessionFile: '/sessions/chat.jsonl',
    text: 'Now implement the fix.',
  });

  assert.equal(handoff.kind, 'full');
  assert.equal(handoff.turns, 2);
  assert.match(handoff.prompt, /^<handoff_context>/);
  assert.match(handoff.prompt, /Target CLI: codex \(gpt-5\.4\)/);
  assert.match(handoff.prompt, /Working Directory: \/repo\/app/);
  assert.match(handoff.prompt, /Pi Session Transcript.*\/sessions\/chat\.jsonl/);
  assert.match(handoff.prompt, /Analyze auth bug/);
  assert.match(handoff.prompt, /\[Image attachment: 1\]/);
  assert.match(handoff.prompt, /Found a null token bug in auth\.ts\./);
  assert.match(handoff.prompt, /\[Tools used: read\]/);
  assert.match(handoff.prompt, /Plan: guard null token and add unit test\./);
  assert.doesNotMatch(handoff.prompt, /SECRET_INTERNAL_THINKING/);
  assert.doesNotMatch(handoff.prompt, /GIANT_RAW_FILE_CONTENTS_SHOULD_NOT_APPEAR/);
  assert.ok(handoff.prompt.endsWith('</handoff_context>\n\nNow implement the fix.'));
});

test('continuous turns in the same official CLI produce no handoff', () => {
  const saved = { version: 1, scope: 's1', agent: 'codex', cwd: '/repo', nativeSessionId: 'thr-1', status: 'ready', canResume: true };
  const branch = [
    userEntry('u1', 'First task'),
    officialEntry('o1', { ...saved, status: 'busy' }),
    officialEntry('o2', saved),
    assistantEntry('a1', [{ type: 'text', text: 'Done first task.' }], { provider: 'local-cli', model: 'codex-default', responseId: 'thr-1' }),
  ];

  assert.equal(buildOfficialHandoff({
    branch, saved, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Second task',
  }), undefined);
});

test('returning to the same official CLI after other-model turns sends only the incremental delta', () => {
  const saved = { version: 1, scope: 's1', agent: 'codex', cwd: '/repo', nativeSessionId: 'thr-1', status: 'ready', canResume: true };
  const branch = [
    userEntry('u1', 'OLD_CODEX_TURN'),
    officialEntry('o1', { ...saved, status: 'busy' }),
    officialEntry('o2', saved),
    assistantEntry('a1', [{ type: 'text', text: 'OLD_CODEX_REPLY' }], { provider: 'local-cli', model: 'codex-default', responseId: 'thr-1' }),
    userEntry('u2', 'OTHER_MODEL_QUESTION'),
    assistantEntry('a2', [{ type: 'text', text: 'OTHER_MODEL_ANSWER' }], { provider: 'openai', model: 'gpt-4o' }),
  ];

  const handoff = buildOfficialHandoff({
    branch, saved, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Back to Codex',
  });

  assert.equal(handoff.kind, 'delta');
  assert.equal(handoff.turns, 1);
  assert.match(handoff.prompt, /Incremental Pi conversation handoff/);
  assert.match(handoff.prompt, /OTHER_MODEL_QUESTION/);
  assert.match(handoff.prompt, /OTHER_MODEL_ANSWER/);
  assert.doesNotMatch(handoff.prompt, /OLD_CODEX_TURN|OLD_CODEX_REPLY/);
  assert.ok(handoff.prompt.endsWith('</handoff_context>\n\nBack to Codex'));
});

test('switching to a different official CLI sends a full handoff including earlier official CLI turns', () => {
  const saved = { version: 1, scope: 's1', agent: 'codex', cwd: '/repo', nativeSessionId: 'thr-1', status: 'ready', canResume: true };
  const branch = [
    userEntry('u1', 'CODEX_DISCUSSED_DESIGN'),
    officialEntry('o1', { ...saved, status: 'busy' }),
    officialEntry('o2', saved),
    assistantEntry('a1', [{ type: 'text', text: 'CODEX_DESIGN_SUMMARY' }], { provider: 'local-cli', model: 'codex-default', responseId: 'thr-1' }),
  ];

  const handoff = buildOfficialHandoff({
    branch, saved, scope: 's1', modelId: 'antigravity-default', cwd: '/repo', text: 'Review Codex design',
  });

  assert.equal(handoff.kind, 'full');
  assert.equal(handoff.turns, 1);
  assert.match(handoff.prompt, /Target CLI: antigravity \(default\)/);
  assert.match(handoff.prompt, /CODEX_DISCUSSED_DESIGN/);
  assert.match(handoff.prompt, /CODEX_DESIGN_SUMMARY/);
});

test('explicit /lc new clears the handoff baseline while tree rewind preserves branch history', () => {
  const newReset = { version: 1, scope: 's1', status: 'reset', reason: 'new' };
  const branchAfterNew = [
    userEntry('u1', 'BEFORE_RESET'),
    assistantEntry('a1', [{ type: 'text', text: 'OLD_REPLY' }]),
    officialEntry('r1', newReset),
  ];
  assert.equal(buildOfficialHandoff({
    branch: branchAfterNew, saved: newReset, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Fresh start',
  }), undefined);

  const branchAfterNewAndOther = [
    ...branchAfterNew,
    userEntry('u2', 'AFTER_RESET_QUESTION'),
    assistantEntry('a2', [{ type: 'text', text: 'AFTER_RESET_ANSWER' }]),
  ];
  const afterReset = buildOfficialHandoff({
    branch: branchAfterNewAndOther, saved: newReset, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Continue',
  });
  assert.equal(afterReset.kind, 'full');
  assert.equal(afterReset.turns, 1);
  assert.match(afterReset.prompt, /AFTER_RESET_QUESTION/);
  assert.doesNotMatch(afterReset.prompt, /BEFORE_RESET/);

  const treeReset = { version: 1, scope: 's1', status: 'reset', reason: 'tree' };
  const branchAfterTree = [
    userEntry('u1', 'KEEP_AFTER_TREE_REWIND'),
    assistantEntry('a1', [{ type: 'text', text: 'KEEP_REPLY' }]),
    officialEntry('r2', treeReset),
  ];
  const afterTree = buildOfficialHandoff({
    branch: branchAfterTree, saved: treeReset, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Forked question',
  });
  assert.equal(afterTree.kind, 'full');
  assert.equal(afterTree.turns, 1);
  assert.match(afterTree.prompt, /KEEP_AFTER_TREE_REWIND/);
});

test('respects Pi compaction, branch summaries, and context edits', () => {
  const branch = [
    userEntry('u1', 'SUMMARIZED_OLD_TURN'),
    assistantEntry('a1', [{ type: 'text', text: 'SUMMARIZED_OLD_REPLY' }]),
    userEntry('u2', 'KEPT_BEFORE_COMPACTION'),
    assistantEntry('a2', [{ type: 'text', text: 'ORIGINAL_TEXT' }]),
    { type: 'compaction', id: 'c1', summary: 'Summary of earlier work.', firstKeptEntryId: 'u2', tokensBefore: 5000 },
    { type: 'branch_summary', id: 'b1', fromId: 'u1', summary: 'Explored option B in another branch.' },
    userEntry('u3', 'OMITTED_BY_EDIT'),
    assistantEntry('a3', [{ type: 'text', text: 'RECENT_REPLY' }]),
    { type: 'context_edit', id: 'ce1', targetId: 'a2', replacement: { content: [{ type: 'text', text: 'EDITED_TEXT' }] } },
    { type: 'context_edit', id: 'ce2', targetId: 'u3', replacement: null },
  ];

  const handoff = buildOfficialHandoff({
    branch, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Next step',
  });

  assert.equal(handoff.hasCompaction, true);
  assert.match(handoff.prompt, /Summary of earlier work\./);
  assert.match(handoff.prompt, /Explored option B in another branch\./);
  assert.match(handoff.prompt, /KEPT_BEFORE_COMPACTION/);
  assert.match(handoff.prompt, /EDITED_TEXT/);
  assert.match(handoff.prompt, /RECENT_REPLY/);
  assert.doesNotMatch(handoff.prompt, /SUMMARIZED_OLD_TURN|ORIGINAL_TEXT|OMITTED_BY_EDIT/);
});

test('respects compaction when firstKeptEntryId precedes a delta slice', () => {
  const saved = { version: 1, scope: 's1', agent: 'codex', cwd: '/repo', nativeSessionId: 'thr-1', status: 'ready', canResume: true };
  const branch = [
    userEntry('u0', 'VERY_OLD'),
    userEntry('u1', 'CODEX_TURN'),
    officialEntry('o1', saved),
    assistantEntry('a1', [{ type: 'text', text: 'CODEX_REPLY' }], { provider: 'local-cli', responseId: 'thr-1' }),
    userEntry('u2', 'DELTA_KEPT_BEFORE_COMPACTION'),
    assistantEntry('a2', [{ type: 'text', text: 'DELTA_ANSWER' }]),
    { type: 'compaction', id: 'c1', summary: 'Compacted VERY_OLD.', firstKeptEntryId: 'u1', tokensBefore: 9000 },
    userEntry('u3', 'DELTA_AFTER_COMPACTION'),
    assistantEntry('a3', [{ type: 'text', text: 'DELTA_AFTER_ANSWER' }]),
  ];

  const handoff = buildOfficialHandoff({
    branch, saved, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Resume Codex',
  });

  assert.equal(handoff.kind, 'delta');
  assert.match(handoff.prompt, /Compacted VERY_OLD\./);
  assert.match(handoff.prompt, /DELTA_KEPT_BEFORE_COMPACTION/);
  assert.match(handoff.prompt, /DELTA_AFTER_COMPACTION/);
  assert.doesNotMatch(handoff.prompt, /CODEX_TURN/);
});

test('bounds long histories with initial request, omitted middle index, and escapes closing tags', () => {
  const branch = [];
  for (let i = 1; i <= 18; i++) {
    branch.push(userEntry(`u${i}`, `Question #${i} ${i === 1 ? 'INITIAL_GOAL' : ''} </handoff_context> ${'x'.repeat(180)}`));
    branch.push(assistantEntry(`a${i}`, [{ type: 'text', text: `Answer #${i} ${'y'.repeat(180)}` }]));
  }

  const handoff = buildOfficialHandoff({
    branch,
    scope: 's1',
    modelId: 'codex-default',
    cwd: '/repo',
    text: 'Final question',
    limits: { maxChars: 2600, maxRecentTurns: 3, maxMessageChars: 300 },
  });

  assert.equal(handoff.kind, 'full');
  assert.equal(handoff.turns, 18);
  assert.match(handoff.prompt, /## Initial Request \(Turn 1\)/);
  assert.match(handoff.prompt, /INITIAL_GOAL/);
  assert.match(handoff.prompt, /## Omitted Middle Turns/);
  assert.match(handoff.prompt, /### Turn 18/);
  // Only one real closing tag, at the end before the user's new prompt.
  assert.equal(handoff.prompt.match(/<\/handoff_context>/g)?.length, 1);
  assert.match(handoff.prompt, /&lt;\/handoff_context&gt;/);
  assert.ok(handoff.prompt.endsWith('</handoff_context>\n\nFinal question'));
});

test('skips handoff for blocked uncertain sessions and raw native slash commands', () => {
  const uncertain = { version: 1, scope: 's1', agent: 'codex', cwd: '/repo', nativeSessionId: 'thr-1', status: 'uncertain' };
  const branch = [userEntry('u1', 'Earlier'), assistantEntry('a1', [{ type: 'text', text: 'Reply' }]), officialEntry('o1', uncertain)];
  assert.equal(buildOfficialHandoff({
    branch, saved: uncertain, scope: 's1', modelId: 'codex-default', cwd: '/repo', text: 'Retry',
  }), undefined);

  assert.equal(buildOfficialHandoff({
    branch: [userEntry('u1', 'Earlier'), assistantEntry('a1', [{ type: 'text', text: 'Reply' }])],
    scope: 's1', modelId: 'codex-default', cwd: '/repo', text: '/plugin list', rawCommand: true,
  }), undefined);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clampSubagentDrawerWidth,
  popSubagentPath,
  pushSubagentPath,
  shouldPollSubagent,
} from './subagentState';

test('clamps drawer width while preserving a 320px parent area', () => {
  assert.equal(clampSubagentDrawerWidth(1200, 1440), 900);
  assert.equal(clampSubagentDrawerWidth(200, 1024), 420);
  assert.equal(clampSubagentDrawerWidth(800, 768), 448);
  assert.equal(clampSubagentDrawerWidth(500, 400), 400);
});

test('pushes nested paths, deduplicates ancestors, and pops one level', () => {
  const first = pushSubagentPath([], { threadId: 'a', label: 'A' });
  const nested = pushSubagentPath(first, { threadId: 'b', label: 'B' });
  assert.deepEqual(nested.map((entry) => entry.threadId), ['a', 'b']);
  assert.deepEqual(pushSubagentPath(nested, { threadId: 'a', label: 'A' }), first);
  assert.deepEqual(popSubagentPath(nested), first);
  assert.deepEqual(popSubagentPath(first), []);
});

test('polls only visible active child threads', () => {
  assert.equal(shouldPollSubagent({ type: 'active' }, true), true);
  assert.equal(shouldPollSubagent({ type: 'idle' }, true), false);
  assert.equal(shouldPollSubagent({ type: 'active' }, false), false);
  assert.equal(shouldPollSubagent(undefined, true), false);
});

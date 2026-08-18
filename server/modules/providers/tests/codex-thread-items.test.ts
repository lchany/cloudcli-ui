import assert from 'node:assert/strict';
import test from 'node:test';

import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import { CodexThreadItemNormalizer } from '@/modules/providers/list/codex/codex-thread-items.provider.js';

const sessions = new CodexSessionsProvider();
const normalizer = new CodexThreadItemNormalizer(
  (raw, sessionId) => sessions.normalizeMessage(raw, sessionId),
);

test('normalizes Codex text and reasoning thread items', () => {
  const user = normalizer.normalize({
    type: 'userMessage',
    id: 'user-1',
    content: [{ type: 'text', text: 'Inspect the tests' }],
  }, 'child-1');
  const agent = normalizer.normalize({
    type: 'agentMessage',
    id: 'agent-1',
    text: 'Done',
  }, 'child-1');
  const reasoning = normalizer.normalize({
    type: 'reasoning',
    id: 'reasoning-1',
    summary: ['Checking'],
    content: ['the repository'],
  }, 'child-1');

  assert.deepEqual(user.map(({ kind, role, content }) => ({ kind, role, content })), [
    { kind: 'text', role: 'user', content: 'Inspect the tests' },
  ]);
  assert.equal(agent[0]?.kind, 'text');
  assert.equal(agent[0]?.content, 'Done');
  assert.equal(reasoning[0]?.kind, 'thinking');
  assert.equal(reasoning[0]?.content, 'Checking\nthe repository');
});

test('normalizes tools and pairs tools that expose output', () => {
  const command = normalizer.normalize({
    type: 'commandExecution',
    id: 'command-1',
    command: 'npm test',
    aggregatedOutput: 'ok',
    exitCode: 0,
    status: 'completed',
  }, 'child-1');
  const fileChange = normalizer.normalize({
    type: 'fileChange',
    id: 'file-1',
    changes: [{ path: 'a.ts' }],
    status: 'completed',
  }, 'child-1');
  const mcp = normalizer.normalize({
    type: 'mcpToolCall',
    id: 'mcp-1',
    server: 'docs',
    tool: 'lookup',
    arguments: { query: 'Codex' },
    result: { content: 'found' },
    status: 'completed',
  }, 'child-1');
  const web = normalizer.normalize({
    type: 'webSearch', id: 'web-1', query: 'Codex app server',
  }, 'child-1');
  const plan = normalizer.normalize({
    type: 'plan', id: 'plan-1', text: '1. Test',
  }, 'child-1');

  assert.deepEqual(command.map((message) => message.kind), ['tool_use', 'tool_result']);
  assert.equal(command[0]?.toolId, 'command-1');
  assert.equal(command[1]?.toolId, 'command-1');
  assert.equal(command[1]?.content, 'ok');
  assert.equal(fileChange[0]?.toolName, 'FileChanges');
  assert.deepEqual(mcp.map((message) => message.kind), ['tool_use', 'tool_result']);
  assert.equal(web[0]?.toolName, 'WebSearch');
  assert.equal(plan[0]?.toolName, 'TodoList');
});

test('attaches verified child identifiers to collaboration items', () => {
  const relationships = {
    parentThreadId: 'ancestor-1',
    directChildThreadIds: new Set(['child-1', 'child-2']),
  };
  const spawned = normalizer.normalize({
    type: 'collabAgentToolCall',
    id: 'collab-1',
    senderThreadId: 'parent-1',
    receiverThreadIds: ['child-1'],
    tool: 'spawnAgent',
    prompt: 'Inspect tests',
    status: 'completed',
    agentsStates: {},
  }, 'parent-1', relationships);
  const activity = normalizer.normalize({
    type: 'subAgentActivity',
    id: 'activity-1',
    agentThreadId: 'child-2',
    agentPath: 'reviewer',
    kind: 'started',
  }, 'parent-1', relationships);

  assert.equal(spawned[0]?.toolName, 'Task');
  assert.equal(spawned[0]?.subagentThreadId, 'child-1');
  assert.equal(spawned[0]?.subagentParentThreadId, 'parent-1');
  assert.equal(activity[0]?.toolName, 'Task');
  assert.equal(activity[0]?.subagentThreadId, 'child-2');
  assert.equal(activity[0]?.subagentNickname, 'reviewer');
});

test('hides collaboration activity directed back to the parent thread', () => {
  const relationships = {
    parentThreadId: 'parent-1',
    directChildThreadIds: new Set(['grandchild-1']),
  };
  const message = normalizer.normalize({
    type: 'collabAgentToolCall',
    id: 'collab-parent',
    senderThreadId: 'child-1',
    receiverThreadIds: ['parent-1'],
    tool: 'sendMessage',
    prompt: 'result',
    status: 'completed',
  }, 'child-1', relationships);
  const activity = normalizer.normalize({
    type: 'subAgentActivity',
    id: 'activity-parent',
    agentThreadId: 'parent-1',
    agentPath: '/root',
    kind: 'messageSent',
  }, 'child-1', relationships);

  assert.deepEqual(message, []);
  assert.deepEqual(activity, []);
});

test('does not invent navigation for collaboration with an unknown thread', () => {
  const unknown = normalizer.normalize({
    type: 'subAgentActivity',
    id: 'activity-unknown',
    agentThreadId: 'unknown-1',
    agentPath: 'unknown',
    kind: 'started',
  }, 'child-1', {
    parentThreadId: 'parent-1',
    directChildThreadIds: new Set(['grandchild-1']),
  });

  assert.equal(unknown.length, 1);
  assert.equal(unknown[0]?.subagentThreadId, undefined);
});

test('uses a safe visible fallback for unknown thread items', () => {
  const unknown = normalizer.normalize({
    type: 'futureItem', id: 'future-1', value: 42,
  }, 'child-1');

  assert.equal(unknown.length, 1);
  assert.equal(unknown[0]?.kind, 'tool_use');
  assert.equal(unknown[0]?.toolName, 'futureItem');
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { CodexSubagentsService } from '@/modules/providers/services/codex-subagents.service.js';
import { AppError } from '@/shared/utils.js';

type RpcCall = { method: string; params: unknown };

function createFixture(options: { failRead?: boolean; threadItems?: Record<string, any>[] } = {}) {
  const calls: RpcCall[] = [];
  let stopCount = 0;
  const threads = [
    {
      id: 'child-1',
      parentThreadId: 'native-parent',
      agentNickname: 'reviewer',
      agentRole: 'explorer',
      status: { type: 'idle' },
      canAcceptDirectInput: null,
      updatedAt: 10,
    },
    {
      id: 'grandchild-1',
      parentThreadId: 'child-1',
      status: { type: 'active', activeFlags: ['waiting'] },
      canAcceptDirectInput: true,
      updatedAt: 11,
    },
  ];
  const client = {
    async request<T = Record<string, any>>(method: string, params: any): Promise<T> {
      calls.push({ method, params });
      if (method === 'thread/list') {
        if (params.parentThreadId) {
          return { data: threads.filter((thread) => thread.parentThreadId === params.parentThreadId) } as T;
        }
        return { data: threads } as T;
      }
      if (method === 'thread/read') {
        if (options.failRead) throw new Error('read failed');
        return {
          thread: {
            ...threads[0],
            turns: [{
              id: 'turn-1',
              status: 'completed',
              items: [
                { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'hello' }] },
                { type: 'agentMessage', id: 'a1', text: 'world' },
                ...(options.threadItems ?? []),
              ],
            }],
          },
        } as T;
      }
      throw new Error(`unexpected ${method}`);
    },
    async stop() {
      stopCount += 1;
    },
  };
  const service = new CodexSubagentsService({
    findSession: (sessionId) => sessionId === 'app-parent'
      ? {
          session_id: sessionId,
          provider: 'codex',
          provider_session_id: 'native-parent',
        }
      : null,
    createClient: () => client,
  });
  return { service, calls, getStopCount: () => stopCount };
}

test('lists only direct children under the native parent thread', async () => {
  const fixture = createFixture();
  const children = await fixture.service.listSubagents('app-parent');

  assert.equal(children.length, 1);
  assert.equal(children[0]?.threadId, 'child-1');
  assert.equal(children[0]?.parentThreadId, 'native-parent');
  assert.equal(children[0]?.canAcceptDirectInput, null);
  assert.equal(fixture.getStopCount(), 1);
});

test('follows thread/list cursors instead of truncating large child sets', async () => {
  let stopCount = 0;
  const service = new CodexSubagentsService({
    findSession: () => ({
      session_id: 'app-parent',
      provider: 'codex',
      provider_session_id: 'native-parent',
    }),
    createClient: () => ({
      async request<T = Record<string, any>>(_method: string, params: any): Promise<T> {
        return (params.cursor
          ? {
              data: [{
                id: 'child-2', parentThreadId: 'native-parent', status: { type: 'idle' },
              }],
            }
          : {
              data: [{
                id: 'child-1', parentThreadId: 'native-parent', status: { type: 'idle' },
              }],
              nextCursor: 'page-2',
            }) as T;
      },
      async stop() { stopCount += 1; },
    }),
  });

  const children = await service.listSubagents('app-parent');
  assert.deepEqual(children.map((child) => child.threadId), ['child-1', 'child-2']);
  assert.equal(stopCount, 1);
});

test('verifies ancestry and returns normalized detail plus direct descendants', async () => {
  const fixture = createFixture();
  const detail = await fixture.service.getSubagent('app-parent', 'child-1');

  assert.deepEqual(detail.messages.map((message) => message.content), ['hello', 'world']);
  assert.equal(detail.descendants[0]?.threadId, 'grandchild-1');
  assert.equal(detail.status.type, 'idle');
  assert.equal(fixture.getStopCount(), 1);
  assert.deepEqual(fixture.calls.map((call) => call.method), [
    'thread/list',
    'thread/read',
    'thread/list',
  ]);
});

test('filters parent-directed activity while preserving verified nested children', async () => {
  const fixture = createFixture({
    threadItems: [
      {
        type: 'subAgentActivity',
        id: 'return-to-parent',
        agentThreadId: 'native-parent',
        agentPath: '/root',
        kind: 'messageSent',
      },
      {
        type: 'subAgentActivity',
        id: 'nested-child',
        agentThreadId: 'grandchild-1',
        agentPath: '/root/reviewer',
        kind: 'started',
      },
    ],
  });

  const detail = await fixture.service.getSubagent('app-parent', 'child-1');
  const taskMessages = detail.messages.filter((message) => message.toolName === 'Task');

  assert.equal(taskMessages.length, 1);
  assert.equal(taskMessages[0]?.subagentThreadId, 'grandchild-1');
});

test('rejects unrelated child ids without reading their content', async () => {
  const fixture = createFixture();
  await assert.rejects(
    fixture.service.getSubagent('app-parent', 'other-thread'),
    (error: unknown) => error instanceof AppError && error.statusCode === 404,
  );
  assert.deepEqual(fixture.calls.map((call) => call.method), ['thread/list']);
  assert.equal(fixture.getStopCount(), 1);
});

test('rejects invalid parent sessions before starting app-server', async () => {
  const fixture = createFixture();
  await assert.rejects(
    fixture.service.listSubagents('missing'),
    (error: unknown) => error instanceof AppError && error.code === 'CODEX_PARENT_SESSION_NOT_FOUND',
  );
  assert.equal(fixture.calls.length, 0);
});

test('closes a read-only client when app-server reading fails', async () => {
  const fixture = createFixture({ failRead: true });
  await assert.rejects(
    fixture.service.getSubagent('app-parent', 'child-1'),
    (error: unknown) => error instanceof AppError && error.statusCode === 503,
  );
  assert.equal(fixture.getStopCount(), 1);
});

test('keeps direct input disabled when the live protocol gate is unproven', async () => {
  const fixture = createFixture();
  await assert.rejects(
    fixture.service.sendInput('app-parent', 'child-1', 'continue'),
    (error: unknown) => error instanceof AppError
      && error.code === 'CODEX_SUBAGENT_INPUT_UNAVAILABLE'
      && error.statusCode === 409,
  );
  assert.deepEqual(fixture.calls.map((call) => call.method), ['thread/list']);
  assert.equal(fixture.getStopCount(), 1);
});

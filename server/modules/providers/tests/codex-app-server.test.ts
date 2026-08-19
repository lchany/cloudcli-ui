import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import {
  CodexAppServerClient,
  CodexAppServerError,
} from '@/modules/providers/list/codex/codex-app-server.provider.js';
import { normalizeCodexAgentMessageStreamEvent } from '@/modules/providers/list/codex/codex-runtime.provider.js';

function createFakeAppServer() {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const child = new EventEmitter() as ChildProcessWithoutNullStreams;
  Object.assign(child, { stdin, stdout, stderr, killed: false });
  const requests: Array<Record<string, unknown>> = [];

  stdin.on('data', (chunk) => {
    for (const line of String(chunk).trim().split('\n')) {
      const request = JSON.parse(line) as Record<string, unknown>;
      requests.push(request);
      if (request.method === 'initialize') {
        stdout.write(`${JSON.stringify({ id: request.id, result: { codexHome: '/tmp/codex' } })}\n`);
      } else if (request.method === 'thread/list') {
        stdout.write(`${JSON.stringify({ id: request.id, result: { data: [{ id: 'thread-1' }] } })}\n`);
      } else if (request.method === 'thread/resume') {
        stdout.write(`${JSON.stringify({
          id: request.id,
          error: {
            code: -32000,
            message: 'thread thread-1 already has an active writer',
          },
        })}\n`);
      }
    }
  });

  return { child, requests, stdout };
}

test('initializes one native app-server and multiplexes thread notifications', async () => {
  const fake = createFakeAppServer();
  let spawnCount = 0;
  const client = new CodexAppServerClient(
    () => ({ command: '/usr/bin/codex', args: ['app-server', '--stdio'] }),
    () => {
      spawnCount += 1;
      return fake.child;
    },
  );

  const listed = await client.request<{ data: Array<{ id: string }> }>('thread/list', { limit: 1 });
  assert.equal(listed.data[0]?.id, 'thread-1');
  assert.equal(spawnCount, 1);
  assert.deepEqual(fake.requests.map((request) => request.method), [
    'initialize',
    'initialized',
    'thread/list',
  ]);

  const received: unknown[] = [];
  const unsubscribe = client.subscribe('thread-1', (event) => received.push(event));
  fake.stdout.write(`${JSON.stringify({
    method: 'turn/started',
    params: { threadId: 'thread-1', turn: { id: 'turn-1' } },
  })}\n`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(received.length, 1);

  unsubscribe();
  fake.stdout.write(`${JSON.stringify({
    method: 'turn/completed',
    params: { threadId: 'thread-1', turn: { id: 'turn-1' } },
  })}\n`);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(received.length, 1);
});

test('classifies a native active-writer conflict without forking the thread', async () => {
  const fake = createFakeAppServer();
  const client = new CodexAppServerClient(
    () => ({ command: '/usr/bin/codex', args: ['app-server', '--stdio'] }),
    () => fake.child,
  );

  await assert.rejects(
    client.request('thread/resume', { threadId: 'thread-1' }),
    (error: unknown) => (
      error instanceof CodexAppServerError
      && error.code === 'CODEX_THREAD_BUSY'
    ),
  );
  assert.deepEqual(fake.requests.map((request) => request.method), [
    'initialize',
    'initialized',
    'thread/resume',
  ]);
});

test('waits for process exit after escalating shutdown to SIGKILL', async () => {
  const fake = createFakeAppServer();
  const signals: NodeJS.Signals[] = [];
  let exited = false;
  Object.assign(fake.child, {
    exitCode: null,
    signalCode: null,
    kill(signal: NodeJS.Signals) {
      signals.push(signal);
      if (signal === 'SIGKILL') {
        setTimeout(() => {
          exited = true;
          fake.child.emit('exit', null, 'SIGKILL');
        }, 5);
      }
      return true;
    },
  });
  const client = new CodexAppServerClient(
    () => ({ command: '/usr/bin/codex', args: ['app-server', '--stdio'] }),
    () => fake.child,
    5,
  );

  await client.request('thread/list', { limit: 1 });
  await client.stop();

  assert.equal(exited, true);
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
});

test('preserves boundaries between consecutive Codex agent-message items', () => {
  const events = [
    normalizeCodexAgentMessageStreamEvent('item/agentMessage/delta', {
      itemId: 'message-1',
      delta: 'opening',
    }, 'thread-1'),
    normalizeCodexAgentMessageStreamEvent('item/completed', {
      item: { id: 'message-1', type: 'agentMessage', text: 'opening' },
    }, 'thread-1'),
    normalizeCodexAgentMessageStreamEvent('item/agentMessage/delta', {
      itemId: 'message-2',
      delta: 'progress',
    }, 'thread-1'),
    normalizeCodexAgentMessageStreamEvent('item/completed', {
      item: { id: 'message-2', type: 'agentMessage', text: 'progress' },
    }, 'thread-1'),
    normalizeCodexAgentMessageStreamEvent('item/agentMessage/delta', {
      itemId: 'message-3',
      delta: 'answer',
    }, 'thread-1'),
    normalizeCodexAgentMessageStreamEvent('item/completed', {
      item: { id: 'message-3', type: 'agentMessage', text: 'answer' },
    }, 'thread-1'),
  ];

  assert.deepEqual(events.map((event) => event?.kind), [
    'stream_delta',
    'stream_end',
    'stream_delta',
    'stream_end',
    'stream_delta',
    'stream_end',
  ]);
  assert.deepEqual(events.map((event) => event?.streamItemId), [
    'message-1',
    'message-1',
    'message-2',
    'message-2',
    'message-3',
    'message-3',
  ]);
  assert.equal(events[1]?.content, undefined);
  assert.equal(events[3]?.content, undefined);
  assert.equal(events[5]?.content, undefined);
});

test('ignores an app-server notification without a method', () => {
  assert.equal(normalizeCodexAgentMessageStreamEvent(undefined, {}, 'thread-1'), null);
});

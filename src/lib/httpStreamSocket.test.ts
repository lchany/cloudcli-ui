import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HttpStreamSocket,
  REALTIME_SOCKET_CLOSED,
  REALTIME_SOCKET_OPEN,
  SseDataParser,
} from './httpStreamSocket';

const waitFor = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for condition');
};

test('parses SSE data split across chunks and CRLF boundaries', () => {
  const events: string[] = [];
  const parser = new SseDataParser((data) => events.push(data));

  parser.push('data: {"type":"op');
  parser.push('en"}\r\n\r');
  parser.push('\ndata: first\ndata: second\n\n');

  assert.deepEqual(events, ['{"type":"open"}', 'first\nsecond']);
});

test('opens from SSE, decodes messages, sends in order, and closes over HTTP', async () => {
  let streamController: ReadableStreamDefaultController<Uint8Array>;
  let releaseFirstSend: (() => void) | undefined;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
  });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes('/connect/')) {
      return new Response(stream, { status: 200 });
    }
    if (url.includes('/send/') && calls.filter((call) => call.url.includes('/send/')).length === 1) {
      await new Promise<void>((resolve) => {
        releaseFirstSend = resolve;
      });
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const socket = new HttpStreamSocket('/ws-compat', 'test-token', {
    fetchImpl,
    createConnectionId: () => 'connection-id',
  });
  const messages: Array<string | ArrayBuffer> = [];
  let opened = false;
  let closed = false;
  socket.onopen = () => {
    opened = true;
  };
  socket.onmessage = (event) => messages.push(event.data);
  socket.onclose = () => {
    closed = true;
  };

  await waitFor(() => calls.length === 1);
  streamController!.enqueue(encoder.encode(
    'data: {"type":"open"}\n\ndata: {"type":"message","dataType":"text","data":"aGVsbG8="}\n\n',
  ));
  await waitFor(() => opened && messages.length === 1);
  assert.equal(socket.readyState, REALTIME_SOCKET_OPEN);
  assert.deepEqual(messages, ['hello']);

  socket.send('first');
  socket.send('second');
  await waitFor(() => calls.filter((call) => call.url.includes('/send/')).length === 1);
  releaseFirstSend?.();
  await waitFor(() => calls.filter((call) => call.url.includes('/send/')).length === 2);

  const sendCalls = calls.filter((call) => call.url.includes('/send/'));
  assert.deepEqual(sendCalls.map((call) => call.init?.body), ['first', 'second']);
  assert.equal((sendCalls[0].init?.headers as Record<string, string>).Authorization, 'Bearer test-token');

  socket.close();
  await waitFor(() => calls.some((call) => call.url.includes('/close/')));
  assert.equal(socket.readyState, REALTIME_SOCKET_CLOSED);
  assert.equal(closed, true);
});

test('reports a failed connect once and transitions to closed', async () => {
  const socket = new HttpStreamSocket('/shell-compat', null, {
    fetchImpl: (async () => new Response(null, { status: 502 })) as typeof fetch,
    createConnectionId: () => 'connection-id',
  });
  const errors: unknown[] = [];
  let closeCount = 0;
  socket.onerror = (error) => errors.push(error);
  socket.onclose = () => {
    closeCount += 1;
  };

  await waitFor(() => socket.readyState === REALTIME_SOCKET_CLOSED);
  assert.equal(errors.length, 1);
  assert.equal(closeCount, 1);
});

test('stops queued sends after the first upload fails', async () => {
  let streamController: ReadableStreamDefaultController<Uint8Array>;
  let sendCount = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
  });
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/connect/')) {
      return new Response(stream, { status: 200 });
    }
    if (url.includes('/send/')) {
      sendCount += 1;
      return new Response(null, { status: 502 });
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const socket = new HttpStreamSocket('/ws-compat', 'test-token', {
    fetchImpl,
    createConnectionId: () => 'connection-id',
  });
  streamController!.enqueue(new TextEncoder().encode('data: {"type":"open"}\n\n'));
  await waitFor(() => socket.readyState === REALTIME_SOCKET_OPEN);

  socket.send('first');
  socket.send('second');
  await waitFor(() => socket.readyState === REALTIME_SOCKET_CLOSED);
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(sendCount, 1);
});

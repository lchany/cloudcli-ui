export const REALTIME_SOCKET_CONNECTING = 0;
export const REALTIME_SOCKET_OPEN = 1;
export const REALTIME_SOCKET_CLOSING = 2;
export const REALTIME_SOCKET_CLOSED = 3;

export type RealtimeSocketMessageEvent = {
  data: string | ArrayBuffer;
};

export interface RealtimeSocket {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: RealtimeSocketMessageEvent) => void) | null;
  onclose: (() => void) | null;
  onerror: ((error: unknown) => void) | null;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(): void;
}

type FetchLike = typeof fetch;

type HttpStreamSocketOptions = {
  fetchImpl?: FetchLike;
  createConnectionId?: () => string;
};

type BridgeEvent = {
  type?: string;
  dataType?: string;
  data?: string;
};

const normalizeBasePath = (basePath: string) => basePath.replace(/\/+$/, '');

const findEventBoundary = (buffer: string) => {
  const lfIndex = buffer.indexOf('\n\n');
  const crlfIndex = buffer.indexOf('\r\n\r\n');

  if (lfIndex === -1) return crlfIndex === -1 ? null : { index: crlfIndex, length: 4 };
  if (crlfIndex === -1 || lfIndex < crlfIndex) return { index: lfIndex, length: 2 };
  return { index: crlfIndex, length: 4 };
};

export class SseDataParser {
  private buffer = '';

  constructor(private readonly onData: (data: string) => void) {}

  push(chunk: string): void {
    this.buffer += chunk;
    let boundary = findEventBoundary(this.buffer);

    while (boundary) {
      const block = this.buffer.slice(0, boundary.index);
      this.buffer = this.buffer.slice(boundary.index + boundary.length);
      this.emitBlock(block);
      boundary = findEventBoundary(this.buffer);
    }
  }

  finish(): void {
    if (this.buffer.trim()) {
      this.emitBlock(this.buffer);
    }
    this.buffer = '';
  }

  private emitBlock(rawBlock: string): void {
    const dataLines = rawBlock
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));

    if (dataLines.length > 0) {
      this.onData(dataLines.join('\n'));
    }
  }
}

const decodeBase64 = (value: string) => {
  const decoded = atob(value);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index);
  }
  return bytes;
};

const toRequestBody = (data: string | ArrayBuffer | ArrayBufferView) => {
  if (typeof data === 'string') {
    return { body: data, frameType: 'text' };
  }

  if (data instanceof ArrayBuffer) {
    return { body: data, frameType: 'binary' };
  }

  const body = new Uint8Array(data.byteLength);
  body.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return { body, frameType: 'binary' };
};

export class HttpStreamSocket implements RealtimeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: RealtimeSocketMessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;

  private state = REALTIME_SOCKET_CONNECTING;
  private readonly abortController = new AbortController();
  private readonly basePath: string;
  private readonly connectionId: string;
  private readonly fetchImpl: FetchLike;
  private sendQueue = Promise.resolve();
  private didClose = false;

  constructor(basePath: string, private readonly token: string | null, options: HttpStreamSocketOptions = {}) {
    this.basePath = normalizeBasePath(basePath);
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.connectionId = (options.createConnectionId ?? (() => crypto.randomUUID()))();
    void this.openStream();
  }

  get readyState(): number {
    return this.state;
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.state !== REALTIME_SOCKET_OPEN) {
      throw new DOMException('Realtime transport is not open', 'InvalidStateError');
    }

    const { body, frameType } = toRequestBody(data);
    this.sendQueue = this.sendQueue
      .then(async () => {
        if (this.state !== REALTIME_SOCKET_OPEN) {
          return;
        }
        const response = await this.fetchImpl(this.endpoint('send'), {
          method: 'POST',
          headers: this.headers({ 'X-WS-Type': frameType }),
          credentials: 'same-origin',
          body,
        });
        if (!response.ok) {
          throw new Error(`Realtime send failed with HTTP ${response.status}`);
        }
      })
      .catch((error: unknown) => this.fail(error));
  }

  close(): void {
    if (this.state === REALTIME_SOCKET_CLOSED || this.state === REALTIME_SOCKET_CLOSING) {
      return;
    }

    this.state = REALTIME_SOCKET_CLOSING;
    this.abortController.abort();
    void this.fetchImpl(this.endpoint('close'), {
      method: 'POST',
      headers: this.headers(),
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => undefined);
    this.finishClose();
  }

  private endpoint(operation: 'connect' | 'send' | 'close'): string {
    return `${this.basePath}/${operation}/${encodeURIComponent(this.connectionId)}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.token
      ? { ...extra, Authorization: `Bearer ${this.token}` }
      : extra;
  }

  private async openStream(): Promise<void> {
    try {
      const response = await this.fetchImpl(this.endpoint('connect'), {
        method: 'GET',
        headers: this.headers({ Accept: 'text/event-stream' }),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: this.abortController.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Realtime connection failed with HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseDataParser((data) => this.handleBridgeEvent(data));

      while (!this.abortController.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.push(decoder.decode());
      parser.finish();

      if (!this.abortController.signal.aborted) {
        this.finishClose();
      }
    } catch (error) {
      if (!this.abortController.signal.aborted) {
        this.fail(error);
      }
    }
  }

  private handleBridgeEvent(serialized: string): void {
    let event: BridgeEvent;
    try {
      event = JSON.parse(serialized) as BridgeEvent;
    } catch {
      this.fail(new Error('Realtime bridge returned malformed SSE data'));
      return;
    }

    if (event.type === 'open') {
      if (this.state === REALTIME_SOCKET_CONNECTING) {
        this.state = REALTIME_SOCKET_OPEN;
        this.onopen?.();
      }
      return;
    }

    if (
      event.type === 'message'
      && this.state === REALTIME_SOCKET_OPEN
      && typeof event.data === 'string'
    ) {
      try {
        const bytes = decodeBase64(event.data);
        const data = event.dataType === 'binary'
          ? bytes.buffer
          : new TextDecoder().decode(bytes);
        this.onmessage?.({ data });
      } catch {
        this.fail(new Error('Realtime bridge returned an invalid message frame'));
      }
      return;
    }

    if (event.type === 'error') {
      this.fail(new Error('Realtime bridge reported an upstream error'));
      return;
    }

    if (event.type === 'close') {
      this.finishClose();
    }
  }

  private fail(error: unknown): void {
    if (this.didClose) return;
    try {
      this.onerror?.(error);
    } finally {
      this.abortController.abort();
      this.finishClose();
    }
  }

  private finishClose(): void {
    if (this.didClose) return;
    this.didClose = true;
    this.state = REALTIME_SOCKET_CLOSED;
    this.onclose?.();
  }
}

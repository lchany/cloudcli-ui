import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

import {
  resolveCodexLaunchSpec,
  type CodexLaunchSpec,
} from '@/modules/providers/list/codex/codex-client.js';
import type { AnyRecord } from '@/shared/types.js';

type RpcId = string | number;
type RpcEnvelope = {
  [key: string]: unknown;
  id?: RpcId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: AnyRecord;
};

type PendingRequest = {
  resolve(value: unknown): void;
  reject(error: Error): void;
};

type CodexAppServerErrorCode = 'CODEX_THREAD_BUSY' | 'CODEX_APP_SERVER_RPC_ERROR';

/**
 * Machine-readable Codex app-server failure consumed by the Codex runtime.
 * The runtime uses `CODEX_THREAD_BUSY` to preserve the native single-writer
 * contract while presenting an actionable handoff message to CloudCLI users.
 */
export class CodexAppServerError extends Error {
  constructor(
    message: string,
    readonly code: CodexAppServerErrorCode,
  ) {
    super(message);
    this.name = 'CodexAppServerError';
  }
}

export type CodexAppServerEventHandler = (event: RpcEnvelope) => void;

type SpawnFactory = (
  command: string,
  args: string[],
) => ChildProcessWithoutNullStreams;

/**
 * Owns one short-lived native Codex app-server process for a CloudCLI turn.
 * The Codex runtime stops it before completing the turn so the unmodified CLI
 * can acquire the same native thread writer next.
 */
export class CodexAppServerClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private nextRequestId = 1;
  private readonly pendingRequests = new Map<RpcId, PendingRequest>();
  private readonly threadHandlers = new Map<string, Set<CodexAppServerEventHandler>>();

  constructor(
    private readonly launchSpec: () => CodexLaunchSpec = resolveCodexLaunchSpec,
    private readonly spawnProcess: SpawnFactory = (command, args) => spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    }),
    private readonly stopGraceMs = 5000,
  ) {}

  async request<T = AnyRecord>(method: string, params?: unknown): Promise<T> {
    await this.ensureStarted();
    const id = this.nextRequestId++;

    return await new Promise<T>((resolve, reject) => {
      this.pendingRequests.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      try {
        this.write({ method, id, params });
      } catch (error) {
        this.pendingRequests.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  respond(id: RpcId, result: unknown): void {
    this.write({ id, result });
  }

  reject(id: RpcId, code: number, message: string): void {
    this.write({ id, error: { code, message } });
  }

  subscribe(threadId: string, handler: CodexAppServerEventHandler): () => void {
    const handlers = this.threadHandlers.get(threadId) ?? new Set();
    handlers.add(handler);
    this.threadHandlers.set(threadId, handlers);

    return () => {
      handlers.delete(handler);
      if (handlers.size === 0) {
        this.threadHandlers.delete(threadId);
      }
    };
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let forceKillTimer: NodeJS.Timeout | null = null;
      let forceExitTimer: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (forceKillTimer) clearTimeout(forceKillTimer);
        if (forceExitTimer) clearTimeout(forceExitTimer);
        child.off('exit', onExit);
      };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onExit = () => finish();
      child.once('exit', onExit);

      if (child.exitCode !== null && child.exitCode !== undefined) {
        finish();
        return;
      }

      try {
        child.kill('SIGTERM');
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (settled) return;

      forceKillTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        if (settled) return;
        forceExitTimer = setTimeout(() => {
          finish(new Error('Codex app-server did not exit after SIGKILL'));
        }, this.stopGraceMs);
        forceExitTimer.unref?.();
      }, this.stopGraceMs);
      forceKillTimer.unref?.();
    });
  }

  private async ensureStarted(): Promise<void> {
    if (this.child && !this.child.killed) {
      return;
    }
    if (this.starting) {
      return await this.starting;
    }

    this.starting = this.start();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async start(): Promise<void> {
    const { command, args } = this.launchSpec();
    const child = this.spawnProcess(command, args);
    this.child = child;

    createInterface({ input: child.stdout }).on('line', (line) => this.handleLine(line));
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (line.trim()) {
        console.warn(`[Codex app-server] ${line}`);
      }
    });
    child.once('error', (error) => this.handleExit(error));
    child.once('exit', (code, signal) => {
      this.handleExit(new Error(`Codex app-server exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`));
    });

    await this.requestWithoutStart('initialize', {
      clientInfo: {
        name: 'cloudcli-ui',
        title: 'CloudCLI UI',
        version: process.env.npm_package_version || 'development',
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
      },
    });
    this.write({ method: 'initialized' });
  }

  private async requestWithoutStart<T = AnyRecord>(method: string, params?: unknown): Promise<T> {
    const id = this.nextRequestId++;
    return await new Promise<T>((resolve, reject) => {
      this.pendingRequests.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.write({ method, id, params });
    });
  }

  private write(envelope: RpcEnvelope): void {
    if (!this.child?.stdin.writable) {
      throw new Error('Codex app-server stdin is unavailable');
    }
    this.child.stdin.write(`${JSON.stringify(envelope)}\n`);
  }

  private handleLine(line: string): void {
    let envelope: RpcEnvelope;
    try {
      envelope = JSON.parse(line) as RpcEnvelope;
    } catch {
      console.warn('[Codex app-server] Ignoring malformed JSON response');
      return;
    }

    if (envelope.id !== undefined && !envelope.method) {
      const pending = this.pendingRequests.get(envelope.id);
      if (!pending) {
        return;
      }
      this.pendingRequests.delete(envelope.id);
      if (envelope.error) {
        const message = this.readRpcError(envelope.error);
        const code = /thread\s+\S+\s+already has an active writer/i.test(message)
          ? 'CODEX_THREAD_BUSY'
          : 'CODEX_APP_SERVER_RPC_ERROR';
        pending.reject(new CodexAppServerError(message, code));
      } else {
        pending.resolve(envelope.result);
      }
      return;
    }

    const params = envelope.params && typeof envelope.params === 'object'
      ? envelope.params as AnyRecord
      : null;
    const threadId = typeof params?.threadId === 'string'
      ? params.threadId
      : null;
    if (!threadId) {
      return;
    }
    for (const handler of this.threadHandlers.get(threadId) ?? []) {
      handler(envelope);
    }
  }

  private readRpcError(error: AnyRecord): string {
    if (typeof error.message === 'string') {
      return error.message;
    }
    return JSON.stringify(error);
  }

  private handleExit(error: Error): void {
    const child = this.child;
    if (!child) {
      return;
    }
    this.child = null;
    for (const pending of this.pendingRequests.values()) {
      pending.reject(error);
    }
    this.pendingRequests.clear();
    for (const handlers of this.threadHandlers.values()) {
      for (const handler of handlers) {
        handler({ method: 'error', params: { message: error.message, fatal: true } });
      }
    }
  }
}

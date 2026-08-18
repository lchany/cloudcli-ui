import { sessionsDb } from '@/modules/database/index.js';
import { CodexAppServerClient } from '@/modules/providers/list/codex/codex-app-server.provider.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import { CodexThreadItemNormalizer } from '@/modules/providers/list/codex/codex-thread-items.provider.js';
import type {
  AnyRecord,
  CodexSubagentSummary,
  CodexSubagentThreadDetail,
  CodexSubagentTurnStatus,
} from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

type CodexParentSession = {
  session_id: string;
  provider: string;
  provider_session_id: string | null;
};

type CodexReadonlyClient = {
  request<T = AnyRecord>(method: string, params?: unknown): Promise<T>;
  stop(): Promise<void>;
};

type CodexSubagentsDependencies = {
  findSession(sessionId: string): CodexParentSession | null;
  createClient(): CodexReadonlyClient;
};

function normalizeStatus(value: unknown): CodexSubagentTurnStatus {
  const status = value && typeof value === 'object' ? value as AnyRecord : {};
  switch (status.type) {
    case 'idle':
      return { type: 'idle' };
    case 'systemError':
      return {
        type: 'systemError',
        message: typeof status.message === 'string' ? status.message : undefined,
      };
    case 'active':
      return {
        type: 'active',
        activeFlags: Array.isArray(status.activeFlags)
          ? status.activeFlags.filter((flag: unknown): flag is string => typeof flag === 'string')
          : [],
      };
    default:
      return { type: 'notLoaded' };
  }
}

function toSummary(thread: AnyRecord): CodexSubagentSummary {
  const updatedAt = typeof thread.updatedAt === 'number'
    ? new Date(thread.updatedAt * 1000).toISOString()
    : undefined;
  return {
    threadId: String(thread.id || ''),
    parentThreadId: String(thread.parentThreadId || ''),
    nickname: typeof thread.agentNickname === 'string' ? thread.agentNickname : undefined,
    role: typeof thread.agentRole === 'string' ? thread.agentRole : undefined,
    status: normalizeStatus(thread.status),
    // The local protocol gate failed for Codex 0.147.0, so a raw `true` is not
    // an effective UI capability until CloudCLI can prove the writer lifecycle.
    canAcceptDirectInput: typeof thread.canAcceptDirectInput === 'boolean'
      ? false
      : null,
    updatedAt,
  };
}

/**
 * Parent-scoped Codex child-thread service consumed by provider routes and its
 * focused tests. It never creates application sessions or a second writer.
 */
export class CodexSubagentsService {
  private readonly itemNormalizer: CodexThreadItemNormalizer;

  constructor(
    private readonly dependencies: CodexSubagentsDependencies = {
      findSession: (sessionId) => sessionsDb.getSessionById(sessionId),
      createClient: () => new CodexAppServerClient(),
    },
  ) {
    const sessionsProvider = new CodexSessionsProvider();
    this.itemNormalizer = new CodexThreadItemNormalizer(
      (raw, sessionId) => sessionsProvider.normalizeMessage(raw, sessionId),
    );
  }

  async listSubagents(parentSessionId: string): Promise<CodexSubagentSummary[]> {
    const parentThreadId = this.resolveParentThreadId(parentSessionId);
    return await this.withReadonlyClient(async (client) => {
      const threads = await this.listThreads(client, { parentThreadId });
      return threads
        .filter((thread) => thread.parentThreadId === parentThreadId)
        .map(toSummary);
    });
  }

  async getSubagent(
    parentSessionId: string,
    threadId: string,
  ): Promise<CodexSubagentThreadDetail> {
    const parentThreadId = this.resolveParentThreadId(parentSessionId);
    return await this.withReadonlyClient(async (client) => {
      await this.requireDescendant(client, parentThreadId, threadId);

      const [detailResponse, descendantThreads] = await Promise.all([
        client.request<AnyRecord>('thread/read', { threadId, includeTurns: true }),
        this.listThreads(client, { parentThreadId: threadId }),
      ]);
      const thread = detailResponse.thread as AnyRecord | undefined;
      if (!thread || thread.id !== threadId) {
        throw new AppError('Codex sub-agent thread was not found.', {
          code: 'CODEX_SUBAGENT_NOT_FOUND',
          statusCode: 404,
        });
      }

      const descendants = descendantThreads
        .filter((child) => child.parentThreadId === threadId)
        .map(toSummary);
      const relationships = {
        parentThreadId: typeof thread.parentThreadId === 'string'
          ? thread.parentThreadId
          : undefined,
        directChildThreadIds: new Set(descendants.map((child) => child.threadId)),
      };
      const messages = Array.isArray(thread.turns)
        ? thread.turns.flatMap((turn: AnyRecord) => (
            Array.isArray(turn.items)
              ? turn.items.flatMap((item: AnyRecord) => this.itemNormalizer.normalize(
                  item,
                  threadId,
                  relationships,
                ))
              : []
          ))
        : [];

      return { ...toSummary(thread), messages, descendants };
    });
  }

  async sendInput(
    parentSessionId: string,
    threadId: string,
    _content: string,
  ): Promise<never> {
    const parentThreadId = this.resolveParentThreadId(parentSessionId);
    return await this.withReadonlyClient(async (client) => {
      await this.requireDescendant(client, parentThreadId, threadId);
      throw new AppError('Direct input to Codex sub-agents is unavailable in this Codex version.', {
        code: 'CODEX_SUBAGENT_INPUT_UNAVAILABLE',
        statusCode: 409,
      });
    });
  }

  private resolveParentThreadId(parentSessionId: string): string {
    const session = this.dependencies.findSession(parentSessionId);
    if (!session) {
      throw new AppError('Parent session was not found.', {
        code: 'CODEX_PARENT_SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }
    if (session.provider !== 'codex') {
      throw new AppError('Parent session is not a Codex session.', {
        code: 'CODEX_PARENT_PROVIDER_INVALID',
        statusCode: 400,
      });
    }
    if (!session.provider_session_id) {
      throw new AppError('Parent Codex session has no native thread yet.', {
        code: 'CODEX_PARENT_THREAD_UNAVAILABLE',
        statusCode: 409,
      });
    }
    return session.provider_session_id;
  }

  private readThreadList(response: AnyRecord): AnyRecord[] {
    return Array.isArray(response.data)
      ? response.data.filter((thread: unknown): thread is AnyRecord => (
          Boolean(thread) && typeof thread === 'object' && typeof (thread as AnyRecord).id === 'string'
        ))
      : [];
  }

  private async listThreads(
    client: CodexReadonlyClient,
    filters: { parentThreadId?: string; ancestorThreadId?: string },
  ): Promise<AnyRecord[]> {
    const threads: AnyRecord[] = [];
    let cursor: string | undefined;
    do {
      const response = await client.request<AnyRecord>('thread/list', {
        ...filters,
        limit: 100,
        cursor,
      });
      threads.push(...this.readThreadList(response));
      cursor = typeof response.nextCursor === 'string' && response.nextCursor.length > 0
        ? response.nextCursor
        : undefined;
    } while (cursor);
    return threads;
  }

  private async requireDescendant(
    client: CodexReadonlyClient,
    parentThreadId: string,
    threadId: string,
  ): Promise<void> {
    const ancestry = await this.listThreads(client, { ancestorThreadId: parentThreadId });
    if (threadId === parentThreadId || !ancestry.some((thread) => thread.id === threadId)) {
      throw new AppError('Codex sub-agent thread was not found.', {
        code: 'CODEX_SUBAGENT_NOT_FOUND',
        statusCode: 404,
      });
    }
  }

  private async withReadonlyClient<T>(
    operation: (client: CodexReadonlyClient) => Promise<T>,
  ): Promise<T> {
    const client = this.dependencies.createClient();
    try {
      return await operation(client);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Codex sub-agent data is temporarily unavailable.', {
        code: 'CODEX_APP_SERVER_UNAVAILABLE',
        statusCode: 503,
      });
    } finally {
      await client.stop().catch(() => undefined);
    }
  }
}

/** Provider routes use this singleton for parent-scoped Codex child threads. */
export const codexSubagentsService = new CodexSubagentsService();

import type { NormalizedMessage } from '../../../stores/useSessionStore';
import { authenticatedFetch } from '../../../utils/api';

export type CodexSubagentStatus =
  | { type: 'notLoaded' }
  | { type: 'idle' }
  | { type: 'systemError'; message?: string }
  | { type: 'active'; activeFlags?: string[] };

export type CodexSubagentSummary = {
  threadId: string;
  parentThreadId: string;
  nickname?: string;
  role?: string;
  status: CodexSubagentStatus;
  canAcceptDirectInput: boolean | null;
  updatedAt?: string;
};

export type CodexSubagentThreadDetail = CodexSubagentSummary & {
  messages: NormalizedMessage[];
  descendants: CodexSubagentSummary[];
};

export class SubagentApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'SubagentApiError';
  }
}

async function readData<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({})) as {
    success?: boolean;
    data?: T;
    error?: string | { code?: string; message?: string };
    message?: string;
    code?: string;
  };
  if (!response.ok || payload.success !== true) {
    const structuredError = payload.error && typeof payload.error === 'object'
      ? payload.error
      : null;
    throw new SubagentApiError(
      payload.message
        || structuredError?.message
        || (typeof payload.error === 'string' ? payload.error : null)
        || 'Codex sub-agent request failed.',
      response.status,
      payload.code || structuredError?.code,
    );
  }
  return payload.data as T;
}

export async function listCodexSubagents(
  parentSessionId: string,
  signal?: AbortSignal,
): Promise<CodexSubagentSummary[]> {
  const response = await authenticatedFetch(
    `/api/providers/codex/sessions/${encodeURIComponent(parentSessionId)}/subagents`,
    { signal },
  );
  return readData<CodexSubagentSummary[]>(response);
}

export async function getCodexSubagent(
  parentSessionId: string,
  threadId: string,
  signal?: AbortSignal,
): Promise<CodexSubagentThreadDetail> {
  const response = await authenticatedFetch(
    `/api/providers/codex/sessions/${encodeURIComponent(parentSessionId)}/subagents/${encodeURIComponent(threadId)}`,
    { signal },
  );
  return readData<CodexSubagentThreadDetail>(response);
}

export async function sendCodexSubagentInput(
  parentSessionId: string,
  threadId: string,
  content: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await authenticatedFetch(
    `/api/providers/codex/sessions/${encodeURIComponent(parentSessionId)}/subagents/${encodeURIComponent(threadId)}/input`,
    { method: 'POST', body: JSON.stringify({ content }), signal },
  );
  return readData(response);
}

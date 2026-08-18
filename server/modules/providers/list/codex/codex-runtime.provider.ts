import {
  CodexAppServerError,
  CodexAppServerClient,
  type CodexAppServerEventHandler,
} from '@/modules/providers/list/codex/codex-app-server.provider.js';
import {
  appendFilesInputTag,
  buildCodexInputItems,
  normalizeImageDescriptors,
} from '@/shared/image-attachments.js';
import { notifyRunFailed, notifyRunStopped } from '@/modules/notifications/index.js';
import { createCompleteMessage, createNormalizedMessage } from '@/shared/utils.js';
import type {
  AnyRecord,
  ProviderPermissionDecision,
  ProviderRuntimeContext,
  ProviderRuntimeWriter,
} from '@/shared/types.js';

type CodexRunOptions = AnyRecord & {
  sessionId?: string;
  sessionSummary?: string;
  cwd?: string;
  projectPath?: string;
  model?: string;
  effort?: string;
  images?: unknown;
  files?: unknown;
  permissionMode?: string;
};

type ActiveCodexSession = {
  appSessionId: string;
  threadId: string;
  turnId: string | null;
  writer: ProviderRuntimeWriter;
  client: CodexAppServerClient;
  status: 'running' | 'aborted' | 'completed';
  startedAt: string;
};

type PendingCodexApproval = {
  requestId: string;
  rpcId: string | number;
  method: string;
  sessionId: string;
  threadId: string;
  toolName: string;
  input: unknown;
  context: unknown;
  receivedAt: Date;
  client: CodexAppServerClient;
};

type ThreadResponse = {
  thread?: { id?: string };
};

type TurnResponse = {
  turn?: { id?: string };
};

const activeCodexSessions = new Map<string, ActiveCodexSession>();
const pendingCodexApprovals = new Map<string, PendingCodexApproval>();
const sendRunFailedNotification = notifyRunFailed as (input: AnyRecord) => unknown;
const sendRunStoppedNotification = notifyRunStopped as (input: AnyRecord) => unknown;

function describeCodexRunError(error: Error): { content: string; code?: string } {
  if (error instanceof CodexAppServerError && error.code === 'CODEX_THREAD_BUSY') {
    return {
      code: error.code,
      content: 'This Codex thread is currently open in the native Codex CLI. Exit that CLI session, then retry this message.',
    };
  }
  return { content: error.message };
}

function mapPermissionMode(permissionMode: string): {
  sandbox: 'workspace-write' | 'danger-full-access';
  approvalPolicy: 'untrusted' | 'never';
} {
  if (permissionMode === 'bypassPermissions') {
    return { sandbox: 'danger-full-access', approvalPolicy: 'never' };
  }
  if (permissionMode === 'acceptEdits') {
    return { sandbox: 'workspace-write', approvalPolicy: 'never' };
  }
  return { sandbox: 'workspace-write', approvalPolicy: 'untrusted' };
}

function adaptCompletedItem(item: AnyRecord): AnyRecord | null {
  switch (item.type) {
    case 'agentMessage':
      return { type: 'item', itemType: 'agent_message', uuid: item.id, message: { role: 'assistant', content: item.text } };
    case 'reasoning':
      return { type: 'item', itemType: 'reasoning', uuid: item.id, message: { role: 'assistant', content: [...(item.summary ?? []), ...(item.content ?? [])].join('\n') } };
    case 'commandExecution':
      return { type: 'item', itemType: 'command_execution', uuid: item.id, command: item.command, output: item.aggregatedOutput, exitCode: item.exitCode, status: item.status };
    case 'fileChange':
      return { type: 'item', itemType: 'file_change', uuid: item.id, changes: item.changes, status: item.status };
    case 'mcpToolCall':
      return { type: 'item', itemType: 'mcp_tool_call', uuid: item.id, server: item.server, tool: item.tool, arguments: item.arguments, result: item.result, error: item.error, status: item.status };
    case 'webSearch':
      return { type: 'item', itemType: 'web_search', uuid: item.id, query: item.query };
    case 'plan':
      return { type: 'item', itemType: 'todo_list', uuid: item.id, items: item.text };
    default:
      return item.type ? { type: 'item', itemType: item.type, uuid: item.id, item } : null;
  }
}

function sendMessage(writer: ProviderRuntimeWriter, data: unknown): void {
  try {
    if (writer.isSSEStreamWriter || writer.isWebSocketWriter) {
      writer.send(data);
    } else {
      writer.send(JSON.stringify(data));
    }
  } catch (error) {
    console.error('[Codex] Error sending message:', error);
  }
}

function approvalToolName(method: string): string {
  return method === 'item/fileChange/requestApproval' ? 'FileChanges' : 'Bash';
}

function createApprovalRequestId(threadId: string, rpcId: string | number): string {
  return `codex:${threadId}:${String(rpcId)}`;
}

function clearPendingApprovalsForSession(sessionId: string): void {
  for (const [requestId, pending] of pendingCodexApprovals.entries()) {
    if (pending.sessionId === sessionId) {
      pendingCodexApprovals.delete(requestId);
    }
  }
}

function resolveCodexApproval(requestId: string, decision: ProviderPermissionDecision): void {
  const pending = pendingCodexApprovals.get(requestId);
  if (!pending) {
    return;
  }
  pendingCodexApprovals.delete(requestId);
  const accepted = decision.allow;
  pending.client.respond(pending.rpcId, {
    decision: accepted ? 'accept' : 'decline',
  });
  sendMessage(pendingCodexApprovalsWriter(pending), createNormalizedMessage({
    kind: 'permission_cancelled',
    provider: 'codex',
    sessionId: pending.threadId,
    requestId,
    reason: accepted ? 'resolved' : decision.message || 'declined',
  }));
}

function pendingCodexApprovalsWriter(pending: PendingCodexApproval): ProviderRuntimeWriter {
  return activeCodexSessions.get(pending.sessionId)?.writer ?? { send() {} };
}

function listPendingCodexApprovals(sessionId: string): unknown[] {
  return [...pendingCodexApprovals.values()]
    .filter((pending) => pending.sessionId === sessionId)
    .map((pending) => ({
      requestId: pending.requestId,
      toolName: pending.toolName,
      input: pending.input,
      context: pending.context,
      sessionId: pending.sessionId,
      receivedAt: pending.receivedAt,
    }));
}

/** Executes one turn against the user's unmodified native Codex session store. */
export async function queryCodex(
  command: string,
  options: CodexRunOptions = {},
  writer: ProviderRuntimeWriter,
  context: ProviderRuntimeContext,
): Promise<void> {
  const {
    sessionId,
    sessionSummary,
    cwd,
    projectPath,
    model,
    effort,
    images,
    files,
    permissionMode = 'default',
  } = options;
  const appSessionId = sessionId || '';
  const providerSessionId = context.resolveProviderSessionId(sessionId);
  const resolvedModel = await context.resolveResumeModel(sessionId, model);
  const workingDirectory = cwd || projectPath || process.cwd();
  const permission = mapPermissionMode(permissionMode);
  const catalog = await context.getProviderModels();
  const selectedModel = catalog.OPTIONS.find((option) => option.value === resolvedModel) || null;
  const allowedEfforts = selectedModel?.effort?.values?.map((value) => value.value) || [];
  const resolvedEffort = typeof effort === 'string' && effort !== 'default' && allowedEfforts.includes(effort)
    ? effort
    : undefined;

  let nativeThreadId = providerSessionId;
  const appClient = new CodexAppServerClient();
  let unsubscribe = () => {};
  let terminalError: Error | null = null;
  let completionResolve: () => void = () => {};
  const completion = new Promise<void>((resolve) => { completionResolve = resolve; });
  let releasePromise: Promise<void> | null = null;
  const releaseWriter = (): Promise<void> => {
    if (!releasePromise) {
      unsubscribe();
      releasePromise = appClient.stop();
    }
    return releasePromise;
  };

  try {
    const threadParams = {
      model: resolvedModel || null,
      cwd: workingDirectory,
      approvalPolicy: permission.approvalPolicy,
      sandbox: permission.sandbox,
    };
    const threadResponse = providerSessionId
      ? await appClient.request<ThreadResponse>('thread/resume', {
          threadId: providerSessionId,
          ...threadParams,
        })
      : await appClient.request<ThreadResponse>('thread/start', {
          ...threadParams,
          ephemeral: false,
        });
    nativeThreadId = threadResponse.thread?.id || providerSessionId;
    if (!nativeThreadId) {
      throw new Error('Codex app-server did not return a native thread id');
    }

    if (!providerSessionId) {
      writer.setSessionId?.(nativeThreadId);
      sendMessage(writer, createNormalizedMessage({
        kind: 'session_created',
        provider: 'codex',
        sessionId: nativeThreadId,
        newSessionId: nativeThreadId,
      }));
    }

    const active: ActiveCodexSession = {
      appSessionId: appSessionId || nativeThreadId,
      threadId: nativeThreadId,
      turnId: null,
      writer,
      client: appClient,
      status: 'running',
      startedAt: new Date().toISOString(),
    };
    activeCodexSessions.set(active.appSessionId, active);

    const handler: CodexAppServerEventHandler = (event) => {
      const method = event.method;
      const params = event.params && typeof event.params === 'object'
        ? event.params as AnyRecord
        : {};
      const eventTurnId = typeof params.turnId === 'string'
        ? params.turnId
        : typeof params.turn?.id === 'string'
          ? params.turn.id
          : null;
      if (active.turnId && eventTurnId && eventTurnId !== active.turnId) {
        return;
      }

      if (
        event.id !== undefined
        && (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval')
      ) {
        const requestId = createApprovalRequestId(nativeThreadId!, event.id);
        const pending: PendingCodexApproval = {
          requestId,
          rpcId: event.id,
          method,
          sessionId: active.appSessionId,
          threadId: nativeThreadId!,
          toolName: approvalToolName(method),
          input: params,
          context: { reason: params.reason, cwd: params.cwd },
          receivedAt: new Date(),
          client: appClient,
        };
        pendingCodexApprovals.set(requestId, pending);
        sendMessage(writer, createNormalizedMessage({
          kind: 'permission_request',
          provider: 'codex',
          sessionId: nativeThreadId,
          requestId,
          toolName: pending.toolName,
          input: pending.input,
          context: pending.context,
        }));
        return;
      }
      if (event.id !== undefined && method) {
        appClient.reject(
          event.id,
          -32601,
          `CloudCLI does not yet support Codex server request: ${method}`,
        );
        sendMessage(writer, createNormalizedMessage({
          kind: 'error',
          provider: 'codex',
          sessionId: nativeThreadId,
          content: `Codex requested an unsupported interactive operation: ${method}`,
        }));
        return;
      }

      if (method === 'turn/started' && eventTurnId) {
        active.turnId = eventTurnId;
        return;
      }
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        sendMessage(writer, createNormalizedMessage({
          kind: 'stream_delta',
          provider: 'codex',
          sessionId: nativeThreadId,
          id: typeof params.itemId === 'string' ? params.itemId : undefined,
          role: 'assistant',
          content: params.delta,
        }));
        return;
      }
      if (method === 'item/completed' && params.item && typeof params.item === 'object') {
        const item = params.item as AnyRecord;
        if (item.type === 'agentMessage') {
          return;
        }
        const adapted = adaptCompletedItem(item);
        if (adapted) {
          for (const message of context.normalizeMessage(adapted, nativeThreadId)) {
            sendMessage(writer, message);
          }
        }
        return;
      }
      if (method === 'thread/tokenUsage/updated') {
        sendMessage(writer, createNormalizedMessage({
          kind: 'status',
          provider: 'codex',
          sessionId: nativeThreadId,
          text: 'token_budget',
          tokenBudget: params.tokenUsage,
        }));
        return;
      }
      if (method === 'error') {
        const message = typeof params.message === 'string'
          ? params.message
          : typeof params.error?.message === 'string'
            ? params.error.message
            : 'Codex app-server reported an error';
        terminalError = new Error(message);
        sendMessage(writer, createNormalizedMessage({
          kind: 'error', provider: 'codex', sessionId: nativeThreadId, content: message,
        }));
        if (params.fatal === true) {
          completionResolve();
        }
        return;
      }
      if (method === 'turn/completed') {
        const turn = params.turn as AnyRecord | undefined;
        if (turn?.status === 'failed') {
          const message = typeof turn.error?.message === 'string' ? turn.error.message : 'Codex turn failed';
          terminalError = new Error(message);
          sendMessage(writer, createNormalizedMessage({
            kind: 'error', provider: 'codex', sessionId: nativeThreadId, content: message,
          }));
        }
        clearPendingApprovalsForSession(active.appSessionId);
        completionResolve();
      }
    };
    unsubscribe = appClient.subscribe(nativeThreadId, handler);

    const promptWithFiles = appendFilesInputTag(command, files);
    const input = normalizeImageDescriptors(images).length > 0
      ? buildCodexInputItems(promptWithFiles, images, workingDirectory).map((item) => (
          item.type === 'local_image'
            ? { type: 'localImage', path: item.path }
            : { type: 'text', text: item.text, text_elements: [] }
        ))
      : [{ type: 'text', text: promptWithFiles, text_elements: [] }];
    const turnResponse = await appClient.request<TurnResponse>('turn/start', {
      threadId: nativeThreadId,
      input,
      cwd: workingDirectory,
      model: resolvedModel || null,
      effort: resolvedEffort || null,
      approvalPolicy: permission.approvalPolicy,
    });
    active.turnId = turnResponse.turn?.id || active.turnId;
    if (!active.turnId) {
      throw new Error('Codex app-server did not return a turn id');
    }

    await completion;
    const aborted = active.status === 'aborted';
    active.status = aborted ? 'aborted' : 'completed';
    await releaseWriter();
    sendMessage(writer, createNormalizedMessage({
      kind: 'stream_end', provider: 'codex', sessionId: nativeThreadId,
    }));
    sendMessage(writer, createCompleteMessage({
      provider: 'codex',
      sessionId: nativeThreadId,
      actualSessionId: nativeThreadId,
      exitCode: terminalError ? 1 : 0,
      aborted,
    }));

    if (terminalError) {
      sendRunFailedNotification({
        userId: writer.userId || null,
        provider: 'codex',
        sessionId: appSessionId || nativeThreadId,
        sessionName: sessionSummary,
        error: terminalError,
      });
    } else if (!aborted) {
      sendRunStoppedNotification({
        userId: writer.userId || null,
        provider: 'codex',
        sessionId: appSessionId || nativeThreadId,
        sessionName: sessionSummary,
        stopReason: 'completed',
      });
    }
  } catch (error) {
    const failedSession = activeCodexSessions.get(appSessionId || nativeThreadId || '');
    if (failedSession?.status === 'running') {
      failedSession.status = 'completed';
    }
    let runError = error instanceof Error ? error : new Error(String(error));
    try {
      await releaseWriter();
    } catch (releaseError) {
      const releaseMessage = releaseError instanceof Error ? releaseError.message : String(releaseError);
      runError = new Error(`${runError.message}; failed to release Codex writer: ${releaseMessage}`);
    }
    console.error('[Codex] Native app-server error:', runError);
    const installed = await context.isProviderInstalled();
    const described = installed
      ? describeCodexRunError(runError)
      : { content: 'Codex CLI is not configured. Please set up authentication first.' };
    sendMessage(writer, createNormalizedMessage({
      kind: 'error',
      provider: 'codex',
      sessionId: nativeThreadId || appSessionId,
      content: described.content,
      code: described.code,
    }));
    sendMessage(writer, createCompleteMessage({
      provider: 'codex', sessionId: nativeThreadId || appSessionId, exitCode: 1,
    }));
    sendRunFailedNotification({
      userId: writer.userId || null,
      provider: 'codex',
      sessionId: appSessionId || nativeThreadId,
      sessionName: sessionSummary,
      error: runError,
    });
  } finally {
    clearPendingApprovalsForSession(appSessionId || nativeThreadId || '');
    await releaseWriter().catch((error) => {
      console.error('[Codex] Failed to release native thread writer:', error);
    });
  }
}

/** Interrupts only the active turn started by this CloudCLI runtime. */
export async function abortCodexSession(sessionId: string): Promise<boolean> {
  const active = activeCodexSessions.get(sessionId);
  if (!active || active.status !== 'running' || !active.turnId) {
    return false;
  }
  active.status = 'aborted';
  await active.client.request('turn/interrupt', {
    threadId: active.threadId,
    turnId: active.turnId,
  });
  return true;
}

export function isCodexSessionActive(sessionId: string): boolean {
  return activeCodexSessions.get(sessionId)?.status === 'running';
}

export function getActiveCodexSessions(): Array<{
  id: string;
  status: ActiveCodexSession['status'];
  startedAt: string;
}> {
  return [...activeCodexSessions.entries()]
    .filter(([, session]) => session.status === 'running')
    .map(([id, session]) => ({ id, status: session.status, startedAt: session.startedAt }));
}

export const codexRuntime = {
  run: queryCodex,
  abort: abortCodexSession,
  permissions: {
    resolve: resolveCodexApproval,
    listPending: listPendingCodexApprovals,
  },
};

const completedSessionCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, session] of activeCodexSessions.entries()) {
    if (session.status !== 'running' && new Date(session.startedAt).getTime() < cutoff) {
      activeCodexSessions.delete(id);
    }
  }
}, 5 * 60 * 1000);
completedSessionCleanupTimer.unref?.();

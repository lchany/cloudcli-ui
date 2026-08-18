import type { AnyRecord, NormalizedMessage } from '@/shared/types.js';

type NormalizeProviderMessage = (
  raw: unknown,
  sessionId: string | null,
) => NormalizedMessage[];

export type CodexThreadRelationshipContext = {
  parentThreadId?: string;
  directChildThreadIds: ReadonlySet<string>;
};

function textFromUserContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      const record = part as AnyRecord;
      return typeof record.text === 'string'
        ? record.text
        : typeof record.content === 'string'
          ? record.content
          : '';
    })
    .filter(Boolean)
    .join('\n');
}

function resultContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Converts Codex app-server ThreadItems through the established session
 * normalizer for the Codex runtime and parent-scoped sub-agent service.
 */
export class CodexThreadItemNormalizer {
  constructor(private readonly normalizeProviderMessage: NormalizeProviderMessage) {}

  normalize(
    item: AnyRecord,
    threadId: string,
    relationships?: CodexThreadRelationshipContext,
  ): NormalizedMessage[] {
    const adapted = this.adapt(item, relationships);
    return adapted.flatMap((raw) => this.normalizeProviderMessage(raw, threadId));
  }

  private unknownItem(item: AnyRecord, id?: string): AnyRecord[] {
    return item.type
      ? [{ type: 'item', itemType: item.type, uuid: id, item }]
      : [];
  }

  private adapt(
    item: AnyRecord,
    relationships?: CodexThreadRelationshipContext,
  ): AnyRecord[] {
    const id = typeof item.id === 'string' ? item.id : undefined;
    switch (item.type) {
      case 'userMessage':
        return [{
          type: 'item',
          uuid: id,
          message: { role: 'user', content: textFromUserContent(item.content) },
        }];
      case 'agentMessage':
        return [{
          type: 'item',
          itemType: 'agent_message',
          uuid: id,
          message: { role: 'assistant', content: item.text },
        }];
      case 'reasoning':
        return [{
          type: 'thinking',
          isReasoning: true,
          uuid: id,
          message: {
            role: 'assistant',
            content: [...(item.summary ?? []), ...(item.content ?? [])].join('\n'),
          },
        }];
      case 'commandExecution':
        return [
          {
            type: 'item',
            itemType: 'command_execution',
            uuid: id,
            command: item.command,
            output: item.aggregatedOutput,
            exitCode: item.exitCode,
            status: item.status,
          },
          {
            type: 'tool_result',
            uuid: `${id ?? 'command'}:result`,
            toolCallId: id,
            output: resultContent(item.aggregatedOutput),
            isError: item.exitCode !== 0,
          },
        ];
      case 'fileChange':
        return [{
          type: 'item',
          itemType: 'file_change',
          uuid: id,
          changes: item.changes,
          status: item.status,
        }];
      case 'mcpToolCall': {
        const toolUse = {
          type: 'item',
          itemType: 'mcp_tool_call',
          uuid: id,
          server: item.server,
          tool: item.tool,
          arguments: item.arguments,
          result: item.result,
          error: item.error,
          status: item.status,
        };
        if (item.result === undefined && item.error === undefined) {
          return [toolUse];
        }
        return [toolUse, {
          type: 'tool_result',
          uuid: `${id ?? 'mcp'}:result`,
          toolCallId: id,
          output: resultContent(item.error ?? item.result),
          isError: item.error !== undefined && item.error !== null,
        }];
      }
      case 'webSearch':
        return [{
          type: 'item', itemType: 'web_search', uuid: id, query: item.query,
        }];
      case 'plan':
        return [{
          type: 'item', itemType: 'todo_list', uuid: id, items: item.text,
        }];
      case 'collabAgentToolCall': {
        const childThreadId = Array.isArray(item.receiverThreadIds)
          ? item.receiverThreadIds.find((value: unknown): value is string => (
              typeof value === 'string'
              && relationships?.directChildThreadIds.has(value) === true
            ))
          : undefined;
        const targetsParent = Array.isArray(item.receiverThreadIds)
          && typeof relationships?.parentThreadId === 'string'
          && item.receiverThreadIds.includes(relationships.parentThreadId);
        if (!childThreadId) {
          return targetsParent ? [] : this.unknownItem(item, id);
        }
        return [{
          type: 'tool_use',
          uuid: id,
          toolName: 'Task',
          toolCallId: id,
          toolInput: {
            description: item.prompt || item.tool || 'Codex sub-agent',
            prompt: item.prompt,
            status: item.status,
          },
          subagentThreadId: childThreadId,
          subagentParentThreadId: item.senderThreadId,
        }];
      }
      case 'subAgentActivity': {
        const agentThreadId = typeof item.agentThreadId === 'string'
          ? item.agentThreadId
          : undefined;
        if (!agentThreadId || !relationships?.directChildThreadIds.has(agentThreadId)) {
          return agentThreadId === relationships?.parentThreadId
            ? []
            : this.unknownItem(item, id);
        }
        return [{
          type: 'tool_use',
          uuid: id,
          toolName: 'Task',
          toolCallId: id,
          toolInput: {
            description: item.agentPath || 'Codex sub-agent',
            status: item.kind,
          },
          subagentThreadId: agentThreadId,
          subagentNickname: item.agentPath,
        }];
      }
      default:
        return this.unknownItem(item, id);
    }
  }
}

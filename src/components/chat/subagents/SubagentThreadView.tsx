import React, { useMemo } from 'react';

import { normalizedToChatMessages } from '../hooks/useChatMessages';
import MessageComponent from '../view/subcomponents/MessageComponent';
import type { ChatMessage } from '../types/types';

import type { CodexSubagentThreadDetail } from './subagentApi';
import { SubagentThreadState } from './SubagentThreadState';

type SubagentThreadViewProps = {
  detail: CodexSubagentThreadDetail;
  onOpenSubagent: (threadId: string, label?: string, nested?: boolean) => void;
};

const createEmptyDiff = () => [];

export function SubagentThreadView({ detail, onOpenSubagent }: SubagentThreadViewProps) {
  const messages = useMemo(() => normalizedToChatMessages(detail.messages), [detail.messages]);

  return (
    <div className="space-y-4 px-4 py-4">
      <SubagentThreadState
        descendants={detail.descendants}
        hasMessages={messages.length > 0}
        onOpenSubagent={onOpenSubagent}
      />

      {messages.length > 0 && (
        <div className="space-y-4">
          {messages.map((message: ChatMessage, index) => (
            <MessageComponent
              key={`${String(message.timestamp)}-${index}`}
              message={message}
              prevMessage={messages[index - 1] || null}
              createDiff={createEmptyDiff}
              provider="codex"
              showThinking
              onOpenSubagent={onOpenSubagent}
            />
          ))}
        </div>
      )}
    </div>
  );
}

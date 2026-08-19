import React from 'react';
import { useTranslation } from 'react-i18next';

import type { CodexSubagentSummary } from './subagentApi';

type SubagentThreadStateProps = {
  descendants: CodexSubagentSummary[];
  hasMessages: boolean;
  onOpenSubagent: (threadId: string, label?: string, nested?: boolean) => void;
};

export function SubagentThreadState({
  descendants,
  hasMessages,
  onOpenSubagent,
}: SubagentThreadStateProps) {
  const { t } = useTranslation('chat');
  return (
    <>
      {descendants.length > 0 && (
        <section aria-label="Nested sub-agents" className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t('subagents.nested', { defaultValue: 'Nested sub-agents' })}
          </div>
          {descendants.map((child) => (
            <button
              key={child.threadId}
              type="button"
              className="flex w-full items-center justify-between rounded-lg border border-border bg-muted/20 px-3 py-2 text-left hover:bg-muted/40"
              onClick={() => onOpenSubagent(child.threadId, child.nickname || child.role || 'Sub-agent', true)}
            >
              <span className="min-w-0 truncate text-sm font-medium">
                {child.nickname || child.role || 'Sub-agent'}
              </span>
              <span className="ml-3 flex-shrink-0 text-xs text-muted-foreground">
                {child.status.type} ›
              </span>
            </button>
          ))}
        </section>
      )}
      {!hasMessages && (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('subagents.noMessages', { defaultValue: 'This sub-agent has no visible messages yet.' })}
        </div>
      )}
    </>
  );
}

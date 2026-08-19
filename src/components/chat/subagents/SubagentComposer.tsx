import React from 'react';
import { useTranslation } from 'react-i18next';

type SubagentComposerProps = {
  canAcceptDirectInput: boolean | null;
};

export function SubagentComposer({ canAcceptDirectInput }: SubagentComposerProps) {
  const { t } = useTranslation('chat');
  if (canAcceptDirectInput !== true) {
    return (
      <div className="border-t border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
        {t('subagents.readOnly', {
          defaultValue: 'Direct input is unavailable in this Codex version. This thread is read-only.',
        })}
      </div>
    );
  }

  return (
    <div className="border-t border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
      {t('subagents.inputUnavailable', { defaultValue: 'Direct input is temporarily unavailable.' })}
    </div>
  );
}

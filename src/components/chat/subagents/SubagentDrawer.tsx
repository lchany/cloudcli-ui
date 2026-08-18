import React, { useCallback, useRef } from 'react';
import { ChevronLeft, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Dialog, DialogContent, DialogTitle } from '../../../shared/view/ui';

import { SubagentComposer } from './SubagentComposer';
import { SubagentThreadView } from './SubagentThreadView';
import type { useSubagentDrawer } from './useSubagentDrawer';

type DrawerController = ReturnType<typeof useSubagentDrawer>;

type SubagentDrawerProps = {
  controller: DrawerController;
};

export function SubagentDrawer({ controller }: SubagentDrawerProps) {
  const { t } = useTranslation('chat');
  const dragStart = useRef<{ x: number; width: number } | null>(null);
  const current = controller.path[controller.path.length - 1];
  const { setWidth, width } = controller;

  const onPointerMove = useCallback((event: PointerEvent) => {
    if (!dragStart.current) return;
    setWidth(dragStart.current.width + dragStart.current.x - event.clientX);
  }, [setWidth]);

  const stopDragging = useCallback(() => {
    dragStart.current = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', stopDragging);
  }, [onPointerMove]);

  const startDragging = (event: React.PointerEvent) => {
    dragStart.current = { x: event.clientX, width };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDragging);
  };

  return (
    <Dialog open={controller.isOpen} onOpenChange={(open) => { if (!open) controller.dismiss(); }}>
      <DialogContent
        aria-describedby={undefined}
        className="bottom-0 left-auto right-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col rounded-none border-y-0 border-r-0 bg-background p-0 sm:animate-none"
        wrapperClassName="overflow-hidden"
        style={{ width: controller.width }}
        onEscapeKeyDown={(event) => {
          if (controller.path.length > 1) {
            event.preventDefault();
            controller.close();
          }
        }}
      >
        <DialogTitle>{t('subagents.title', { defaultValue: 'Codex sub-agent' })}</DialogTitle>
        <div
          role="separator"
          aria-label={t('subagents.resize', { defaultValue: 'Resize sub-agent drawer' })}
          aria-orientation="vertical"
          tabIndex={0}
          className="absolute bottom-0 left-0 top-0 z-10 hidden w-2 -translate-x-1/2 cursor-col-resize sm:block"
          onPointerDown={startDragging}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') controller.setWidth(controller.width + 24);
            if (event.key === 'ArrowRight') controller.setWidth(controller.width - 24);
          }}
        />

        <header className="flex min-h-14 items-center gap-2 border-b border-border px-3">
          {controller.path.length > 1 && (
            <button type="button" aria-label={t('subagents.back', { defaultValue: 'Back to parent sub-agent' })} className="rounded-md p-2 hover:bg-muted" onClick={controller.close}>
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1 text-sm font-medium">
              {controller.path.map((entry, index) => (
                <React.Fragment key={entry.threadId}>
                  {index > 0 && <span className="text-muted-foreground">/</span>}
                  <span className="truncate">{entry.label}</span>
                </React.Fragment>
              ))}
            </div>
            <div className="text-xs text-muted-foreground">
              {controller.detail?.role || 'Codex sub-agent'} · {controller.detail?.status.type || 'loading'}
              {controller.isStale ? ' · stale' : ''}
            </div>
          </div>
          <button type="button" aria-label={t('subagents.refresh', { defaultValue: 'Refresh sub-agent' })} className="rounded-md p-2 hover:bg-muted" onClick={() => void controller.refresh()}>
            <RefreshCw className={`h-4 w-4 ${controller.loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" aria-label={t('subagents.close', { defaultValue: 'Close sub-agent' })} className="rounded-md p-2 hover:bg-muted" onClick={controller.dismiss}>
            <X className="h-4 w-4" />
          </button>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          {controller.loading && !controller.detail ? (
            <div className="p-6 text-center text-sm text-muted-foreground">{t('subagents.loading', { defaultValue: 'Loading sub-agent…' })}</div>
          ) : controller.error && !controller.detail ? (
            <div className="space-y-3 p-6 text-center text-sm text-destructive">
              <p>{controller.error}</p>
              <button type="button" className="rounded-md border border-border px-3 py-1.5 text-foreground" onClick={() => void controller.refresh()}>
                {t('subagents.retry', { defaultValue: 'Retry' })}
              </button>
            </div>
          ) : controller.detail ? (
            <SubagentThreadView detail={controller.detail} onOpenSubagent={controller.open} />
          ) : current ? (
            <div className="p-6 text-center text-sm text-muted-foreground">{t('subagents.waiting', { defaultValue: 'Waiting for thread data…' })}</div>
          ) : null}
        </main>

        <SubagentComposer canAcceptDirectInput={controller.detail?.canAcceptDirectInput ?? null} />
      </DialogContent>
    </Dialog>
  );
}

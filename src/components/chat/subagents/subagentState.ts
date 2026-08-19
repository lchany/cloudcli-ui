import type { CodexSubagentStatus } from './subagentApi';

export type SubagentPathEntry = { threadId: string; label: string };

export function clampSubagentDrawerWidth(requested: number, viewportWidth: number): number {
  if (viewportWidth < 740) return Math.max(0, viewportWidth);
  const maximum = Math.min(900, Math.max(420, viewportWidth - 320));
  return Math.min(maximum, Math.max(420, requested));
}

export function pushSubagentPath(
  path: SubagentPathEntry[],
  next: SubagentPathEntry,
): SubagentPathEntry[] {
  const existingIndex = path.findIndex((entry) => entry.threadId === next.threadId);
  if (existingIndex >= 0) return path.slice(0, existingIndex + 1);
  return [...path, next];
}

export function popSubagentPath(path: SubagentPathEntry[]): SubagentPathEntry[] {
  return path.length > 1 ? path.slice(0, -1) : [];
}

export function shouldPollSubagent(status: CodexSubagentStatus | undefined, visible: boolean): boolean {
  return visible && status?.type === 'active';
}

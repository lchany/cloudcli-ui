export function shouldRenderSubagentInlineResult(
  isComplete: boolean,
  hasToolResult: boolean,
  subagentThreadId?: string,
): boolean {
  return isComplete && hasToolResult && !subagentThreadId;
}

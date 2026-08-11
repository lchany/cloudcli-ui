import type { CodexOptions } from '@openai/codex-sdk';

/** Maps the deployment's configured Codex wrapper into the SDK spawn option. */
export function resolveCodexOptions(
  environment: NodeJS.ProcessEnv = process.env,
): CodexOptions {
  const codexPathOverride = environment.CLOUDCLI_CODEX_PATH?.trim();

  return codexPathOverride ? { codexPathOverride } : {};
}

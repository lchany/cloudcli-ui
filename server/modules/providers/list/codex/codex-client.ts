import path from 'node:path';

export type CodexLaunchSpec = {
  command: string;
  args: string[];
};

const SAFE_NETWORK_NAMESPACE = /^[A-Za-z0-9_.-]+$/;

/** Resolves the CloudCLI-owned Codex app-server process command and argument vector. */
export function resolveCodexLaunchSpec(
  environment: NodeJS.ProcessEnv = process.env,
): CodexLaunchSpec {
  const configuredPath = environment.CLOUDCLI_CODEX_PATH?.trim();
  const codexPath = configuredPath || 'codex';
  const networkNamespace = environment.CLOUDCLI_CODEX_NETWORK_NAMESPACE?.trim();

  if (configuredPath && !path.isAbsolute(configuredPath)) {
    throw new Error('CLOUDCLI_CODEX_PATH must be an absolute executable path');
  }
  if (networkNamespace && !SAFE_NETWORK_NAMESPACE.test(networkNamespace)) {
    throw new Error('CLOUDCLI_CODEX_NETWORK_NAMESPACE contains unsupported characters');
  }

  if (networkNamespace) {
    return {
      command: '/usr/sbin/ip',
      args: ['netns', 'exec', networkNamespace, codexPath, 'app-server', '--stdio'],
    };
  }

  return {
    command: codexPath,
    args: ['app-server', '--stdio'],
  };
}

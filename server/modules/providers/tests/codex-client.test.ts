import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveCodexLaunchSpec } from '@/modules/providers/list/codex/codex-client.js';

test('launches the configured Codex executable as an app server', () => {
  assert.deepEqual(resolveCodexLaunchSpec({
    CLOUDCLI_CODEX_PATH: '  /opt/cloudcli-vpn-bin/codex  ',
  }), {
    command: '/opt/cloudcli-vpn-bin/codex',
    args: ['app-server', '--stdio'],
  });
});

test('uses Codex from PATH when no executable is configured', () => {
  assert.deepEqual(resolveCodexLaunchSpec({}), {
    command: 'codex',
    args: ['app-server', '--stdio'],
  });
});

test('runs the same Codex executable inside the configured network namespace', () => {
  assert.deepEqual(resolveCodexLaunchSpec({
    CLOUDCLI_CODEX_PATH: '/root/.local/bin/codex',
    CLOUDCLI_CODEX_NETWORK_NAMESPACE: 'vpnns',
  }), {
    command: '/usr/sbin/ip',
    args: ['netns', 'exec', 'vpnns', '/root/.local/bin/codex', 'app-server', '--stdio'],
  });
});

test('rejects shell-like namespace values and relative configured executables', () => {
  assert.throws(
    () => resolveCodexLaunchSpec({ CLOUDCLI_CODEX_NETWORK_NAMESPACE: 'vpnns;id' }),
    /unsupported characters/,
  );
  assert.throws(
    () => resolveCodexLaunchSpec({ CLOUDCLI_CODEX_PATH: './codex' }),
    /absolute executable path/,
  );
});

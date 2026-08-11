import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveCodexOptions } from '@/modules/providers/list/codex/codex-client.js';

test('passes CLOUDCLI_CODEX_PATH to the Codex SDK executable override', () => {
  assert.deepEqual(resolveCodexOptions({
    CLOUDCLI_CODEX_PATH: '  /opt/cloudcli-vpn-bin/codex  ',
  }), {
    codexPathOverride: '/opt/cloudcli-vpn-bin/codex',
  });
});

test('uses the SDK default executable when CLOUDCLI_CODEX_PATH is unset', () => {
  assert.deepEqual(resolveCodexOptions({}), {});
});

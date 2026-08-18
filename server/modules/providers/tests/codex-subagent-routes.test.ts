import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseCodexSubagentInput,
  parseCodexThreadId,
} from '@/modules/providers/provider.routes.js';
import { AppError } from '@/shared/utils.js';

test('parses conservative Codex thread ids', () => {
  assert.equal(parseCodexThreadId(' 019abc-DEF_123.4 '), '019abc-DEF_123.4');
  for (const value of ['', '../child', 'child/id', 'a'.repeat(121)]) {
    assert.throws(
      () => parseCodexThreadId(value),
      (error: unknown) => error instanceof AppError && error.code === 'INVALID_CODEX_THREAD_ID',
    );
  }
});

test('accepts trimmed content and ignores unrelated body fields', () => {
  assert.equal(parseCodexSubagentInput({ content: '  continue  ', cwd: '/tmp' }), 'continue');
});

test('rejects missing, empty, and oversized direct input', () => {
  for (const value of [undefined, {}, { content: '   ' }, { content: 'x'.repeat(20_001) }]) {
    assert.throws(
      () => parseCodexSubagentInput(value),
      (error: unknown) => error instanceof AppError
        && error.code === 'INVALID_CODEX_SUBAGENT_INPUT',
    );
  }
});

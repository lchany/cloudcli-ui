import assert from 'node:assert/strict';
import test from 'node:test';

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SubagentComposer } from './SubagentComposer';
import { shouldRenderSubagentInlineResult } from './subagentPresentation';
import { SubagentThreadState } from './SubagentThreadState';

test('renders the protocol-gated read-only composer', () => {
  const html = renderToStaticMarkup(
    React.createElement(SubagentComposer, { canAcceptDirectInput: false }),
  );
  assert.match(html, /read-only/i);
  assert.doesNotMatch(html, /textarea/i);
});

test('renders an empty child thread without throwing', () => {
  const html = renderToStaticMarkup(
    React.createElement(SubagentThreadState, {
      descendants: [],
      hasMessages: false,
      onOpenSubagent() {},
    }),
  );
  assert.match(html, /no visible messages/i);
});

test('renders nested child navigation', () => {
  const html = renderToStaticMarkup(
    React.createElement(SubagentThreadState, {
      descendants: [{
          threadId: 'grandchild-1',
          parentThreadId: 'child-1',
          nickname: 'Verifier',
          status: { type: 'active' },
          canAcceptDirectInput: false,
        }],
      hasMessages: false,
      onOpenSubagent() {},
    }),
  );
  assert.match(html, /Nested sub-agents/);
  assert.match(html, /Verifier/);
  assert.match(html, /active/);
});

test('hides inline results when a dedicated sub-agent thread is available', () => {
  assert.equal(shouldRenderSubagentInlineResult(true, true, 'child-1'), false);
  assert.equal(shouldRenderSubagentInlineResult(true, true), true);
  assert.equal(shouldRenderSubagentInlineResult(false, true, 'child-1'), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appendStreamingDelta,
  completeStreamingItem,
  EMPTY_STREAMING_ITEM_STATE,
} from './realtimeStreamState';

test('separates consecutive item ids instead of concatenating their text', () => {
  const first = appendStreamingDelta(EMPTY_STREAMING_ITEM_STATE, 'message-1', 'opening');
  const second = appendStreamingDelta(first.state, 'message-2', 'answer');

  assert.equal(first.completedText, null);
  assert.equal(second.completedText, 'opening');
  assert.deepEqual(second.state, { itemId: 'message-2', text: 'answer' });
});

test('an item id change closes the previous item when its end event is missing', () => {
  const first = appendStreamingDelta(EMPTY_STREAMING_ITEM_STATE, 'message-1', 'part 1');
  const continued = appendStreamingDelta(first.state, 'message-1', ' part 2');
  const next = appendStreamingDelta(continued.state, 'message-2', 'next');

  assert.equal(next.completedText, 'part 1 part 2');
  assert.deepEqual(next.state, { itemId: 'message-2', text: 'next' });
});

test('ignores an end for another item and treats a terminal end as an idempotent fallback', () => {
  const active = appendStreamingDelta(EMPTY_STREAMING_ITEM_STATE, 'message-2', 'answer').state;
  const staleEnd = completeStreamingItem(active, 'message-1');
  const itemEnd = completeStreamingItem(staleEnd.state, 'message-2');
  const terminalEnd = completeStreamingItem(itemEnd.state, null);

  assert.equal(staleEnd.completedText, null);
  assert.deepEqual(staleEnd.state, active);
  assert.equal(itemEnd.completedText, 'answer');
  assert.deepEqual(itemEnd.state, EMPTY_STREAMING_ITEM_STATE);
  assert.equal(terminalEnd.completedText, null);
  assert.deepEqual(terminalEnd.state, EMPTY_STREAMING_ITEM_STATE);
});

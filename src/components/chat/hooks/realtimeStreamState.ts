export type StreamingItemState = {
  itemId: string | null;
  text: string;
};

export type StreamingDeltaTransition = {
  state: StreamingItemState;
  completedText: string | null;
};

export type StreamingEndTransition = StreamingDeltaTransition & {
  handled: boolean;
};

export const EMPTY_STREAMING_ITEM_STATE: StreamingItemState = {
  itemId: null,
  text: '',
};

const normalizeItemId = (itemId: unknown): string | null => (
  typeof itemId === 'string' && itemId.trim() ? itemId : null
);

/**
 * Appends one delta while preserving provider item boundaries. A changed,
 * non-empty item id closes the previous text even if its end frame was lost.
 */
export function appendStreamingDelta(
  current: StreamingItemState,
  itemId: unknown,
  delta: string,
): StreamingDeltaTransition {
  const nextItemId = normalizeItemId(itemId);
  const crossesItemBoundary = current.text.length > 0
    && current.itemId !== nextItemId
    && (current.itemId !== null || nextItemId !== null);

  if (crossesItemBoundary) {
    return {
      completedText: current.text,
      state: { itemId: nextItemId, text: delta },
    };
  }

  return {
    completedText: null,
    state: {
      itemId: current.itemId ?? nextItemId,
      text: current.text + delta,
    },
  };
}

/**
 * Completes a matching item. An end without an item id is the turn-level
 * fallback and may close any active stream; stale item ends are ignored.
 */
export function completeStreamingItem(
  current: StreamingItemState,
  itemId: unknown,
): StreamingEndTransition {
  const completedItemId = normalizeItemId(itemId);
  const handled = completedItemId === null || current.itemId === completedItemId;
  if (!handled) {
    return { state: current, completedText: null, handled: false };
  }

  return {
    state: EMPTY_STREAMING_ITEM_STATE,
    completedText: current.text || null,
    handled: true,
  };
}

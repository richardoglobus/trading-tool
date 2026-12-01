import { useCallback } from "react";
import type {
  CompositionEvent,
  KeyboardEvent,
} from "react";

/**
 * Stable-callback wrapper for IME composition handling (CJK input support).
 * Returns handlers that stay referentially stable across renders.
 */
export function useComposition<T extends HTMLElement>(handlers: {
  onKeyDown?: (event: KeyboardEvent<T>) => void;
  onCompositionStart?: (event: CompositionEvent<T>) => void;
  onCompositionEnd?: (event: CompositionEvent<T>) => void;
}) {
  const onKeyDown = useCallback(
    (event: KeyboardEvent<T>) => handlers.onKeyDown?.(event),
    [handlers.onKeyDown],
  );
  const onCompositionStart = useCallback(
    (event: CompositionEvent<T>) => handlers.onCompositionStart?.(event),
    [handlers.onCompositionStart],
  );
  const onCompositionEnd = useCallback(
    (event: CompositionEvent<T>) => handlers.onCompositionEnd?.(event),
    [handlers.onCompositionEnd],
  );
  return { onKeyDown, onCompositionStart, onCompositionEnd };
}

import type { KeyboardEvent } from 'react';

/**
 * Keeps Tab and Shift+Tab inside `e.currentTarget` (dialogs, the navigation drawer):
 * from the last focusable element Tab wraps to the first, and the other way round.
 * Call it from the container's onKeyDown; it ignores other keys.
 */
export function trapFocus(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Tab') return;
  const focusable = [
    ...e.currentTarget.querySelectorAll<HTMLElement>('button, select, input, textarea, a[href]'),
  ].filter((el) => !(el as HTMLButtonElement).disabled);
  const first = focusable[0];
  const last = focusable.at(-1);
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last?.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first?.focus();
  }
}

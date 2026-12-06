import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A dialog that moves through steps. Focus goes to the heading on every step, so screen
 * readers announce it; Tab stays inside; Escape and the backdrop call `onClose` (absent
 * while busy). Focus returns to where it was when the dialog closes.
 */
export function Modal({
  title,
  stepKey,
  onClose,
  children,
}: {
  title: string;
  stepKey: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    // Steps with a field focus it themselves (autoFocus); others focus the heading.
    if (!headingRef.current?.parentElement?.querySelector('[autofocus], [data-autofocus]'))
      headingRef.current?.focus();
  }, [stepKey]);

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="dialog dialog-wide"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose?.();
          } else if (e.key === 'Tab') {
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
        }}
      >
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

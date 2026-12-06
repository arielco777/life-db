import { useEffect, useId, useRef, type ReactNode } from 'react';
import { trapFocus } from './trapFocus';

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
          } else trapFocus(e);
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

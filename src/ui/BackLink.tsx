import type { ReactNode } from 'react';
import { Link, type RelativeRoutingType, type To } from 'react-router-dom';

/**
 * UI-6: the "← Habits" link, the same on every page. It sits at the top left above the page
 * title, at body size, with a hit area at least 44 px high.
 */
export function BackLink({
  to,
  relative,
  children,
}: {
  to: To;
  relative?: RelativeRoutingType;
  children: ReactNode;
}) {
  return (
    <Link to={to} relative={relative} className="back-link">
      ← {children}
    </Link>
  );
}

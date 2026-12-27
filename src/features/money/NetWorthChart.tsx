import { useId, useState, type KeyboardEvent } from 'react';
import { monthLabel } from './labels';
import { formatAmount } from '@/domain/services/money';
import type { NetWorthPoint } from '@/domain/services/netWorth';
import { niceMax, useWidth } from '@/features/analytics/BarChart';

const HEIGHT = 140;
const AXIS = 18;
const LEFT = 64;
const RIGHT = 8;
const DOT = 4;

/** "$48,210": the axis rounds to the dollar. */
const axisAmount = (cents: number) => formatAmount(Math.round(cents / 100) * 100).replace(/\.00$/, '');

/**
 * Net worth at the end of each month (NET-2, NET-3, design §4.3): one line, so no legend (the
 * title names it), with a zero line when it goes below zero. Focus it and use ←/→ to read the
 * months; *Show as table* lists them (UI-8).
 */
export function NetWorthChart({ series, title }: { series: readonly NetWorthPoint[]; title: string }) {
  const ids = useId();
  const [ref, width] = useWidth(560);
  const [active, setActive] = useState<number | null>(null);
  if (series.length === 0) return null;

  const values = series.map((p) => p.netWorth);
  const top = niceMax(Math.max(0, ...values));
  const bottom = Math.min(0, ...values) < 0 ? -niceMax(-Math.min(...values)) : 0;
  const span = top - bottom || 1;
  const plotW = Math.max(1, width - LEFT - RIGHT);
  const x = (i: number) => LEFT + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW);
  const y = (v: number) => ((top - v) / span) * HEIGHT;
  const path = series
    .map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.netWorth).toFixed(1)}`)
    .join('');
  const first = series[0]!;
  const last = series.at(-1)!;

  const onKey = (e: KeyboardEvent) => {
    const end = series.length - 1;
    const cur = active ?? -1;
    const next =
      e.key === 'ArrowRight'
        ? Math.min(end, cur + 1)
        : e.key === 'ArrowLeft'
          ? Math.max(0, cur === -1 ? end : cur - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? end
              : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };
  const shown = active === null ? undefined : series[active];

  return (
    <div className="progress-chart stack-xs">
      <div
        ref={ref}
        className="chart-frame"
        tabIndex={0}
        role="group"
        aria-label={`${title}, ${monthLabel(first.month)} to ${monthLabel(last.month)}. Use the arrow keys to read values.`}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        onPointerMove={(e) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          const i = Math.round(((px - LEFT) / plotW) * (series.length - 1));
          setActive(Math.max(0, Math.min(series.length - 1, i)));
        }}
      >
        <svg width={width} height={HEIGHT + AXIS} aria-hidden focusable="false">
          <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={0.5} y2={0.5} />
          <text className="chart-tick" x={LEFT - 6} y={4} textAnchor="end" dominantBaseline="hanging">
            {axisAmount(top)}
          </text>
          {bottom < 0 && (
            <>
              <line className="chart-axis" x1={LEFT} x2={width - RIGHT} y1={y(0)} y2={y(0)} />
              <text className="chart-tick" x={LEFT - 6} y={HEIGHT} textAnchor="end">
                {axisAmount(bottom)}
              </text>
            </>
          )}
          <text className="chart-tick" x={LEFT - 6} y={y(0) + (bottom < 0 ? 4 : 0)} textAnchor="end">
            $0
          </text>
          <path className="chart-progress" d={path} />
          {series.map((p, i) => (
            <circle
              key={p.month}
              className={`chart-dot${active === i ? ' active' : ''}`}
              cx={x(i)}
              cy={y(p.netWorth)}
              r={active === i || series.length <= 24 ? DOT : 0}
            />
          ))}
          <line className="chart-axis" x1={LEFT} x2={width - RIGHT} y1={HEIGHT + 0.5} y2={HEIGHT + 0.5} />
          <text className="chart-tick" x={LEFT} y={HEIGHT + AXIS - 4} textAnchor="start">
            {monthLabel(first.month)}
          </text>
          <text className="chart-tick" x={width - RIGHT} y={HEIGHT + AXIS - 4} textAnchor="end">
            {monthLabel(last.month)}
          </text>
        </svg>
        {shown && (
          <div
            className="chart-tooltip"
            style={{
              left: Math.min(Math.max(x(series.indexOf(shown)), 70), width - 70),
              top: y(shown.netWorth) - 8,
            }}
          >
            <strong>{formatAmount(shown.netWorth)}</strong>
            <span className="small muted">{monthLabel(shown.month)}</span>
          </div>
        )}
        <span className="sr-only" aria-live="polite">
          {shown ? `${monthLabel(shown.month)}: ${formatAmount(shown.netWorth)}` : ''}
        </span>
      </div>
      <details className="chart-table">
        <summary className="small">Show as table</summary>
        <table aria-labelledby={`${ids}-caption`}>
          <caption id={`${ids}-caption`} className="sr-only">
            {title}
          </caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Net worth</th>
              <th scope="col">Assets</th>
              <th scope="col">Owed</th>
            </tr>
          </thead>
          <tbody>
            {series.map((p) => (
              <tr key={p.month}>
                <th scope="row">{monthLabel(p.month)}</th>
                <td>{formatAmount(p.netWorth)}</td>
                <td>{formatAmount(p.assets)}</td>
                <td>{formatAmount(p.owed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

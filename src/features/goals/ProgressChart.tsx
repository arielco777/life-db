import { useId, useState, type KeyboardEvent } from 'react';
import { diffDays } from '@/domain/services/dates';
import type { AmountPoint } from '@/domain/services/pace';
import type { ISODate } from '@/domain/types';
import { niceMax, useWidth } from '@/features/analytics/BarChart';

interface ProgressChartProps {
  series: readonly AmountPoint[];
  /** The goal target, drawn as a horizontal line; null when there is none. */
  target: number | null;
  /** Marked when it falls inside the chart. */
  targetDate?: ISODate;
  today: ISODate;
  /** Names the chart, e.g. "Read 20 books, progress". */
  title: string;
  /** "7 books", "60%". */
  format(value: number): string;
  formatDate(d: ISODate): string;
}

const HEIGHT = 120;
const AXIS = 18;
const LEFT = 40;
const RIGHT = 8;
const DOT = 4;

/**
 * A goal's amount over time (PACE-6, design §4.1): a line from the goal start to today, the
 * assumed part before the first real point dashed, the target as a horizontal line and the
 * target date marked. One series, so no legend: the title names it. Focus the chart and use
 * ←/→ to read the points; "Show as table" lists them (NFR-32).
 */
export function ProgressChart({
  series,
  target,
  targetDate,
  today,
  title,
  format,
  formatDate,
}: ProgressChartProps) {
  const ids = useId();
  const [ref, width] = useWidth(560);
  const [active, setActive] = useState<number | null>(null);
  if (series.length === 0) return null;

  const first = series[0]!.date;
  const last = targetDate && targetDate > today ? targetDate : today;
  const spanDays = Math.max(1, diffDays(first, last));
  const top = niceMax(Math.max(target ?? 0, ...series.map((p) => p.amount)));
  const plotW = Math.max(1, width - LEFT - RIGHT);
  const x = (d: ISODate) => LEFT + (diffDays(first, d) / spanDays) * plotW;
  const y = (v: number) => HEIGHT - (Math.max(0, Math.min(v, top)) / top) * HEIGHT;
  const showTargetDate = !!targetDate && targetDate >= first;

  const segments = series.slice(1).map((p, i) => {
    const from = series[i]!;
    return {
      key: `${from.date}-${p.date}`,
      assumed: from.assumed,
      d: `M${x(from.date).toFixed(1)},${y(from.amount).toFixed(1)}L${x(p.date).toFixed(1)},${y(p.amount).toFixed(1)}`,
    };
  });

  const describe = (p: AmountPoint) =>
    `${formatDate(p.date)}: ${format(p.amount)}${p.assumed ? ' (assumed)' : ''}`;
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
  const hasAssumed = series.some((p) => p.assumed);

  return (
    <div className="progress-chart stack-xs">
      <div
        ref={ref}
        className="chart-frame"
        tabIndex={0}
        role="group"
        aria-label={
          `${title}, from ${formatDate(first)} to ${formatDate(today)}` +
          (target !== null ? `, target ${format(target)}` : '') +
          (showTargetDate ? ` by ${formatDate(targetDate)}` : '') +
          (hasAssumed ? '. The start, before the first recorded value, is assumed' : '') +
          '. Use the arrow keys to read values.'
        }
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        onPointerMove={(e) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          let best = 0;
          series.forEach((p, i) => {
            if (Math.abs(x(p.date) - px) < Math.abs(x(series[best]!.date) - px)) best = i;
          });
          setActive(best);
        }}
      >
        <svg width={width} height={HEIGHT + AXIS} aria-hidden focusable="false">
          <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={0.5} y2={0.5} />
          <text className="chart-tick" x={LEFT - 6} y={4} textAnchor="end" dominantBaseline="hanging">
            {format(top)}
          </text>
          <text className="chart-tick" x={LEFT - 6} y={HEIGHT} textAnchor="end">
            0
          </text>
          {target !== null && (
            <>
              <line className="chart-target" x1={LEFT} x2={width - RIGHT} y1={y(target)} y2={y(target)} />
              <text className="chart-tick" x={width - RIGHT} y={y(target) - 4} textAnchor="end">
                target {format(target)}
              </text>
            </>
          )}
          {showTargetDate && (
            <>
              <line className="chart-target-date" x1={x(targetDate)} x2={x(targetDate)} y1={0} y2={HEIGHT} />
              <text className="chart-tick" x={x(targetDate) - 4} y={HEIGHT - 4} textAnchor="end">
                target date
              </text>
            </>
          )}
          {segments.map((s) => (
            <path key={s.key} className={`chart-progress${s.assumed ? ' assumed' : ''}`} d={s.d} />
          ))}
          {series.map((p, i) =>
            p.assumed ? null : (
              <circle
                key={p.date}
                className={`chart-dot${active === i ? ' active' : ''}`}
                cx={x(p.date)}
                cy={y(p.amount)}
                r={DOT}
              />
            ),
          )}
          <line className="chart-axis" x1={LEFT} x2={width - RIGHT} y1={HEIGHT + 0.5} y2={HEIGHT + 0.5} />
          <text className="chart-tick" x={LEFT} y={HEIGHT + AXIS - 4} textAnchor="start">
            {formatDate(first)}
          </text>
          <text className="chart-tick" x={width - RIGHT} y={HEIGHT + AXIS - 4} textAnchor="end">
            {formatDate(last)}
          </text>
        </svg>
        {shown && (
          <div
            className="chart-tooltip"
            style={{ left: Math.min(Math.max(x(shown.date), 60), width - 60), top: y(shown.amount) - 8 }}
          >
            <strong>{format(shown.amount)}</strong>
            <span className="small muted">
              {formatDate(shown.date)}
              {shown.assumed && ' · assumed'}
            </span>
          </div>
        )}
        <span className="sr-only" aria-live="polite">
          {shown ? describe(shown) : ''}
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
              <th scope="col">Date</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {series.map((p) => (
              <tr key={p.date}>
                <th scope="row">{formatDate(p.date)}</th>
                <td>
                  {format(p.amount)}
                  {p.assumed && ' (assumed)'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

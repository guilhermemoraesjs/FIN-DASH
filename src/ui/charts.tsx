import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './kit';

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}
export interface ChartRow {
  label: string;
  /** Rótulo completo, usado na dica e na tabela. */
  title: string;
  values: Record<string, number>;
  highlight?: boolean;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Passo "redondo" (1, 2, 2,5 ou 5 × 10ⁿ) para cerca de três linhas de grade. */
function niceStep(span: number): number {
  const rough = span / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
}

/** Coluna com a ponta arredondada e a base reta, para cima ou para baixo. */
function column(x: number, base: number, end: number, width: number, round: boolean): string {
  const r = round ? Math.min(4, width / 2, Math.abs(end - base)) : 0;
  const s = end < base ? 1 : -1;
  return `M${x},${base}V${end + r * s}Q${x},${end} ${x + r},${end}H${x + width - r}Q${x + width},${end} ${x + width},${end + r * s}V${base}Z`;
}

export function Columns(props: {
  title: string;
  series: ChartSeries[];
  rows: ChartRow[];
  format(value: number): string;
  formatAxis(value: number): string;
  stacked?: boolean;
  /** Cor para valores negativos em gráficos de uma série. */
  negativeColor?: string;
  reference?: { value: number; label: string };
  height?: number;
  onSelect?(index: number): void;
}) {
  const { series, rows, stacked, reference, height = 200 } = props;
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();

  const ends = rows.flatMap((r) => {
    const values = series.map((s) => r.values[s.key] ?? 0);
    return stacked ? [values.reduce((a, b) => a + b, 0)] : values;
  });
  const max = Math.max(0, ...ends, reference?.value ?? 0);
  const min = Math.min(0, ...ends);
  const step = niceStep(max - min || 100);
  const top = Math.ceil(max / step) * step || step;
  const bottom = Math.floor(min / step) * step;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);

  const left = 52;
  const padTop = reference ? 18 : 8;
  const plot = height - padTop - 24;
  const y = (v: number) => padTop + ((top - v) / (top - bottom)) * plot;
  const slot = Math.max(0, width - left) / rows.length;
  const count = stacked ? 1 : series.length;
  const bar = Math.max(2, Math.min(24, (slot * 0.62 - (count - 1) * 2) / count));
  const group = bar * count + (count - 1) * 2;
  const every = Math.ceil(34 / Math.max(1, slot));

  return (
    <figure className="chart">
      <div className="chart-top">
        {series.length > 1 ? (
          <ul className="legend">
            {series.map((s) => <li key={s.key}><i style={{ background: s.color }} />{s.label}</li>)}
          </ul>
        ) : <span />}
        <button className="link small" aria-expanded={table} aria-controls={id} onClick={() => setTable(!table)}>
          {table ? 'Ver gráfico' : 'Ver tabela'}
        </button>
      </div>
      <div ref={ref} id={id}>
        {table ? (
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th>Mês</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.title}>
                    <th>{r.title}</th>
                    {series.map((s) => <td key={s.key} className="num">{props.format(r.values[s.key] ?? 0)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : width > 0 && (
          <div className="plot" style={{ height }} onMouseLeave={() => setActive(null)}>
            <svg width={width} height={height} role="img" aria-label={props.title}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={left} x2={width} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
                  <text x={left - 8} y={y(t) + 4} textAnchor="end">{props.formatAxis(t)}</text>
                </g>
              ))}
              {rows.map((r, i) => {
                const center = left + slot * (i + 0.5);
                let base = 0;
                return (
                  <g key={r.title} className={cx('col', active !== null && active !== i && 'dim')}>
                    {active === i && <rect x={left + slot * i} y={padTop} width={slot} height={plot} className="hover" rx={6} />}
                    {series.map((s, j) => {
                      const value = r.values[s.key] ?? 0;
                      if (!value) return null;
                      const fill = value < 0 && props.negativeColor ? props.negativeColor : s.color;
                      if (!stacked) {
                        const x = center - group / 2 + j * (bar + 2);
                        return <path key={s.key} d={column(x, y(0), y(value), bar, true)} fill={fill} />;
                      }
                      const from = y(base) - (base ? 2 : 0);
                      base += value;
                      const last = !series.slice(j + 1).some((n) => r.values[n.key]);
                      return <path key={s.key} d={column(center - bar / 2, from, Math.min(from, y(base)), bar, last)} fill={fill} />;
                    })}
                    {(i % every === 0 || r.highlight) && (
                      <text x={center} y={height - 6} textAnchor="middle" className={cx(r.highlight && 'strong')}>{r.label}</text>
                    )}
                  </g>
                );
              })}
              {reference && (
                <g>
                  <line x1={left} x2={width} y1={y(reference.value)} y2={y(reference.value)} className="reference" />
                  <text x={width} y={y(reference.value) - 6} textAnchor="end">{reference.label}</text>
                </g>
              )}
            </svg>
            <div className="hits" style={{ left }}>
              {rows.map((r, i) => (
                <button
                  key={r.title}
                  aria-label={`${r.title}: ${series.map((s) => `${s.label} ${props.format(r.values[s.key] ?? 0)}`).join(', ')}`}
                  onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                  onClick={() => (props.onSelect ? props.onSelect(i) : setActive(i))}
                />
              ))}
            </div>
            {active !== null && rows[active] && (
              <div className="tooltip" style={{
                left: Math.max(84, Math.min(width - 84, left + slot * (active + 0.5))),
              }}>
                <strong>{rows[active].title}</strong>
                {series.map((s) => (
                  <span key={s.key}>
                    <i style={{ background: s.color }} />{s.label}
                    <b className="num">{props.format(rows[active].values[s.key] ?? 0)}</b>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </figure>
  );
}

/** Barras horizontais: comparação de grandeza, uma cor só. */
export function RankBars(props: {
  rows: { id: string; label: string; value: number; note?: string; color?: string }[];
  format(value: number): string;
}) {
  const max = Math.max(...props.rows.map((r) => r.value), 1);
  return (
    <ul className="rank">
      {props.rows.map((r) => (
        <li key={r.id}>
          <span>{r.label}</span>
          <span className="num">{props.format(r.value)}{r.note && <small>{r.note}</small>}</span>
          <div><i style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></div>
        </li>
      ))}
    </ul>
  );
}

import React from 'react';
import { SixAttributes } from '../types/football';
import { AttributeMeta } from '../utils/cardTheme';

export interface RadarSeries {
  id: string;
  label: string;
  color: string;
  attributes: SixAttributes;
}

interface RadarChartProps {
  labels: AttributeMeta[];
  series: RadarSeries[];
  size?: number;
}

export const RadarChart: React.FC<RadarChartProps> = ({
  labels,
  series,
  size = 270,
}) => {
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.34;
  const rings = [40, 60, 80, 99];

  const getPoint = (idx: number, val: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / 6;
    const norm = Math.max(0.12, Math.min(1, (val - 20) / 80));
    const r = radius * norm;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const getAxisPoint = (idx: number, scale = 1) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / 6;
    return {
      x: cx + radius * scale * Math.cos(angle),
      y: cy + radius * scale * Math.sin(angle),
    };
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="mx-auto select-none overflow-visible"
    >
      {/* Concentric Hexagons */}
      {rings.map((ringVal) => {
        const pts = labels
          .map((_, idx) => {
            const p = getPoint(idx, ringVal);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={ringVal}
            points={pts}
            fill="none"
            stroke="var(--radar-grid-stroke, rgba(148, 163, 184, 0.22))"
            strokeDasharray={ringVal === 80 ? '3 3' : undefined}
            strokeWidth="1"
          />
        );
      })}

      {/* Radial Axes */}
      {labels.map((meta, idx) => {
        const end = getAxisPoint(idx, 1);
        const labelPos = getAxisPoint(idx, 1.27);
        return (
          <g key={meta.key}>
            <line
              x1={cx}
              y1={cy}
              x2={end.x}
              y2={end.y}
              stroke="var(--radar-grid-stroke, rgba(148, 163, 184, 0.22))"
              strokeWidth="1"
            />
            <text
              x={labelPos.x}
              y={labelPos.y - 4}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-200 font-fut-cond text-[12px] font-bold tracking-wider"
            >
              {meta.code}
            </text>
            <text
              x={labelPos.x}
              y={labelPos.y + 10}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-400 text-[10px]"
            >
              {meta.zh}
            </text>
          </g>
        );
      })}

      {/* Overlaid Series Polygons */}
      {series.map((s) => {
        const coords = labels.map((meta, idx) =>
          getPoint(idx, s.attributes[meta.key])
        );
        const poly = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        return (
          <g key={s.id}>
            <polygon
              points={poly}
              fill={s.color}
              fillOpacity={series.length > 1 ? 0.2 : 0.3}
              stroke={s.color}
              strokeWidth="2.2"
            />
            {coords.map((p, idx) => (
              <circle
                key={idx}
                cx={p.x}
                cy={p.y}
                r="3.4"
                fill={s.color}
                stroke="var(--radar-dot-stroke, #070b14)"
                strokeWidth="1.2"
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
};

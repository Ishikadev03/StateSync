import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { DATASETS } from '../utils/templates.js';

export function WidgetRenderer({ widget }) {
  const dataset = DATASETS[widget?.config?.datasetKey] || DATASETS.revenue;
  const color = widget?.config?.color || dataset.color;
  const points = dataset.points;

  if (widget.type === 'stat') {
    const latest = points[points.length - 1]?.value ?? 0;
    const prev = points[points.length - 2]?.value ?? latest;
    const pct = prev ? (((latest - prev) / prev) * 100).toFixed(1) : '0.0';
    const isUp = Number(pct) >= 0;
    const total = points.reduce((s, p) => s + p.value, 0);

    return (
      <div className="flex h-44 flex-col justify-between rounded-lg bg-slate-950/60 p-4 border border-slate-800/80">
        <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
          {dataset.label}
        </div>
        <div className="flex items-baseline gap-3">
          <span className="text-3xl font-bold text-white">
            {latest.toLocaleString()}
          </span>
          <span className="text-xs text-slate-400">{dataset.unit} (Jun)</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ${
              isUp
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-rose-500/15 text-rose-300'
            }`}
          >
            {isUp ? '+' : ''}
            {pct}% vs May
          </span>
          <span className="text-slate-400">6m total: {total.toLocaleString()}</span>
        </div>
      </div>
    );
  }

  if (widget.type === 'table') {
    return (
      <div className="h-44 overflow-auto rounded-lg border border-slate-800/80 bg-slate-950/60">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-slate-900 text-slate-400">
            <tr>
              <th className="px-3 py-2 font-medium">Month</th>
              <th className="px-3 py-2 font-medium">{dataset.label}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {points.map((pt) => (
              <tr key={pt.name} className="hover:bg-slate-900/50">
                <td className="px-3 py-1.5 text-slate-300">{pt.name}</td>
                <td className="px-3 py-1.5 font-mono text-slate-100">
                  {pt.value.toLocaleString()} {dataset.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (widget.type === 'line') {
    return (
      <div className="h-44 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="name" stroke="#64748b" fontSize={11} />
            <YAxis stroke="#64748b" fontSize={11} />
            <Tooltip
              contentStyle={{
                backgroundColor: '#0f172a',
                borderColor: '#334155',
                borderRadius: '0.5rem',
                fontSize: '12px',
              }}
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={2.5}
              dot={{ r: 3, fill: color }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="h-44 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
          <XAxis dataKey="name" stroke="#64748b" fontSize={11} />
          <YAxis stroke="#64748b" fontSize={11} />
          <Tooltip
            contentStyle={{
              backgroundColor: '#0f172a',
              borderColor: '#334155',
              borderRadius: '0.5rem',
              fontSize: '12px',
            }}
          />
          <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

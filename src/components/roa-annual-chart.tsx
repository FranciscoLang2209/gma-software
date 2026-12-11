"use client";
import { useState } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnnualMetric, AnnualReport } from "@/lib/roa/annual/contracts";
import { STATUS_LABELS } from "@/lib/roa/annual/contracts";
import { exact, percent, usd } from "@/lib/queries/presentation";
const COLORS = { green: "#15803d", amber: "#b77905", red: "#c24141", gray: "#8492a6" };
const pixel = (v: string | null) => v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
function FinancialTooltip({ metric: m, label }: { metric: AnnualMetric; label: string }) {
  return <div className="chart-tooltip"><strong>{label}</strong><span>AUM promedio: {usd(m.aum_average_usd)}</span><span>Revenue: {usd(m.revenue_usd)}</span><span>ROA: {percent(m.roa_percent)}</span><span>Fee: {percent(m.fee_percent)}</span><span>Desvío: {exact(m.difference_bps)}{m.difference_bps !== null ? " bps" : ""}</span><span>{STATUS_LABELS[m.status]} · {m.classification}</span></div>;
}
export function AnnualRoaCharts({ report }: { report: AnnualReport }) {
  const [view, setView] = useState("aum");
  const brokerage = report.filters.service?.length === 1 && report.filters.service[0] === "Brokerage";
  // Number solo posiciona píxeles. Todas las métricas y categorías llegan de SQL decimal.
  const data = report.total.quarters.map((m, i) => ({ label: `Q${i + 1}`, metric: m, roa: pixel(m.roa_percent), fee: pixel(m.fee_percent), aum: pixel(m.aum_average_usd), revenue: pixel(m.revenue_usd) }));
  const comparison = report.rows.map(row => ({ label: row.label, metric: row.annual, value: pixel(row.annual.roa_percent), roa: null, fee: null, aum: null, revenue: null }));
  return <div className="annual-charts">
    <section className="panel report-section"><div className="roa-section-heading"><h2>ROA trimestral</h2><span className="roa-unit">Porcentaje anual</span></div>
      <div className="report-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 260 }}><ComposedChart data={data} accessibilityLayer={false}>
        <CartesianGrid vertical={false} stroke="#e8edf3" /><XAxis dataKey="label" /><YAxis width={64} tickFormatter={v => `${exact(String(v))}%`} /><ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={({ active, payload }) => { const p = payload?.[0]?.payload as typeof data[number] | undefined; return active && p ? <FinancialTooltip metric={p.metric} label={p.label} /> : null; }} />
        <Legend /><Bar name="ROA anualizado" dataKey="roa" fill="#204c6b" isAnimationActive={false} maxBarSize={60}>{data.map(p => <Cell key={p.label} fill={COLORS[p.metric.color]} />)}</Bar>
        {brokerage ? <><ReferenceLine y={0.4} stroke="#b77905" strokeDasharray="4 3" label={{ value: "0,40%", position: "insideTopRight" }} /><ReferenceLine y={0.6} stroke="#15803d" strokeDasharray="4 3" label={{ value: "0,60%", position: "insideTopRight" }} /></> : <Line name="Advisory Fee ponderado" dataKey="fee" stroke="#204c6b" strokeWidth={2} connectNulls={false} isAnimationActive={false} />}
      </ComposedChart></ResponsiveContainer></div>
      <div className="annual-quarter-status">{data.map(p => <span key={p.label}><strong>{p.label} · {percent(p.metric.roa_percent)}</strong><small>{STATUS_LABELS[p.metric.status]}</small></span>)}</div>
      <p className="roa-quarter-caption">{brokerage ? "Rojo <0,40%; amarillo 0,40%–0,60%; verde >0,60%." : `Advisory: verde ≥ Fee; amarillo hasta ${exact(report.tolerance_bps)} bps por debajo; rojo por debajo de esa tolerancia.`} Gris: sin comparación suficiente o conjunto mixto. N/D no genera una barra cero.</p>
    </section>
    <section className="panel report-section"><h2>Evolución y comparación</h2><div className="annual-view-switch" role="group" aria-label="Visualización complementaria">{[["aum", "AUM promedio"], ["revenue", "Revenue trimestral"], ["comparison", "Comparar entidades"]].map(([key, label]) => <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}</div>
      <div className="report-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 260 }}><ComposedChart data={view === "comparison" ? comparison : data} accessibilityLayer={false}>
        <CartesianGrid vertical={false} stroke="#e8edf3" /><XAxis dataKey="label" tick={view === "comparison" ? false : { fontSize: 12 }} /><YAxis width={78} tickFormatter={v => view === "comparison" ? `${v}%` : new Intl.NumberFormat("es-AR", { notation: "compact" }).format(v)} /><ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={({ active, payload }) => { const p = payload?.[0]?.payload as { label: string; metric: AnnualMetric } | undefined; return active && p ? <FinancialTooltip metric={p.metric} label={p.label} /> : null; }} />
        <Bar name={view === "aum" ? "AUM promedio · USD" : view === "revenue" ? "Revenue trimestral · USD" : "ROA anualizado del período"} dataKey={view === "comparison" ? "value" : view} fill="#204c6b" maxBarSize={64} isAnimationActive={false} />
      </ComposedChart></ResponsiveContainer></div>
      <p className="roa-quarter-caption">{view === "comparison" ? `Entidades de la página actual: ${report.rows.length} de ${report.row_count}. ROA recalculado de ${report.period_months} meses; valores y estados en la tabla siguiente.` : "Stocks promedio y flujos trimestrales en USD. El Revenue conocido puede ser parcial; consultá la cobertura en la matriz."}</p>
      {view === "comparison" && <ul className="annual-comparison-list">{report.rows.map(row => <li key={row.key}>{row.label}: {percent(row.annual.roa_percent)} · {STATUS_LABELS[row.annual.status]}</li>)}</ul>}
    </section>
  </div>;
}

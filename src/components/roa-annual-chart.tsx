"use client";
import { useState } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnnualReport } from "@/lib/roa/annual/contracts";
import { displayedMetric, metricStatus, reportQuarters } from "@/lib/roa/annual/contracts";
import { exact, percent, usd } from "@/lib/queries/presentation";

const COLORS = { green: "#15803d", amber: "#b77905", red: "#c24141", gray: "#8492a6" };
const pixel = (v: string | null) => v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
const compact = new Intl.NumberFormat("es-AR", { notation: "compact" });
const views = { monthly: "AUM mensual", revenue: "Revenue trimestral", comparison: "Comparar entidades" } as const;
const comparisonMeasures = { roa_percent: "ROA anualizado", aum_average_usd: "AUM promedio", revenue_usd: "Revenue" } as const;

export function AnnualRoaCharts({ report }: { report: AnnualReport }) {
  const [view, setView] = useState<keyof typeof views>("monthly");
  const [measure, setMeasure] = useState<keyof typeof comparisonMeasures>("roa_percent");
  const quarters = reportQuarters(report);
  const hasBrokerage = report.services?.length === 1 && report.services[0].key === "Brokerage";
  const advisory = report.services?.find(s => s.key === "Advisory");
  const data = quarters.map(q => {
    const m = report.total.quarters[q - 1], value = displayedMetric(m);
    const fee = advisory?.quarters[q - 1];
    return { label: `Q${q}`, value: value.revenue_usd, roa: pixel(value.roa_percent), roaText: value.roa_percent,
      fee: pixel(fee ? displayedMetric(fee).fee_percent : null),
      feeText: fee ? displayedMetric(fee).fee_percent : null,
      comparable: pixel(fee?.matched_fee?.roa_percent ?? (fee?.fee_percent ? fee.roa_percent : null)),
      comparableText: fee?.matched_fee?.roa_percent ?? (fee?.fee_percent ? fee.roa_percent : null),
      status: metricStatus(m), color: value.color };
  });
  const monthly = report.monthly?.map(m => ({ label: m.period.slice(5, 7), value: m.aum_usd })) ?? [];
  const comparison = (report.group_by === "total" ? report.services ?? [] : report.rows).map(row => {
    const m = report.filters.quarter ? row.quarters[report.filters.quarter - 1] : row.annual;
    return { key: row.key, label: row.key === "sin_clasificar" ? "Sin clasificar" : row.label, value: displayedMetric(m)[measure], status: metricStatus(m) };
  });
  const comparisonIsPercent = view === "comparison" && measure === "roa_percent";
  const series = (view === "monthly" ? monthly : view === "comparison" ? comparison : data).map(p => ({ ...p, position: pixel(p.value) }));
  return <div className="annual-charts">
    <section className="panel report-section"><div className="roa-section-heading"><h2>ROA trimestral</h2><span className="roa-unit">Porcentaje anual</span></div>
      {data.some(p => p.roa !== null || p.fee !== null) ? <div className="report-chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 260 }}><ComposedChart data={data} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="#e8edf3" /><XAxis dataKey="label" /><YAxis width={64} tickFormatter={v => `${exact(String(v))}%`} />
          <ReferenceLine y={0} stroke="#94a3b8" />
          <Tooltip content={({ active, payload }) => {
            const p = payload?.[0]?.payload as typeof data[number] | undefined;
            return active && p ? <div className="chart-tooltip"><strong>{p.label}</strong><span>ROA {percent(p.roaText)} · {p.status}</span>
              {p.fee !== null && <><span>Fee Advisory {percent(p.feeText)}</span><span>ROA comparable {percent(p.comparableText)}</span></>}</div> : null;
          }} />
          <Legend /><Bar name="ROA del universo seleccionado" dataKey="roa" fill="#204c6b" isAnimationActive={false} maxBarSize={60}>{data.map(p => <Cell key={p.label} fill={COLORS[p.color]} />)}</Bar>
          {hasBrokerage ? <><ReferenceLine y={0.4} stroke="#b77905" strokeDasharray="4 3" label="0,40 %" /><ReferenceLine y={0.6} stroke="#15803d" strokeDasharray="4 3" label="0,60 %" /></> : advisory && <>
            <Line name="Fee Advisory" dataKey="fee" stroke="#204c6b" strokeWidth={2} connectNulls={false} isAnimationActive={false} />
            <Line name="ROA de las cuentas con Fee" dataKey="comparable" stroke="#0e7490" strokeDasharray="4 3" connectNulls={false} isAnimationActive={false} />
          </>}
        </ComposedChart></ResponsiveContainer>
      </div> : <p className="annual-chart-empty">El ROA necesita un trimestre cerrado con AUM y Revenue válidos para las mismas cuentas. <a href="#meses">Revisar cobertura</a></p>}
      <div className="annual-quarter-status">{data.map(p => <span key={p.label}><strong>{p.label} · {percent(p.roaText)}</strong><small>{p.status}</small></span>)}</div>
    </section>
    <section className="panel report-section"><h2>Evolución y comparación</h2><div className="annual-view-switch" role="group" aria-label="Visualización complementaria">{Object.entries(views).map(([key, label]) => <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(key as keyof typeof views)}>{label}</button>)}</div>
      {view === "comparison" && <div className="annual-chart-measure"><label htmlFor="annual-comparison-measure">Comparar por</label>
        <select id="annual-comparison-measure" value={measure} onChange={event => setMeasure(event.target.value as keyof typeof comparisonMeasures)}>
          {Object.entries(comparisonMeasures).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>}
      {series.some(p => p.position !== null) ? <div className="report-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 260 }}><ComposedChart data={series} accessibilityLayer={false}>
        <CartesianGrid vertical={false} stroke="#e8edf3" /><XAxis dataKey="label" tick={view === "comparison" ? false : { fontSize: 12 }} /><YAxis width={78} tickFormatter={v => comparisonIsPercent ? `${v}%` : compact.format(v)} /><ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip content={({ active, payload }) => {
          const p = payload?.[0]?.payload as { label: string; value: string | null } | undefined;
          return active && p ? <div className="chart-tooltip"><strong>{p.label}</strong><span>{comparisonIsPercent ? percent(p.value) : usd(p.value)}</span></div> : null;
        }} />
        <Bar name={comparisonIsPercent ? "ROA anualizado" : "USD"} dataKey="position" fill="#204c6b" maxBarSize={64} isAnimationActive={false} />
      </ComposedChart></ResponsiveContainer></div> : <p className="annual-chart-empty">Esta selección no tiene valores para el gráfico. <a href="#meses">Revisar cobertura</a></p>}
      {view === "comparison" ? <><p className="roa-quarter-caption">{comparisonIsPercent ? "%" : "USD"} · {report.group_by === "total" ? "Por servicio" : `Entidades de la página actual · ${report.rows.length} de ${report.row_count}`}</p>
        <ul className="annual-comparison-list">{comparison.map(row => <li key={row.key}>{row.label} · {comparisonIsPercent ? `${percent(row.value)} · ${row.status}` : usd(row.value)}</li>)}</ul>
      </> : <p className="roa-quarter-caption">USD · valores publicados del universo filtrado.</p>}
    </section>
  </div>;
}

import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AnnualRoaFilters } from "./roa-annual-filters";
import { AnnualRoaCharts } from "./roa-annual-chart";
import { MetricCard } from "./metric-card";
import { EmptyState } from "./empty-state";
import { ANNUAL_DIMENSIONS, ANNUAL_FILTERS, annualHref, annualSearch, metricCoverage, parseAnnualParameters, STATUS_LABELS, type AnnualEntity, type AnnualMetric, type AnnualReport } from "@/lib/roa/annual/contracts";
import { queryAnnualRoa } from "@/lib/roa/annual/server";
import { roaFailure } from "@/lib/roa/server";
import { exact, percent, usd, usdRounded, type Search } from "@/lib/queries/presentation";

function Coverage({ metric: m }: { metric: AnnualMetric }) {
  return <><p>{metricCoverage(m)}</p><p>Cobertura de cuentas con alguna tasa: {percent(m.rate_account_coverage_percent)}. Cobertura de AUM con tasa: {percent(m.rate_aum_coverage_percent)}.</p>{m.has_negative_aum && <p>Incluye fotos AUM negativas. La comparación Advisory requiere bases no negativas.</p>}</>;
}
function Matrix({ report, params }: { report: AnnualReport; params: URLSearchParams }) {
  const brokerage = report.filters.service?.length === 1 && report.filters.service[0] === "Brokerage";
  const metrics: { key: "aum_average_usd" | "revenue_usd" | "roa_percent" | "fee_percent" | "difference_bps"; label: string; sort: string; format: (value: string | null) => string }[] = [
    { key: "aum_average_usd", label: "AUM promedio · USD", sort: "aum", format: usd },
    { key: "revenue_usd", label: "Revenues · USD", sort: "revenue", format: usd },
    { key: "roa_percent", label: "ROA anualizado", sort: "roa", format: percent },
    ...(!brokerage ? [{ key: "fee_percent" as const, label: "Advisory Fee anual", sort: "fee", format: percent }, { key: "difference_bps" as const, label: "Desvío · bps", sort: "difference", format: (v: string | null) => v === null ? "N/D" : `${exact(v)} bps` }] : []),
  ];
  const row = (entity: AnnualEntity, total = false) => {
    const filter = Object.entries(ANNUAL_FILTERS).find(([, dimension]) => dimension === report.group_by)?.[0];
    return <tr key={total ? "consolidated-total" : entity.key} className={total ? "annual-total" : undefined}><th scope="row">
      {filter && !total ? <Link href={annualHref(params, { [filter]: [entity.key], agrupar: "account" }) + "#matriz"}>{entity.label}<small>Profundizar →</small></Link> : total ? "Total consolidado" : entity.label}
      {report.group_by === "account" && !total && <Link href={`/cuentas/${entity.key}?desde=${report.year}-01&hasta=${report.year}-12`}>Detalle mensual de la cuenta</Link>}
      <details><summary>Cobertura</summary>{entity.quarters.map((m, q) => <div key={q}><strong>Q{q + 1} · {STATUS_LABELS[m.status]}</strong><Coverage metric={m} /></div>)}</details>
    </th>{metrics.flatMap(metric => entity.quarters.map((m, q) => <td key={`${metric.key}-${q}`} className={metric.key === "roa_percent" ? `annual-semantic is-${m.color}` : "money"} title={`${metric.label} Q${q + 1}. ${metricCoverage(m)}`}>
      {metric.format(m[metric.key])}{metric.key === "roa_percent" && <small>{m.classification}</small>}{m.status !== "calculable" && (metric.key === "roa_percent" || metric.key === "revenue_usd") && <small>{STATUS_LABELS[m.status]}</small>}
    </td>))}</tr>;
  };
  return <div className="table-scroll annual-matrix" role="region" aria-label="Matriz financiera anual, cuatro trimestres" tabIndex={0}><table className="data-table"><caption className="sr-only">{ANNUAL_DIMENSIONS[report.group_by]} · {report.year}. Importes USD; porcentajes anuales y desvíos en bps. Orden y exportación usan todas las entidades filtradas.</caption><thead>
    <tr><th rowSpan={2} scope="col">Entidad · {ANNUAL_DIMENSIONS[report.group_by]}<Link href={annualHref(params, { orden: "label", direccion: report.sort_by === "label" && report.sort_direction === "asc" ? "desc" : "asc" })}>Ordenar por nombre</Link></th>{metrics.map(metric => <th key={metric.key} colSpan={4} scope="colgroup">{metric.label}</th>)}</tr>
    <tr>{metrics.flatMap(metric => [1, 2, 3, 4].map(q => { const sort = `${metric.sort}_q${q}`; return <th key={`${metric.key}-${q}`} scope="col" aria-sort={report.sort_by === sort ? report.sort_direction === "asc" ? "ascending" : "descending" : undefined}>{metric.sort ? <Link aria-label={`Ordenar ${metric.label} Q${q}`} href={annualHref(params, { orden: sort, direccion: report.sort_by === sort && report.sort_direction === "asc" ? "desc" : "asc" }) + "#matriz"}>Q{q}{report.sort_by === sort ? report.sort_direction === "asc" ? " ↑" : " ↓" : " ↕"}</Link> : `Q${q}`}</th>; }))}</tr>
  </thead><tbody>{report.rows.map(entity => row(entity))}{!report.rows.length && <tr><td colSpan={1 + metrics.length * 4}>Sin filas en esta página.</td></tr>}</tbody><tfoot>{row(report.total, true)}</tfoot></table></div>;
}
export async function AnnualRoaScreen({ search, supabase, admin }: { search: Search; supabase: SupabaseClient; admin: boolean }) {
  const params = annualSearch(search);
  let parameters;
  try { parameters = parseAnnualParameters(params.has("anio") ? params : new URLSearchParams([...params, ["anio", "1900"]])); }
  catch (error) { return <><AnnualRoaFilters query="" /><section className="panel report-section" role="alert"><h2>Revisá los filtros</h2><p>{error instanceof Error ? error.message : "Filtros inválidos."}</p><Link href="/rentabilidad">Reiniciar consulta</Link></section></>; }
  if (!params.has("anio")) return <><AnnualRoaFilters key={params.toString()} query={params.toString()} /><EmptyState title="Elegí un año">El reporte muestra Q1, Q2, Q3 y Q4 simultáneamente sobre datos publicados.</EmptyState></>;
  const result = await queryAnnualRoa(supabase, parameters).catch(() => ({ data: null, error: null }));
  const report = result.data;
  if (!report) return <><AnnualRoaFilters query={params.toString()} /><section className="panel report-section" role="alert"><h2>Reporte anual no disponible</h2><p>{roaFailure(result.error?.code).message}</p><Link href={annualHref(params)}>Reintentar consulta</Link></section></>;
  if (report.basis === "referencia" && report.reference_snapshot) params.set("foto_ref", report.reference_snapshot);
  const a = report.total.annual;
  const period = report.period_months ? `Q1–Q${report.period_months / 3} ${report.year} · ${report.period_months} meses` : `${report.year} · sin período cerrado con datos`;
  const full = report.period_months === 12;
  const exportUrl = annualHref(params, { formato: "xlsx", revision: report.revision }, "/api/rentabilidad/anual");
  return <>
    <AnnualRoaFilters key={params.toString()} query={params.toString()} report={report} />
    <div className="annual-toolbar"><div><strong>Los cuatro trimestres de {report.year}</strong><p>{ANNUAL_DIMENSIONS[report.group_by]} · {report.basis === "referencia" ? "referencias REF actuales" : "asignaciones con vigencia"}</p></div><a className="annual-export" href={exportUrl}>Exportar Excel · todas las entidades</a></div>
    {report.quality.state !== "observed" ? <EmptyState title={report.quality.state === "no_published_data" ? "Sin datos publicados para el año" : "Sin datos para los filtros seleccionados"}>{report.quality.state === "no_published_data" ? "No hay registros financieros publicados para este período." : "Hay datos en el año, pero esta combinación no tiene coincidencias. Revisá las opciones o limpiá los filtros."}</EmptyState> : <section className="panel annual-notice" aria-label="Cobertura del reporte">
      <strong>{report.total.quarters.some(m => m.status === "incomplete") ? "Datos disponibles, pero incompletos" : "Cálculo provisional sobre cobertura observada"}</strong><p>La cobertura esperada y la idoneidad económica de Payout broker no están certificadas. Sin clasificar antes del filtro de servicio: {report.quality.unclassified_accounts} cuentas. {report.total.quarters.some(m => m.unassigned_advisor + m.unassigned_team + m.unassigned_client > 0) ? "Hay relaciones de equipo, FA o cliente pendientes; se conservan sus importes en el consolidado sin esos filtros." : ""}</p>{admin && <Link href="/calidad-datos">Revisar calidad de datos</Link>}
    </section>}
    <div className="metric-grid annual-metrics">
      <MetricCard title={full ? "AUM promedio anual" : "AUM promedio del período"} value={usdRounded(a.aum_average_usd)} period={period} note="Promedio de stocks mensuales consolidados. N/D si faltan fotos requeridas." primary />
      <MetricCard title="Revenues conocidos del año" value={usdRounded(report.year_revenue_usd)} period={`Q1–Q4 ${report.year}`} note="SUM(Payout broker) · puede ser parcial. Ausencia no certifica cero." />
      <MetricCard title={full ? "ROA anual" : "ROA anualizado del período"} value={percent(a.roa_percent)} period={period} note={`${STATUS_LABELS[a.status]}. Recalculado desde bases; no promedia ROA trimestrales.`} />
      {a.comparison !== "Brokerage" && <><MetricCard title="Advisory Fee ponderado" value={percent(a.fee_percent)} period={period} note={`AUM con tasa: ${percent(a.rate_aum_coverage_percent)}. Misma población; conjuntos mixtos N/D.`} /><MetricCard title="Desvío respecto al Fee" value={a.difference_bps === null ? "N/D" : `${exact(a.difference_bps)} bps`} period={period} note={`${a.classification}. Tolerancia provisional ${exact(report.tolerance_bps)} bps.`} /></>}
    </div>
    <AnnualRoaCharts report={report} />
    <section className="panel report-section" id="matriz"><div className="roa-section-heading"><h2>Matriz de rentabilidad trimestral</h2><span>{report.row_count} entidades</span></div><p>Ordená por trimestre. Seleccioná una entidad para profundizar. Los totales se recalculan sobre todas las cuentas filtradas, independientemente de la página. Importes conocidos pueden ser parciales; abrí Cobertura para consultar los faltantes.</p>
      <Matrix report={report} params={params} />
      <nav className="import-pagination" aria-label="Paginación anual">{report.offset > 0 && <Link href={annualHref(params, { offset: String(Math.max(0, report.offset - report.limit)), revision: report.revision }) + "#matriz"}>Anterior</Link>}<span>{report.rows.length ? `${report.offset + 1}–${report.offset + report.rows.length} de ${report.row_count}` : "Sin filas en esta página"}</span>{report.offset + report.limit < report.row_count && <Link href={annualHref(params, { offset: String(report.offset + report.limit), revision: report.revision }) + "#matriz"}>Siguiente</Link>}</nav>
    </section>
    <section className="panel report-section"><h2>Cobertura y metodología</h2><details><summary>Fórmulas, tasas y período anual</summary><p>AUM promedio trimestral = suma de los tres stocks mensuales consolidados / 3. Revenue trimestral = suma de Payout broker. ROA anualizado = Revenue trimestral × 4 / AUM promedio; se muestra como porcentaje. AUM cero o negativo, trimestre abierto y datos incompletos dejan ROA N/D.</p>
      <p>Fee ponderado = suma de AUM por cuenta/mes × tasa anual vigente en el trimestre / suma de AUM. Versiones publicadas por cuenta y trimestre; no hay historia intratrimestral para prorratear cambios. No se sustituye una tasa ausente por la actual ni por cero. Si faltan tasas o hay referencias obsoletas, no se compara un ROA total con una población parcial.</p>
      <p>Desvío en bps = (ROA porcentual − Fee porcentual) × 100. Advisory usa una tolerancia configurable de {exact(report.tolerance_bps)} bps; valor inicial 5 bps pendiente de validación. Brokerage: rojo &lt;0,40%; amarillo de 0,40% a 0,60% inclusive; verde &gt;0,60%.</p>
      <p>Período anual: Q1 hasta el último trimestre cerrado con registros ({report.period_months} meses). AUM = suma de stocks / meses; ROA porcentual = Revenue × 12 / meses / AUM × 100. Con 12 meses corresponde a ROA anual; con menos, anualizado. Los huecos impiden calcular, y no se promedian porcentajes. Revenue conocido anual muestra los cuatro trimestres, también los abiertos. Estos indicadores no son rendimiento de cartera ni ganancia neta.</p>
      <p>{report.basis === "referencia" ? "REF es una referencia publicada actual, sin equivalencia automática con personas o clientes identificados ni asignaciones pasadas." : "Equipo y FA se atribuyen al cierre mensual según vigencias explícitas. Cliente y servicio son actuales y carecen de historia modelada."} La ausencia de registros en una cuenta-mes no equivale a cero; no se arrastran saldos.</p>
      <p>Excel incluye matriz, cobertura y decimales exactos como texto; Excel puede limitar las celdas numéricas a 15 dígitos significativos.</p>
    </details><details><summary>Cobertura del indicador anual y de cada trimestre</summary><strong>{period}</strong><Coverage metric={a} />{report.total.quarters.map((m, q) => <div key={q}><h3>Q{q + 1} {report.year}</h3><Coverage metric={m} /></div>)}</details><p className="roa-quarter-caption">Revisión {report.revision} · mismos datos para gráficos, matriz y Excel.</p></section>
  </>;
}

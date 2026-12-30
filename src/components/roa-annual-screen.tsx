import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AnnualRoaFilters, AnnualRoaGrouping } from "./roa-annual-filters";
import { AnnualRoaCharts } from "./roa-annual-chart";
import { AnnualRoaExclusionsScreen } from "./roa-annual-exclusions";
import { MetricCard } from "./metric-card";
import { EmptyState } from "./empty-state";
import { ACCOUNT_COHORT_STATUS, ANNUAL_DIMENSIONS, ANNUAL_FILTERS, ANNUAL_REFERENCE_FILTERS, roaBasis, serviceLabel, ROA_EXCLUSIONS_VIEW, ROA_MATRIX_XLSX, accountCoverage, annualHref, annualScreenSearch, comparisonYearParameters, comparisonYears, displayedMetric, includesAdvisory, matrixMetrics, mergeAnnualOptions, metricCoverage, metricStatus, parseAnnualParameters, reportQuarters, roaPeriodLabel, type AnnualAccountDiagnostic, type AnnualEntity, type AnnualMetric, type AnnualReport } from "@/lib/roa/annual/contracts";
import { queryAnnualRoa } from "@/lib/roa/annual/server";
import { roaFailure } from "@/lib/roa/server";
import { dateLabel, exact, monthLabel, percent, usd, usdRounded, type Search } from "@/lib/queries/presentation";
import { clearReferenceFilters } from "@/lib/queries/references";
import { AddeparPending } from "./addepar-pending";

const accountCount = (count: number) => `${count} ${count === 1 ? "cuenta" : "cuentas"}`;
function aumCoverage(metric: AnnualMetric) {
  const covered = metric.matched_roa?.observed_aum_coverage_percent;
  if (covered != null) return `${percent(covered)} del AUM observado`;
  return metric.has_negative_aum
    ? "Cobertura de AUM sin porcentaje por saldos negativos"
    : "Cobertura de AUM sin base válida";
}

const bps = (value: string | null) => value === null ? "N/D" : `${exact(value)} bps`;

function Coverage({ metric: m }: { metric: AnnualMetric }) {
  return <><p>{metricCoverage(m)}</p>
    {m.roa_percent === null && m.matched_roa && <p>Base del ROA parcial: AUM promedio de {usd(m.matched_roa.aum_average_usd)}, y Revenue conocido de {usd(m.matched_roa.revenue_usd)}. {aumCoverage(m)}. {Boolean(m.matched_roa.revenue_gap_months) && <>{m.matched_roa.revenue_gap_months} cuenta-meses con publicación de Revenue y sin movimientos de la cuenta.</>}</p>}
    {m.matched_fee && <p>Base con tasa publicada: {accountCount(m.matched_fee.accounts)}, ROA comparable {percent(m.matched_fee.roa_percent)}, AUM promedio {usd(m.matched_fee.aum_average_usd)} y Revenue {usd(m.matched_fee.revenue_usd)}.</p>}<p>Cobertura de cuentas con alguna tasa: {percent(m.rate_account_coverage_percent)}. Cobertura de AUM con tasa: {percent(m.rate_aum_coverage_percent)}.</p>{m.has_negative_aum && <p>Incluye fotos AUM negativas. La comparación Advisory requiere bases no negativas.</p>}</>;
}
function AccountCoverage({ diagnostic }: { diagnostic: AnnualAccountDiagnostic }) {
  const reasons = accountCoverage(diagnostic);
  return <div>
    <strong>Q{diagnostic.q} · Base comparable</strong>
    <p>ROA · {ACCOUNT_COHORT_STATUS[diagnostic.roa_status]}</p>
    {reasons.roa.length > 0 && <ul>{reasons.roa.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    <p>Fee · {ACCOUNT_COHORT_STATUS[diagnostic.fee_status]}</p>
    {reasons.fee.length > 0 && <ul>{reasons.fee.map(reason => <li key={reason}>{reason}</li>)}</ul>}
  </div>;
}
function Matrix({ report, params }: { report: AnnualReport; params: URLSearchParams }) {
  const quarters = reportQuarters(report);
  const accountDiagnostics = new Map<string, AnnualAccountDiagnostic[]>();
  for (const diagnostic of report.account_diagnostics ?? []) {
    const existing = accountDiagnostics.get(diagnostic.account_id);
    if (existing) existing.push(diagnostic);
    else accountDiagnostics.set(diagnostic.account_id, [diagnostic]);
  }
  const fromMonth = String((quarters[0] - 1) * 3 + 1).padStart(2, "0");
  const toMonth = String(quarters[quarters.length - 1] * 3).padStart(2, "0");
  const metrics = matrixMetrics(report);
  const format = { aum_average_usd: usdRounded, revenue_usd: usdRounded, roa_percent: percent, fee_percent: percent, difference_bps: bps };
  const row = (entity: AnnualEntity, total = false) => {
    const filter = Object.entries(ANNUAL_FILTERS).find(([, dimension]) => dimension === report.group_by)?.[0];
    const referenceGroup = filter && ANNUAL_REFERENCE_FILTERS.includes(filter);
    const snapshot = referenceGroup ? report.reference_snapshot : params.get("foto_ref");
    const drillDown = filter && !total && (!referenceGroup || snapshot)
      ? annualHref(params, { [filter]: [entity.key], agrupar: "account", foto_ref: snapshot, cliente_matriz: null, buscar_matriz: null, fuera_objetivo: null }) + "#matriz" : null;
    return <tr key={total ? "consolidated-total" : entity.key} className={total ? "annual-total" : undefined}><th scope="row">
      {drillDown ? <Link href={drillDown}>{entity.label}<small>Profundizar →</small></Link> : total ? "Total consolidado" : entity.label}
      {report.group_by === "account" && !total && <Link href={`/cuentas/${entity.key}?desde=${report.year}-${fromMonth}&hasta=${report.year}-${toMonth}`}>Detalle mensual de la cuenta</Link>}
      {!total && accountDiagnostics.has(entity.key) && <details><summary>Bases de ROA y Fee</summary>
        {accountDiagnostics.get(entity.key)?.map(d => <AccountCoverage key={d.q} diagnostic={d} />)}
      </details>}
      <details><summary>Cobertura</summary>{quarters.map(q => <div key={q}><strong>Q{q}</strong><Coverage metric={entity.quarters[q - 1]} /></div>)}</details>
    </th>{metrics.flatMap(metric => quarters.map(q => {
      const m = entity.quarters[q - 1], shown = displayedMetric(m);
      return <td key={`${metric.key}-${q}`} className={metric.key === "roa_percent" ? `annual-semantic is-${shown.color}` : "money"} title={metricCoverage(m)}>
        {format[metric.key](shown[metric.key])}
        {metric.key === "aum_average_usd" && m.aum_average_usd === null && shown.aum_average_usd !== null && <small>Observado · {m.aum_months}/{m.months} meses</small>}
        {metric.key === "roa_percent" && m.roa_percent === null && m.matched_roa && <small>Base {accountCount(m.matched_roa.accounts)}</small>}
        {metric.key === "roa_percent" && <small>{metricStatus(m)}{shown.color !== "gray" && ` · ${shown.classification}`}{m.difference_bps === null && m.matched_fee?.difference_bps != null && " · base con tasa"}</small>}
        {metric.key === "fee_percent" && m.matched_fee && <small>ROA comparable {percent(m.matched_fee.roa_percent)}</small>}
      </td>;
    }))}</tr>;
  };
  return <div className="table-scroll annual-matrix" role="region" aria-label="Matriz financiera por trimestre" tabIndex={0}><table className="data-table"><caption className="sr-only">{ANNUAL_DIMENSIONS[report.group_by]} · {report.year}. Importes USD; porcentajes anuales y desvíos en bps. Orden y exportación usan todas las entidades filtradas.</caption><thead>
    <tr><th rowSpan={2} scope="col">Entidad · {ANNUAL_DIMENSIONS[report.group_by]}<Link href={annualHref(params, { orden: "label", direccion: report.sort_by === "label" && report.sort_direction === "asc" ? "desc" : "asc" })}>Ordenar por nombre</Link></th>{metrics.map(metric => <th key={metric.key} colSpan={quarters.length} scope="colgroup">{metric.label}</th>)}</tr>
    <tr>{metrics.flatMap(metric => quarters.map(q => { const sort = `${metric.sort}_q${q}`; return <th key={`${metric.key}-${q}`} scope="col" aria-sort={report.sort_by === sort ? report.sort_direction === "asc" ? "ascending" : "descending" : undefined}>{metric.sort ? <Link aria-label={`Ordenar ${metric.label} Q${q}`} href={annualHref(params, { orden: sort, direccion: report.sort_by === sort && report.sort_direction === "asc" ? "desc" : "asc" }) + "#matriz"}>Q{q}{report.sort_by === sort ? report.sort_direction === "asc" ? " ↑" : " ↓" : " ↕"}</Link> : `Q${q}`}</th>; }))}</tr>
  </thead><tbody>{report.group_by !== "total" && report.rows.map(entity => row(entity))}{!report.rows.length && <tr><td colSpan={1 + metrics.length * quarters.length}>{report.filters.matrix_search ? "No hay entidades que coincidan con la búsqueda." : report.filters.matrix_red ? "Ninguna entidad bajo objetivo para esta selección." : "Sin filas para esta selección."}</td></tr>}</tbody><tfoot>{row(report.total, true)}</tfoot></table></div>;
}

function YearComparison({ reports, params, quarterly }: {
  reports: { year: number; report: AnnualReport | null }[]; params: URLSearchParams; quarterly?: number;
}) {
  const quarters = quarterly ? [quarterly] : [1, 2, 3, 4];
  const matrixClient = params.get("cliente_matriz");
  const entityFor = (report: AnnualReport) => matrixClient ? report.comparison_entity : report.total;
  const client = matrixClient && reports.flatMap(({ report }) => report?.options.client ?? []).find(item => item.id === matrixClient);
  const primary = params.get("anio");
  return <section className="panel report-section" aria-labelledby="annual-comparison-title">
    <h2 id="annual-comparison-title">Comparación trimestral entre años</h2>
    <p>{client ? client.label : matrixClient ? "Cliente de la matriz" : "Consolidado de los filtros generales"} · USD</p>
    <div className="table-scroll annual-detail-table" role="region" tabIndex={0} aria-label="Comparación de trimestres por año">
      <table className="data-table"><thead><tr><th scope="col">Trimestre</th>{reports.map(({ year }) => <th scope="col" key={year}>{year}
        {String(year) !== primary && <small><Link href={annualHref(params, { anio: String(year), comparar: reports.filter(item => item.year !== year).map(item => String(item.year)) }) + "#matriz"}>Ver matriz de {year}</Link></small>}
      </th>)}</tr></thead><tbody>{quarters.map(q => <tr key={q}><th scope="row">Q{q}</th>
        {reports.map(({ year, report }) => {
          const metric = report && entityFor(report)?.quarters[q - 1];
          if (!metric) return <td key={year}>{report ? "Sin datos para el cliente" : "Consulta no disponible"}</td>;
          const shown = displayedMetric(metric);
          return <td key={year}>
            <strong className={`annual-semantic is-${shown.color}`}>ROA {percent(shown.roa_percent)}</strong>
            <small>{metricStatus(metric)}{shown.color !== "gray" && ` · ${shown.classification}`}</small>
            <small>AUM {usd(shown.aum_average_usd)}</small><small>Revenue {usd(shown.revenue_usd)}</small>
            {shown.fee_percent !== null && <small>Fee {percent(shown.fee_percent)} · desvío {bps(shown.difference_bps)}</small>}
          </td>;
        })}</tr>)}</tbody></table>
    </div>
  </section>;
}

export async function AnnualRoaScreen({ search, supabase, admin }: { search: Search; supabase: SupabaseClient; admin: boolean }) {
  const params = annualScreenSearch(search);
  let parameters;
  try { parameters = parseAnnualParameters(params.has("anio") ? params : new URLSearchParams([...params, ["anio", "1900"]])); }
  catch (error) { return <><AnnualRoaFilters query={annualScreenSearch({}).toString()} /><section className="panel report-section" role="alert"><h2>Revisá los filtros</h2><p>{error instanceof Error ? error.message : "Filtros inválidos."}</p><Link href="/rentabilidad">Reiniciar consulta</Link></section></>; }
  if (!params.has("anio")) return <><AnnualRoaFilters key={params.toString()} query={params.toString()} /><EmptyState title="Elegí un año">El reporte muestra Q1, Q2, Q3 y Q4 simultáneamente sobre datos publicados.</EmptyState></>;
  if (params.get("vista") === ROA_EXCLUSIONS_VIEW) return <AnnualRoaExclusionsScreen params={params} parameters={parameters} supabase={supabase} />;
  const result = await queryAnnualRoa(supabase, parameters).catch(() => ({ data: null, error: null }));
  const report = result.data;
  if (!report) {
    const failure = roaFailure(result.error?.code);
    const resetRef = failure.status === 409 && (params.has("foto_ref") || params.has("ref_snapshot"));
    const retry = resetRef ? annualHref(params, { ...clearReferenceFilters(), foto_ref: null, equipo: null, comercial: null, cliente: null, cliente_matriz: null }) : annualHref(params);
    return <><AnnualRoaFilters query={params.toString()} /><section className="panel report-section" role="alert"><h2>Reporte anual no disponible</h2><p>{failure.message}</p><Link href={retry}>{resetRef ? "Volver a consultar con el último REF publicado" : "Reintentar consulta"}</Link></section></>;
  }
  const resetHistoricalFilters = ANNUAL_REFERENCE_FILTERS.some(key => search[key] && !params.has(key));
  const otherYears = await Promise.all(comparisonYears(params, parameters.report_year).map(async year => {
    const result = await queryAnnualRoa(supabase, comparisonYearParameters(parameters, year, report.reference_snapshot))
      .catch(() => ({ data: null }));
    return { year, report: result.data?.reference_snapshot === report.reference_snapshot ? result.data : null };
  }));
  const availableComparisons = otherYears.flatMap(other => other.report ? [other.report] : []);
  const options = availableComparisons.length ? mergeAnnualOptions([report, ...availableComparisons]) : report.options;
  const quarter = report.filters.quarter;
  const quarters = reportQuarters(report);
  const a = quarter ? report.total.quarters[quarter - 1] : report.total.annual;
  const shown = displayedMetric(a);
  const period = roaPeriodLabel(report);
  const aumPeriod = quarter ? period : String(report.year);
  const observedAum = report.observed_aum_average_usd ?? shown.aum_average_usd;
  const comparable = roaBasis(a);
  const serviceMetric = (entity: AnnualEntity) => quarter ? entity.quarters[quarter - 1] : entity.annual;
  const advisoryEntity = report.services?.find(service => service.key === "Advisory");
  const advisory = advisoryEntity ? serviceMetric(advisoryEntity) : a;
  const fee = displayedMetric(advisory);
  const exportUrl = annualHref(params, { comparar: null, formato: "xlsx-completo", revision: report.revision }, "/api/rentabilidad/anual");
  const matrixUrl = annualHref(params, { comparar: null, formato: ROA_MATRIX_XLSX, revision: report.revision }, "/api/rentabilidad/anual");
  const monthly = report.monthly ?? [];
  const observedMonths = monthly.filter(m => m.aum_usd !== null).length;
  const unclassified = report.quality.unclassified_accounts;
  const missingPayouts = report.quality.missing_revenue_amounts ?? 0;
  const revenueMonths = monthly.filter(m => m.revenue_usd !== null).length;
  const partialYear = !quarter && report.period_months < 12;
  const selectedUnclassified = report.filters.service?.includes("sin_clasificar");
  const showAdvisory = includesAdvisory(report);
  const unclassifiedUrl = annualHref(params, { servicio: "sin_clasificar", agrupar: "account", cliente_matriz: null, buscar_matriz: null, fuera_objetivo: null });
  const aumAvailable = monthly.length ? `AUM disponible en ${observedMonths} de ${monthly.length} meses` : "Cobertura observada";
  return <>
    <div className="annual-toolbar">
      <div><strong>{quarter ? period : `Ejercicio ${report.year}`}</strong><p>{ANNUAL_DIMENSIONS[report.group_by]} · {report.published_at ? `Actualizado el ${dateLabel(report.published_at)}` : "Publicaciones del período"}</p></div>
      <div><a className="annual-export" href={exportUrl}>Exportar Excel con la base completa</a><p>{period} · Abre con el resumen por trimestre e incluye hojas de detalle mensual y movimientos.</p></div>
    </div>
    {resetHistoricalFilters && <p role="status">Se quitaron los filtros de asignaciones con vigencia del enlace. Podés seleccionarlos de nuevo con el último REF publicado.</p>}
    <AnnualRoaFilters key={params.toString()} query={params.toString()} report={{ ...report, options }} />
    {otherYears.length > 0 && <YearComparison reports={[{ year: report.year, report }, ...otherYears].sort((a, b) => a.year - b.year)} params={params} quarterly={quarter} />}
    {report.quality.state !== "observed" ? <EmptyState title={report.quality.state === "no_published_data" ? quarter ? "Sin datos publicados para el trimestre" : "Sin datos publicados para el año" : "Sin datos para los filtros seleccionados"}>
      {report.quality.unclassified_accounts > 0 ? <Link href={annualHref(params, { servicio: "sin_clasificar" })}>Ver {report.quality.unclassified_accounts} cuentas con servicio pendiente</Link>
        : report.quality.state === "no_published_data" ? "Elegí un período con publicaciones financieras." : "Revisá las selecciones o quitá un filtro para ampliar la consulta."}
    </EmptyState> : <>
      <section className="panel annual-notice" aria-label="Cobertura del reporte">
        <div className="annual-coverage-summary">
          <strong>{aumAvailable}</strong>
          <strong>Revenue en {revenueMonths} de {monthly.length} meses</strong>
          <span>{accountCount(report.quality.observed_accounts ?? a.accounts)} con datos</span>
          {unclassified > 0 && <Link href={unclassifiedUrl}>{unclassified} sin clasificar{report.filters.service && !selectedUnclassified ? " fuera del filtro" : ""}</Link>}
        </div>
        {missingPayouts > 0 && <p>{missingPayouts} {missingPayouts === 1 ? "movimiento sin importe" : "movimientos sin importe"} en {monthly.filter(m => m.missing_revenue_amounts).map(m => monthLabel(m.period)).join(", ")}. El Revenue incluye los importes conocidos.</p>}
        {partialYear && <p>{report.period_months ? `El ROA usa ${period}. Los importes observados abarcan el año seleccionado.` : "Todavía no hay trimestres cerrados con datos."}</p>}
        {a.matched_roa && a.roa_percent === null && <p>ROA parcial sobre {accountCount(a.matched_roa.accounts)} · {aumCoverage(a)}.
          {a.observed_quarters !== undefined && <> · {a.matched_roa.account_months / 3} de {a.observed_quarters} registros trimestrales incluidos.</>}
        </p>}
        <div className="annual-coverage-actions">
          <a href="#meses">Ver cobertura mensual</a>
          {report.group_by !== "account" && <Link href={annualHref(params, { agrupar: "account", cliente_matriz: null, buscar_matriz: null, fuera_objetivo: null }) + "#matriz"}>Ver bases de ROA y Fee por cuenta</Link>}
          {admin && <Link href={`/calidad-datos?desde=${monthly[0]?.period.slice(0, 7) ?? report.year + "-01"}&hasta=${monthly.at(-1)?.period.slice(0, 7) ?? report.year + "-12"}`}>Revisar calidad de datos</Link>}
        </div>
      </section>
      <div className="metric-grid annual-metrics" id="indicadores-roa">
        <MetricCard title="AUM promedio observado" value={usdRounded(observedAum)} period={aumPeriod} note={monthly.length ? `${observedMonths} de ${monthly.length} meses con valores` : "Stocks mensuales consolidados"} primary />
        <MetricCard title="Revenue conocido" value={usdRounded(report.year_revenue_usd)} period={quarter ? period : String(report.year)} note={missingPayouts ? `Payout broker · ${missingPayouts} sin importe` : "Payout broker · USD"} />
        <MetricCard title={report.period_months === 12 ? "ROA anual" : "ROA anualizado"} value={percent(shown.roa_percent)} period={period} note={<>
          <span>{metricStatus(a)}{shown.color !== "gray" && ` · ${shown.classification}`}</span>
          <Link className="roa-exclusion-link" href={annualHref(params, { vista: ROA_EXCLUSIONS_VIEW, revision: report.revision })}>Ver cuentas fuera de la base</Link>
        </>} />
        {showAdvisory && <><MetricCard title="Advisory Fee ponderado" value={percent(fee.fee_percent)} period={period} note={advisory.matched_fee ? `${accountCount(advisory.matched_fee.accounts)} · ROA comparable ${percent(advisory.matched_fee.roa_percent)}` : "Requiere tasas vigentes y base comparable"} /><MetricCard title="Desvío Advisory" value={bps(fee.difference_bps)} period={period} note={fee.difference_bps !== null ? fee.classification : "Sin base con tasa para comparar"} /></>}
      </div>
      {comparable && <div className="annual-basis" aria-label="Importes utilizados para calcular el ROA">
        <strong>Base del ROA · {period}</strong>
        <span>AUM promedio <b>{usdRounded(comparable.aum_average_usd)}</b></span>
        <span>Revenue <b>{usdRounded(comparable.revenue_usd)}</b></span>
        <span>{accountCount(comparable.accounts)}</span>
      </div>}
      <AnnualRoaCharts report={report} />
      {(report.services?.length ?? 0) > 1 && <section className="panel report-section"><h2>Rentabilidad por servicio</h2><p>{period} · {partialYear ? "Importes y ROA de los trimestres cerrados." : "Importes observados y ROA sobre bases comparables."}</p>
        <div className="table-scroll annual-detail-table"><table className="data-table"><thead><tr><th scope="col">Servicio</th><th scope="col">AUM promedio</th><th scope="col">Revenue del período</th><th scope="col">ROA</th>{advisoryEntity && <><th scope="col">Fee comparable</th><th scope="col">Desvío</th></>}</tr></thead>
          <tbody>{report.services?.map(service => {
            const m = serviceMetric(service), v = displayedMetric(m);
            return <tr key={service.key}><th scope="row"><Link href={annualHref(params, { servicio: service.key })}>{serviceLabel(service.label)}</Link></th><td>{usdRounded(v.aum_average_usd)}</td><td>{usdRounded(v.revenue_usd)}</td><td className={`annual-semantic is-${v.color}`}>{percent(v.roa_percent)}<small>{metricStatus(m)}{v.color !== "gray" && ` · ${v.classification}`}</small></td>{advisoryEntity && <><td>{percent(v.fee_percent)}</td><td>{bps(v.difference_bps)}</td></>}</tr>;
          })}</tbody></table></div>
      </section>}
      <section className="panel report-section" id="matriz">
        <div className="roa-section-heading annual-matrix-heading">
          <div>
            <h2>Matriz de rentabilidad trimestral</h2>
            <small>{report.row_count} entidades</small>
            <a className="annual-export" href={matrixUrl}>Descargar matriz en Excel</a>
          </div>
          <AnnualRoaGrouping query={params.toString()} report={{ ...report, options }} />
        </div>
        {report.filters.matrix_red && <p>Incluye entidades con al menos un trimestre en rojo. Para comparar entidades mixtas con su objetivo, elegí Advisory o Brokerage en los filtros generales.</p>}
        {(report.filters.matrix_red || report.filters.matrix_client || report.filters.matrix_search) && <p>El total consolidado conserva los filtros generales.</p>}
        {report.group_by === "account" && report.account_diagnostics && <p>Abrí «Bases de ROA y Fee» en cada cuenta para ver qué meses o tasas limitan su participación en la base comparable.</p>}
        <Matrix report={report} params={params} />
        <nav className="import-pagination" aria-label="Paginación anual">{report.offset > 0 && <Link href={annualHref(params, { offset: String(Math.max(0, report.offset - report.limit)), revision: report.revision }) + "#matriz"}>Anterior</Link>}<span>{report.rows.length ? `${report.offset + 1}–${report.offset + report.rows.length} de ${report.row_count}` : "Sin filas en esta página"}</span>{report.offset + report.limit < report.row_count && <Link href={annualHref(params, { offset: String(report.offset + report.limit), revision: report.revision }) + "#matriz"}>Siguiente</Link>}</nav>
      </section>
      <section className="panel report-section" id="meses"><h2>Cobertura y metodología</h2>
        {monthly.length > 0 && <details open><summary>Disponibilidad por mes</summary><div className="table-scroll annual-detail-table"><table className="data-table"><thead><tr><th scope="col">Mes</th><th scope="col">AUM observado</th><th scope="col">Revenue conocido</th><th scope="col">Cuentas sin foto válida</th><th scope="col">Cuentas sin Revenue completo</th><th scope="col">Movimientos sin importe</th></tr></thead>
          <tbody>{monthly.map(m => <tr key={m.period}><th scope="row">{monthLabel(m.period)}</th><td>{usd(m.aum_usd)}</td><td>{usd(m.revenue_usd)}</td><td>{m.missing_aum}</td><td>{m.missing_revenue}</td><td>{m.missing_revenue_amounts ?? "N/D"}</td></tr>)}</tbody></table></div></details>}
        {!Object.values(ANNUAL_FILTERS).some(key => report.filters[key]?.length) &&
          !["client", "advisor", "team"].some(key => key in (report.filters.reference ?? {})) &&
          <AddeparPending supabase={supabase} months={monthly} />}
        <details><summary>Fórmulas, tasas y período efectivo</summary>
          <p>El AUM observado promedia los stocks mensuales conocidos. Un mes sin foto queda fuera del promedio. Las fotos ausentes por cuenta dejan el stock del mes como parcial.</p>
          <p>El ROA trimestral anualiza el Revenue multiplicándolo por cuatro y lo divide por el AUM promedio. El ROA anualizado de varios trimestres usa las bases consolidadas y el factor 12 dividido por los meses incluidos. Se exige al menos una base comparable en cada trimestre del período. Los trimestres abiertos muestran importes observados.</p>
          <p>El ROA parcial requiere tres fotos no negativas, saldo promedio positivo y las tres publicaciones mensuales de Revenue del custodio. Usa los movimientos con importe del trimestre y muestra los meses sin movimientos. El Fee pondera el AUM de la población con tasa válida. El desvío compara el ROA de esa población con el Fee, en bps.</p>
          <p>Brokerage incluye únicamente cuentas con ese servicio. Bajo por debajo de 0,40 %, Correcto entre 0,40 % y 0,60 % inclusive y Muy bueno por encima de 0,60 %. El semáforo usa el valor sin redondear.</p>
          <p>Advisory usa el Fee publicado y una tolerancia provisional de {exact(report.tolerance_bps)} bps. Payout broker es el ingreso operativo del reporte. La cobertura esperada y su equivalencia económica con el Fee requieren confirmación.</p>
          <p>{report.basis === "referencia" ? "Equipo, FA y cliente usan etiquetas de la foto REF publicada actual." : "Equipo y FA se atribuyen al cierre mensual. Cliente y servicio provienen de la clasificación actual."} Las tasas corresponden a versiones publicadas por trimestre.</p>
        </details>
        <details><summary>Bases y faltantes de cada indicador</summary><strong>{period}</strong><Coverage metric={a} />{!quarter && quarters.map(q => <div key={q}><h3>Q{q} {report.year}</h3><Coverage metric={report.total.quarters[q - 1]} /></div>)}</details>
      </section>
    </>}
  </>;
}

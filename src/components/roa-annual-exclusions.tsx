import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { usdRounded } from "@/lib/queries/presentation";
import { EmptyState } from "./empty-state";
import {
  ANNUAL_FILTERS, FILTER_LABELS, serviceLabel, ROA_EXCLUSIONS_XLSX, accountCoverage, annualHref, roaPeriodLabel,
  type AnnualParameters,
} from "@/lib/roa/annual/contracts";
import { queryAnnualRoaExclusions } from "@/lib/roa/annual/server";
import { roaFailure } from "@/lib/roa/server";

export async function AnnualRoaExclusionsScreen({ params, parameters, supabase }: {
  params: URLSearchParams; parameters: AnnualParameters; supabase: SupabaseClient;
}) {
  const back = annualHref(params, { vista: null }) + "#indicadores-roa";
  const result = await queryAnnualRoaExclusions(supabase, parameters).catch(() => ({ data: null, error: null }));
  const report = result.data;
  if (!report) {
    const failure = roaFailure(result.error?.code);
    return <section className="panel report-section" role="alert">
      <h2>No se pudo consultar la base de ROA</h2>
      <p>{failure.message}</p>
      <Link href={back}>Volver a Rentabilidad</Link>
    </section>;
  }

  const period = roaPeriodLabel(report);
  const filterLabels = (Object.keys(ANNUAL_FILTERS) as (keyof typeof ANNUAL_FILTERS)[]).flatMap(key => {
    const dimension = ANNUAL_FILTERS[key];
    const values = report.filters[dimension];
    if (!values?.length) return [];
    const options = report.options[dimension] ?? [];
    const labels = values.map(value => options.find(option => option.id === value)?.label);
    return [{
      label: FILTER_LABELS[key],
      value: labels.every(Boolean) ? labels.join(", ") : `${values.length} ${values.length === 1 ? "selección" : "selecciones"}`,
    }];
  });
  const download = annualHref(params, { formato: ROA_EXCLUSIONS_XLSX, revision: report.revision }, "/api/rentabilidad/anual");
  const previous = annualHref(params, { offset: String(Math.max(0, report.offset - report.limit)), revision: report.revision });
  const next = annualHref(params, { offset: String(report.offset + report.limit), revision: report.revision });
  return <section className="panel report-section roa-exclusions">
    <Link href={back}>Volver a Rentabilidad</Link>
    <div className="annual-toolbar">
      <div>
        <h2>Cuentas fuera de la base de ROA</h2>
        <p>El Revenue conocido de estas cuentas sigue en el consolidado.</p>
        <p>{period}{report.row_count > 0 && ` · ${report.row_count} ${report.filters.quarter ? report.row_count === 1 ? "cuenta" : "cuentas" : report.row_count === 1 ? "registro trimestral" : "registros trimestrales"}`}</p>
      </div>
      {report.row_count > 0 && <a className="annual-export" href={download}>Descargar exclusiones en Excel</a>}
    </div>
    {(filterLabels.length > 0 || report.filters.reference) && <ul className="roa-exclusion-filters" aria-label="Filtros aplicados">
      {filterLabels.map(({ label, value }) => <li key={label}><strong>{label}</strong> · {value}</li>)}
      {report.filters.reference && <li>Filtros REF de la consulta original</li>}
    </ul>}
    {report.rows.length === 0 ? <EmptyState title={report.row_count ? "Sin filas en esta página" : "Sin exclusiones para mostrar"}>
      {report.period_months === 0 ? "El indicador anualizado requiere un trimestre cerrado con publicaciones." :
        report.row_count ? "Volvé a la primera página para ver las cuentas." : "La selección actual no contiene exclusiones de la base comparable."}
    </EmptyState> : <div className="table-scroll" role="region" aria-label="Exclusiones del ROA" tabIndex={0}>
      <table className="data-table">
        <thead><tr><th scope="col">Cuenta</th><th scope="col">Trimestre</th><th scope="col">Revenue conocido</th><th scope="col">Motivos de exclusión</th></tr></thead>
        <tbody>{report.rows.map(row => {
          const from = String(row.q * 3 - 2).padStart(2, "0");
          const to = String(row.q * 3).padStart(2, "0");
          return <tr key={`${row.account_id}/${row.q}`}>
            <th scope="row"><Link href={`/cuentas/${row.account_id}?desde=${report.year}-${from}&hasta=${report.year}-${to}`}>{row.label}</Link><small>{serviceLabel(row.service)}</small></th>
            <td>Q{row.q} {report.year}</td>
            <td className="money">{usdRounded(row.revenue_usd)}</td>
            <td><ul>{accountCoverage(row).roa.map(reason => <li key={reason}>{reason}</li>)}</ul></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {report.row_count > 0 && <nav className="import-pagination" aria-label="Paginación de exclusiones">
      {report.offset > 0 && <Link href={previous}>Anterior</Link>}
      {report.rows.length > 0 && <span>{report.offset + 1}–{report.offset + report.rows.length} de {report.row_count}</span>}
      {report.offset + report.limit < report.row_count && <Link href={next}>Siguiente</Link>}
    </nav>}
  </section>;
}

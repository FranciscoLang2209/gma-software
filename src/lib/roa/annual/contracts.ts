import { UUID } from "../../imports/contracts.ts";
import { parseReferenceFilters, REFERENCE_PARAMETERS, type ReferenceFilters } from "../../queries/references.ts";
import type { Search } from "../../queries/presentation.ts";

export const ANNUAL_DIMENSIONS = { total: "Consolidado general", team: "Equipo", custodian: "Custodio", advisor: "FA", account: "Cuenta", client: "Cliente" } as const;
export const ANNUAL_FILTERS = { equipo: "team", custodio: "custodian", comercial: "advisor", cuenta: "account", cliente: "client", servicio: "service" } as const;
export const ANNUAL_REFERENCE_FILTERS = ["equipo", "comercial", "cliente"];
export const ROA_EXCLUSIONS_VIEW = "exclusiones-roa";
export const ROA_EXCLUSIONS_XLSX = "xlsx-exclusiones";
export const ROA_MATRIX_XLSX = "xlsx-matriz";
export const FILTER_LABELS = { equipo: "Equipo comercial", custodio: "Custodio", comercial: "Financial Advisor (FA)", cuenta: "Cuenta", cliente: "Cliente", servicio: "Tipo de servicio" } as const;
export const STATUS_LABELS = { calculable: "Base completa · provisional", incomplete: "Sin base comparable", inconsistent: "Fotos AUM en conflicto", zero_aum: "AUM igual a cero", negative_aum: "AUM negativo", no_data: "Sin datos", open_quarter: "Trimestre abierto" } as const;
export type AnnualGroup = keyof typeof ANNUAL_DIMENSIONS;
export type AnnualCohort = {
  accounts: number; excluded_accounts: number; account_months: number; excluded_account_months: number;
  aum_average_usd: string; revenue_usd: string; roa_percent: string; revenue_gap_months?: number;
  observed_aum_coverage_percent: string | null;
  fee_percent: string | null; difference_bps: string | null;
  color: AnnualMetric["color"]; classification: string;
};
export type AnnualMetric = {
  aum_sum_usd: string | null; aum_average_usd: string | null; revenue_usd: string | null;
  roa_percent: string | null; fee_percent: string | null; difference_bps: string | null;
  status: keyof typeof STATUS_LABELS; color: "green" | "amber" | "red" | "gray"; classification: string;
  comparison: "Advisory" | "Brokerage" | "mixed"; months: number;
  observed_accounts?: number; observed_quarters?: number;
  accounts: number; account_months: number; aum_rows: number; revenue_rows: number;
  missing_aum: number; missing_revenue: number; null_aum: number; null_revenue: number;
  unassigned_team: number; unassigned_advisor: number; unassigned_client: number;
  advisory_accounts: number; rate_accounts: number; rate_account_coverage_percent: string | null; rate_aum_coverage_percent: string | null;
  missing_rate: number; obsolete_rate: number; has_negative_aum: boolean;
  observed_aum_average_usd?: string | null; aum_months?: number; revenue_months?: number;
  matched_roa?: AnnualCohort | null; matched_fee?: AnnualCohort | null;
};
export type AnnualEntity = { key: string; label: string; quarters: AnnualMetric[]; annual: AnnualMetric };
export const MONTH_STATES = {
  sin_publicacion: "Sin publicación del custodio",
  sin_filas: "Sin registros de la cuenta",
  sin_importe: "Sin importe",
  importe_parcial: "Importes parciales",
  duplicado: "Más de una foto",
  negativo: "Saldo negativo",
  cero: "Importe conocido igual a cero",
  con_importe: "Importe conocido",
} as const;
type MonthState = keyof typeof MONTH_STATES;
type RateStatus = "vigente" | "obsoleta" | "ausente" | "no_aplica";
type CohortStatus = "incluido" | "excluido" | "trimestre_abierto";
export type AnnualAccountDiagnostic = {
  q: number; account_id: string; label: string; service: string | null;
  roa_status: CohortStatus; fee_status: CohortStatus | "no_aplica";
  aum_usd?: string | null; revenue_usd?: string | null;
  months: number; zero_aum: boolean; rate_status: RateStatus;
  missing_months: { period: string; aum: MonthState; revenue: MonthState }[] | null;
};

export function accountCoverage(d: AnnualAccountDiagnostic) {
  const roa: string[] = [];
  const fee: string[] = [];
  if (d.roa_status === "trimestre_abierto") roa.push("Trimestre abierto");
  if (d.months < 3) roa.push(`${d.months}/3 meses en la selección`);
  if (d.zero_aum) roa.push("AUM acumulado del trimestre igual a cero");
  for (const month of d.missing_months ?? []) {
    const period = month.period.slice(0, 7);
    if (month.aum !== "cero" && month.aum !== "con_importe") roa.push(`${period} · AUM: ${MONTH_STATES[month.aum]}`);
    if (month.revenue !== "cero" && month.revenue !== "con_importe") roa.push(`${period} · Revenue: ${MONTH_STATES[month.revenue]}`);
  }
  if (d.fee_status === "trimestre_abierto") fee.push("Trimestre abierto");
  if (d.fee_status === "no_aplica") fee.push(d.service === "Brokerage" ? "Servicio Brokerage" : "Servicio pendiente de clasificación");
  if (d.fee_status === "excluido" && d.roa_status === "excluido") fee.push("Requiere una base comparable de ROA");
  if (d.rate_status === "ausente") fee.push("Sin tasa Advisory publicada");
  if (d.rate_status === "obsoleta") fee.push("Tasa Advisory invalidada");
  return { roa, fee };
}

export const ACCOUNT_COHORT_STATUS = {
  incluido: "Incluida", excluido: "Fuera de la base", trimestre_abierto: "Trimestre abierto", no_aplica: "No aplica",
} as const;

export type AnnualAccountMonth = {
  period: string; account_id: string; account_number: string | null; custodian: string;
  team: string | null; advisor: string | null; client: string | null; service: string | null;
  client_key: string;
  aum_usd: string | null; revenue_usd: string | null;
  aum_rows: number; aum_values: number; revenue_rows: number; revenue_values: number;
  annual_rate: string | null; rate_status: RateStatus;
  aum_state?: MonthState; revenue_state?: MonthState;
  aum_batch_id: string | null;
};
export type AnnualRevenueMovement = {
  id: string; account_id: string; period: string; payout_usd: string | null; batch_id: string;
  source_columns?: (string | null)[];
};
export type AnnualAccountDetail = {
  months: AnnualAccountMonth[]; movements: AnnualRevenueMovement[] | null; includes_source_columns: boolean;
  diagnostics?: AnnualAccountDiagnostic[];
};
export type AnnualParameters = {
  report_year: number; filters: { basis: "historica" | "referencia"; reference_snapshot?: string; reference?: ReferenceFilters; quarter?: number; brokerage_target?: string; matrix_client?: string; matrix_search?: string; matrix_red?: true } & Partial<Record<typeof ANNUAL_FILTERS[keyof typeof ANNUAL_FILTERS], string[]>>;
  group_by: AnnualGroup; page_size: number; page_offset: number; sort_by: string; sort_direction: "asc" | "desc";
  expected_revision: string | null; tolerance_bps: string;
};
export type AnnualReport = {
  revision: string; formula_version: "annual_roa_v1" | "annual_roa_v2" | "annual_roa_v3" | "annual_roa_v4"; year: number; filters: AnnualParameters["filters"];
  basis: "historica" | "referencia"; reference_snapshot: string | null; group_by: AnnualGroup; tolerance_bps: string;
  period_months: number; total: AnnualEntity; year_revenue_usd: string | null; brokerage_target?: string | null;
  options: Partial<Record<typeof ANNUAL_FILTERS[keyof typeof ANNUAL_FILTERS], { id: string; label: string }[]>>;
  rows: AnnualEntity[]; row_count: number; offset: number; limit: number; sort_by: string; sort_direction: "asc" | "desc";
  quality: { state: "no_published_data" | "no_filter_matches" | "observed"; unclassified_accounts: number; observed_accounts?: number; missing_revenue_amounts?: number; expected_coverage: string; rate_basis: string; dimension_basis: string };
  coverage: { period: string; custodian_id: string; source: string; published: boolean }[];
  published_at?: string | null;
  services?: AnnualEntity[];
  monthly?: { period: string; aum_usd: string | null; revenue_usd: string | null; aum_accounts: number; revenue_accounts?: number; missing_revenue_amounts?: number; missing_aum: number; missing_revenue: number }[];
  observed_aum_average_usd?: string | null;
  account_diagnostics?: AnnualAccountDiagnostic[];
  account_detail?: AnnualAccountDetail | null;
  comparison_entity?: AnnualEntity | null;
};
export type AnnualRoaExclusions = Pick<AnnualReport, "revision" | "year" | "filters" | "reference_snapshot" |
  "period_months" | "options" | "row_count" | "offset" | "limit"> & { rows: AnnualAccountDiagnostic[] };

export function roaPeriodLabel(report: Pick<AnnualReport, "year" | "filters" | "period_months">) {
  const quarter = report.filters.quarter;
  if (quarter) return `Q${quarter} ${report.year}`;
  return report.period_months ? `Q1–Q${report.period_months / 3} ${report.year}` : String(report.year);
}

export const DEFAULT_TOLERANCE_BPS = "5";
export function comparisonYears(params: URLSearchParams, primary: number) {
  const values = params.getAll("comparar");
  const years = values.map(Number);
  if (values.length > 2 || values.some(value => !/^\d{4}$/.test(value)) ||
      years.some(year => year < 1900 || year > 9998 || year === primary) || new Set(years).size !== years.length)
    throw new Error("Elegí hasta dos años adicionales distintos, entre 1900 y 9998.");
  return years;
}

export function comparisonYearParameters(parameters: AnnualParameters, year: number, snapshot?: string | null): AnnualParameters {
  const filters = { ...parameters.filters };
  delete filters.matrix_red;
  delete filters.matrix_search;
  return {
    ...parameters, report_year: year, group_by: filters.matrix_client ? "client" : "total",
    page_size: 1, page_offset: 0, expected_revision: null, sort_by: "label", sort_direction: "asc",
    filters: { ...filters, ...(snapshot ? { reference_snapshot: snapshot } : {}) },
  };
}

export function mergeAnnualOptions(reports: AnnualReport[]): AnnualReport["options"] {
  const options: AnnualReport["options"] = {};
  for (const dimension of Object.values(ANNUAL_FILTERS)) {
    const byId = new Map(reports.flatMap(report => (report.options[dimension] ?? []).map(item => [item.id, item] as const)));
    options[dimension] = [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "es") || a.id.localeCompare(b.id));
  }
  return options;
}

export function parseAnnualParameters(params: URLSearchParams): AnnualParameters {
  const allowed = ["anio", "comparar", "periodo", "base", "foto_ref", "agrupar", "limite", "offset", "orden", "direccion", "revision", "tolerancia", "objetivo", "cliente_matriz", "buscar_matriz", "fuera_objetivo", "formato", "vista", ...Object.keys(ANNUAL_FILTERS), ...REFERENCE_PARAMETERS];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || (key !== "comparar" && !Object.hasOwn(ANNUAL_FILTERS, key) && params.getAll(key).length !== 1)) throw new Error("Filtro desconocido o repetido.");
  }
  const integer = (key: string, min: number, max: number, fallback?: number) => {
    const v = params.get(key);
    if (v === null && fallback !== undefined) return fallback;
    if (v === null || !/^\d{1,7}$/.test(v) || Number(v) < min || Number(v) > max) throw new Error("Año o paginación inválidos.");
    return Number(v);
  };
  const basis = params.get("base") ?? "historica";
  if (basis !== "historica" && basis !== "referencia") throw new Error("Base de atribución inválida.");
  const filters: AnnualParameters["filters"] = { basis };
  if (params.has("periodo")) filters.quarter = integer("periodo", 1, 4);
  for (const [key, dimension] of Object.entries(ANNUAL_FILTERS)) {
    const entries = params.getAll(key);
    if (!entries.length) continue;
    if (entries.length > 100) throw new Error("Máximo 100 selecciones por dimensión.");
    const refDimension = basis === "referencia" && ["team", "advisor", "client"].includes(dimension);
    for (const entry of entries) {
      const valid = dimension === "service" ? ["Advisory", "Brokerage", "sin_clasificar"].includes(entry)
        : (entry === "sin_asignar" && ["team", "advisor", "client"].includes(dimension)) || (refDimension ? /^[1-9][0-9]{0,8}$/.test(entry) : UUID.test(entry));
      if (!valid) throw new Error("Selección de entidad inválida para la base elegida.");
    }
    filters[dimension as typeof ANNUAL_FILTERS[keyof typeof ANNUAL_FILTERS]] = [...new Set(entries.map(entry => UUID.test(entry) ? entry.toLowerCase() : entry))].sort();
  }
  const snapshot = params.get("foto_ref");
  if (snapshot !== null) {
    if (!UUID.test(snapshot)) throw new Error("Foto REF inválida.");
    filters.reference_snapshot = snapshot;
  }
  const matrixClient = params.get("cliente_matriz");
  if (matrixClient !== null) {
    if (matrixClient !== "sin_asignar" && !(basis === "referencia" ? /^[1-9][0-9]{0,8}$/.test(matrixClient) : UUID.test(matrixClient)))
      throw new Error("Cliente de la matriz inválido.");
    filters.matrix_client = matrixClient.toLowerCase();
  }
  if (basis === "referencia" && (filters.team || filters.advisor || filters.client || filters.matrix_client) && !snapshot) throw new Error("La selección requiere la foto REF publicada. Reiniciá los filtros.");
  const references = parseReferenceFilters(params);
  if (references) filters.reference = references;
  const group = params.get("agrupar") ?? "total";
  if (!(Object.hasOwn(ANNUAL_DIMENSIONS, group))) throw new Error("Agrupación inválida.");
  if (matrixClient !== null && group !== "client") throw new Error("Agrupá por cliente para usar el filtro de la matriz.");
  const matrixSearch = params.get("buscar_matriz")?.trim();
  if (matrixSearch) {
    if (group === "total" || matrixSearch.length > 100 || /[\u0000-\u001f\u007f]/.test(matrixSearch))
      throw new Error("Buscá por nombre o cuenta dentro de una agrupación, hasta 100 caracteres.");
    filters.matrix_search = matrixSearch;
  }
  if (params.has("fuera_objetivo")) {
    if (params.get("fuera_objetivo") !== "1" || group === "total") throw new Error("Elegí una agrupación para filtrar por objetivo.");
    filters.matrix_red = true;
  }
  const target = params.get("objetivo");
  if (target !== null) {
    if (!/^(?:0|[1-9][0-9]?|100)(?:\.\d{1,2})?$/.test(target) || Number(target) > 100)
      throw new Error("Objetivo Brokerage entre 0 y 100 %, hasta dos decimales.");
    filters.brokerage_target = target;
  }
  const sort = params.get("orden") ?? "label";
  if (sort !== "label" && !/^(aum|revenue|roa|fee|difference)_q[1-4]$/.test(sort)) throw new Error("Orden inválido.");
  const effectiveSort = sort !== "label" && filters.quarter ? sort.replace(/[1-4]$/, String(filters.quarter)) : sort;
  const direction = params.get("direccion") ?? "asc";
  if (direction !== "asc" && direction !== "desc") throw new Error("Dirección inválida.");
  const tolerance = params.get("tolerancia") ?? DEFAULT_TOLERANCE_BPS;
  if (!/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/.test(tolerance)) throw new Error("Tolerancia entre 0 y 100 bps, hasta dos decimales.");
  const revision = params.get("revision");
  if (revision !== null && !/^[a-f0-9]{32}$/.test(revision)) throw new Error("Revisión inválida.");
  const offset = integer("offset", 0, 1000000, 0);
  if (offset > 0 && !revision) throw new Error("La paginación requiere revisión.");
  const view = params.get("vista");
  const format = params.get("formato");
  if (view !== null && view !== ROA_EXCLUSIONS_VIEW) throw new Error("Vista de Rentabilidad inválida.");
  if (format !== null && (view === ROA_EXCLUSIONS_VIEW ? format !== ROA_EXCLUSIONS_XLSX : !["xlsx", "xlsx-completo", ROA_MATRIX_XLSX].includes(format)))
    throw new Error("Formato no permitido para esta vista.");
  const year = integer("anio", 1900, 9998);
  comparisonYears(params, year);
  return { report_year: year, filters, group_by: group as AnnualGroup, page_size: integer("limite", 1, 250, 25), page_offset: offset, sort_by: effectiveSort, sort_direction: direction, expected_revision: revision, tolerance_bps: tolerance };
}
export function annualSearch(search: Search) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) for (const entry of Array.isArray(value) ? value : [value]) if (entry !== undefined && entry !== "") params.append(key, entry);
  return params;
}
export function annualScreenSearch(search: Search) {
  const params = annualSearch(search);
  const bases = params.getAll("base");
  const hasReferenceSelection = [...ANNUAL_REFERENCE_FILTERS, "cliente_matriz"].some(key => params.has(key));
  const historicalLink = bases.length === 1 && bases[0] === "historica"
    || !bases.length && !params.has("foto_ref") && (hasReferenceSelection || params.has("revision"));
  if (historicalLink) {
    // Historical entity IDs and revisions cannot be reused with REF.
    for (const key of [...ANNUAL_REFERENCE_FILTERS, "cliente_matriz", "foto_ref", "offset", "revision"]) params.delete(key);
  } else if (!hasReferenceSelection && !params.has("revision")) {
    const snapshots = params.getAll("foto_ref");
    if (snapshots.length === 1 && UUID.test(snapshots[0])) params.delete("foto_ref");
  }
  if (!bases.length || historicalLink) params.set("base", "referencia");
  return params;
}
export function annualHref(params: URLSearchParams, changes: Record<string, string | string[] | null> = {}, path = "/rentabilidad") {
  const next = new URLSearchParams(params);
  next.delete("offset"); next.delete("revision"); next.delete("formato");
  for (const [key, value] of Object.entries(changes)) {
    next.delete(key);
    for (const entry of Array.isArray(value) ? value : value === null ? [] : [value]) next.append(key, entry);
  }
  return `${path}?${next}`;
}
export function metricCoverage(m: AnnualMetric) {
  const observed = m.aum_months === undefined ? "" : ` AUM con valores en ${m.aum_months} de ${m.months} meses; Revenue en ${m.revenue_months}.`;
  const matched = m.matched_roa ? ` Base ROA: ${m.matched_roa.accounts} cuentas, ${m.matched_roa.account_months} cuenta-meses y ${m.matched_roa.excluded_account_months} cuenta-meses fuera de la base.` : "";
  const gaps = m.matched_roa?.revenue_gap_months;
  return `${metricStatus(m)}. Cuentas con hechos ${m.observed_accounts ?? m.accounts}.${observed}${matched}${gaps ? ` ${gaps} cuenta-meses de la base tienen publicación de Revenue sin movimientos para la cuenta.` : ""} Sin filas AUM/Revenue: ${m.missing_aum}/${m.missing_revenue} cuenta-meses; con importes ausentes: ${m.null_aum}/${m.null_revenue}. Tasas ausentes/obsoletas: ${m.missing_rate}/${m.obsolete_rate} cuenta-meses. Sin equipo/FA/cliente: ${m.unassigned_team}/${m.unassigned_advisor}/${m.unassigned_client} cuenta-meses.`;
}

export const metricStatus = (m: AnnualMetric) => m.roa_percent === null && m.matched_roa ? "ROA parcial" : STATUS_LABELS[m.status];

export function roaBasis(m: AnnualMetric) {
  return m.roa_percent !== null ? m : m.matched_roa;
}

export function serviceLabel(service: string | null) {
  return !service || service === "sin_clasificar" ? "Sin clasificar" : service;
}

export function displayedMetric(m: AnnualMetric) {
  const classification = m.difference_bps != null ? m : m.matched_fee?.difference_bps != null
    ? m.matched_fee : m.roa_percent !== null ? m : m.matched_roa ?? m;
  return {
    aum_average_usd: m.aum_average_usd ?? m.observed_aum_average_usd ?? null,
    revenue_usd: m.revenue_usd,
    roa_percent: m.roa_percent ?? m.matched_roa?.roa_percent ?? null,
    fee_percent: m.matched_fee?.fee_percent ?? m.fee_percent,
    difference_bps: m.difference_bps ?? m.matched_fee?.difference_bps ?? null,
    color: classification.color,
    classification: classification.classification,
  };
}

export function includesAdvisory(report: AnnualReport) {
  return report.services
    ? report.services.some(service => service.key === "Advisory")
    : !(report.filters.service?.length === 1 && report.filters.service[0] === "Brokerage");
}

export function reportQuarters(report: AnnualReport) {
  return report.filters.quarter ? [report.filters.quarter] : [1, 2, 3, 4];
}

export function matrixMetrics(report: AnnualReport) {
  const fee = includesAdvisory(report) && (report.services?.length ?? 1) === 1;
  const metrics = [
    { key: "aum_average_usd", label: "AUM promedio · USD", sort: "aum" },
    { key: "revenue_usd", label: "Revenues · USD", sort: "revenue" },
    { key: "roa_percent", label: "ROA anualizado", sort: "roa" },
    { key: "fee_percent", label: "Advisory Fee anual", sort: "fee" },
    { key: "difference_bps", label: "Desvío · bps", sort: "difference" },
  ] as const;
  return fee ? metrics : metrics.slice(0, 3);
}

import { UUID } from "../../imports/contracts.ts";
import { parseReferenceFilters, REFERENCE_PARAMETERS, type ReferenceFilters } from "../../queries/references.ts";
import type { Search } from "../../queries/presentation.ts";

export const ANNUAL_DIMENSIONS = { total: "Consolidado general", team: "Equipo", custodian: "Custodio", advisor: "FA", account: "Cuenta", client: "Cliente" } as const;
export const ANNUAL_FILTERS = { equipo: "team", custodio: "custodian", comercial: "advisor", cuenta: "account", cliente: "client", servicio: "service" } as const;
export const FILTER_LABELS = { equipo: "Equipo comercial", custodio: "Custodio", comercial: "Financial Advisor (FA)", cuenta: "Cuenta", cliente: "Cliente", servicio: "Tipo de servicio" } as const;
export const STATUS_LABELS = { calculable: "Calculable · provisional", incomplete: "Datos incompletos", zero_aum: "AUM igual a cero", negative_aum: "AUM negativo", no_data: "Sin datos", open_quarter: "Trimestre abierto" } as const;
export type AnnualGroup = keyof typeof ANNUAL_DIMENSIONS;
export type AnnualMetric = {
  aum_sum_usd: string | null; aum_average_usd: string | null; revenue_usd: string | null;
  roa_percent: string | null; fee_percent: string | null; difference_bps: string | null;
  status: keyof typeof STATUS_LABELS; color: "green" | "amber" | "red" | "gray"; classification: string;
  comparison: "Advisory" | "Brokerage" | "mixed"; months: number;
  accounts: number; account_months: number; aum_rows: number; revenue_rows: number;
  missing_aum: number; missing_revenue: number; null_aum: number; null_revenue: number;
  unassigned_team: number; unassigned_advisor: number; unassigned_client: number;
  advisory_accounts: number; rate_accounts: number; rate_account_coverage_percent: string | null; rate_aum_coverage_percent: string | null;
  missing_rate: number; obsolete_rate: number; has_negative_aum: boolean;
};
export type AnnualEntity = { key: string; label: string; quarters: AnnualMetric[]; annual: AnnualMetric };
export type AnnualParameters = {
  report_year: number; filters: { basis: "historica" | "referencia"; reference_snapshot?: string; reference?: ReferenceFilters } & Partial<Record<typeof ANNUAL_FILTERS[keyof typeof ANNUAL_FILTERS], string[]>>;
  group_by: AnnualGroup; page_size: number; page_offset: number; sort_by: string; sort_direction: "asc" | "desc";
  expected_revision: string | null; tolerance_bps: string;
};
export type AnnualReport = {
  revision: string; formula_version: "annual_roa_v1"; year: number; filters: AnnualParameters["filters"];
  basis: "historica" | "referencia"; reference_snapshot: string | null; group_by: AnnualGroup; tolerance_bps: string;
  period_months: number; total: AnnualEntity; year_revenue_usd: string | null;
  options: Partial<Record<typeof ANNUAL_FILTERS[keyof typeof ANNUAL_FILTERS], { id: string; label: string }[]>>;
  rows: AnnualEntity[]; row_count: number; offset: number; limit: number; sort_by: string; sort_direction: "asc" | "desc";
  quality: { state: "no_published_data" | "no_filter_matches" | "observed"; unclassified_accounts: number; expected_coverage: string; rate_basis: string; dimension_basis: string };
  coverage: { period: string; custodian_id: string; source: string; published: boolean }[];
};
export const DEFAULT_TOLERANCE_BPS = "5";
export function parseAnnualParameters(params: URLSearchParams): AnnualParameters {
  const allowed = ["anio", "base", "foto_ref", "agrupar", "limite", "offset", "orden", "direccion", "revision", "tolerancia", "formato", ...Object.keys(ANNUAL_FILTERS), ...REFERENCE_PARAMETERS];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || (!(Object.hasOwn(ANNUAL_FILTERS, key)) && params.getAll(key).length !== 1)) throw new Error("Filtro desconocido o repetido.");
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
  if (basis === "referencia" && (filters.team || filters.advisor || filters.client) && !snapshot) throw new Error("La selección requiere la foto REF publicada. Reiniciá los filtros.");
  const references = parseReferenceFilters(params);
  if (references) filters.reference = references;
  const group = params.get("agrupar") ?? "total";
  if (!(Object.hasOwn(ANNUAL_DIMENSIONS, group))) throw new Error("Agrupación inválida.");
  const sort = params.get("orden") ?? "label";
  if (sort !== "label" && !/^(aum|revenue|roa|fee|difference)_q[1-4]$/.test(sort)) throw new Error("Orden inválido.");
  const direction = params.get("direccion") ?? "asc";
  if (direction !== "asc" && direction !== "desc") throw new Error("Dirección inválida.");
  const tolerance = params.get("tolerancia") ?? DEFAULT_TOLERANCE_BPS;
  if (!/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/.test(tolerance)) throw new Error("Tolerancia entre 0 y 100 bps, hasta dos decimales.");
  const revision = params.get("revision");
  if (revision !== null && !/^[a-f0-9]{32}$/.test(revision)) throw new Error("Revisión inválida.");
  const offset = integer("offset", 0, 1000000, 0);
  if (offset > 0 && !revision) throw new Error("La paginación requiere revisión.");
  const format = params.get("formato");
  if (format !== null && format !== "xlsx") throw new Error("Formato no permitido.");
  return { report_year: integer("anio", 1900, 9998), filters, group_by: group as AnnualGroup, page_size: integer("limite", 1, 250, 25), page_offset: offset, sort_by: sort, sort_direction: direction, expected_revision: revision, tolerance_bps: tolerance };
}
export function annualSearch(search: Search) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) for (const entry of Array.isArray(value) ? value : [value]) if (entry !== undefined && entry !== "") params.append(key, entry);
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
  return `${STATUS_LABELS[m.status]}. ${m.accounts} cuentas. Sin AUM/Revenue: ${m.missing_aum}/${m.missing_revenue} cuenta-meses; importes nulos: ${m.null_aum}/${m.null_revenue}. Tasas: ${m.rate_accounts}/${m.advisory_accounts} cuentas Advisory con alguna tasa; sin tasa/obsoleta: ${m.missing_rate}/${m.obsolete_rate} cuenta-meses. Sin equipo/FA/cliente: ${m.unassigned_team}/${m.unassigned_advisor}/${m.unassigned_client} cuenta-meses.`;
}
